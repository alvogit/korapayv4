import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';

// Define DB paths for fallback
const DATA_DIR = path.resolve(process.cwd(), 'assets', '.aistudio', 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

// Ensure files exist
const TENANTS_FILE = path.join(DATA_DIR, 'tenants.json');
const USERS_FILE = path.join(DATA_DIR, 'users.json');
const MACHINES_FILE = path.join(DATA_DIR, 'machines.json');
const TRANSACTIONS_FILE = path.join(DATA_DIR, 'transactions.json');
const LOGS_FILE = path.join(DATA_DIR, 'logs.json');
const WALLET_TOPUPS_FILE = path.join(DATA_DIR, 'wallet_topups.json');
const CUSTOMERS_FILE = path.join(DATA_DIR, 'customers.json');
const LOYALTY_LOGS_FILE = path.join(DATA_DIR, 'loyalty_logs.json');
const WHATSAPP_LOGS_FILE = path.join(DATA_DIR, 'whatsapp_logs.json');
const WHATSAPP_CONFIG_FILE = path.join(DATA_DIR, 'whatsapp_config.json');
const RFID_CARDS_FILE = path.join(DATA_DIR, 'rfid_cards.json');
const RFID_TOPUPS_FILE = path.join(DATA_DIR, 'rfid_topups.json');
const MILK_DELIVERIES_FILE = path.join(DATA_DIR, 'milk_deliveries.json');

const initJsonFile = (filePath: string, defaultData: any) => {
  if (!fs.existsSync(filePath)) {
    fs.writeFileSync(filePath, JSON.stringify(defaultData, null, 2));
  }
};

// ---------------------------------------------------------------------
// 1. MONGOOSE SCHEMA DEFINITIONS (For Production MongoDB environments)
// ---------------------------------------------------------------------

const TenantSchema = new mongoose.Schema({
  tenantId: { type: String, required: true, unique: true, index: true },
  name: { type: String, required: true },
  companyEmail: { type: String, required: true },
  plan: { type: String, enum: ['Basic', 'Pro', 'Enterprise'], default: 'Pro' },
  status: { type: String, enum: ['Active', 'Suspended'], default: 'Active' },
  maxMachines: { type: Number, default: 5 },
  createdAt: { type: Date, default: Date.now },
  balance: { type: Number, default: 0 },
  tillNumber: { type: String, default: '' },
  consumerKey: { type: String, default: '' },
  consumerSecret: { type: String, default: '' },
  shortCode: { type: String, default: '' },
  passKey: { type: String, default: '' },
});

const UserSchema = new mongoose.Schema({
  email: { type: String, required: true, unique: true, index: true },
  password: { type: String, required: true },
  name: { type: String, required: true },
  firstName: { type: String, default: '' },
  lastName: { type: String, default: '' },
  phoneNumber: { type: String, default: '' },
  role: { type: String, enum: ['admin', 'operator', 'attendant'], default: 'operator' },
  tenantId: { type: String, index: true }, // For operators/attendants, binds them to a tenant
  assignedMachineIds: { type: [String], default: [] }, // Optional ATM filter for attendants
  createdAt: { type: Date, default: Date.now },
});

const MachineSchema = new mongoose.Schema({
  machineId: { type: String, required: true, unique: true, index: true },
  name: { type: String, required: true },
  location: { type: String, required: true },
  town: { type: String, default: '', index: true },
  zone: { type: String, default: '', index: true },
  latitude: { type: Number, default: null },
  longitude: { type: Number, default: null },
  serviceRadiusKm: { type: Number, default: 3 },
  status: { type: String, enum: ['online', 'offline'], default: 'offline' },
  lastHeartbeat: { type: Date, default: Date.now },
  capacity: { type: Number, required: true, default: 100 }, // in Litres
  stock: { type: Number, required: true, default: 80 },     // in Litres
  productType: { type: String, enum: ['milk', 'yoghurt', 'water', 'oil', 'fuel'], default: 'milk' },
  pricePerLitre: { type: Number, required: true, default: 70 }, // KES
  lowStockLimit: { type: Number, required: true, default: 15 }, // Low stock threshold alert limit
  isDisabled: { type: Boolean, default: false },
  tenantId: { type: String, index: true, required: true }, // Binds machine to a tenant
});

const TransactionSchema = new mongoose.Schema({
  transactionId: { type: String, required: true, unique: true, index: true },
  mpesaReceiptNumber: { type: String, unique: true, sparse: true, index: true },
  machineId: { type: String, required: true, index: true },
  phoneNumber: { type: String, required: true },
  amount: { type: Number, required: true },
  paymentMethod: { type: String, enum: ['MPESA', 'RFID_CASH', 'CASH_ATTENDANT', 'LOYALTY_POINTS'], default: 'MPESA', index: true },
  rfidCardUid: { type: String, index: true },
  status: { 
    type: String, 
    enum: ['REQUESTED', 'PENDING', 'PAID', 'DISPENSED', 'COMPLETED', 'FAILED'], 
    default: 'REQUESTED',
    index: true
  },
  mlDispensed: { type: Number, default: 0 },
  dispensePin: { type: String, index: true },
  pinExpiresAt: { type: Date },
  isPinRedeemed: { type: Boolean, default: false },
  dispensedVia: { type: String, enum: ['KEYPAD', 'WHATSAPP_POUR', 'DIRECT', 'RFID_TAP', 'ATTENDANT'], default: 'DIRECT' },
  dispensedBy: { type: String },
  completedAt: { type: Date },
  pointsRedeemed: { type: Number, default: 0 },
  discountAmount: { type: Number, default: 0 },
  callbackRawData: { type: Object },
  errorReason: { type: String },
  CheckoutRequestID: { type: String, index: true },
  MerchantRequestID: { type: String },
  tenantId: { type: String, index: true, required: true }, // Isolated per tenant ledger
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now },
});

const LogSchema = new mongoose.Schema({
  timestamp: { type: Date, default: Date.now },
  type: { type: String, enum: ['MQTT', 'PAYMENT', 'MACHINE', 'AUTH', 'SYSTEM'], required: true },
  severity: { type: String, enum: ['INFO', 'WARN', 'ERROR'], default: 'INFO' },
  message: { type: String, required: true },
  machineId: { type: String, index: true },
  transactionId: { type: String, index: true },
  tenantId: { type: String, index: true }, // Optional - undefined means system-wide admin only
});

const WalletTopUpSchema = new mongoose.Schema({
  topUpId: { type: String, required: true, unique: true, index: true },
  tenantId: { type: String, required: true, index: true },
  phoneNumber: { type: String, required: true },
  amount: { type: Number, required: true },
  status: { type: String, enum: ['PENDING', 'COMPLETED', 'FAILED'], default: 'PENDING', index: true },
  mpesaReceiptNumber: { type: String, unique: true, sparse: true, index: true },
  CheckoutRequestID: { type: String, index: true },
  MerchantRequestID: { type: String },
  errorReason: { type: String },
  callbackRawData: { type: Object },
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now },
});

const CustomerSchema = new mongoose.Schema({
  phoneNumber: { type: String, required: true, unique: true, index: true },
  name: { type: String, default: '' },
  firstName: { type: String, default: '' },
  lastName: { type: String, default: '' },
  pointsBalance: { type: Number, default: 0 },
  totalSpent: { type: Number, default: 0 },
  totalLitres: { type: Number, default: 0 },
  lastPurchaseDate: { type: Date },
  createdAt: { type: Date, default: Date.now },
  tenantId: { type: String, index: true },
  preferredMachineId: { type: String, index: true },
  notes: { type: String, default: '' },
  lastFollowUpDate: { type: Date },
  followUpCount: { type: Number, default: 0 }
});

const LoyaltyLogSchema = new mongoose.Schema({
  logId: { type: String, required: true, unique: true, index: true },
  phoneNumber: { type: String, required: true, index: true },
  type: { type: String, enum: ['EARN', 'REDEEM', 'BONUS_FOLLOWUP', 'ADMIN_ADJUST'], required: true },
  points: { type: Number, required: true },
  balanceAfter: { type: Number, required: true },
  reason: { type: String, required: true },
  transactionId: { type: String, index: true },
  createdAt: { type: Date, default: Date.now }
});

const WhatsAppMessageLogSchema = new mongoose.Schema({
  messageId: { type: String, required: true, unique: true, index: true },
  phoneNumber: { type: String, required: true, index: true },
  direction: { type: String, enum: ['INBOUND', 'OUTBOUND'], required: true },
  role: { type: String, enum: ['customer', 'merchant', 'admin'], default: 'customer' },
  content: { type: String, required: true },
  reply: { type: String },
  intent: { type: String },
  status: { type: String, default: 'SENT' },
  createdAt: { type: Date, default: Date.now }
});

const WhatsAppConfigSchema = new mongoose.Schema({
  configId: { type: String, default: 'global_config', unique: true },
  pointsPerKes: { type: Number, default: 0.1 },
  redemptionKesPerPoint: { type: Number, default: 1.0 },
  dormantDaysThreshold: { type: Number, default: 7 },
  dormantBonusPoints: { type: Number, default: 20 },
  autoFollowUpEnabled: { type: Boolean, default: true },
  metaPhoneNumberId: { type: String, default: '' },
  metaAccessToken: { type: String, default: '' },
  metaVerifyToken: { type: String, default: '' },
  metaWabaId: { type: String, default: '' },
  twilioAccountSid: { type: String, default: '' },
  twilioAuthToken: { type: String, default: '' },
  twilioFromNumber: { type: String, default: '' },
  updatedAt: { type: Date, default: Date.now }
});

const RFIDCardSchema = new mongoose.Schema({
  cardUid: { type: String, required: true, unique: true, index: true },
  cardNumber: { type: String, unique: true, sparse: true, index: true },
  cardType: { type: String, enum: ['CUSTOMER', 'MASTER_ATTENDANT'], default: 'CUSTOMER' },
  customerPhone: { type: String, index: true },
  customerName: { type: String, default: '' },
  balance: { type: Number, default: 0 },
  status: { type: String, enum: ['ACTIVE', 'BLOCKED', 'LOST'], default: 'ACTIVE', index: true },
  tenantId: { type: String, required: true, index: true },
  assignedMachineId: { type: String, index: true },
  lastTappedAt: { type: Date },
  totalDispensedLitres: { type: Number, default: 0 },
  createdAt: { type: Date, default: Date.now },
  notes: { type: String, default: '' }
});

const RFIDTopUpLogSchema = new mongoose.Schema({
  topUpId: { type: String, required: true, unique: true, index: true },
  cardUid: { type: String, required: true, index: true },
  amount: { type: Number, required: true },
  paymentMethod: { type: String, enum: ['CASH', 'MPESA'], default: 'CASH' },
  performedBy: { type: String, default: 'Attendant' },
  tenantId: { type: String, required: true, index: true },
  notes: { type: String, default: '' },
  createdAt: { type: Date, default: Date.now }
});

const MilkDeliverySchema = new mongoose.Schema({
  deliveryId: { type: String, required: true, unique: true, index: true },
  machineId: { type: String, required: true, index: true },
  machineName: { type: String, default: '' },
  litresAdded: { type: Number, required: true },
  previousStock: { type: Number, required: true },
  newStock: { type: Number, required: true },
  supplier: { type: String, default: '' },
  notes: { type: String, default: '' },
  recordedBy: { type: String, required: true },
  tenantId: { type: String, required: true, index: true },
  createdAt: { type: Date, default: Date.now }
});

// Create Mongoose Models (only compiled if needed)
let TenantModel: any;
let UserModel: any;
let MachineModel: any;
let TransactionModel: any;
let LogModel: any;
let WalletTopUpModel: any;
let CustomerModel: any;
let LoyaltyLogModel: any;
let WhatsAppMessageLogModel: any;
let WhatsAppConfigModel: any;
let RFIDCardModel: any;
let RFIDTopUpLogModel: any;
let MilkDeliveryModel: any;

let isMongoConnected = false;
let lastMongoError: string | null = null;
let mongoModeReason = 'Not initialized yet';

export function getDatabaseStatus() {
  const rawUri = (process.env.MONGODB_URI || '').trim().replace(/^["']|["']$/g, '');
  const hasMongoUri = Boolean(
    rawUri &&
    !rawUri.startsWith('MY_') &&
    !rawUri.includes('<username>') &&
    rawUri !== 'mongodb://localhost:27017/mpesa-iot-payments'
  );
  return {
    isMongoConnected,
    storageMode: isMongoConnected ? 'mongodb' : 'local_json_fallback',
    hasMongoUriConfigured: hasMongoUri,
    reason: isMongoConnected ? 'Connected to MongoDB' : (lastMongoError || mongoModeReason)
  };
}

export const DUMMY_PHONE_NUMBERS = [
  '254712345678', '254789123456', '254700000000', 
  '254711223344', '254722334455', '254722110099', '254733445566'
];
export const DUMMY_TX_IDS = [
  'TX-1718429402000-8472', 'TX-1718429402000-8473', 'TX-1718429402000-8474',
  'TX-1718430103000-2917', 'TX-1718431901000-5231', 'TX-1718432304000-9831',
  'RFID-1789734076707-6781', 'RFID-1789661629976-9957', 'TX-1789579451277-9857'
];

export async function purgeDummyDataAndSyncActualCustomers() {
  try {
    if (isMongoConnected && TransactionModel && CustomerModel) {
      // 1. Purge dummy test transactions
      await TransactionModel.deleteMany({
        $or: [
          { phoneNumber: { $in: DUMMY_PHONE_NUMBERS } },
          { transactionId: { $in: DUMMY_TX_IDS } }
        ]
      });

      // 2. Purge dummy customer records
      await CustomerModel.deleteMany({
        $or: [
          { phoneNumber: { $in: DUMMY_PHONE_NUMBERS } },
          { name: { $in: ['Grace Mwangi', 'David Ochieng', 'Mercy Wanjiku', 'Brian Kiprono'] } }
        ]
      });

      // 3. Purge dummy RFID cards and top-up logs
      if (RFIDCardModel) {
        await RFIDCardModel.deleteMany({
          $or: [
            { customerPhone: { $in: DUMMY_PHONE_NUMBERS } },
            { cardUid: { $in: ['E2806892', 'A1B2C3D4'] } }
          ]
        });
      }
      if (RFIDTopUpLogModel) {
        await RFIDTopUpLogModel.deleteMany({
          cardUid: { $in: ['E2806892', 'A1B2C3D4'] }
        });
      }
      if (LoyaltyLogModel) {
        await LoyaltyLogModel.deleteMany({
          phoneNumber: { $in: DUMMY_PHONE_NUMBERS }
        });
      }

      // 4. Sync ALL actual paying customers from real completed/paid transactions in MongoDB
      const completedTxs = await TransactionModel.find({
        status: { $in: ['COMPLETED', 'PAID'] },
        phoneNumber: { $nin: DUMMY_PHONE_NUMBERS }
      }).lean();

      const customerMap = new Map<string, any>();
      for (const tx of completedTxs) {
        if (!tx.phoneNumber) continue;
        const cleanPhone = tx.phoneNumber.replace(/[^0-9]/g, '');
        if (cleanPhone.length < 9 || DUMMY_PHONE_NUMBERS.includes(cleanPhone)) continue;

        if (!customerMap.has(cleanPhone)) {
          customerMap.set(cleanPhone, {
            phoneNumber: cleanPhone,
            name: `Customer +${cleanPhone.slice(-4)}`,
            firstName: '',
            totalSpent: 0,
            totalLitres: 0,
            lastPurchaseDate: new Date(0),
            createdAt: new Date(tx.createdAt || Date.now()),
            tenantId: tx.tenantId || 'tenant_01'
          });
        }

        const cust = customerMap.get(cleanPhone);
        cust.totalSpent += Number(tx.amount || 0);
        cust.totalLitres += Number(((tx.mlDispensed || 0) / 1000).toFixed(2));
        
        // Extract first name from M-Pesa callback metadata if present
        if (!cust.firstName && tx.callbackRawData) {
          const items = tx.callbackRawData?.Body?.stkCallback?.CallbackMetadata?.Item || [];
          for (const it of items) {
            if (['FirstName', 'CustomerName', 'FullName', 'Name', 'CustomerFirstname'].includes(it.Name) && it.Value) {
              const fname = String(it.Value).trim().split(' ')[0];
              if (fname) {
                cust.firstName = fname;
                cust.name = fname;
              }
            }
          }
          if (!cust.firstName) {
            const rawFirst = tx.callbackRawData?.FirstName || tx.callbackRawData?.CustomerName || tx.callbackRawData?.Body?.stkCallback?.FirstName;
            if (rawFirst) {
              const fname = String(rawFirst).trim().split(' ')[0];
              if (fname) {
                cust.firstName = fname;
                cust.name = fname;
              }
            }
          }
        }

        const txDate = new Date(tx.createdAt || Date.now());
        if (txDate > cust.lastPurchaseDate) {
          cust.lastPurchaseDate = txDate;
          if (tx.tenantId) cust.tenantId = tx.tenantId;
        }
        if (txDate < cust.createdAt) {
          cust.createdAt = txDate;
        }
      }

      // Upsert every actual paying customer into CustomerModel
      for (const [phone, data] of customerMap.entries()) {
        const points = Math.max(0, Math.round(data.totalSpent * 0.1));
        const existing = await CustomerModel.findOne({ phoneNumber: phone });
        if (existing) {
          existing.totalSpent = data.totalSpent;
          existing.totalLitres = Number(data.totalLitres.toFixed(2));
          existing.pointsBalance = existing.pointsBalance ? Math.max(existing.pointsBalance, points) : points;
          existing.lastPurchaseDate = data.lastPurchaseDate;
          if (data.firstName && !existing.firstName) {
            existing.firstName = data.firstName;
            existing.name = data.firstName;
          }
          await existing.save();
        } else {
          await CustomerModel.create({
            phoneNumber: phone,
            name: data.name,
            firstName: data.firstName || '',
            pointsBalance: points,
            totalSpent: data.totalSpent,
            totalLitres: Number(data.totalLitres.toFixed(2)),
            lastPurchaseDate: data.lastPurchaseDate,
            createdAt: data.createdAt,
            tenantId: data.tenantId
          });
        }
      }

      console.log(`✅ Synced ${customerMap.size} actual paying customers from completed transactions in database.`);
    } else {
      // Local fallback mode: purge dummy items from JSON files
      if (fs.existsSync(TRANSACTIONS_FILE)) {
        let txs = JSON.parse(fs.readFileSync(TRANSACTIONS_FILE, 'utf-8'));
        txs = txs.filter((t: any) => !DUMMY_PHONE_NUMBERS.includes(t.phoneNumber) && !DUMMY_TX_IDS.includes(t.transactionId));
        fs.writeFileSync(TRANSACTIONS_FILE, JSON.stringify(txs, null, 2));

        const customerMap = new Map<string, any>();
        for (const tx of txs.filter((t: any) => t.status === 'COMPLETED' || t.status === 'PAID')) {
          const cleanPhone = (tx.phoneNumber || '').replace(/[^0-9]/g, '');
          if (!cleanPhone || cleanPhone.length < 9) continue;
          if (!customerMap.has(cleanPhone)) {
            customerMap.set(cleanPhone, {
              phoneNumber: cleanPhone,
              name: `Customer +${cleanPhone.slice(-4)}`,
              pointsBalance: 0,
              totalSpent: 0,
              totalLitres: 0,
              lastPurchaseDate: tx.createdAt || new Date().toISOString(),
              createdAt: tx.createdAt || new Date().toISOString(),
              tenantId: tx.tenantId || 'tenant_01'
            });
          }
          const c = customerMap.get(cleanPhone);
          c.totalSpent += Number(tx.amount || 0);
          c.totalLitres += Number(((tx.mlDispensed || 0) / 1000).toFixed(2));
          c.pointsBalance = Math.round(c.totalSpent * 0.1);
        }
        fs.writeFileSync(CUSTOMERS_FILE, JSON.stringify(Array.from(customerMap.values()), null, 2));
      }
    }
  } catch (err) {
    console.error('Error in purgeDummyDataAndSyncActualCustomers:', err);
  }
}

export async function connectDatabase() {
  const uri = "mongodb://barber:Alvin%405735@ac-mvl6t06-shard-00-00.2hdovbb.mongodb.net:27017,ac-mvl6t06-shard-00-01.2hdovbb.mongodb.net:27017,ac-mvl6t06-shard-00-02.2hdovbb.mongodb.net:27017/korapay?ssl=true&replicaSet=atlas-b62e63-shard-0&authSource=admin&retryWrites=true&w=majority&appName=korapay";
  const isPlaceholder =
    !rawUri ||
    rawUri.startsWith('MY_') ||
    rawUri.includes('<username>') ||
    rawUri === 'mongodb://localhost:27017/mpesa-iot-payments';

  if (isPlaceholder) {
    mongoModeReason = !rawUri
      ? 'MONGODB_URI environment variable is not set'
      : 'MONGODB_URI is still set to a placeholder/localhost URI';
    lastMongoError = null;
    console.log(`ℹ️ Using local JSON file storage (${mongoModeReason}).`);
    isMongoConnected = false;
    initializeFallbackData();
    await purgeDummyDataAndSyncActualCustomers();
    return false;
  }

  try {
    const maskedUri = rawUri.replace(/\/\/([^/:@]+):([^@]+)@/, '//$1:****@');
    console.log(`Connecting to MongoDB at: ${maskedUri}`);
    mongoose.connection.on('connected', () => {
      isMongoConnected = true;
      lastMongoError = null;
    });
    mongoose.connection.on('disconnected', () => {
      isMongoConnected = false;
    });
    mongoose.connection.on('error', (connErr) => {
      isMongoConnected = false;
      lastMongoError = connErr?.message || 'disconnected';
      console.log(`ℹ️ MongoDB connection notice: ${lastMongoError}`);
    });
    mongoose.set('sanitizeFilter', true);
    await mongoose.connect(rawUri, {
      serverSelectionTimeoutMS: 10000,
      family: 4,
    });
    isMongoConnected = true;
    lastMongoError = null;
    mongoModeReason = 'Connected';
    console.log('✅ Real MongoDB Connected Successfully!');
    
    TenantModel = mongoose.models.Tenant || mongoose.model('Tenant', TenantSchema);
    UserModel = mongoose.models.User || mongoose.model('User', UserSchema);
    MachineModel = mongoose.models.Machine || mongoose.model('Machine', MachineSchema);
    TransactionModel = mongoose.models.Transaction || mongoose.model('Transaction', TransactionSchema);
    LogModel = mongoose.models.Log || mongoose.model('Log', LogSchema);
    WalletTopUpModel = mongoose.models.WalletTopUp || mongoose.model('WalletTopUp', WalletTopUpSchema);
    CustomerModel = mongoose.models.Customer || mongoose.model('Customer', CustomerSchema);
    LoyaltyLogModel = mongoose.models.LoyaltyLog || mongoose.model('LoyaltyLog', LoyaltyLogSchema);
    WhatsAppMessageLogModel = mongoose.models.WhatsAppMessageLog || mongoose.model('WhatsAppMessageLog', WhatsAppMessageLogSchema);
    WhatsAppConfigModel = mongoose.models.WhatsAppConfig || mongoose.model('WhatsAppConfig', WhatsAppConfigSchema);
    RFIDCardModel = mongoose.models.RFIDCard || mongoose.model('RFIDCard', RFIDCardSchema);
    RFIDTopUpLogModel = mongoose.models.RFIDTopUpLog || mongoose.model('RFIDTopUpLog', RFIDTopUpLogSchema);
    MilkDeliveryModel = mongoose.models.MilkDelivery || mongoose.model('MilkDelivery', MilkDeliverySchema);
    
    // Seed Tenants in Mongo if empty
    const tenantsCount = await TenantModel.countDocuments();
    if (tenantsCount === 0) {
      await TenantModel.insertMany([
        { tenantId: 'tenant_01', name: 'Nairobi Smart Dairy', companyEmail: 'nairobi@smartdairy.ke', plan: 'Pro', status: 'Active', maxMachines: 5, balance: 14200, tillNumber: '174379' },
        { tenantId: 'tenant_02', name: 'Westlands Dairy Ltd', companyEmail: 'westlands@dairy.ke', plan: 'Enterprise', status: 'Active', maxMachines: 10, balance: 27800, tillNumber: '283749' }
      ]);
      console.log('✅ Default SaaS Tenants seeded in real MongoDB.');
    }

    // Bootstrap initial admin ONLY from explicit environment configuration (no hardcoded default passwords)
    const envAdminPass = (process.env.ADMIN_PASSWORD || '').trim();
    const envAdminEmail = (process.env.ADMIN_EMAIL || 'admin@atm.ke').trim().toLowerCase();
    if (envAdminPass) {
      const existingEnvAdmin = await UserModel.findOne({ email: envAdminEmail });
      const hashedPassword = await bcrypt.hash(envAdminPass, 12);
      if (!existingEnvAdmin) {
        await UserModel.create({
          email: envAdminEmail,
          password: hashedPassword,
          name: 'Korapay Admin System',
          role: 'admin',
        });
        console.log('✅ Admin user bootstrapped from environment configuration in MongoDB.');
      }
    }
    
    // Seed initial machines in Mongo if empty
    const machinesCount = await MachineModel.countDocuments();
    if (machinesCount === 0) {
      await MachineModel.insertMany([
        { machineId: 'ATM_THK_KND_01', name: 'Kiandutu Fresh Milk ATM', location: 'Kiandutu Market Road, Thika', town: 'Thika', zone: 'Kiandutu', latitude: -1.0448, longitude: 37.0815, serviceRadiusKm: 3, status: 'online', capacity: 150, stock: 110.0, productType: 'milk', pricePerLitre: 65, lowStockLimit: 15, tenantId: 'tenant_01' },
        { machineId: 'ATM_NBO_01', name: 'Nairobi CBD Milk ATM', location: 'Kimathi Street, Nairobi', town: 'Nairobi', zone: 'CBD', latitude: -1.2833, longitude: 36.8219, serviceRadiusKm: 3, status: 'online', capacity: 150, stock: 92.5, productType: 'milk', pricePerLitre: 70, lowStockLimit: 15, tenantId: 'tenant_01' },
        { machineId: 'ATM_NBO_02', name: 'Westlands Yoghurt ATM', location: 'Sarit Centre, Westlands', town: 'Nairobi', zone: 'Westlands', latitude: -1.2612, longitude: 36.8019, serviceRadiusKm: 3, status: 'online', capacity: 100, stock: 45.0, productType: 'yoghurt', pricePerLitre: 120, lowStockLimit: 20, tenantId: 'tenant_02' },
        { machineId: 'ATM_KSM_01', name: 'Kisumu Plaza Milk ATM', location: 'Oginga Odinga Road, Kisumu', town: 'Kisumu', zone: 'CBD', latitude: -0.1022, longitude: 34.7617, serviceRadiusKm: 3, status: 'online', capacity: 120, stock: 15.5, productType: 'milk', pricePerLitre: 65, lowStockLimit: 15, tenantId: 'tenant_01' },
        { machineId: 'ATM_MSA_01', name: 'Mombasa Coastal ATM', location: 'Nyali Cinemax, Mombasa', town: 'Mombasa', zone: 'Nyali', latitude: -4.0286, longitude: 39.7136, serviceRadiusKm: 3, status: 'offline', capacity: 150, stock: 0.0, productType: 'milk', pricePerLitre: 75, lowStockLimit: 25, tenantId: 'tenant_02' },
        { machineId: 'ATM_NBO_03', name: 'KORA Milk ATM #3 (Nairobi)', location: 'Nairobi Central Kiosk, Kenya', town: 'Nairobi', zone: 'Central', latitude: -1.2864, longitude: 36.8172, serviceRadiusKm: 3, status: 'online', capacity: 150, stock: 120.0, productType: 'milk', pricePerLitre: 75, lowStockLimit: 15, tenantId: 'tenant_01' },
      ]);
      console.log('✅ Initial ATM Machines seeded in real MongoDB.');
    }

    // Clean up any old dummy test numbers/seed entries and sync all actual paying customers
    await purgeDummyDataAndSyncActualCustomers();
    
    return true;
  } catch (error: any) {
    isMongoConnected = false;
    await mongoose.disconnect().catch(() => {});
    let shardDetail = '';
    const servers = error?.reason?.servers;
    if (servers && typeof servers.values === 'function') {
      for (const srv of servers.values()) {
        if (srv?.error?.message) {
          shardDetail = ` | Shard error: ${srv.error.message}`;
          break;
        }
      }
    }
    const reason = (error?.message ? String(error.message).split('\n')[0] : 'connection unavailable') + shardDetail;
    lastMongoError = reason;
    console.log(`ℹ️ MongoDB unavailable (${reason}). Falling back to local JSON storage.`);
    initializeFallbackData();
    await purgeDummyDataAndSyncActualCustomers();
    return false;
  }
}

// Seed the JSON local databases fallback
function initializeFallbackData() {
  initJsonFile(WALLET_TOPUPS_FILE, []);
  initJsonFile(TENANTS_FILE, [
    { tenantId: 'tenant_01', name: 'Nairobi Smart Dairy', companyEmail: 'nairobi@smartdairy.ke', plan: 'Pro', status: 'Active', maxMachines: 5, createdAt: new Date().toISOString(), balance: 14200, tillNumber: '174379' },
    { tenantId: 'tenant_02', name: 'Westlands Dairy Ltd', companyEmail: 'westlands@dairy.ke', plan: 'Enterprise', status: 'Active', maxMachines: 10, createdAt: new Date().toISOString(), balance: 27800, tillNumber: '283749' }
  ]);

  const initialUsers: any[] = [];
  const envAdminPass = (process.env.ADMIN_PASSWORD || '').trim();
  const envAdminEmail = (process.env.ADMIN_EMAIL || 'admin@atm.ke').trim().toLowerCase();
  if (envAdminPass) {
    initialUsers.push({
      id: 'usr_01',
      email: envAdminEmail,
      password: bcrypt.hashSync(envAdminPass, 12),
      name: 'Korapay ATM Manager',
      role: 'admin',
      createdAt: new Date().toISOString()
    });
  }
  initJsonFile(USERS_FILE, initialUsers);

  initJsonFile(MACHINES_FILE, [
    { machineId: 'ATM_THK_KND_01', name: 'Kiandutu Fresh Milk ATM', location: 'Kiandutu Market Road, Thika', town: 'Thika', zone: 'Kiandutu', latitude: -1.0448, longitude: 37.0815, serviceRadiusKm: 3, status: 'online', lastHeartbeat: new Date().toISOString(), capacity: 150, stock: 110.0, productType: 'milk', pricePerLitre: 65, lowStockLimit: 15, tenantId: 'tenant_01' },
    { machineId: 'ATM_NBO_01', name: 'Nairobi CBD Milk ATM', location: 'Kimathi Street, Nairobi', town: 'Nairobi', zone: 'CBD', latitude: -1.2833, longitude: 36.8219, serviceRadiusKm: 3, status: 'online', lastHeartbeat: new Date().toISOString(), capacity: 150, stock: 92.5, productType: 'milk', pricePerLitre: 70, lowStockLimit: 15, tenantId: 'tenant_01' },
    { machineId: 'ATM_NBO_02', name: 'Westlands Yoghurt ATM', location: 'Sarit Centre, Westlands', town: 'Nairobi', zone: 'Westlands', latitude: -1.2612, longitude: 36.8019, serviceRadiusKm: 3, status: 'online', lastHeartbeat: new Date().toISOString(), capacity: 100, stock: 45.0, productType: 'yoghurt', pricePerLitre: 120, lowStockLimit: 20, tenantId: 'tenant_02' },
    { machineId: 'ATM_KSM_01', name: 'Kisumu Plaza Milk ATM', location: 'Oginga Odinga Road, Kisumu', town: 'Kisumu', zone: 'CBD', latitude: -0.1022, longitude: 34.7617, serviceRadiusKm: 3, status: 'online', lastHeartbeat: new Date(Date.now() - 1000 * 60 * 3).toISOString(), capacity: 120, stock: 15.5, productType: 'milk', pricePerLitre: 65, lowStockLimit: 15, tenantId: 'tenant_01' },
    { machineId: 'ATM_MSA_01', name: 'Mombasa Coastal ATM', location: 'Nyali Cinemax, Mombasa', town: 'Mombasa', zone: 'Nyali', latitude: -4.0286, longitude: 39.7136, serviceRadiusKm: 3, status: 'offline', lastHeartbeat: new Date(Date.now() - 1000 * 60 * 60 * 24).toISOString(), capacity: 150, stock: 0.0, productType: 'milk', pricePerLitre: 75, lowStockLimit: 25, tenantId: 'tenant_02' },
    { machineId: 'ATM_NBO_03', name: 'KORA Milk ATM #3 (Nairobi)', location: 'Nairobi Central Kiosk, Kenya', town: 'Nairobi', zone: 'Central', latitude: -1.2864, longitude: 36.8172, serviceRadiusKm: 3, status: 'online', lastHeartbeat: new Date().toISOString(), capacity: 150, stock: 120.0, productType: 'milk', pricePerLitre: 75, lowStockLimit: 15, tenantId: 'tenant_01' }
  ]);

  initJsonFile(TRANSACTIONS_FILE, []);
  initJsonFile(LOGS_FILE, []);
  initJsonFile(CUSTOMERS_FILE, []);
  initJsonFile(LOYALTY_LOGS_FILE, []);
  initJsonFile(WHATSAPP_LOGS_FILE, []);
  initJsonFile(WHATSAPP_CONFIG_FILE, {
    configId: 'global_config',
    pointsPerKes: 0.1,
    redemptionKesPerPoint: 1.0,
    dormantDaysThreshold: 7,
    dormantBonusPoints: 20,
    autoFollowUpEnabled: true,
    metaPhoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID || '',
    metaAccessToken: process.env.WHATSAPP_ACCESS_TOKEN || '',
    metaVerifyToken: process.env.WHATSAPP_VERIFY_TOKEN || '',
    metaWabaId: process.env.WHATSAPP_BUSINESS_ACCOUNT_ID || '',
    twilioAccountSid: process.env.TWILIO_ACCOUNT_SID || '',
    twilioAuthToken: process.env.TWILIO_AUTH_TOKEN || '',
    twilioFromNumber: process.env.TWILIO_WHATSAPP_FROM || ''
  });
  initJsonFile(RFID_CARDS_FILE, []);
  initJsonFile(RFID_TOPUPS_FILE, []);
  initJsonFile(MILK_DELIVERIES_FILE, []);
}

// ---------------------------------------------------------------------
// 2. UNIFIED DATABASE ACCESS INTERFACE
// ---------------------------------------------------------------------

export const db = {
  // --- TENANTS ---
  async getTenants() {
    if (isMongoConnected) {
      return TenantModel.find({}).lean();
    } else {
      return JSON.parse(fs.readFileSync(TENANTS_FILE, 'utf-8'));
    }
  },

  async getTenantById(tenantId: string) {
    if (isMongoConnected) {
      return TenantModel.findOne({ tenantId }).lean();
    } else {
      const tenants = JSON.parse(fs.readFileSync(TENANTS_FILE, 'utf-8'));
      return tenants.find((t: any) => t.tenantId === tenantId) || null;
    }
  },

  async saveTenant(tenantData: any) {
    if (isMongoConnected) {
      return TenantModel.findOneAndUpdate(
        { tenantId: tenantData.tenantId },
        tenantData,
        { upsert: true, new: true }
      ).lean();
    } else {
      const tenants = JSON.parse(fs.readFileSync(TENANTS_FILE, 'utf-8'));
      const index = tenants.findIndex((t: any) => t.tenantId === tenantData.tenantId);
      const updatedTenant = { ...tenantData, createdAt: tenantData.createdAt || new Date().toISOString() };
      if (index !== -1) {
        tenants[index] = { ...tenants[index], ...updatedTenant };
      } else {
        tenants.push(updatedTenant);
      }
      fs.writeFileSync(TENANTS_FILE, JSON.stringify(tenants, null, 2));
      return updatedTenant;
    }
  },

  async deleteTenant(tenantId: string) {
    if (isMongoConnected) {
      return TenantModel.deleteOne({ tenantId });
    } else {
      const tenants = JSON.parse(fs.readFileSync(TENANTS_FILE, 'utf-8'));
      const filtered = tenants.filter((t: any) => t.tenantId !== tenantId);
      fs.writeFileSync(TENANTS_FILE, JSON.stringify(filtered, null, 2));
      return { deletedCount: tenants.length - filtered.length };
    }
  },

  async updateTenantBalance(tenantId: string, amount: number) {
    if (isMongoConnected) {
      return TenantModel.findOneAndUpdate(
        { tenantId },
        { $inc: { balance: amount } },
        { new: true }
      ).lean();
    } else {
      const tenants = JSON.parse(fs.readFileSync(TENANTS_FILE, 'utf-8'));
      const index = tenants.findIndex((t: any) => t.tenantId === tenantId);
      if (index !== -1) {
        tenants[index].balance = (tenants[index].balance || 0) + amount;
        fs.writeFileSync(TENANTS_FILE, JSON.stringify(tenants, null, 2));
        return tenants[index];
      }
      return null;
    }
  },

  // --- USERS ---
  async hasAnyAdminUser() {
    if (isMongoConnected) {
      const count = await UserModel.countDocuments({ role: 'admin' });
      return count > 0;
    } else {
      const users = JSON.parse(fs.readFileSync(USERS_FILE, 'utf-8'));
      return users.some((u: any) => u.role === 'admin');
    }
  },

  async findUserByEmail(email: string) {
    const cleanEmail = String(email || '').trim().toLowerCase();
    if (isMongoConnected) {
      return UserModel.findOne({ email: cleanEmail }).lean();
    } else {
      const users = JSON.parse(fs.readFileSync(USERS_FILE, 'utf-8'));
      return users.find((u: any) => u.email.toLowerCase() === cleanEmail) || null;
    }
  },

  async getOperatorUserByTenantId(tenantId: string) {
    if (isMongoConnected) {
      return UserModel.findOne({ tenantId, role: 'operator' }).lean();
    } else {
      const users = JSON.parse(fs.readFileSync(USERS_FILE, 'utf-8'));
      return users.find((u: any) => u.tenantId === tenantId && u.role === 'operator') || null;
    }
  },

  async upsertMerchantUser(tenantId: string, name: string, email: string, password?: string) {
    const passwordHash = password ? bcrypt.hashSync(password, 12) : null;
    const cleanEmail = String(email || '').trim().toLowerCase();

    if (isMongoConnected) {
      const existingUser = await UserModel.findOne({ tenantId, role: 'operator' });
      if (existingUser) {
        existingUser.name = name;
        existingUser.email = cleanEmail;
        if (passwordHash) {
          existingUser.password = passwordHash;
        }
        await existingUser.save();
        return existingUser;
      } else {
        const newUser = {
          email: cleanEmail,
          password: passwordHash || bcrypt.hashSync(crypto.randomBytes(16).toString('hex'), 12),
          name,
          role: 'operator',
          tenantId,
          createdAt: new Date()
        };
        return UserModel.create(newUser);
      }
    } else {
      const users = JSON.parse(fs.readFileSync(USERS_FILE, 'utf-8'));
      const index = users.findIndex((u: any) => u.tenantId === tenantId && u.role === 'operator');
      if (index !== -1) {
        users[index].name = name;
        users[index].email = cleanEmail;
        if (passwordHash) {
          users[index].password = passwordHash;
        }
        fs.writeFileSync(USERS_FILE, JSON.stringify(users, null, 2));
        return users[index];
      } else {
        const id = 'usr_' + Date.now();
        const newUser = {
          id,
          email: cleanEmail,
          password: passwordHash || bcrypt.hashSync(crypto.randomBytes(16).toString('hex'), 12),
          name,
          role: 'operator',
          tenantId,
          createdAt: new Date().toISOString()
        };
        users.push(newUser);
        fs.writeFileSync(USERS_FILE, JSON.stringify(users, null, 2));
        return newUser;
      }
    }
  },

  async createUser(userData: any) {
    if (isMongoConnected) {
      return UserModel.create(userData);
    } else {
      const users = JSON.parse(fs.readFileSync(USERS_FILE, 'utf-8'));
      const id = 'usr_' + Date.now();
      const newUser = { id, ...userData, createdAt: new Date().toISOString() };
      users.push(newUser);
      fs.writeFileSync(USERS_FILE, JSON.stringify(users, null, 2));
      return newUser;
    }
  },

  async getAttendantsByTenant(tenantId?: string) {
    const sanitize = (u: any) => {
      const fullName = String(u.name || '').trim();
      const parts = fullName.split(/\s+/).filter(Boolean);
      const firstName = u.firstName || parts[0] || '';
      const lastName = u.lastName || (parts.length > 1 ? parts.slice(1).join(' ') : '');
      return {
        id: u.id || u._id?.toString(),
        email: u.email,
        name: fullName || `${firstName} ${lastName}`.trim(),
        firstName,
        lastName,
        phoneNumber: u.phoneNumber || '',
        role: u.role,
        tenantId: u.tenantId,
        assignedMachineIds: Array.isArray(u.assignedMachineIds) ? u.assignedMachineIds : [],
        createdAt: u.createdAt
      };
    };
    if (isMongoConnected) {
      const query: any = { role: 'attendant' };
      if (tenantId) query.tenantId = tenantId;
      const list = await UserModel.find(query).sort({ createdAt: -1 }).lean();
      return list.map(sanitize);
    } else {
      const users = JSON.parse(fs.readFileSync(USERS_FILE, 'utf-8'));
      return users
        .filter((u: any) => u.role === 'attendant' && (!tenantId || u.tenantId === tenantId))
        .map(sanitize);
    }
  },

  async deleteAttendantUser(email: string, tenantId?: string) {
    const cleanEmail = String(email || '').trim().toLowerCase();
    if (isMongoConnected) {
      const query: any = { email: cleanEmail, role: 'attendant' };
      if (tenantId) query.tenantId = tenantId;
      const res = await UserModel.deleteOne(query);
      return { deletedCount: res.deletedCount || 0 };
    } else {
      const users = JSON.parse(fs.readFileSync(USERS_FILE, 'utf-8'));
      const before = users.length;
      const filtered = users.filter((u: any) => {
        if (u.role !== 'attendant') return true;
        if (u.email?.toLowerCase() !== cleanEmail) return true;
        if (tenantId && u.tenantId !== tenantId) return true;
        return false;
      });
      fs.writeFileSync(USERS_FILE, JSON.stringify(filtered, null, 2));
      return { deletedCount: before - filtered.length };
    }
  },

  async updateAttendantUser(
    email: string,
    updates: {
      firstName?: string;
      lastName?: string;
      name?: string;
      phoneNumber?: string;
      assignedMachineIds?: string[];
      tenantId?: string;
      passwordHash?: string;
    }
  ) {
    const cleanEmail = String(email || '').trim().toLowerCase();
    const updateFields: any = {};
    if (updates.firstName !== undefined) updateFields.firstName = updates.firstName;
    if (updates.lastName !== undefined) updateFields.lastName = updates.lastName;
    if (updates.name !== undefined) updateFields.name = updates.name;
    if (updates.phoneNumber !== undefined) updateFields.phoneNumber = updates.phoneNumber;
    if (updates.tenantId !== undefined) updateFields.tenantId = updates.tenantId;
    if (updates.passwordHash !== undefined) updateFields.password = updates.passwordHash;
    if (updates.assignedMachineIds !== undefined) {
      updateFields.assignedMachineIds = updates.assignedMachineIds
        .map((id) => String(id).trim().toUpperCase())
        .filter(Boolean);
    }

    if (isMongoConnected) {
      return UserModel.findOneAndUpdate(
        { email: cleanEmail, role: 'attendant' },
        { $set: updateFields },
        { new: true }
      ).lean();
    } else {
      const users = JSON.parse(fs.readFileSync(USERS_FILE, 'utf-8'));
      const idx = users.findIndex((u: any) => u.role === 'attendant' && u.email?.toLowerCase() === cleanEmail);
      if (idx === -1) return null;
      users[idx] = { ...users[idx], ...updateFields };
      fs.writeFileSync(USERS_FILE, JSON.stringify(users, null, 2));
      return users[idx];
    }
  },

  async updateAttendantMachines(email: string, assignedMachineIds: string[], tenantId?: string) {
    return this.updateAttendantUser(email, { assignedMachineIds, tenantId });
  },

  // --- MACHINES ---
  async getMachines(tenantId?: string) {
    if (isMongoConnected) {
      const query = tenantId ? { tenantId } : {};
      return MachineModel.find(query).lean();
    } else {
      const machines = JSON.parse(fs.readFileSync(MACHINES_FILE, 'utf-8'));
      if (tenantId) {
        return machines.filter((m: any) => m.tenantId === tenantId);
      }
      return machines;
    }
  },

  async getMachineById(machineId: string) {
    if (isMongoConnected) {
      return MachineModel.findOne({ machineId }).lean();
    } else {
      const machines = JSON.parse(fs.readFileSync(MACHINES_FILE, 'utf-8'));
      return machines.find((m: any) => m.machineId === machineId) || null;
    }
  },

  async updateMachineLastHeartbeat(machineId: string, status: 'online' | 'offline' = 'online') {
    if (isMongoConnected) {
      return MachineModel.findOneAndUpdate(
        { machineId },
        { status, lastHeartbeat: new Date() },
        { new: true }
      ).lean();
    } else {
      const machines = JSON.parse(fs.readFileSync(MACHINES_FILE, 'utf-8'));
      const index = machines.findIndex((m: any) => m.machineId === machineId);
      if (index !== -1) {
        machines[index].status = status;
        machines[index].lastHeartbeat = new Date().toISOString();
        fs.writeFileSync(MACHINES_FILE, JSON.stringify(machines, null, 2));
        return machines[index];
      }
      return null;
    }
  },

  async updateMachineStock(machineId: string, deltaStock: number) {
    if (isMongoConnected) {
      const m = await MachineModel.findOne({ machineId });
      if (m) {
        m.stock = Math.max(0, parseFloat((m.stock + deltaStock).toFixed(2)));
        await m.save();
        return m.toObject();
      }
      return null;
    } else {
      const machines = JSON.parse(fs.readFileSync(MACHINES_FILE, 'utf-8'));
      const index = machines.findIndex((m: any) => m.machineId === machineId);
      if (index !== -1) {
        const newStock = parseFloat((machines[index].stock + deltaStock).toFixed(2));
        machines[index].stock = Math.max(0, newStock);
        fs.writeFileSync(MACHINES_FILE, JSON.stringify(machines, null, 2));
        return machines[index];
      }
      return null;
    }
  },

  async saveMachine(machineData: any) {
    if (isMongoConnected) {
      return MachineModel.findOneAndUpdate(
        { machineId: machineData.machineId },
        machineData,
        { upsert: true, new: true }
      ).lean();
    } else {
      const machines = JSON.parse(fs.readFileSync(MACHINES_FILE, 'utf-8'));
      const index = machines.findIndex((m: any) => m.machineId === machineData.machineId);
      const updatedMachine = { ...machineData, lastHeartbeat: machineData.lastHeartbeat || new Date().toISOString() };
      if (index !== -1) {
        machines[index] = { ...machines[index], ...updatedMachine };
      } else {
        machines.push(updatedMachine);
      }
      fs.writeFileSync(MACHINES_FILE, JSON.stringify(machines, null, 2));
      return updatedMachine;
    }
  },

  async deleteMachine(machineId: string) {
    if (isMongoConnected) {
      return MachineModel.deleteOne({ machineId });
    } else {
      const machines = JSON.parse(fs.readFileSync(MACHINES_FILE, 'utf-8'));
      const filtered = machines.filter((m: any) => m.machineId !== machineId);
      fs.writeFileSync(MACHINES_FILE, JSON.stringify(filtered, null, 2));
      return { deletedCount: machines.length - filtered.length };
    }
  },

  // --- TRANSACTIONS ---
  async getLifetimeRevenue(tenantId?: string) {
    if (isMongoConnected) {
      const match = tenantId 
        ? { status: { $in: ['COMPLETED', 'PAID', 'DISPENSED'] }, tenantId }
        : { status: { $in: ['COMPLETED', 'PAID', 'DISPENSED'] } };
      const result = await TransactionModel.aggregate([
        { $match: match },
        { $group: { _id: null, total: { $sum: '$amount' } } }
      ]);
      return result[0]?.total || 0;
    } else {
      const list = JSON.parse(fs.readFileSync(TRANSACTIONS_FILE, 'utf-8'));
      const filtered = list.filter((t: any) => t.status === 'COMPLETED' || t.status === 'PAID' || t.status === 'DISPENSED');
      const tenantFiltered = tenantId ? filtered.filter((t: any) => t.tenantId === tenantId) : filtered;
      return tenantFiltered.reduce((sum: number, t: any) => sum + t.amount, 0);
    }
  },

  async getSaaSTransactionsCount(tenantId?: string) {
    if (isMongoConnected) {
      const match = tenantId
        ? { status: { $in: ['COMPLETED', 'PAID', 'DISPENSED'] }, tenantId }
        : { status: { $in: ['COMPLETED', 'PAID', 'DISPENSED'] } };
      return TransactionModel.countDocuments(match);
    } else {
      const list = JSON.parse(fs.readFileSync(TRANSACTIONS_FILE, 'utf-8'));
      const filtered = list.filter((t: any) => t.status === 'COMPLETED' || t.status === 'PAID' || t.status === 'DISPENSED');
      const tenantFiltered = tenantId ? filtered.filter((t: any) => t.tenantId === tenantId) : filtered;
      return tenantFiltered.length;
    }
  },

  async getTotalTransactionsCount(tenantId?: string) {
    if (isMongoConnected) {
      const query = tenantId ? { tenantId } : {};
      return TransactionModel.countDocuments(query);
    } else {
      const list = JSON.parse(fs.readFileSync(TRANSACTIONS_FILE, 'utf-8'));
      const filtered = tenantId ? list.filter((t: any) => t.tenantId === tenantId) : list;
      return filtered.length;
    }
  },

  async getTransactions(limit = 100, tenantId?: string, phoneNumber?: string) {
    if (isMongoConnected) {
      const query: any = {
        phoneNumber: { $nin: DUMMY_PHONE_NUMBERS },
        transactionId: { $nin: DUMMY_TX_IDS }
      };
      if (tenantId) query.tenantId = tenantId;
      if (phoneNumber) {
        const cleanPhone = phoneNumber.replace(/[^0-9]/g, '');
        query.phoneNumber = { $regex: cleanPhone };
      }
      return TransactionModel.find(query).sort({ createdAt: -1 }).limit(limit).lean();
    } else {
      const list = JSON.parse(fs.readFileSync(TRANSACTIONS_FILE, 'utf-8'));
      const sorted = list
        .filter((t: any) => !DUMMY_PHONE_NUMBERS.includes(t.phoneNumber) && !DUMMY_TX_IDS.includes(t.transactionId))
        .sort((a: any, b: any) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      let filtered = tenantId ? sorted.filter((t: any) => t.tenantId === tenantId) : sorted;
      if (phoneNumber) {
        const cleanPhone = phoneNumber.replace(/[^0-9]/g, '');
        filtered = filtered.filter((t: any) => t.phoneNumber && t.phoneNumber.includes(cleanPhone));
      }
      return filtered.slice(0, limit);
    }
  },

  async getStats(tenantId?: string) {
    const transactions = await this.getTransactions(1000, tenantId);
    const completed = transactions.filter((t: any) => t.status === 'COMPLETED' || t.status === 'PAID' || t.status === 'DISPENSED');
    const totalLifetimeRevenue = await this.getLifetimeRevenue(tenantId);
    
    // Today's midnight
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const todayTxs = completed.filter((t: any) => new Date(t.createdAt) >= today);
    const totalSalesToday = todayTxs.reduce((sum: number, t: any) => sum + (t.amount || 0), 0);
    const totalLitresDispensed = completed.reduce((sum: number, t: any) => sum + ((t.mlDispensed || 0) / 1000), 0);

    const machines = await this.getMachines(tenantId);
    const activeMachines = machines.filter((m: any) => m.status === 'online' && !m.isDisabled).length;
    const offlineMachines = machines.length - activeMachines;
    const alertsCount = machines.filter((m: any) => (m.stock || 0) <= (m.lowStockLimit || 15)).length;

    return {
      totalSalesToday,
      totalLifetimeRevenue,
      totalLitresDispensed: parseFloat(totalLitresDispensed.toFixed(2)),
      activeMachines,
      offlineMachines,
      alertsCount,
      totalTransactionsCount: transactions.length
    };
  },

  async findTransactionById(transactionId: string) {
    if (isMongoConnected) {
      return TransactionModel.findOne({ transactionId }).lean();
    } else {
      const list = JSON.parse(fs.readFileSync(TRANSACTIONS_FILE, 'utf-8'));
      return list.find((t: any) => t.transactionId === transactionId) || null;
    }
  },

  async findTransactionByMpesaReceipt(mpesaReceiptNumber: string) {
    if (isMongoConnected) {
      return TransactionModel.findOne({ mpesaReceiptNumber }).lean();
    } else {
      const list = JSON.parse(fs.readFileSync(TRANSACTIONS_FILE, 'utf-8'));
      return list.find((t: any) => t.mpesaReceiptNumber === mpesaReceiptNumber) || null;
    }
  },

  async findTransactionByCheckoutRequestId(checkoutRequestId: string) {
    if (isMongoConnected) {
      return TransactionModel.findOne({ CheckoutRequestID: checkoutRequestId }).lean();
    } else {
      const list = JSON.parse(fs.readFileSync(TRANSACTIONS_FILE, 'utf-8'));
      return list.find((t: any) => t.CheckoutRequestID === checkoutRequestId) || null;
    }
  },

  async createTransaction(txData: any) {
    if (isMongoConnected) {
      return TransactionModel.create(txData);
    } else {
      const list = JSON.parse(fs.readFileSync(TRANSACTIONS_FILE, 'utf-8'));
      const newTx = {
        ...txData,
        createdAt: txData.createdAt || new Date().toISOString(),
        updatedAt: txData.updatedAt || new Date().toISOString()
      };
      list.push(newTx);
      fs.writeFileSync(TRANSACTIONS_FILE, JSON.stringify(list, null, 2));
      return newTx;
    }
  },

  async updateTransactionStatus(transactionId: string, status: string, additionalFields: any = {}) {
    if (isMongoConnected) {
      return TransactionModel.findOneAndUpdate(
        { transactionId },
        { 
          $set: { 
            status, 
            updatedAt: new Date(),
            ...additionalFields 
          } 
        },
        { new: true }
      ).lean();
    } else {
      const list = JSON.parse(fs.readFileSync(TRANSACTIONS_FILE, 'utf-8'));
      const index = list.findIndex((t: any) => t.transactionId === transactionId);
      if (index !== -1) {
        list[index] = {
          ...list[index],
          status,
          updatedAt: new Date().toISOString(),
          ...additionalFields
        };
        fs.writeFileSync(TRANSACTIONS_FILE, JSON.stringify(list, null, 2));
        return list[index];
      }
      return null;
    }
  },

  async findActivePaidTransactionByPin(pin: string, machineId?: string) {
    const cleanPin = pin.trim();
    const now = new Date();
    if (isMongoConnected) {
      const query: any = {
        dispensePin: cleanPin,
        status: 'PAID',
        isPinRedeemed: false,
        $or: [
          { pinExpiresAt: { $gt: now } },
          { pinExpiresAt: { $exists: false } },
          { pinExpiresAt: null }
        ]
      };
      if (machineId) {
        query.machineId = machineId;
      }
      return TransactionModel.findOne(query).sort({ createdAt: -1 }).lean();
    } else {
      const list = JSON.parse(fs.readFileSync(TRANSACTIONS_FILE, 'utf-8'));
      return list.find((t: any) => {
        if (t.dispensePin !== cleanPin) return false;
        if (t.status !== 'PAID') return false;
        if (t.isPinRedeemed) return false;
        if (machineId && t.machineId !== machineId) return false;
        if (t.pinExpiresAt && new Date(t.pinExpiresAt).getTime() < now.getTime()) return false;
        return true;
      }) || null;
    }
  },

  async findActivePaidTransactionByPhone(phoneNumber: string) {
    const cleanPhone = phoneNumber.replace(/[^0-9]/g, '');
    const now = new Date();
    if (isMongoConnected) {
      return TransactionModel.findOne({
        phoneNumber: { $regex: cleanPhone },
        status: 'PAID',
        isPinRedeemed: false,
        $or: [
          { pinExpiresAt: { $gt: now } },
          { pinExpiresAt: { $exists: false } },
          { pinExpiresAt: null }
        ]
      }).sort({ createdAt: -1 }).lean();
    } else {
      const list = JSON.parse(fs.readFileSync(TRANSACTIONS_FILE, 'utf-8'));
      const sorted = list.sort((a: any, b: any) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      return sorted.find((t: any) => {
        if (!t.phoneNumber || !t.phoneNumber.includes(cleanPhone)) return false;
        if (t.status !== 'PAID') return false;
        if (t.isPinRedeemed) return false;
        if (t.pinExpiresAt && new Date(t.pinExpiresAt).getTime() < now.getTime()) return false;
        return true;
      }) || null;
    }
  },

  async redeemTransactionPin(
    transactionId: string,
    dispensedVia: 'KEYPAD' | 'WHATSAPP_POUR' | 'ATTENDANT' = 'KEYPAD',
    dispensedBy?: string
  ) {
    return this.updateTransactionStatus(transactionId, 'PAID', {
      isPinRedeemed: true,
      dispensedVia,
      ...(dispensedBy ? { dispensedBy } : {})
    });
  },

  // --- WALLET TOP-UPS ---
  async createWalletTopUp(topUpData: any) {
    if (isMongoConnected) {
      return WalletTopUpModel.create(topUpData);
    } else {
      const list = JSON.parse(fs.readFileSync(WALLET_TOPUPS_FILE, 'utf-8'));
      const newTopUp = {
        ...topUpData,
        createdAt: topUpData.createdAt || new Date().toISOString(),
        updatedAt: topUpData.updatedAt || new Date().toISOString()
      };
      list.push(newTopUp);
      fs.writeFileSync(WALLET_TOPUPS_FILE, JSON.stringify(list, null, 2));
      return newTopUp;
    }
  },

  async findWalletTopUpById(topUpId: string) {
    if (isMongoConnected) {
      return WalletTopUpModel.findOne({ topUpId }).lean();
    } else {
      const list = JSON.parse(fs.readFileSync(WALLET_TOPUPS_FILE, 'utf-8'));
      return list.find((t: any) => t.topUpId === topUpId) || null;
    }
  },

  async findWalletTopUpByCheckoutRequestId(checkoutRequestId: string) {
    if (isMongoConnected) {
      return WalletTopUpModel.findOne({ CheckoutRequestID: checkoutRequestId }).lean();
    } else {
      const list = JSON.parse(fs.readFileSync(WALLET_TOPUPS_FILE, 'utf-8'));
      return list.find((t: any) => t.CheckoutRequestID === checkoutRequestId) || null;
    }
  },

  async findWalletTopUpByMpesaReceipt(mpesaReceiptNumber: string) {
    if (isMongoConnected) {
      return WalletTopUpModel.findOne({ mpesaReceiptNumber }).lean();
    } else {
      const list = JSON.parse(fs.readFileSync(WALLET_TOPUPS_FILE, 'utf-8'));
      return list.find((t: any) => t.mpesaReceiptNumber === mpesaReceiptNumber) || null;
    }
  },

  async updateWalletTopUpStatus(topUpId: string, status: 'PENDING' | 'COMPLETED' | 'FAILED', additionalFields: any = {}) {
    if (isMongoConnected) {
      return WalletTopUpModel.findOneAndUpdate(
        { topUpId },
        { 
          $set: { 
            status, 
            updatedAt: new Date(),
            ...additionalFields 
          } 
        },
        { new: true }
      ).lean();
    } else {
      const list = JSON.parse(fs.readFileSync(WALLET_TOPUPS_FILE, 'utf-8'));
      const index = list.findIndex((t: any) => t.topUpId === topUpId);
      if (index !== -1) {
        list[index] = {
          ...list[index],
          status,
          updatedAt: new Date().toISOString(),
          ...additionalFields
        };
        fs.writeFileSync(WALLET_TOPUPS_FILE, JSON.stringify(list, null, 2));
        return list[index];
      }
      return null;
    }
  },

  // --- LOGS ---
  async getLogs(limit = 150, tenantId?: string) {
    if (isMongoConnected) {
      // If tenantId is passed, get logs belonging to tenant OR logs with no tenant (system-wide admin)
      const query = tenantId ? { tenantId } : {};
      return LogModel.find(query).sort({ timestamp: -1 }).limit(limit).lean();
    } else {
      const list = JSON.parse(fs.readFileSync(LOGS_FILE, 'utf-8'));
      const sorted = list.sort((a: any, b: any) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
      const filtered = tenantId ? sorted.filter((l: any) => l.tenantId === tenantId) : sorted;
      return filtered.slice(0, limit);
    }
  },

  async createLog(logData: { type: 'MQTT' | 'PAYMENT' | 'MACHINE' | 'AUTH' | 'SYSTEM'; severity: 'INFO' | 'WARN' | 'ERROR'; message: string; machineId?: string; transactionId?: string; tenantId?: string }) {
    if (isMongoConnected) {
      try {
        await LogModel.create(logData);
      } catch (err) {
        console.error('Error saving log to Mongo:', err);
      }
    } else {
      try {
        const list = JSON.parse(fs.readFileSync(LOGS_FILE, 'utf-8'));
        const newLog = {
          timestamp: new Date().toISOString(),
          ...logData
        };
        list.push(newLog);
        // Keep logs capped at 300 entries in file-level storage to maintain file sizes
        if (list.length > 300) {
          list.shift();
        }
        fs.writeFileSync(LOGS_FILE, JSON.stringify(list, null, 2));
      } catch (err) {
        console.error('Error saving fallback log:', err);
      }
    }
  },

  // --- CUSTOMERS & LOYALTY ---
  async getCustomers(tenantId?: string) {
    if (isMongoConnected) {
      const count = await CustomerModel.countDocuments({ phoneNumber: { $nin: DUMMY_PHONE_NUMBERS } });
      if (count === 0) {
        await purgeDummyDataAndSyncActualCustomers();
      }
      const query: any = { phoneNumber: { $nin: DUMMY_PHONE_NUMBERS } };
      if (tenantId) query.tenantId = tenantId;
      return CustomerModel.find(query).sort({ lastPurchaseDate: -1 }).lean();
    } else {
      let list = JSON.parse(fs.readFileSync(CUSTOMERS_FILE, 'utf-8'));
      list = list.filter((c: any) => !DUMMY_PHONE_NUMBERS.includes(c.phoneNumber));
      const filtered = tenantId ? list.filter((c: any) => c.tenantId === tenantId) : list;
      return filtered.sort((a: any, b: any) => {
        const dateA = a.lastPurchaseDate ? new Date(a.lastPurchaseDate).getTime() : 0;
        const dateB = b.lastPurchaseDate ? new Date(b.lastPurchaseDate).getTime() : 0;
        return dateB - dateA;
      });
    }
  },

  async getCustomerByPhone(phoneNumber: string) {
    const cleanPhone = phoneNumber.replace(/[^0-9]/g, '');
    if (isMongoConnected) {
      return CustomerModel.findOne({ phoneNumber: cleanPhone }).lean();
    } else {
      const list = JSON.parse(fs.readFileSync(CUSTOMERS_FILE, 'utf-8'));
      return list.find((c: any) => c.phoneNumber === cleanPhone) || null;
    }
  },

  async upsertCustomer(customerData: any) {
    const cleanPhone = customerData.phoneNumber.replace(/[^0-9]/g, '');
    if (isMongoConnected) {
      return CustomerModel.findOneAndUpdate(
        { phoneNumber: cleanPhone },
        { 
          $set: { ...customerData, phoneNumber: cleanPhone } 
        },
        { upsert: true, new: true }
      ).lean();
    } else {
      const list = JSON.parse(fs.readFileSync(CUSTOMERS_FILE, 'utf-8'));
      const index = list.findIndex((c: any) => c.phoneNumber === cleanPhone);
      const updated = {
        phoneNumber: cleanPhone,
        pointsBalance: 0,
        totalSpent: 0,
        totalLitres: 0,
        createdAt: new Date().toISOString(),
        ...((index !== -1 ? list[index] : {})),
        ...customerData
      };
      if (index !== -1) {
        list[index] = updated;
      } else {
        list.push(updated);
      }
      fs.writeFileSync(CUSTOMERS_FILE, JSON.stringify(list, null, 2));
      return updated;
    }
  },

  async updateCustomerName(phoneNumber: string, name: string, firstName?: string) {
    const cleanPhone = phoneNumber.replace(/[^0-9]/g, '');
    const cleanName = (name || '').trim();
    const cleanFirst = (firstName || (cleanName ? cleanName.split(' ')[0] : '')).trim();

    if (isMongoConnected) {
      return CustomerModel.findOneAndUpdate(
        { phoneNumber: cleanPhone },
        { 
          $set: { 
            name: cleanName || cleanFirst,
            firstName: cleanFirst 
          } 
        },
        { new: true }
      ).lean();
    } else {
      const list = JSON.parse(fs.readFileSync(CUSTOMERS_FILE, 'utf-8'));
      const customer = list.find((c: any) => c.phoneNumber === cleanPhone);
      if (customer) {
        customer.name = cleanName || cleanFirst;
        customer.firstName = cleanFirst;
        fs.writeFileSync(CUSTOMERS_FILE, JSON.stringify(list, null, 2));
        return customer;
      }
      return null;
    }
  },

  async updateCustomerPoints(phoneNumber: string, pointsDelta: number, reason: string, type: 'EARN' | 'REDEEM' | 'BONUS_FOLLOWUP' | 'ADMIN_ADJUST' = 'EARN', transactionId?: string) {
    const cleanPhone = phoneNumber.replace(/[^0-9]/g, '');
    let updatedCustomer: any = null;
    let newBalance = 0;

    if (isMongoConnected) {
      const customer = await CustomerModel.findOne({ phoneNumber: cleanPhone });
      if (customer) {
        customer.pointsBalance = Math.max(0, (customer.pointsBalance || 0) + pointsDelta);
        await customer.save();
        updatedCustomer = customer.toObject();
        newBalance = updatedCustomer.pointsBalance;
      } else {
        const created = await CustomerModel.create({
          phoneNumber: cleanPhone,
          pointsBalance: Math.max(0, pointsDelta),
          totalSpent: 0,
          totalLitres: 0,
          createdAt: new Date()
        });
        updatedCustomer = created.toObject();
        newBalance = updatedCustomer.pointsBalance;
      }
    } else {
      const list = JSON.parse(fs.readFileSync(CUSTOMERS_FILE, 'utf-8'));
      const index = list.findIndex((c: any) => c.phoneNumber === cleanPhone);
      if (index !== -1) {
        list[index].pointsBalance = Math.max(0, (list[index].pointsBalance || 0) + pointsDelta);
        newBalance = list[index].pointsBalance;
        updatedCustomer = list[index];
      } else {
        const newCust = {
          phoneNumber: cleanPhone,
          pointsBalance: Math.max(0, pointsDelta),
          totalSpent: 0,
          totalLitres: 0,
          createdAt: new Date().toISOString()
        };
        list.push(newCust);
        newBalance = newCust.pointsBalance;
        updatedCustomer = newCust;
      }
      fs.writeFileSync(CUSTOMERS_FILE, JSON.stringify(list, null, 2));
    }

    // Log the loyalty transaction
    const logData = {
      logId: `LL-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`,
      phoneNumber: cleanPhone,
      type,
      points: pointsDelta,
      balanceAfter: newBalance,
      reason,
      transactionId,
      createdAt: new Date().toISOString()
    };
    await this.createLoyaltyLog(logData);

    return updatedCustomer;
  },

  async getDormantCustomers(daysThreshold = 7) {
    const cutoffDate = new Date(Date.now() - daysThreshold * 86400_000);
    if (isMongoConnected) {
      return CustomerModel.find({
        phoneNumber: { $nin: DUMMY_PHONE_NUMBERS },
        $or: [
          { lastPurchaseDate: { $lte: cutoffDate } },
          { lastPurchaseDate: { $exists: false } },
          { lastPurchaseDate: null }
        ]
      }).lean();
    } else {
      const list = JSON.parse(fs.readFileSync(CUSTOMERS_FILE, 'utf-8'));
      return list.filter((c: any) => {
        if (DUMMY_PHONE_NUMBERS.includes(c.phoneNumber)) return false;
        if (!c.lastPurchaseDate) return true;
        return new Date(c.lastPurchaseDate).getTime() <= cutoffDate.getTime();
      });
    }
  },

  async recordCustomerFollowUp(phoneNumber: string) {
    const cleanPhone = phoneNumber.replace(/[^0-9]/g, '');
    if (isMongoConnected) {
      return CustomerModel.findOneAndUpdate(
        { phoneNumber: cleanPhone },
        { 
          $set: { lastFollowUpDate: new Date() },
          $inc: { followUpCount: 1 }
        },
        { new: true }
      ).lean();
    } else {
      const list = JSON.parse(fs.readFileSync(CUSTOMERS_FILE, 'utf-8'));
      const index = list.findIndex((c: any) => c.phoneNumber === cleanPhone);
      if (index !== -1) {
        list[index].lastFollowUpDate = new Date().toISOString();
        list[index].followUpCount = (list[index].followUpCount || 0) + 1;
        fs.writeFileSync(CUSTOMERS_FILE, JSON.stringify(list, null, 2));
        return list[index];
      }
      return null;
    }
  },

  async updateCustomerPreferredMachine(phoneNumber: string, preferredMachineId: string) {
    const cleanPhone = phoneNumber.replace(/[^0-9]/g, '');
    if (isMongoConnected) {
      return CustomerModel.findOneAndUpdate(
        { phoneNumber: cleanPhone },
        { $set: { preferredMachineId } },
        { new: true }
      ).lean();
    } else {
      const list = JSON.parse(fs.readFileSync(CUSTOMERS_FILE, 'utf-8'));
      const index = list.findIndex((c: any) => c.phoneNumber === cleanPhone);
      if (index !== -1) {
        list[index].preferredMachineId = preferredMachineId;
        fs.writeFileSync(CUSTOMERS_FILE, JSON.stringify(list, null, 2));
        return list[index];
      }
      return null;
    }
  },

  async getLoyaltyLogs(phoneNumber?: string, limit = 100) {
    if (isMongoConnected) {
      const query = phoneNumber ? { phoneNumber: phoneNumber.replace(/[^0-9]/g, '') } : {};
      return LoyaltyLogModel.find(query).sort({ createdAt: -1 }).limit(limit).lean();
    } else {
      const list = JSON.parse(fs.readFileSync(LOYALTY_LOGS_FILE, 'utf-8'));
      const sorted = list.sort((a: any, b: any) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      const filtered = phoneNumber ? sorted.filter((l: any) => l.phoneNumber === phoneNumber.replace(/[^0-9]/g, '')) : sorted;
      return filtered.slice(0, limit);
    }
  },

  async createLoyaltyLog(logData: any) {
    if (isMongoConnected) {
      try {
        await LoyaltyLogModel.create(logData);
      } catch (err) {
        console.error('Error saving loyalty log to Mongo:', err);
      }
    } else {
      try {
        const list = JSON.parse(fs.readFileSync(LOYALTY_LOGS_FILE, 'utf-8'));
        list.push({
          ...logData,
          createdAt: logData.createdAt || new Date().toISOString()
        });
        if (list.length > 500) list.shift();
        fs.writeFileSync(LOYALTY_LOGS_FILE, JSON.stringify(list, null, 2));
      } catch (err) {
        console.error('Error saving loyalty log fallback:', err);
      }
    }
  },

  // --- WHATSAPP MESSAGE LOGS ---
  async getWhatsAppLogs(limit = 100) {
    if (isMongoConnected) {
      return WhatsAppMessageLogModel.find({}).sort({ createdAt: -1 }).limit(limit).lean();
    } else {
      const list = JSON.parse(fs.readFileSync(WHATSAPP_LOGS_FILE, 'utf-8'));
      const sorted = list.sort((a: any, b: any) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      return sorted.slice(0, limit);
    }
  },

  async logWhatsAppMessage(messageData: {
    messageId?: string;
    phoneNumber: string;
    direction: 'INBOUND' | 'OUTBOUND';
    role: 'customer' | 'merchant' | 'admin';
    content: string;
    reply?: string;
    intent?: string;
    status?: string;
  }) {
    const entry = {
      messageId: messageData.messageId || `WA-MSG-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`,
      status: messageData.status || 'SENT',
      createdAt: new Date().toISOString(),
      ...messageData
    };

    if (isMongoConnected) {
      try {
        await WhatsAppMessageLogModel.create(entry);
      } catch (err) {
        console.error('Error saving WhatsApp log to Mongo:', err);
      }
    } else {
      try {
        const list = JSON.parse(fs.readFileSync(WHATSAPP_LOGS_FILE, 'utf-8'));
        list.push(entry);
        if (list.length > 500) list.shift();
        fs.writeFileSync(WHATSAPP_LOGS_FILE, JSON.stringify(list, null, 2));
      } catch (err) {
        console.error('Error saving fallback WhatsApp log:', err);
      }
    }
    return entry;
  },

  // --- WHATSAPP CONFIG ---
  async getWhatsAppConfig() {
    if (isMongoConnected) {
      const config = await WhatsAppConfigModel.findOne({ configId: 'global_config' }).lean();
      if (config) return config;
    }
    if (fs.existsSync(WHATSAPP_CONFIG_FILE)) {
      return JSON.parse(fs.readFileSync(WHATSAPP_CONFIG_FILE, 'utf-8'));
    }
    return {
      configId: 'global_config',
      pointsPerKes: 0.1,
      redemptionKesPerPoint: 1.0,
      dormantDaysThreshold: 7,
      dormantBonusPoints: 20,
      autoFollowUpEnabled: true,
      metaPhoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID || '',
      metaAccessToken: process.env.WHATSAPP_ACCESS_TOKEN || '',
      metaVerifyToken: process.env.WHATSAPP_VERIFY_TOKEN || '',
      metaWabaId: process.env.WHATSAPP_BUSINESS_ACCOUNT_ID || '',
      twilioAccountSid: process.env.TWILIO_ACCOUNT_SID || '',
      twilioAuthToken: process.env.TWILIO_AUTH_TOKEN || '',
      twilioFromNumber: process.env.TWILIO_WHATSAPP_FROM || ''
    };
  },

  async updateWhatsAppConfig(configData: any) {
    if (isMongoConnected) {
      return WhatsAppConfigModel.findOneAndUpdate(
        { configId: 'global_config' },
        { $set: { ...configData, updatedAt: new Date() } },
        { upsert: true, new: true }
      ).lean();
    } else {
      let current = {};
      if (fs.existsSync(WHATSAPP_CONFIG_FILE)) {
        current = JSON.parse(fs.readFileSync(WHATSAPP_CONFIG_FILE, 'utf-8'));
      }
      const updated = {
        ...current,
        ...configData,
        updatedAt: new Date().toISOString()
      };
      fs.writeFileSync(WHATSAPP_CONFIG_FILE, JSON.stringify(updated, null, 2));
      return updated;
    }
  },

  // --- RFID CARDS MANAGEMENT ---
  async getRfidCards(tenantId?: string) {
    if (isMongoConnected) {
      const query: any = { customerPhone: { $nin: DUMMY_PHONE_NUMBERS } };
      if (tenantId) query.tenantId = tenantId;
      return RFIDCardModel.find(query).sort({ createdAt: -1 }).lean();
    }
    let list: any[] = [];
    if (fs.existsSync(RFID_CARDS_FILE)) {
      list = JSON.parse(fs.readFileSync(RFID_CARDS_FILE, 'utf-8'));
    }
    list = list.filter((c: any) => !DUMMY_PHONE_NUMBERS.includes(c.customerPhone));
    if (tenantId) {
      list = list.filter((c: any) => c.tenantId === tenantId);
    }
    return list;
  },

  async getRfidCardByUid(cardUid: string) {
    const cleanUid = String(cardUid).trim().toUpperCase();
    if (isMongoConnected) {
      return RFIDCardModel.findOne({ cardUid: cleanUid }).lean();
    }
    if (fs.existsSync(RFID_CARDS_FILE)) {
      const list = JSON.parse(fs.readFileSync(RFID_CARDS_FILE, 'utf-8'));
      return list.find((c: any) => c.cardUid.toUpperCase() === cleanUid) || null;
    }
    return null;
  },

  async saveRfidCard(cardData: any) {
    const cleanUid = String(cardData.cardUid).trim().toUpperCase();
    const cleanData = {
      ...cardData,
      cardUid: cleanUid,
      createdAt: cardData.createdAt || new Date().toISOString()
    };

    if (isMongoConnected) {
      return RFIDCardModel.findOneAndUpdate(
        { cardUid: cleanUid },
        { $set: cleanData },
        { upsert: true, new: true }
      ).lean();
    }

    let list: any[] = [];
    if (fs.existsSync(RFID_CARDS_FILE)) {
      list = JSON.parse(fs.readFileSync(RFID_CARDS_FILE, 'utf-8'));
    }
    const idx = list.findIndex((c: any) => c.cardUid.toUpperCase() === cleanUid);
    if (idx >= 0) {
      list[idx] = { ...list[idx], ...cleanData };
    } else {
      list.push(cleanData);
    }
    fs.writeFileSync(RFID_CARDS_FILE, JSON.stringify(list, null, 2));
    return cleanData;
  },

  async updateRfidCardBalance(cardUid: string, balanceDelta: number, dispensedLitresDelta: number = 0) {
    const cleanUid = String(cardUid).trim().toUpperCase();
    if (isMongoConnected) {
      return RFIDCardModel.findOneAndUpdate(
        { cardUid: cleanUid },
        { 
          $inc: { balance: balanceDelta, totalDispensedLitres: dispensedLitresDelta },
          $set: { lastTappedAt: new Date() }
        },
        { new: true }
      ).lean();
    }

    let list: any[] = [];
    if (fs.existsSync(RFID_CARDS_FILE)) {
      list = JSON.parse(fs.readFileSync(RFID_CARDS_FILE, 'utf-8'));
    }
    const card = list.find((c: any) => c.cardUid.toUpperCase() === cleanUid);
    if (!card) return null;
    card.balance = Math.max(0, (card.balance || 0) + balanceDelta);
    if (dispensedLitresDelta > 0) {
      card.totalDispensedLitres = (card.totalDispensedLitres || 0) + dispensedLitresDelta;
    }
    card.lastTappedAt = new Date().toISOString();
    fs.writeFileSync(RFID_CARDS_FILE, JSON.stringify(list, null, 2));
    return card;
  },

  async deleteRfidCard(cardUid: string) {
    const cleanUid = String(cardUid).trim().toUpperCase();
    if (isMongoConnected) {
      return RFIDCardModel.deleteOne({ cardUid: cleanUid });
    }
    if (fs.existsSync(RFID_CARDS_FILE)) {
      let list = JSON.parse(fs.readFileSync(RFID_CARDS_FILE, 'utf-8'));
      list = list.filter((c: any) => c.cardUid.toUpperCase() !== cleanUid);
      fs.writeFileSync(RFID_CARDS_FILE, JSON.stringify(list, null, 2));
    }
    return { success: true };
  },

  // --- RFID TOP-UP LOGS ---
  async getRfidTopUpLogs(tenantId?: string) {
    if (isMongoConnected) {
      const query = tenantId ? { tenantId } : {};
      return RFIDTopUpLogModel.find(query).sort({ createdAt: -1 }).limit(100).lean();
    }
    let list: any[] = [];
    if (fs.existsSync(RFID_TOPUPS_FILE)) {
      list = JSON.parse(fs.readFileSync(RFID_TOPUPS_FILE, 'utf-8'));
    }
    if (tenantId) {
      list = list.filter((t: any) => t.tenantId === tenantId);
    }
    return list;
  },

  async createRfidTopUpLog(logData: any) {
    const entry = {
      topUpId: logData.topUpId || `RF-TOP-${Date.now()}`,
      cardUid: String(logData.cardUid).trim().toUpperCase(),
      amount: Number(logData.amount),
      paymentMethod: logData.paymentMethod || 'CASH',
      performedBy: logData.performedBy || 'Attendant',
      tenantId: logData.tenantId,
      notes: logData.notes || '',
      createdAt: new Date().toISOString()
    };

    if (isMongoConnected) {
      await RFIDTopUpLogModel.create(entry);
    } else {
      let list: any[] = [];
      if (fs.existsSync(RFID_TOPUPS_FILE)) {
        list = JSON.parse(fs.readFileSync(RFID_TOPUPS_FILE, 'utf-8'));
      }
      list.unshift(entry);
      if (list.length > 300) list.pop();
      fs.writeFileSync(RFID_TOPUPS_FILE, JSON.stringify(list, null, 2));
    }
    return entry;
  },

  // --- MILK DELIVERIES / RESTOCK LOGS ---
  async getMilkDeliveryLogs(tenantId?: string, machineId?: string, limit = 100) {
    if (isMongoConnected) {
      const query: any = {};
      if (tenantId) query.tenantId = tenantId;
      if (machineId) query.machineId = machineId;
      return MilkDeliveryModel.find(query).sort({ createdAt: -1 }).limit(limit).lean();
    }
    let list: any[] = [];
    if (fs.existsSync(MILK_DELIVERIES_FILE)) {
      list = JSON.parse(fs.readFileSync(MILK_DELIVERIES_FILE, 'utf-8'));
    }
    let filtered = list.sort((a: any, b: any) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    if (tenantId) filtered = filtered.filter((d: any) => d.tenantId === tenantId);
    if (machineId) filtered = filtered.filter((d: any) => d.machineId === machineId);
    return filtered.slice(0, limit);
  },

  async createMilkDeliveryLog(logData: {
    deliveryId?: string;
    machineId: string;
    machineName?: string;
    litresAdded: number;
    previousStock: number;
    newStock: number;
    supplier?: string;
    notes?: string;
    recordedBy: string;
    tenantId: string;
  }) {
    const entry = {
      deliveryId: logData.deliveryId || `DLV-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`,
      machineId: logData.machineId,
      machineName: logData.machineName || logData.machineId,
      litresAdded: Number(logData.litresAdded),
      previousStock: Number(logData.previousStock),
      newStock: Number(logData.newStock),
      supplier: logData.supplier || '',
      notes: logData.notes || '',
      recordedBy: logData.recordedBy,
      tenantId: logData.tenantId,
      createdAt: new Date().toISOString()
    };

    if (isMongoConnected) {
      await MilkDeliveryModel.create(entry);
    } else {
      let list: any[] = [];
      if (fs.existsSync(MILK_DELIVERIES_FILE)) {
        list = JSON.parse(fs.readFileSync(MILK_DELIVERIES_FILE, 'utf-8'));
      }
      list.push(entry);
      if (list.length > 500) list.shift();
      fs.writeFileSync(MILK_DELIVERIES_FILE, JSON.stringify(list, null, 2));
    }
    return entry;
  },

  // --- CARD CUSTOMER PORTAL HISTORY ---
  async getCardHistory(cardUid: string, cardNumber?: string, customerPhone?: string) {
    const cleanUid = String(cardUid).trim().toUpperCase();
    const cleanCardNo = cardNumber ? String(cardNumber).trim().toUpperCase() : '';
    const rawDigits = customerPhone ? customerPhone.replace(/[^0-9]/g, '') : '';
    const phoneSuffix = rawDigits.length >= 9 ? rawDigits.slice(-9) : (rawDigits.length >= 7 ? rawDigits.slice(-7) : '');

    let transactions: any[] = [];
    let topUps: any[] = [];

    if (isMongoConnected) {
      const matchConditions: any[] = [{ rfidCardUid: cleanUid }];
      if (cleanCardNo) matchConditions.push({ rfidCardUid: cleanCardNo });
      if (phoneSuffix) {
        matchConditions.push({ phoneNumber: { $regex: phoneSuffix } });
      }

      transactions = await TransactionModel.find({ $or: matchConditions }).sort({ createdAt: -1 }).limit(100).lean();
      topUps = await RFIDTopUpLogModel.find({ cardUid: cleanUid }).sort({ createdAt: -1 }).limit(100).lean();
    } else {
      if (fs.existsSync(TRANSACTIONS_FILE)) {
        const list = JSON.parse(fs.readFileSync(TRANSACTIONS_FILE, 'utf-8'));
        transactions = list.filter((t: any) => {
          const matchUid = t.rfidCardUid && (
            t.rfidCardUid.toUpperCase() === cleanUid || 
            (cleanCardNo && t.rfidCardUid.toUpperCase() === cleanCardNo)
          );
          const matchPhone = phoneSuffix && t.phoneNumber && t.phoneNumber.includes(phoneSuffix);
          return matchUid || matchPhone;
        }).sort((a: any, b: any) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()).slice(0, 100);
      }
      if (fs.existsSync(RFID_TOPUPS_FILE)) {
        const list = JSON.parse(fs.readFileSync(RFID_TOPUPS_FILE, 'utf-8'));
        topUps = list.filter((l: any) => l.cardUid && l.cardUid.toUpperCase() === cleanUid)
          .sort((a: any, b: any) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()).slice(0, 100);
      }
    }

    return { transactions, topUps };
  }
};
