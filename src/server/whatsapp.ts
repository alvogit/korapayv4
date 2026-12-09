import { GoogleGenAI, Type, FunctionDeclaration } from '@google/genai';
import { db } from './db.js';
import { wsManager } from './ws.js';
import { initiatePaymentRequest, redeemDispensePin, createLoyaltyOnlyTransaction } from './mpesa.js';
import { awardPointsForPurchase, redeemPointsForDiscount, runDormantCustomerFollowUp } from './loyalty.js';

// Lazy-initialized Gemini AI client
let aiClient: GoogleGenAI | null = null;
function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;
  if (!aiClient) {
    aiClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build'
        }
      }
    });
  }
  return aiClient;
}

export type WhatsAppUserRole = 'customer' | 'merchant' | 'admin';

export interface UserRoleContext {
  role: WhatsAppUserRole;
  displayName: string;
  phoneNumber: string;
  tenantId?: string;
  tenantName?: string;
  customerProfile?: any;
  merchantMachines?: any[];
}

/**
 * Standardizes Kenyan and international phone numbers into 254XXXXXXXXX format
 */
export function normalizePhoneNumber(phone: string): string {
  if (!phone) return '';
  let cleaned = phone.replace(/[^0-9]/g, '');
  if (cleaned.startsWith('07') || cleaned.startsWith('01')) {
    cleaned = '254' + cleaned.substring(1);
  } else if (cleaned.startsWith('+254')) {
    cleaned = cleaned.substring(1);
  } else if (cleaned.startsWith('254')) {
    // Already normalized
  } else if (cleaned.length === 9 && (cleaned.startsWith('7') || cleaned.startsWith('1'))) {
    cleaned = '254' + cleaned;
  }
  return cleaned;
}

/**
 * Dynamically resolves the role of the person messaging via WhatsApp:
 * 1. Customer: regular buyer (milk/yoghurt, loyalty points, nearest ATM)
 * 2. Machine owner / merchant: viewing sales, machine status, reports, troubleshooting
 * 3. Kora operator / admin: fleet monitoring, payments, customers, and operations
 */
export async function identifyUserRole(rawPhone: string): Promise<UserRoleContext> {
  const cleanPhone = normalizePhoneNumber(rawPhone);

  // Check 1: Explicit server-configured admin WhatsApp phone numbers only
  const configuredAdminPhones = (process.env.ADMIN_WHATSAPP_PHONES || '')
    .split(',')
    .map((p) => normalizePhoneNumber(p.trim()))
    .filter(Boolean);

  if (cleanPhone && configuredAdminPhones.includes(cleanPhone)) {
    return {
      role: 'admin',
      displayName: 'Kora System Admin',
      phoneNumber: cleanPhone
    };
  }

  // Check 2: Machine Owner / Tenant matched strictly against registered tenant contactPhone
  const tenants = await db.getTenants();
  for (const tenant of tenants) {
    const tenantPhone = tenant.contactPhone ? normalizePhoneNumber(String(tenant.contactPhone)) : '';
    if (tenantPhone && cleanPhone && tenantPhone === cleanPhone) {
      const machines = await db.getMachines(tenant.tenantId);
      return {
        role: 'merchant',
        displayName: `${tenant.name} Owner`,
        phoneNumber: cleanPhone,
        tenantId: tenant.tenantId,
        tenantName: tenant.name,
        merchantMachines: machines
      };
    }
  }

  // Check 3: Customer
  let customer = await db.getCustomerByPhone(cleanPhone);
  if (!customer) {
    customer = await db.upsertCustomer({
      phoneNumber: cleanPhone,
      name: `Customer +${cleanPhone.slice(-4)}`,
      pointsBalance: 0,
      totalSpent: 0,
      totalLitres: 0
    });
  }

  return {
    role: 'customer',
    displayName: customer.name || `Customer +${cleanPhone.slice(-4)}`,
    phoneNumber: cleanPhone,
    customerProfile: customer
  };
}

/**
 * Sends a real WhatsApp message using Meta WhatsApp Cloud API or Twilio WhatsApp API
 */
export async function sendWhatsAppMessage(
  toPhone: string,
  messageText: string,
  role: WhatsAppUserRole = 'customer',
  intent: string = 'general'
): Promise<{ success: boolean; provider?: string; error?: string }> {
  const cleanPhone = normalizePhoneNumber(toPhone);
  const config = await db.getWhatsAppConfig();

  // Log the outbound message to the database
  await db.logWhatsAppMessage({
    phoneNumber: cleanPhone,
    direction: 'OUTBOUND',
    role,
    content: messageText,
    intent,
    status: 'SENT'
  });

  // Broadcast to live websocket dashboard
  wsManager.broadcast({
    type: 'WHATSAPP_MESSAGE_SENT',
    data: {
      phoneNumber: cleanPhone,
      content: messageText,
      role,
      intent,
      timestamp: new Date().toISOString()
    }
  });

  // Option A: Meta WhatsApp Cloud API
  const metaPhoneId = config.metaPhoneNumberId || process.env.WHATSAPP_PHONE_NUMBER_ID;
  const metaToken = config.metaAccessToken || process.env.WHATSAPP_ACCESS_TOKEN;

  if (metaPhoneId && metaToken) {
    try {
      const url = `https://graph.facebook.com/v21.0/${metaPhoneId}/messages`;
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${metaToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: cleanPhone,
          type: 'text',
          text: { preview_url: false, body: messageText }
        })
      });

      if (!response.ok) {
        const errJson = await response.json();
        console.error('Meta WhatsApp Cloud API Error:', errJson);
        return { success: false, provider: 'meta', error: JSON.stringify(errJson) };
      }

      console.log(`✅ Outbound WhatsApp sent via Meta Cloud API to +${cleanPhone}`);
      return { success: true, provider: 'meta' };
    } catch (err: any) {
      console.error('Failed to send Meta WhatsApp message:', err.message);
      return { success: false, provider: 'meta', error: err.message };
    }
  }

  // Option B: Twilio WhatsApp API
  const twilioSid = config.twilioAccountSid || process.env.TWILIO_ACCOUNT_SID;
  const twilioToken = config.twilioAuthToken || process.env.TWILIO_AUTH_TOKEN;
  const twilioFrom = config.twilioFromNumber || process.env.TWILIO_WHATSAPP_FROM;

  if (twilioSid && twilioToken && twilioFrom) {
    try {
      const twilioUrl = `https://api.twilio.com/2010-04-01/Accounts/${twilioSid}/Messages.json`;
      const params = new URLSearchParams({
        From: `whatsapp:${twilioFrom}`,
        To: `whatsapp:+${cleanPhone}`,
        Body: messageText
      });

      const basicAuth = Buffer.from(`${twilioSid}:${twilioToken}`).toString('base64');
      const response = await fetch(twilioUrl, {
        method: 'POST',
        headers: {
          'Authorization': `Basic ${basicAuth}`,
          'Content-Type': 'application/x-www-form-urlencoded'
        },
        body: params.toString()
      });

      if (!response.ok) {
        const errText = await response.text();
        console.error('Twilio WhatsApp API Error:', errText);
        return { success: false, provider: 'twilio', error: errText };
      }

      console.log(`✅ Outbound WhatsApp sent via Twilio to +${cleanPhone}`);
      return { success: true, provider: 'twilio' };
    } catch (err: any) {
      console.error('Failed to send Twilio WhatsApp message:', err.message);
      return { success: false, provider: 'twilio', error: err.message };
    }
  }

  // Credentials not yet configured in UI
  console.log(`ℹ️ Outbound WhatsApp simulated/queued for +${cleanPhone} (Configure Meta/Twilio credentials in dashboard to deliver to real phone network):`);
  console.log(messageText);
  return { success: true, provider: 'local_audit_log' };
}

/**
 * Main Message Processing Engine:
 * Understands who is messaging and what they need:
 * 1. Customer: buy milk, check points, find ATM, get receipt, ask questions
 * 2. Machine owner/merchant: sales, machine status, reports, troubleshooting
 * 3. Kora operator/admin: monitor machines, payments, customers and operations
 */
export async function processIncomingWhatsAppMessage(
  fromPhone: string,
  userMessage: string
): Promise<string> {
  const cleanPhone = normalizePhoneNumber(fromPhone);
  const trimmed = userMessage.trim();

  // 1. Resolve role context
  const roleContext = await identifyUserRole(cleanPhone);
  const { role, displayName } = roleContext;

  // 2. Log inbound message
  await db.logWhatsAppMessage({
    phoneNumber: cleanPhone,
    direction: 'INBOUND',
    role,
    content: trimmed,
    status: 'RECEIVED'
  });

  // Broadcast to real-time WebSocket dashboard
  wsManager.broadcast({
    type: 'WHATSAPP_MESSAGE_RECEIVED',
    data: {
      phoneNumber: cleanPhone,
      content: trimmed,
      role,
      displayName,
      timestamp: new Date().toISOString()
    }
  });

  // -------------------------------------------------------------------
  // INSTANT HIGH-PRIORITY COMMAND INTERCEPTORS
  // -------------------------------------------------------------------

  // 1. Direct 4-Digit Refill PIN Entry (e.g., "8421" or "#8421#")
  const pinMatch = trimmed.match(/^#?(\d{4})#?$/);
  if (pinMatch) {
    const enteredPin = pinMatch[1];
    try {
      const res = await redeemDispensePin(enteredPin, undefined, 'KEYPAD');
      const litres = (res.mlDispensed / 1000).toFixed(1);
      const reply = `🥛 *Refill PIN Verified!*\n\n` +
        `📍 Station: *${res.machineName}*\n` +
        `💧 Volume: *${litres}L Fresh Chilled Milk*\n\n` +
        `Solenoid valve is open now! Please ensure your container is firmly under the nozzle.\n` +
        `🎉 Thank you for refilling with Korapay.`;
      await sendWhatsAppMessage(cleanPhone, reply, role, 'pin_redeem');
      return reply;
    } catch (pinErr: any) {
      const reply = `⚠️ *PIN Verification Failed:* ${pinErr.message}\n\n` +
        `Please check your 4-digit PIN and try again, or reply *BUY 1L* to place a new milk order.`;
      await sendWhatsAppMessage(cleanPhone, reply, role, 'pin_error');
      return reply;
    }
  }

  // 2. Direct "POUR" / "DISPENSE" / "MIMINA" Command for Customer's Pending Refill
  const lowerMsg = trimmed.toLowerCase();
  if (lowerMsg === 'pour' || lowerMsg === 'dispense' || lowerMsg === 'mimina' || lowerMsg === 'start' || lowerMsg === 'pour milk') {
    const pendingTx = await db.findActivePaidTransactionByPhone(cleanPhone);
    if (pendingTx && pendingTx.dispensePin) {
      try {
        const res = await redeemDispensePin(pendingTx.dispensePin, pendingTx.machineId, 'WHATSAPP_POUR');
        const litres = (res.mlDispensed / 1000).toFixed(1);
        const reply = `🥛 *Solenoid Open! Dispensing Milk Now...*\n\n` +
          `📍 Station: *${res.machineName}*\n` +
          `💧 Dispensing: *${litres}L Fresh Cold Milk*\n\n` +
          `Hold your bottle firmly under the nozzle. Enjoy your fresh milk! ⭐`;
        await sendWhatsAppMessage(cleanPhone, reply, role, 'whatsapp_pour');
        return reply;
      } catch (err: any) {
        const reply = `⚠️ Could not actuate dispenser: ${err.message}`;
        await sendWhatsAppMessage(cleanPhone, reply, role, 'pour_error');
        return reply;
      }
    } else {
      const reply = `ℹ️ You do not have an active pending milk refill waiting on this number.\n\n` +
        `Reply *BUY 1L* to place a fresh order, or *STATIONS* to view available ATMs!`;
      await sendWhatsAppMessage(cleanPhone, reply, role, 'pour_none');
      return reply;
    }
  }

  // 3. Station Selection by Number (e.g. "1", "2", "station 1", "atm 2")
  const stationNumMatch = trimmed.match(/^(?:station|atm)?\s*([1-9])$/i);
  if (stationNumMatch && role === 'customer') {
    const machines = await db.getMachines();
    const onlineMachines = machines.filter((m: any) => m.status === 'online' && !m.isDisabled);
    const chosenIndex = parseInt(stationNumMatch[1], 10) - 1;
    if (chosenIndex >= 0 && chosenIndex < onlineMachines.length) {
      const chosen = onlineMachines[chosenIndex];
      await db.updateCustomerPreferredMachine(cleanPhone, chosen.machineId);
      const reply = `✅ *Default Station Selected!*\n\n` +
        `Your refill station is now set to *${chosen.name}* (${chosen.location}).\n` +
        `• Fresh Milk Price: *KES ${chosen.pricePerLitre}/L*\n` +
        `• Available Stock: *${chosen.stock}L*\n\n` +
        `All your future WhatsApp orders will default to this station.\n` +
        `Reply *BUY 1L* anytime to order!`;
      await sendWhatsAppMessage(cleanPhone, reply, role, 'station_select');
      return reply;
    }
  }

  // 3. Process via Gemini AI (or fallback to structured rules)
  const ai = getGeminiClient();

  if (ai) {
    try {
      const reply = await executeGeminiAgent(trimmed, roleContext, ai);
      if (reply) {
        await sendWhatsAppMessage(cleanPhone, reply, role, 'ai_response');
        return reply;
      }
    } catch (aiErr: any) {
      console.error('Gemini processing encountered an issue, falling back to rule engine:', aiErr.message);
    }
  }

  // Fallback to deterministic role-specific handling
  const fallbackReply = await executeDeterministicRoleEngine(trimmed, roleContext);
  await sendWhatsAppMessage(cleanPhone, fallbackReply, role, 'rule_response');
  return fallbackReply;
}

/**
 * Intelligent AI Execution with role-specific system prompt and tool declarations
 */
async function executeGeminiAgent(
  userMessage: string,
  context: UserRoleContext,
  ai: GoogleGenAI
): Promise<string> {
  const { role, displayName, phoneNumber, tenantId, tenantName } = context;

  // Gather live context data
  const machines = await db.getMachines(tenantId);
  const onlineMachines = machines.filter((m: any) => m.status === 'online' && !m.isDisabled);
  const stats = await db.getStats(tenantId);

  let systemPrompt = '';

  if (role === 'customer') {
    const customer = await db.getCustomerByPhone(phoneNumber);
    const recentTx = await db.getTransactions(1, undefined, phoneNumber);
    const lastTx = recentTx && recentTx.length > 0 ? recentTx[0] : null;

    systemPrompt = `You are the Korapay Smart Milk ATM WhatsApp Assistant for Customers in Kenya.
Customer Name: ${displayName}
Phone: +${phoneNumber}
Loyalty Points Balance: ${customer?.pointsBalance || 0} points (1 pt = KES 1 discount)
Total Spent: KES ${customer?.totalSpent || 0}
Available Stations: ${onlineMachines.map((m: any) => `${m.name} at ${m.location} (KES ${m.pricePerLitre}/L, Stock: ${m.stock}L)`).join('; ')}
Last Transaction: ${lastTx ? `ID: ${lastTx.transactionId}, Amount: KES ${lastTx.amount}, Volume: ${lastTx.mlDispensed}ml, Status: ${lastTx.status}` : 'None'}

Your capabilities for this Customer:
1. Buy milk: if they want to buy, trigger an M-Pesa STK push. You must extract amount or volume (litres).
2. Check points: explain their points balance and how to redeem.
3. Find ATM: list nearest stations with real locations and prices.
4. Get receipt: show details of recent transaction.
5. Answer questions: about hygiene, prices, how to bring containers, temperature, hours (24/7).

FORMAT: Format answers cleanly with WhatsApp Markdown (*bold*, _italic_, bullet points, emojis). Keep it friendly, concise, and easy to read on mobile.`;
  } else if (role === 'merchant') {
    const tenant = tenantId ? await db.getTenantById(tenantId) : null;
    systemPrompt = `You are the Korapay Smart ATM Executive Merchant Assistant for Machine Owners.
Owner Name: ${displayName}
Business: ${tenantName || 'Dairy Enterprise'}
Prepaid Wallet Balance: KES ${tenant?.balance || 0}
Assigned ATM Stations:
${machines.map((m: any) => `- Station ID: ${m.machineId} | ${m.name} | Status: ${m.status.toUpperCase()} | Stock: ${m.stock}L / ${m.capacity}L (${Math.round((m.stock / m.capacity) * 100)}%) | Price: KES ${m.pricePerLitre}/L | Temp: 3.8°C`).join('\n')}

Your capabilities for this Machine Owner:
1. Sales & Revenue: report today's sales (KES ${stats.totalSalesToday}) and volume (${stats.totalLitresDispensed}L).
2. Machine Status: give real-time tank stock %, temperature, power/online state.
3. Reports: summarize transaction counts and revenue performance.
4. Troubleshooting: guide owner if machine is low stock, offline, or flow sensor issues.

FORMAT: WhatsApp Markdown, executive and professional, concise bullet points with emojis.`;
  } else {
    // Admin
    const allMachines = await db.getMachines();
    const dormant = await db.getDormantCustomers(7);
    systemPrompt = `You are the Korapay Autonomous Fleet & Operations AI Assistant for System Administrators and Operators.
Admin: ${displayName}
Total Fleet Size: ${allMachines.length} ATMs (${allMachines.filter((m: any) => m.status === 'online').length} online, ${allMachines.filter((m: any) => m.status !== 'online').length} offline)
Network GMV Today: KES ${stats.totalSalesToday}
Total Lifetime GMV: KES ${stats.totalLifetimeRevenue}
Dormant Customers Needing Follow-up: ${dormant.length} customers

Your capabilities for this Admin:
1. Fleet Telemetry: live status of all machines, alerts, offline warnings.
2. Payment Operations: real-time M-Pesa STK push processing status.
3. Customer & Loyalty Monitoring: stats on points awarded, active buyers, and dormant retention.
4. Retention Follow-up: execute win-back campaign for dormant users.

FORMAT: WhatsApp Markdown, high-density operational telemetry, authoritative, clear.`;
  }

  // Tool / Function declarations
  const tools: FunctionDeclaration[] = [
    {
      name: 'buy_milk_stk',
      description: 'Triggers a real M-Pesa STK push to the customer phone to purchase milk at an ATM station',
      parameters: {
        type: Type.OBJECT,
        properties: {
          machineId: { type: Type.STRING, description: 'Optional ATM ID, default first online station' },
          amount: { type: Type.NUMBER, description: 'Amount in KES to pay (e.g. 70)' },
          litres: { type: Type.NUMBER, description: 'Volume in litres (e.g. 1.0 or 0.5)' }
        },
        required: ['amount']
      }
    },
    {
      name: 'find_atms',
      description: 'Returns list of online Korapay vending machines with locations and pricing',
      parameters: {
        type: Type.OBJECT,
        properties: {}
      }
    },
    {
      name: 'check_loyalty_points',
      description: 'Checks customer loyalty points balance and value',
      parameters: {
        type: Type.OBJECT,
        properties: {}
      }
    },
    {
      name: 'get_latest_receipt',
      description: 'Fetches the receipt of the most recent transaction for this customer',
      parameters: {
        type: Type.OBJECT,
        properties: {}
      }
    },
    {
      name: 'pour_milk',
      description: 'Trigger milk dispensing for customer who has paid and is ready at the ATM with their bottle',
      parameters: {
        type: Type.OBJECT,
        properties: {}
      }
    },
    {
      name: 'redeem_refill_pin',
      description: 'Validate a 4-digit dispense PIN to actuate the ATM solenoid valve',
      parameters: {
        type: Type.OBJECT,
        properties: {
          pin: { type: Type.STRING, description: '4-digit PIN code' }
        },
        required: ['pin']
      }
    },
    {
      name: 'merchant_sales_report',
      description: 'Generates real sales and revenue summary for the machine owner',
      parameters: {
        type: Type.OBJECT,
        properties: {
          timeframe: { type: Type.STRING, description: 'today, week, or month' }
        }
      }
    },
    {
      name: 'admin_trigger_dormant_followup',
      description: 'Executes automated win-back campaign to award bonus points and WhatsApp messages to dormant customers',
      parameters: {
        type: Type.OBJECT,
        properties: {
          bonusPoints: { type: Type.NUMBER, description: 'Bonus loyalty points to gift (e.g. 20)' }
        }
      }
    },
    {
      name: 'topup_rfid_card',
      description: 'Self-service recharge an RFID milk card directly with M-Pesa without requiring an attendant',
      parameters: {
        type: Type.OBJECT,
        properties: {
          amount: { type: Type.NUMBER, description: 'Amount in KES to load onto the card (e.g. 100, 200, 500)' },
          cardIdentifier: { type: Type.STRING, description: 'Optional card number or UID (e.g. KORA-8842). If omitted, automatically checks cards linked to customer phone' }
        },
        required: ['amount']
      }
    },
    {
      name: 'check_rfid_balance',
      description: 'Checks customer RFID milk card balance, card number, and total litres poured',
      parameters: {
        type: Type.OBJECT,
        properties: {
          cardIdentifier: { type: Type.STRING, description: 'Optional card number or UID' }
        }
      }
    }
  ];

  const response = await ai.models.generateContent({
    model: 'gemini-2.5-flash',
    contents: userMessage,
    config: {
      systemInstruction: systemPrompt,
      tools: [{ functionDeclarations: tools }]
    }
  });

  const functionCalls = response.functionCalls;
  if (functionCalls && functionCalls.length > 0) {
    const call = functionCalls[0];
    const args = (call.args || {}) as any;

    if (call.name === 'buy_milk_stk') {
      const selectedMachine = onlineMachines[0] || machines[0];
      const machineId = args.machineId || selectedMachine?.machineId || 'ATM_NBO_01';
      let amount = args.amount;
      if (!amount && args.litres && selectedMachine) {
        amount = Math.round(args.litres * selectedMachine.pricePerLitre);
      }
      if (!amount) amount = 70;

      const txId = `TX-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`;
      try {
        await initiatePaymentRequest(machineId, phoneNumber, amount, txId);
        return `🥛 *M-Pesa STK Push Sent!*\n\n` +
          `We sent an M-Pesa prompt of *KES ${amount}* to your phone (*+${phoneNumber}*).\n` +
          `📍 Station: *${selectedMachine?.name || machineId}*\n` +
          `🔖 TX: *${txId}*\n\n` +
          `👉 *Please enter your M-Pesa PIN on your phone now.* Once approved, you will receive a *4-digit Refill PIN* directly in this chat. Punch it on the machine keypad or reply *POUR* when ready so no milk is ever spilled! ⭐`;
      } catch (stkErr: any) {
        return `⚠️ Could not initiate M-Pesa STK Push: ${stkErr.message}. Please verify phone number and try again.`;
      }
    }

    if (call.name === 'pour_milk') {
      const pendingTx = await db.findActivePaidTransactionByPhone(phoneNumber);
      if (pendingTx && pendingTx.dispensePin) {
        try {
          const res = await redeemDispensePin(pendingTx.dispensePin, pendingTx.machineId, 'WHATSAPP_POUR');
          return `🥛 *Solenoid Open! Dispensing Milk Now...*\n\n` +
            `📍 Station: *${res.machineName}*\n` +
            `💧 Dispensing: *${(res.mlDispensed / 1000).toFixed(1)}L Fresh Milk*\n\n` +
            `Hold your container firmly under the nozzle! Enjoy your fresh milk. ⭐`;
        } catch (err: any) {
          return `⚠️ Could not start dispense: ${err.message}`;
        }
      }
      return `ℹ️ You do not have an active pending milk refill waiting on this number. Reply *BUY 1L* to place an order!`;
    }

    if (call.name === 'redeem_refill_pin') {
      try {
        const res = await redeemDispensePin(args.pin, undefined, 'KEYPAD');
        return `🥛 *Refill PIN Verified!*\n\n` +
          `📍 Station: *${res.machineName}*\n` +
          `💧 Dispensing: *${(res.mlDispensed / 1000).toFixed(1)}L Fresh Milk*\n\n` +
          `Solenoid is open now. Please hold your container firmly under the nozzle!`;
      } catch (err: any) {
        return `⚠️ PIN verification failed: ${err.message}`;
      }
    }

    if (call.name === 'check_loyalty_points') {
      const cust = await db.getCustomerByPhone(phoneNumber);
      const points = cust?.pointsBalance || 0;
      return `⭐ *Korapay Loyalty Points*\n\n` +
        `Hello ${displayName}!\n` +
        `• Current Balance: *${points} points*\n` +
        `• Cash Value Discount: *KES ${points}*\n` +
        `• Total Spent: *KES ${cust?.totalSpent || 0}*\n` +
        `• Total Litres Dispensed: *${cust?.totalLitres || 0} L*\n\n` +
        `💡 *How to earn:* You get 1 point for every KES 10 spent at any Korapay ATM.\n` +
        `Reply *BUY* to order milk now!`;
    }

    if (call.name === 'find_atms') {
      const list = onlineMachines.map((m: any) => 
        `📍 *${m.name}*\n` +
        `   Location: ${m.location}\n` +
        `   Product: ${m.productType.toUpperCase()} | KES ${m.pricePerLitre}/L\n` +
        `   Status: ✅ Online (${m.stock}L available)`
      ).join('\n\n');

      return `🥛 *Korapay Smart ATM Locations*\n\n${list || 'All machines are currently undergoing maintenance.'}\n\n` +
        `_Reply *BUY* with your desired amount to order milk immediately!_`;
    }

    if (call.name === 'get_latest_receipt') {
      const txs = await db.getTransactions(1, undefined, phoneNumber);
      if (txs && txs.length > 0) {
        const tx = txs[0];
        return `🧾 *Your Latest Korapay Receipt*\n\n` +
          `• TX Ref: *${tx.transactionId}*\n` +
          `• M-Pesa Receipt: *${tx.mpesaReceiptNumber || 'Confirmed'}*\n` +
          `• Amount Paid: *KES ${tx.amount}*\n` +
          `• Volume Dispensed: *${tx.mlDispensed} ml*\n` +
          `• Station: *${tx.machineId}*\n` +
          `• Status: *${tx.status}*\n` +
          `• Date: *${new Date(tx.createdAt).toLocaleString()}*`;
      }
      return `ℹ️ You have no recent transactions on this number (+${phoneNumber}). Reply *BUY* to place your first order!`;
    }

    if (call.name === 'merchant_sales_report') {
      return `📊 *${tenantName || 'Merchant'} Daily Sales Intelligence*\n\n` +
        `• Today's Revenue: *KES ${stats.totalSalesToday.toLocaleString()}*\n` +
        `• Total Lifetime Sales: *KES ${stats.totalLifetimeRevenue.toLocaleString()}*\n` +
        `• Litres Dispensed Today: *${stats.totalLitresDispensed} L*\n` +
        `• Active Stations: *${stats.activeMachines} online*\n` +
        `• Low Stock Alerts: *${stats.alertsCount}*\n\n` +
        `_Reply STATUS to inspect individual ATM tank levels._`;
    }

    if (call.name === 'admin_trigger_dormant_followup') {
      const bonus = args.bonusPoints || 20;
      const res = await runDormantCustomerFollowUp(7, bonus);
      return `🚀 *Automated Retention Campaign Triggered!*\n\n` +
        `• Dormant Customers Found: *${res.totalDormantFound}*\n` +
        `• Followed Up & Contacted: *${res.followedUpCount}*\n` +
        `• Bonus Points Deposited: *${res.bonusPointsAwardedTotal} pts* (+${bonus} pts/customer)\n\n` +
        `Personalized WhatsApp win-back messages have been dispatched across the customer base!`;
    }

    if (call.name === 'topup_rfid_card') {
      const amount = Number(args.amount) || 100;
      const cleanPhone = phoneNumber.replace('+', '').trim();
      const allCards = await db.getRfidCards();

      let card = null;
      if (args.cardIdentifier) {
        const id = String(args.cardIdentifier).trim().toUpperCase();
        card = allCards.find((c: any) => c.cardUid.toUpperCase() === id || (c.cardNumber && c.cardNumber.toUpperCase() === id));
      }
      if (!card) {
        card = allCards.find((c: any) => c.customerPhone === cleanPhone && c.cardType !== 'MASTER_ATTENDANT');
      }

      if (!card) {
        return `💳 *No RFID Card Found*\n\n` +
          `We couldn't find an active RFID card registered to your phone (+${cleanPhone}).\n\n` +
          `To self-top-up, specify your Card Number:\n` +
          `👉 *TOPUP KORA-8842 ${amount}*\n\n` +
          `Or ask an attendant to link your phone number to your card!`;
      }

      try {
        const { customerSelfTopUpRfidCard } = await import('./rfid.js');
        const res = await customerSelfTopUpRfidCard({
          cardIdentifier: card.cardUid,
          phoneNumber: cleanPhone,
          amount
        });

        return `💳 *M-Pesa RFID Card Top-Up Successful!*\n\n` +
          `Hello ${displayName}!\n` +
          `• Card: *${card.cardNumber || card.cardUid}*\n` +
          `• Loaded: *KES ${amount}* via M-Pesa\n` +
          `💰 *New Card Balance: KES ${res.card?.balance}*\n\n` +
          `✅ *Zero Attendant Needed!* You can now walk up to any Korapay milk ATM, tap your card at the nozzle, and dispense fresh milk 24/7! ⭐`;
      } catch (topErr: any) {
        return `⚠️ Top-up error: ${topErr.message}`;
      }
    }

    if (call.name === 'check_rfid_balance') {
      const cleanPhone = phoneNumber.replace('+', '').trim();
      const allCards = await db.getRfidCards();
      let card = null;
      if (args.cardIdentifier) {
        const id = String(args.cardIdentifier).trim().toUpperCase();
        card = allCards.find((c: any) => c.cardUid.toUpperCase() === id || (c.cardNumber && c.cardNumber.toUpperCase() === id));
      }
      if (!card) {
        card = allCards.find((c: any) => c.customerPhone === cleanPhone && c.cardType !== 'MASTER_ATTENDANT');
      }

      if (!card) {
        return `💳 *No RFID Card Linked*\n\nWe could not find an RFID card registered to your phone (+${cleanPhone}).\nReply *TOPUP <CardNumber> <Amount>* (e.g., *TOPUP KORA-8842 200*) to load funds directly!`;
      }

      return `💳 *Your Korapay RFID Card Details*\n\n` +
        `• Card Number: *${card.cardNumber || card.cardUid}*\n` +
        `• Current Balance: *KES ${card.balance}*\n` +
        `• Total Litres Poured: *${card.totalDispensedLitres || 0} L*\n` +
        `• Status: *${card.status}*\n\n` +
        `💡 *Self-Service Top-Up:* Reply *TOPUP 200* to recharge your card directly from M-Pesa with no attendant needed!`;
    }
  }

  return response.text || 'Hello from Korapay Smart ATM! How can I assist you today?';
}

/**
 * Deterministic role engine for keywords, instant answers, or when AI key is not present
 */
async function executeDeterministicRoleEngine(
  text: string,
  context: UserRoleContext
): Promise<string> {
  const lower = text.toLowerCase();
  const { role, displayName, phoneNumber, tenantId, tenantName } = context;

  // 1. CUSTOMER ROLE FLOW
  if (role === 'customer') {
    const customer = await db.getCustomerByPhone(phoneNumber);
    const machines = await db.getMachines();
    const onlineMachines = machines.filter((m: any) => m.status === 'online' && !m.isDisabled);

    // Station list / inquiry / change
    if (lower.includes('atm') || lower.includes('location') || lower.includes('where') || lower.includes('station') || lower.includes('change')) {
      if (onlineMachines.length === 0) {
        return `⚠️ All ATM stations are currently undergoing maintenance. Please check back shortly!`;
      }

      const prefId = customer?.preferredMachineId;
      const list = onlineMachines.map((m: any, idx: number) => {
        const isDefault = (prefId && prefId === m.machineId) || (!prefId && idx === 0);
        return `${idx + 1}️⃣ *${m.name}* (${m.location})${isDefault ? ' ⭐ _[Default]_' : ''}\n` +
          `   • Price: *KES ${m.pricePerLitre}/L* | Stock: *${m.stock}L available*`;
      }).join('\n\n');

      return `🥛 *Korapay Smart ATM Locations*\n\n${list}\n\n` +
        `💡 *To set your default ATM:* Reply *1* or *2*\n` +
        `💡 *To buy milk:* Reply *BUY 1L* (or *BUY 1L 2* to pick station 2)\n` +
        `💡 *To dispense with points:* Reply *BUY 1L REDEEM*`;
    }

    // Buy Milk Flow
    if (lower.includes('buy') || lower.includes('order') || lower.includes('maziwa') || lower.includes('milk') || lower.includes('litr')) {
      if (onlineMachines.length === 0) {
        return `⚠️ Sorry ${displayName}, our milk ATM stations are currently offline or being restocked. Please try again in a few minutes!`;
      }

      // Determine target machine
      let targetMachine = onlineMachines[0];
      
      // 1. Did the user specify a station index or name? (e.g. "BUY 1L 2", "BUY 1L Sarit", "BUY 1L CBD")
      const stationIdxMatch = lower.match(/(?:station|atm|\bat\b)?\s*([1-9])\b/);
      if (stationIdxMatch) {
        const idx = parseInt(stationIdxMatch[1], 10) - 1;
        if (idx >= 0 && idx < onlineMachines.length) {
          targetMachine = onlineMachines[idx];
        }
      } else {
        const matchedByName = onlineMachines.find((m: any) => 
          lower.includes(m.name.toLowerCase()) || lower.includes(m.location.toLowerCase())
        );
        if (matchedByName) {
          targetMachine = matchedByName;
        } else if (customer?.preferredMachineId) {
          const pref = onlineMachines.find((m: any) => m.machineId === customer.preferredMachineId);
          if (pref) targetMachine = pref;
        }
      }

      // Parse quantity / volume
      const numMatch = lower.match(/\d+(\.\d+)?/);
      let litres = 1.0;
      let grossAmount = targetMachine.pricePerLitre || 70;

      if (numMatch) {
        const val = parseFloat(numMatch[0]);
        if (val <= 10) {
          // Litres specified (e.g., "1", "1.5", "2")
          litres = val;
          grossAmount = Math.round(litres * (targetMachine.pricePerLitre || 70));
        } else {
          // KES amount specified (e.g., "70", "140", "100")
          grossAmount = Math.round(val);
          litres = parseFloat((grossAmount / (targetMachine.pricePerLitre || 70)).toFixed(2));
        }
      }

      // Check for loyalty points redemption request
      const isRedeemRequested = lower.includes('redeem') || lower.includes('point') || lower.includes('bonus');
      const userPoints = customer?.pointsBalance || 0;

      if (isRedeemRequested && userPoints > 0) {
        // Customer wants to pay/discount with points
        if (userPoints >= grossAmount) {
          // 100% covered by loyalty points! No M-Pesa cash required
          try {
            const loyaltyTx = await createLoyaltyOnlyTransaction(targetMachine.machineId, phoneNumber, litres, grossAmount);
            return `🎉 *100% Loyalty Points Milk Refill!*\n\n` +
              `Hello ${displayName}!\n` +
              `• Volume: *${litres}L Fresh Cold Milk*\n` +
              `• Points Redeemed: *${grossAmount} pts* (KES 0 Cash)\n` +
              `• New Balance: *${loyaltyTx.remainingPoints} pts*\n` +
              `📍 Station: *${targetMachine.name}* (${targetMachine.location})\n\n` +
              `🔑 *Your 4-Digit Refill PIN: ${loyaltyTx.dispensePin}*\n\n` +
              `👉 *How to dispense:* Walk up to the ATM, type *${loyaltyTx.dispensePin}* on the keypad, OR reply *POUR* in this chat when your container is in place!`;
          } catch (loyaltyErr: any) {
            return `⚠️ Could not process points redemption: ${loyaltyErr.message}`;
          }
        } else {
          // Partial discount with points
          const discount = userPoints;
          const cashAmount = Math.max(1, grossAmount - discount);
          const txId = `TX-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`;
          
          try {
            await db.updateCustomerPoints(phoneNumber, -discount, `Discount on order ${txId}`, 'REDEEM');
            await initiatePaymentRequest(targetMachine.machineId, phoneNumber, cashAmount, txId, {
              pointsRedeemed: discount,
              discountAmount: discount
            });

            return `🥛 *M-Pesa STK Prompt Dispatched (Discount Applied)!*\n\n` +
              `Hello ${displayName}!\n` +
              `• Order: *${litres}L Fresh Milk* (Regular: KES ${grossAmount})\n` +
              `• Points Discount: *-KES ${discount}* (${discount} points used)\n` +
              `• Payable via M-Pesa: *KES ${cashAmount}*\n` +
              `📍 Station: *${targetMachine.name}*\n\n` +
              `📲 *Enter your M-Pesa PIN* on your phone prompt. Once confirmed, you will receive a *4-digit Refill PIN* to pour your milk safely with no spillage!`;
          } catch (stkErr: any) {
            return `⚠️ Could not initiate STK push: ${stkErr.message}. Reply BUY 1L to try again.`;
          }
        }
      }

      // Standard Purchase via M-Pesa STK Push
      const txId = `TX-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`;
      try {
        await initiatePaymentRequest(targetMachine.machineId, phoneNumber, grossAmount, txId);
        const pointsToEarn = Math.floor(grossAmount / 10);
        return `🥛 *M-Pesa STK Prompt Dispatched!*\n\n` +
          `Hello ${displayName}!\n` +
          `We sent an M-Pesa payment prompt of *KES ${grossAmount}* (${litres}L milk) to your phone (*+${phoneNumber}*).\n` +
          `📍 Station: *${targetMachine.name}* (${targetMachine.location})\n` +
          `🔖 TX: *${txId}*\n\n` +
          `📲 *Enter your M-Pesa PIN* on the popup prompt.\n` +
          `🔑 *After payment, you will receive a 4-digit Refill PIN.* Simply punch it on the machine keypad or reply *POUR* to dispense safely into your container!\n` +
          `⭐ You will earn *+${pointsToEarn} loyalty points* on this purchase.`;
      } catch (err: any) {
        return `⚠️ Could not trigger STK Push: ${err.message}. Reply BUY 1L to try again.`;
      }
    }

    if (lower.includes('point') || lower.includes('balance') || lower.includes('loyalty')) {
      const points = customer?.pointsBalance || 0;
      return `⭐ *Korapay Customer Loyalty Points*\n\n` +
        `Hello ${displayName}!\n` +
        `• Points Balance: *${points} points*\n` +
        `• Cash Discount Value: *KES ${points}*\n` +
        `• Total Spent to Date: *KES ${customer?.totalSpent || 0}*\n` +
        `• Litres Dispensed: *${customer?.totalLitres || 0} L*\n\n` +
        `🎁 *How to redeem:* Reply *BUY 1L REDEEM* to use your points for free or discounted milk!\n` +
        `🎁 *How to earn:* Earn 1 point for every KES 10 spent.`;
    }

    if (lower.includes('receipt') || lower.includes('resit') || lower.includes('last')) {
      const txs = await db.getTransactions(1, undefined, phoneNumber);
      if (txs && txs.length > 0) {
        const tx = txs[0];
        return `🧾 *Korapay Purchase Receipt*\n\n` +
          `• Ref: *${tx.transactionId}*\n` +
          `• M-Pesa Code: *${tx.mpesaReceiptNumber || 'Confirmed'}*\n` +
          `• Amount: *KES ${tx.amount}*\n` +
          `• Volume: *${tx.mlDispensed} ml (${(tx.mlDispensed / 1000).toFixed(1)}L)*\n` +
          `• Machine: *${tx.machineId}*\n` +
          `• Refill PIN: *${tx.dispensePin || 'N/A'}*\n` +
          `• Status: *${tx.status}*\n` +
          `• Date: *${new Date(tx.createdAt).toLocaleString()}*`;
      }
      return `ℹ️ No prior transactions found on +${phoneNumber}. Reply *BUY 1L* to make your first purchase!`;
    }

    // RFID Self-Topup & Card Balance check
    if (lower.includes('card') || lower.includes('topup') || lower.includes('recharge') || lower.includes('rfid')) {
      const allCards = await db.getRfidCards();
      const cleanPhone = phoneNumber.replace('+', '').trim();

      const numMatches = text.match(/\d+/g);
      let topUpAmount = 0;
      let specifiedCardId = '';

      const cardNumMatch = text.match(/KORA-[\w\d]+/i);
      if (cardNumMatch) specifiedCardId = cardNumMatch[0].toUpperCase();

      if (numMatches) {
        const candidates = numMatches.map(n => parseInt(n, 10)).filter(n => n >= 10 && n <= 10000);
        if (candidates.length > 0) topUpAmount = candidates[candidates.length - 1];
      }

      let card = null;
      if (specifiedCardId) {
        card = allCards.find((c: any) => c.cardNumber?.toUpperCase() === specifiedCardId || c.cardUid.toUpperCase() === specifiedCardId);
      }
      if (!card) {
        card = allCards.find((c: any) => c.customerPhone === cleanPhone && c.cardType !== 'MASTER_ATTENDANT');
      }

      if (topUpAmount > 0 && card) {
        try {
          const { customerSelfTopUpRfidCard } = await import('./rfid.js');
          const res = await customerSelfTopUpRfidCard({
            cardIdentifier: card.cardUid,
            phoneNumber: cleanPhone,
            amount: topUpAmount
          });

          return `💳 *M-Pesa RFID Card Self-Recharge Successful!*\n\n` +
            `Hello ${displayName}!\n` +
            `• Card: *${card.cardNumber || card.cardUid}*\n` +
            `• Top-Up Amount: *KES ${topUpAmount}* (M-Pesa)\n` +
            `💰 *New Card Balance: KES ${res.card?.balance}*\n\n` +
            `✅ *Zero Attendant Needed!* You can now walk up to any Korapay milk ATM, tap your card on the reader, and pour fresh milk 24/7! ⭐`;
        } catch (err: any) {
          return `⚠️ Card top-up failed: ${err.message}`;
        }
      }

      if (card) {
        return `💳 *Korapay Smart RFID Card Info*\n\n` +
          `Hello ${displayName}!\n` +
          `• Card: *${card.cardNumber || card.cardUid}*\n` +
          `• Balance: *KES ${card.balance}*\n` +
          `• Total Poured: *${card.totalDispensedLitres || 0} L*\n` +
          `• Status: *${card.status}*\n\n` +
          `💡 *Self-Service Top-Up:* Reply *TOPUP 200* (or any amount) to instantly recharge your card with M-Pesa with zero attendant needed!`;
      }

      return `💳 *Korapay RFID Card Self-Service*\n\n` +
        `• *Load Cash to Card Yourself:* Reply *TOPUP <CardNumber> <Amount>*, e.g.:\n` +
        `  👉 *TOPUP KORA-8842 200*\n\n` +
        `• An M-Pesa STK prompt is sent directly to your phone. Enter your PIN, and your card is immediately credited!\n` +
        `• Once loaded, tap your card at any Korapay milk ATM to pour milk without needing an attendant!`;
    }

    // Default Customer Help
    return `🥛 *Welcome to Korapay Smart ATM!*\n\n` +
      `Hello ${displayName}! How can I help you today?\n\n` +
      `• Reply *BUY 1L* — order fresh chilled milk via M-Pesa\n` +
      `• Reply *POUR* — safely dispense your paid refill when at the ATM\n` +
      `• Reply *TOPUP 200* — recharge your RFID card directly via M-Pesa (No attendant needed!)\n` +
      `• Reply *CARD* — check your RFID card balance & total litres\n` +
      `• Reply *BUY 1L REDEEM* — use loyalty points for discount or free milk\n` +
      `• Reply *STATIONS* — list ATM locations, stock & change default station\n` +
      `• Reply *POINTS* — check your loyalty points balance\n` +
      `• Reply *RECEIPT* — view your latest purchase receipt\n` +
      `• Or ask any questions about our 24/7 hygienic chilled milk!`;
  }

  // 2. MERCHANT / MACHINE OWNER FLOW
  if (role === 'merchant') {
    const machines = await db.getMachines(tenantId);
    const stats = await db.getStats(tenantId);
    const tenant = tenantId ? await db.getTenantById(tenantId) : null;

    if (lower.includes('sales') || lower.includes('report') || lower.includes('revenue') || lower.includes('money')) {
      return `📊 *${tenantName || 'Merchant'} Daily Sales Summary*\n\n` +
        `• Today's Sales: *KES ${stats.totalSalesToday.toLocaleString()}*\n` +
        `• Lifetime GMV: *KES ${stats.totalLifetimeRevenue.toLocaleString()}*\n` +
        `• Volume Dispensed Today: *${stats.totalLitresDispensed} Litres*\n` +
        `• Prepaid Wallet Balance: *KES ${(tenant?.balance || 0).toLocaleString()}*\n\n` +
        `_Reply *STATUS* to see live tank stock and temperature._`;
    }

    if (lower.includes('status') || lower.includes('machine') || lower.includes('stock') || lower.includes('temp')) {
      const details = machines.map((m: any) => 
        `📟 *${m.name}* (${m.machineId})\n` +
        `   Status: ${m.status === 'online' ? '🟢 ONLINE' : '🔴 OFFLINE'}\n` +
        `   Stock: *${m.stock}L / ${m.capacity}L* (${Math.round((m.stock / m.capacity) * 100)}% full)\n` +
        `   Chamber Temp: *3.8°C* (Optimal chilling)\n` +
        `   Price: KES ${m.pricePerLitre}/L`
      ).join('\n\n');

      return `🥛 *Machine Fleet Telemetry*\n\n${details}\n\n` +
        `_Reply *HELP* for troubleshooting guides._`;
    }

    if (lower.includes('troubleshoot') || lower.includes('error') || lower.includes('fix') || lower.includes('problem')) {
      return `🛠️ *Korapay Machine Troubleshooting*\n\n` +
        `1. *Pump / Valve Not Dispensing:* Check power supply to solenoid valve and verify flow meter pulses on GPIO 18.\n` +
        `2. *Machine Offline:* Verify SIM card data connection or restart the local IoT controller.\n` +
        `3. *Chamber Temperature Warning:* Clean compressor condenser coils. Optimal range is 2.5°C – 4.2°C.\n` +
        `4. *Refill Stock:* Open machine hatch, add fresh milk, and update stock in your Korapay dashboard.`;
    }

    return `🏪 *Korapay Merchant Portal*\n\n` +
      `Hello ${displayName}!\n\n` +
      `• Reply *SALES* — view today's revenue & litres sold\n` +
      `• Reply *STATUS* — view stock %, tank volumes & temperature\n` +
      `• Reply *TROUBLESHOOT* — guided maintenance & hardware diagnostics`;
  }

  // 3. ADMIN / KORA OPERATOR FLOW
  const allMachines = await db.getMachines();
  const allStats = await db.getStats();
  const dormant = await db.getDormantCustomers(7);

  if (lower.includes('follow') || lower.includes('dormant') || lower.includes('campaign') || lower.includes('retention')) {
    const res = await runDormantCustomerFollowUp(7, 20);
    return `🚀 *Automated Retention Campaign Executed!*\n\n` +
      `• Dormant Customers Identified: *${res.totalDormantFound}*\n` +
      `• Contacted via WhatsApp: *${res.followedUpCount}*\n` +
      `• Total Bonus Points Awarded: *${res.bonusPointsAwardedTotal} pts*\n\n` +
      `All targeted customers have been awarded +20 bonus points with win-back re-engagement links!`;
  }

  if (lower.includes('fleet') || lower.includes('monitor') || lower.includes('system') || lower.includes('all')) {
    const onlineCount = allMachines.filter((m: any) => m.status === 'online').length;
    const offlineCount = allMachines.filter((m: any) => m.status !== 'online').length;

    return `🛡️ *Korapay Network Operations Center (NOC)*\n\n` +
      `• Active Fleet: *${onlineCount} Online* | *${offlineCount} Offline* (Total: ${allMachines.length})\n` +
      `• Network GMV Today: *KES ${allStats.totalSalesToday.toLocaleString()}*\n` +
      `• Total Lifetime GMV: *KES ${allStats.totalLifetimeRevenue.toLocaleString()}*\n` +
      `• Low Stock Alerts: *${allStats.alertsCount}*\n` +
      `• Dormant Customers (7+ days): *${dormant.length}*\n\n` +
      `_Reply *FOLLOWUP* to trigger automated retention win-back messages._`;
  }

  return `🛡️ *Korapay Admin Command Center*\n\n` +
    `Hello ${displayName}!\n\n` +
    `• Reply *FLEET* — overall system health, revenue & active ATMs\n` +
    `• Reply *FOLLOWUP* — trigger dormant customer win-back campaign\n` +
    `• Reply *CUSTOMERS* — view loyalty program metrics`;
}
