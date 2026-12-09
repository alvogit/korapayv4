import mqtt from 'mqtt';
import { db } from './db.js';
import { wsManager } from './ws.js';

let client: mqtt.MqttClient | null = null;
let isMqttConnected = false;

export function getMqttConnectionStatus(): boolean {
  return isMqttConnected;
}

export function initializeMqtt() {
  const brokerUrl = process.env.MQTT_BROKER_URL;
  if (!brokerUrl) {
    console.warn('⚠️ No MQTT_BROKER_URL environment variable detected. MQTT connection disabled.');
    return;
  }

  try {
    console.log(`Connecting to MQTT Broker at: ${brokerUrl}`);
    client = mqtt.connect(brokerUrl, {
      username: process.env.MQTT_USERNAME,
      password: process.env.MQTT_PASSWORD,
      reconnectPeriod: 5000,
      connectTimeout: 10000,
    });

    client.on('connect', () => {
      isMqttConnected = true;
      console.log('✅ Connected to EMQX MQTT Broker successfully!');
      db.createLog({
        type: 'MQTT',
        severity: 'INFO',
        message: 'Established secure connection with EMQX MQTT broker.'
      });

      // Subscribe to ATM payment requests
      client?.subscribe('atm/+/payment-request', (err) => {
        if (!err) {
          console.log('📬 Subscribed to atm/+/payment-request');
        } else {
          console.error('❌ MQTT Subscription failed for payment-request:', err);
        }
      });

      // Subscribe to ATM status / completion tracking updates
      client?.subscribe('atm/+/status', (err) => {
        if (!err) {
          console.log('📬 Subscribed to atm/+/status');
        } else {
          console.error('❌ MQTT Subscription failed for status:', err);
        }
      });

      // Subscribe to ATM RFID / Cash Card / Tag taps
      client?.subscribe('atm/+/rfid/tap', (err) => {
        if (!err) {
          console.log('📬 Subscribed to atm/+/rfid/tap');
        } else {
          console.error('❌ MQTT Subscription failed for rfid/tap:', err);
        }
      });

      // Subscribe to ATM Cash Card tap topic (Menu option: Cash -> Card)
      client?.subscribe('atm/+/cash/tap', (err) => {
        if (!err) {
          console.log('📬 Subscribed to atm/+/cash/tap');
        } else {
          console.error('❌ MQTT Subscription failed for cash/tap:', err);
        }
      });

      client?.subscribe('atm/+/card/tap', (err) => {
        if (!err) {
          console.log('📬 Subscribed to atm/+/card/tap');
        } else {
          console.error('❌ MQTT Subscription failed for card/tap:', err);
        }
      });

      // Subscribe to ATM Points Inquiry (Balance check via keypad)
      client?.subscribe('atm/+/points/inquiry', (err) => {
        if (!err) {
          console.log('📬 Subscribed to atm/+/points/inquiry');
        } else {
          console.error('❌ MQTT Subscription failed for points/inquiry:', err);
        }
      });

      // Subscribe to ATM Points Redemption (Customer keys points to redeem -> dispatches OTP via SMS Leopard)
      client?.subscribe('atm/+/points/redeem', (err) => {
        if (!err) {
          console.log('📬 Subscribed to atm/+/points/redeem');
        } else {
          console.error('❌ MQTT Subscription failed for points/redeem:', err);
        }
      });

      // Subscribe to ATM Points OTP Verification (Customer inputs SMS Leopard OTP on keypad)
      client?.subscribe('atm/+/points/verify-otp', (err) => {
        if (!err) {
          console.log('📬 Subscribed to atm/+/points/verify-otp');
        } else {
          console.error('❌ MQTT Subscription failed for points/verify-otp:', err);
        }
      });

      // Subscribe to ATM Config sync requests (Machine requests latest price and loyalty parameters)
      client?.subscribe('atm/+/config/request', (err) => {
        if (!err) {
          console.log('📬 Subscribed to atm/+/config/request');
        } else {
          console.error('❌ MQTT Subscription failed for config/request:', err);
        }
      });
      client?.subscribe('atm/+/request-config', (err) => {
        if (!err) {
          console.log('📬 Subscribed to atm/+/request-config');
        } else {
          console.error('❌ MQTT Subscription failed for request-config:', err);
        }
      });
    });

    client.on('message', async (topic, message) => {
      try {
        await handleIncomingMqttMessage(topic, message.toString());
      } catch (err) {
        console.error('Error handling incoming MQTT packet:', err);
      }
    });

    client.on('error', (err: any) => {
      console.log(`ℹ️ MQTT broker notice: ${err?.message || 'connection issue'}`);
      isMqttConnected = false;
    });

    client.on('close', () => {
      isMqttConnected = false;
    });

  } catch (error: any) {
    console.log(`ℹ️ MQTT initialization skipped: ${error?.message || 'unavailable'}`);
  }
}

// Global incoming payment payload design
// Topic: atm/ATM_NBO_01/payment-request -> Message: { "phoneNumber": "254712345678", "amount": 70 }
// Topic: atm/ATM_NBO_01/status -> Message: { "transactionId": "TX_...", "status": "COMPLETED", "mlDispensed": 500 }
async function handleIncomingMqttMessage(topic: string, messageStr: string) {
  const topicParts = topic.split('/');
  const machineId = topicParts[1];
  const aspect = topicParts[2];
  
  if (!machineId) {
    console.warn('Malformed MQTT topic format. Ignored:', topic);
    return;
  }

  // Validate that this machine actually exists in database (auto-register only when explicitly enabled)
  let machineExists = await db.getMachineById(machineId);
  if (!machineExists) {
    if (process.env.ALLOW_MQTT_AUTO_REGISTER === 'true' && (machineId.startsWith('ATM_') || machineId.startsWith('ATM-'))) {
      console.log(`Auto-registering active physical machine ID: ${machineId}`);
      machineExists = await db.saveMachine({
        machineId,
        name: `KORA Milk ATM (${machineId})`,
        location: 'Active Field Unit',
        status: 'online',
        capacity: 150,
        stock: 120,
        productType: 'milk',
        pricePerLitre: 75,
        lowStockLimit: 15,
        tenantId: 'tenant_01'
      });
    } else {
      console.warn(`Unauthorized MQTT message from non-registered machine ID: ${machineId}`);
      db.createLog({
        type: 'MQTT',
        severity: 'WARN',
        message: `Blocked unrecognized MQTT topic payload from Machine ID: ${machineId}`,
        machineId
      });
      return;
    }
  }

  console.log(`📡 MQTT [${topic}]: ${messageStr}`);

  // Handle immediate config sync request from ATM device
  if (aspect === 'config' || aspect === 'request-config' || topic.endsWith('/config/request')) {
    console.log(`📬 Device ${machineId} requested live config update via MQTT`);
    await sendConfigUpdateCommand(machineId);
    return;
  }
  
  if (aspect === 'payment-request') {
    let requestedTxId: string | undefined;
    try {
      const payload = JSON.parse(messageStr);
      requestedTxId = payload.transactionId || payload.transaction_id || payload.id;

      // Core payload verification
      if (!payload.phoneNumber || !payload.amount) {
        throw new Error("Payload missing 'phoneNumber' or 'amount'");
      }

      // Extract transaction ID generated by the device on the payment-request topic, or fall back to an auto-generated one if not present
      const transactionId = requestedTxId || `TX-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`;
      requestedTxId = transactionId;

      // Trigger payment flow
      db.createLog({
        type: 'MQTT',
        severity: 'INFO',
        message: `Detected physical payment request from ATM with device transaction ID: ${transactionId} (Phone: +${payload.phoneNumber}, Amount: KES ${payload.amount})`,
        machineId,
        transactionId
      });

      // Invoke actual STK Push processing (direct kiosk flow auto-unlocks ATM on pay)
      const { initiatePaymentRequest } = await import('./mpesa.js');
      await initiatePaymentRequest(machineId, payload.phoneNumber, payload.amount, transactionId, { dispenseMethod: 'DIRECT' });

    } catch (err: any) {
      console.error(`Failed to parse or initiate MQTT payment request from ${machineId}:`, err.message);
      sendPaymentStatusResponse(machineId, {
        success: false,
        status: 'FAILED',
        transactionId: requestedTxId,
        error: err.message || 'Payment request failed.'
      });
      db.createLog({
        type: 'MQTT',
        severity: 'ERROR',
        message: `Failed to process MQTT instruction. ${err.message}`,
        machineId,
        transactionId: requestedTxId
      });
    }
  } else if (aspect === 'status') {
    try {
      const payload = JSON.parse(messageStr);
      const transactionId = payload.transactionId;
      const status = payload.status || 'COMPLETED';

      if (!transactionId) {
        throw new Error("Payload missing 'transactionId' for completion tracking status");
      }

      // Fetch transaction to resolve correct volume if missing or misaligned with cash amount
      const tx = await db.findTransactionById(transactionId);
      
      let mlDispensed = payload.mlDispensed !== undefined ? payload.mlDispensed : payload.dispensed;
      
      // If mlDispensed is not defined in payload, check if we have stored mlDispensed in db transaction
      if (mlDispensed === undefined && tx && tx.mlDispensed > 0) {
        mlDispensed = tx.mlDispensed;
      }
      
      // Safeguard: if mlDispensed matches the cash payment amount (e.g. KES 30),
      // we must prioritize the pre-calculated mlDispensed from the transaction database record
      if (tx && tx.mlDispensed > 0 && (mlDispensed === undefined || mlDispensed === tx.amount)) {
        mlDispensed = tx.mlDispensed;
      }

      // Final ultimate fallback if no transaction exists or has no volume
      if (mlDispensed === undefined) {
        mlDispensed = payload.amount;
      }

      db.createLog({
        type: 'MQTT',
        severity: 'INFO',
        message: `Received remote status update for TX: ${transactionId}. Status: ${status}, Dispensed: ${mlDispensed}ml`,
        machineId,
        transactionId
      });

      if (status === 'COMPLETED' || status === 'SUCCESS') {
        const volume = typeof mlDispensed === 'number' ? mlDispensed : Number(mlDispensed || 0);
        await processMachineDispenseCompletion(machineId, transactionId, volume);
      } else {
        await db.updateTransactionStatus(transactionId, 'FAILED', {
          errorReason: `Machine reported status state: ${status}`
        });
        wsManager.broadcast({
          type: 'TRANSACTION_UPDATED',
          data: {
            transactionId,
            status: 'FAILED',
            machineId
          }
        });
      }
    } catch (err: any) {
      console.error(`Failed to parse status MQTT payload from ${machineId}:`, err.message);
      db.createLog({
        type: 'MQTT',
        severity: 'ERROR',
        message: `Failed to process status tracking instruction: ${err.message}`,
        machineId
      });
    }
  } else if (aspect === 'rfid' || aspect === 'cash' || aspect === 'card' || topic.includes('/rfid/tap') || topic.includes('/cash/tap') || topic.includes('/card/tap')) {
    try {
      const payload = JSON.parse(messageStr);
      const cardUid = payload.cardUid || payload.card_uid || payload.uid || payload.cardNumber || payload.card;
      
      // Amount can be provided as KES (amount/cash) or litres
      const amountKes = payload.amount !== undefined ? Number(payload.amount) : (payload.cash !== undefined ? Number(payload.cash) : undefined);
      const requestedLitres = payload.litres !== undefined ? Number(payload.litres) : (payload.requestedLitres !== undefined ? Number(payload.requestedLitres) : undefined);
      
      const requestedVal = amountKes !== undefined ? amountKes : (requestedLitres !== undefined ? requestedLitres : 1.0);
      const isAmountKes = amountKes !== undefined;

      if (!cardUid) {
        throw new Error("Payload missing 'cardUid'");
      }

      console.log(`💳 Card / Cash Tap detected at ${machineId}: Card UID ${cardUid}, Requested: ${isAmountKes ? `KES ${amountKes}` : `${requestedLitres}L`}`);
      const { processRfidCardTap } = await import('./rfid.js');
      const res = await processRfidCardTap(cardUid, machineId, requestedVal, { isAmountKes });
      
      // Publish confirmation back to ATM screen
      const responseTopic = `atm/${machineId}/card/response`;
      const screenMsg = {
        success: true,
        status: 'VERIFIED_READY',
        transactionId: res.transactionId,
        message: `Card Verified! Dispensing ${res.litresDispensed}L`,
        litres: res.litresDispensed,
        mlDispensed: res.mlDispensed,
        amountCharged: res.amountCharged,
        newBalance: res.newBalance,
        customerName: res.customerName
      };

      if (isMqttConnected && client) {
        client.publish(responseTopic, JSON.stringify(screenMsg), { qos: 1 });
      }

      console.log(`✅ Cash Card Dispense actuated: ${res.message}`);
    } catch (rfidErr: any) {
      console.error(`Card Tap failed at ${machineId}:`, rfidErr.message);
      
      // Publish verification error back to ATM LCD screen
      const responseTopic = `atm/${machineId}/card/response`;
      if (isMqttConnected && client) {
        client.publish(responseTopic, JSON.stringify({
          success: false,
          status: 'REJECTED',
          error: rfidErr.message
        }), { qos: 1 });
      }

      db.createLog({
        type: 'MQTT',
        severity: 'WARN',
        message: `Card Tap Rejected at ${machineId}: ${rfidErr.message}`,
        machineId
      });
    }
  } else if (aspect === 'points' || topic.includes('/points/')) {
    const subAspect = topicParts[3]; // inquiry or redeem
    try {
      const payload = JSON.parse(messageStr);
      let phoneNumber = payload.phoneNumber || payload.phone;

      // Support cardUid lookup when customer taps their Koracard on the Loyalty Identify screen
      if (!phoneNumber && (payload.cardUid || payload.card_uid || payload.uid)) {
        const lookupUid = String(payload.cardUid || payload.card_uid || payload.uid).trim().toUpperCase();
        const card = await db.getRfidCardByUid(lookupUid);
        if (!card) {
          throw new Error(`Card [${lookupUid}] is not registered.`);
        }
        if (!card.customerPhone || card.customerPhone === '254700000000') {
          throw new Error(`No phone number linked to card [${card.cardNumber || lookupUid}].`);
        }
        phoneNumber = card.customerPhone;
      }

      if (!phoneNumber) {
        throw new Error("Payload missing 'phoneNumber' or registered 'cardUid'");
      }

      const cleanPhone = String(phoneNumber).replace(/[^0-9]/g, '');
      const machine = await db.getMachineById(machineId);
      const pricePerLitre = machine?.pricePerLitre || 70;
      const config = await db.getWhatsAppConfig();
      const pointValue = Number(config?.redemptionKesPerPoint ?? config?.pointValueKes ?? 1.0);
      const pointsPerKes = Number(config?.pointsPerKes ?? 0.05);
      const kesPerPoint = pointsPerKes > 0 ? Math.max(1, Math.round(1 / pointsPerKes)) : 20;

      if (subAspect === 'inquiry' || topic.endsWith('/points/inquiry')) {
        // Points Balance Inquiry via Keypad or RFID Card
        const customer = await db.getCustomerByPhone(cleanPhone);
        const points = customer?.pointsBalance || 0;
        const pointsKesValue = Number((points * pointValue).toFixed(2));
        const litresAvailable = Number((pointsKesValue / pricePerLitre).toFixed(2));

        let totalPointsEarned = points;
        let totalPointsRedeemed = 0;
        try {
          const logs = await db.getLoyaltyLogs(cleanPhone, 200);
          if (Array.isArray(logs) && logs.length > 0) {
            totalPointsEarned = 0;
            for (const log of logs) {
              const delta = Number(log.pointsDelta ?? log.points ?? 0);
              if (log.type === 'REDEEM' || delta < 0) {
                totalPointsRedeemed += Math.abs(delta);
              } else if (delta > 0) {
                totalPointsEarned += delta;
              }
            }
          }
        } catch {
          // Non-critical fallback to current balance
        }

        const responsePayload = {
          success: true,
          phoneNumber: cleanPhone,
          customerName: customer?.firstName || customer?.name || `Customer +${cleanPhone.slice(-4)}`,
          firstName: customer?.firstName || '',
          pointsBalance: points,
          totalPointsEarned: Math.max(points, totalPointsEarned),
          totalPointsRedeemed,
          pointsKesValue,
          pricePerLitre,
          pointValueKes: pointValue,
          redemptionKesPerPoint: pointValue,
          pointsPerKes,
          kesPerPoint,
          litresAvailable,
          message: points > 0 
            ? `Balance: ${points} Pts (${litresAvailable}L)`
            : `0 Pts available`
        };

        // Publish response back to ATM
        const responseTopic = `atm/${machineId}/points/response`;
        if (isMqttConnected && client) {
          client.publish(responseTopic, JSON.stringify(responsePayload), { qos: 1 });
        }

        db.createLog({
          type: 'MQTT',
          severity: 'INFO',
          message: `Processed points inquiry for +${cleanPhone} from ${machineId}: ${points} pts (${litresAvailable}L)`,
          machineId
        });
      } else if (subAspect === 'redeem' || topic.endsWith('/points/redeem')) {
        // Customer requests to redeem points -> generate and send OTP via SMS Leopard
        const pointsToRedeem = Number(payload.pointsToRedeem || payload.points || 0);
        if (pointsToRedeem <= 0) {
          throw new Error("Invalid points amount. Must be greater than 0.");
        }

        const customer = await db.getCustomerByPhone(cleanPhone);
        const currentPoints = customer?.pointsBalance || 0;
        if (currentPoints < pointsToRedeem) {
          const rejectMsg = {
            success: false,
            error: `Insufficient points. You have ${currentPoints} pts, requested ${pointsToRedeem} pts.`,
            currentPoints
          };
          if (isMqttConnected && client) {
            client.publish(`atm/${machineId}/points/response`, JSON.stringify(rejectMsg), { qos: 1 });
          }
          return;
        }

        // Calculate litres & milliliters
        const kesWorth = pointsToRedeem * pointValue;
        const litres = Number((kesWorth / pricePerLitre).toFixed(2));
        const targetMl = Math.round(litres * 1000);

        if (targetMl < 50) {
          throw new Error(`Minimum volume is 50ml.`);
        }

        // Dispatch OTP via SMS Leopard
        const { createAndSendPointsOtp } = await import('./smsLeopard.js');
        const otpResult = await createAndSendPointsOtp(cleanPhone, machineId, pointsToRedeem, litres, targetMl);

        if (!otpResult.success) {
          throw new Error(otpResult.error || 'Failed to dispatch verification SMS.');
        }

        const otpPromptMsg = {
          success: true,
          status: 'OTP_SENT',
          pointsToRedeem,
          litres,
          targetMl,
          message: `OTP sent via SMS Leopard to +${cleanPhone.slice(-4)}! Key 4-digit code:`
        };

        if (isMqttConnected && client) {
          client.publish(`atm/${machineId}/points/response`, JSON.stringify(otpPromptMsg), { qos: 1 });
        }

        db.createLog({
          type: 'MQTT',
          severity: 'INFO',
          message: `Dispatched SMS Leopard OTP for points redemption to +${cleanPhone} at ${machineId} (${pointsToRedeem} pts -> ${litres}L)`,
          machineId
        });
      } else if (subAspect === 'verify-otp' || topic.endsWith('/points/verify-otp')) {
        // Customer keys in the 4-digit OTP code received via SMS Leopard
        const otpCode = String(payload.otp || payload.otpCode || '').trim();
        if (!otpCode) {
          throw new Error("Missing verification OTP code.");
        }

        const { verifyPointsOtp } = await import('./smsLeopard.js');
        const verifyResult = verifyPointsOtp(cleanPhone, machineId, otpCode);

        if (!verifyResult.valid || !verifyResult.record) {
          const failMsg = {
            success: false,
            error: verifyResult.error || 'Incorrect OTP code.'
          };
          if (isMqttConnected && client) {
            client.publish(`atm/${machineId}/points/response`, JSON.stringify(failMsg), { qos: 1 });
          }
          return;
        }

        const { pointsToRedeem, litres, targetMl } = verifyResult.record;
        const customer = await db.getCustomerByPhone(cleanPhone);
        const currentPoints = customer?.pointsBalance || 0;

        // Perform loyalty transaction now that OTP is authenticated
        const { createLoyaltyOnlyTransaction, redeemDispensePin } = await import('./mpesa.js');
        const result = await createLoyaltyOnlyTransaction(machineId, cleanPhone, litres, pointsToRedeem);

        const successMsg = {
          success: true,
          status: 'DISPENSING',
          transactionId: result.transactionId,
          litres,
          mlDispensed: targetMl,
          pointsRedeemed: pointsToRedeem,
          remainingPoints: currentPoints - pointsToRedeem,
          message: `OTP Verified! Pouring ${litres}L (${targetMl}ml). Thank you!`
        };

        // Send points metadata BEFORE triggering physical dispense command so firmware flags redemption mode cleanly
        if (isMqttConnected && client) {
          client.publish(`atm/${machineId}/points/response`, JSON.stringify(successMsg), { qos: 1 });
        }

        // Auto-redeem PIN to trigger direct dispense command
        await redeemDispensePin(result.dispensePin, machineId, 'KEYPAD');

        db.createLog({
          type: 'MQTT',
          severity: 'INFO',
          message: `Direct points dispense verified with SMS Leopard OTP at ${machineId}: ${pointsToRedeem} pts for ${litres}L`,
          machineId
        });
      }
    } catch (pointsErr: any) {
      console.error(`Points operation failed at ${machineId}:`, pointsErr.message);
      if (isMqttConnected && client) {
        client.publish(`atm/${machineId}/points/response`, JSON.stringify({
          success: false,
          error: pointsErr.message
        }), { qos: 1 });
      }
      db.createLog({
        type: 'MQTT',
        severity: 'WARN',
        message: `Points Error at ${machineId}: ${pointsErr.message}`,
        machineId
      });
    }
  }
}

/**
 * Publishes dispense commands down to the physical ATM machine
 */
export function sendDispenseCommand(machineId: string, transactionId: string, milliliters: number) {
  const topic = `atm/${machineId}/command`;
  const message = {
    command: 'DISPENSE',
    transactionId,
    amount: milliliters,
    timestamp: new Date().toISOString()
  };

  db.createLog({
    type: 'MQTT',
    severity: 'INFO',
    message: `Sending DISPENSE command to ${machineId}: ${milliliters}ml (TX: ${transactionId})`,
    machineId,
    transactionId
  });

  const payloadStr = JSON.stringify(message);

  if (isMqttConnected && client) {
    client.publish(topic, payloadStr, { qos: 1 }, (err) => {
      if (err) {
        console.error(`❌ STK Callback: MQTT command publishing failed for ${machineId}:`, err);
      } else {
        console.log(`✅ Success: Published STK Dispense command to MQTT: ${topic}`);
      }
    });
  } else {
    console.warn(`⚠️ MQTT broker offline: Dispense command to ${machineId} not published.`);
  }

  // Synchronously update WS clients for real-time progress visualization!
  wsManager.broadcast({
    type: 'DISPENG_ING_PROGRESS',
    data: { machineId, transactionId, targetVolume: milliliters }
  });
}

/**
 * Publishes M-Pesa STK rejection/timeout feedback to the physical ATM screen
 */
export function sendPaymentStatusResponse(
  machineId: string,
  payload: { success: boolean; status: string; transactionId?: string; error?: string }
) {
  if (!machineId) return;
  const topic = `atm/${machineId}/payment-response`;
  const body = {
    ...payload,
    machineId,
    timestamp: new Date().toISOString()
  };

  if (isMqttConnected && client) {
    client.publish(topic, JSON.stringify(body), { qos: 1 });
  }
}

/**
 * Publishes config updates down to the physical ATM machine (including live pricing and loyalty parameters)
 */
export async function sendConfigUpdateCommand(
  machineId: string,
  config?: { pricePerLitre?: number, capacity?: number, stock?: number, lowStockLimit?: number, productType?: string }
) {
  const machine = await db.getMachineById(machineId);
  const loyaltyConfig = await db.getWhatsAppConfig();

  const pricePerLitre = Number(config?.pricePerLitre ?? machine?.pricePerLitre ?? 75);
  const capacity = Number(config?.capacity ?? machine?.capacity ?? 150);
  const stock = Number(config?.stock ?? machine?.stock ?? 120);
  const lowStockLimit = Number(config?.lowStockLimit ?? machine?.lowStockLimit ?? 15);
  const productType = config?.productType ?? machine?.productType ?? 'milk';

  const redemptionKesPerPoint = Number(loyaltyConfig?.redemptionKesPerPoint ?? loyaltyConfig?.pointValueKes ?? 1.0);
  const pointsPerKes = Number(loyaltyConfig?.pointsPerKes ?? 0.05);
  const kesPerPoint = pointsPerKes > 0 ? Math.max(1, Math.round(1 / pointsPerKes)) : 20;

  const topic = `atm/${machineId}/config`;
  const message = {
    command: 'UPDATE_CONFIG',
    machineId,
    pricePerLitre,
    capacity,
    stock,
    lowStockLimit,
    productType,
    pointValueKes: redemptionKesPerPoint,
    redemptionKesPerPoint,
    pointsPerKes,
    kesPerPoint,
    timestamp: new Date().toISOString()
  };

  db.createLog({
    type: 'MQTT',
    severity: 'INFO',
    message: `Sending CONFIG_UPDATE to ${machineId}: price=KES ${pricePerLitre}/L, 1pt=KES ${redemptionKesPerPoint}, 1pt per KES ${kesPerPoint}`,
    machineId
  });

  const payloadStr = JSON.stringify(message);

  if (isMqttConnected && client) {
    client.publish(topic, payloadStr, { qos: 1 }, (err) => {
      if (err) {
        console.error(`❌ MQTT config update publishing failed for ${machineId}:`, err);
      } else {
        console.log(`✅ Success: Published config update command to MQTT: ${topic} => ${payloadStr}`);
      }
    });
  } else {
    console.warn(`⚠️ MQTT broker offline: Config update command to ${machineId} not published.`);
  }
}

/**
 * Broadcasts updated loyalty rules & rewards parameters to all registered ATM machines
 */
export async function broadcastLoyaltyConfigUpdate() {
  try {
    const machines = await db.getMachines();
    const machineList = machines && machines.length > 0 ? machines : [{ machineId: 'ATM_NBO_03' }];
    for (const m of machineList) {
      await sendConfigUpdateCommand(m.machineId);
    }
  } catch (err: any) {
    console.error('Failed to broadcast loyalty config update:', err.message);
  }
}

/**
 * Validates and updates a transaction when a machine confirms complete beverage delivery
 */
export async function processMachineDispenseCompletion(
  machineId: string,
  transactionId: string,
  milliliters?: number,
  completedBy?: string
) {
  try {
    const tx = await db.findTransactionById(transactionId);
    if (!tx || tx.status === 'COMPLETED' || tx.status === 'FAILED') return null;
    if (tx.status !== 'PAID' && tx.status !== 'DISPENSED') return null;

    // Safeguard: if milliliters matches tx.amount (cash) or is invalid/missing, fallback to tx.mlDispensed
    let finalMl = milliliters ?? tx.mlDispensed;
    if (tx.mlDispensed > 0 && (!finalMl || finalMl === tx.amount)) {
      finalMl = tx.mlDispensed;
    }

    const completedAt = new Date().toISOString();
    const updatedTx = await db.updateTransactionStatus(transactionId, 'COMPLETED', {
      mlDispensed: finalMl,
      isPinRedeemed: true,
      completedAt,
      ...(completedBy ? { dispensedBy: completedBy } : {})
    });

    // Reduce stock from machine in database
    const litres = (finalMl || 0) / 1000;
    const updatedMachine = await db.updateMachineStock(machineId, -litres);

    // Award loyalty points to the customer (idempotent by transactionId) and dispatch WhatsApp receipt
    try {
      const { awardPointsForPurchase } = await import('./loyalty.js');
      await awardPointsForPurchase(tx.phoneNumber, tx.amount, transactionId, finalMl, tx.tenantId);
    } catch (loyaltyErr) {
      console.warn('Failed to trigger loyalty points calculation:', loyaltyErr);
    }

    db.createLog({
      type: 'MACHINE',
      severity: 'INFO',
      message: `${completedBy ? `Attendant (${completedBy}) completed` : 'Machine confirmed complete'} delivery. Dispensed: ${finalMl}ml. Remaining stock: ${updatedMachine?.stock || 0}L`,
      machineId,
      transactionId,
      tenantId: tx.tenantId
    });

    // Notify Frontend dashboards & Attendant Portals in real time
    wsManager.broadcast({
      type: 'TRANSACTION_UPDATED',
      data: {
        ...(updatedTx || {}),
        transactionId,
        status: 'COMPLETED',
        mlDispensed: finalMl,
        machineId,
        completedAt,
        remainingStock: updatedMachine?.stock
      }
    });

    return { transaction: updatedTx, machine: updatedMachine };
  } catch (err) {
    console.error('Device dispense completion handler failed:', err);
    return null;
  }
}
