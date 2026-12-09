#include <WiFi.h>
#include <Wire.h>
#include <SPI.h>
#include <HardwareSerial.h>
#include <esp_log.h>
#include <Adafruit_GFX.h>
#include <Adafruit_ILI9341.h>
#include <PubSubClient.h>
#include <ArduinoJson.h>
#include <Preferences.h>
#include <Adafruit_PN532.h>

// EG915 / LTE-GSM AT-compatible Cellular Modem via TinyGSM
#define TINY_GSM_MODEM_BG96
#include <TinyGsmClient.h>

// =====================================================================
// KORA MILK ATM – PREMIUM FINTECH KIOSK FIRMWARE (ESP32 + 2.8" TFT)
// Display: 2.8" ILI9341 (320x240 Landscape) | Keypad: TCA8418 I2C
// Palette: Deep Forest Green + Crisp White + Soft Mint Green
// Network: Dual WiFi (Primary) + EG915 Cellular (Automatic Fallback)
// =====================================================================

// ================= PREFERENCES & CALIBRATION =================
Preferences prefs;
float pulsesPerLitre = 160.0;  // Flow sensor pulses per 1,000 mL (auto-updated via 3x 1000mL calibration)
float mlPerPulse = 6.25;       // Millilitres per flow sensor pulse (1000.0 / pulsesPerLitre)
float pricePerLitre = 75.0;    // Default KES / Litre (dynamically updated via MQTT config)
float pointValueKes = 1.0;     // 1 Loyalty Point = KES 1.0 (configurable)
int kesPerPoint = 20;          // Customer earns 1 Point per KES 20 spent

// ================= 2.8" ILI9341 TFT PINOUT =================
#define TFT_RST 13
#define TFT_SCK 26
#define TFT_DC 32
#define TFT_CS 19
#define TFT_MOSI 18
#define TFT_BL 4

SPIClass tftSPI(VSPI);
Adafruit_ILI9341 tft(&tftSPI, TFT_DC, TFT_CS, TFT_RST);

// ================= KORA PREMIUM DESIGN SYSTEM (RGB565) =================
#define KORA_FOREST 0x0A65       // Deep Forest Green (#0E4D2B) - Primary Brand
#define KORA_FOREST_DARK 0x0963  // Rich Dark Pine (#092D1A) - Text & Contrast
#define KORA_MINT_BG 0xE799      // Soft Mint Surface (#E6F4EC) - Accents & Pills
#define KORA_MINT_ACCENT 0x35C9  // Vibrant Mint Emerald (#34B84A) - Progress & Active
#define KORA_MPESA_GREEN 0x2585  // Official M-PESA Green (#25B02B)
#define KORA_BG 0xF7BE           // Clean Off-White Kiosk Canvas (#F7F9F8)
#define KORA_WHITE 0xFFFF        // Pure Card White (#FFFFFF)
#define KORA_BORDER 0xD6BA       // Crisp Subtle Card Border (#D6DDD8)
#define KORA_TEXT 0x10E3         // Deep Charcoal Sans Text (#111C18)
#define KORA_MUTED 0x6B6D        // Muted Slate Subtitle (#6B7280)
#define KORA_GOLD 0xEAA0         // Loyalty Star Warm Gold (#ED9600)
#define KORA_GOLD_BG 0xFF9A      // Warm Cream Gold Tint
#define KORA_ERROR 0xD945        // Clean Fintech Alert Red (#DC2828)

// ================= RELAYS, BUZZER & SENSORS PINOUT =================
#define RELAY1_PIN 33  // MOVED: GPIO22 is now I2C SCL
#define RELAY2_PIN 23  // Pump / Secondary Relay (Active-HIGH)
//#define BUZZER_PIN          5    // MOVED: GPIO25 is PN532 RESET
#define FLOW_PIN 34  // Hall-Effect Flow Meter Input

// PN532 I2C RFID reader (shares the bus with TCA8418)
#define PN532_IRQ 27
#define PN532_RESET 25
Adafruit_PN532 nfc(PN532_IRQ, PN532_RESET, &Wire);
bool pn532Ready = false;
bool pn532CardLatched = false;
unsigned long lastPn532Poll = 0;
const unsigned long PN532_POLL_INTERVAL_MS = 80;

// ================= TCA8418 KEYPAD & 0x8F START/PAUSE BUTTON =================
#define I2C_SDA 21
#define I2C_SCL 22
#define KEYPAD_INT 36
#define TCA_ADDR 0x34

// Dedicated Start / Pause / Resume Dispensing Push Button event byte on TCA8418
#define START_STOP_BTN_ADDR 0x8F

#define REG_CFG 0x01
#define REG_INT_STAT 0x02
#define REG_KEY_LCK_EC 0x03
#define REG_KEY_EVENT_A 0x04
#define REG_KP_GPIO1 0x1D
#define REG_KP_GPIO2 0x1E
#define REG_KP_GPIO3 0x1F
#define REG_DEBOUNCE_DIS1 0x29
#define REG_DEBOUNCE_DIS2 0x2A
#define REG_DEBOUNCE_DIS3 0x2B
#define REG_GPIO_PULL1 0x2C
#define REG_GPIO_PULL2 0x2D
#define REG_GPIO_PULL3 0x2E

#define INT_K_INT 0x01
#define INT_OVR_FLOW 0x08

const char keyMap[4][4] = {
  { '1', '2', '3', 'C' },
  { '4', '5', '6', 'D' },
  { '7', '8', '9', 'A' },
  { '*', '0', '#', 'B' }
};

volatile bool interruptFlag = false;
bool keyHeld[40] = { false };
unsigned long lastKeyPressMs[40] = { 0 };
unsigned long lastKeyReleaseMs[40] = { 0 };
unsigned long lastAnyKeyPressMs = 0;
unsigned long lastAnyMatrixReleaseMs = 0;
uint8_t activeMatrixCode = 0;
unsigned long activeMatrixSinceMs = 0;

// Minimum physical finger hold filter (55ms): blocks 100% of <55ms power/EMI ghost spikes
// while feeling instantaneous to a real human key tap (typical finger press is 80-200ms).
uint8_t pendingKeyCode = 0;
unsigned long pendingKeySinceMs = 0;
const unsigned long MIN_VALID_PRESS_HOLD_MS = 55;

// Set to 0 for client deployment: silences UART0 TX0/RX0 (Pins 35/34) right between SDA(Pin 33) & SCL(Pin 36)
#define ENABLE_SERIAL_DEBUG 0

#if ENABLE_SERIAL_DEBUG
  #define DBG_PRINT(...) Serial.print(__VA_ARGS__)
  #define DBG_PRINTLN(...) Serial.println(__VA_ARGS__)
  #define DBG_PRINTF(...) Serial.printf(__VA_ARGS__)
#else
  #define DBG_PRINT(...) ((void)0)
  #define DBG_PRINTLN(...) ((void)0)
  #define DBG_PRINTF(...) ((void)0)
#endif

// ================= EG915 GSM MODEM & WIFI CONFIGURATION =================
#define GSM_RX 14
#define GSM_TX 12

const char* WIFI_SSID = "PORT 3389";     // Your 2.4GHz WiFi SSID
const char* WIFI_PASSWORD = "28805106";  // Your WiFi Password
const unsigned long WIFI_CONNECT_TIMEOUT_MS = 9000;

enum NetworkType {
  NET_NONE,
  NET_WIFI,
  NET_GSM
};
NetworkType activeNetwork = NET_NONE;

// Set MQTT_USE_TLS to 1 for TLS brokers (e.g. EMQX Cloud port 8883)
#define MQTT_USE_TLS 0
#if MQTT_USE_TLS
  #include <WiFiClientSecure.h>
#endif

const char* mqtt_server = "194.163.182.93";  // MQTT Broker Host / IP
const int mqtt_port = 1883;                  // 1883 plain TCP, or 8883 for TLS
const char* MQTT_USERNAME = "";              // Set if broker requires username
const char* MQTT_PASSWORD = "";              // Set if broker requires password
const char* MACHINE_ID = "ATM_NBO_03";       // Must match Machine ID registered in dashboard

const char apn[] = "safaricom";
const char user[] = "";
const char pass[] = "";

HardwareSerial EG915(1);
TinyGsm modem(EG915);
TinyGsmClient gsmClient(modem);
#if MQTT_USE_TLS
WiFiClientSecure wifiClient;
#else
WiFiClient wifiClient;
#endif
PubSubClient client;

const unsigned long SIGNAL_INTERVAL = 10000;
unsigned long lastSignalCheck = 0;
int gsmRSSI = 99;
int gsmPercent = -1;

// ================= FLOW & ORDER TRANSACTION VARIABLES =================
volatile long pulseCount = 0;
volatile unsigned long isrPulseDetectedCount = 0;
volatile unsigned long lastPulseTime = 0;
long lastReportedPulseCount = 0;

// Purchase & Non-Blocking Dispense State
bool inputByML = false;  // false = Enter Amount (KES), true = Enter Quantity (ML)
String rawOrderInput = "";
int orderAmountKES = 0;
float dispenseVolumeML = 0.0;
float dispensedML = 0.0;
int estimatedPtsEarned = 0;
bool isRedemptionPour = false;
volatile bool isDispensingActive = false;
volatile bool isDispensePaused = false;
unsigned long lastDispenseSerialLog = 0;
unsigned long lastDispenseUiRefresh = 0;
uint8_t dispenseStreamTick = 0;

// Customer & Loyalty Session State
bool loyaltyDirectRedeem = false;
String phoneNumber = "";
String customerName = "Customer";
int availablePoints = 0;
int totalPtsEarned = 0;
int totalPtsRedeemed = 0;
float availableLitres = 0.0;
String pointsToRedeem = "";
String pointsOtpInput = "";
int redeemedPtsUsed = 0;
String cardUid = "";
String lastTx = "";

// ================= KORA KIOSK SCREEN STATES =================
//  0: Screen 1  – Welcome Home Screen (1: Buy Milk, 2: Check Points, 3: Redeem Points)
//  2: Screen 2  – Enter Amount (KES) or Quantity (ML) [Toggle with 'A']
//  3: Screen 3  – Confirm Your Order (1: Edit Order, #: Confirm & Continue)
//  4: Screen 4  – Select Payment Method (1: M-PESA, 2: CARD)
// 41: Screen 4b – Enter M-PESA Phone Number
// 51: Screen 5a – Payment Processing: M-PESA ("Check your phone")
// 52: Screen 5b – Payment Processing: CARD ("Tap your card to complete payment")
// 53: Screen 5c – Card Verification Waiting
// 59: Safety Nozzle Confirmation ("Press Start Button" -> 0x8F starts dispensing)
//  6: Screen 6  – Dispensing Milk Active (0x8F pauses dispensing)
// 60: Screen 6b – Dispensing Paused (0x8F resumes dispensing from exact ML)
//  7: Screen 7  – Thank You & Loyalty Rewards
// 20: Screen L1 – Identify Customer (Tap Loyalty Card or Enter Phone)
// 21: Screen L1b– Checking Customer Loyalty Profile...
// 22: Screen L2 – Loyalty Dashboard (Available, Earned, Redeemed, Value)
// 23: Screen L3 – Redeem Points (Select points & see equivalent ML)
// 24: Screen L4 – Redemption Confirmation (Points used, Milk ML, Remaining)
// 25: Screen L4b– Sending / Entering 4-Digit SMS OTP
// 26: Screen L4c– Verifying OTP...
// 27: Screen L5 – Redemption Successful!
// 90: Operator Admin PIN Screen (Press 'D' from Home)
// 91: Operator Maintenance Menu (1: Flush, 2: 5L Clean, 3: 3x 1000mL Calibrate, 4: Network)
// 92: Operator Pump Cleaning Active / Paused (0x8F toggles Pause/Resume, * exits)
// 93: Operator 3x 1,000 mL Calibration Run Screen (0x8F Start/Stop Pour, # Save Run)
// 94: Operator Calibration Auto-Updated Summary Screen
int state = 0;

// Animation Trackers
unsigned long lastAnimTick = 0;
uint8_t animStep = 0;

// Admin, Cleaning & 3-Run 1000mL Calibration Configuration
const String ADMIN_PIN = "1234";
String adminPinInput = "";
volatile bool isCleaningActive = false;
volatile bool isCleaningPaused = false;
float cleaningVolumeTarget = 0.0;

uint8_t calRunIndex = 0;                  // 0 = Run 1, 1 = Run 2, 2 = Run 3
long calRunPulses[3] = { 0, 0, 0 };       // Recorded pulses for each 1,000 mL run
volatile bool isCalibratingPour = false;  // true while pump relays are ON in State 93
bool calHasStartedRun = false;            // true once current calibration run has poured
unsigned long lastCalUiRefresh = 0;

bool gsmOK = false;
bool wifiOK = false;

// ================= OFFLINE NVM MODE & STORED RFID CARD =================
// Stores offline operating state + authorized RFID UID ("01D7DC5D") in ESP32 NVS ("offline_rfid").
const char* DEFAULT_OFFLINE_RFID_UID = "01D7DC5D";
bool offlineMode = false;            // Persisted in NVS ("offlineMode"); defaults OFF (Online Mode) for production
String offlineRfidUid = "01D7DC5D";  // Persisted in NVS ("cardUid"); auto-seeded on first boot
unsigned long offlineTxCount = 0;    // Persisted in NVS ("txCount")
float offlineTotalML = 0.0f;         // Persisted in NVS ("totalML")
long offlineTotalKES = 0;            // Persisted in NVS ("totalKES")

// Non-Blocking Timers & Watchdogs
unsigned long cardVerifyStartMs = 0;
unsigned long mpesaWaitStartMs = 0;
unsigned long waitingStateStartMs = 0;
unsigned long thankYouStartMs = 0;
unsigned long lastUserActivityMs = 0;
unsigned long lastMqttReconnectAttemptMs = 0;
unsigned long lastFlowPulseAtMs = 0;
long lastWatchdogPulseCount = 0;

// Forward Declarations
void showSplash(const char* initStep, int progressPct);
void showWelcomeHome();
void showOrderInputScreen(bool fullRedraw = true);
void showConfirmOrderScreen();
void showSelectPaymentMethod();
void showMpesaPhoneScreen(bool fullRedraw = true);
void showMpesaWaitingScreen(bool fullRedraw = true);
void showCardWaitingScreen(bool fullRedraw = true);
void showReadyToPourScreen();
void setDispensingPausedUI(bool paused, const char* activeHeading);
void showThankYouScreen();
void showLoyaltyIdentifyScreen(bool fullRedraw = true);
void showLoyaltyDashboard();
void showRedeemPointsScreen(bool fullRedraw = true);
void showRedeemConfirmScreen();
void showOtpInputScreen(bool fullRedraw = true);
void showRedemptionSuccessScreen();
void showAdminPinScreen(bool fullRedraw = true);
void showAdminMenu();
void startCalibrationWizard();
void abortCalibration();
void recordCalibrationRun();
void updateCalibrationLiveNumbers();
void showCalibrationScreen(bool fullRedraw = true);
void showCalibrationCompleteScreen();
void showAlertModal(const char* title, const String& msg, bool isError = true);
void pumpMqttDelay(unsigned long ms);
void loadOfflineNvmConfig();
void saveOfflineMode(bool enabled);
void saveOfflineRfidUid(String uid);
void recordOfflineDispenseNvm(float dispensedMlAmount, int kesAmount);
bool isOfflineAuthorizedCard(const String& uid);
bool isKioskOffline();
bool isValidKenyaPhone(const String& raw);
void authorizeCardTapOrUid();
void sendCashCardTap();
void sendPointsInquiryByCard(const String& uid);
bool connectWiFi();
bool connectGSM();
bool connectMQTT();
void maintainConnectivity();
void startDispensing();
void pauseDispensing();
void resumeDispensing();
void finishDispensing();
void stopCleaning();
void resetToHome();
void handleUser(char key);

// ================= INTERRUPTS =================
void IRAM_ATTR pulseISR() {
  unsigned long now = micros();
  if (now - lastPulseTime > 2000)  // 2ms debounce
  {
    if ((state == 6 && isDispensingActive && !isDispensePaused) ||
        (state == 92 && isCleaningActive && !isCleaningPaused) ||
        (state == 93 && isCalibratingPour)) {
      pulseCount++;
    }
    isrPulseDetectedCount++;
    lastPulseTime = now;
  }
}

void IRAM_ATTR keypadISR() {
  interruptFlag = true;
}

// ================= HARDWARE HELPERS =================
void setPumpRelays(bool on) {
  digitalWrite(RELAY1_PIN, on ? HIGH : LOW);
  digitalWrite(RELAY2_PIN, on ? HIGH : LOW);
}

String formatPhoneNumber(String raw) {
  raw.trim();
  if (raw.startsWith("0")) {
    return "254" + raw.substring(1);
  } else if (raw.startsWith("+254")) {
    return raw.substring(1);
  } else if (!raw.startsWith("254") && raw.length() == 9) {
    return "254" + raw;
  }
  return raw;
}

bool isValidKenyaPhone(const String& raw) {
  String formatted = formatPhoneNumber(raw);
  if (formatted.length() != 12) return false;
  for (unsigned int i = 0; i < formatted.length(); i++) {
    if (!isDigit(formatted[i])) return false;
  }
  return formatted.startsWith("2547") || formatted.startsWith("2541");
}

String formatNumberWithCommas(long num) {
  String s = String(num);
  int len = s.length();
  if (len <= 3) return s;
  return s.substring(0, len - 3) + "," + s.substring(len - 3);
}

void computeOrderTotals() {
  long val = rawOrderInput.toInt();
  if (val <= 0) {
    orderAmountKES = 0;
    dispenseVolumeML = 0;
    estimatedPtsEarned = 0;
    return;
  }

  if (inputByML) {
    dispenseVolumeML = (float)val;
    orderAmountKES = max(1, (int)round((dispenseVolumeML / 1000.0f) * pricePerLitre));
  } else {
    orderAmountKES = (int)val;
    dispenseVolumeML = round(((float)orderAmountKES / pricePerLitre) * 1000.0f);
  }

  estimatedPtsEarned = max(1, orderAmountKES / kesPerPoint);
}

// =====================================================================
// TCA8418 I2C KEYPAD & 0x8F START/PAUSE/RESUME BUTTON DRIVER
// =====================================================================
bool writeRegister(uint8_t reg, uint8_t value) {
  Wire.beginTransmission(TCA_ADDR);
  Wire.write(reg);
  Wire.write(value);
  return Wire.endTransmission() == 0;
}

bool readRegister(uint8_t reg, uint8_t& value) {
  Wire.beginTransmission(TCA_ADDR);
  Wire.write(reg);
  if (Wire.endTransmission(false) != 0) return false;
  if (Wire.requestFrom(TCA_ADDR, (uint8_t)1) != 1) return false;
  value = Wire.read();
  return true;
}

bool initKeypad() {
  if (!writeRegister(REG_CFG, 0x00)) return false;

  // Enable 4x4 matrix + 5th column (0x8F Start/Pause button on R1-C4)
  if (!writeRegister(REG_KP_GPIO1, 0x0F)) return false;  // Rows R0..R3
  if (!writeRegister(REG_KP_GPIO2, 0x1F)) return false;  // Cols C0..C4
  if (!writeRegister(REG_KP_GPIO3, 0x00)) return false;  // Cols C8..C9 unused

  // Force internal 100k pull-ups ENABLED (0x00) on all rows & cols to prevent floating ghost keys
  writeRegister(REG_GPIO_PULL1, 0x00);
  writeRegister(REG_GPIO_PULL2, 0x00);
  writeRegister(REG_GPIO_PULL3, 0x00);

  // Force hardware debounce ENABLED (0x00) on all rows & cols
  writeRegister(REG_DEBOUNCE_DIS1, 0x00);
  writeRegister(REG_DEBOUNCE_DIS2, 0x00);
  writeRegister(REG_DEBOUNCE_DIS3, 0x00);

  // Drain any stale events left in the 10-byte hardware FIFO across soft resets
  uint8_t dummy = 0;
  for (uint8_t i = 0; i < 12; i++) {
    if (!readRegister(REG_KEY_EVENT_A, dummy) || dummy == 0) break;
  }

  memset(keyHeld, 0, sizeof(keyHeld));
  activeMatrixCode = 0;
  pendingKeyCode = 0;
  writeRegister(REG_INT_STAT, 0x1F);
  if (!writeRegister(REG_CFG, 0x01)) return false;  // Enable Key Event Interrupts cleanly (AI=0)
  return true;
}

void handleStartStopButton() {
  static unsigned long lastPressTime = 0;
  unsigned long now = millis();
  if ((unsigned long)(now - lastPressTime) < 350) return;  // 350ms hardware bounce guard
  lastPressTime = now;
  lastUserActivityMs = now;

  if (state == 59) {
    DBG_PRINTLN("[BUTTON 0x8F] Starting milk dispense...");
    startDispensing();
  } else if (state == 6) {
    DBG_PRINTLN("[BUTTON 0x8F] Pausing milk dispense...");
    pauseDispensing();
  } else if (state == 60) {
    DBG_PRINTLN("[BUTTON 0x8F] Resuming milk dispense...");
    resumeDispensing();
  } else if (state == 92 && isCleaningActive) {
    if (!isCleaningPaused) {
      DBG_PRINTLN("[BUTTON 0x8F] Pausing operator line flush...");
      setPumpRelays(false);
      isCleaningPaused = true;
      setDispensingPausedUI(true, cleaningVolumeTarget > 0 ? "Line Calibration Clean" : "Operator Line Flush");
    } else {
      DBG_PRINTLN("[BUTTON 0x8F] Resuming operator line flush...");
      isCleaningPaused = false;
      setDispensingPausedUI(false, cleaningVolumeTarget > 0 ? "Line Calibration Clean" : "Operator Line Flush");
      setPumpRelays(true);
    }
  } else if (state == 93) {
    if (!isCalibratingPour) {
      if (!calHasStartedRun) {
        pulseCount = 0;
        calHasStartedRun = true;
        DBG_PRINTF("[CALIBRATION] Starting Run %u/3 (1,000 mL)...\n", calRunIndex + 1);
      } else {
        DBG_PRINTF("[CALIBRATION] Topping up Run %u/3 from %ld pulses...\n", calRunIndex + 1, pulseCount);
      }
      isCalibratingPour = true;
      lastCalUiRefresh = 0;
      showCalibrationScreen(false);
      setPumpRelays(true);
    } else {
      setPumpRelays(false);
      isCalibratingPour = false;
      DBG_PRINTF("[CALIBRATION] Stopped Run %u/3 at %ld pulses.\n", calRunIndex + 1, pulseCount);
      showCalibrationScreen(false);
    }
  } else {
    DBG_PRINTF("[BUTTON 0x8F] Ignored in state %d\n", state);
  }
}

void dispatchConfirmedKey(uint8_t code) {
  unsigned long now = millis();
  lastUserActivityMs = now;

  // Dedicated Start / Pause / Resume Dispensing Button (code 15 = 0x8F)
  if (code == (START_STOP_BTN_ADDR & 0x7F)) {
    if ((unsigned long)(now - lastKeyPressMs[code]) >= 300) {
      handleStartStopButton();
      lastKeyPressMs[code] = millis();
    }
    return;
  }

  // Standard 4x4 Matrix Keys (codes 1..34, cols 0..3)
  if (code >= 1 && code <= 34) {
    uint8_t row = code / 10;
    uint8_t rem = code % 10;
    if (rem >= 1 && rem <= 4 && row < 4) {
      uint8_t col = rem - 1;
      activeMatrixCode = code;
      activeMatrixSinceMs = now;

      char k = keyMap[row][col];
      handleUser(k);

      unsigned long doneMs = millis();
      lastKeyPressMs[code] = doneMs;
      lastAnyKeyPressMs = doneMs;
      activeMatrixSinceMs = doneMs;
    }
  }
}

void processKeyEvents() {
  unsigned long checkNow = millis();

  // Auto-expire stuck activeMatrixCode if a release event was ever missed (> 1800ms)
  if (activeMatrixCode != 0 && (unsigned long)(checkNow - activeMatrixSinceMs) > 1800) {
    keyHeld[activeMatrixCode] = false;
    activeMatrixCode = 0;
  }

  uint8_t status = 0;
  if (!readRegister(REG_INT_STAT, status)) return;

  // Drain hardware FIFO whenever key events or overflow are flagged (ignore 0xFF I2C noise)
  if (status != 0xFF && (status & (INT_K_INT | INT_OVR_FLOW)) != 0) {
    uint8_t countReg = 0;
    if (!readRegister(REG_KEY_LCK_EC, countReg)) return;

    if (countReg != 0xFF && (countReg & 0xC0) == 0) {
      uint8_t count = countReg & 0x0F;

      if (status & INT_OVR_FLOW) {
        uint8_t flushByte = 0;
        for (uint8_t i = 0; i < 12; i++) {
          if (!readRegister(REG_KEY_EVENT_A, flushByte) || flushByte == 0) break;
        }
        memset(keyHeld, 0, sizeof(keyHeld));
        activeMatrixCode = 0;
        pendingKeyCode = 0;
        writeRegister(REG_INT_STAT, 0x1F);
        return;
      }

      if (count <= 10) {
        uint8_t fifo[10];
        uint8_t fifoLen = 0;
        while (count > 0 && fifoLen < 10) {
          uint8_t ev = 0;
          if (!readRegister(REG_KEY_EVENT_A, ev)) break;
          if (ev == 0 || ev == 0xFF) break;
          fifo[fifoLen++] = ev;
          count--;
        }

        writeRegister(REG_INT_STAT, status);

        for (uint8_t i = 0; i < fifoLen; i++) {
          uint8_t event = fifo[i];
          unsigned long now = millis();
          bool pressed = (event & 0x80) != 0;
          uint8_t code = event & 0x7F;

          if (code == 0 || code >= 40) continue;

          // Unconditionally reject any press whose release is ALREADY in the same FIFO batch (TCA8418 50us EMI glitch)
          if (pressed && !keyHeld[code]) {
            bool releasedInSameBatch = false;
            for (uint8_t j = i + 1; j < fifoLen; j++) {
              if (fifo[j] == code) {
                releasedInSameBatch = true;
                break;
              }
            }
            if (releasedInSameBatch) {
              continue;
            }
          }

          bool isStartBtn = (code == (START_STOP_BTN_ADDR & 0x7F));
          bool isValidMatrix = (code >= 1 && code <= 34 && (code % 10) >= 1 && (code % 10) <= 4 && (code / 10) < 4);
          if (!isStartBtn && !isValidMatrix) continue;

          if (pressed) {
            // 1-Key Rollover Lockout: block adjacent bleed while another key is held or pending
            if (isValidMatrix && activeMatrixCode != 0 && activeMatrixCode != code) {
              continue;
            }
            if (pendingKeyCode != 0 && pendingKeyCode != code) {
              continue;
            }

            bool wasHeld = keyHeld[code] && ((unsigned long)(now - lastKeyPressMs[code]) < 1500);
            bool sameKeyOk = ((unsigned long)(now - lastKeyPressMs[code]) >= 240);
            bool releaseBounceOk = ((unsigned long)(now - lastKeyReleaseMs[code]) >= 120);
            bool crossKeyOk = isStartBtn || (((unsigned long)(now - lastAnyKeyPressMs) >= 110) &&
                                             ((unsigned long)(now - lastAnyMatrixReleaseMs) >= 120));

            if (!wasHeld && sameKeyOk && releaseBounceOk && crossKeyOk && pendingKeyCode == 0) {
              keyHeld[code] = true;
              pendingKeyCode = code;
              pendingKeySinceMs = now;
            }
          } else {
            // Release event arrived: if key released BEFORE 55ms hold threshold, cancel it as a ghost spike!
            if (pendingKeyCode == code) {
              unsigned long heldDuration = (unsigned long)(now - pendingKeySinceMs);
              if (heldDuration >= MIN_VALID_PRESS_HOLD_MS) {
                pendingKeyCode = 0;
                dispatchConfirmedKey(code);
              } else {
                pendingKeyCode = 0;  // Rejected <55ms ghost glitch!
              }
            }

            if (keyHeld[code]) {
              keyHeld[code] = false;
              lastKeyReleaseMs[code] = now;
              if (isValidMatrix) {
                lastAnyMatrixReleaseMs = now;
              }
            }
            if (activeMatrixCode == code) {
              activeMatrixCode = 0;
            }
          }
        }
      }
    }
  }

  // Fire confirmed key once finger has steadily held the switch closed for >= 55ms
  if (pendingKeyCode != 0 && (unsigned long)(millis() - pendingKeySinceMs) >= MIN_VALID_PRESS_HOLD_MS) {
    uint8_t confirmed = pendingKeyCode;
    pendingKeyCode = 0;
    dispatchConfirmedKey(confirmed);
  }
}

// =====================================================================
// KORA MINIMAL VECTOR ICONOGRAPHY & UI PRIMITIVES
// =====================================================================
void drawMilkBottleIcon(int x, int y, uint16_t color, bool filled = false) {
  tft.fillRoundRect(x + 5, y, 10, 4, 1, color);       // Cap
  tft.drawRect(x + 6, y + 4, 8, 5, color);            // Neck
  tft.drawRoundRect(x + 2, y + 9, 16, 20, 4, color);  // Body
  if (filled) {
    tft.fillRoundRect(x + 4, y + 15, 12, 12, 2, KORA_MINT_BG);
  } else {
    tft.drawFastHLine(x + 5, y + 17, 10, color);
  }
}

void drawStarIcon(int x, int y, uint16_t color) {
  tft.fillTriangle(x + 10, y + 1, x + 4, y + 18, x + 16, y + 18, color);
  tft.fillTriangle(x + 1, y + 7, x + 19, y + 7, x + 10, y + 21, color);
}

void drawGiftIcon(int x, int y, uint16_t color) {
  tft.drawRoundRect(x + 2, y + 8, 18, 16, 2, color);  // Box base
  tft.fillRoundRect(x + 1, y + 5, 20, 5, 1, color);   // Ribbon lid
  tft.fillRect(x + 9, y + 5, 4, 19, color);           // Vertical ribbon
  tft.drawCircle(x + 8, y + 3, 2, color);             // Left bow
  tft.drawCircle(x + 14, y + 3, 2, color);            // Right bow
}

void drawSmartphoneIcon(int x, int y, uint16_t color, int w = 22, int h = 36) {
  tft.drawRoundRect(x, y, w, h, 4, color);
  tft.drawRoundRect(x + 1, y + 1, w - 2, h - 2, 3, color);
  tft.drawFastHLine(x + w / 2 - 3, y + 4, 6, color);  // Speaker
  tft.fillCircle(x + w / 2, y + h - 4, 2, color);     // Home dot
}

void drawContactlessCardIcon(int x, int y, int w, int h, uint16_t cardBg, uint16_t accent) {
  tft.fillRoundRect(x, y, w, h, 7, cardBg);
  tft.drawRoundRect(x, y, w, h, 7, accent);
  tft.fillRoundRect(x + 10, y + h / 2 - 6, 14, 11, 2, KORA_GOLD);
  int wx = x + w - 18;
  int wy = y + 14;
  tft.drawCircleHelper(wx, wy, 4, 0x06, KORA_WHITE);
  tft.drawCircleHelper(wx, wy, 7, 0x06, KORA_WHITE);
  tft.drawCircleHelper(wx, wy, 10, 0x06, KORA_WHITE);
}

void drawCheckmarkCircle(int cx, int cy, int r, uint16_t bgCol, uint16_t checkCol) {
  tft.fillCircle(cx, cy, r, bgCol);
  for (int t = -1; t <= 1; t++) {
    tft.drawLine(cx - r / 2 + 2, cy + t, cx - 2, cy + r / 2 - 2 + t, checkCol);
    tft.drawLine(cx - 2, cy + r / 2 - 2 + t, cx + r / 2 + 2, cy - r / 3 + t, checkCol);
  }
}

void drawSignalIndicator() {
  tft.fillRect(218, 2, 98, 26, KORA_WHITE);

  if (offlineMode) {
    tft.fillRoundRect(228, 6, 84, 18, 5, KORA_GOLD_BG);
    tft.drawRoundRect(228, 6, 84, 18, 5, KORA_GOLD);
    tft.setTextSize(1);
    tft.setTextColor(KORA_TEXT);
    tft.setCursor(236, 11);
    tft.print("OFFLINE");
    tft.fillCircle(300, 15, 3, KORA_GOLD);
    return;
  }

  int bars = 0;
  tft.setTextSize(1);
  tft.setCursor(224, 11);

  if (WiFi.status() == WL_CONNECTED) {
    tft.setTextColor(KORA_FOREST);
    tft.print("WiFi");
    long rssi = WiFi.RSSI();
    if (rssi >= -85) bars = 1;
    if (rssi >= -75) bars = 2;
    if (rssi >= -65) bars = 3;
    if (rssi >= -55) bars = 4;
  } else {
    tft.setTextColor(KORA_MUTED);
    tft.print("4G/GSM");
    if (gsmRSSI >= 0 && gsmRSSI <= 31) {
      bars = 1;
      if (gsmRSSI >= 8) bars = 2;
      if (gsmRSSI >= 14) bars = 3;
      if (gsmRSSI >= 20) bars = 4;
    }
  }

  int startX = 272;
  int baseY = 21;
  for (int i = 0; i < 4; i++) {
    int bh = 4 + i * 3;
    uint16_t col = (i < bars) ? KORA_MINT_ACCENT : KORA_BORDER;
    tft.fillRect(startX + i * 6, baseY - bh, 4, bh, col);
  }

  uint16_t mqttDot = client.connected() ? KORA_MINT_ACCENT : KORA_GOLD;
  tft.fillCircle(306, 15, 3, mqttDot);
}

void drawTopBar(const char* rightContext = "") {
  tft.fillRect(0, 0, 320, 30, KORA_WHITE);
  tft.drawFastHLine(0, 30, 320, KORA_BORDER);

  tft.fillRoundRect(10, 6, 18, 18, 5, KORA_FOREST);
  tft.fillCircle(19, 16, 4, KORA_MINT_BG);
  tft.fillTriangle(19, 8, 15, 15, 23, 15, KORA_MINT_BG);

  tft.setTextSize(2);
  tft.setTextColor(KORA_FOREST);
  tft.setCursor(34, 8);
  tft.print("KORA");

  if (rightContext && strlen(rightContext) > 0) {
    tft.setTextSize(1);
    tft.setTextColor(KORA_MUTED);
    tft.setCursor(92, 12);
    tft.print(rightContext);
  }

  drawSignalIndicator();
}

void drawPillButton(int x, int y, int w, int h, const char* label, bool primary) {
  if (primary) {
    tft.fillRoundRect(x, y, w, h, 8, KORA_FOREST);
    tft.setTextColor(KORA_WHITE);
  } else {
    tft.fillRoundRect(x, y, w, h, 8, KORA_WHITE);
    tft.drawRoundRect(x, y, w, h, 8, KORA_BORDER);
    tft.setTextColor(KORA_TEXT);
  }

  tft.setTextSize(1);
  int16_t tx = x + (w - (int)strlen(label) * 6) / 2;
  int16_t ty = y + (h - 8) / 2;
  tft.setCursor(max(x + 4, (int)tx), ty);
  tft.print(label);
}

// =====================================================================
// SCREEN 0 – STARTUP SPLASH SCREEN
// =====================================================================
void showSplash(const char* initStep, int progressPct) {
  static bool splashDrawn = false;
  if (!splashDrawn || progressPct == 0) {
    splashDrawn = true;
    tft.fillScreen(KORA_WHITE);

    tft.fillRoundRect(136, 42, 48, 48, 12, KORA_MINT_BG);
    delay(120);
    tft.fillRoundRect(142, 48, 36, 36, 9, KORA_FOREST);
    tft.fillCircle(160, 69, 8, KORA_WHITE);
    tft.fillTriangle(160, 54, 152, 68, 168, 68, KORA_WHITE);
    delay(180);

    tft.setTextSize(3);
    tft.setTextColor(KORA_FOREST);
    tft.setCursor(116, 102);
    tft.print("KORA");

    tft.setTextSize(1);
    tft.setTextColor(KORA_MUTED);
    tft.setCursor(92, 134);
    tft.print("Freshness, made simple.");

    tft.fillRoundRect(80, 176, 160, 6, 3, KORA_MINT_BG);
  }

  int fillW = constrain((160 * progressPct) / 100, 6, 160);
  tft.fillRoundRect(80, 176, fillW, 6, 3, KORA_FOREST);

  tft.fillRect(40, 192, 240, 18, KORA_WHITE);
  tft.setTextSize(1);
  tft.setTextColor(KORA_MUTED);
  int16_t sx = (320 - (int)strlen(initStep) * 6) / 2;
  tft.setCursor(max(20, (int)sx), 196);
  tft.print(initStep);
}

// =====================================================================
// SCREEN 1 – WELCOME HOME SCREEN (State 0)
// =====================================================================
void showWelcomeHome() {
  tft.fillScreen(KORA_BG);
  drawTopBar("Milk ATM");

  tft.setTextSize(2);
  tft.setTextColor(KORA_TEXT);
  tft.setCursor(12, 38);
  tft.print("Welcome to KORA");

  tft.setTextSize(1);
  tft.setTextColor(KORA_MUTED);
  tft.setCursor(12, 58);
  tft.print("Fresh milk, anytime.");

  int c1 = 10, cy = 74, cw = 96, ch = 112;
  tft.fillRoundRect(c1, cy, cw, ch, 8, KORA_FOREST);
  tft.fillRoundRect(c1 + 8, cy + 8, 22, 14, 4, KORA_MINT_ACCENT);
  tft.setTextSize(1);
  tft.setTextColor(KORA_WHITE);
  tft.setCursor(c1 + 13, cy + 11);
  tft.print("1");
  drawMilkBottleIcon(c1 + 38, cy + 20, KORA_WHITE, false);
  tft.setTextColor(KORA_WHITE);
  tft.setCursor(c1 + 18, cy + 58);
  tft.print("BUY MILK");
  tft.setTextColor(KORA_MINT_BG);
  tft.setCursor(c1 + 10, cy + 76);
  tft.print("Get fresh milk");
  tft.setCursor(c1 + 16, cy + 88);
  tft.print("in seconds.");

  int c2 = 112;
  tft.fillRoundRect(c2, cy, cw, ch, 8, KORA_WHITE);
  tft.drawRoundRect(c2, cy, cw, ch, 8, KORA_BORDER);
  tft.fillRoundRect(c2 + 8, cy + 8, 22, 14, 4, KORA_MINT_BG);
  tft.setTextColor(KORA_FOREST);
  tft.setCursor(c2 + 16, cy + 11);
  tft.print("2");
  drawStarIcon(c2 + 38, cy + 22, KORA_GOLD);
  tft.setTextColor(KORA_TEXT);
  tft.setCursor(c2 + 12, cy + 58);
  tft.print("CHECK POINTS");
  tft.setTextColor(KORA_MUTED);
  tft.setCursor(c2 + 18, cy + 76);
  tft.print("View your");
  tft.setCursor(c2 + 8, cy + 88);
  tft.print("loyalty rewards");

  int c3 = 214;
  tft.fillRoundRect(c3, cy, cw, ch, 8, KORA_WHITE);
  tft.drawRoundRect(c3, cy, cw, ch, 8, KORA_BORDER);
  tft.fillRoundRect(c3 + 8, cy + 8, 22, 14, 4, KORA_MINT_BG);
  tft.setTextColor(KORA_FOREST);
  tft.setCursor(c3 + 16, cy + 11);
  tft.print("3");
  drawGiftIcon(c3 + 37, cy + 22, KORA_FOREST);
  tft.setTextColor(KORA_TEXT);
  tft.setCursor(c3 + 9, cy + 58);
  tft.print("REDEEM POINTS");
  tft.setTextColor(KORA_MUTED);
  tft.setCursor(c3 + 15, cy + 76);
  tft.print("Enjoy milk");
  tft.setCursor(c3 + 9, cy + 88);
  tft.print("using points.");

  tft.fillRect(0, 194, 320, 46, KORA_WHITE);
  tft.drawFastHLine(0, 194, 320, KORA_BORDER);

  tft.fillRoundRect(10, 200, 112, 18, 5, KORA_MINT_BG);
  tft.setTextColor(KORA_FOREST);
  tft.setCursor(18, 205);
  tft.print("KES " + String((int)pricePerLitre) + " / Litre");

  tft.setTextColor(KORA_MUTED);
  tft.setCursor(128, 205);
  tft.print("Press 1, 2 or 3 on pad");

  tft.setTextColor(KORA_FOREST_DARK);
  tft.setCursor(12, 224);
  tft.print("Every purchase brings you closer to rewards.");
}

// =====================================================================
// SCREEN 2 – ENTER AMOUNT OR QUANTITY (State 2)
// =====================================================================
void showOrderInputScreen(bool fullRedraw) {
  static bool lastRenderedMode = false;
  computeOrderTotals();

  if (fullRedraw) {
    tft.fillScreen(KORA_BG);
    drawTopBar("Buy Milk");

    tft.setTextSize(1);
    tft.setTextColor(KORA_TEXT);
    tft.setCursor(14, 37);
    tft.print("How much milk would you like?");

    tft.setTextColor(KORA_FOREST);
    tft.setCursor(202, 37);
    tft.print("[A: KES / ML]");

    tft.fillRoundRect(14, 86, 292, 66, 8, KORA_WHITE);
    tft.drawRoundRect(14, 86, 292, 66, 8, KORA_FOREST);

    drawPillButton(14, 202, 84, 28, "* Cancel", false);
    drawPillButton(106, 202, 82, 28, "C Delete", false);
    drawPillButton(196, 202, 110, 28, "# Continue ->", true);
  }

  if (fullRedraw || lastRenderedMode != inputByML) {
    lastRenderedMode = inputByML;
    int tabY = 52;
    tft.fillRoundRect(14, tabY, 142, 26, 6, !inputByML ? KORA_FOREST : KORA_WHITE);
    if (inputByML) tft.drawRoundRect(14, tabY, 142, 26, 6, KORA_BORDER);
    tft.setTextSize(1);
    tft.setTextColor(!inputByML ? KORA_WHITE : KORA_MUTED);
    tft.setCursor(31, tabY + 9);
    tft.print("Enter Amount (KES)");

    tft.fillRoundRect(164, tabY, 142, 26, 6, inputByML ? KORA_FOREST : KORA_WHITE);
    if (!inputByML) tft.drawRoundRect(164, tabY, 142, 26, 6, KORA_BORDER);
    tft.setTextColor(inputByML ? KORA_WHITE : KORA_MUTED);
    tft.setCursor(178, tabY + 9);
    tft.print("Enter Quantity (ML)");
  }

  // Update inner numerical readout cleanly without border flicker
  tft.fillRect(22, 92, 276, 54, KORA_WHITE);

  tft.setTextSize(1);
  tft.setTextColor(KORA_MUTED);
  tft.setCursor(24, 95);
  tft.print(inputByML ? "ENTER QUANTITY (ML)" : "ENTER AMOUNT (KES)");

  tft.setTextSize(3);
  tft.setTextColor(KORA_TEXT);
  tft.setCursor(24, 114);
  String shown = rawOrderInput.length() > 0 ? rawOrderInput : "0";
  if (shown.length() > 6) shown = shown.substring(shown.length() - 6);
  tft.print(shown);

  tft.setTextSize(2);
  tft.setTextColor(KORA_FOREST);
  tft.print(inputByML ? " ML" : " KES");

  // Full-width live conversion banner
  tft.fillRoundRect(14, 160, 292, 34, 6, KORA_MINT_BG);
  if (rawOrderInput.toInt() > 0) {
    tft.setTextSize(2);
    tft.setTextColor(KORA_FOREST_DARK);
    tft.setCursor(24, 169);
    if (inputByML) {
      tft.print("Total: KES " + formatNumberWithCommas(orderAmountKES));
    } else {
      tft.print("Milk: " + formatNumberWithCommas((long)dispenseVolumeML) + " ML");
    }
  } else {
    tft.setTextSize(1);
    tft.setTextColor(KORA_FOREST_DARK);
    tft.setCursor(24, 173);
    tft.print("Current Rate: KES " + String((int)pricePerLitre) + " / Litre (1,000 ML)");
  }
}

// =====================================================================
// SCREEN 3 – CONFIRM YOUR ORDER (State 3)
// =====================================================================
void showConfirmOrderScreen() {
  tft.fillScreen(KORA_BG);
  drawTopBar("Order Summary");

  tft.setTextSize(2);
  tft.setTextColor(KORA_TEXT);
  tft.setCursor(12, 38);
  tft.print("Confirm Your Order");

  tft.fillRoundRect(12, 64, 84, 126, 8, KORA_MINT_BG);
  tft.fillRoundRect(42, 78, 24, 8, 2, KORA_FOREST);
  tft.fillRect(46, 86, 16, 12, KORA_WHITE);
  tft.drawRect(46, 86, 16, 12, KORA_FOREST);
  tft.fillRoundRect(32, 98, 44, 68, 8, KORA_WHITE);
  tft.fillRoundRect(35, 118, 38, 45, 6, KORA_MINT_ACCENT);
  tft.drawRoundRect(32, 98, 44, 68, 8, KORA_FOREST);
  tft.setTextSize(1);
  tft.setTextColor(KORA_FOREST_DARK);
  tft.setCursor(24, 174);
  tft.print("Fresh Milk");

  tft.fillRoundRect(104, 64, 204, 126, 8, KORA_WHITE);
  tft.drawRoundRect(104, 64, 204, 126, 8, KORA_BORDER);

  tft.setTextSize(1);
  tft.setTextColor(KORA_MUTED);
  tft.setCursor(116, 76);
  tft.print("QUANTITY SELECTED");
  tft.setTextSize(2);
  tft.setTextColor(KORA_TEXT);
  tft.setCursor(116, 90);
  tft.print(formatNumberWithCommas((long)dispenseVolumeML) + " ML");

  tft.drawFastHLine(116, 114, 180, KORA_BORDER);

  tft.setTextSize(1);
  tft.setTextColor(KORA_MUTED);
  tft.setCursor(116, 122);
  tft.print("TOTAL AMOUNT");
  tft.setTextSize(2);
  tft.setTextColor(KORA_FOREST);
  tft.setCursor(116, 136);
  tft.print("KES " + formatNumberWithCommas(orderAmountKES));

  tft.fillRoundRect(116, 160, 180, 22, 5, KORA_GOLD_BG);
  tft.setTextSize(1);
  tft.setTextColor(KORA_FOREST_DARK);
  tft.setCursor(124, 167);
  tft.print("+ Earn " + String(estimatedPtsEarned) + " KORA Points!");

  drawPillButton(12, 200, 116, 30, "1: Edit Order", false);
  drawPillButton(136, 200, 172, 30, "#: Confirm & Continue", true);
}

// =====================================================================
// SCREEN 4 – SELECT PAYMENT METHOD (State 4)
// =====================================================================
void showSelectPaymentMethod() {
  tft.fillScreen(KORA_BG);
  drawTopBar("Checkout");

  tft.setTextSize(1);
  tft.setTextColor(KORA_MUTED);
  tft.setCursor(12, 38);
  tft.print("Choose your payment method");

  String amtBadge = "TOTAL: KES " + formatNumberWithCommas(orderAmountKES);
  tft.fillRoundRect(190, 34, 118, 20, 5, KORA_MINT_BG);
  tft.setTextColor(KORA_FOREST);
  tft.setCursor(198, 40);
  tft.print(amtBadge);

  tft.fillRoundRect(12, 62, 144, 128, 8, KORA_WHITE);
  tft.drawRoundRect(12, 62, 144, 128, 8, KORA_MPESA_GREEN);
  tft.fillRoundRect(22, 72, 124, 24, 5, KORA_MPESA_GREEN);
  tft.setTextSize(2);
  tft.setTextColor(KORA_WHITE);
  tft.setCursor(38, 76);
  tft.print("M-PESA");

  drawSmartphoneIcon(73, 104, KORA_MPESA_GREEN, 22, 34);
  tft.setTextSize(1);
  tft.setTextColor(KORA_TEXT);
  tft.setCursor(30, 148);
  tft.print("Pay securely");
  tft.setTextColor(KORA_MUTED);
  tft.setCursor(30, 160);
  tft.print("using M-PESA");
  tft.setTextColor(KORA_MPESA_GREEN);
  tft.setCursor(44, 175);
  tft.print("[Press 1]");

  tft.fillRoundRect(164, 62, 144, 128, 8, KORA_WHITE);
  tft.drawRoundRect(164, 62, 144, 128, 8, KORA_FOREST);
  drawContactlessCardIcon(198, 76, 76, 48, KORA_FOREST, KORA_FOREST_DARK);

  tft.setTextSize(2);
  tft.setTextColor(KORA_TEXT);
  tft.setCursor(212, 132);
  tft.print("CARD");
  tft.setTextSize(1);
  tft.setTextColor(KORA_MUTED);
  tft.setCursor(184, 154);
  tft.print("Tap your KORA card");
  tft.setTextColor(KORA_FOREST);
  tft.setCursor(208, 175);
  tft.print("[Press 2]");

  drawPillButton(12, 200, 110, 30, "*: Back / Cancel", false);
}

// =====================================================================
// SCREEN 4B – M-PESA PHONE ENTRY (State 41)
// =====================================================================
void showMpesaPhoneScreen(bool fullRedraw) {
  if (fullRedraw) {
    tft.fillScreen(KORA_BG);
    drawTopBar("M-PESA Express");

    tft.fillRoundRect(12, 40, 296, 26, 6, KORA_MINT_BG);
    tft.setTextSize(1);
    tft.setTextColor(KORA_FOREST_DARK);
    tft.setCursor(22, 49);
    tft.print("Paying KES " + formatNumberWithCommas(orderAmountKES) + " for " + formatNumberWithCommas((long)dispenseVolumeML) + " ML");

    tft.setTextSize(1);
    tft.setTextColor(KORA_TEXT);
    tft.setCursor(16, 78);
    tft.print("Enter your M-PESA phone number:");

    tft.fillRoundRect(16, 94, 288, 52, 8, KORA_WHITE);
    tft.drawRoundRect(16, 94, 288, 52, 8, KORA_MPESA_GREEN);

    drawPillButton(16, 198, 90, 30, "* Cancel", false);
    drawPillButton(114, 198, 72, 30, "C Clear", false);
    drawPillButton(194, 198, 110, 30, "# Send Prompt", true);
  }

  tft.fillRect(24, 102, 272, 36, KORA_WHITE);
  tft.setTextSize(3);
  tft.setTextColor(KORA_TEXT);
  tft.setCursor(28, 109);
  if (phoneNumber.length() == 0) {
    tft.setTextColor(KORA_MUTED);
    tft.print("07________");
  } else {
    tft.print(phoneNumber);
  }
}

// =====================================================================
// SCREEN 5 – PAYMENT PROCESSING (M-PESA & CARD)
// =====================================================================
void showMpesaWaitingScreen(bool fullRedraw) {
  if (fullRedraw) {
    tft.fillScreen(KORA_WHITE);
    drawTopBar("M-PESA Payment");

    drawSmartphoneIcon(142, 46, KORA_MPESA_GREEN, 36, 58);
    tft.fillRoundRect(148, 60, 24, 26, 3, KORA_MINT_BG);
    tft.setTextSize(1);
    tft.setTextColor(KORA_MPESA_GREEN);
    tft.setCursor(151, 69);
    tft.print("PIN");

    tft.setTextSize(2);
    tft.setTextColor(KORA_TEXT);
    tft.setCursor(64, 116);
    tft.print("Check your phone.");

    tft.setTextSize(1);
    tft.setTextColor(KORA_MUTED);
    tft.setCursor(32, 142);
    tft.print("Enter your M-PESA PIN to complete payment.");

    drawPillButton(105, 202, 110, 26, "* Cancel Order", false);
  }

  for (int i = 0; i < 4; i++) {
    uint16_t col = (i == (animStep % 4)) ? KORA_MPESA_GREEN : KORA_MINT_BG;
    tft.fillCircle(130 + i * 20, 174, 5, col);
  }
}

void showCardWaitingScreen(bool fullRedraw) {
  if (fullRedraw) {
    tft.fillScreen(KORA_WHITE);
    drawTopBar("Card Payment");

    drawContactlessCardIcon(112, 46, 96, 58, KORA_FOREST, KORA_MINT_ACCENT);

    tft.setTextSize(2);
    tft.setTextColor(KORA_TEXT);
    tft.setCursor(80, 116);
    tft.print("Tap your card");

    tft.setTextSize(1);
    tft.setTextColor(KORA_MUTED);
    tft.setCursor(44, 138);
    tft.print("Tap your card to complete KES " + String(orderAmountKES) + " payment");

    tft.fillRoundRect(50, 154, 220, 32, 6, KORA_BG);
    tft.drawRoundRect(50, 154, 220, 32, 6, KORA_BORDER);

    drawPillButton(16, 198, 90, 28, "* Cancel", false);
    drawPillButton(204, 198, 100, 28, "# Verify UID", true);
  }

  tft.fillRect(58, 160, 204, 20, KORA_BG);
  tft.setTextSize(2);
  tft.setCursor(64, 163);
  if (cardUid.length() == 0) {
    tft.setTextColor(KORA_MUTED);
    tft.setTextSize(1);
    tft.setCursor(70, 166);
    tft.print("Or key Card UID + press #");
  } else {
    tft.setTextColor(KORA_FOREST);
    tft.print(cardUid);
  }
}

// =====================================================================
// SAFETY READY PROMPT BEFORE OPENING NOZZLE (State 59)
// =====================================================================
void showReadyToPourScreen() {
  tft.fillScreen(KORA_WHITE);
  drawTopBar("Ready to Dispense");

  drawCheckmarkCircle(160, 62, 20, KORA_MINT_BG, KORA_FOREST);

  tft.setTextSize(2);
  tft.setTextColor(KORA_FOREST);
  tft.setCursor(58, 92);
  tft.print("Payment Verified!");

  tft.setTextSize(1);
  tft.setTextColor(KORA_TEXT);
  tft.setCursor(40, 116);
  tft.print("Place your bottle under the milk nozzle.");

  tft.fillRoundRect(30, 134, 260, 34, 6, KORA_MINT_BG);
  tft.setTextSize(2);
  tft.setTextColor(KORA_FOREST_DARK);
  String vStr = formatNumberWithCommas((long)dispenseVolumeML) + " ML Ready";
  int16_t vx = (320 - (int)vStr.length() * 12) / 2;
  tft.setCursor(max(36, (int)vx), 143);
  tft.print(vStr);

  // Prominent "Press Start Button" Call-to-Action (0x8F)
  tft.fillRoundRect(24, 180, 272, 46, 10, KORA_FOREST);
  tft.setTextSize(2);
  tft.setTextColor(KORA_WHITE);
  const char* btnLabel = "Press Start Button";
  int16_t bx = (320 - (int)strlen(btnLabel) * 12) / 2;
  tft.setCursor(bx, 195);
  tft.print(btnLabel);
}

// =====================================================================
// SCREEN 6 – DISPENSING MILK (WITH INSTANT 0x8F PAUSE & RESUME UI)
// =====================================================================
void setDispensingPausedUI(bool paused, const char* activeHeading) {
  // Update Heading without full-screen flicker
  tft.fillRect(14, 35, 296, 22, KORA_WHITE);
  tft.setTextSize(2);
  tft.setCursor(14, 38);
  if (paused) {
    tft.setTextColor(KORA_GOLD);
    tft.print("Dispensing Paused");
  } else {
    tft.setTextColor(KORA_TEXT);
    tft.print(activeHeading);
  }

  // If paused, clear the falling milk stream above the bottle liquid surface
  if (paused) {
    float targetML = (state == 92) ? cleaningVolumeTarget : dispenseVolumeML;
    float pct = (targetML > 0) ? constrain((dispensedML / targetML) * 100.0f, 0.0f, 100.0f) : 50.0f;
    int fillH = (int)((pct / 100.0f) * 112);
    int surfaceY = 212 - fillH;
    if (surfaceY > 75) {
      tft.fillRect(52, 75, 12, min(16, surfaceY - 75), KORA_WHITE);
      if (surfaceY > 95) {
        tft.fillRect(52, 95, 12, surfaceY - 95, KORA_WHITE);
      }
      tft.drawRoundRect(24, 92, 68, 124, 10, KORA_FOREST);
      tft.drawRoundRect(25, 93, 66, 122, 9, KORA_BORDER);
    }
  }

  // Update Bottom Pause / Resume Action Button
  if (paused) {
    tft.fillRoundRect(112, 190, 196, 36, 7, KORA_FOREST);
    tft.setTextSize(1);
    tft.setTextColor(KORA_WHITE);
    tft.setCursor(156, 198);
    tft.print("Press Start Button");
    tft.setTextColor(KORA_MINT_BG);
    tft.setCursor(150, 211);
    tft.print("to Resume Dispensing");
  } else {
    tft.fillRoundRect(112, 190, 196, 36, 7, KORA_BG);
    tft.drawRoundRect(112, 190, 196, 36, 7, KORA_BORDER);
    tft.setTextSize(1);
    tft.setTextColor(KORA_FOREST_DARK);
    tft.setCursor(147, 198);
    tft.print("Press Start/Stop Btn");
    tft.setTextColor(KORA_MUTED);
    tft.setCursor(153, 211);
    tft.print("to Pause Dispensing");
  }
}

void drawDispensingScreenShell(const char* heading) {
  tft.fillScreen(KORA_WHITE);
  drawTopBar("Dispensing");

  tft.fillRoundRect(44, 66, 28, 8, 2, KORA_FOREST);
  tft.drawRoundRect(24, 92, 68, 124, 10, KORA_FOREST);
  tft.drawRoundRect(25, 93, 66, 122, 9, KORA_BORDER);

  tft.fillRoundRect(112, 162, 196, 20, 6, KORA_MINT_BG);
  tft.drawRoundRect(112, 162, 196, 20, 6, KORA_BORDER);

  setDispensingPausedUI(false, heading);
}

void updateDispensingScreenLive(float currentML, float targetML, uint8_t streamPhase) {
  float pct = (targetML > 0) ? constrain((currentML / targetML) * 100.0f, 0.0f, 100.0f) : 50.0f;

  int bottleInnerX = 28;
  int bottleInnerW = 60;
  int bottleBottomY = 212;
  int maxFillH = 112;
  int fillH = (int)((pct / 100.0f) * maxFillH);

  int surfaceY = bottleBottomY - fillH;
  if (surfaceY > 75) {
    tft.fillRect(54, 75, 8, surfaceY - 75, KORA_MINT_BG);
    int dropY = 78 + (streamPhase * 9) % max(10, surfaceY - 80);
    tft.fillCircle(58, dropY, 3, KORA_MINT_ACCENT);
    tft.drawFastHLine(24, 92, 68, KORA_FOREST);
    tft.drawFastHLine(25, 93, 66, KORA_BORDER);
  }

  if (fillH > 2) {
    tft.fillRoundRect(bottleInnerX, surfaceY, bottleInnerW, fillH, 5, KORA_MINT_BG);
    tft.drawFastHLine(bottleInnerX + 2, surfaceY, bottleInnerW - 4, KORA_MINT_ACCENT);
  }

  tft.fillRect(112, 70, 196, 42, KORA_WHITE);
  tft.setTextSize(4);
  tft.setTextColor(KORA_FOREST);
  tft.setCursor(112, 74);
  if (targetML > 0) {
    tft.print((int)pct);
    tft.print("%");
  } else {
    tft.setTextSize(2);
    tft.print("FLUSHING");
  }

  tft.fillRect(112, 120, 198, 26, KORA_WHITE);
  tft.setTextSize(2);
  tft.setTextColor(KORA_TEXT);
  tft.setCursor(112, 124);
  tft.print(formatNumberWithCommas((long)currentML));
  tft.print(" ML");

  if (targetML > 0) {
    tft.setTextSize(1);
    tft.setTextColor(KORA_MUTED);
    tft.setCursor(112, 146);
    tft.print("of " + formatNumberWithCommas((long)targetML) + " ML requested");
  }

  int barFillW = (int)((pct / 100.0f) * 192.0f);
  if (barFillW > 2) {
    tft.fillRoundRect(114, 164, barFillW, 16, 4, KORA_FOREST);
  }
}

// =====================================================================
// SCREEN 7 – THANK YOU & LOYALTY REWARDS (State 7)
// =====================================================================
void showThankYouScreen() {
  tft.fillScreen(KORA_WHITE);
  drawTopBar("Receipt");

  drawStarIcon(52, 42, KORA_GOLD);
  drawStarIcon(248, 46, KORA_GOLD);
  tft.fillCircle(94, 52, 3, KORA_MINT_ACCENT);
  tft.fillCircle(224, 56, 3, KORA_MINT_ACCENT);
  drawCheckmarkCircle(160, 56, 18, KORA_FOREST, KORA_WHITE);

  tft.setTextSize(1);
  tft.setTextColor(KORA_FOREST);
  tft.setCursor(62, 82);
  tft.print("Thank you for choosing KORA!");

  tft.setTextColor(KORA_MUTED);
  tft.setCursor(94, 95);
  tft.print("Enjoy your fresh milk.");

  tft.fillRoundRect(16, 110, 288, 52, 7, KORA_BG);
  tft.drawRoundRect(16, 110, 288, 52, 7, KORA_BORDER);

  tft.setTextColor(KORA_MUTED);
  tft.setCursor(28, 120);
  tft.print("QUANTITY");
  tft.setCursor(132, 120);
  tft.print("PAID");
  tft.setCursor(220, 120);
  tft.print("POINTS");

  tft.setTextSize(2);
  tft.setTextColor(KORA_TEXT);
  tft.setCursor(28, 136);
  tft.print(String((int)dispensedML) + "mL");

  tft.setTextColor(KORA_FOREST);
  tft.setCursor(124, 136);
  tft.print("KES " + String(orderAmountKES));

  tft.setTextColor(KORA_GOLD);
  tft.setCursor(224, 136);
  tft.print("+" + String(estimatedPtsEarned));

  tft.fillRoundRect(16, 170, 288, 56, 8, KORA_FOREST);
  tft.setTextSize(2);
  tft.setTextColor(KORA_WHITE);
  String earnStr = "EARNED " + String(estimatedPtsEarned) + " POINTS!";
  int16_t ex = (320 - (int)earnStr.length() * 12) / 2;
  tft.setCursor(max(24, (int)ex), 180);
  tft.print(earnStr);

  tft.setTextSize(1);
  tft.setTextColor(KORA_MINT_BG);
  String balStr = (availablePoints > 0)
                    ? ("Updated Loyalty Balance: " + String(availablePoints + estimatedPtsEarned) + " Pts")
                    : "Points added to your KORA rewards!";
  int16_t bx = (320 - (int)balStr.length() * 6) / 2;
  tft.setCursor(max(24, (int)bx), 206);
  tft.print(balStr);
}

// =====================================================================
// LOYALTY JOURNEY SCREENS (L1 – L5)
// =====================================================================
void showLoyaltyIdentifyScreen(bool fullRedraw) {
  if (fullRedraw) {
    tft.fillScreen(KORA_BG);
    drawTopBar("KORA Rewards");

    tft.setTextSize(2);
    tft.setTextColor(KORA_TEXT);
    tft.setCursor(16, 38);
    tft.print("Welcome back!");

    drawContactlessCardIcon(16, 66, 92, 58, KORA_FOREST, KORA_MINT_ACCENT);
    tft.setTextSize(1);
    tft.setTextColor(KORA_WHITE);
    tft.setCursor(26, 108);
    tft.print("KORA REWARDS");

    tft.setTextColor(KORA_MUTED);
    tft.setCursor(118, 70);
    tft.print("Tap your KORA loyalty");
    tft.setCursor(118, 82);
    tft.print("card or enter phone:");

    tft.fillRoundRect(16, 134, 288, 48, 8, KORA_WHITE);
    tft.drawRoundRect(16, 134, 288, 48, 8, KORA_FOREST);

    drawPillButton(16, 196, 92, 30, "* Back Home", false);
    drawPillButton(116, 196, 70, 30, "C Clear", false);
    drawPillButton(194, 196, 110, 30, "# Continue ->", true);
  }

  tft.fillRect(24, 142, 272, 32, KORA_WHITE);
  tft.setTextSize(2);
  if (phoneNumber.length() == 0) {
    tft.setTextColor(KORA_MUTED);
    tft.setCursor(28, 150);
    tft.print("Phone: 07________");
  } else {
    tft.setTextColor(KORA_TEXT);
    tft.setCursor(28, 150);
    tft.print(phoneNumber);
  }
}

void showLoyaltyDashboard() {
  tft.fillScreen(KORA_BG);
  drawTopBar("Loyalty Dashboard");

  tft.setTextSize(1);
  tft.setTextColor(KORA_FOREST);
  tft.setCursor(14, 38);
  tft.print("Hello, " + customerName.substring(0, 18) + "!");

  tft.fillRoundRect(12, 52, 152, 86, 8, KORA_FOREST);
  tft.setTextColor(KORA_MINT_BG);
  tft.setCursor(22, 62);
  tft.print("AVAILABLE POINTS");

  tft.setTextSize(3);
  tft.setTextColor(KORA_WHITE);
  tft.setCursor(22, 80);
  tft.print(availablePoints);

  tft.setTextSize(1);
  tft.setTextColor(KORA_MINT_BG);
  tft.setCursor(22, 116);
  tft.print("Worth ~" + String((int)round(availableLitres * 1000)) + " ML Milk");

  tft.fillRoundRect(172, 52, 136, 86, 8, KORA_WHITE);
  tft.drawRoundRect(172, 52, 136, 86, 8, KORA_BORDER);

  tft.setTextColor(KORA_MUTED);
  tft.setCursor(182, 62);
  tft.print("Earned:   ");
  tft.setTextColor(KORA_TEXT);
  tft.print(String(max(availablePoints, totalPtsEarned)) + " pts");

  tft.setTextColor(KORA_MUTED);
  tft.setCursor(182, 86);
  tft.print("Redeemed: ");
  tft.setTextColor(KORA_TEXT);
  tft.print(String(totalPtsRedeemed) + " pts");

  tft.drawFastHLine(182, 104, 116, KORA_BORDER);
  tft.setTextColor(KORA_FOREST);
  tft.setCursor(182, 114);
  tft.print("Value: KES " + String((int)(availablePoints * pointValueKes)));

  drawPillButton(12, 150, 296, 36, "PRESS # OR 1 TO REDEEM MILK POINTS", true);
  drawPillButton(12, 196, 130, 30, "* Back to Welcome", false);
}

void showRedeemPointsScreen(bool fullRedraw) {
  int pts = pointsToRedeem.toInt();
  float kesEq = pts * pointValueKes;
  int mlEq = (pricePerLitre > 0) ? (int)round((kesEq / pricePerLitre) * 1000.0f) : 0;

  if (fullRedraw) {
    tft.fillScreen(KORA_BG);
    drawTopBar("Redeem Points");

    tft.fillRoundRect(12, 38, 296, 24, 5, KORA_MINT_BG);
    tft.setTextSize(1);
    tft.setTextColor(KORA_FOREST_DARK);
    tft.setCursor(20, 46);
    tft.print("Available Balance: " + String(availablePoints) + " Points (" + String(availableLitres, 1) + " L)");

    tft.setTextColor(KORA_TEXT);
    tft.setCursor(14, 72);
    tft.print("Enter points to redeem:");

    tft.fillRoundRect(14, 86, 292, 50, 8, KORA_WHITE);
    tft.drawRoundRect(14, 86, 292, 50, 8, KORA_FOREST);

    drawPillButton(14, 198, 90, 30, "* Cancel", false);
    drawPillButton(112, 198, 74, 30, "C Delete", false);
    drawPillButton(194, 198, 112, 30, "# Continue ->", true);
  }

  tft.fillRect(22, 94, 276, 34, KORA_WHITE);
  tft.setTextSize(3);
  tft.setTextColor(KORA_TEXT);
  tft.setCursor(26, 100);
  tft.print(pointsToRedeem.length() > 0 ? pointsToRedeem : "0");
  tft.setTextSize(1);
  tft.setTextColor(KORA_FOREST);
  tft.print(" PTS");

  tft.fillRoundRect(14, 146, 292, 40, 6, KORA_WHITE);
  tft.drawRoundRect(14, 146, 292, 40, 6, KORA_BORDER);
  tft.setTextSize(1);
  tft.setTextColor(KORA_MUTED);
  tft.setCursor(24, 155);
  tft.print("EQUIVALENT MILK REWARD:");
  tft.setTextSize(2);
  tft.setTextColor(KORA_FOREST);
  tft.setCursor(24, 167);
  tft.print(formatNumberWithCommas(mlEq) + " ML  (KES " + String((int)kesEq) + ")");
}

void showRedeemConfirmScreen() {
  int pts = pointsToRedeem.toInt();
  float kesEq = pts * pointValueKes;
  int mlEq = (pricePerLitre > 0) ? (int)round((kesEq / pricePerLitre) * 1000.0f) : 0;
  int remPts = max(0, availablePoints - pts);

  tft.fillScreen(KORA_BG);
  drawTopBar("Confirm Redemption");

  tft.setTextSize(2);
  tft.setTextColor(KORA_TEXT);
  tft.setCursor(14, 38);
  tft.print("Redemption Summary");

  tft.fillRoundRect(14, 62, 292, 124, 8, KORA_WHITE);
  tft.drawRoundRect(14, 62, 292, 124, 8, KORA_BORDER);

  tft.setTextSize(1);
  tft.setTextColor(KORA_MUTED);
  tft.setCursor(28, 76);
  tft.print("Points Being Used:");
  tft.setTextSize(2);
  tft.setTextColor(KORA_GOLD);
  tft.setCursor(186, 72);
  tft.print(String(pts) + " Pts");

  tft.drawFastHLine(28, 98, 264, KORA_BORDER);

  tft.setTextSize(1);
  tft.setTextColor(KORA_MUTED);
  tft.setCursor(28, 110);
  tft.print("Milk Quantity:");
  tft.setTextSize(2);
  tft.setTextColor(KORA_FOREST);
  tft.setCursor(186, 106);
  tft.print(String(mlEq) + " ML");

  tft.drawFastHLine(28, 132, 264, KORA_BORDER);

  tft.setTextSize(1);
  tft.setTextColor(KORA_MUTED);
  tft.setCursor(28, 148);
  tft.print("Remaining Balance:");
  tft.setTextSize(2);
  tft.setTextColor(KORA_TEXT);
  tft.setCursor(186, 144);
  tft.print(String(remPts) + " Pts");

  drawPillButton(14, 198, 114, 30, "1: Edit Points", false);
  drawPillButton(136, 198, 170, 30, "#: Confirm & Verify", true);
}

void showOtpInputScreen(bool fullRedraw) {
  if (fullRedraw) {
    tft.fillScreen(KORA_BG);
    drawTopBar("Security Code");

    tft.setTextSize(2);
    tft.setTextColor(KORA_TEXT);
    tft.setCursor(16, 42);
    tft.print("Enter 4-Digit SMS Code");

    tft.setTextSize(1);
    tft.setTextColor(KORA_MUTED);
    tft.setCursor(16, 66);
    tft.print("Sent to your phone to authorize points.");

    tft.fillRoundRect(40, 92, 240, 56, 8, KORA_WHITE);
    tft.drawRoundRect(40, 92, 240, 56, 8, KORA_FOREST);

    drawPillButton(16, 198, 96, 30, "* Cancel", false);
    drawPillButton(194, 198, 110, 30, "# Verify OTP", true);
  }

  tft.fillRect(52, 102, 216, 36, KORA_WHITE);
  tft.setTextSize(3);
  tft.setTextColor(KORA_FOREST);
  tft.setCursor(98, 109);
  String padded = pointsOtpInput;
  while (padded.length() < 4) padded += "_";
  for (int i = 0; i < 4; i++) {
    tft.print(padded[i]);
    if (i < 3) tft.print(" ");
  }
}

void showRedemptionSuccessScreen() {
  tft.fillScreen(KORA_WHITE);
  drawTopBar("Rewards Redeemed");

  drawStarIcon(56, 44, KORA_GOLD);
  drawStarIcon(244, 44, KORA_GOLD);
  drawCheckmarkCircle(160, 58, 20, KORA_FOREST, KORA_WHITE);

  tft.setTextSize(2);
  tft.setTextColor(KORA_FOREST);
  tft.setCursor(44, 86);
  tft.print("Redemption Success!");

  tft.fillRoundRect(18, 114, 284, 72, 8, KORA_MINT_BG);
  tft.setTextSize(1);
  tft.setTextColor(KORA_FOREST_DARK);

  tft.setCursor(32, 126);
  tft.print("Milk Dispensed:     " + formatNumberWithCommas((long)dispensedML) + " ML");
  tft.setCursor(32, 146);
  tft.print("Points Redeemed:    " + String(redeemedPtsUsed) + " Points");
  tft.setCursor(32, 166);
  tft.print("Updated Balance:    " + String(max(0, availablePoints)) + " Points");

  tft.setTextColor(KORA_MUTED);
  tft.setCursor(58, 204);
  tft.print("Thank you for being a loyal KORA member!");
}

void showWaitingModal(const char* heading, const char* subtitle, bool fullRedraw) {
  if (fullRedraw) {
    tft.fillScreen(KORA_WHITE);
    drawTopBar("Please Wait");

    tft.fillRoundRect(24, 64, 272, 116, 10, KORA_BG);
    tft.drawRoundRect(24, 64, 272, 116, 10, KORA_BORDER);

    tft.setTextSize(2);
    tft.setTextColor(KORA_FOREST);
    int16_t hx = (320 - (int)strlen(heading) * 12) / 2;
    tft.setCursor(max(32, (int)hx), 88);
    tft.print(heading);

    tft.setTextSize(1);
    tft.setTextColor(KORA_MUTED);
    int16_t sx = (320 - (int)strlen(subtitle) * 6) / 2;
    tft.setCursor(max(32, (int)sx), 118);
    tft.print(subtitle);
  }

  for (int i = 0; i < 4; i++) {
    uint16_t c = (i == (animStep % 4)) ? KORA_FOREST : KORA_BORDER;
    tft.fillCircle(130 + i * 20, 152, 5, c);
  }
}

void pumpMqttDelay(unsigned long ms) {
  unsigned long start = millis();
  while ((unsigned long)(millis() - start) < ms) {
    if (client.connected()) {
      client.loop();
    }
    delay(10);
  }
}

void showAlertModal(const char* title, const String& msg, bool isError) {
  tft.fillScreen(KORA_WHITE);
  drawTopBar("Notification");

  uint16_t accent = isError ? KORA_ERROR : KORA_FOREST;
  tft.fillRoundRect(20, 62, 280, 124, 10, KORA_BG);
  tft.drawRoundRect(20, 62, 280, 124, 10, accent);

  tft.setTextSize(2);
  tft.setTextColor(accent);
  tft.setCursor(36, 84);
  tft.print(title);

  tft.setTextSize(1);
  tft.setTextColor(KORA_TEXT);
  tft.setCursor(36, 118);
  tft.print(msg.substring(0, 40));
  if (msg.length() > 40) {
    tft.setCursor(36, 132);
    tft.print(msg.substring(40, 80));
  }
}

// =====================================================================
// OPERATOR ADMIN SCREENS (Hidden Shortcut: Press 'D' on Home Screen)
// =====================================================================
void showAdminPinScreen(bool fullRedraw) {
  if (fullRedraw) {
    tft.fillScreen(KORA_BG);
    drawTopBar("Operator Access");

    tft.setTextSize(2);
    tft.setTextColor(KORA_TEXT);
    tft.setCursor(20, 48);
    tft.print("Operator Security PIN");

    tft.fillRoundRect(40, 88, 240, 54, 8, KORA_WHITE);
    tft.drawRoundRect(40, 88, 240, 54, 8, KORA_FOREST);

    drawPillButton(20, 198, 96, 30, "* Exit", false);
    drawPillButton(194, 198, 106, 30, "# Unlock", true);
  }

  tft.fillRect(50, 98, 220, 34, KORA_WHITE);
  tft.setTextSize(3);
  tft.setTextColor(KORA_FOREST);
  tft.setCursor(104, 104);
  String stars = "";
  for (unsigned int i = 0; i < adminPinInput.length(); i++) stars += "* ";
  if (stars.length() == 0) stars = "_ _ _ _";
  tft.print(stars);
}

void showAdminMenu() {
  tft.fillScreen(KORA_BG);
  drawTopBar("Maintenance");

  tft.setTextSize(1);
  tft.setTextColor(KORA_FOREST_DARK);
  tft.setCursor(14, 38);
  tft.print("Cal: " + String(pulsesPerLitre, 1) + " p/L | NVM Card: " + offlineRfidUid);

  const char* titles[4] = { "1: FLUSH", "2: 5L CLEAN", "3: CALIBRATE", "4: NETWORK" };
  const char* subs[4] = { "Continuous Rinse", "5,000 ML Auto", "3x 1,000 ML Avg", "Net & NVM Info" };

  for (int i = 0; i < 4; i++) {
    int gx = (i % 2 == 0) ? 14 : 164;
    int gy = (i < 2) ? 54 : 122;
    tft.fillRoundRect(gx, gy, 142, 58, 7, KORA_WHITE);
    tft.drawRoundRect(gx, gy, 142, 58, 7, KORA_FOREST);
    tft.setTextSize(1);
    tft.setTextColor(KORA_FOREST);
    tft.setCursor(gx + 12, gy + 14);
    tft.print(titles[i]);
    tft.setTextColor(KORA_MUTED);
    tft.setCursor(gx + 12, gy + 34);
    tft.print(subs[i]);
  }

  drawPillButton(14, 196, 128, 30, "* Exit to Kiosk", false);
  String modeBtnLabel = offlineMode ? "A: Mode OFFLINE" : "A: Mode ONLINE";
  drawPillButton(152, 196, 154, 30, modeBtnLabel.c_str(), offlineMode);
}

// =====================================================================
// OPERATOR 3-RUN x 1,000 ML FLOW CALIBRATION WIZARD (States 93 & 94)
// =====================================================================
void updateCalibrationLiveNumbers() {
  tft.fillRect(22, 88, 276, 56, KORA_WHITE);

  tft.setTextSize(3);
  tft.setTextColor(KORA_TEXT);
  tft.setCursor(24, 92);
  tft.print(pulseCount);

  tft.setTextSize(2);
  tft.setTextColor(KORA_FOREST);
  tft.print(" PULSES");

  tft.setTextSize(1);
  tft.setTextColor(KORA_MUTED);
  tft.setCursor(24, 128);
  int estMl = (int)round((float)pulseCount * mlPerPulse);
  tft.print("Est: ~" + String(estMl) + " mL  |  Active: " + String(pulsesPerLitre, 1) + " p/L");
}

void showCalibrationScreen(bool fullRedraw) {
  if (fullRedraw) {
    tft.fillScreen(KORA_BG);
    drawTopBar("Flow Calibration");

    // 3-Run Progress Header Pills (Run 1, Run 2, Run 3)
    for (uint8_t i = 0; i < 3; i++) {
      int px = 14 + i * 100;
      uint16_t bg = KORA_WHITE;
      uint16_t fg = KORA_MUTED;
      String lbl = "RUN " + String(i + 1);

      if (i < calRunIndex) {
        bg = KORA_MINT_BG;
        fg = KORA_FOREST_DARK;
        lbl = "R" + String(i + 1) + ": " + String(calRunPulses[i]) + "p";
      } else if (i == calRunIndex) {
        bg = KORA_FOREST;
        fg = KORA_WHITE;
        lbl = "RUN " + String(i + 1) + " OF 3";
      }

      tft.fillRoundRect(px, 36, 92, 22, 5, bg);
      if (i > calRunIndex) {
        tft.drawRoundRect(px, 36, 92, 22, 5, KORA_BORDER);
      }
      tft.setTextSize(1);
      tft.setTextColor(fg);
      int16_t lx = px + (92 - (int)lbl.length() * 6) / 2;
      tft.setCursor(max(px + 4, (int)lx), 43);
      tft.print(lbl);
    }

    // Main Live Pulse Counter Card
    tft.fillRoundRect(14, 64, 292, 88, 8, KORA_WHITE);
    tft.drawRoundRect(14, 64, 292, 88, 8, KORA_FOREST);

    drawPillButton(14, 200, 88, 28, "* Abort", false);
    drawPillButton(110, 200, 92, 28, "C Redo Run", false);
  }

  // Update dynamic status instruction inside card
  tft.fillRect(22, 70, 276, 16, KORA_WHITE);
  tft.setTextSize(1);
  tft.setCursor(24, 73);
  if (isCalibratingPour) {
    tft.setTextColor(KORA_FOREST);
    tft.print("POURING 1,000 ML... Stop at 1000mL mark!");
  } else if (calHasStartedRun) {
    tft.setTextColor(KORA_GOLD);
    tft.print("STOPPED: Press # if at 1000mL (or Top-Up)");
  } else {
    tft.setTextColor(KORA_MUTED);
    tft.print("Place empty 1,000 mL jug under nozzle");
  }

  updateCalibrationLiveNumbers();

  // Prominent Start/Stop/Save Action Banner
  String bannerTxt = "";
  if (isCalibratingPour) {
    tft.fillRoundRect(14, 158, 292, 34, 6, KORA_GOLD_BG);
    tft.drawRoundRect(14, 158, 292, 34, 6, KORA_GOLD);
    tft.setTextColor(KORA_TEXT);
    bannerTxt = "Press Start Button to STOP at 1,000 mL";
  } else if (calHasStartedRun) {
    tft.fillRoundRect(14, 158, 292, 34, 6, KORA_MINT_BG);
    tft.drawRoundRect(14, 158, 292, 34, 6, KORA_FOREST);
    tft.setTextColor(KORA_FOREST_DARK);
    bannerTxt = "#: Save Run " + String(calRunIndex + 1) + "  |  Start Btn: Top-Up";
  } else {
    tft.fillRoundRect(14, 158, 292, 34, 6, KORA_FOREST);
    tft.setTextColor(KORA_WHITE);
    bannerTxt = "Press Start Button to Pour Run " + String(calRunIndex + 1);
  }

  tft.setTextSize(1);
  int16_t bx = 14 + (292 - (int)bannerTxt.length() * 6) / 2;
  tft.setCursor(max(20, (int)bx), 171);
  tft.print(bannerTxt);

  // Highlight "# Save Run" button when stopped with valid pulses
  bool canSave = (!isCalibratingPour && calHasStartedRun && pulseCount > 0);
  drawPillButton(210, 200, 96, 28, "# Save Run", canSave);
}

void showCalibrationCompleteScreen() {
  tft.fillScreen(KORA_BG);
  drawTopBar("Calibration Saved");

  drawCheckmarkCircle(30, 48, 11, KORA_FOREST, KORA_WHITE);
  tft.setTextSize(2);
  tft.setTextColor(KORA_FOREST);
  tft.setCursor(50, 41);
  tft.print("Auto-Updated!");

  tft.fillRoundRect(14, 66, 292, 120, 8, KORA_WHITE);
  tft.drawRoundRect(14, 66, 292, 120, 8, KORA_BORDER);

  tft.setTextSize(1);
  tft.setTextColor(KORA_TEXT);
  String runsLine = "R1: " + String(calRunPulses[0]) + "p  |  R2: " + String(calRunPulses[1]) + "p  |  R3: " + String(calRunPulses[2]) + "p";
  int16_t rx = 14 + (292 - (int)runsLine.length() * 6) / 2;
  tft.setCursor(max(22, (int)rx), 77);
  tft.print(runsLine);

  tft.drawFastHLine(24, 94, 272, KORA_BORDER);

  tft.setTextColor(KORA_MUTED);
  tft.setCursor(26, 103);
  tft.print("AVERAGE PULSES PER LITRE (1,000 ML):");

  tft.setTextSize(3);
  tft.setTextColor(KORA_FOREST);
  tft.setCursor(26, 119);
  tft.print(String(pulsesPerLitre, 1));
  tft.setTextSize(2);
  tft.print(" P/L");

  tft.fillRoundRect(24, 152, 272, 24, 5, KORA_MINT_BG);
  tft.setTextSize(1);
  tft.setTextColor(KORA_FOREST_DARK);
  String factorLine = "Saved: " + String(mlPerPulse, 4) + " mL/pulse in Flash";
  int16_t fx = 24 + (272 - (int)factorLine.length() * 6) / 2;
  tft.setCursor(max(30, (int)fx), 160);
  tft.print(factorLine);

  drawPillButton(14, 196, 132, 30, "1: Run Again", false);
  drawPillButton(156, 196, 150, 30, "#: Done (Menu)", true);
}

void startCalibrationWizard() {
  setPumpRelays(false);
  isCalibratingPour = false;
  calHasStartedRun = false;
  calRunIndex = 0;
  calRunPulses[0] = 0;
  calRunPulses[1] = 0;
  calRunPulses[2] = 0;
  pulseCount = 0;
  state = 93;

  DBG_PRINTLN("[CALIBRATION] Entered 3x 1,000 mL Auto-Average Calibration Wizard");
  showCalibrationScreen(true);
}

void abortCalibration() {
  setPumpRelays(false);
  isCalibratingPour = false;
  calHasStartedRun = false;
  pulseCount = 0;
  DBG_PRINTLN("[CALIBRATION] Aborted by operator. Previous factor retained.");
  state = 91;
  showAdminMenu();
}

void recordCalibrationRun() {
  if (isCalibratingPour) {
    // Safety: if operator presses # while pump is still running, stop pump first
    setPumpRelays(false);
    isCalibratingPour = false;
    showCalibrationScreen(false);
    return;
  }

  noInterrupts();
  long capturedPulses = pulseCount;
  interrupts();

  if (!calHasStartedRun || capturedPulses <= 0) {
    return;
  }

  calRunPulses[calRunIndex] = capturedPulses;
  DBG_PRINTF("[CALIBRATION] Saved Run %u/3 = %ld pulses for 1,000 mL\n",
             calRunIndex + 1, calRunPulses[calRunIndex]);

  if (calRunIndex < 2) {
    calRunIndex++;
    pulseCount = 0;
    calHasStartedRun = false;
    showCalibrationScreen(true);
  } else {
    // All 3 x 1,000 mL runs finished -> compute average & auto-save to NVS!
    float avgPulses = (float)(calRunPulses[0] + calRunPulses[1] + calRunPulses[2]) / 3.0f;
    if (avgPulses > 0.1f) {
      pulsesPerLitre = avgPulses;
      mlPerPulse = 1000.0f / pulsesPerLitre;
      prefs.begin("calibration", false);
      prefs.putFloat("pulsesPerL", pulsesPerLitre);
      prefs.putFloat("mlPulse", mlPerPulse);
      prefs.end();

      DBG_PRINTLN("=================================================");
      DBG_PRINTF("[CALIBRATION COMPLETE] R1=%ld | R2=%ld | R3=%ld\n",
                 calRunPulses[0], calRunPulses[1], calRunPulses[2]);
      DBG_PRINTF("[CALIBRATION AUTO-UPDATED] Pulses/Litre: %.2f | mL/Pulse: %.4f\n",
                 pulsesPerLitre, mlPerPulse);
      DBG_PRINTLN("=================================================");
    }

    pulseCount = 0;
    calHasStartedRun = false;
    state = 94;
    showCalibrationCompleteScreen();
  }
}

// =====================================================================
// OFFLINE NVM STORAGE ("offline_rfid") & LOCAL RFID AUTHORIZATION
// =====================================================================
void loadOfflineNvmConfig() {
  prefs.begin("offline_rfid", false);
  if (!prefs.isKey("offlineMode")) {
    prefs.putBool("offlineMode", false);
  }
  offlineMode = prefs.getBool("offlineMode", false);

  if (!prefs.isKey("cardUid")) {
    prefs.putString("cardUid", DEFAULT_OFFLINE_RFID_UID);
  }
  offlineRfidUid = prefs.getString("cardUid", DEFAULT_OFFLINE_RFID_UID);
  offlineRfidUid.trim();
  offlineRfidUid.toUpperCase();
  if (offlineRfidUid.length() == 0) {
    offlineRfidUid = DEFAULT_OFFLINE_RFID_UID;
    prefs.putString("cardUid", offlineRfidUid);
  }

  offlineTxCount = prefs.getULong("txCount", 0);
  offlineTotalML = prefs.getFloat("totalML", 0.0f);
  offlineTotalKES = prefs.getLong("totalKES", 0);
  prefs.end();

  DBG_PRINTF("[OFFLINE NVM] Mode=%s | Stored RFID=%s | OfflineTx=%lu (%.0f mL, KES %ld)\n",
             offlineMode ? "OFFLINE" : "ONLINE",
             offlineRfidUid.c_str(),
             offlineTxCount,
             offlineTotalML,
             offlineTotalKES);
}

void saveOfflineMode(bool enabled) {
  offlineMode = enabled;
  prefs.begin("offline_rfid", false);
  prefs.putBool("offlineMode", offlineMode);
  prefs.end();
  DBG_PRINTF("[OFFLINE NVM] Saved Mode=%s\n", offlineMode ? "OFFLINE" : "ONLINE");
}

void saveOfflineRfidUid(String uid) {
  uid.trim();
  uid.toUpperCase();
  if (uid.length() == 0) return;
  offlineRfidUid = uid;
  prefs.begin("offline_rfid", false);
  prefs.putString("cardUid", offlineRfidUid);
  prefs.end();
  DBG_PRINTF("[OFFLINE NVM] Saved Authorized RFID UID: %s\n", offlineRfidUid.c_str());
}

void recordOfflineDispenseNvm(float dispensedMlAmount, int kesAmount) {
  offlineTxCount++;
  offlineTotalML += max(0.0f, dispensedMlAmount);
  offlineTotalKES += max(0, kesAmount);

  prefs.begin("offline_rfid", false);
  prefs.putULong("txCount", offlineTxCount);
  prefs.putFloat("totalML", offlineTotalML);
  prefs.putLong("totalKES", offlineTotalKES);
  prefs.end();

  DBG_PRINTF("[OFFLINE NVM] Recorded Tx #%lu | +%.0f mL | +KES %d\n",
             offlineTxCount, dispensedMlAmount, kesAmount);
}

bool isOfflineAuthorizedCard(const String& uid) {
  String normalized = uid;
  normalized.trim();
  normalized.toUpperCase();
  return normalized.length() > 0 && normalized == offlineRfidUid;
}

bool isKioskOffline() {
  return offlineMode || !client.connected();
}

void authorizeCardTapOrUid() {
  cardUid.trim();
  cardUid.toUpperCase();
  if (cardUid.length() == 0) return;

  isRedemptionPour = false;
  lastTx = "";

  if (isKioskOffline()) {
    if (isOfflineAuthorizedCard(cardUid)) {
      lastTx = "OFFLINE-" + String((uint32_t)esp_random());
      pulseCount = 0;
      dispensedML = 0.0;
      DBG_PRINTF("[OFFLINE RFID] Authorized NVM card %s -> %.0f mL (KES %d)\n",
                 cardUid.c_str(), dispenseVolumeML, orderAmountKES);
      state = 59;  // Ready to pour -> 0x8F Start Button
      showReadyToPourScreen();
    } else {
      DBG_PRINTF("[OFFLINE RFID] Rejected UID %s (Expected NVM UID %s)\n",
                 cardUid.c_str(), offlineRfidUid.c_str());
      showAlertModal("Card Not Authorized", "UID " + cardUid + " is not authorized for offline use.", true);
      pumpMqttDelay(2600);
      cardUid = "";
      state = 52;
      showCardWaitingScreen(true);
    }
    return;
  }

  state = 53;
  cardVerifyStartMs = millis();
  showWaitingModal("Verifying Card", "Authorizing contactless payment...", true);
  sendCashCardTap();
}

// =====================================================================
// MQTT PUBLISHERS & INCOMING HANDLER
// =====================================================================
void publishStatus(String status) {
  if (status == "COMPLETED" && lastTx.startsWith("OFFLINE-")) {
    recordOfflineDispenseNvm(dispensedML, orderAmountKES);
  }

  if (offlineMode || !client.connected()) {
    DBG_PRINTF("OFFLINE STATUS [%s]: tx=%s ml=%d\n", status.c_str(), lastTx.c_str(), (int)dispensedML);
    return;
  }

  if (lastTx.length() == 0) {
    DBG_PRINTLN("STATUS SKIPPED: Missing transactionId");
    return;
  }

  StaticJsonDocument<256> doc;
  doc["transactionId"] = lastTx;
  doc["status"] = status;
  doc["machineId"] = MACHINE_ID;
  doc["mlDispensed"] = (int)round(dispensedML);

  String payload;
  serializeJson(doc, payload);
  client.publish(("atm/" + String(MACHINE_ID) + "/status").c_str(), payload.c_str());
  DBG_PRINTLN("STATUS: " + payload);
}

void sendPaymentRequest() {
  StaticJsonDocument<256> doc;
  lastTx = "TX-" + String((uint32_t)esp_random());
  doc["transactionId"] = lastTx;
  doc["phoneNumber"] = formatPhoneNumber(phoneNumber);
  doc["amount"] = orderAmountKES;
  doc["machineId"] = MACHINE_ID;

  String payload;
  serializeJson(doc, payload);
  client.publish(("atm/" + String(MACHINE_ID) + "/payment-request").c_str(), payload.c_str());
  DBG_PRINTLN("M-PESA REQUEST: " + payload);
}

void sendPointsInquiry() {
  StaticJsonDocument<256> doc;
  doc["phoneNumber"] = formatPhoneNumber(phoneNumber);
  doc["machineId"] = MACHINE_ID;

  String payload;
  serializeJson(doc, payload);
  client.publish(("atm/" + String(MACHINE_ID) + "/points/inquiry").c_str(), payload.c_str());
  DBG_PRINTLN("POINTS INQUIRY: " + payload);
}

void sendPointsInquiryByCard(const String& uid) {
  StaticJsonDocument<256> doc;
  doc["cardUid"] = uid;
  doc["machineId"] = MACHINE_ID;

  String payload;
  serializeJson(doc, payload);
  client.publish(("atm/" + String(MACHINE_ID) + "/points/inquiry").c_str(), payload.c_str());
  DBG_PRINTLN("POINTS INQUIRY (CARD): " + payload);
}

void sendPointsRedeem() {
  StaticJsonDocument<256> doc;
  doc["phoneNumber"] = formatPhoneNumber(phoneNumber);
  doc["pointsToRedeem"] = pointsToRedeem.toInt();
  doc["machineId"] = MACHINE_ID;

  String payload;
  serializeJson(doc, payload);
  client.publish(("atm/" + String(MACHINE_ID) + "/points/redeem").c_str(), payload.c_str());
  DBG_PRINTLN("POINTS REDEEM: " + payload);
}

void sendPointsOtpVerify() {
  StaticJsonDocument<256> doc;
  doc["phoneNumber"] = formatPhoneNumber(phoneNumber);
  doc["otpCode"] = pointsOtpInput;
  doc["machineId"] = MACHINE_ID;

  String payload;
  serializeJson(doc, payload);
  client.publish(("atm/" + String(MACHINE_ID) + "/points/verify-otp").c_str(), payload.c_str());
  DBG_PRINTLN("POINTS OTP VERIFY: " + payload);
}

void sendCashCardTap() {
  StaticJsonDocument<256> doc;
  doc["cardUid"] = cardUid;
  doc["amount"] = orderAmountKES;
  doc["machineId"] = MACHINE_ID;

  String payload;
  serializeJson(doc, payload);
  client.publish(("atm/" + String(MACHINE_ID) + "/cash/tap").c_str(), payload.c_str());
  DBG_PRINTLN("CARD TAP: " + payload);
}

void callback(char* topic, byte* payload, unsigned int length) {
  String msg = "";
  msg.reserve(length + 1);
  for (unsigned int i = 0; i < length; i++) msg += (char)payload[i];
  DBG_PRINTLN("MQTT ARRIVAL: [" + String(topic) + "] " + msg);

  StaticJsonDocument<1024> doc;
  if (deserializeJson(doc, msg)) return;

  String t = String(topic);

  // Remote Machine Config Sync (Dynamic KES / Litre and Loyalty Rules update)
  if (t == "atm/" + String(MACHINE_ID) + "/config") {
    bool configChanged = false;

    if (doc.containsKey("pricePerLitre")) {
      float newPrice = doc["pricePerLitre"].as<float>();
      if (newPrice > 0.0f && abs(newPrice - pricePerLitre) > 0.01f) {
        pricePerLitre = newPrice;
        prefs.begin("loyalty", false);
        prefs.putFloat("priceL", pricePerLitre);
        prefs.end();
        configChanged = true;
      }
    }

    if (doc.containsKey("pointValueKes") || doc.containsKey("redemptionKesPerPoint")) {
      float newPointVal = doc.containsKey("pointValueKes")
                            ? doc["pointValueKes"].as<float>()
                            : doc["redemptionKesPerPoint"].as<float>();
      if (newPointVal > 0.0f && abs(newPointVal - pointValueKes) > 0.001f) {
        pointValueKes = newPointVal;
        prefs.begin("loyalty", false);
        prefs.putFloat("pointVal", pointValueKes);
        prefs.end();
        configChanged = true;
      }
    }

    if (doc.containsKey("kesPerPoint")) {
      int newKesPerPt = doc["kesPerPoint"].as<int>();
      if (newKesPerPt > 0 && newKesPerPt != kesPerPoint) {
        kesPerPoint = newKesPerPt;
        prefs.begin("loyalty", false);
        prefs.putInt("kesPerPt", kesPerPoint);
        prefs.end();
        configChanged = true;
      }
    } else if (doc.containsKey("pointsPerKes")) {
      float ptsPerKes = doc["pointsPerKes"].as<float>();
      if (ptsPerKes > 0.0f) {
        int newKesPerPt = max(1, (int)round(1.0f / ptsPerKes));
        if (newKesPerPt != kesPerPoint) {
          kesPerPoint = newKesPerPt;
          prefs.begin("loyalty", false);
          prefs.putInt("kesPerPt", kesPerPoint);
          prefs.end();
          configChanged = true;
        }
      }
    }

    if (configChanged) {
      DBG_PRINTF("[LOYALTY SYNC] Remote Update: Price=KES %.1f/L | 1 Pt=KES %.2f | 1 Pt per KES %d\n",
                 pricePerLitre, pointValueKes, kesPerPoint);
      if (state == 0) showWelcomeHome();
    }
    return;
  }

  // A. DISPENSE COMMAND (M-PESA, Card, Points, or Remote Attendant Verified!)
  if (t == "atm/" + String(MACHINE_ID) + "/command") {
    String command = doc["command"] | "";
    if (command == "DISPENSE") {
      // Never interrupt an active pour, paused pour, cleaning, or calibration
      if (state == 6 || state == 60 || isDispensingActive || state >= 90) {
        return;
      }

      String incomingTx = doc["transactionId"].as<String>();
      float incomingMl = doc["amount"].as<float>();
      if (incomingMl <= 0.0f) return;

      // Ignore duplicate DISPENSE packet if already waiting at Ready-to-Pour for this same TX
      if (state == 59 && incomingTx.length() > 0 && incomingTx == lastTx) {
        return;
      }

      if (state == 25 || state == 26 || incomingTx.startsWith("LOYALTY-")) {
        isRedemptionPour = true;
      }

      lastTx = incomingTx;
      dispenseVolumeML = incomingMl;
      pulseCount = 0;
      dispensedML = 0.0;
      mpesaWaitStartMs = 0;
      waitingStateStartMs = 0;

      state = 59;  // Wait for 0x8F "Press Start Button"
      showReadyToPourScreen();
    }
  }

  // B. M-PESA PAYMENT FAILURE / TIMEOUT RESPONSE
  else if (t == "atm/" + String(MACHINE_ID) + "/payment-response") {
    if (state != 51) return;

    String respTx = doc["transactionId"] | "";
    if (respTx.length() > 0 && lastTx.length() > 0 && respTx != lastTx) {
      return;
    }

    bool success = doc["success"] | false;
    String status = doc["status"] | "";
    if (!success || status == "FAILED") {
      String errorMsg = doc["error"] | "M-Pesa payment was not completed.";
      mpesaWaitStartMs = 0;
      showAlertModal("Payment Failed", errorMsg, true);
      pumpMqttDelay(3000);
      resetToHome();
    }
  }

  // C. LOYALTY POINTS RESPONSE
  else if (t == "atm/" + String(MACHINE_ID) + "/points/response") {
    String status = doc["status"] | "";

    // Allow DISPENSING metadata update even if command packet arrived slightly first and moved state to 59
    if (state == 59 && status == "DISPENSING") {
      redeemedPtsUsed = doc["pointsRedeemed"] | pointsToRedeem.toInt();
      availablePoints = doc["remainingPoints"] | max(0, availablePoints - redeemedPtsUsed);
      isRedemptionPour = true;
      return;
    }

    if (state != 21 && state != 26) return;
    waitingStateStartMs = 0;

    bool success = doc["success"] | false;
    if (!success) {
      String errorMsg = doc["error"] | "Unable to process loyalty request.";
      showAlertModal("Rewards Notice", errorMsg, true);
      pumpMqttDelay(3000);
      resetToHome();
      return;
    }

    if (state == 21) {
      if (doc.containsKey("phoneNumber")) {
        String resolvedPhone = doc["phoneNumber"].as<String>();
        if (resolvedPhone.length() >= 9) {
          phoneNumber = resolvedPhone;
        }
      }
      availablePoints = doc["pointsBalance"] | 0;
      availableLitres = doc["litresAvailable"] | 0.0;
      if (doc.containsKey("pricePerLitre")) {
        float p = doc["pricePerLitre"].as<float>();
        if (p > 0.0f) pricePerLitre = p;
      }
      if (doc.containsKey("pointValueKes") || doc.containsKey("redemptionKesPerPoint")) {
        float pv = doc.containsKey("pointValueKes") ? doc["pointValueKes"].as<float>() : doc["redemptionKesPerPoint"].as<float>();
        if (pv > 0.0f) {
          pointValueKes = pv;
          prefs.begin("loyalty", false);
          prefs.putFloat("pointVal", pointValueKes);
          prefs.end();
        }
      }
      if (doc.containsKey("kesPerPoint")) {
        int kp = doc["kesPerPoint"].as<int>();
        if (kp > 0) {
          kesPerPoint = kp;
          prefs.begin("loyalty", false);
          prefs.putInt("kesPerPt", kesPerPoint);
          prefs.end();
        }
      } else if (doc.containsKey("pointsPerKes")) {
        float ppk = doc["pointsPerKes"].as<float>();
        if (ppk > 0.0f) {
          kesPerPoint = max(1, (int)round(1.0f / ppk));
          prefs.begin("loyalty", false);
          prefs.putInt("kesPerPt", kesPerPoint);
          prefs.end();
        }
      }
      customerName = doc["firstName"].as<String>();
      if (customerName.length() == 0) customerName = doc["customerName"] | "KORA Member";
      totalPtsEarned = doc["totalPointsEarned"] | availablePoints;
      totalPtsRedeemed = doc["totalPointsRedeemed"] | 0;

      if (loyaltyDirectRedeem && availablePoints > 0) {
        state = 23;
        pointsToRedeem = "";
        showRedeemPointsScreen(true);
      } else {
        state = 22;
        showLoyaltyDashboard();
      }
    } else if (state == 26) {
      if (status == "OTP_SENT") {
        state = 25;
        pointsOtpInput = "";
        showOtpInputScreen(true);
      } else if (status == "DISPENSING") {
        redeemedPtsUsed = doc["pointsRedeemed"] | pointsToRedeem.toInt();
        availablePoints = doc["remainingPoints"] | max(0, availablePoints - redeemedPtsUsed);
        isRedemptionPour = true;
        if (doc.containsKey("transactionId") && doc.containsKey("mlDispensed")) {
          lastTx = doc["transactionId"].as<String>();
          dispenseVolumeML = doc["mlDispensed"].as<float>();
          pulseCount = 0;
          dispensedML = 0.0;
          state = 59;
          showReadyToPourScreen();
        }
      }
    }
  }

  // D. CONTACTLESS CARD RESPONSE
  else if (t == "atm/" + String(MACHINE_ID) + "/card/response") {
    if (state != 53) return;

    bool success = doc["success"] | false;
    if (!success) {
      String errorMsg = doc["error"] | "Card declined or insufficient balance.";
      showAlertModal("Card Declined", errorMsg, true);
      pumpMqttDelay(3000);
      resetToHome();
      return;
    }

    if (doc.containsKey("transactionId")) {
      lastTx = doc["transactionId"].as<String>();
    }
    if (doc.containsKey("mlDispensed")) {
      dispenseVolumeML = doc["mlDispensed"].as<float>();
    }
    pulseCount = 0;
    dispensedML = 0.0;
    state = 59;  // Wait for 0x8F "Press Start Button"
    showReadyToPourScreen();
  }
}

// =====================================================================
// DUAL NETWORK (WIFI + EG915 CELLULAR) - INITIALIZED AT STARTUP & AUTO-RECONNECT
// =====================================================================
bool connectWiFi() {
  DBG_PRINTLN(">>> Connecting to WiFi: " + String(WIFI_SSID));
  WiFi.mode(WIFI_STA);
  WiFi.setSleep(false);  // Prevents ESP32 Errata 3.11 80ns glitches on GPIO 36 (KEYPAD_INT)
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);

  unsigned long start = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - start < WIFI_CONNECT_TIMEOUT_MS) {
    delay(350);
    DBG_PRINT(".");
  }
  DBG_PRINTLN();

  wifiOK = (WiFi.status() == WL_CONNECTED);
  if (!wifiOK) {
    // Stop endless background 2.4GHz channel scanning & RF spikes when WiFi is unavailable
    WiFi.disconnect(true);
    WiFi.mode(WIFI_OFF);
  }
  return wifiOK;
}

bool connectGSM() {
  DBG_PRINTLN("Starting EG915 Cellular Modem...");
  EG915.begin(115200, SERIAL_8N1, GSM_RX, GSM_TX);
  delay(300);

  if (!modem.testAT(2000)) return false;

  int csq = modem.getSignalQuality();
  if (csq >= 0 && csq <= 31) {
    gsmRSSI = csq;
    gsmPercent = (csq * 100) / 31;
  }

  unsigned long start = millis();
  while (!modem.isNetworkConnected() && millis() - start < 12000) delay(500);
  if (!modem.isNetworkConnected()) return false;

  if (!modem.isGprsConnected()) {
    if (!modem.gprsConnect(apn, user, pass)) return false;
  }

  csq = modem.getSignalQuality();
  if (csq >= 0 && csq <= 31) {
    gsmRSSI = csq;
    gsmPercent = (csq * 100) / 31;
  }

  gsmOK = true;
  return true;
}

bool connectMQTT() {
  if (offlineMode) return false;

  if (WiFi.status() == WL_CONNECTED) {
    if (activeNetwork != NET_WIFI) {
#if MQTT_USE_TLS
      wifiClient.setInsecure();
#endif
      client.setClient(wifiClient);
      activeNetwork = NET_WIFI;
    }
  } else if (gsmOK && modem.isGprsConnected()) {
    if (activeNetwork != NET_GSM) {
      client.setClient(gsmClient);
      activeNetwork = NET_GSM;
    }
  } else {
    activeNetwork = NET_NONE;
    return false;
  }

  client.setServer(mqtt_server, mqtt_port);
  client.setBufferSize(1024);  // Required so >256B /config and /points/response packets are not dropped
  client.setKeepAlive(30);
  client.setCallback(callback);
  if (client.connected()) return true;

  String clientId = String(MACHINE_ID) + "_" + String((uint32_t)ESP.getEfuseMac());
  bool ok = false;
  if (strlen(MQTT_USERNAME) > 0) {
    ok = client.connect(clientId.c_str(), MQTT_USERNAME, MQTT_PASSWORD);
  } else {
    ok = client.connect(clientId.c_str());
  }

  if (ok) {
    client.subscribe(("atm/" + String(MACHINE_ID) + "/command").c_str());
    client.subscribe(("atm/" + String(MACHINE_ID) + "/config").c_str());
    client.subscribe(("atm/" + String(MACHINE_ID) + "/points/response").c_str());
    client.subscribe(("atm/" + String(MACHINE_ID) + "/card/response").c_str());
    client.subscribe(("atm/" + String(MACHINE_ID) + "/payment-response").c_str());

    // Request latest machine price and loyalty parameters from server immediately on connect
    client.publish(("atm/" + String(MACHINE_ID) + "/config/request").c_str(), "{\"request\":\"GET_CONFIG\"}");
  }
  if (state == 0) drawSignalIndicator();
  return ok;
}

void maintainConnectivity() {
  if (offlineMode || client.connected()) return;
  if (isDispensingActive || isCleaningActive || isCalibratingPour || state == 6 || state == 60 || state == 92 || state == 93) {
    return;
  }

  unsigned long now = millis();
  if ((unsigned long)(now - lastMqttReconnectAttemptMs) < 10000) return;
  lastMqttReconnectAttemptMs = now;

  // Try Wi-Fi first if configured, or fall back to EG915 cellular
  if (WiFi.status() != WL_CONNECTED) {
    if (!gsmOK || !modem.isGprsConnected()) {
      static unsigned long lastFullNetRetryMs = 0;
      if ((unsigned long)(now - lastFullNetRetryMs) >= 45000) {
        lastFullNetRetryMs = now;
        if (!connectWiFi()) {
          connectGSM();
        }
      }
    }
  }

  connectMQTT();
}

void refreshSignalHeader() {
  unsigned long now = millis();
  if (now - lastSignalCheck < SIGNAL_INTERVAL) return;
  lastSignalCheck = now;

  if (state != 0) return;

  if (WiFi.status() == WL_CONNECTED) {
    drawSignalIndicator();
  } else if (gsmOK) {
    int csq = modem.getSignalQuality();
    if (csq >= 0 && csq <= 31) {
      gsmRSSI = csq;
      gsmPercent = (csq * 100) / 31;
    } else {
      gsmRSSI = 99;
      gsmPercent = -1;
    }
    drawSignalIndicator();
  }
}

// =====================================================================
// NON-BLOCKING DISPENSE & PAUSE/RESUME ENGINE (0x8F BUTTON)
// =====================================================================
void startDispensing() {
  pulseCount = 0;
  dispensedML = 0.0;
  isDispensingActive = true;
  isDispensePaused = false;
  state = 6;
  lastDispenseSerialLog = 0;
  lastDispenseUiRefresh = 0;
  dispenseStreamTick = 0;
  lastFlowPulseAtMs = millis();
  lastWatchdogPulseCount = 0;

  drawDispensingScreenShell("Dispensing Fresh Milk");
  updateDispensingScreenLive(0.0, dispenseVolumeML, 0);
  setPumpRelays(true);
}

void pauseDispensing() {
  setPumpRelays(false);
  isDispensePaused = true;
  noInterrupts();
  long p = pulseCount;
  interrupts();
  dispensedML = p * mlPerPulse;
  state = 60;

  // Keep the Dispensing Bottle screen visible and switch in-place to Paused UI
  setDispensingPausedUI(true, "Dispensing Fresh Milk");
}

void resumeDispensing() {
  noInterrupts();
  long p = pulseCount;
  interrupts();
  dispensedML = p * mlPerPulse;
  if (dispensedML >= dispenseVolumeML) {
    finishDispensing();
    return;
  }

  isDispensePaused = false;
  isDispensingActive = true;
  state = 6;
  lastDispenseSerialLog = 0;
  lastDispenseUiRefresh = 0;
  lastFlowPulseAtMs = millis();
  lastWatchdogPulseCount = p;

  // Switch in-place back to Active Dispensing UI and re-open relays
  setDispensingPausedUI(false, "Dispensing Fresh Milk");
  setPumpRelays(true);
}

void finishDispensing() {
  setPumpRelays(false);
  isDispensingActive = false;
  isDispensePaused = false;

  noInterrupts();
  long finalPulses = pulseCount;
  interrupts();
  dispensedML = finalPulses * mlPerPulse;

  if (state == 6) {
    updateDispensingScreenLive(dispensedML, dispenseVolumeML, dispenseStreamTick);
  }

  publishStatus("COMPLETED");
  thankYouStartMs = millis();

  if (isRedemptionPour) {
    state = 27;
    showRedemptionSuccessScreen();
  } else {
    state = 7;
    showThankYouScreen();
  }
}

void startCleaning(float volumeTargetML = 0.0) {
  cleaningVolumeTarget = volumeTargetML;
  isCleaningActive = true;
  isCleaningPaused = false;
  pulseCount = 0;
  dispensedML = 0.0;
  state = 92;

  drawDispensingScreenShell(volumeTargetML > 0 ? "Line Calibration Clean" : "Operator Line Flush");
  updateDispensingScreenLive(0.0, cleaningVolumeTarget, 0);
  setPumpRelays(true);
}

void stopCleaning() {
  setPumpRelays(false);
  isCleaningActive = false;
  isCleaningPaused = false;

  showAlertModal("Flush Complete", "Flushed " + String((int)dispensedML) + " ML through line.", false);
  pumpMqttDelay(2200);

  state = 91;
  showAdminMenu();
}

void resetToHome() {
  setPumpRelays(false);
  isDispensingActive = false;
  isDispensePaused = false;
  isCleaningActive = false;
  isCleaningPaused = false;
  isCalibratingPour = false;
  calHasStartedRun = false;
  isRedemptionPour = false;
  loyaltyDirectRedeem = false;

  state = 0;
  rawOrderInput = "";
  orderAmountKES = 0;
  dispenseVolumeML = 0.0;
  dispensedML = 0.0;
  estimatedPtsEarned = 0;
  phoneNumber = "";
  customerName = "Customer";
  availablePoints = 0;
  totalPtsEarned = 0;
  totalPtsRedeemed = 0;
  availableLitres = 0.0;
  pointsToRedeem = "";
  pointsOtpInput = "";
  redeemedPtsUsed = 0;
  cardUid = "";
  adminPinInput = "";
  lastTx = "";
  cardVerifyStartMs = 0;
  mpesaWaitStartMs = 0;
  waitingStateStartMs = 0;
  thankYouStartMs = 0;

  showWelcomeHome();
}

// PN532 I2C scan for card payment (state 52) or loyalty identify (state 20)
void checkRfidReader() {
  if (!pn532Ready || (state != 52 && state != 20)) {
    pn532CardLatched = false;
    return;
  }

  unsigned long now = millis();
  if (now - lastPn532Poll < PN532_POLL_INTERVAL_MS) return;
  lastPn532Poll = now;

  uint8_t uid[7];
  uint8_t uidLength = 0;

  bool found = nfc.readPassiveTargetID(
    PN532_MIFARE_ISO14443A,
    uid,
    &uidLength,
    50);

  if (!found) {
    pn532CardLatched = false;
    return;
  }

  if (pn532CardLatched) return;
  pn532CardLatched = true;
  lastUserActivityMs = now;

  cardUid = "";
  for (uint8_t i = 0; i < uidLength; i++) {
    if (uid[i] < 0x10) cardUid += "0";
    cardUid += String(uid[i], HEX);
  }
  cardUid.toUpperCase();

  DBG_PRINTLN("PN532 CARD TAPPED: " + cardUid);

  if (state == 52) {
    authorizeCardTapOrUid();
  } else if (state == 20) {
    if (isKioskOffline()) {
      showAlertModal("Offline Mode", "Connect online to check loyalty rewards.", true);
      pumpMqttDelay(2200);
      resetToHome();
      return;
    }
    state = 21;
    animStep = 0;
    waitingStateStartMs = millis();
    showWaitingModal("Welcome Back", "Fetching your KORA rewards...", true);
    sendPointsInquiryByCard(cardUid);
  }
}

// =====================================================================
// KORA KIOSK USER JOURNEY CONTROLLER (4x4 KEYPAD)
// =====================================================================
void handleUser(char key) {
  // Receipt / Redemption Success screens: allow quick exit on * or #
  if (state == 7 || state == 27) {
    if (key == '*' || key == '#') {
      resetToHome();
    }
    return;
  }

  // Operator Cleaning Exit on '*' or '#'
  if (state == 92) {
    if (key == '*' || key == '#') stopCleaning();
    return;
  }

  // Operator 3x 1,000 mL Calibration Controls (States 93 & 94)
  if (state == 93) {
    if (key == '*') {
      abortCalibration();
    } else if (key == 'C') {
      setPumpRelays(false);
      isCalibratingPour = false;
      calHasStartedRun = false;
      pulseCount = 0;
      DBG_PRINTF("[CALIBRATION] Reset Run %u/3 to 0 pulses.\n", calRunIndex + 1);
      showCalibrationScreen(true);
    } else if (key == '#') {
      recordCalibrationRun();
    }
    return;
  }

  if (state == 94) {
    if (key == '#' || key == '*') {
      state = 91;
      showAdminMenu();
    } else if (key == '1') {
      startCalibrationWizard();
    }
    return;
  }

  // During Active or Paused Customer Dispense: controlled by 0x8F Start/Pause Button
  if (state == 59 || state == 6 || state == 60) {
    return;
  }

  // Global Cancel / Home on '*' (for unpaid browsing/input screens)
  if (key == '*') {
    DBG_PRINTLN("[DEBUG] CANCEL KEY RECEIVED - RETURNING HOME");
    DBG_PRINTF("[DEBUG] Previous state: %d\n", state);
    resetToHome();
    return;
  }

  // ---------------- SCREEN 1: WELCOME HOME (State 0) ----------------
  if (state == 0) {
    DBG_PRINTF("[HOME] Received key: %c\n", key);

    if (key == '1') {
      DBG_PRINTLN("[HOME] Selecting BUY MILK");
      state = 2;
      inputByML = false;
      rawOrderInput = "";
      DBG_PRINTF("[STATE CHANGE] New state: %d\n", state);
      showOrderInputScreen(true);
    } else if (key == '2') {
      if (isKioskOffline()) {
        showAlertModal("Offline Mode", "Connect online to check loyalty rewards.", true);
        pumpMqttDelay(2600);
        resetToHome();
        return;
      }
      DBG_PRINTLN("[HOME] Selecting CHECK MY POINTS");
      loyaltyDirectRedeem = false;
      phoneNumber = "";
      cardUid = "";
      state = 20;
      DBG_PRINTF("[STATE CHANGE] New state: %d\n", state);
      showLoyaltyIdentifyScreen(true);
    } else if (key == '3') {
      if (isKioskOffline()) {
        showAlertModal("Offline Mode", "Connect online to redeem loyalty rewards.", true);
        pumpMqttDelay(2600);
        resetToHome();
        return;
      }
      DBG_PRINTLN("[HOME] Selecting REDEEM MY POINTS");
      loyaltyDirectRedeem = true;
      phoneNumber = "";
      cardUid = "";
      state = 20;
      DBG_PRINTF("[STATE CHANGE] New state: %d\n", state);
      showLoyaltyIdentifyScreen(true);
    } else if (key == 'D') {
      state = 90;
      adminPinInput = "";
      DBG_PRINTLN("[STATE CHANGE] New state: 90");
      showAdminPinScreen(true);
    }
    return;
  }

  // ---------------- SCREEN 2: ENTER AMOUNT OR QUANTITY (State 2) ----------------
  if (state == 2) {
    if (key == 'A' || key == 'B') {
      inputByML = !inputByML;
      rawOrderInput = "";
      showOrderInputScreen(false);
      return;
    }
    if (key == 'C') {
      if (rawOrderInput.length() > 0) {
        rawOrderInput.remove(rawOrderInput.length() - 1);
        showOrderInputScreen(false);
      }
      return;
    }
    if (key == '#') {
      computeOrderTotals();
      if (orderAmountKES > 0 && dispenseVolumeML >= 50) {
        state = 3;
        showConfirmOrderScreen();
      } else {
        showAlertModal("Minimum Order", "Please select at least 50 ML of fresh milk.", true);
        pumpMqttDelay(1800);
        showOrderInputScreen(true);
      }
      return;
    }
    if (isDigit(key) && rawOrderInput.length() < 5) {
      if (rawOrderInput == "0") rawOrderInput = "";
      rawOrderInput += key;
      showOrderInputScreen(false);
    }
    return;
  }

  // ---------------- SCREEN 3: CONFIRM YOUR ORDER (State 3) ----------------
  if (state == 3) {
    if (key == '1' || key == 'C') {
      state = 2;
      showOrderInputScreen(true);
    } else if (key == '#') {
      state = 4;
      showSelectPaymentMethod();
    }
    return;
  }

  // ---------------- SCREEN 4: SELECT PAYMENT METHOD (State 4) ----------------
  if (state == 4) {
    if (key == '1') {
      if (isKioskOffline()) {
        showAlertModal("Offline Mode", "Press 2 to pay with KORA Card while offline.", true);
        pumpMqttDelay(2600);
        showSelectPaymentMethod();
        return;
      }
      state = 41;
      phoneNumber = "";
      showMpesaPhoneScreen(true);
    } else if (key == '2') {
      state = 52;
      cardUid = "";
      showCardWaitingScreen(true);
    }
    return;
  }

  // ---------------- SCREEN 4B: M-PESA PHONE INPUT (State 41) ----------------
  if (state == 41) {
    if (key == 'C') {
      if (phoneNumber.length() > 0) {
        phoneNumber.remove(phoneNumber.length() - 1);
        showMpesaPhoneScreen(false);
      }
      return;
    }
    if (key == '#') {
      if (isValidKenyaPhone(phoneNumber)) {
        isRedemptionPour = false;
        sendPaymentRequest();
        state = 51;
        animStep = 0;
        mpesaWaitStartMs = millis();
        showMpesaWaitingScreen(true);
      } else {
        showAlertModal("Invalid Phone", "Enter 10-digit Safaricom No. (e.g. 0712345678).", true);
        pumpMqttDelay(2000);
        showMpesaPhoneScreen(true);
      }
      return;
    }
    if (isDigit(key) && phoneNumber.length() < 12) {
      phoneNumber += key;
      showMpesaPhoneScreen(false);
    }
    return;
  }

  // ---------------- SCREEN 5B: CARD TAP / MANUAL UID (State 52) ----------------
  if (state == 52) {
    if (key == 'C' && cardUid.length() > 0) {
      cardUid.remove(cardUid.length() - 1);
      showCardWaitingScreen(false);
      return;
    }
    if (key == '#' && cardUid.length() > 0) {
      authorizeCardTapOrUid();
      return;
    }
    if (cardUid.length() < 14 && (isDigit(key) || (key >= 'A' && key <= 'D'))) {
      cardUid += key;
      showCardWaitingScreen(false);
    }
    return;
  }

  // ---------------- LOYALTY L1: IDENTIFY CUSTOMER (State 20) ----------------
  if (state == 20) {
    if (key == 'C' && phoneNumber.length() > 0) {
      phoneNumber.remove(phoneNumber.length() - 1);
      showLoyaltyIdentifyScreen(false);
      return;
    }
    if (key == '#') {
      if (isValidKenyaPhone(phoneNumber)) {
        state = 21;
        animStep = 0;
        waitingStateStartMs = millis();
        showWaitingModal("Welcome Back", "Fetching your KORA rewards...", true);
        sendPointsInquiry();
      } else {
        showAlertModal("Invalid Phone", "Tap KORA card or enter 10-digit phone (07...).", true);
        pumpMqttDelay(2000);
        showLoyaltyIdentifyScreen(true);
      }
      return;
    }
    if (isDigit(key) && phoneNumber.length() < 12) {
      phoneNumber += key;
      showLoyaltyIdentifyScreen(false);
    }
    return;
  }

  // ---------------- LOYALTY L2: DASHBOARD (State 22) ----------------
  if (state == 22) {
    if ((key == '#' || key == '1') && availablePoints > 0) {
      state = 23;
      pointsToRedeem = "";
      showRedeemPointsScreen(true);
    }
    return;
  }

  // ---------------- LOYALTY L3: REDEEM POINTS INPUT (State 23) ----------------
  if (state == 23) {
    if (key == 'C' && pointsToRedeem.length() > 0) {
      pointsToRedeem.remove(pointsToRedeem.length() - 1);
      showRedeemPointsScreen(false);
      return;
    }
    if (key == '#') {
      int pts = pointsToRedeem.toInt();
      if (pts > 0 && pts <= availablePoints) {
        state = 24;
        showRedeemConfirmScreen();
      }
      return;
    }
    if (isDigit(key) && pointsToRedeem.length() < 5) {
      pointsToRedeem += key;
      showRedeemPointsScreen(false);
    }
    return;
  }

  // ---------------- LOYALTY L4: REDEMPTION CONFIRMATION (State 24) ----------------
  if (state == 24) {
    if (key == '1' || key == 'C') {
      state = 23;
      showRedeemPointsScreen(true);
    } else if (key == '#') {
      state = 26;
      animStep = 0;
      waitingStateStartMs = millis();
      showWaitingModal("Sending SMS Code", "Check your phone for 4-digit OTP", true);
      sendPointsRedeem();
    }
    return;
  }

  // ---------------- LOYALTY SMS OTP ENTRY (State 25) ----------------
  if (state == 25) {
    if (key == 'C' && pointsOtpInput.length() > 0) {
      pointsOtpInput.remove(pointsOtpInput.length() - 1);
      showOtpInputScreen(false);
      return;
    }
    if (key == '#' && pointsOtpInput.length() == 4) {
      isRedemptionPour = true;
      redeemedPtsUsed = pointsToRedeem.toInt();
      state = 26;
      animStep = 0;
      waitingStateStartMs = millis();
      showWaitingModal("Verifying Code", "Confirming your KORA redemption...", true);
      sendPointsOtpVerify();
      return;
    }
    if (isDigit(key) && pointsOtpInput.length() < 4) {
      pointsOtpInput += key;
      showOtpInputScreen(false);
    }
    return;
  }

  // ---------------- OPERATOR ADMIN PIN & MENU (States 90 & 91) ----------------
  if (state == 90) {
    if (key == '#') {
      if (adminPinInput == ADMIN_PIN) {
        state = 91;
        showAdminMenu();
      } else {
        showAlertModal("Access Denied", "Incorrect operator security PIN.", true);
        pumpMqttDelay(2000);
        resetToHome();
      }
      return;
    }
    if (key == 'C' && adminPinInput.length() > 0) {
      adminPinInput.remove(adminPinInput.length() - 1);
      showAdminPinScreen(false);
      return;
    }
    if (isDigit(key) && adminPinInput.length() < 6) {
      adminPinInput += key;
      showAdminPinScreen(false);
    }
    return;
  }

  if (state == 91) {
    if (key == '1') startCleaning(0.0);
    else if (key == '2') startCleaning(5000.0);
    else if (key == '3') startCalibrationWizard();
    else if (key == '4') {
      String netMsg = offlineMode
                        ? ("OFFLINE NVM MODE | Card: " + offlineRfidUid + " (" + String(offlineTxCount) + " tx, " + String((long)offlineTotalML) + "mL)")
                        : ((WiFi.status() == WL_CONNECTED)
                             ? ("WiFi: " + String(WIFI_SSID) + " | MQTT: " + String(client.connected() ? "OK" : "WAIT"))
                             : (gsmOK ? ("EG915 4G | MQTT: " + String(client.connected() ? "OK" : "WAIT")) : ("Offline - Check Router/SIM | NVM: " + offlineRfidUid)));
      showAlertModal("Network & NVM", netMsg, false);
      pumpMqttDelay(3000);
      showAdminMenu();
    } else if (key == 'A') {
      if (!offlineMode) {
        saveOfflineMode(true);
        if (client.connected()) client.disconnect();
        WiFi.disconnect(true);
        WiFi.mode(WIFI_OFF);
        showAlertModal("Offline Mode ON", "NVM Card " + offlineRfidUid + " active for local pours.", false);
        pumpMqttDelay(2200);
      } else {
        saveOfflineMode(false);
        showWaitingModal("Online Mode ON", "Connecting WiFi/4G & KORA Cloud...", true);
        if (!connectWiFi()) connectGSM();
        connectMQTT();
      }
      showAdminMenu();
    }
    return;
  }
}

// =====================================================================
// SETUP
// =====================================================================
void setup() {
#if ENABLE_SERIAL_DEBUG
  Serial.begin(115200);
  delay(200);
#else
  // Client standalone mode: unconditionally shut down UART0 & hold TX0 (Pin 35) + RX0 (Pin 34)
  // steady HIGH at 3.3V so unplugging the 3-pin cable NEVER leaves TX0 toggling or RX0 floating
  // right between I2C_SDA (GPIO 21, Pin 33) and I2C_SCL (GPIO 22, Pin 36).
  Serial.end();
  esp_log_level_set("*", ESP_LOG_NONE);
  pinMode(1, OUTPUT);
  digitalWrite(1, HIGH);     // Stiff 3.3V shield on TX0 (Pin 35) next to I2C_SCL (Pin 36)
  pinMode(3, INPUT_PULLUP);  // Safe 3.3V pull-up on RX0 (Pin 34) next to I2C_SDA (Pin 33)
  delay(100);
#endif

  // 1. Safe Relay Initialization
  pinMode(RELAY1_PIN, OUTPUT);
  pinMode(RELAY2_PIN, OUTPUT);
  setPumpRelays(false);

  // 2. Initialize 2.8" ILI9341 Display
  pinMode(TFT_BL, OUTPUT);
  digitalWrite(TFT_BL, HIGH);

  pinMode(TFT_RST, OUTPUT);
  digitalWrite(TFT_RST, HIGH);
  delay(10);
  digitalWrite(TFT_RST, LOW);
  delay(20);
  digitalWrite(TFT_RST, HIGH);
  delay(150);

  tftSPI.begin(TFT_SCK, -1, TFT_MOSI, TFT_CS);
  tft.begin(24000000);
  tft.setRotation(3);  // 320x240 Landscape Kiosk

  // Screen 0: Elegant KORA Splash Screen
  showSplash("Starting KORA hardware...", 0);

  // 3. Start the shared I2C bus using the proven wiring
  Wire.begin(I2C_SDA, I2C_SCL);
  Wire.setClock(100000);
  pinMode(KEYPAD_INT, INPUT);

  // Initialize PN532 FIRST, then TCA8418
  DBG_PRINTLN("[RFID] Initializing PN532...");
  nfc.begin();
  Wire.setClock(100000);
  uint32_t pn532Version = nfc.getFirmwareVersion();

  if (pn532Version) {
    DBG_PRINTF("[RFID] PN532 detected. Firmware: %u.%u\n",
               (unsigned int)((pn532Version >> 16) & 0xFF),
               (unsigned int)((pn532Version >> 8) & 0xFF));
    nfc.SAMConfig();
    pn532Ready = true;
    DBG_PRINTLN("[RFID] PN532 ready.");
  } else {
    pn532Ready = false;
    DBG_PRINTLN("[RFID] ERROR: PN532 not detected.");
  }

  delay(100);

  // Initialize keypad SECOND on the same I2C bus
  DBG_PRINTLN("[KEYPAD] Initializing TCA8418...");
  Wire.setClock(100000);
  Wire.beginTransmission(TCA_ADDR);
  if (Wire.endTransmission() == 0 && initKeypad()) {
    attachInterrupt(digitalPinToInterrupt(KEYPAD_INT), keypadISR, FALLING);
    DBG_PRINTLN("[KEYPAD] TCA8418 ready.");
  } else {
    DBG_PRINTLN("[KEYPAD] ERROR: TCA8418 initialization failed.");
  }

  showSplash("Calibrating flow sensor...", 40);

  // 4. Flow Sensor & Calibration
  pinMode(FLOW_PIN, INPUT);
  attachInterrupt(digitalPinToInterrupt(FLOW_PIN), pulseISR, RISING);

  prefs.begin("calibration", false);
  if (prefs.isKey("pulsesPerL")) {
    pulsesPerLitre = prefs.getFloat("pulsesPerL", 160.0f);
    if (pulsesPerLitre <= 0.1f) pulsesPerLitre = 160.0f;
    mlPerPulse = 1000.0f / pulsesPerLitre;
  } else {
    mlPerPulse = prefs.getFloat("mlPulse", 6.25f);
    if (mlPerPulse <= 0.0001f) mlPerPulse = 6.25f;
    pulsesPerLitre = 1000.0f / mlPerPulse;
  }
  prefs.end();
  DBG_PRINTF("[CALIBRATION] Active: %.2f Pulses/L (%.4f mL/pulse)\n", pulsesPerLitre, mlPerPulse);

  // Load persisted pricing and loyalty parameters (auto-synced via MQTT)
  prefs.begin("loyalty", false);
  if (prefs.isKey("priceL")) {
    pricePerLitre = prefs.getFloat("priceL", 75.0f);
  }
  if (prefs.isKey("pointVal")) {
    pointValueKes = prefs.getFloat("pointVal", 1.0f);
  }
  if (prefs.isKey("kesPerPt")) {
    kesPerPoint = prefs.getInt("kesPerPt", 20);
  }
  prefs.end();
  DBG_PRINTF("[LOYALTY RULES] Active: Price=KES %.1f/L | 1 Pt=KES %.2f | 1 Pt per KES %d\n", pricePerLitre, pointValueKes, kesPerPoint);

  // Load persisted Offline Mode flag & authorized RFID UID ("01D7DC5D") from ESP32 NVS
  loadOfflineNvmConfig();

  // 5. Connect WiFi / GSM only when Online Mode is active; boot instantly if Offline NVM Mode
  if (offlineMode) {
    WiFi.disconnect(true);
    WiFi.mode(WIFI_OFF);
    showSplash("Offline NVM Mode ready.", 100);
    delay(400);
  } else {
    showSplash("Connecting to KORA Cloud...", 70);
    if (!connectWiFi()) {
      showSplash("Connecting cellular network...", 85);
      connectGSM();
    }

    connectMQTT();
    showSplash("Ready.", 100);
    delay(400);
  }

  lastUserActivityMs = millis();
  showWelcomeHome();
}

// =====================================================================
// MAIN LOOP (Non-Blocking Dispense + Reconnect + Timeouts + Flow Watchdog)
// =====================================================================
void loop() {
  static unsigned long lastKeypadPoll = 0;
  unsigned long now = millis();

  // 1. Poll TCA8418 Keypad & 55ms physical hold filter every 15ms
  if ((unsigned long)(now - lastKeypadPoll) >= 15) {
    interruptFlag = false;
    lastKeypadPoll = now;
    processKeyEvents();
  }

  // 2. Service Active MQTT Packet Listener & Auto-Reconnect
  if (client.connected()) {
    client.loop();
  } else {
    maintainConnectivity();
  }

  // 3. Signal Header Refresh (on Home Screen only)
  refreshSignalHeader();

  // 4. Non-Blocking Milk Dispensing Execution (Pauses & Resumes via 0x8F)
  if (state == 6 && isDispensingActive && !isDispensePaused) {
    noInterrupts();
    long currentPulses = pulseCount;
    interrupts();
    dispensedML = currentPulses * mlPerPulse;

    if (currentPulses != lastWatchdogPulseCount) {
      lastWatchdogPulseCount = currentPulses;
      lastFlowPulseAtMs = now;
    } else if ((unsigned long)(now - lastFlowPulseAtMs) >= 20000) {
      // Dry-run pump protection: pause if 20 seconds elapse with zero flow pulses
      DBG_PRINTLN("[FLOW WATCHDOG] No flow detected for 20s -> Pausing pump safely.");
      pauseDispensing();
      showAlertModal("Check Bottle / Tank", "No milk flow detected. Press Start Button to resume.", true);
      pumpMqttDelay(2500);
      drawDispensingScreenShell("Dispensing Fresh Milk");
      updateDispensingScreenLive(dispensedML, dispenseVolumeML, dispenseStreamTick);
      setDispensingPausedUI(true, "Dispensing Fresh Milk");
      return;
    }

    if ((unsigned long)(now - lastDispenseSerialLog) >= 250) {
      lastDispenseSerialLog = now;
      DBG_PRINTF("[PULSE DETECTED] Pulses: %ld | Dispensed: %d / %d mL\n",
                 currentPulses, (int)dispensedML, (int)dispenseVolumeML);
    }

    if ((unsigned long)(now - lastDispenseUiRefresh) >= 110) {
      lastDispenseUiRefresh = now;
      dispenseStreamTick++;
      updateDispensingScreenLive(dispensedML, dispenseVolumeML, dispenseStreamTick);
    }

    if (dispensedML >= dispenseVolumeML) {
      finishDispensing();
      return;
    }
  }

  // 4b. Operator Line Flush / Cleaning Execution (Also Pauses & Resumes via 0x8F)
  if (state == 92 && isCleaningActive && !isCleaningPaused) {
    noInterrupts();
    long cleanPulses = pulseCount;
    interrupts();
    dispensedML = cleanPulses * mlPerPulse;
    static unsigned long lastCleanUi = 0;
    static uint8_t cleanWave = 0;
    if ((unsigned long)(now - lastCleanUi) >= 180) {
      lastCleanUi = now;
      cleanWave++;
      updateDispensingScreenLive(dispensedML, cleaningVolumeTarget, cleanWave);
      DBG_PRINTF("[CLEAN/FLUSH PULSE] Count: %ld | Flushed: %d mL\n", cleanPulses, (int)dispensedML);
    }
    if (cleaningVolumeTarget > 0 && dispensedML >= cleaningVolumeTarget) {
      stopCleaning();
      return;
    }
  }

  // 4c. Operator 3x 1,000 mL Calibration Live Pulse Refresh (State 93)
  if (state == 93 && isCalibratingPour) {
    if ((unsigned long)(now - lastCalUiRefresh) >= 120) {
      lastCalUiRefresh = now;
      updateCalibrationLiveNumbers();
      DBG_PRINTF("[CALIBRATION RUN %u/3] Pulses: %ld | Est: %d mL\n",
                 calRunIndex + 1, pulseCount, (int)(pulseCount * mlPerPulse));
    }
  }

  // 4d. Smooth Non-Blocking Waiting Animations
  if ((unsigned long)(now - lastAnimTick) >= 400) {
    lastAnimTick = now;
    animStep++;
    if (state == 51) showMpesaWaitingScreen(false);
    else if (state == 53) showWaitingModal("Verifying Card", "Authorizing contactless payment...", false);
    else if (state == 21) showWaitingModal("Welcome Back", "Fetching your KORA rewards...", false);
    else if (state == 26) showWaitingModal("Please Wait", "Processing KORA rewards...", false);
  }

  // 4e. Network & Payment Waiting Timeouts (Prevent hanging spinners)
  if (state == 51 && mpesaWaitStartMs > 0 && (unsigned long)(now - mpesaWaitStartMs) >= 95000) {
    mpesaWaitStartMs = 0;
    showAlertModal("M-Pesa Timeout", "No confirmation received. Please try again.", true);
    pumpMqttDelay(2800);
    resetToHome();
    return;
  }

  if (state == 53 && cardVerifyStartMs > 0) {
    if (!client.connected() && (unsigned long)(now - cardVerifyStartMs) >= 8000 && isOfflineAuthorizedCard(cardUid)) {
      lastTx = "OFFLINE-" + String((uint32_t)esp_random());
      pulseCount = 0;
      dispensedML = 0.0;
      DBG_PRINTF("[OFFLINE FALLBACK] Broker unreachable -> Authorized NVM card %s\n", cardUid.c_str());
      state = 59;
      showReadyToPourScreen();
      return;
    }
    if ((unsigned long)(now - cardVerifyStartMs) >= 15000) {
      cardVerifyStartMs = 0;
      showAlertModal("Card Timeout", "Server did not respond. Please tap again.", true);
      pumpMqttDelay(2500);
      cardUid = "";
      state = 52;
      showCardWaitingScreen(true);
      return;
    }
  }

  if ((state == 21 || state == 26) && waitingStateStartMs > 0 && (unsigned long)(now - waitingStateStartMs) >= 15000) {
    waitingStateStartMs = 0;
    showAlertModal("Request Timeout", "Server did not respond. Please check connection.", true);
    pumpMqttDelay(2600);
    resetToHome();
    return;
  }

  // 4f. Non-Blocking Receipt / Redemption Success Auto-Return (States 7 & 27)
  if ((state == 7 || state == 27) && thankYouStartMs > 0 && (unsigned long)(now - thankYouStartMs) >= 4500) {
    resetToHome();
    return;
  }

  // 4g. Customer Input Screen Inactivity Auto-Home (60s)
  if ((state == 2 || state == 3 || state == 4 || state == 41 || state == 52 ||
       state == 20 || state == 22 || state == 23 || state == 24 || state == 25) &&
      (unsigned long)(now - lastUserActivityMs) >= 60000) {
    resetToHome();
    return;
  }

  // 5. Serial Monitor Real-Time Flow Pulse Diagnostic Logger
  if (isrPulseDetectedCount != (unsigned long)lastReportedPulseCount) {
    unsigned long newPulses = isrPulseDetectedCount - (unsigned long)lastReportedPulseCount;
    lastReportedPulseCount = isrPulseDetectedCount;
    DBG_PRINTF(">>> [FLOW SENSOR PULSE] GPIO %d | +%lu pulses | Total: %lu (%.2f mL) <<<\n",
               FLOW_PIN, newPulses, isrPulseDetectedCount, (float)isrPulseDetectedCount * mlPerPulse);
  }

  // 6. State Transition Monitor (Prints ONLY when state changes)
  static int previousState = -1;
  if (state != previousState) {
    DBG_PRINTF("[ATM STATE MONITOR] %d -> %d\n", previousState, state);
    previousState = state;
  }

  // 7. Contactless Card Scan (State 52 Payment & State 20 Loyalty)
  checkRfidReader();

  // Yield briefly so FreeRTOS/WiFi tasks run cleanly without tight-loop bus noise
  delay(2);
}
