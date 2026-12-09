import { db, getDatabaseStatus } from './db.js';
import { sendDispenseCommand, sendPaymentStatusResponse } from './mqtt.js';
import { wsManager } from './ws.js';

// Configuration
function cleanEnvVar(val?: string): string {
  if (!val) return '';
  let cleaned = val.trim();
  if ((cleaned.startsWith('"') && cleaned.endsWith('"')) || (cleaned.startsWith("'") && cleaned.endsWith("'"))) {
    cleaned = cleaned.substring(1, cleaned.length - 1);
  }
  return cleaned.trim();
}

const DARAJA_CONSUMER_KEY = 'glEOg8LJY6veABD1o9ajOXxagGzpx6AbhCiReWVrmNQ6UGGT';
const DARAJA_CONSUMER_SECRET = "4m4ibJM8672GUvy7MedrJjDvHa7ja1AGCGhJooGx0MqxAVBjjlwYgvcxtXRTAWET";
const DARAJA_SHORTCODE = '3562007';
const DARAJA_PASSKEY = '14c636c269cedd499f75f97546ce303c2dbc3f57092f325eac547bed42782215';
const DARAJA_CALLBACK_URL = 'https://merchant.korapay.co.ke/api/mpesa/callback';
if (!DARAJA_CALLBACK_URL) {
  const appUrl = cleanEnvVar(process.env.APP_URL);
  if (appUrl) {
    const sanitizedAppUrl = appUrl.endsWith('/') ? appUrl.slice(0, -1) : appUrl;
    DARAJA_CALLBACK_URL = `${sanitizedAppUrl}/api/mpesa/callback`;
  } else {
    DARAJA_CALLBACK_URL = 'https://api.safaricom.co.ke/api/mpesa/callback';
  }
}

// Safaricom Daraja API Base URL
const MPESA_ENV = cleanEnvVar(process.env.MPESA_ENV || 'production').toLowerCase();
const DARAJA_BASE_URL = cleanEnvVar(process.env.MPESA_BASE_URL) || (MPESA_ENV === 'sandbox' ? 'https://sandbox.safaricom.co.ke' : 'https://api.safaricom.co.ke');

// Production-safe Token caching configuration
interface DarajaTokenCache {
  accessToken: string | null;
  expiryTime: number;
}

const darajaCache: DarajaTokenCache = {
  accessToken: null,
  expiryTime: 0
};

/**
 * Gets a fresh OAuth 2.0 Access Token from Safaricom Daraja Server
 */
export async function getDarajaAccessToken(customConsumerKey?: string, customConsumerSecret?: string): Promise<string> {
  const key = customConsumerKey && customConsumerKey.trim() ? customConsumerKey.trim() : DARAJA_CONSUMER_KEY;
  const secret = customConsumerSecret && customConsumerSecret.trim() ? customConsumerSecret.trim() : DARAJA_CONSUMER_SECRET;

  if (!key || !secret || key.includes('your_')) {
    throw new Error('M-Pesa Consumer Key and Consumer Secret must be configured in environment variables or merchant tenant credentials.');
  }

  // Use cached token if valid and using standard default credentials
  if (!customConsumerKey && darajaCache.accessToken && Date.now() < darajaCache.expiryTime) {
    return darajaCache.accessToken;
  }

  try {
    const auth = Buffer.from(`${key}:${secret}`).toString('base64');
    const url = `${DARAJA_BASE_URL}/oauth/v1/generate?grant_type=client_credentials`;

    const response = await fetch(url, {
      method: 'GET',
      headers: {
        Authorization: `Basic ${auth}`,
      },
    });

    if (!response.ok) {
      throw new Error(`Token Generation failed with HTTP ${response.status}`);
    }

    const data = await response.json();
    const token = data.access_token;
    
    // Fallback if expires_in is undefined or poorly formatted
    const expiresInRaw = data.expires_in ? parseInt(data.expires_in, 10) : 3599;
    const expiresIn = isNaN(expiresInRaw) ? 3599 : expiresInRaw;

    if (!customConsumerKey) {
      darajaCache.accessToken = token;
      // Expire token slightly earlier (e.g. 10 minutes buffer) to avoid boundary state issues
      darajaCache.expiryTime = Date.now() + (expiresIn - 600) * 1000;
    }
    
    return token || '';
  } catch (err: any) {
    console.error('❌ M-Pesa OAuth Credential Handshake failed:', err.message);
    throw err;
  }
}

/**
 * Verifies an STK Push CheckoutRequestID directly against Safaricom Daraja STK Query API
 * so forged webhook callbacks cannot credit wallets or trigger dispenses.
 */
export async function queryDarajaStkStatus(
  checkoutRequestId: string,
  shortcode?: string,
  passkey?: string,
  consumerKey?: string,
  consumerSecret?: string
): Promise<{ verified: boolean; reason?: string }> {
  const key = consumerKey || DARAJA_CONSUMER_KEY;
  const secret = consumerSecret || DARAJA_CONSUMER_SECRET;
  const sc = shortcode || DARAJA_SHORTCODE;
  const pk = passkey || DARAJA_PASSKEY;

  if (!key || !secret || !sc || !pk) {
    return { verified: false, reason: 'Daraja credentials missing to verify payment callback.' };
  }

  try {
    const accessToken = await getDarajaAccessToken(key, secret);
    const timestamp = getSafaricomTimestamp();
    const password = Buffer.from(`${sc}${pk}${timestamp}`).toString('base64');

    const response = await fetch(`${DARAJA_BASE_URL}/mpesa/stkpushquery/v1/query`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        BusinessShortCode: sc,
        Password: password,
        Timestamp: timestamp,
        CheckoutRequestID: checkoutRequestId
      })
    });

    const data: any = await response.json().catch(() => ({}));
    if (!response.ok || String(data.ResultCode) !== '0') {
      return {
        verified: false,
        reason: data.ResultDesc || data.errorMessage || `Daraja STK query returned ResultCode=${data.ResultCode}`
      };
    }

    return { verified: true };
  } catch (err: any) {
    return { verified: false, reason: `Daraja verification error: ${err.message}` };
  }
}

/**
 * Triggers an STK Push (Lipa Na M-Pesa Online) to customer's physical phone
 */
export async function initiatePaymentRequest(
  machineId: string, 
  rawPhoneNumber: string, 
  amount: number, 
  customTransactionId?: string,
  options?: { dispenseMethod?: 'KEYPAD_OR_POUR' | 'DIRECT' | 'ATTENDANT'; pointsRedeemed?: number; discountAmount?: number }
) {
  // 1. Run eager timeout cleanup for existing stale pending transactions
  await cleanupPendingTransactions().catch(err => {
    console.error('Eager pending transaction cleanup error:', err.message);
  });

  // 2. Find ATM details to calculate the dispense details later and validate
  const machine = await db.getMachineById(machineId);
  if (!machine) {
    throw new Error(`Machine ${machineId} does not exist.`);
  }

  const tenant = await db.getTenantById(machine.tenantId);
  const tenantTill = tenant?.tillNumber ? tenant.tillNumber.trim() : '';

  // Enforce SaaS pre-paid wallet balance check (KES 3.0 transaction fee)
  const SAAS_TX_FEE = 3.0;
  const tenantBalance = tenant ? (tenant.balance || 0) : 0;
  if (tenantBalance < SAAS_TX_FEE) {
    const errorMsg = `Prepaid SaaS wallet exhausted! Balance is KES ${tenantBalance.toFixed(2)}, but KES ${SAAS_TX_FEE.toFixed(2)} is required per dispense. Please top up your SaaS wallet in the portal.`;
    const tempTxId = customTransactionId || `TX-${Date.now()}`;
    await db.createLog({
      type: 'PAYMENT',
      severity: 'ERROR',
      message: `Transaction Blocked: ${errorMsg}`,
      machineId,
      transactionId: tempTxId,
      tenantId: machine.tenantId
    });
    throw new Error(errorMsg);
  }

  // Check if machine is disabled
  if (machine.isDisabled) {
    const errorMsg = 'This vending terminal is currently disabled for maintenance.';
    const tempTxId = customTransactionId || `TX-${Date.now()}`;
    await db.createLog({
      type: 'PAYMENT',
      severity: 'WARN',
      message: `Refused payment request on ${machineId}: ${errorMsg}`,
      machineId,
      transactionId: tempTxId,
      tenantId: machine.tenantId
    });
    throw new Error(errorMsg);
  }

  // 3. Format phone to 2547XXXXXXXX or 2541XXXXXXXX format
  let phoneNumber = rawPhoneNumber.trim().replace('+', '');
  if (phoneNumber.startsWith('0')) {
    phoneNumber = '254' + phoneNumber.substring(1);
  }
  if (!phoneNumber.startsWith('254')) {
    throw new Error('Invalid Safaricom phone number. Must start with 254, 07, or 01.');
  }

  const transactionId = customTransactionId || `TX-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`;

  // 4. Duplicate STK push protection: check if custom transaction ID is already registered
  if (customTransactionId) {
    const existingTx = await db.findTransactionById(customTransactionId);
    if (existingTx) {
      console.warn(`🛡️ Duplicate STK block: Transaction with ID ${customTransactionId} already exists.`);
      throw new Error(`Transaction ${customTransactionId} is already registered.`);
    }
  }

  // 5. Duplicate STK push protection: prevent concurrent/frequent pending push triggers for the same customer phone
  try {
    const recentTxs = await db.getTransactions(50);
    const concurrentPending = recentTxs.find((t: any) => 
      t.phoneNumber === phoneNumber && 
      t.status === 'PENDING' &&
      (Date.now() - new Date(t.createdAt).getTime()) < 120_000 // 2 minutes cooldown window
    );

    if (concurrentPending) {
      const lockMessage = `An active payment request is already pending on this phone number (+${phoneNumber}). Please approve it on your handset or wait 2 minutes before trying again.`;
      
      await db.createLog({
        type: 'PAYMENT',
        severity: 'WARN',
        message: `STK Push Blocked: Active pending transaction ${concurrentPending.transactionId} already exists for customer +${phoneNumber}`,
        machineId,
        transactionId,
        tenantId: machine.tenantId
      });

      throw new Error(lockMessage);
    }
  } catch (dbErr: any) {
    if (dbErr.message && dbErr.message.includes('pending on this phone number')) {
      throw dbErr;
    }
    console.error('Non-blocking error checking duplicate pending transactions:', dbErr.message);
  }

  // Pre-calculate target dispensing volume based on cost
  // Product price e.g. 70 KES / Litre == 70 KES for 1000ml
  // Vol (ml) = (Amount Paid / Cost) * 1000
  const costPerLitre = machine.pricePerLitre || 70;
  const targetMilliliters = Math.round((amount / costPerLitre) * 1000);

  // Validate that the ATM actually has enough vending stock left to dispense
  const requiredLitres = targetMilliliters / 1000;
  if (machine.status !== 'online' || machine.stock < requiredLitres) {
    const errorMsg = machine.status !== 'online' 
      ? 'ATM is currently offline' 
      : `Insufficient inventory. Request requires ${requiredLitres}L, current stock: ${machine.stock}L`;

    await db.createLog({
      type: 'PAYMENT',
      severity: 'WARN',
      message: `Refused payment request: ${errorMsg}`,
      machineId,
      transactionId,
      tenantId: machine.tenantId
    });
    
    throw new Error(errorMsg);
  }

  // Generate a safe 4-digit Refill PIN and 15-minute expiration
  const dispensePin = Math.floor(1000 + Math.random() * 9000).toString();
  const pinExpiresAt = new Date(Date.now() + 15 * 60 * 1000);

  // Record transaction in database immediately as PENDING
  const newTx = await db.createTransaction({
    transactionId,
    machineId,
    phoneNumber,
    amount,
    status: 'PENDING',
    mlDispensed: targetMilliliters,
    dispensePin,
    pinExpiresAt,
    isPinRedeemed: false,
    dispensedVia: options?.dispenseMethod === 'ATTENDANT' ? 'ATTENDANT' : options?.dispenseMethod === 'KEYPAD_OR_POUR' ? 'KEYPAD' : 'DIRECT',
    pointsRedeemed: options?.pointsRedeemed || 0,
    discountAmount: options?.discountAmount || 0,
    tenantId: machine.tenantId,
    createdAt: new Date().toISOString()
  });

  wsManager.broadcast({
    type: 'TRANSACTION_CREATED',
    data: newTx
  });

  // Proceed with Safaricom Daraja STK Push API call

  try {
    const shortcode = tenant?.shortCode || DARAJA_SHORTCODE;
    const tillNumber = tenant?.tillNumber || tenantTill || shortcode;
    const passkey = tenant?.passKey || DARAJA_PASSKEY;
    const consumerKey = tenant?.consumerKey || DARAJA_CONSUMER_KEY;
    const consumerSecret = tenant?.consumerSecret || DARAJA_CONSUMER_SECRET;

    const accessToken = await getDarajaAccessToken(consumerKey, consumerSecret);
    const timestamp = getSafaricomTimestamp();
    const transactionType = (tenant?.tillNumber || tenantTill) ? 'CustomerBuyGoodsOnline' : 'CustomerPayBillOnline';
    const password = Buffer.from(`${shortcode}${passkey}${timestamp}`).toString('base64');
    
    const requestBody = {
      BusinessShortCode: shortcode,
      Password: password,
      Timestamp: timestamp,
      TransactionType: 'CustomerBuyGoodsOnline',
      Amount: Math.round(amount),
      PartyA: phoneNumber,
      PartyB: tillNumber,
      PhoneNumber: phoneNumber,
      CallBackURL: DARAJA_CALLBACK_URL,
      AccountReference: machineId,
      TransactionDesc: `Pay ATM dispense ${targetMilliliters}ml`
    };

    const response = await fetch(`${DARAJA_BASE_URL}/mpesa/stkpush/v1/processrequest`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(requestBody)
    });

    const responseData: any = await response.json();

    if (!response.ok || responseData.ResponseCode !== '0') {
      const errDetail = responseData.errorMessage || responseData.ResponseDescription || 'Unrecognized error';
      throw new Error(`Safaricom STK API error: ${errDetail}`);
    }

    // Update database record with Daraja reference IDs for future web callback validation
    await db.updateTransactionStatus(transactionId, 'PENDING', {
      CheckoutRequestID: responseData.CheckoutRequestID,
      MerchantRequestID: responseData.MerchantRequestID
    });

    db.createLog({
      type: 'PAYMENT',
      severity: 'INFO',
      message: `STK push dispatched. Routed to Till ${shortcode}. CheckoutRequestID: ${responseData.CheckoutRequestID}`,
      machineId,
      transactionId,
      tenantId: machine.tenantId
    });

    return {
      success: true,
      message: 'STK Push Dispatched',
      transactionId,
      checkoutRequestId: responseData.CheckoutRequestID
    };

  } catch (err: any) {
    console.error('❌ M-Pesa STK push invocation crashed: ', err.message);
    await db.updateTransactionStatus(transactionId, 'FAILED', {
      errorReason: err.message
    });

    db.createLog({
      type: 'PAYMENT',
      severity: 'ERROR',
      message: `Failed to dispatch STK push: ${err.message}`,
      machineId,
      transactionId,
      tenantId: machine.tenantId
    });

    throw err;
  }
}

// Active lock tracker to protect against rapid and parallel duplicate callbacks
const activeVerificationCalls = new Set<string>();

/**
 * Validates and completes transaction callback sent from Safaricom Daraja payment webhook url
 */
export async function verifyAndProcessCallback(callbackPayload: any) {
  let checkoutRequestIdToRelease: string | null = null;
  try {
    const callbackData = callbackPayload?.Body?.stkCallback;
    if (!callbackData) {
      throw new Error('Callback payload body missing Safaricom standard stkCallback format.');
    }

    const { MerchantRequestID, CheckoutRequestID, ResultCode, ResultDesc } = callbackData;
    console.log(`📡 Callback Webhook Event Received [CheckoutId: ${CheckoutRequestID}, Code: ${ResultCode}]`);

    if (!CheckoutRequestID) {
      throw new Error('Callback payload is missing CheckoutRequestID.');
    }

    // 1. CRITICAL CONCURRENCY AND DUPLICATION HANDSHAKE PROTECTION
    if (activeVerificationCalls.has(CheckoutRequestID)) {
      console.warn(`🛡️ [Locking Active] Blocked rapid concurrent retry/callback trigger for CheckoutID: ${CheckoutRequestID}`);
      return { success: false, message: 'Transaction is already active in processing state.' };
    }
    activeVerificationCalls.add(CheckoutRequestID);
    checkoutRequestIdToRelease = CheckoutRequestID;

    // 2. PRODUCTION FALLBACK STRENGTH: Fetch directly from entire DB using unique CheckoutID
    const tx = await db.findTransactionByCheckoutRequestId(CheckoutRequestID);

    if (!tx) {
      // Check if this is a SaaS wallet top-up request
      const topUp = await db.findWalletTopUpByCheckoutRequestId(CheckoutRequestID);
      if (!topUp) {
        console.warn(`Unregistered callback CheckoutRequestID: ${CheckoutRequestID}. Ignored.`);
        return { success: false, message: 'Transaction or Top-up ID not registered.' };
      }

      const topUpId = topUp.topUpId;
      const tenantId = topUp.tenantId;

      if (topUp.status !== 'PENDING') {
        console.warn(`Callback ignored: topup ${topUpId} is currently state: ${topUp.status}`);
        return { success: false, message: `Top-Up already processed (Status: ${topUp.status})` };
      }

      // Handle Declined STK push or user timeout errors
      if (ResultCode !== 0) {
        await db.updateWalletTopUpStatus(topUpId, 'FAILED', {
          errorReason: ResultDesc || 'M-Pesa top-up failed/declined by user.',
          callbackRawData: callbackPayload
        });

        await db.createLog({
          type: 'SYSTEM',
          severity: 'WARN',
          message: `Tenant Prepaid Wallet Top-up declined: ${ResultDesc} (SMS Code: ${ResultCode})`,
          tenantId
        });

        // Broadcast active update
        wsManager.broadcast({
          type: 'TOPUP_UPDATED',
          data: { topUpId, status: 'FAILED', errorReason: ResultDesc }
        });

        return { success: true, status: 'FAILED' };
      }

      // Extract item meta parameters from callback structure safely
      const metadataItems = callbackData.CallbackMetadata?.Item || [];
      let mpesaReceiptNumber = '';
      let amountPaid = 0;
      let phoneNumber = '';

      for (const item of metadataItems) {
        if (item.Name === 'MpesaReceiptNumber') mpesaReceiptNumber = item.Value;
        if (item.Name === 'Amount') amountPaid = Number(item.Value);
        if (item.Name === 'PhoneNumber') phoneNumber = String(item.Value);
      }

      if (!mpesaReceiptNumber || isNaN(amountPaid) || amountPaid <= 0) {
        throw new Error('Missing or invalid transaction token/amount from Safaricom callback payload.');
      }

      // Verify payment genuinely settled on Safaricom Daraja API before crediting
      const topUpTenant = tenantId ? await db.getTenantById(tenantId) : null;
      const darajaCheck = await queryDarajaStkStatus(
        CheckoutRequestID,
        topUpTenant?.shortCode || DARAJA_SHORTCODE,
        topUpTenant?.passKey || DARAJA_PASSKEY,
        topUpTenant?.consumerKey || DARAJA_CONSUMER_KEY,
        topUpTenant?.consumerSecret || DARAJA_CONSUMER_SECRET
      );
      if (!darajaCheck.verified) {
        console.warn(`🛡️ Rejected unverified Wallet/RFID Top-Up callback for ${CheckoutRequestID}: ${darajaCheck.reason}`);
        return { success: false, message: darajaCheck.reason || 'Payment could not be verified with Daraja.' };
      }

      if (amountPaid < Number(topUp.amount || 0)) {
        await db.updateWalletTopUpStatus(topUpId, 'FAILED', {
          errorReason: `Underpayment detected: paid KES ${amountPaid}, expected KES ${topUp.amount}`,
          callbackRawData: callbackPayload
        });
        return { success: false, message: 'Underpayment rejected.' };
      }

      // Idempotency protection for top-ups
      const existingReceipt = await db.findWalletTopUpByMpesaReceipt(mpesaReceiptNumber);
      if (existingReceipt) {
        const doubleLogMsg = `Duplicate callback error! Receipt ${mpesaReceiptNumber} already applied to Wallet Top-Up: ${existingReceipt.topUpId}. Blocking duplication attempt.`;
        console.error(`🛡️ ${doubleLogMsg}`);
        
        await db.updateWalletTopUpStatus(topUpId, 'FAILED', {
          errorReason: 'Double payment protection triggered. Receipt already mapped.',
          callbackRawData: callbackPayload
        });

        return { success: false, message: 'Duplicate top-up receipt detected.' };
      }

      // Update Top-Up State -> COMPLETED
      const updatedTopUp = await db.updateWalletTopUpStatus(topUpId, 'COMPLETED', {
        mpesaReceiptNumber,
        amount: amountPaid,
        callbackRawData: callbackPayload
      });

      // If this STK top-up was for an RFID card, credit the RFID card AFTER Daraja verification
      if (topUp.rfidCardUid || topUpId.startsWith('RF-TOP-')) {
        const targetUid = String(topUp.rfidCardUid || '').trim().toUpperCase();
        if (targetUid) {
          const updatedCard = await db.updateRfidCardBalance(targetUid, amountPaid, 0);
          await db.createRfidTopUpLog({
            topUpId,
            cardUid: targetUid,
            amount: amountPaid,
            paymentMethod: 'MPESA',
            performedBy: 'Verified Customer M-Pesa STK',
            tenantId,
            notes: `Verified M-Pesa Receipt: ${mpesaReceiptNumber}`
          });
          wsManager.broadcast({ type: 'RFID_CARD_UPDATED', data: updatedCard });
          wsManager.broadcast({ type: 'TOPUP_UPDATED', data: updatedTopUp });
          return { success: true, status: 'COMPLETED', amount: amountPaid };
        }
      }

      // Credit the tenant prepaid wallet balance!
      const updatedTenant = await db.updateTenantBalance(tenantId, amountPaid);
      const newBal = updatedTenant ? updatedTenant.balance : 0;

      await db.createLog({
        type: 'SYSTEM',
        severity: 'INFO',
        message: `M-Pesa STK Push Wallet Top Up: KES ${amountPaid.toFixed(2)} credited via Receipt ${mpesaReceiptNumber}. New Balance: KES ${newBal.toFixed(2)}`,
        tenantId
      });

      wsManager.broadcast({
        type: 'WALLET_UPDATED',
        data: { tenantId, balance: newBal }
      });

      wsManager.broadcast({
        type: 'TOPUP_UPDATED',
        data: updatedTopUp
      });

      return { success: true, status: 'COMPLETED', amount: amountPaid };
    }

    const transactionId = tx.transactionId;
    const machineId = tx.machineId;

    if (tx.status !== 'PENDING') {
      console.warn(`Callback ignored: txn ${transactionId} is currently state: ${tx.status}`);
      return { success: false, message: `Transaction already processed (Status: ${tx.status})` };
    }

    // Handle Declined STK push or user timeout errors
    if (ResultCode !== 0) {
      await db.updateTransactionStatus(transactionId, 'FAILED', {
        errorReason: ResultDesc || 'M-Pesa transaction failed/declined by user.',
        callbackRawData: callbackPayload
      });

      db.createLog({
        type: 'PAYMENT',
        severity: 'WARN',
        message: `M-Pesa STK Push declined: ${ResultDesc} (SMS Code: ${ResultCode})`,
        machineId,
        transactionId
      });

      // Update active screens
      wsManager.broadcast({
        type: 'TRANSACTION_UPDATED',
        data: { transactionId, status: 'FAILED', errorReason: ResultDesc }
      });

      sendPaymentStatusResponse(machineId, {
        success: false,
        status: 'FAILED',
        transactionId,
        error: ResultDesc || 'M-Pesa payment declined or cancelled.'
      });

      return { success: true, status: 'FAILED' };
    }

    // Extract item meta parameters from callback structure safely
    const metadataItems = callbackData.CallbackMetadata?.Item || [];
    let mpesaReceiptNumber = '';
    let amountPaid = 0;
    let phoneNumber = '';
    let customerFirstName = '';

    for (const item of metadataItems) {
      if (item.Name === 'MpesaReceiptNumber') mpesaReceiptNumber = item.Value;
      if (item.Name === 'Amount') amountPaid = Number(item.Value);
      if (item.Name === 'PhoneNumber') phoneNumber = String(item.Value);
      if (['FirstName', 'CustomerName', 'FullName', 'Name', 'CustomerFirstname'].includes(item.Name) && item.Value) {
        const fname = String(item.Value).trim().split(' ')[0];
        if (fname) customerFirstName = fname;
      }
    }

    if (!customerFirstName) {
      const candidate = callbackData.FirstName || callbackPayload.FirstName || callbackData.CustomerName || callbackPayload.CustomerName || callbackPayload.firstName || callbackPayload.name;
      if (candidate) {
        customerFirstName = String(candidate).trim().split(' ')[0];
      }
    }

    if (!mpesaReceiptNumber || isNaN(amountPaid) || amountPaid <= 0) {
      throw new Error('Missing or invalid transaction token/amount from Safaricom callback payload.');
    }

    const machine = await db.getMachineById(machineId);
    const tenant = tx.tenantId ? await db.getTenantById(tx.tenantId) : null;
    const darajaCheck = await queryDarajaStkStatus(
      CheckoutRequestID,
      tenant?.shortCode,
      tenant?.passKey,
      tenant?.consumerKey,
      tenant?.consumerSecret
    );
    if (!darajaCheck.verified) {
      console.warn(`🛡️ Rejected unverified STK callback for TX ${transactionId}: ${darajaCheck.reason}`);
      return { success: false, message: darajaCheck.reason || 'Transaction could not be verified with Daraja.' };
    }

    // CRITICAL: Idempotency protection. Guard against repeated callbacks with the same receipt
    const existingReceipt = await db.findTransactionByMpesaReceipt(mpesaReceiptNumber);
    if (existingReceipt) {
      const doubleLogMsg = `Duplicate callback error! Receipt ${mpesaReceiptNumber} already applied to TX: ${existingReceipt.transactionId}. Blocking duplication attempt or command re-trigger.`;
      console.error(`🛡️ ${doubleLogMsg}`);
      
      await db.updateTransactionStatus(transactionId, 'FAILED', {
        errorReason: 'Double payment protection triggered. Receipt already mapped.',
        callbackRawData: callbackPayload
      });

      db.createLog({
        type: 'PAYMENT',
        severity: 'ERROR',
        message: `Idempotence Warning: Blocked double receipt mapping for ${mpesaReceiptNumber}.`,
        machineId,
        transactionId
      });

      return { success: false, message: 'Duplicate transaction receipt detected.' };
    }

    // Reject underpayments strictly instead of only logging a warning
    if (amountPaid < tx.amount) {
      const underpayMsg = `Rejected underpayment: paid KES ${amountPaid}, expected KES ${tx.amount}`;
      await db.updateTransactionStatus(transactionId, 'FAILED', {
        errorReason: underpayMsg,
        callbackRawData: callbackPayload
      });
      db.createLog({
        type: 'PAYMENT',
        severity: 'WARN',
        message: underpayMsg,
        machineId,
        transactionId
      });
      return { success: false, message: underpayMsg };
    }

    // Calculate absolute dispense volume using the ATM parameters in database
    const scaleFactor = machine ? (machine.pricePerLitre || 70) : 70;
    const dispenseMilliliters = Math.round((amountPaid / scaleFactor) * 1000);

    // Ensure 4-digit Refill PIN is ready for customer entry or POUR trigger
    const dispensePin = tx.dispensePin || Math.floor(1000 + Math.random() * 9000).toString();
    const pinExpiresAt = tx.pinExpiresAt || new Date(Date.now() + 15 * 60 * 1000);

    // Update Transaction State -> PAID (locked, PIN ready for keypad entry or WhatsApp POUR)
    const updatedTx = await db.updateTransactionStatus(transactionId, 'PAID', {
      mpesaReceiptNumber,
      amount: amountPaid,
      mlDispensed: dispenseMilliliters,
      dispensePin,
      pinExpiresAt,
      isPinRedeemed: false,
      callbackRawData: callbackPayload
    });

    // Update customer's preferred station for future refills
    await db.updateCustomerPreferredMachine(phoneNumber, machineId);

    // Enroll and award points to real paying customer in Customer Loyalty directory
    try {
      const { awardPointsForPurchase } = await import('./loyalty.js');
      await awardPointsForPurchase(phoneNumber, amountPaid, transactionId, dispenseMilliliters, tx.tenantId, customerFirstName);
    } catch (loyaltyErr) {
      console.error('Error awarding loyalty points on M-Pesa payment:', loyaltyErr);
    }

    // Deduct SaaS transaction fee of KES 3.0 from tenant's prepaid wallet balance
    const SAAS_TX_FEE_SUCCESS = 3.0;
    if (tx.tenantId) {
      const updatedTenant = await db.updateTenantBalance(tx.tenantId, -SAAS_TX_FEE_SUCCESS);
      const newBal = updatedTenant ? updatedTenant.balance : 0;
      await db.createLog({
        type: 'SYSTEM',
        severity: 'INFO',
        message: `Deducted SaaS transaction fee of KES ${SAAS_TX_FEE_SUCCESS.toFixed(2)} from merchant prepaid wallet. New Balance: KES ${newBal.toFixed(2)}`,
        machineId,
        transactionId,
        tenantId: tx.tenantId
      });
      // Broadcast wallet balance update to connected clients
      wsManager.broadcast({
        type: 'WALLET_UPDATED',
        data: { tenantId: tx.tenantId, balance: newBal }
      });
    }

    db.createLog({
      type: 'PAYMENT',
      severity: 'INFO',
      message: `Verified payment received! Receipt: ${mpesaReceiptNumber} (KES ${amountPaid}). PIN: ${dispensePin} generated for ${dispenseMilliliters}ml`,
      machineId,
      transactionId
    });

    const shouldAutoDispense = tx.dispensedVia === 'DIRECT';

    // Send payment confirmation & dispense alert via WhatsApp
    try {
      const { sendWhatsAppMessage } = await import('./whatsapp.js');
      const stationName = machine ? machine.name : machineId;
      const litres = (dispenseMilliliters / 1000).toFixed(1);
      const confirmMsg = shouldAutoDispense
        ? `🥛 *Payment Received: KES ${amountPaid}!* (Receipt: ${mpesaReceiptNumber})\n\n` +
          `📍 Station: *${stationName}*\n` +
          `💧 Order: *${litres}L Fresh Milk*\n\n` +
          `✅ *DISPENSING IN PROGRESS:*\n` +
          `Your payment is verified and the nozzle valve is active!\n` +
          `Ensure your container is placed under the dispenser.\n\n` +
          `🎉 +${Math.max(1, Math.round(amountPaid * 0.1))} Loyalty points added to your balance!`
        : `🥛 *Payment Received: KES ${amountPaid}!* (Receipt: ${mpesaReceiptNumber})\n\n` +
          `📍 Station: *${stationName}*\n` +
          `💧 Order: *${litres}L Fresh Milk*\n` +
          `🔐 Refill PIN: *${dispensePin}*\n\n` +
          `✅ *READY FOR ATTENDANT DISPENSE:*\n` +
          `Tell the station attendant your phone number when your bottle is ready — they will press *Dispense* for you.\n\n` +
          `🎉 +${Math.max(1, Math.round(amountPaid * 0.1))} Loyalty points added to your balance!`;

      await sendWhatsAppMessage(phoneNumber, confirmMsg, 'customer', 'dispense_confirmed');
    } catch (pinErr: any) {
      console.warn('Could not dispatch WhatsApp confirmation notification:', pinErr.message);
    }

    if (shouldAutoDispense) {
      // Immediate Dispense for walk-up direct ATM kiosk orders
      sendDispenseCommand(machineId, transactionId, dispenseMilliliters);
    } else {
      db.createLog({
        type: 'PAYMENT',
        severity: 'INFO',
        message: `Paid order ${transactionId} queued for Attendant Dispense at ${machineId} (${dispenseMilliliters}ml, PIN: ${dispensePin})`,
        machineId,
        transactionId,
        tenantId: tx.tenantId
      });
    }

    // Instantly broadcast state check online
    wsManager.broadcast({
      type: 'TRANSACTION_UPDATED',
      data: updatedTx
    });

    return { success: true, status: 'PAID', dispenseVolume: dispenseMilliliters, dispensePin };

  } catch (err: any) {
    console.error('❌ STK Callback Processing Failure:', err.message);
    return { success: false, message: err.message };
  } finally {
    if (checkoutRequestIdToRelease) {
      activeVerificationCalls.delete(checkoutRequestIdToRelease);
    }
  }
}

// Safaricom formatting timestamp generator: YYYYMMDDHHmmss
function getSafaricomTimestamp(): string {
  const date = new Date();
  const t = (n: number) => n.toString().padStart(2, '0');
  return `${date.getFullYear()}${t(date.getMonth() + 1)}${t(date.getDate())}${t(date.getHours())}${t(date.getMinutes())}${t(date.getSeconds())}`;
}

/**
 * Scans for PENDING transactions older than the timeout threshold (e.g. 2 minutes)
 * and transition them to FAILED state to prevent hanging UI / un-actioned transactions.
 */
export async function cleanupPendingTransactions(timeoutMs: number = 120_000): Promise<number> {
  if (!getDatabaseStatus().isMongoConnected) {
    return 0;
  }
  try {
    const allTxs = await db.getTransactions(100);
    const now = Date.now();
    let cleanedCount = 0;

    for (const tx of allTxs) {
      if (tx.status === 'PENDING') {
        const txTime = new Date(tx.createdAt).getTime();
        // Check only transactions created in the last 24 hours to prevent altering historical test cases/seed data
        const isRecent = (now - txTime) < 24 * 60 * 60 * 1000;
        if (isRecent && now - txTime > timeoutMs) {
          // Transition to FAILED
          await db.updateTransactionStatus(tx.transactionId, 'FAILED', {
            errorReason: 'Payment request expired. Customer did not enter M-Pesa PIN in time.'
          });

          await db.createLog({
            type: 'PAYMENT',
            severity: 'WARN',
            message: `STK Push expired and cleaned up for TX ${tx.transactionId} (+${tx.phoneNumber}) after ${timeoutMs / 1000}s.`,
            machineId: tx.machineId,
            transactionId: tx.transactionId
          });

          // Broadcast state update to active screens
          wsManager.broadcast({
            type: 'TRANSACTION_UPDATED',
            data: { 
              transactionId: tx.transactionId, 
              status: 'FAILED', 
              errorReason: 'Payment request expired. Customer did not enter M-Pesa PIN in time.' 
            }
          });

          sendPaymentStatusResponse(tx.machineId, {
            success: false,
            status: 'FAILED',
            transactionId: tx.transactionId,
            error: 'M-Pesa prompt expired. Please try again.'
          });

          cleanedCount++;
        }
      }
    }
    
    if (cleanedCount > 0) {
      console.log(`🧹 Periodic pending transaction cleanup finished. Marked ${cleanedCount} expired transactions as FAILED.`);
    }
    return cleanedCount;
  } catch (error: any) {
    console.error('❌ Error in pending transactions cleanup routine:', error.message);
    return 0;
  }
}

// Set up automatic periodic interval (runs every 30 seconds)
if (typeof setInterval !== 'undefined') {
  setInterval(() => {
    cleanupPendingTransactions().catch(err => {
      console.error('Failed to run periodic pending transaction cleanup:', err.message);
    });
  }, 30_000);
}

/**
 * Triggers an STK Push for Customer RFID Card Self-Service Top-Up.
 * Card balance is credited ONLY after Safaricom Daraja callback verification.
 */
export async function initiateRfidCardTopUpStk(cardUid: string, tenantId: string, rawPhoneNumber: string, amount: number) {
  let phoneNumber = rawPhoneNumber.trim().replace('+', '').replace(/\s+/g, '');
  if (phoneNumber.startsWith('0')) {
    phoneNumber = '254' + phoneNumber.substring(1);
  }
  if (!phoneNumber.startsWith('254') || phoneNumber.length < 11) {
    throw new Error('Invalid Safaricom phone number. Must start with 254, 07, or 01.');
  }

  const tenant = tenantId ? await db.getTenantById(tenantId) : null;
  const shortcode = tenant?.shortCode || DARAJA_SHORTCODE;
  const tillNumber = tenant?.tillNumber || shortcode;
  const passkey = tenant?.passKey || DARAJA_PASSKEY;
  const consumerKey = tenant?.consumerKey || DARAJA_CONSUMER_KEY;
  const consumerSecret = tenant?.consumerSecret || DARAJA_CONSUMER_SECRET;

  if (!shortcode || !passkey || !consumerKey || !consumerSecret) {
    throw new Error('M-Pesa Daraja credentials are not configured yet. Please configure Daraja keys before accepting live STK top-ups.');
  }

  const topUpId = `RF-TOP-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`;
  const newTopUp = await db.createWalletTopUp({
    topUpId,
    tenantId,
    rfidCardUid: cardUid,
    phoneNumber,
    amount,
    status: 'PENDING',
    createdAt: new Date().toISOString()
  });

  try {
    const accessToken = await getDarajaAccessToken(consumerKey, consumerSecret);
    const timestamp = getSafaricomTimestamp();
    const transactionType = tenant?.tillNumber ? 'CustomerBuyGoodsOnline' : 'CustomerPayBillOnline';
    const password = Buffer.from(`${shortcode}${passkey}${timestamp}`).toString('base64');

    const requestBody = {
      BusinessShortCode: shortcode,
      Password: password,
      Timestamp: timestamp,
      TransactionType: 'CustomerBuyGoodsOnline',
      Amount: Math.round(amount),
      PartyA: phoneNumber,
      PartyB: tillNumber,
      PhoneNumber: phoneNumber,
      CallBackURL: DARAJA_CALLBACK_URL,
      AccountReference: cardUid,
      TransactionDesc: `RFID Top Up ${cardUid}`
    };

    const response = await fetch(`${DARAJA_BASE_URL}/mpesa/stkpush/v1/processrequest`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(requestBody)
    });

    const responseData: any = await response.json();
    if (!response.ok || responseData.ResponseCode !== '0') {
      const errMsg = responseData.errorMessage || responseData.ResponseDescription || 'STK initiation failed';
      await db.updateWalletTopUpStatus(topUpId, 'FAILED', {
        errorReason: errMsg
      });
      throw new Error(errMsg);
    }

    await db.updateWalletTopUpStatus(topUpId, 'PENDING', {
      CheckoutRequestID: responseData.CheckoutRequestID,
      MerchantRequestID: responseData.MerchantRequestID
    });

    return {
      success: true,
      status: 'PENDING',
      topUpId,
      checkoutRequestId: responseData.CheckoutRequestID,
      topUp: newTopUp
    };
  } catch (err: any) {
    await db.updateWalletTopUpStatus(topUpId, 'FAILED', {
      errorReason: err.message || 'STK initiation failed'
    });
    throw err;
  }
}

/**
 * Triggers an STK Push for Tenant prepaid wallet top-up
 */
export async function initiateWalletTopUpRequest(tenantId: string, rawPhoneNumber: string, amount: number) {
  const tenant = await db.getTenantById(tenantId);
  if (!tenant) {
    throw new Error(`Tenant ${tenantId} does not exist.`);
  }

  // Format phone to 2547XXXXXXXX or 2541XXXXXXXX format
  let phoneNumber = rawPhoneNumber.trim().replace('+', '');
  if (phoneNumber.startsWith('0')) {
    phoneNumber = '254' + phoneNumber.substring(1);
  }
  if (!phoneNumber.startsWith('254')) {
    throw new Error('Invalid Safaricom phone number. Must start with 254, 07, or 01.');
  }

  const topUpId = `TOPUP-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`;

  // Record top-up transaction as PENDING in database
  const newTopUp = await db.createWalletTopUp({
    topUpId,
    tenantId,
    phoneNumber,
    amount,
    status: 'PENDING',
    createdAt: new Date().toISOString()
  });

  // Broadcast top-up created event to update UI spinner
  wsManager.broadcast({
    type: 'TOPUP_CREATED',
    data: newTopUp
  });

  // Proceed with Safaricom Daraja Top-Up API call

  try {
    const accessToken = await getDarajaAccessToken();
    const timestamp = getSafaricomTimestamp();
    // SaaS Wallet Top-ups must always route to the Platform's core account (DARAJA_SHORTCODE), not the tenant's own till
    const shortcode = DARAJA_SHORTCODE;
    const transactionType = 'CustomerPayBillOnline';
    const password = Buffer.from(`${shortcode}${DARAJA_PASSKEY}${timestamp}`).toString('base64');

    const requestBody = {
      BusinessShortCode: shortcode,
      Password: password,
      Timestamp: timestamp,
      TransactionType: 'CustomerBuyGoodsOnline',
      Amount: Math.round(amount),
      PartyA: phoneNumber,
      PartyB: shortcode,
      PhoneNumber: phoneNumber,
      CallBackURL: DARAJA_CALLBACK_URL,
      AccountReference: tenantId,
      TransactionDesc: `SaaS Wallet Top Up KES ${amount}`
    };

    const response = await fetch(`${DARAJA_BASE_URL}/mpesa/stkpush/v1/processrequest`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(requestBody)
    });

    const responseData: any = await response.json();

    if (!response.ok || responseData.ResponseCode !== '0') {
      const errDetail = responseData.errorMessage || responseData.ResponseDescription || 'Unrecognized error';
      throw new Error(`Safaricom STK API error: ${errDetail}`);
    }

    await db.updateWalletTopUpStatus(topUpId, 'PENDING', {
      CheckoutRequestID: responseData.CheckoutRequestID,
      MerchantRequestID: responseData.MerchantRequestID
    });

    db.createLog({
      type: 'SYSTEM',
      severity: 'INFO',
      message: `Wallet top-up STK push dispatched. Routed to ${shortcode}. CheckoutRequestID: ${responseData.CheckoutRequestID}`,
      tenantId
    });

    return {
      success: true,
      message: 'STK Push Dispatched',
      topUpId,
      checkoutRequestId: responseData.CheckoutRequestID
    };

  } catch (err: any) {
    console.error('❌ M-Pesa STK top-up invocation crashed: ', err.message);
    await db.updateWalletTopUpStatus(topUpId, 'FAILED', {
      errorReason: err.message
    });

    db.createLog({
      type: 'SYSTEM',
      severity: 'ERROR',
      message: `Failed to dispatch top-up STK push: ${err.message}`,
      tenantId
    });

    throw err;
  }
}

/**
 * Validates and redeems a 4-digit dispense PIN to physically actuate the milk dispenser.
 * Used by ATM physical keypads, UI simulator, and WhatsApp "POUR" commands.
 */
export async function redeemDispensePin(
  pin: string, 
  machineId?: string, 
  dispensedVia: 'KEYPAD' | 'WHATSAPP_POUR' = 'KEYPAD'
) {
  const cleanPin = pin.trim();
  const tx = await db.findActivePaidTransactionByPin(cleanPin, machineId);
  
  if (!tx) {
    throw new Error('Invalid or expired 4-digit Refill PIN. Please verify your PIN or order again.');
  }

  const targetMachineId = tx.machineId;
  const machine = await db.getMachineById(targetMachineId);
  if (!machine) {
    throw new Error(`Station ${targetMachineId} is unavailable.`);
  }

  if (machine.status !== 'online') {
    throw new Error(`Station ${machine.name || targetMachineId} is currently offline. Please contact support.`);
  }

  const volumeLitres = (tx.mlDispensed || 0) / 1000;
  if (machine.stock < volumeLitres) {
    throw new Error(`Insufficient milk in station ${machine.name || targetMachineId}. Available: ${machine.stock}L`);
  }

  // Mark PIN as redeemed to prevent double-dispensing
  const updatedTx = await db.redeemTransactionPin(tx.transactionId, dispensedVia);

  // Trigger the physical solenoid pulse
  sendDispenseCommand(targetMachineId, tx.transactionId, tx.mlDispensed);

  await db.createLog({
    type: 'MACHINE',
    severity: 'INFO',
    message: `PIN ${cleanPin} redeemed via ${dispensedVia}! Dispensing ${tx.mlDispensed}ml at ${targetMachineId}`,
    machineId: targetMachineId,
    transactionId: tx.transactionId,
    tenantId: tx.tenantId
  });

  wsManager.broadcast({
    type: 'TRANSACTION_UPDATED',
    data: updatedTx
  });

  return {
    success: true,
    transaction: updatedTx,
    machineId: targetMachineId,
    machineName: machine.name || targetMachineId,
    mlDispensed: tx.mlDispensed,
    dispensedVia
  };
}

/**
 * Creates and immediately completes a 100% Loyalty Points redeemed transaction.
 * Generates the 4-digit Refill PIN ready for ATM keypad entry or WhatsApp POUR.
 */
export async function createLoyaltyOnlyTransaction(
  machineId: string,
  rawPhoneNumber: string,
  litres: number,
  pointsToUse: number
) {
  let phoneNumber = rawPhoneNumber.trim().replace('+', '');
  if (phoneNumber.startsWith('0')) {
    phoneNumber = '254' + phoneNumber.substring(1);
  }

  const machine = await db.getMachineById(machineId);
  if (!machine) {
    throw new Error(`Machine ${machineId} does not exist.`);
  }

  if (machine.status !== 'online') {
    throw new Error('Selected ATM is currently offline.');
  }

  if (machine.stock < litres) {
    throw new Error(`Insufficient milk stock at ${machine.name || machineId}. Available: ${machine.stock}L`);
  }

  const customer = await db.getCustomerByPhone(phoneNumber);
  const currentPoints = customer?.pointsBalance || 0;
  if (currentPoints < pointsToUse) {
    throw new Error(`Insufficient points balance. You have ${currentPoints} points, required: ${pointsToUse} points.`);
  }

  const targetMilliliters = Math.round(litres * 1000);
  const transactionId = `LOYALTY-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`;
  const dispensePin = Math.floor(1000 + Math.random() * 9000).toString();
  const pinExpiresAt = new Date(Date.now() + 15 * 60 * 1000);

  // Deduct loyalty points
  await db.updateCustomerPoints(
    phoneNumber,
    -pointsToUse,
    `Redeemed for ${litres}L Milk (Refill PIN: ${dispensePin})`,
    'REDEEM',
    transactionId
  );

  // Create transaction in PAID state directly
  const newTx = await db.createTransaction({
    transactionId,
    machineId,
    phoneNumber,
    amount: 0,
    status: 'PAID',
    mlDispensed: targetMilliliters,
    dispensePin,
    pinExpiresAt,
    isPinRedeemed: false,
    dispensedVia: 'KEYPAD',
    pointsRedeemed: pointsToUse,
    discountAmount: pointsToUse,
    tenantId: machine.tenantId,
    createdAt: new Date().toISOString()
  });

  await db.updateCustomerPreferredMachine(phoneNumber, machineId);

  await db.createLog({
    type: 'PAYMENT',
    severity: 'INFO',
    message: `100% Loyalty points transaction: ${pointsToUse} points redeemed for ${targetMilliliters}ml. PIN: ${dispensePin}`,
    machineId,
    transactionId,
    tenantId: machine.tenantId
  });

  // Notify on WhatsApp
  try {
    const { sendWhatsAppMessage } = await import('./whatsapp.js');
    const remaining = currentPoints - pointsToUse;
    const msg = `🎉 *100% Loyalty Points Redeemed!*\n\n` +
      `✨ *0 KES Charged* (Used ${pointsToUse} points. Remaining: *${remaining} pts*)\n` +
      `📍 Station: *${machine.name || machineId}*\n` +
      `💧 Volume: *${litres}L Fresh Milk*\n\n` +
      `🔑 *YOUR 4-DIGIT REFILL PIN:*\n` +
      `👉 *[ ${dispensePin} ]* 👈\n` +
      `_(Valid for 15 minutes at ${machine.name || machineId})_\n\n` +
      `🥛 *2 WAYS TO DISPENSE:*\n` +
      `1️⃣ *At Keypad:* Place bottle under nozzle and enter *${dispensePin}#*\n` +
      `2️⃣ *On WhatsApp:* Place bottle and reply *POUR*!`;

    await sendWhatsAppMessage(phoneNumber, msg, 'customer', 'refill_pin');
  } catch (err: any) {
    console.warn('Could not send loyalty WhatsApp message:', err.message);
  }

  wsManager.broadcast({
    type: 'TRANSACTION_CREATED',
    data: newTx
  });

  return {
    success: true,
    transactionId,
    dispensePin,
    litres,
    pointsRedeemed: pointsToUse,
    remainingPoints: currentPoints - pointsToUse
  };
}
