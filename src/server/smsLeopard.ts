import { db } from './db.js';

export interface SmsLeopardSendResult {
  success: boolean;
  messageId?: string;
  error?: string;
  provider: 'sms_leopard' | 'simulated';
}

/**
 * Sends SMS via SMS Leopard API (https://api.smsleopard.com/v1/sms/send)
 * Falls back to simulation log if credentials are not yet configured in .env or Settings
 */
export async function sendSmsLeopard(
  recipientPhone: string,
  messageText: string
): Promise<SmsLeopardSendResult> {
  const cleanPhone = recipientPhone.replace(/[^0-9]/g, '');
  const apiKey = process.env.SMS_LEOPARD_API_KEY || '';
  const apiSecret = process.env.SMS_LEOPARD_API_SECRET || '';
  const senderId = process.env.SMS_LEOPARD_SENDER_ID || 'KORAPAY';

  // If real SMS Leopard credentials are provided
  if (apiKey && apiSecret) {
    try {
      const basicAuth = Buffer.from(`${apiKey}:${apiSecret}`).toString('base64');
      
      const payload = {
        source: senderId,
        destination: cleanPhone.startsWith('+') ? cleanPhone : `+${cleanPhone}`,
        message: messageText
      };

      console.log(`🐆 Sending SMS via SMS Leopard to ${payload.destination}...`);
      
      const response = await fetch('https://api.smsleopard.com/v1/sms/send', {
        method: 'POST',
        headers: {
          'Authorization': `Basic ${basicAuth}`,
          'Content-Type': 'application/json',
          'Accept': 'application/json'
        },
        body: JSON.stringify(payload)
      });

      const responseData: any = await response.json().catch(() => ({}));

      if (!response.ok) {
        console.error('❌ SMS Leopard API Error:', responseData);
        return {
          success: false,
          provider: 'sms_leopard',
          error: responseData?.message || responseData?.error || `HTTP ${response.status}`
        };
      }

      console.log(`✅ SMS Leopard sent successfully to +${cleanPhone}:`, responseData);
      
      await db.createLog({
        type: 'SYSTEM',
        severity: 'INFO',
        message: `OTP SMS sent via SMS Leopard to +${cleanPhone}`
      });

      return {
        success: true,
        provider: 'sms_leopard',
        messageId: responseData?.id || responseData?.data?.id
      };
    } catch (err: any) {
      console.error('❌ Failed to call SMS Leopard API:', err.message);
      return {
        success: false,
        provider: 'sms_leopard',
        error: err.message
      };
    }
  }

  // Simulation mode when API credentials are not yet set
  console.log(`ℹ️ [SMS LEOPARD SIMULATION] SMS to +${cleanPhone}:`);
  console.log(`----------------------------------------`);
  console.log(messageText);
  console.log(`----------------------------------------`);

  await db.createLog({
    type: 'SYSTEM',
    severity: 'INFO',
    message: `[SMS LEOPARD SIMULATION] Sent OTP to +${cleanPhone}: "${messageText}"`
  });

  return {
    success: true,
    provider: 'simulated'
  };
}

/**
 * In-memory / DB tracked OTP storage with expiration
 */
interface PendingOtpRecord {
  phoneNumber: string;
  machineId: string;
  pointsToRedeem: number;
  litres: number;
  targetMl: number;
  otpCode: string;
  expiresAt: number; // timestamp ms
  attempts: number;
}

const pendingOtps = new Map<string, PendingOtpRecord>();

/**
 * Generate a 4-digit numeric OTP for points redemption
 */
export function generateOtpCode(): string {
  return Math.floor(1000 + Math.random() * 9000).toString();
}

/**
 * Creates and dispatches an OTP via SMS Leopard for points redemption
 */
export async function createAndSendPointsOtp(
  phoneNumber: string,
  machineId: string,
  pointsToRedeem: number,
  litres: number,
  targetMl: number
): Promise<{ success: boolean; error?: string; otpExpiresInSeconds: number }> {
  const cleanPhone = phoneNumber.replace(/[^0-9]/g, '');
  const otpCode = generateOtpCode();
  const validitySeconds = 300; // 5 minutes validity
  const expiresAt = Date.now() + validitySeconds * 1000;

  const key = `${cleanPhone}_${machineId}`;
  pendingOtps.set(key, {
    phoneNumber: cleanPhone,
    machineId,
    pointsToRedeem,
    litres,
    targetMl,
    otpCode,
    expiresAt,
    attempts: 0
  });

  const smsText = `Your Korapay Milk ATM verification code is: ${otpCode}. Enter this on the ATM keypad to redeem ${pointsToRedeem} points for ${litres}L of fresh milk. Valid for 5 minutes. Do not share.`;

  const smsResult = await sendSmsLeopard(cleanPhone, smsText);

  if (!smsResult.success && smsResult.provider === 'sms_leopard') {
    return {
      success: false,
      error: `SMS dispatch failed: ${smsResult.error}`,
      otpExpiresInSeconds: validitySeconds
    };
  }

  return {
    success: true,
    otpExpiresInSeconds: validitySeconds
  };
}

/**
 * Verifies the customer's entered OTP
 */
export function verifyPointsOtp(
  phoneNumber: string,
  machineId: string,
  enteredOtp: string
): { valid: boolean; error?: string; record?: PendingOtpRecord } {
  const cleanPhone = phoneNumber.replace(/[^0-9]/g, '');
  const key = `${cleanPhone}_${machineId}`;
  const record = pendingOtps.get(key);

  if (!record) {
    return { valid: false, error: 'No pending OTP verification request found. Please request redemption again.' };
  }

  if (Date.now() > record.expiresAt) {
    pendingOtps.delete(key);
    return { valid: false, error: 'OTP has expired. Please request redemption again.' };
  }

  record.attempts += 1;
  if (record.attempts > 4) {
    pendingOtps.delete(key);
    return { valid: false, error: 'Too many incorrect OTP attempts. Redemption blocked for security.' };
  }

  if (record.otpCode !== enteredOtp.trim()) {
    return { valid: false, error: 'Incorrect OTP. Please check your SMS and try again.' };
  }

  // OTP verified! Remove from pending
  pendingOtps.delete(key);
  return { valid: true, record };
}
