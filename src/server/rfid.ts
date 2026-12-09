import { db } from './db.js';
import { wsManager } from './ws.js';
import { sendDispenseCommand } from './mqtt.js';
import { awardPointsForPurchase } from './loyalty.js';
import { sendWhatsAppMessage } from './whatsapp.js';

export interface RfidTapResult {
  success: boolean;
  message: string;
  transactionId?: string;
  cardUid: string;
  cardNumber?: string;
  cardType: 'CUSTOMER' | 'MASTER_ATTENDANT';
  customerName?: string;
  customerPhone?: string;
  previousBalance: number;
  newBalance: number;
  amountCharged: number;
  litresDispensed: number;
  mlDispensed: number;
  machineId: string;
  machineName: string;
}

/**
 * Handles physical RFID Card or Keyfob tap on a milk ATM.
 * Supports:
 * 1. Customer Prepaid Cards: Deducts cash balance, verifies station stock, actuates solenoid, awards loyalty points, sends WhatsApp alert.
 * 2. Attendant Master Cards: Dispenses milk for cash customer over the counter, logs cash audit trail.
 */
export async function processRfidCardTap(
  cardUid: string,
  machineId: string,
  requestedLitresOrAmount: number = 1.0,
  options?: { attendantName?: string; notes?: string; isAmountKes?: boolean }
): Promise<RfidTapResult> {
  const cleanUid = String(cardUid).trim().toUpperCase();

  // 1. Verify Card Exists
  const card = await db.getRfidCardByUid(cleanUid);
  if (!card) {
    throw new Error(`Card [${cleanUid}] is not registered in Korapay. Please register it at the counter.`);
  }

  if (card.status === 'BLOCKED') {
    throw new Error(`Card [${card.cardNumber || cleanUid}] is BLOCKED.`);
  }

  if (card.status === 'LOST') {
    throw new Error(`Card [${card.cardNumber || cleanUid}] has been reported LOST.`);
  }

  // 2. Verify Target Machine
  const machine = await db.getMachineById(machineId);
  if (!machine) {
    throw new Error(`ATM Machine [${machineId}] not found.`);
  }

  if (machine.status !== 'online') {
    throw new Error(`ATM [${machine.name || machineId}] is currently OFFLINE.`);
  }

  const costPerLitre = machine.pricePerLitre || 70;
  let litres = 1.0;
  let amountToCharge = 70;

  if (!Number.isFinite(requestedLitresOrAmount) || requestedLitresOrAmount <= 0 || requestedLitresOrAmount > 50000) {
    throw new Error('Invalid dispense amount or volume requested.');
  }

  // If the user selected an amount in KES (e.g., KES 20, KES 50, KES 70, etc.)
  if (options?.isAmountKes || requestedLitresOrAmount > 20) {
    amountToCharge = Math.max(1, Math.round(requestedLitresOrAmount));
    litres = Number((amountToCharge / costPerLitre).toFixed(2));
  } else {
    // If the input was litres
    litres = Math.min(100, Math.max(0.05, Number(requestedLitresOrAmount)));
    amountToCharge = Math.max(1, Math.round(litres * costPerLitre));
  }

  const targetMilliliters = Math.round(litres * 1000);

  // 3. Verify Stock
  if (machine.stock < litres) {
    throw new Error(`Insufficient milk stock at ${machine.name || machineId}. Required: ${litres}L, Available: ${machine.stock}L`);
  }

  const previousBalance = card.balance || 0;
  const isMaster = card.cardType === 'MASTER_ATTENDANT';

  // 4. Verify Balance for Customer Cards
  if (!isMaster) {
    if (previousBalance < amountToCharge) {
      throw new Error(
        `Insufficient Card Balance! Card balance: KES ${previousBalance}, Selected amount: KES ${amountToCharge}. Please top up card.`
      );
    }
  }

  // 5. Deduct Balance & Create Transaction
  const balanceDelta = isMaster ? 0 : -amountToCharge;
  const updatedCard = await db.updateRfidCardBalance(cleanUid, balanceDelta, litres);
  const newBalance = updatedCard ? updatedCard.balance : (previousBalance + balanceDelta);

  const transactionId = `RFID-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`;

  const newTx = await db.createTransaction({
    transactionId,
    machineId,
    phoneNumber: card.customerPhone || '254700000000',
    amount: amountToCharge,
    paymentMethod: isMaster ? 'CASH_ATTENDANT' : 'RFID_CASH',
    rfidCardUid: cleanUid,
    status: 'PAID',
    mlDispensed: targetMilliliters,
    dispensePin: 'RFID',
    pinExpiresAt: new Date(Date.now() + 60 * 1000),
    isPinRedeemed: true,
    dispensedVia: 'RFID_TAP',
    tenantId: machine.tenantId,
    createdAt: new Date().toISOString()
  });

  // 6. Actuate Machine Dispenser via MQTT Solenoid Pulse
  sendDispenseCommand(machineId, transactionId, targetMilliliters);

  // 7. Log Operation
  await db.createLog({
    type: 'MACHINE',
    severity: 'INFO',
    message: `RFID TAP [${card.cardNumber || cleanUid}] (${card.cardType}): Dispensed ${litres}L (KES ${amountToCharge}) at ${machine.name || machineId}. Balance: KES ${newBalance}`,
    machineId,
    transactionId,
    tenantId: machine.tenantId
  });

  // 8. Award Loyalty Points for Customer Card
  if (!isMaster && card.customerPhone && card.customerPhone !== '254700000000') {
    try {
      await awardPointsForPurchase(
        card.customerPhone,
        amountToCharge,
        transactionId,
        litres * 1000,
        machine.tenantId
      );
    } catch (loyaltyErr: any) {
      console.warn('RFID Loyalty points award warning:', loyaltyErr.message);
    }

    // 9. Send WhatsApp Instant Tap Notification
    try {
      const waMsg = `🥛 *Korapay Instant Milk Tap Confirmed!*\n\n` +
        `Hello ${card.customerName || 'Valued Customer'}!\n` +
        `• Card: *${card.cardNumber || cleanUid}*\n` +
        `• Station: *${machine.name}* (${machine.location})\n` +
        `• Dispensed: *${litres}L Fresh Cold Milk*\n` +
        `• Charged: *KES ${amountToCharge}*\n` +
        `💳 *Remaining Card Balance: KES ${newBalance}*\n\n` +
        `Hold your bottle under the nozzle until the solenoid stops. Thank you for tapping with Korapay! ⭐`;
      await sendWhatsAppMessage(card.customerPhone, waMsg, 'customer', 'rfid_tap');
    } catch (waErr: any) {
      console.warn('RFID WhatsApp notification warning:', waErr.message);
    }
  }

  // 10. Broadcast Realtime Updates
  wsManager.broadcast({
    type: 'RFID_TAP_COMPLETED',
    data: {
      transactionId,
      cardUid: cleanUid,
      cardNumber: card.cardNumber,
      cardType: card.cardType,
      customerName: card.customerName,
      previousBalance,
      newBalance,
      amountCharged: amountToCharge,
      litresDispensed: litres,
      machineId,
      machineName: machine.name
    }
  });

  wsManager.broadcast({
    type: 'TRANSACTION_CREATED',
    data: newTx
  });

  return {
    success: true,
    message: isMaster 
      ? `Master Cash Attendant Card tapped. Dispensing ${litres}L for walk-in cash customer.` 
      : `RFID Card tapped successfully! Dispensing ${litres}L. Remaining balance: KES ${newBalance}.`,
    transactionId,
    cardUid: cleanUid,
    cardNumber: card.cardNumber,
    cardType: card.cardType,
    customerName: card.customerName,
    customerPhone: card.customerPhone,
    previousBalance,
    newBalance,
    amountCharged: amountToCharge,
    litresDispensed: litres,
    mlDispensed: targetMilliliters,
    machineId,
    machineName: machine.name
  };
}

/**
 * Top up an RFID Card with Cash (or M-Pesa over the counter)
 */
export async function topUpRfidCardWithCash(
  cardUid: string,
  amount: number,
  performedBy: string = 'Attendant',
  paymentMethod: 'CASH' | 'MPESA' = 'CASH',
  notes: string = ''
) {
  const cleanUid = String(cardUid).trim().toUpperCase();
  const card = await db.getRfidCardByUid(cleanUid);
  if (!card) {
    throw new Error(`RFID Card [${cleanUid}] not found.`);
  }

  const numAmount = Math.max(1, Number(amount));
  const updated = await db.updateRfidCardBalance(cleanUid, numAmount, 0);
  const log = await db.createRfidTopUpLog({
    cardUid: cleanUid,
    amount: numAmount,
    paymentMethod,
    performedBy,
    tenantId: card.tenantId,
    notes
  });

  await db.createLog({
    type: 'PAYMENT',
    severity: 'INFO',
    message: `RFID Card [${card.cardNumber || cleanUid}] topped up with KES ${numAmount} (${paymentMethod}) by ${performedBy}. New Balance: KES ${updated?.balance}`,
    tenantId: card.tenantId
  });

  // Notify customer via WhatsApp if phone number is attached
  if (card.customerPhone && card.customerPhone !== '254700000000') {
    try {
      const msg = `💳 *Korapay RFID Card Recharge Successful!*\n\n` +
        `Hello ${card.customerName || 'Customer'}!\n` +
        `• Card: *${card.cardNumber || cleanUid}*\n` +
        `• Top-Up Amount: *KES ${numAmount}* (${paymentMethod})\n` +
        `• Received by: *${performedBy}*\n` +
        `💰 *New Card Balance: KES ${updated?.balance}*\n\n` +
        `You can now tap your card directly at any Korapay milk ATM to dispense milk instantly!`;
      await sendWhatsAppMessage(card.customerPhone, msg, 'customer', 'card_recharge');
    } catch (waErr: any) {
      console.warn('Recharge WhatsApp alert error:', waErr.message);
    }
  }

  wsManager.broadcast({
    type: 'RFID_CARD_UPDATED',
    data: updated
  });

  return {
    success: true,
    card: updated,
    topUpLog: log
  };
}

/**
 * Customer Self-Service M-Pesa Top-up (No attendant required)
 * Allows customers to recharge their RFID card directly from their phone via M-Pesa.
 */
export async function customerSelfTopUpRfidCard({
  cardIdentifier,
  phoneNumber,
  amount
}: {
  cardIdentifier: string;
  phoneNumber?: string;
  amount: number;
}) {
  const cleanId = String(cardIdentifier || '').trim().toUpperCase();
  const allCards = await db.getRfidCards();

  const card = allCards.find((c: any) =>
    c.cardUid.toUpperCase() === cleanId ||
    (c.cardNumber && c.cardNumber.toUpperCase() === cleanId)
  );

  if (!card) {
    throw new Error(`RFID Card [${cleanId}] not found. Please verify your Card Number (e.g. KORA-8842) or Tag UID.`);
  }

  if (card.cardType === 'MASTER_ATTENDANT') {
    throw new Error('Master Attendant cards cannot be topped up by customer self-service.');
  }

  const cleanPhone = (phoneNumber || card.customerPhone || '').trim().replace('+', '');
  if (!cleanPhone || cleanPhone === '254700000000') {
    throw new Error('A valid Safaricom M-Pesa phone number is required to initiate payment.');
  }

  const numAmount = Math.round(Number(amount));
  if (!Number.isFinite(numAmount) || numAmount < 10 || numAmount > 50000) {
    throw new Error('Top-up amount must be between KES 10 and KES 50,000.');
  }

  const { initiateRfidCardTopUpStk } = await import('./mpesa.js');
  const stkResult = await initiateRfidCardTopUpStk(card.cardUid, card.tenantId, cleanPhone, numAmount);

  return {
    success: true,
    status: 'PENDING',
    message: `M-Pesa STK prompt sent to +${cleanPhone} for KES ${numAmount}. Your card (${card.cardNumber || card.cardUid}) will be credited once payment is confirmed.`,
    topUpId: stkResult.topUpId,
    checkoutRequestId: stkResult.checkoutRequestId,
    card: {
      cardUid: card.cardUid,
      cardNumber: card.cardNumber,
      balance: card.balance
    }
  };
}
