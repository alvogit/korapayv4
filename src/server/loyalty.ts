import { db } from './db.js';
import { wsManager } from './ws.js';

export interface FollowUpResult {
  totalDormantFound: number;
  followedUpCount: number;
  bonusPointsAwardedTotal: number;
  customersContacted: Array<{
    phoneNumber: string;
    name?: string;
    daysInactive: number;
    bonusPoints: number;
    newBalance: number;
    messageStatus: string;
  }>;
}

/**
 * Awards loyalty points to a customer following a successful transaction
 */
export async function awardPointsForPurchase(
  phoneNumber: string,
  amount: number,
  transactionId: string,
  mlDispensed: number = 0,
  tenantId?: string,
  firstName?: string
) {
  try {
    const cleanPhone = phoneNumber.replace(/[^0-9]/g, '');
    if (transactionId) {
      const existingLogs = await db.getLoyaltyLogs(cleanPhone, 50);
      const alreadyAwarded = existingLogs.some(
        (l: any) => l.transactionId === transactionId && l.type === 'EARN'
      );
      if (alreadyAwarded) {
        const currentCustomer = await db.getCustomerByPhone(cleanPhone);
        return {
          pointsEarned: 0,
          newBalance: currentCustomer?.pointsBalance || 0
        };
      }
    }

    const config = await db.getWhatsAppConfig();
    const rate = config.pointsPerKes || 0.1; // Default 1 pt per KES 10
    const pointsEarned = Math.max(1, Math.round(amount * rate));

    const existingCustomer = await db.getCustomerByPhone(cleanPhone);
    const litres = mlDispensed > 0 ? Number((mlDispensed / 1000).toFixed(2)) : Number((amount / 70).toFixed(2));

    const cleanFirst = (firstName || '').trim().split(' ')[0];
    const resolvedFirst = cleanFirst || existingCustomer?.firstName || '';
    const resolvedName = cleanFirst || existingCustomer?.name || (resolvedFirst ? resolvedFirst : `Customer +${cleanPhone.slice(-4)}`);

    const updatedCustomer = await db.upsertCustomer({
      phoneNumber: cleanPhone,
      name: resolvedName,
      firstName: resolvedFirst,
      totalSpent: (existingCustomer?.totalSpent || 0) + amount,
      totalLitres: Number(((existingCustomer?.totalLitres || 0) + litres).toFixed(2)),
      lastPurchaseDate: new Date(),
      tenantId: tenantId || existingCustomer?.tenantId || 'tenant_01'
    });

    const updatedWithPoints = await db.updateCustomerPoints(
      cleanPhone,
      pointsEarned,
      `Milk dispense purchase (${amount} KES, ~${litres}L)`,
      'EARN',
      transactionId
    );

    // Notify connected admin/operator dashboards via WebSockets in real time
    wsManager.broadcast({
      type: 'LOYALTY_UPDATED',
      data: {
        phoneNumber: cleanPhone,
        pointsEarned,
        newBalance: updatedWithPoints?.pointsBalance || pointsEarned,
        transactionId
      }
    });

    // Send WhatsApp notification receipt if possible
    try {
      const { sendWhatsAppMessage } = await import('./whatsapp.js');
      const text = `🥛 *Korapay Smart ATM Purchase Receipt*\n\n` +
        `✅ Amount: *KES ${amount}*\n` +
        `💧 Volume: *${litres} Litres*\n` +
        `🎉 Loyalty Points Earned: *+${pointsEarned} pts*\n` +
        `⭐ Current Loyalty Balance: *${updatedWithPoints?.pointsBalance} pts*\n` +
        `🔖 Receipt / TX: *${transactionId}*\n\n` +
        `_Thank you for refilling with Korapay! Reply *POINTS* or *BUY* anytime._`;

      await sendWhatsAppMessage(cleanPhone, text, 'customer', 'purchase_receipt');
    } catch (msgErr: any) {
      console.warn('Could not dispatch WhatsApp receipt:', msgErr?.message || msgErr);
    }

    return {
      pointsEarned,
      newBalance: updatedWithPoints?.pointsBalance || 0
    };
  } catch (err) {
    console.error('Failed to award loyalty points:', err);
    return null;
  }
}

/**
 * Redeems loyalty points for a cash discount
 */
export async function redeemPointsForDiscount(phoneNumber: string, pointsToRedeem: number) {
  const cleanPhone = phoneNumber.replace(/[^0-9]/g, '');
  const customer = await db.getCustomerByPhone(cleanPhone);
  if (!customer) {
    throw new Error('Customer account not found');
  }

  if ((customer.pointsBalance || 0) < pointsToRedeem) {
    throw new Error(`Insufficient points balance. Available: ${customer.pointsBalance || 0} pts`);
  }

  const config = await db.getWhatsAppConfig();
  const conversionRate = config.redemptionKesPerPoint || 1.0;
  const discountKes = Math.floor(pointsToRedeem * conversionRate);

  const updated = await db.updateCustomerPoints(
    cleanPhone,
    -pointsToRedeem,
    `Redeemed ${pointsToRedeem} points for KES ${discountKes} discount`,
    'REDEEM'
  );

  return {
    redeemedPoints: pointsToRedeem,
    discountKes,
    remainingBalance: updated?.pointsBalance || 0
  };
}

/**
 * Runs the Automated Win-Back Follow-up Engine for dormant customers
 * 1. Scans customers who haven't bought in `daysThreshold` days
 * 2. Credits them bonus loyalty points
 * 3. Sends a personalized WhatsApp re-engagement message
 */
export async function runDormantCustomerFollowUp(
  overrideThreshold?: number,
  overrideBonus?: number
): Promise<FollowUpResult> {
  const config = await db.getWhatsAppConfig();
  const thresholdDays = overrideThreshold || config.dormantDaysThreshold || 7;
  const bonusPoints = overrideBonus || config.dormantBonusPoints || 20;

  const dormantCustomers = await db.getDormantCustomers(thresholdDays);
  const now = Date.now();
  const SEVEN_DAYS_MS = 7 * 86400_000;

  const result: FollowUpResult = {
    totalDormantFound: dormantCustomers.length,
    followedUpCount: 0,
    bonusPointsAwardedTotal: 0,
    customersContacted: []
  };

  const { sendWhatsAppMessage } = await import('./whatsapp.js');

  for (const cust of dormantCustomers) {
    // Avoid re-messaging customers who received a follow-up in the last 7 days
    if (cust.lastFollowUpDate) {
      const lastFollowUpTime = new Date(cust.lastFollowUpDate).getTime();
      if (now - lastFollowUpTime < SEVEN_DAYS_MS) {
        continue;
      }
    }

    const daysInactive = cust.lastPurchaseDate 
      ? Math.floor((now - new Date(cust.lastPurchaseDate).getTime()) / 86400_000)
      : 30;

    // 1. Award win-back bonus points
    const updated = await db.updateCustomerPoints(
      cust.phoneNumber,
      bonusPoints,
      `Win-back bonus for ${daysInactive} days inactivity`,
      'BONUS_FOLLOWUP'
    );

    // 2. Mark follow-up timestamp
    await db.recordCustomerFollowUp(cust.phoneNumber);

    // 3. Dispatch real WhatsApp message
    const customerName = cust.name ? cust.name.split(' ')[0] : 'Valued Customer';
    const message = `Habari ${customerName}! 🥛\n\n` +
      `We noticed it's been *${daysInactive} days* since your last milk refill at Korapay.\n\n` +
      `We miss you! To welcome you back, we just gifted you *+${bonusPoints} FREE loyalty points*! 🎁\n` +
      `⭐ Your new points balance: *${updated?.pointsBalance || bonusPoints} pts* (KES ${(updated?.pointsBalance || bonusPoints) * (config.redemptionKesPerPoint || 1.0)} discount).\n\n` +
      `Reply *BUY* to order fresh milk, or reply *ATM* to find the nearest station! 📍`;

    let status = 'SENT';
    try {
      await sendWhatsAppMessage(cust.phoneNumber, message, 'customer', 'dormant_followup');
    } catch (err: any) {
      status = `FAILED: ${err.message}`;
    }

    result.followedUpCount++;
    result.bonusPointsAwardedTotal += bonusPoints;
    result.customersContacted.push({
      phoneNumber: cust.phoneNumber,
      name: cust.name,
      daysInactive,
      bonusPoints,
      newBalance: updated?.pointsBalance || bonusPoints,
      messageStatus: status
    });
  }

  // Broadcast campaign completion to frontend
  wsManager.broadcast({
    type: 'DORMANT_CAMPAIGN_COMPLETED',
    data: result
  });

  return result;
}

// Automatic scheduled retention runner (every 12 hours)
let scheduledRetentionTimer: NodeJS.Timeout | null = null;

export function initRetentionScheduler() {
  if (scheduledRetentionTimer) clearInterval(scheduledRetentionTimer);

  const TWELVE_HOURS_MS = 12 * 60 * 60 * 1000;
  scheduledRetentionTimer = setInterval(async () => {
    try {
      const { getDatabaseStatus } = await import('./db.js');
      if (!getDatabaseStatus().isMongoConnected) return;
      const config = await db.getWhatsAppConfig();
      if (config.autoFollowUpEnabled) {
        console.log('⏰ Running scheduled automated dormant customer follow-up check...');
        const res = await runDormantCustomerFollowUp();
        console.log(`✅ Retention follow-up completed. Contacted ${res.followedUpCount} dormant customers.`);
      }
    } catch (err) {
      console.error('Error in scheduled retention runner:', err);
    }
  }, TWELVE_HOURS_MS);

  console.log('✅ Automated Dormant Customer Retention Scheduler initialized (interval: 12h)');
}
