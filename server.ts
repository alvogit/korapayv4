import 'dotenv/config';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import express from 'express';
import path from 'path';
import { createServer } from 'http';
import { createServer as createViteServer } from 'vite';
import { connectDatabase, db, getDatabaseStatus } from './src/server/db.js';
import {
  initializeMqtt,
  sendDispenseCommand,
  sendConfigUpdateCommand,
  processMachineDispenseCompletion,
  getMqttConnectionStatus
} from './src/server/mqtt.js';
import { verifyAndProcessCallback, initiatePaymentRequest, initiateWalletTopUpRequest, redeemDispensePin, createLoyaltyOnlyTransaction, queryDarajaStkStatus } from './src/server/mpesa.js';
import { wsManager } from './src/server/ws.js';
import {
  loginUser,
  authenticateToken,
  authenticateDeviceOrStaff,
  requireAdmin,
  requireAdminOrOperator,
  createRateLimiter,
  getAdminSetupStatus,
  setupInitialAdmin,
  generateCustomerPortalToken,
  verifyCustomerPortalToken,
  generateOrderStatusToken,
  verifyOrderStatusToken,
  verifyJwtToken,
  AuthRequest
} from './src/server/auth.js';
import { processIncomingWhatsAppMessage, sendWhatsAppMessage, identifyUserRole } from './src/server/whatsapp.js';
import { awardPointsForPurchase, redeemPointsForDiscount, runDormantCustomerFollowUp, initRetentionScheduler } from './src/server/loyalty.js';
import { processRfidCardTap, topUpRfidCardWithCash, customerSelfTopUpRfidCard } from './src/server/rfid.js';

function maskSecret(val?: string): string {
  if (!val) return '';
  return val.length > 4 ? '••••••••' + val.slice(-4) : '••••••••';
}

function sanitizeTenantSecrets(tenant: any) {
  if (!tenant) return tenant;
  return {
    ...tenant,
    consumerKey: maskSecret(tenant.consumerKey),
    consumerSecret: maskSecret(tenant.consumerSecret),
    passKey: maskSecret(tenant.passKey)
  };
}

function escapeXml(unsafe: string): string {
  return String(unsafe || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function safeTimingEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function haversineDistanceKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
    Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Number((R * c).toFixed(2));
}

async function startServer() {
  const app = express();
  const PORT = 3000;

  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  // Use JSON & URL-encoded middlewares (capture rawBody for webhook HMAC validation)
  app.use(express.json({
    limit: '1mb',
    verify: (req: any, _res, buf) => {
      req.rawBody = buf;
    }
  }));
  app.use(express.urlencoded({ extended: true, limit: '1mb' }));

  const authLimiter = createRateLimiter('auth', 10, 5 * 60 * 1000);
  const otpPinLimiter = createRateLimiter('otp-pin', 10, 5 * 60 * 1000);

  // Connect to database (either real MongoDB block or JSON File DB fallback)
  await connectDatabase();

  // Initialize MQTT broker listener
  initializeMqtt();

  // Initialize automated customer retention scheduler
  initRetentionScheduler();

  // Create HTTP Server (used to coordinate express and dynamic websocket updates)
  const httpServer = createServer(app);
  
  // Attach websockets manager
  wsManager.initialize(httpServer);

  // ---------------------------------------------------------------------
  // 1. PUBLIC ENDPOINTS (No protection, gateways, and hooks)
  // ---------------------------------------------------------------------

  // Health check
  app.get('/api/health', (req, res) => {
    res.json({
      status: 'healthy',
      timestamp: new Date().toISOString(),
      database: getDatabaseStatus()
    });
  });

  // Admin diagnostic endpoint (strictly locked to Super Admin; secrets redacted)
  app.get('/api/debug/db', authenticateToken, requireAdmin, async (_req, res) => {
    try {
      const mongoose = (await import('mongoose')).default;
      const WalletTopUpModel = mongoose.models.WalletTopUp;
      const LogModel = mongoose.models.Log;
      const TenantModel = mongoose.models.Tenant;

      const allTopups = await WalletTopUpModel?.find().sort({ createdAt: -1 }).limit(15).lean();
      const recentLogs = await LogModel?.find().sort({ timestamp: -1 }).limit(30).lean();
      const tenants = (await TenantModel?.find().lean()) || [];

      res.json({
        allTopups,
        recentLogs,
        tenants: tenants.map((t: any) => sanitizeTenantSecrets(t)),
        ...getDatabaseStatus(),
        readyState: mongoose.connection.readyState
      });
    } catch (err: any) {
      res.status(500).json({ error: 'Diagnostic query failed.' });
    }
  });

  // First-run initial administrator claim & auth endpoints
  app.get('/api/auth/setup-status', getAdminSetupStatus);
  app.post('/api/auth/setup-admin', authLimiter, setupInitialAdmin);
  app.post('/api/auth/login', authLimiter, loginUser);

  // ---------------------------------------------------------------------
  // 1.5 PUBLIC CARDLESS ORDERING & LOCATION-LOCKED ATM DISCOVERY
  // ---------------------------------------------------------------------

  // GET: Public list of ATMs filtered by entered location (?q=), Town/Zone, or scanned ATM QR ID
  app.get('/api/public/stations', async (req, res) => {
    try {
      const machines = await db.getMachines();
      const atmParam = req.query.atm ? String(req.query.atm).trim().toUpperCase() : '';
      const locationQuery = String(req.query.q || req.query.location || '').trim().toLowerCase();
      const townParam = req.query.town ? String(req.query.town).trim().toLowerCase() : '';
      const zoneParam = req.query.zone ? String(req.query.zone).trim().toLowerCase() : '';
      const areasOnly = req.query.areasOnly === '1' || req.query.areasOnly === 'true';
      const latParam = req.query.lat !== undefined ? Number(req.query.lat) : NaN;
      const lngParam = req.query.lng !== undefined ? Number(req.query.lng) : NaN;
      const hasGps = Number.isFinite(latParam) && Number.isFinite(lngParam) && Math.abs(latParam) <= 90 && Math.abs(lngParam) <= 180;

      const deriveArea = (m: any) => {
        let town = String(m.town || '').trim();
        let zone = String(m.zone || '').trim();
        if ((!town || !zone) && m.location) {
          const parts = String(m.location).split(',').map((s) => s.trim()).filter(Boolean);
          if (!town && parts.length >= 2) town = parts[parts.length - 1];
          if (!zone && parts.length >= 1) zone = parts[0];
          if (!town && zone) town = zone;
        }
        return { town, zone };
      };

      const areaMap = new Map<string, { town: string; zone: string; count: number }>();
      for (const m of machines) {
        const { town, zone } = deriveArea(m);
        if (town || zone) {
          const key = `${town.toLowerCase()}::${zone.toLowerCase()}`;
          const existing = areaMap.get(key);
          if (existing) {
            existing.count += 1;
          } else {
            areaMap.set(key, { town: town || 'Other', zone: zone || town || m.location, count: 1 });
          }
        }
      }

      const sortedAreas = Array.from(areaMap.values()).sort((a, b) =>
        `${a.town} ${a.zone}`.localeCompare(`${b.town} ${b.zone}`)
      );

      if (areasOnly) {
        res.json({
          stations: [],
          areas: sortedAreas,
          gpsApplied: false,
          lockedMachineId: null
        });
        return;
      }

      let mapped = machines.map((m: any) => {
        const { town, zone } = deriveArea(m);
        const hasCoords = Number.isFinite(Number(m.latitude)) && Number.isFinite(Number(m.longitude)) && m.latitude !== null && m.longitude !== null;
        const distanceKm = hasGps && hasCoords
          ? haversineDistanceKm(latParam, lngParam, Number(m.latitude), Number(m.longitude))
          : null;
        const serviceRadiusKm = Number(m.serviceRadiusKm || 3);

        return {
          machineId: m.machineId,
          name: m.name,
          location: m.location,
          town,
          zone,
          latitude: hasCoords ? Number(m.latitude) : null,
          longitude: hasCoords ? Number(m.longitude) : null,
          serviceRadiusKm,
          distanceKm,
          withinServiceArea: distanceKm !== null ? distanceKm <= serviceRadiusKm : null,
          productType: m.productType || 'milk',
          pricePerLitre: Number(m.pricePerLitre || 70),
          stock: Number(m.stock || 0),
          capacity: Number(m.capacity || 100),
          status: m.status,
          isDisabled: Boolean(m.isDisabled)
        };
      });

      if (atmParam) {
        mapped = mapped.filter((m: any) => m.machineId.toUpperCase() === atmParam);
      } else if (hasGps) {
        mapped = mapped
          .filter((m: any) => m.distanceKm !== null && m.distanceKm <= m.serviceRadiusKm)
          .sort((a: any, b: any) => (a.distanceKm ?? 999) - (b.distanceKm ?? 999));
      } else {
        if (locationQuery) {
          const tokens = locationQuery
            .split(/[\s,/-]+/)
            .map((t) => t.trim())
            .filter(Boolean);
          if (tokens.length > 0) {
            mapped = mapped.filter((m: any) => {
              const searchable = `${m.town} ${m.zone} ${m.location} ${m.name} ${m.machineId}`.toLowerCase();
              return tokens.every((token) => searchable.includes(token));
            });
          }
        }
        if (townParam) {
          mapped = mapped.filter((m: any) => m.town.toLowerCase() === townParam);
        }
        if (zoneParam) {
          mapped = mapped.filter((m: any) => m.zone.toLowerCase() === zoneParam);
        }
      }

      res.json({
        stations: mapped,
        areas: sortedAreas,
        gpsApplied: hasGps && !atmParam,
        lockedMachineId: atmParam || null
      });
    } catch (err: any) {
      res.status(500).json({ error: 'Failed to load ATM stations.' });
    }
  });

  // POST: Cardless web customer milk order -> enforces local ATM price & location/zone lock, triggers M-Pesa STK Push
  app.post('/api/public/order', otpPinLimiter, async (req, res) => {
    try {
      const {
        machineId,
        phoneNumber,
        litres,
        amount,
        customerLat,
        customerLng,
        expectedTown,
        expectedZone,
        expectedLocation
      } = req.body || {};
      if (!machineId || !phoneNumber) {
        res.status(400).json({ error: 'Please select an ATM station and enter your M-Pesa phone number.' });
        return;
      }

      const cleanMachineId = String(machineId).trim();
      const machine = await db.getMachineById(cleanMachineId);
      if (!machine) {
        res.status(404).json({ error: `ATM station ${cleanMachineId} was not found.` });
        return;
      }

      if (machine.isDisabled) {
        res.status(400).json({ error: `${machine.name} is temporarily disabled for maintenance.` });
        return;
      }

      if (machine.status !== 'online') {
        res.status(400).json({ error: `${machine.name} is currently offline.` });
        return;
      }

      // Location lock 1: If customer GPS coordinates are supplied and machine has GPS pin, enforce radius
      const lat = customerLat !== undefined && customerLat !== null ? Number(customerLat) : NaN;
      const lng = customerLng !== undefined && customerLng !== null ? Number(customerLng) : NaN;
      const machineHasCoords = Number.isFinite(Number(machine.latitude)) && Number.isFinite(Number(machine.longitude)) && machine.latitude !== null && machine.longitude !== null;

      if (Number.isFinite(lat) && Number.isFinite(lng) && machineHasCoords) {
        const distKm = haversineDistanceKm(lat, lng, Number(machine.latitude), Number(machine.longitude));
        const maxRadiusKm = Number(machine.serviceRadiusKm || 3);
        if (distKm > maxRadiusKm) {
          res.status(403).json({
            error: `Location lock: You are ${distKm} km away from ${machine.name} (${machine.zone || machine.location}). Please select an ATM within ${maxRadiusKm} km of your location.`
          });
          return;
        }
      }

      // Location lock 2: Verify entered location text (e.g., "Thika Kiandutu") matches the selected ATM
      if (expectedLocation && String(expectedLocation).trim()) {
        const rawExpected = String(expectedLocation).trim();
        const tokens = rawExpected
          .toLowerCase()
          .split(/[\s,/-]+/)
          .map((t) => t.trim())
          .filter(Boolean);
        const searchable = `${machine.town || ''} ${machine.zone || ''} ${machine.location || ''} ${machine.name || ''} ${machine.machineId || ''}`.toLowerCase();
        const allTokensMatch = tokens.every((token) => searchable.includes(token));
        if (!allTokensMatch) {
          res.status(403).json({
            error: `Location mismatch: ${machine.name} (${[machine.zone, machine.town].filter(Boolean).join(', ') || machine.location}) does not match "${rawExpected}".`
          });
          return;
        }
      }

      // Location lock 3: If customer selected a Town or Area/Zone, verify machine matches
      if (expectedTown && machine.town) {
        if (String(expectedTown).trim().toLowerCase() !== String(machine.town).trim().toLowerCase()) {
          res.status(403).json({
            error: `Town mismatch: Selected ATM belongs to ${machine.town}, not ${expectedTown}.`
          });
          return;
        }
      }

      if (expectedZone && machine.zone) {
        if (String(expectedZone).trim().toLowerCase() !== String(machine.zone).trim().toLowerCase()) {
          res.status(403).json({
            error: `Area mismatch: Selected ATM belongs to ${machine.zone}, not ${expectedZone}.`
          });
          return;
        }
      }

      const cleanPhoneDigits = String(phoneNumber).trim().replace(/[^0-9]/g, '');
      let formattedPhone = cleanPhoneDigits;
      if (formattedPhone.startsWith('0')) {
        formattedPhone = '254' + formattedPhone.substring(1);
      } else if (formattedPhone.length === 9 && (formattedPhone.startsWith('7') || formattedPhone.startsWith('1'))) {
        formattedPhone = '254' + formattedPhone;
      }
      if (!/^254[17][0-9]{8}$/.test(formattedPhone)) {
        res.status(400).json({ error: 'Please enter a valid Safaricom phone number (e.g. 0712 345 678).' });
        return;
      }

      const pricePerLitre = Number(machine.pricePerLitre || 70);
      let finalAmount = 0;

      if (litres !== undefined && litres !== null && String(litres).trim() !== '') {
        const parsedLitres = Number(litres);
        if (!Number.isFinite(parsedLitres) || parsedLitres < 0.1 || parsedLitres > 20) {
          res.status(400).json({ error: 'Order volume must be between 0.1L and 20L.' });
          return;
        }
        finalAmount = Math.max(10, Math.round(parsedLitres * pricePerLitre));
      } else {
        const parsedAmount = Number(amount);
        if (!Number.isFinite(parsedAmount) || parsedAmount < 10 || parsedAmount > 5000) {
          res.status(400).json({ error: 'Order amount must be between KES 10 and KES 5,000.' });
          return;
        }
        finalAmount = Math.round(parsedAmount);
      }

      const estimatedLitres = Number((finalAmount / pricePerLitre).toFixed(2));
      if (Number(machine.stock || 0) < estimatedLitres) {
        res.status(400).json({
          error: `Insufficient stock at ${machine.name}. Available: ${Number(machine.stock || 0).toFixed(1)}L.`
        });
        return;
      }

      const result = await initiatePaymentRequest(machine.machineId, formattedPhone, finalAmount, undefined, {
        dispenseMethod: 'ATTENDANT'
      });

      const orderStatusToken = generateOrderStatusToken(result.transactionId);

      res.json({
        success: true,
        message: `M-Pesa prompt sent to +${formattedPhone}. Once paid, the station attendant will press Dispense when you are ready at ${machine.name}.`,
        transactionId: result.transactionId,
        checkoutRequestId: result.checkoutRequestId,
        orderStatusToken,
        machineId: machine.machineId,
        machineName: machine.name,
        location: machine.location,
        town: machine.town || '',
        zone: machine.zone || '',
        pricePerLitre,
        amount: finalAmount,
        estimatedLitres
      });
    } catch (err: any) {
      res.status(400).json({ error: err.message || 'Unable to place order right now.' });
    }
  });

  // GET: Poll live payment & dispense status for a cardless order (requires scoped orderStatusToken)
  app.get('/api/public/order/:transactionId', async (req, res) => {
    try {
      const token = String(req.query.token || '').trim() ||
        (req.headers['authorization']?.startsWith('Bearer ') ? req.headers['authorization'].slice(7).trim() : '');
      const verified = token ? verifyOrderStatusToken(token) : null;
      if (!verified || verified.transactionId !== req.params.transactionId) {
        res.status(401).json({ error: 'Unauthorized order status check.' });
        return;
      }

      const tx = await db.findTransactionById(req.params.transactionId);
      if (!tx) {
        res.status(404).json({ error: 'Order not found.' });
        return;
      }

      const machine = await db.getMachineById(tx.machineId);
      const isPaidOrDone = tx.status === 'PAID' || tx.status === 'DISPENSED' || tx.status === 'COMPLETED';

      res.json({
        transactionId: tx.transactionId,
        status: tx.status,
        isPinRedeemed: Boolean(tx.isPinRedeemed),
        dispensedVia: tx.dispensedVia,
        machineId: tx.machineId,
        machineName: machine?.name || tx.machineId,
        location: machine?.location || '',
        town: machine?.town || '',
        zone: machine?.zone || '',
        amount: tx.amount,
        mlDispensed: tx.mlDispensed,
        dispensePin: isPaidOrDone ? tx.dispensePin : undefined,
        errorReason: tx.errorReason || undefined,
        updatedAt: tx.updatedAt
      });
    } catch (err: any) {
      res.status(500).json({ error: 'Failed to retrieve order status.' });
    }
  });

  // Optional webhook secret middleware for Daraja callbacks
  const verifyMpesaWebhook = (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const expectedSecret = (process.env.MPESA_WEBHOOK_SECRET || '').trim();
    if (!expectedSecret) {
      next();
      return;
    }
    const providedSecret = String(req.headers['x-mpesa-webhook-secret'] || req.query.secret || '').trim();
    if (!providedSecret || !safeTimingEqual(expectedSecret, providedSecret)) {
      res.status(403).json({ ResponseCode: '1', ResponseDesc: 'Unauthorized webhook caller' });
      return;
    }
    next();
  };

  // Safaricom Daraja STK Push Callback Webhook
  app.post('/api/mpesa/callback', verifyMpesaWebhook, async (req, res) => {
    const result = await verifyAndProcessCallback(req.body);
    return res.json({
      ResponseCode: result.success ? '0' : '1',
      ResponseDesc: result.success ? 'Accepted and Processed' : 'Processing Failed'
    });
  });

  // Safaricom Daraja C2B (Paybill / Till) Validation Webhook
  app.post('/api/mpesa/c2b/validation', verifyMpesaWebhook, (_req, res) => {
    return res.json({ ResultCode: 0, ResultDesc: 'Accepted' });
  });

  // Safaricom Daraja C2B Confirmation Webhook (Contains native FirstName, MiddleName, LastName)
  app.post('/api/mpesa/c2b/confirmation', verifyMpesaWebhook, async (req, res) => {
    try {
      const { FirstName, MiddleName, LastName, MSISDN, TransAmount, TransID } = req.body || {};
      const cleanPhone = String(MSISDN || '').replace(/[^0-9]/g, '');
      const firstName = String(FirstName || '').trim();
      const lastName = String(LastName || '').trim();
      const fullName = [firstName, String(MiddleName || '').trim(), lastName].filter(Boolean).join(' ');

      if (cleanPhone && (firstName || fullName)) {
        await db.updateCustomerName(cleanPhone, fullName || firstName, firstName);
        if (TransAmount && TransID) {
          await awardPointsForPurchase(cleanPhone, Number(TransAmount) || 0, String(TransID), 0, undefined, firstName);
        }
      }
    } catch (c2bErr) {
      console.error('Error processing C2B callback:', c2bErr);
    }
    return res.json({ ResultCode: 0, ResultDesc: 'Confirmation Received' });
  });

  // ---------------------------------------------------------------------
  // WHATSAPP INTEGRATION WEBHOOKS (Public, signature/token checked)
  // ---------------------------------------------------------------------

  // Meta WhatsApp Cloud API: Webhook Verification Challenge
  app.get('/api/whatsapp/webhook', async (req, res) => {
    try {
      const config = await db.getWhatsAppConfig();
      const rawToken = (config.metaVerifyToken || process.env.WHATSAPP_VERIFY_TOKEN || '').trim();
      const verifyToken = rawToken === 'korapay_whatsapp_verify_token_2026' ? '' : rawToken;

      if (!verifyToken) {
        res.sendStatus(403);
        return;
      }

      const mode = String(req.query['hub.mode'] || '');
      const token = String(req.query['hub.verify_token'] || '');
      const challenge = String(req.query['hub.challenge'] || '');

      if (mode && token) {
        if (mode === 'subscribe' && safeTimingEqual(token, verifyToken)) {
          console.log('✅ WhatsApp Webhook verified successfully');
          res.status(200).type('text/plain').send(challenge);
          return;
        }
        res.sendStatus(403);
        return;
      }
      res.sendStatus(400);
    } catch (err: any) {
      res.status(500).send('Webhook verification error');
    }
  });

  // Meta WhatsApp Cloud API: Incoming Message Notifications
  app.post('/api/whatsapp/webhook', async (req: any, res) => {
    const appSecret = (process.env.WHATSAPP_APP_SECRET || '').trim();
    if (appSecret) {
      const signature = String(req.headers['x-hub-signature-256'] || '');
      const rawBody: Buffer = req.rawBody || Buffer.from(JSON.stringify(req.body || {}));
      const expected = 'sha256=' + crypto.createHmac('sha256', appSecret).update(rawBody).digest('hex');
      if (!signature || !safeTimingEqual(signature, expected)) {
        res.sendStatus(403);
        return;
      }
    }

    // Acknowledge receipt to Meta immediately within 3 seconds
    res.status(200).send('EVENT_RECEIVED');

    try {
      const body = req.body;
      if (body?.object === 'whatsapp_business_account') {
        const entries = body.entry || [];
        for (const entry of entries) {
          const changes = entry.changes || [];
          for (const change of changes) {
            const value = change.value;
            const messages = value?.messages || [];
            for (const msg of messages) {
              const from = msg.from; // e.g. "254712345678"
              const text = msg.text?.body || msg.button?.text || msg.interactive?.button_reply?.title || '';
              if (from && text) {
                console.log(`📱 Incoming Meta WhatsApp from +${from}`);
                await processIncomingWhatsAppMessage(from, text);
              }
            }
          }
        }
      }
    } catch (err) {
      console.error('Error handling Meta WhatsApp webhook:', err);
    }
  });

  // Twilio WhatsApp: Incoming Webhook Endpoint
  app.post('/api/whatsapp/twilio', async (req, res) => {
    try {
      const config = await db.getWhatsAppConfig();
      const twilioAuthToken = (config.twilioAuthToken || process.env.TWILIO_AUTH_TOKEN || '').trim();
      if (twilioAuthToken) {
        const twilioSig = String(req.headers['x-twilio-signature'] || '');
        const fullUrl = `${req.protocol}://${req.get('host')}${req.originalUrl}`;
        const sortedKeys = Object.keys(req.body || {}).sort();
        const dataToSign = fullUrl + sortedKeys.map((k) => `${k}${req.body[k]}`).join('');
        const expectedSig = crypto.createHmac('sha1', twilioAuthToken).update(dataToSign).digest('base64');
        if (!twilioSig || !safeTimingEqual(twilioSig, expectedSig)) {
          res.status(403).type('text/plain').send('Invalid Twilio signature');
          return;
        }
      }

      const from = String(req.body.From || '').replace('whatsapp:', '');
      const body = String(req.body.Body || '');
      if (from && body) {
        const reply = await processIncomingWhatsAppMessage(from, body);
        res.type('text/xml').send(`<Response><Message>${escapeXml(reply)}</Message></Response>`);
        return;
      }
      res.type('text/xml').send('<Response></Response>');
    } catch (err: any) {
      console.error('Twilio WhatsApp webhook error:', err);
      res.type('text/xml').send(`<Response><Message>${escapeXml('Service temporarily unavailable.')}</Message></Response>`);
    }
  });

  // ---------------------------------------------------------------------
  // 2. PROTECTED ENDPOINTS (Requires valid operator / admin JWT)
  // ---------------------------------------------------------------------

  // GET: Overall KPI statistical dashboard summaries (Multi-tenant filtered)
  app.get('/api/dashboard/stats', authenticateToken, requireAdminOrOperator, async (req: AuthRequest, res) => {
    try {
      const tenantId = req.user?.role === 'operator' ? req.user.tenantId : undefined;
      const machines = await db.getMachines(tenantId);
      const transactions = await db.getTransactions(1000, tenantId); // Grab a rich slice for computing KPI reports
      const totalLifetimeRevenue = await db.getLifetimeRevenue(tenantId);
      
      const startOfToday = new Date();
      startOfToday.setHours(0, 0, 0, 0);

      const completedTxs = transactions.filter((t: any) => t.status === 'COMPLETED' || t.status === 'PAID' || t.status === 'DISPENSED');
      const todayTxs = completedTxs.filter((t: any) => new Date(t.createdAt) >= startOfToday);

      // 1. Calculate basic financial KPIs
      const totalSalesToday = todayTxs.reduce((sum: number, t: any) => sum + t.amount, 0);
      const totalLitresDispensed = todayTxs.reduce((sum: number, t: any) => sum + (t.mlDispensed / 1000), 0);
      
      const activeMachines = machines.filter((m: any) => m.status === 'online').length;
      const offlineMachines = machines.filter((m: any) => m.status === 'offline').length;

      // 2. Alarm / alert metrics: Find inventory and status anomalies
      // Low stock alarm based on user-set limit (defaulting to 15L)
      const lowStockAlerts = machines.filter((m: any) => {
        const limit = m.lowStockLimit !== undefined ? m.lowStockLimit : 15;
        return m.stock <= limit;
      });
      
      // 3. Hourly performance metrics (Last 12 Hours)
      const hourlySales: { [hour: string]: number } = {};
      const now = new Date();
      for (let i = 11; i >= 0; i--) {
        const d = new Date(now.getTime() - i * 3600_000);
        const hourLabel = `${d.getHours().toString().padStart(2, '0')}:00`;
        hourlySales[hourLabel] = 0;
      }

      completedTxs.forEach((t: any) => {
        const txDate = new Date(t.createdAt);
        const elapsedHrs = (now.getTime() - txDate.getTime()) / 3600_000;
        if (elapsedHrs < 12) {
          const hourLabel = `${txDate.getHours().toString().padStart(2, '0')}:00`;
          if (hourlySales[hourLabel] !== undefined) {
            hourlySales[hourLabel] += t.amount;
          }
        }
      });

      const hourlySalesChart = Object.keys(hourlySales).map((label) => ({
        hour: label,
        sales: parseFloat(hourlySales[label].toFixed(1))
      }));

      // 4. Machine Sales performance breakdown
      const machinePerformance = machines.map((m: any) => {
        const machineTxs = completedTxs.filter((t: any) => t.machineId === m.machineId);
        const revenue = machineTxs.reduce((sum: number, t: any) => sum + t.amount, 0);
        const volume = machineTxs.reduce((sum: number, t: any) => sum + (t.mlDispensed / 1000), 0);
        return {
          machineId: m.machineId,
          name: m.name,
          revenue,
          volumeDispensed: parseFloat(volume.toFixed(1)),
          stockPercent: Math.round((m.stock / m.capacity) * 100)
        };
      });

      // 5. SaaS Transaction billing stats
      const saasTransactionsCount = await db.getSaaSTransactionsCount(tenantId);
      const totalTransactionsCount = await db.getTotalTransactionsCount(tenantId);
      const saasFeesCollected = saasTransactionsCount * 3.0;

      let prepaidWalletBalance = 0;
      if (req.user?.role === 'operator' && req.user.tenantId) {
        const tenant = await db.getTenantById(req.user.tenantId);
        prepaidWalletBalance = tenant ? (tenant.balance || 0) : 0;
      } else if (req.user?.role === 'admin') {
        const tenantsList = await db.getTenants();
        prepaidWalletBalance = tenantsList.reduce((sum: number, t: any) => sum + (t.balance || 0), 0);
      }

      res.json({
        totalSalesToday,
        totalLifetimeRevenue,
        totalLitresDispensed: parseFloat(totalLitresDispensed.toFixed(2)),
        activeMachines,
        offlineMachines,
        hourlySalesChart,
        machinePerformance,
        alertsCount: lowStockAlerts.length,
        lowStockAlerts: lowStockAlerts.map((m: any) => ({
          machineId: m.machineId,
          name: m.name,
          stock: m.stock,
          capacity: m.capacity,
          lowStockLimit: m.lowStockLimit !== undefined ? m.lowStockLimit : 15
        })),
        saasTransactionsCount,
        totalTransactionsCount,
        saasFeesCollected,
        prepaidWalletBalance
      });

    } catch (err: any) {
      console.error('Stats generation failed:', err);
      res.status(500).json({ error: 'Generating operational statistics failed' });
    }
  });

  // GET: List ATM vending stations (Multi-tenant isolated)
  app.get('/api/machines', authenticateToken, requireAdminOrOperator, async (req: AuthRequest, res) => {
    try {
      const tenantId = req.user?.role === 'operator' ? req.user.tenantId : undefined;
      const list = await db.getMachines(tenantId);
      res.json(list);
    } catch (err: any) {
      res.status(500).json({ error: 'Fetching machines failed.' });
    }
  });

  // POST: Create or overwrite ATM vending machine configs (SaaS boundary checked)
  app.post('/api/machines', authenticateToken, requireAdminOrOperator, async (req: AuthRequest, res) => {
    try {
      const data = req.body;
      if (!data.machineId || !data.name || !data.location || !data.capacity) {
        res.status(400).json({ error: 'Payload missing core keys' });
        return;
      }

      // Whitelist allowed fields to prevent mass assignment
      const parsedLat = data.latitude !== undefined && data.latitude !== null && String(data.latitude).trim() !== '' ? Number(data.latitude) : null;
      const parsedLng = data.longitude !== undefined && data.longitude !== null && String(data.longitude).trim() !== '' ? Number(data.longitude) : null;
      const parsedRadius = data.serviceRadiusKm !== undefined && data.serviceRadiusKm !== null && String(data.serviceRadiusKm).trim() !== ''
        ? Math.min(50, Math.max(0.2, Number(data.serviceRadiusKm) || 3))
        : undefined;

      const payload: any = {
        machineId: String(data.machineId).trim(),
        name: String(data.name).trim(),
        location: String(data.location).trim(),
        ...(data.town !== undefined && { town: String(data.town).trim() }),
        ...(data.zone !== undefined && { zone: String(data.zone).trim() }),
        ...(data.latitude !== undefined && { latitude: parsedLat !== null && Number.isFinite(parsedLat) ? parsedLat : null }),
        ...(data.longitude !== undefined && { longitude: parsedLng !== null && Number.isFinite(parsedLng) ? parsedLng : null }),
        ...(parsedRadius !== undefined && { serviceRadiusKm: parsedRadius }),
        capacity: Number(data.capacity),
        ...(data.stock !== undefined && { stock: Number(data.stock) }),
        ...(data.pricePerLitre !== undefined && { pricePerLitre: Number(data.pricePerLitre) }),
        ...(data.lowStockLimit !== undefined && { lowStockLimit: Number(data.lowStockLimit) }),
        ...(data.productType !== undefined && { productType: String(data.productType) }),
        ...(data.status !== undefined && { status: String(data.status) }),
        ...(data.isDisabled !== undefined && { isDisabled: Boolean(data.isDisabled) })
      };

      // SaaS Boundary Check
      if (req.user?.role === 'operator') {
        const tenantId = req.user.tenantId;
        if (!tenantId) {
          res.status(400).json({ error: 'User is not bound to any tenant.' });
          return;
        }

        const existing = await db.getMachineById(payload.machineId);
        if (existing) {
          if (existing.tenantId !== tenantId) {
            res.status(403).json({ error: 'Security alert: You do not own this vending terminal.' });
            return;
          }
        } else {
          const currentMachines = await db.getMachines(tenantId);
          const tenant = await db.getTenantById(tenantId);
          const maxAllowed = tenant?.maxMachines || 5;

          if (currentMachines.length >= maxAllowed) {
            res.status(403).json({ error: `SaaS Limit Reached: Your current plan only allows up to ${maxAllowed} machines. Please upgrade.` });
            return;
          }
        }

        payload.tenantId = tenantId;
      } else {
        payload.tenantId = data.tenantId ? String(data.tenantId).trim() : 'tenant_01';
      }

      const saved = await db.saveMachine(payload);
      
      db.createLog({
        type: 'MACHINE',
        severity: 'INFO',
        message: `Machine registry configured: ${payload.name} [ID: ${payload.machineId}]`,
        machineId: payload.machineId,
        tenantId: payload.tenantId
      });

      // Distribute state update
      wsManager.broadcast({
        type: 'MACHINES_LIST_UPDATED',
        data: saved
      });

      // Publish price/stock config update down to physical ATM machine via MQTT broker
      try {
        const { sendConfigUpdateCommand } = await import('./src/server/mqtt.js');
        sendConfigUpdateCommand(saved.machineId, {
          pricePerLitre: Number(saved.pricePerLitre || 70),
          capacity: Number(saved.capacity || 100),
          stock: Number(saved.stock !== undefined ? saved.stock : saved.capacity),
          lowStockLimit: Number(saved.lowStockLimit !== undefined ? saved.lowStockLimit : 15),
          productType: saved.productType
        });
      } catch (mqttErr: any) {
        console.error('Failed to dispatch MQTT config update command:', mqttErr);
      }

      res.json({ success: true, machine: saved });
    } catch (err: any) {
      res.status(500).json({ error: 'Failed to update machine config: ' + err.message });
    }
  });

  // DELETE: Delete an ATM vending machine configuration completely (SaaS boundary checked)
  app.delete('/api/machines/:machineId', authenticateToken, requireAdminOrOperator, async (req: AuthRequest, res) => {
    try {
      const { machineId } = req.params;
      if (!machineId) {
        res.status(400).json({ error: 'Missing machine ID' });
        return;
      }

      const existing = await db.getMachineById(machineId);
      if (!existing) {
        res.status(404).json({ error: 'Vending terminal not found' });
        return;
      }

      if (req.user?.role === 'operator' && existing.tenantId !== req.user.tenantId) {
        res.status(403).json({ error: 'Privilege violation: This machine does not belong to your account.' });
        return;
      }

      await db.deleteMachine(machineId);

      db.createLog({
        type: 'MACHINE',
        severity: 'WARN',
        message: `Machine registry deleted completely: ID ${machineId}`,
        machineId,
        tenantId: existing.tenantId
      });

      // Distribute state update
      wsManager.broadcast({
        type: 'MACHINES_LIST_UPDATED',
        data: { machineId, deleted: true }
      });

      res.json({ success: true, message: `Vending terminal ${machineId} deleted successfully.` });
    } catch (err: any) {
      res.status(500).json({ error: 'Failed to delete vending terminal: ' + err.message });
    }
  });

  // GET: List payments (Multi-tenant filtered)
  app.get('/api/transactions', authenticateToken, requireAdminOrOperator, async (req: AuthRequest, res) => {
    try {
      const tenantId = req.user?.role === 'operator' ? req.user.tenantId : undefined;
      const list = await db.getTransactions(200, tenantId);
      res.json(list);
    } catch (err: any) {
      res.status(500).json({ error: 'Fetching transactions failed.' });
    }
  });

  // GET: List logs (Multi-tenant filtered)
  app.get('/api/logs', authenticateToken, requireAdminOrOperator, async (req: AuthRequest, res) => {
    try {
      const tenantId = req.user?.role === 'operator' ? req.user.tenantId : undefined;
      const list = await db.getLogs(150, tenantId);
      res.json(list);
    } catch (err: any) {
      res.status(500).json({ error: 'Fetching system logs failed.' });
    }
  });

  // POST: Verify and claim a wallet top-up manually via CheckoutRequestID (verified directly via Daraja STK Query)
  app.post('/api/wallet-topups/claim', authenticateToken, requireAdminOrOperator, async (req: AuthRequest, res) => {
    try {
      const { checkoutRequestId, amount } = req.body;
      const cleanCheckoutId = String(checkoutRequestId || '').trim();
      const isOperator = req.user?.role === 'operator';
      const tenantId = isOperator ? req.user?.tenantId : (req.body.tenantId || req.user?.tenantId);

      if (!cleanCheckoutId || !amount) {
        res.status(400).json({ error: 'Missing checkoutRequestId or amount.' });
        return;
      }
      if (!tenantId) {
        res.status(400).json({ error: 'Tenant identity context required.' });
        return;
      }

      const amountNum = parseFloat(amount);
      if (isNaN(amountNum) || amountNum <= 0) {
        res.status(400).json({ error: 'Invalid top-up amount specified.' });
        return;
      }

      const existingTopUp = await db.findWalletTopUpByCheckoutRequestId(cleanCheckoutId);
      if (isOperator) {
        if (!existingTopUp || existingTopUp.tenantId !== req.user?.tenantId) {
          res.status(403).json({ error: 'Forbidden: Only existing pending wallet top-ups for your account can be verified.' });
          return;
        }
      }

      const darajaCheck = await queryDarajaStkStatus(cleanCheckoutId);
      if (!darajaCheck.verified) {
        res.status(400).json({ error: darajaCheck.reason || 'Daraja payment verification failed for this CheckoutRequestID.' });
        return;
      }

      const verifiedAmount = existingTopUp ? Number(existingTopUp.amount || amountNum) : amountNum;
      if (!existingTopUp) {
        const topUpId = `TOPUP-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`;
        await db.createWalletTopUp({
          topUpId,
          tenantId,
          phoneNumber: req.user?.email || '254700000000',
          amount: verifiedAmount,
          status: 'PENDING',
          CheckoutRequestID: cleanCheckoutId,
          createdAt: new Date().toISOString()
        });
      }

      const callbackPayload = {
        Body: {
          stkCallback: {
            MerchantRequestID: `MR_${Date.now()}`,
            CheckoutRequestID: cleanCheckoutId,
            ResultCode: 0,
            ResultDesc: 'The service request is processed successfully.',
            CallbackMetadata: {
              Item: [
                { Name: 'Amount', Value: verifiedAmount },
                { Name: 'MpesaReceiptNumber', Value: `M_CLAIM_${cleanCheckoutId.slice(-8).toUpperCase()}` },
                { Name: 'TransactionDate', Value: Number(new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)) },
                { Name: 'PhoneNumber', Value: req.user?.email || '254700000000' }
              ]
            }
          }
        }
      };

      const processResult = await verifyAndProcessCallback(callbackPayload);
      res.json({
        success: processResult.success,
        message: processResult.message
      });
    } catch (err: any) {
      res.status(500).json({ error: 'Failed to claim wallet top-up: ' + err.message });
    }
  });

  // POST: Initiate M-Pesa STK Push payment for a machine (Tenant ownership enforced)
  app.post('/api/mpesa/pay', authenticateToken, requireAdminOrOperator, async (req: AuthRequest, res) => {
    try {
      const { machineId, phoneNumber, amount, transactionId, options } = req.body;
      if (!machineId || !phoneNumber || !amount) {
        res.status(400).json({ error: 'Inputs missing: machineId, phoneNumber, amount.' });
        return;
      }

      const machine = await db.getMachineById(String(machineId));
      if (!machine) {
        res.status(404).json({ error: `Machine ${machineId} not found.` });
        return;
      }
      if (req.user?.role === 'operator' && machine.tenantId !== req.user.tenantId) {
        res.status(403).json({ error: 'Forbidden: You cannot initiate payments on another merchant\'s terminal.' });
        return;
      }

      const result = await initiatePaymentRequest(machineId, phoneNumber, Number(amount), transactionId, options);
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // POST: Redeem 4-digit Refill PIN (Device API Key or Staff JWT + rate limited)
  app.post('/api/dispense/redeem-pin', otpPinLimiter, authenticateDeviceOrStaff, async (req: AuthRequest, res) => {
    try {
      const { pin, machineId, source } = req.body;
      if (!pin) {
        res.status(400).json({ error: 'Missing 4-digit Refill PIN.' });
        return;
      }

      if (machineId && req.user?.role === 'operator') {
        const machine = await db.getMachineById(String(machineId));
        if (machine && machine.tenantId !== req.user.tenantId) {
          res.status(403).json({ error: 'Forbidden: Machine does not belong to your tenant.' });
          return;
        }
      }

      const result = await redeemDispensePin(String(pin).trim(), machineId, source || 'KEYPAD');
      res.json(result);
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  // POST: Pour milk safely via WhatsApp command (Device API Key or Staff JWT + rate limited)
  app.post('/api/dispense/whatsapp-pour', otpPinLimiter, authenticateDeviceOrStaff, async (req: AuthRequest, res) => {
    try {
      const { phoneNumber } = req.body;
      if (!phoneNumber) {
        res.status(400).json({ error: 'Missing customer phone number.' });
        return;
      }

      const pendingTx = await db.findActivePaidTransactionByPhone(phoneNumber);
      if (!pendingTx || !pendingTx.dispensePin) {
        res.status(404).json({ error: 'No active pending milk refill found for this customer.' });
        return;
      }

      if (req.user?.role === 'operator' && pendingTx.tenantId !== req.user.tenantId) {
        res.status(403).json({ error: 'Forbidden: Pending transaction belongs to another tenant.' });
        return;
      }

      const result = await redeemDispensePin(pendingTx.dispensePin, pendingTx.machineId, 'WHATSAPP_POUR');
      res.json(result);
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  // ---------------------------------------------------------------------
  // 2.3 ATM KEYPAD POINTS REDEMPTION (Approach A: Direct Points Input at ATM)
  // ---------------------------------------------------------------------

  // POST: ATM Keypad Points Inquiry (Device API Key or Staff JWT + rate limited)
  app.post('/api/atm/points-inquiry', otpPinLimiter, authenticateDeviceOrStaff, async (req: AuthRequest, res) => {
    try {
      const { phoneNumber, machineId } = req.body;
      if (!phoneNumber) {
        res.status(400).json({ error: 'Phone number is required' });
        return;
      }

      const cleanPhone = String(phoneNumber).replace(/[^0-9]/g, '');
      const customer = await db.getCustomerByPhone(cleanPhone);
      const points = customer?.pointsBalance || 0;

      // Get machine price per litre to compute convertible milk volume
      const targetMachineId = machineId || 'ATM-01';
      const machine = await db.getMachineById(targetMachineId);
      if (machine && req.user?.role === 'operator' && machine.tenantId !== req.user.tenantId) {
        res.status(403).json({ error: 'Forbidden: Machine does not belong to your tenant.' });
        return;
      }

      const pricePerLitre = machine?.pricePerLitre || 70;

      // In Korapay loyalty rules, 1 point = KES 1.00 by default (or configured redemptionKesPerPoint)
      const config = await db.getWhatsAppConfig();
      const pointValue = Number(config?.redemptionKesPerPoint ?? config?.pointValueKes ?? 1.0);
      const pointsKesValue = Number((points * pointValue).toFixed(2));
      const litresAvailable = Number((pointsKesValue / pricePerLitre).toFixed(2));

      res.json({
        success: true,
        phoneNumber: cleanPhone,
        customerName: customer?.firstName || customer?.name || `Customer +${cleanPhone.slice(-4)}`,
        firstName: customer?.firstName || '',
        pointsBalance: points,
        pointsKesValue,
        pricePerLitre,
        litresAvailable,
        prompt: points > 0 
          ? `Balance: ${points} Pts (${litresAvailable}L). Enter points to use:`
          : `No points available (0 Pts). Buy milk via M-Pesa to earn!`
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // POST: ATM Keypad Points Direct Redemption (Device API Key or Staff JWT + rate limited)
  app.post('/api/atm/redeem-points-direct', otpPinLimiter, authenticateDeviceOrStaff, async (req: AuthRequest, res) => {
    try {
      const { phoneNumber, machineId, pointsToRedeem, otpCode } = req.body;
      if (!phoneNumber) {
        res.status(400).json({ error: 'Valid phone number is required.' });
        return;
      }

      const cleanPhone = String(phoneNumber).replace(/[^0-9]/g, '');
      const targetMachineId = machineId || 'ATM-01';
      const machine = await db.getMachineById(targetMachineId);
      if (!machine) {
        res.status(404).json({ error: `ATM Machine ${targetMachineId} not found.` });
        return;
      }
      if (req.user?.role === 'operator' && machine.tenantId !== req.user.tenantId) {
        res.status(403).json({ error: 'Forbidden: Machine does not belong to your tenant.' });
        return;
      }

      // STEP 2: If OTP code was provided, verify it and dispense!
      if (otpCode) {
        const { verifyPointsOtp } = await import('./src/server/smsLeopard.js');
        const verifyResult = verifyPointsOtp(cleanPhone, targetMachineId, String(otpCode));

        if (!verifyResult.valid || !verifyResult.record) {
          res.status(400).json({ error: verifyResult.error || 'Invalid OTP code.' });
          return;
        }

        const { pointsToRedeem: approvedPoints, litres, targetMl } = verifyResult.record;
        const customer = await db.getCustomerByPhone(cleanPhone);
        const currentPoints = customer?.pointsBalance || 0;

        const result = await createLoyaltyOnlyTransaction(
          targetMachineId,
          cleanPhone,
          litres,
          approvedPoints
        );

        const dispenseResult = await redeemDispensePin(result.dispensePin, targetMachineId, 'KEYPAD');

        res.json({
          success: true,
          status: 'COMPLETED',
          message: `OTP Verified! ${approvedPoints} points redeemed for ${litres}L (${targetMl}ml) of milk. Dispensing now!`,
          dispensePin: result.dispensePin,
          litres,
          mlDispensed: targetMl,
          pointsRedeemed: approvedPoints,
          remainingPoints: currentPoints - approvedPoints,
          dispenseResult
        });
        return;
      }

      // STEP 1: No OTP provided yet -> Check points & dispatch OTP via SMS Leopard
      const points = Number(pointsToRedeem);
      if (isNaN(points) || points <= 0) {
        res.status(400).json({ error: 'Valid points amount is required.' });
        return;
      }

      const pricePerLitre = machine.pricePerLitre || 70;
      const config = await db.getWhatsAppConfig();
      const pointValue = Number(config?.redemptionKesPerPoint ?? config?.pointValueKes ?? 1.0);

      // Compute exact litres and millilitres
      const kesWorth = points * pointValue;
      const litres = Number((kesWorth / pricePerLitre).toFixed(2));
      const targetMl = Math.round(litres * 1000);

      if (targetMl < 50) {
        res.status(400).json({ error: `Minimum dispense volume is 50ml (approx. ${(pricePerLitre * 0.05).toFixed(1)} points).` });
        return;
      }

      // Check customer balance
      const customer = await db.getCustomerByPhone(cleanPhone);
      const currentPoints = customer?.pointsBalance || 0;
      if (currentPoints < points) {
        res.status(400).json({ 
          error: `Insufficient points! You entered ${points} pts, but only have ${currentPoints} pts available.`,
          currentPoints
        });
        return;
      }

      // Send OTP via SMS Leopard
      const { createAndSendPointsOtp } = await import('./src/server/smsLeopard.js');
      const otpSendResult = await createAndSendPointsOtp(cleanPhone, targetMachineId, points, litres, targetMl);

      if (!otpSendResult.success) {
        res.status(500).json({ error: otpSendResult.error || 'Failed to send verification SMS via SMS Leopard' });
        return;
      }

      res.json({
        success: true,
        status: 'OTP_SENT',
        message: `Security OTP sent to +${cleanPhone.slice(-4)} via SMS Leopard! Please enter the 4-digit code to dispense milk.`,
        pointsToRedeem: points,
        litres,
        targetMl,
        otpExpiresInSeconds: otpSendResult.otpExpiresInSeconds
      });
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  // POST: 100% Loyalty Points Milk Redemption (Zero M-Pesa cash required)
  app.post('/api/dispense/loyalty-buy', authenticateToken, requireAdminOrOperator, async (req: AuthRequest, res) => {
    try {
      const { machineId, phoneNumber, litres, pointsToUse } = req.body;
      if (!machineId || !phoneNumber || !litres) {
        res.status(400).json({ error: 'Missing required parameters: machineId, phoneNumber, litres.' });
        return;
      }

      const machine = await db.getMachineById(String(machineId));
      if (!machine) {
        res.status(404).json({ error: `Machine ${machineId} not found.` });
        return;
      }
      if (req.user?.role === 'operator' && machine.tenantId !== req.user.tenantId) {
        res.status(403).json({ error: 'Forbidden: Machine does not belong to your tenant.' });
        return;
      }

      const result = await createLoyaltyOnlyTransaction(
        machineId,
        phoneNumber,
        Number(litres),
        pointsToUse ? Number(pointsToUse) : undefined
      );
      res.json(result);
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  // ---------------------------------------------------------------------
  // 2.4 STATION ATTENDANT MANAGEMENT & DISPATCH PORTAL ENDPOINTS
  // ---------------------------------------------------------------------

  // GET: List station attendants (Admin only)
  app.get('/api/attendants', authenticateToken, requireAdmin, async (req: AuthRequest, res) => {
    try {
      const tenantId = req.query.tenantId ? String(req.query.tenantId) : undefined;
      const attendants = await db.getAttendantsByTenant(tenantId);
      res.json(attendants);
    } catch (err: any) {
      res.status(500).json({ error: 'Failed to load station attendants.' });
    }
  });

  const normalizeAttendantPhone = (raw: unknown): string => {
    const trimmed = typeof raw === 'string' ? raw.trim() : '';
    const digits = trimmed.replace(/\D/g, '');
    if (digits.length < 9) return '';
    if (digits.startsWith('0') && digits.length === 10) {
      return `254${digits.slice(1)}`;
    }
    if (digits.startsWith('254') && digits.length >= 11 && digits.length <= 13) {
      return digits;
    }
    return trimmed;
  };

  // POST: Create a station attendant login strictly assigned to specific vending station(s) (Admin only)
  app.post('/api/attendants', authenticateToken, requireAdmin, async (req: AuthRequest, res) => {
    try {
      const { firstName, lastName, phoneNumber, name, email, password, assignedMachineIds } = req.body || {};
      let cleanFirstName = typeof firstName === 'string' ? firstName.trim() : '';
      let cleanLastName = typeof lastName === 'string' ? lastName.trim() : '';
      if ((!cleanFirstName || !cleanLastName) && typeof name === 'string' && name.trim()) {
        const parts = name.trim().split(/\s+/);
        if (!cleanFirstName) cleanFirstName = parts[0] || '';
        if (!cleanLastName) cleanLastName = parts.slice(1).join(' ');
      }
      const cleanPhone = normalizeAttendantPhone(phoneNumber);
      const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
      const cleanPassword = typeof password === 'string' ? password : '';

      if (!cleanFirstName || !cleanLastName) {
        res.status(400).json({ error: 'First name and last name are required.' });
        return;
      }

      if (!cleanPhone) {
        res.status(400).json({ error: 'A valid phone number (at least 9 digits) is required.' });
        return;
      }

      if (!cleanEmail || !cleanEmail.includes('@') || cleanPassword.length < 6) {
        res.status(400).json({ error: 'Valid email and password (minimum 6 characters) are required.' });
        return;
      }

      const requestedMachineIds: string[] = Array.isArray(assignedMachineIds)
        ? Array.from(new Set(assignedMachineIds.map((id: any) => String(id).trim().toUpperCase()).filter(Boolean)))
        : [];

      if (requestedMachineIds.length === 0) {
        res.status(400).json({ error: 'Please assign at least one specific vending station to this attendant.' });
        return;
      }

      const assignedMachines: any[] = [];
      for (const mid of requestedMachineIds) {
        const found = await db.getMachineById(mid);
        if (!found) {
          res.status(404).json({ error: `Assigned vending station ${mid} not found.` });
          return;
        }
        assignedMachines.push(found);
      }

      const resolvedTenantId = assignedMachines[0].tenantId || 'tenant_01';

      const existing = await db.findUserByEmail(cleanEmail);
      if (existing) {
        res.status(409).json({ error: 'An account with this email already exists.' });
        return;
      }

      const fullName = `${cleanFirstName} ${cleanLastName}`.trim();
      const passwordHash = await bcrypt.hash(cleanPassword, 12);
      const created = await db.createUser({
        firstName: cleanFirstName,
        lastName: cleanLastName,
        name: fullName,
        phoneNumber: cleanPhone,
        email: cleanEmail,
        password: passwordHash,
        role: 'attendant',
        tenantId: resolvedTenantId,
        assignedMachineIds: requestedMachineIds
      });

      db.createLog({
        type: 'AUTH',
        severity: 'INFO',
        message: `Station attendant registered by Admin: ${fullName} (${cleanPhone}, ${cleanEmail}) assigned to ${requestedMachineIds.join(', ')}`,
        tenantId: resolvedTenantId
      });

      res.json({
        success: true,
        attendant: {
          id: created.id || created._id?.toString(),
          firstName: cleanFirstName,
          lastName: cleanLastName,
          name: fullName,
          phoneNumber: cleanPhone,
          email: cleanEmail,
          role: 'attendant',
          tenantId: resolvedTenantId,
          assignedMachineIds: requestedMachineIds
        }
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Failed to create attendant account.' });
    }
  });

  // PATCH: Edit an attendant's details and assigned vending station(s) (Admin only)
  app.patch('/api/attendants/:email', authenticateToken, requireAdmin, async (req: AuthRequest, res) => {
    try {
      const targetEmail = decodeURIComponent(String(req.params.email || '')).trim().toLowerCase();
      if (!targetEmail) {
        res.status(400).json({ error: 'Attendant email is required.' });
        return;
      }

      const existingUser = await db.findUserByEmail(targetEmail);
      if (!existingUser || existingUser.role !== 'attendant') {
        res.status(404).json({ error: 'Attendant account not found.' });
        return;
      }

      const { firstName, lastName, phoneNumber, assignedMachineIds, password } = req.body || {};
      const cleanFirstName = typeof firstName === 'string'
        ? firstName.trim()
        : (existingUser.firstName || String(existingUser.name || '').trim().split(/\s+/)[0] || '');
      const cleanLastName = typeof lastName === 'string'
        ? lastName.trim()
        : (existingUser.lastName || String(existingUser.name || '').trim().split(/\s+/).slice(1).join(' ') || '');

      if (!cleanFirstName || !cleanLastName) {
        res.status(400).json({ error: 'First name and last name are required.' });
        return;
      }

      const cleanPhone = phoneNumber !== undefined
        ? normalizeAttendantPhone(phoneNumber)
        : normalizeAttendantPhone(existingUser.phoneNumber || '');
      if (!cleanPhone) {
        res.status(400).json({ error: 'A valid phone number (at least 9 digits) is required.' });
        return;
      }

      const requestedMachineIds: string[] = Array.isArray(assignedMachineIds)
        ? Array.from(new Set(assignedMachineIds.map((id: any) => String(id).trim().toUpperCase()).filter(Boolean)))
        : [];

      if (requestedMachineIds.length === 0) {
        res.status(400).json({ error: 'Please select at least one specific vending station.' });
        return;
      }

      const assignedMachines: any[] = [];
      for (const mid of requestedMachineIds) {
        const found = await db.getMachineById(mid);
        if (!found) {
          res.status(404).json({ error: `Vending station ${mid} not found.` });
          return;
        }
        assignedMachines.push(found);
      }

      let passwordHash: string | undefined;
      if (password !== undefined && String(password).length > 0) {
        if (String(password).length < 6) {
          res.status(400).json({ error: 'New password must be at least 6 characters.' });
          return;
        }
        passwordHash = await bcrypt.hash(String(password), 12);
      }

      const resolvedTenantId = assignedMachines[0].tenantId || 'tenant_01';
      const fullName = `${cleanFirstName} ${cleanLastName}`.trim();
      const updated = await db.updateAttendantUser(targetEmail, {
        firstName: cleanFirstName,
        lastName: cleanLastName,
        name: fullName,
        phoneNumber: cleanPhone,
        assignedMachineIds: requestedMachineIds,
        tenantId: resolvedTenantId,
        ...(passwordHash ? { passwordHash } : {})
      });

      if (!updated) {
        res.status(404).json({ error: 'Attendant account not found.' });
        return;
      }

      db.createLog({
        type: 'AUTH',
        severity: 'INFO',
        message: `Station attendant updated by Admin: ${fullName} (${cleanPhone}, ${targetEmail}) -> stations ${requestedMachineIds.join(', ')}`,
        tenantId: resolvedTenantId
      });

      res.json({
        success: true,
        attendant: {
          email: updated.email,
          firstName: updated.firstName || cleanFirstName,
          lastName: updated.lastName || cleanLastName,
          name: updated.name || fullName,
          phoneNumber: updated.phoneNumber || cleanPhone,
          role: 'attendant',
          tenantId: resolvedTenantId,
          assignedMachineIds: requestedMachineIds
        }
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Failed to update attendant account.' });
    }
  });

  // DELETE: Remove a station attendant account (Admin only)
  app.delete('/api/attendants/:email', authenticateToken, requireAdmin, async (req: AuthRequest, res) => {
    try {
      const targetEmail = decodeURIComponent(String(req.params.email || '')).trim().toLowerCase();
      if (!targetEmail) {
        res.status(400).json({ error: 'Attendant email is required.' });
        return;
      }

      const result = await db.deleteAttendantUser(targetEmail);
      if (!result.deletedCount) {
        res.status(404).json({ error: 'Attendant account not found.' });
        return;
      }

      res.json({ success: true, message: `Attendant ${targetEmail} removed.` });
    } catch (err: any) {
      res.status(500).json({ error: 'Failed to remove attendant account.' });
    }
  });

  async function getEffectiveAttendantMachineSet(reqUser: NonNullable<AuthRequest['user']>): Promise<Set<string>> {
    const dbUser = await db.findUserByEmail(reqUser.email);
    const rawIds = Array.isArray(dbUser?.assignedMachineIds)
      ? dbUser.assignedMachineIds
      : (Array.isArray(reqUser.assignedMachineIds) ? reqUser.assignedMachineIds : []);
    return new Set(rawIds.map((id: any) => String(id).trim().toUpperCase()).filter(Boolean));
  }

  // GET: Attendant Dispatch Queue (Paid orders waiting for attendant dispense, active pours, and completed today)
  app.get('/api/attendant/orders', authenticateToken, async (req: AuthRequest, res) => {
    try {
      if (!req.user) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }

      const role = req.user.role;
      const tenantId = (role === 'admin' || role === 'attendant') ? undefined : req.user.tenantId;
      let machines = await db.getMachines(tenantId);

      // Strictly lock attendants to ONLY their assigned vending station(s) — never show unassigned stations
      if (role === 'attendant') {
        const assignedSet = await getEffectiveAttendantMachineSet(req.user);
        machines = machines.filter((m: any) => assignedSet.has(String(m.machineId || '').toUpperCase()));
      }

      const machineIdFilter = req.query.machineId ? String(req.query.machineId).trim().toUpperCase() : '';
      const allowedMachineIds = new Set(machines.map((m: any) => m.machineId));
      const activeMachineIds = machineIdFilter && allowedMachineIds.has(machineIdFilter)
        ? new Set([machineIdFilter])
        : allowedMachineIds;

      const machineMap: Record<string, any> = {};
      machines.forEach((m: any) => {
        machineMap[m.machineId] = m;
      });

      const allTxs = await db.getTransactions(250, tenantId);
      const scopedTxs = allTxs.filter((t: any) => activeMachineIds.has(t.machineId));

      const enrichOrder = (t: any) => {
        const m = machineMap[t.machineId];
        return {
          transactionId: t.transactionId,
          machineId: t.machineId,
          machineName: m?.name || t.machineId,
          machineLocation: m?.location || '',
          town: m?.town || '',
          zone: m?.zone || '',
          phoneNumber: t.phoneNumber,
          amount: Number(t.amount || 0),
          mlDispensed: Number(t.mlDispensed || 0),
          litres: Number(((t.mlDispensed || 0) / 1000).toFixed(2)),
          status: t.status,
          isPinRedeemed: Boolean(t.isPinRedeemed),
          dispensePin: t.dispensePin || '',
          mpesaReceiptNumber: t.mpesaReceiptNumber || '',
          paymentMethod: t.paymentMethod || 'MPESA',
          dispensedVia: t.dispensedVia || 'DIRECT',
          dispensedBy: t.dispensedBy || '',
          createdAt: t.createdAt,
          updatedAt: t.updatedAt,
          completedAt: t.completedAt || ''
        };
      };

      // Orders paid by customer and awaiting attendant click (oldest-first FIFO so next customer in line appears first)
      const readyOrders = scopedTxs
        .filter((t: any) => t.status === 'PAID' && !t.isPinRedeemed)
        .sort((a: any, b: any) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())
        .map(enrichOrder);

      // Orders where attendant already tapped Dispense and ATM pour is active / awaiting completion confirmation
      const dispensingOrders = scopedTxs
        .filter((t: any) => (t.status === 'PAID' && t.isPinRedeemed) || t.status === 'DISPENSED')
        .sort((a: any, b: any) => new Date(b.updatedAt || b.createdAt).getTime() - new Date(a.updatedAt || a.createdAt).getTime())
        .map(enrichOrder);

      const startOfToday = new Date();
      startOfToday.setHours(0, 0, 0, 0);

      const allCompletedToday = scopedTxs
        .filter((t: any) => t.status === 'COMPLETED' && new Date(t.completedAt || t.updatedAt || t.createdAt) >= startOfToday)
        .sort((a: any, b: any) => new Date(b.completedAt || b.updatedAt || b.createdAt).getTime() - new Date(a.completedAt || a.updatedAt || a.createdAt).getTime())
        .map(enrichOrder);

      const completedToday = allCompletedToday.slice(0, 50);

      // Milk deliveries / restocks recorded today for the scoped stations
      const allDeliveries = await db.getMilkDeliveryLogs(tenantId, undefined, 100);
      const deliveriesToday = allDeliveries.filter(
        (d: any) => activeMachineIds.has(d.machineId) && new Date(d.createdAt) >= startOfToday
      );

      // Per-ATM Daily Sales & Stock Reconciliation
      const dailyByMachine = machines
        .filter((m: any) => activeMachineIds.has(m.machineId))
        .map((m: any) => {
          const machineTxs = allCompletedToday.filter((t) => t.machineId === m.machineId);
          const machineDeliveries = deliveriesToday.filter((d: any) => d.machineId === m.machineId);

          let mpesaKes = 0;
          let cardKes = 0;
          let cashKes = 0;
          let otherKes = 0;
          let totalLitres = 0;

          for (const t of machineTxs) {
            totalLitres += t.litres;
            const method = t.paymentMethod || 'MPESA';
            if (method === 'CASH_ATTENDANT') {
              cashKes += t.amount;
            } else if (method === 'RFID_CASH') {
              cardKes += t.amount;
            } else if (method === 'MPESA') {
              mpesaKes += t.amount;
            } else {
              otherKes += t.amount;
            }
          }

          const milkReceivedLitres = Number(
            machineDeliveries.reduce((sum: number, d: any) => sum + Number(d.litresAdded || 0), 0).toFixed(2)
          );

          return {
            machineId: m.machineId,
            machineName: m.name,
            location: m.location || '',
            town: m.town || '',
            zone: m.zone || '',
            stock: Number(m.stock || 0),
            capacity: Number(m.capacity || 0),
            pricePerLitre: Number(m.pricePerLitre || 0),
            lowStockLimit: Number(m.lowStockLimit ?? 15),
            status: m.status || 'offline',
            isDisabled: Boolean(m.isDisabled),
            mpesaKes,
            cardKes,
            cashKes,
            otherKes,
            totalKes: mpesaKes + cardKes + cashKes + otherKes,
            totalLitres: Number(totalLitres.toFixed(2)),
            completedCount: machineTxs.length,
            milkReceivedLitres
          };
        });

      const litresCompletedToday = Number(
        allCompletedToday.reduce((sum: number, t: any) => sum + (t.litres || 0), 0).toFixed(2)
      );
      const salesKesToday = allCompletedToday.reduce((sum: number, t: any) => sum + (t.amount || 0), 0);
      const cashKesToday = allCompletedToday
        .filter((t: any) => t.paymentMethod === 'CASH_ATTENDANT')
        .reduce((sum: number, t: any) => sum + (t.amount || 0), 0);
      const cardKesToday = allCompletedToday
        .filter((t: any) => t.paymentMethod === 'RFID_CASH')
        .reduce((sum: number, t: any) => sum + (t.amount || 0), 0);
      const mpesaKesToday = allCompletedToday
        .filter((t: any) => (t.paymentMethod || 'MPESA') === 'MPESA')
        .reduce((sum: number, t: any) => sum + (t.amount || 0), 0);
      const milkReceivedToday = Number(
        deliveriesToday.reduce((sum: number, d: any) => sum + Number(d.litresAdded || 0), 0).toFixed(2)
      );

      res.json({
        machines,
        readyOrders,
        dispensingOrders,
        completedToday,
        deliveriesToday,
        dailyByMachine,
        mqttConnected: getMqttConnectionStatus(),
        stats: {
          readyCount: readyOrders.length,
          dispensingCount: dispensingOrders.length,
          completedTodayCount: allCompletedToday.length,
          litresCompletedToday,
          salesKesToday,
          cashKesToday,
          cardKesToday,
          mpesaKesToday,
          milkReceivedToday
        }
      });
    } catch (err: any) {
      res.status(500).json({ error: 'Failed to load attendant dispatch queue.' });
    }
  });

  // POST: Attendant presses Dispense when customer is ready at the ATM
  app.post('/api/attendant/orders/:transactionId/dispense', authenticateToken, async (req: AuthRequest, res) => {
    try {
      if (!req.user) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }

      const { transactionId } = req.params;
      const tx = await db.findTransactionById(transactionId);
      if (!tx) {
        res.status(404).json({ error: `Order ${transactionId} not found.` });
        return;
      }

      if (req.user.role !== 'admin' && req.user.role !== 'attendant' && tx.tenantId !== req.user.tenantId) {
        res.status(403).json({ error: 'Forbidden: Order belongs to another merchant tenant.' });
        return;
      }

      if (req.user.role === 'attendant') {
        const assignedSet = await getEffectiveAttendantMachineSet(req.user);
        if (!assignedSet.has(String(tx.machineId || '').toUpperCase())) {
          res.status(403).json({ error: `Forbidden: You are not assigned to station ${tx.machineId}.` });
          return;
        }
      }

      if (tx.status === 'COMPLETED') {
        res.status(400).json({ error: 'This sale has already been completed.' });
        return;
      }

      if (tx.status !== 'PAID') {
        res.status(400).json({ error: `Cannot dispense order in status ${tx.status}. Payment must be PAID first.` });
        return;
      }

      const machine = await db.getMachineById(tx.machineId);
      if (!machine) {
        res.status(404).json({ error: `Assigned ATM ${tx.machineId} not found.` });
        return;
      }

      if (machine.isDisabled) {
        res.status(400).json({ error: `${machine.name} is currently disabled for maintenance.` });
        return;
      }

      const requiredLitres = Number(tx.mlDispensed || 0) / 1000;
      if (Number(machine.stock || 0) < requiredLitres) {
        res.status(400).json({
          error: `Insufficient tank stock at ${machine.name} (${Number(machine.stock || 0).toFixed(1)}L available, needs ${requiredLitres.toFixed(2)}L).`
        });
        return;
      }

      const attendantName = req.user.name || req.user.email;
      const updatedTx = await db.redeemTransactionPin(tx.transactionId, 'ATTENDANT', attendantName);

      // Dispatch MQTT DISPENSE command down to physical ESP32 ATM
      sendDispenseCommand(tx.machineId, tx.transactionId, tx.mlDispensed);

      db.createLog({
        type: 'MACHINE',
        severity: 'INFO',
        message: `Attendant ${attendantName} pressed Dispense for order ${tx.transactionId} (${tx.mlDispensed}ml) at ${machine.name}`,
        machineId: tx.machineId,
        transactionId: tx.transactionId,
        tenantId: tx.tenantId
      });

      wsManager.broadcast({
        type: 'TRANSACTION_UPDATED',
        data: updatedTx
      });

      // If caller requests instant completion or when confirming offline manual pour
      const completeImmediately = Boolean(req.body?.completeSale);
      let completedResult = null;
      if (completeImmediately) {
        completedResult = await processMachineDispenseCompletion(
          tx.machineId,
          tx.transactionId,
          tx.mlDispensed,
          attendantName
        );
      }

      res.json({
        success: true,
        mqttConnected: getMqttConnectionStatus(),
        status: completedResult ? 'COMPLETED' : 'PAID',
        isPinRedeemed: true,
        message: completedResult
          ? `Dispensed ${requiredLitres.toFixed(2)}L and completed sale ${tx.transactionId}.`
          : `Dispense command sent to ${machine.name} for ${requiredLitres.toFixed(2)}L.`,
        transaction: completedResult?.transaction || updatedTx
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Failed to dispatch dispense command.' });
    }
  });

  // POST: Attendant confirms pour finished and marks the sale COMPLETED (deducts stock idempotently)
  app.post('/api/attendant/orders/:transactionId/complete', authenticateToken, async (req: AuthRequest, res) => {
    try {
      if (!req.user) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }

      const { transactionId } = req.params;
      const tx = await db.findTransactionById(transactionId);
      if (!tx) {
        res.status(404).json({ error: `Order ${transactionId} not found.` });
        return;
      }

      if (req.user.role !== 'admin' && req.user.role !== 'attendant' && tx.tenantId !== req.user.tenantId) {
        res.status(403).json({ error: 'Forbidden: Order belongs to another merchant tenant.' });
        return;
      }

      if (req.user.role === 'attendant') {
        const assignedSet = await getEffectiveAttendantMachineSet(req.user);
        if (!assignedSet.has(String(tx.machineId || '').toUpperCase())) {
          res.status(403).json({ error: `Forbidden: You are not assigned to station ${tx.machineId}.` });
          return;
        }
      }

      if (tx.status === 'COMPLETED') {
        res.json({
          success: true,
          alreadyCompleted: true,
          message: `Order ${transactionId} is already completed.`,
          transaction: tx
        });
        return;
      }

      if (tx.status !== 'PAID' && tx.status !== 'DISPENSED') {
        res.status(400).json({ error: `Cannot complete order in status ${tx.status}.` });
        return;
      }

      const attendantName = req.user.name || req.user.email;
      const completed = await processMachineDispenseCompletion(
        tx.machineId,
        tx.transactionId,
        tx.mlDispensed,
        attendantName
      );

      if (!completed) {
        res.status(400).json({ error: 'Could not complete order.' });
        return;
      }

      res.json({
        success: true,
        message: `Sale ${tx.transactionId} completed (${(tx.mlDispensed / 1000).toFixed(2)}L).`,
        transaction: completed.transaction,
        remainingStock: completed.machine?.stock
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Failed to complete sale.' });
    }
  });

  // POST: Attendant logs milk quantity received / restock for an assigned ATM
  app.post('/api/attendant/machines/:machineId/restock', authenticateToken, async (req: AuthRequest, res) => {
    try {
      if (!req.user) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }

      const machineId = String(req.params.machineId || '').trim().toUpperCase();
      const machine = await db.getMachineById(machineId);
      if (!machine) {
        res.status(404).json({ error: `Station ${machineId} not found.` });
        return;
      }

      if (req.user.role !== 'admin' && req.user.role !== 'attendant' && machine.tenantId !== req.user.tenantId) {
        res.status(403).json({ error: 'Forbidden: Station belongs to another merchant tenant.' });
        return;
      }

      if (req.user.role === 'attendant') {
        const assignedSet = await getEffectiveAttendantMachineSet(req.user);
        if (!assignedSet.has(machineId)) {
          res.status(403).json({ error: `Forbidden: You are not assigned to station ${machineId}.` });
          return;
        }
      }

      const litresAdded = Number(req.body?.litresAdded);
      if (!Number.isFinite(litresAdded) || litresAdded <= 0 || litresAdded > 1000) {
        res.status(400).json({ error: 'Please enter a valid milk quantity received between 0.1 and 1000 litres.' });
        return;
      }

      const previousStock = Number(machine.stock || 0);
      const capacity = Number(machine.capacity || 0);
      const proposedStock = Number((previousStock + litresAdded).toFixed(2));

      if (capacity > 0 && proposedStock > capacity) {
        const headroom = Math.max(0, Number((capacity - previousStock).toFixed(2)));
        res.status(400).json({
          error: `Exceeds tank capacity (${capacity}L). Current stock is ${previousStock.toFixed(1)}L, max you can add is ${headroom}L.`
        });
        return;
      }

      const updatedMachine = await db.updateMachineStock(machineId, litresAdded);
      const recordedBy = req.user.name || req.user.email;
      const supplier = req.body?.supplier ? String(req.body.supplier).trim().slice(0, 80) : '';
      const notes = req.body?.notes ? String(req.body.notes).trim().slice(0, 160) : '';

      const delivery = await db.createMilkDeliveryLog({
        machineId,
        machineName: machine.name,
        litresAdded: Number(litresAdded.toFixed(2)),
        previousStock,
        newStock: Number(updatedMachine?.stock ?? proposedStock),
        supplier,
        notes,
        recordedBy,
        tenantId: machine.tenantId || req.user.tenantId || 'tenant_01'
      });

      await sendConfigUpdateCommand(machineId, {
        stock: Number(updatedMachine?.stock ?? proposedStock),
        pricePerLitre: machine.pricePerLitre,
        capacity: machine.capacity,
        lowStockLimit: machine.lowStockLimit,
        productType: machine.productType
      });

      db.createLog({
        type: 'MACHINE',
        severity: 'INFO',
        message: `Milk received at ${machine.name}: +${litresAdded.toFixed(1)}L by ${recordedBy}${supplier ? ` (Supplier: ${supplier})` : ''}. Tank now ${Number(updatedMachine?.stock ?? proposedStock).toFixed(1)}L/${capacity}L.`,
        machineId,
        tenantId: machine.tenantId
      });

      wsManager.broadcast({
        type: 'MACHINES_LIST_UPDATED',
        data: updatedMachine
      });

      res.json({
        success: true,
        message: `Added ${litresAdded.toFixed(1)}L to ${machine.name}. Tank balance is now ${Number(updatedMachine?.stock ?? proposedStock).toFixed(1)}L.`,
        delivery,
        machine: updatedMachine
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Failed to record milk delivery.' });
    }
  });

  // POST: Attendant records a walk-up cash sale and triggers dispense
  app.post('/api/attendant/cash-sale', authenticateToken, async (req: AuthRequest, res) => {
    try {
      if (!req.user) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }

      const machineId = String(req.body?.machineId || '').trim().toUpperCase();
      if (!machineId) {
        res.status(400).json({ error: 'machineId is required.' });
        return;
      }

      const machine = await db.getMachineById(machineId);
      if (!machine) {
        res.status(404).json({ error: `Station ${machineId} not found.` });
        return;
      }

      if (req.user.role !== 'admin' && req.user.role !== 'attendant' && machine.tenantId !== req.user.tenantId) {
        res.status(403).json({ error: 'Forbidden: Station belongs to another merchant tenant.' });
        return;
      }

      if (req.user.role === 'attendant') {
        const assignedSet = await getEffectiveAttendantMachineSet(req.user);
        if (!assignedSet.has(machineId)) {
          res.status(403).json({ error: `Forbidden: You are not assigned to station ${machineId}.` });
          return;
        }
      }

      if (machine.isDisabled) {
        res.status(400).json({ error: `${machine.name} is currently disabled for maintenance.` });
        return;
      }

      const pricePerLitre = Number(machine.pricePerLitre || 75);
      const rawAmount = req.body?.amount !== undefined && req.body?.amount !== '' ? Number(req.body.amount) : NaN;
      const rawLitres = req.body?.litres !== undefined && req.body?.litres !== '' ? Number(req.body.litres) : NaN;

      let finalAmount = 0;
      let litres = 0;

      if (Number.isFinite(rawLitres) && rawLitres > 0) {
        litres = Number(rawLitres.toFixed(2));
        finalAmount = Math.max(1, Math.round(litres * pricePerLitre));
      } else if (Number.isFinite(rawAmount) && rawAmount > 0) {
        finalAmount = Math.round(rawAmount);
        litres = Number((finalAmount / pricePerLitre).toFixed(2));
      } else {
        res.status(400).json({ error: 'Enter a valid quantity in litres or cash amount in KES.' });
        return;
      }

      if (litres < 0.1 || litres > 200) {
        res.status(400).json({ error: 'Cash sale volume must be between 0.1L and 200L.' });
        return;
      }

      const mlDispensed = Math.round(litres * 1000);
      const currentStock = Number(machine.stock || 0);
      if (currentStock < litres) {
        res.status(400).json({
          error: `Insufficient tank stock at ${machine.name} (${currentStock.toFixed(1)}L left, requested ${litres.toFixed(2)}L).`
        });
        return;
      }

      // Normalize optional customer phone for loyalty tracking without colliding with DUMMY_PHONE_NUMBERS
      let storedPhone = 'WALKIN_CASH';
      let hasLoyaltyPhone = false;
      const rawPhone = String(req.body?.phoneNumber || '').replace(/[^0-9]/g, '');
      if (rawPhone.length >= 9) {
        const normalized = rawPhone.startsWith('254')
          ? rawPhone
          : rawPhone.startsWith('0')
            ? `254${rawPhone.slice(1)}`
            : `254${rawPhone}`;
        if (normalized.length === 12) {
          storedPhone = normalized;
          hasLoyaltyPhone = true;
        }
      }

      const attendantName = req.user.name || req.user.email;
      const transactionId = `CASH-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`;
      const nowIso = new Date().toISOString();

      const tx = await db.createTransaction({
        transactionId,
        machineId,
        phoneNumber: storedPhone,
        amount: finalAmount,
        mlDispensed,
        status: 'COMPLETED',
        paymentMethod: 'CASH_ATTENDANT',
        dispensedVia: 'ATTENDANT',
        dispensedBy: attendantName,
        isPinRedeemed: true,
        completedAt: nowIso,
        tenantId: machine.tenantId || req.user.tenantId || 'tenant_01'
      });

      const updatedMachine = await db.updateMachineStock(machineId, -litres);
      sendDispenseCommand(machineId, transactionId, mlDispensed);

      if (hasLoyaltyPhone) {
        await awardPointsForPurchase(storedPhone, finalAmount, transactionId, mlDispensed, machine.tenantId);
      }

      db.createLog({
        type: 'PAYMENT',
        severity: 'INFO',
        message: `Walk-up cash sale completed by ${attendantName} at ${machine.name}: ${litres.toFixed(2)}L (KES ${finalAmount})`,
        machineId,
        transactionId,
        tenantId: machine.tenantId
      });

      wsManager.broadcast({ type: 'TRANSACTION_CREATED', data: tx });
      wsManager.broadcast({ type: 'MACHINES_LIST_UPDATED', data: updatedMachine });

      res.json({
        success: true,
        mqttConnected: getMqttConnectionStatus(),
        message: `Cash sale completed: ${litres.toFixed(2)}L (KES ${finalAmount.toLocaleString()}) at ${machine.name}.`,
        transaction: tx,
        remainingStock: updatedMachine?.stock
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Failed to record walk-up cash sale.' });
    }
  });

  // ---------------------------------------------------------------------
  // 2.5 RFID CARDS & CASH DISPENSE ENDPOINTS
  // ---------------------------------------------------------------------

  // GET: List all RFID cards for tenant
  app.get('/api/rfid/cards', authenticateToken, requireAdminOrOperator, async (req: AuthRequest, res) => {
    try {
      const tenantId = req.user?.role === 'admin' ? undefined : req.user?.tenantId;
      const cards = await db.getRfidCards(tenantId);
      res.json(cards);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // POST: Register or update an RFID card (Tenant ownership checked)
  app.post('/api/rfid/cards', authenticateToken, requireAdminOrOperator, async (req: AuthRequest, res) => {
    try {
      const tenantId = req.user?.role === 'admin' && req.body.tenantId ? String(req.body.tenantId) : (req.user?.tenantId || 'tenant_01');
      const { cardUid, cardNumber, cardType, customerPhone, customerName, initialBalance, notes, assignedMachineId } = req.body;

      if (!cardUid) {
        res.status(400).json({ error: 'cardUid is required' });
        return;
      }

      const cleanUid = String(cardUid).trim().toUpperCase();
      const existing = await db.getRfidCardByUid(cleanUid);

      if (existing && req.user?.role === 'operator' && existing.tenantId !== req.user.tenantId) {
        res.status(403).json({ error: 'Forbidden: This RFID card belongs to another tenant.' });
        return;
      }

      const safeBalance = existing ? Number(existing.balance || 0) : Math.max(0, Number(initialBalance || 0));
      const allowedStatus = ['ACTIVE', 'BLOCKED', 'LOST'].includes(String(req.body.status)) ? req.body.status : (existing?.status || 'ACTIVE');
      const allowedType = ['CUSTOMER', 'MASTER_ATTENDANT', 'ATTENDANT', 'ADMIN'].includes(String(cardType)) ? cardType : (existing?.cardType || 'CUSTOMER');

      const saved = await db.saveRfidCard({
        cardUid: cleanUid,
        cardNumber: cardNumber || (existing?.cardNumber || `KORA-${Math.floor(1000 + Math.random() * 9000)}`),
        cardType: allowedType,
        customerPhone: customerPhone !== undefined ? String(customerPhone) : (existing?.customerPhone || ''),
        customerName: customerName !== undefined ? String(customerName) : (existing?.customerName || ''),
        balance: safeBalance,
        status: allowedStatus,
        tenantId: existing ? existing.tenantId : tenantId,
        assignedMachineId: (allowedType === 'CUSTOMER') ? null : (assignedMachineId || existing?.assignedMachineId || null),
        notes: notes !== undefined ? String(notes) : (existing?.notes || '')
      });

      // If phone is provided, ensure customer record exists in DB
      if (saved.customerPhone && saved.customerPhone !== '254700000000') {
        const cust = await db.getCustomerByPhone(saved.customerPhone);
        if (!cust) {
          await db.upsertCustomer({
            phoneNumber: saved.customerPhone,
            name: saved.customerName || 'RFID Customer',
            tenantId: saved.tenantId,
            pointsBalance: 0,
            notes: `Registered with RFID Card ${saved.cardNumber || saved.cardUid}`
          });
        }
      }

      res.json(saved);
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  // POST: Top up an RFID Card with Cash (or M-Pesa over counter)
  app.post('/api/rfid/topup', authenticateToken, requireAdminOrOperator, async (req: AuthRequest, res) => {
    try {
      const { cardUid, amount, paymentMethod, notes } = req.body;
      if (!cardUid || !amount) {
        res.status(400).json({ error: 'cardUid and amount are required' });
        return;
      }

      const card = await db.getRfidCardByUid(String(cardUid).trim().toUpperCase());
      if (!card) {
        res.status(404).json({ error: 'RFID card not found.' });
        return;
      }
      if (req.user?.role === 'operator' && card.tenantId !== req.user.tenantId) {
        res.status(403).json({ error: 'Forbidden: You cannot top up another tenant\'s RFID card.' });
        return;
      }

      const performedBy = req.user?.name || 'Operator';
      const result = await topUpRfidCardWithCash(
        card.cardUid,
        Number(amount),
        performedBy,
        paymentMethod || 'CASH',
        notes || ''
      );

      res.json(result);
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  // POST: Customer Self-Service M-Pesa STK Top-up for RFID card (initiates real STK Push; balance credited only on callback)
  app.post('/api/rfid/self-topup', otpPinLimiter, async (req: AuthRequest, res) => {
    try {
      const authHeader = req.headers['authorization'];
      const bearer = authHeader && authHeader.split(' ')[1];
      if (!bearer) {
        res.status(401).json({ error: 'Please sign in to the Koracard Portal before initiating an M-Pesa top-up.' });
        return;
      }

      const portalSession = verifyCustomerPortalToken(bearer);
      const staffUser = portalSession ? null : verifyJwtToken(bearer);
      if (!portalSession && !staffUser) {
        res.status(401).json({ error: 'Invalid or expired authorization token.' });
        return;
      }

      const { cardIdentifier, phoneNumber, amount } = req.body;
      if (!cardIdentifier || !amount) {
        res.status(400).json({ error: 'cardIdentifier (Card Number / Tag UID) and amount are required' });
        return;
      }

      const cleanId = String(cardIdentifier).trim().toUpperCase();
      const allCards = await db.getRfidCards();
      const targetCard = allCards.find((c: any) =>
        c.cardUid.toUpperCase() === cleanId ||
        (c.cardNumber && c.cardNumber.toUpperCase() === cleanId)
      );

      if (!targetCard) {
        res.status(404).json({ error: `Card [${cleanId}] not found.` });
        return;
      }

      if (portalSession && portalSession.cardUid !== targetCard.cardUid.toUpperCase()) {
        res.status(403).json({ error: 'Forbidden: Portal token does not match this card.' });
        return;
      }
      if (staffUser && staffUser.role === 'operator' && targetCard.tenantId !== staffUser.tenantId) {
        res.status(403).json({ error: 'Forbidden: Card belongs to another tenant.' });
        return;
      }

      const result = await customerSelfTopUpRfidCard({
        cardIdentifier,
        phoneNumber,
        amount: Number(amount)
      });

      res.json(result);
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  // GET: Customer checks live M-Pesa STK status for their pending card top-up
  app.get('/api/rfid/customer/topup/:topUpId', async (req: AuthRequest, res) => {
    try {
      const authHeader = req.headers['authorization'];
      const bearer = authHeader && authHeader.split(' ')[1];
      if (!bearer) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }

      const portalSession = verifyCustomerPortalToken(bearer);
      const staffUser = portalSession ? null : verifyJwtToken(bearer);
      if (!portalSession && !staffUser) {
        res.status(401).json({ error: 'Invalid or expired authorization token.' });
        return;
      }

      const topUpId = String(req.params.topUpId || '').trim();
      let topUp = await db.findWalletTopUpById(topUpId);
      if (!topUp) {
        res.status(404).json({ error: 'Top-up request not found.' });
        return;
      }

      if (portalSession && portalSession.cardUid !== String(topUp.rfidCardUid || '').trim().toUpperCase()) {
        res.status(403).json({ error: 'Forbidden: Token does not match this card top-up.' });
        return;
      }

      // Expire stale pending STK requests after 2 minutes so the UI stops polling cleanly
      if (topUp.status === 'PENDING' && topUp.createdAt) {
        const ageMs = Date.now() - new Date(topUp.createdAt).getTime();
        if (ageMs > 120_000) {
          topUp = await db.updateWalletTopUpStatus(topUpId, 'FAILED', {
            errorReason: 'M-Pesa request expired. You did not enter your M-Pesa PIN in time.'
          });
        }
      }

      const card = topUp.rfidCardUid ? await db.getRfidCardByUid(topUp.rfidCardUid) : null;

      res.json({
        topUpId: topUp.topUpId,
        status: topUp.status,
        amount: topUp.amount,
        mpesaReceiptNumber: topUp.mpesaReceiptNumber || '',
        errorReason: topUp.errorReason || '',
        cardBalance: card ? card.balance : undefined
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Failed to check card top-up status.' });
    }
  });

  // POST: Customer Card Portal Login via Koracard Number + Registered Phone Verification
  app.post('/api/rfid/customer/login', authLimiter, async (req, res) => {
    try {
      const { cardNumber, phone } = req.body;
      if (!cardNumber || !String(cardNumber).trim()) {
        res.status(400).json({ error: 'Please enter your Koracard Number (e.g. KORA-8801) or Tag UID.' });
        return;
      }

      const cleanCard = String(cardNumber).trim().toUpperCase();
      const allCards = await db.getRfidCards();
      const card = allCards.find((c: any) => 
        c.cardUid.toUpperCase() === cleanCard ||
        (c.cardNumber && c.cardNumber.toUpperCase() === cleanCard)
      );

      if (!card) {
        res.status(404).json({ error: `Card [${cleanCard}] was not found in the system. Please verify your Koracard number.` });
        return;
      }

      if (card.status === 'BLOCKED') {
        res.status(403).json({ error: `Card [${cleanCard}] has been blocked. Please contact kiosk management.` });
        return;
      }

      if (card.status === 'LOST') {
        res.status(403).json({ error: `Card [${cleanCard}] has been flagged as lost.` });
        return;
      }

      // Require matching registered phone when card has a registered phone number
      const hasRegisteredPhone = Boolean(card.customerPhone && card.customerPhone.trim() && card.customerPhone.trim() !== '254700000000');
      if (hasRegisteredPhone) {
        const cleanInputPhone = String(phone || '').trim().replace(/[^0-9]/g, '');
        const cleanStoredPhone = String(card.customerPhone).replace(/[^0-9]/g, '');
        if (!cleanInputPhone || cleanInputPhone.length < 6) {
          res.status(401).json({ error: 'Please enter the phone number registered to this card.' });
          return;
        }
        if (!cleanStoredPhone.endsWith(cleanInputPhone.slice(-6)) && !cleanInputPhone.endsWith(cleanStoredPhone.slice(-6))) {
          res.status(401).json({ error: 'Phone number does not match the registered phone for this card.' });
          return;
        }
      }

      const portalToken = generateCustomerPortalToken(card.cardUid);

      res.json({
        success: true,
        portalToken,
        message: `Welcome back, ${card.customerName || 'Valued Customer'}!`,
        card: {
          cardUid: card.cardUid,
          cardNumber: card.cardNumber,
          cardType: card.cardType,
          customerName: card.customerName,
          customerPhone: card.customerPhone,
          balance: card.balance,
          status: card.status,
          totalDispensedLitres: card.totalDispensedLitres,
          lastTappedAt: card.lastTappedAt
        }
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Login failed' });
    }
  });

  // GET: Customer Card Full Portal Details (Requires customer portalToken or staff JWT)
  app.get('/api/rfid/customer/portal/:identifier', async (req: AuthRequest, res) => {
    try {
      const authHeader = req.headers['authorization'];
      const bearer = authHeader && authHeader.split(' ')[1];
      if (!bearer) {
        res.status(401).json({ error: 'Authentication required to view card portal details.' });
        return;
      }

      const portalSession = verifyCustomerPortalToken(bearer);
      const staffUser = portalSession ? null : verifyJwtToken(bearer);
      if (!portalSession && !staffUser) {
        res.status(401).json({ error: 'Invalid or expired card portal session.' });
        return;
      }

      const cleanId = String(req.params.identifier).trim().toUpperCase();
      const allCards = await db.getRfidCards();
      const card = allCards.find((c: any) => 
        c.cardUid.toUpperCase() === cleanId ||
        (c.cardNumber && c.cardNumber.toUpperCase() === cleanId)
      );

      if (!card) {
        res.status(404).json({ error: `Card [${cleanId}] not found.` });
        return;
      }

      if (portalSession && portalSession.cardUid !== card.cardUid.toUpperCase()) {
        res.status(403).json({ error: 'Forbidden: Portal token does not match requested card.' });
        return;
      }
      if (staffUser && staffUser.role === 'operator' && card.tenantId !== staffUser.tenantId) {
        res.status(403).json({ error: 'Forbidden: Card belongs to another tenant.' });
        return;
      }

      const { transactions, topUps } = await db.getCardHistory(card.cardUid, card.cardNumber, card.customerPhone);
      const machines = await db.getMachines(card.tenantId);
      const machineMap: Record<string, { name: string; location: string; pricePerLitre: number }> = {};
      machines.forEach((m: any) => {
        machineMap[m.machineId] = { name: m.name, location: m.location, pricePerLitre: m.pricePerLitre };
      });

      // Enrich transactions with machine name
      const enrichedTransactions = transactions.map((t: any) => ({
        ...t,
        machineName: machineMap[t.machineId]?.name || t.machineId,
        machineLocation: machineMap[t.machineId]?.location || '',
        pricePerLitre: machineMap[t.machineId]?.pricePerLitre || 70
      }));

      let loyaltyInfo = null;
      if (card.customerPhone) {
        const cust = await db.getCustomerByPhone(card.customerPhone);
        if (cust) {
          loyaltyInfo = {
            pointsBalance: cust.pointsBalance || 0,
            totalSpent: cust.totalSpent || 0,
            totalLitres: cust.totalLitres || 0
          };
        }
      }

      res.json({
        card: {
          cardUid: card.cardUid,
          cardNumber: card.cardNumber,
          cardType: card.cardType,
          customerName: card.customerName,
          customerPhone: card.customerPhone,
          balance: card.balance,
          status: card.status,
          totalDispensedLitres: card.totalDispensedLitres,
          lastTappedAt: card.lastTappedAt,
          createdAt: card.createdAt
        },
        transactions: enrichedTransactions,
        topUps,
        loyalty: loyaltyInfo
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Error loading card history' });
    }
  });

  // GET: Public card status lookup (Exact card ID only, PII & balance redacted)
  app.get('/api/rfid/lookup/:identifier', otpPinLimiter, async (req, res) => {
    try {
      const cleanId = String(req.params.identifier).trim().toUpperCase();
      const allCards = await db.getRfidCards();
      const card = allCards.find((c: any) => 
        c.cardUid.toUpperCase() === cleanId ||
        (c.cardNumber && c.cardNumber.toUpperCase() === cleanId)
      );

      if (!card) {
        res.status(404).json({ error: `RFID Card [${cleanId}] not found.` });
        return;
      }

      res.json({
        cardUid: card.cardUid,
        cardNumber: card.cardNumber,
        cardType: card.cardType,
        status: card.status
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // POST: Execute an RFID Card Tap / Cash Card Tap at an ATM nozzle (Device API Key or Staff JWT + rate limited)
  app.post(['/api/rfid/tap', '/api/cash/tap', '/api/card/tap'], otpPinLimiter, authenticateDeviceOrStaff, async (req: AuthRequest, res) => {
    try {
      const { cardUid, machineId, litres, amount } = req.body;
      if (!cardUid || !machineId) {
        res.status(400).json({ error: 'cardUid and machineId are required' });
        return;
      }

      if (req.user?.role === 'operator') {
        const machine = await db.getMachineById(String(machineId));
        if (machine && machine.tenantId !== req.user.tenantId) {
          res.status(403).json({ error: 'Forbidden: Machine does not belong to your tenant.' });
          return;
        }
      }

      const isAmountKes = amount !== undefined && Number(amount) > 0;
      const requestedVal = isAmountKes ? Number(amount) : (litres ? Number(litres) : 1.0);

      const result = await processRfidCardTap(
        cardUid,
        machineId,
        requestedVal,
        { isAmountKes }
      );

      res.json(result);
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  // GET: RFID Top-up audit logs
  app.get('/api/rfid/topup-logs', authenticateToken, requireAdminOrOperator, async (req: AuthRequest, res) => {
    try {
      const tenantId = req.user?.role === 'admin' ? undefined : req.user?.tenantId;
      const logs = await db.getRfidTopUpLogs(tenantId);
      res.json(logs);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // GET: RFID Card Tap & Cash Dispense transactions
  app.get('/api/rfid/dispenses', authenticateToken, requireAdminOrOperator, async (req: AuthRequest, res) => {
    try {
      const tenantId = req.user?.role === 'admin' ? undefined : req.user?.tenantId;
      const allTxs = await db.getTransactions(500, tenantId);
      const rfidCashTxs = allTxs.filter((t: any) => 
        t.dispensedVia === 'RFID_TAP' || 
        t.paymentMethod === 'RFID_CASH' || 
        t.paymentMethod === 'CASH_ATTENDANT' || 
        t.paymentMethod === 'CASH'
      );
      res.json(rfidCashTxs);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // DELETE: Delete an RFID card (Tenant ownership checked)
  app.delete('/api/rfid/cards/:cardUid', authenticateToken, requireAdminOrOperator, async (req: AuthRequest, res) => {
    try {
      const { cardUid } = req.params;
      const card = await db.getRfidCardByUid(String(cardUid).trim().toUpperCase());
      if (!card) {
        res.status(404).json({ error: 'RFID card not found.' });
        return;
      }
      if (req.user?.role === 'operator' && card.tenantId !== req.user.tenantId) {
        res.status(403).json({ error: 'Forbidden: You cannot delete another tenant\'s RFID card.' });
        return;
      }
      const result = await db.deleteRfidCard(card.cardUid);
      res.json(result);
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  // ---------------------------------------------------------------------
  // 3. SaaS TENANTS MANAGEMENT ENDPOINTS (Requires SaaS Admin)
  // ---------------------------------------------------------------------

  // GET: List all tenants (Admin sees all, operator sees their own — secrets always masked)
  app.get('/api/tenants', authenticateToken, requireAdminOrOperator, async (req: AuthRequest, res) => {
    try {
      const sanitizeTenant = (t: any) => ({
        ...t,
        consumerKey: maskSecret(t.consumerKey),
        consumerSecret: maskSecret(t.consumerSecret),
        passKey: maskSecret(t.passKey)
      });

      if (req.user?.role === 'admin') {
        const list = await db.getTenants();
        const enrichedList = await Promise.all(list.map(async (t: any) => {
          const userObj = await db.getOperatorUserByTenantId(t.tenantId);
          const saasTransactionsCount = await db.getSaaSTransactionsCount(t.tenantId);
          const totalTransactionsCount = await db.getTotalTransactionsCount(t.tenantId);
          return {
            ...sanitizeTenant(t),
            loginEmail: userObj ? userObj.email : '',
            saasTransactionsCount,
            totalTransactionsCount,
            saasFeesPaid: saasTransactionsCount * 3.0,
          };
        }));
        res.json(enrichedList);
      } else if (req.user?.role === 'operator' && req.user.tenantId) {
        const tenant = await db.getTenantById(req.user.tenantId);
        if (tenant) {
          const saasTransactionsCount = await db.getSaaSTransactionsCount(req.user.tenantId);
          const totalTransactionsCount = await db.getTotalTransactionsCount(req.user.tenantId);
          const enrichedTenant = {
            ...sanitizeTenant(tenant),
            saasTransactionsCount,
            totalTransactionsCount,
            saasFeesPaid: saasTransactionsCount * 3.0,
          };
          res.json([enrichedTenant]);
        } else {
          res.json([]);
        }
      } else {
        res.status(403).json({ error: 'Unauthorized role to access tenants' });
      }
    } catch (err: any) {
      res.status(500).json({ error: 'Fetching tenants failed.' });
    }
  });

  // POST: Create or update a tenant (Admin only, field-whitelisted, preserves masked secrets)
  app.post('/api/tenants', authenticateToken, requireAdmin, async (req, res) => {
    try {
      const body = req.body || {};
      if (!body.tenantId || !body.name || !body.companyEmail) {
        res.status(400).json({ error: 'Missing required tenant fields: tenantId, name, companyEmail' });
        return;
      }

      const existing = await db.getTenantById(String(body.tenantId).trim());
      const preserveIfMasked = (incoming?: string, prev?: string) => {
        if (incoming === undefined) return prev;
        if (typeof incoming === 'string' && incoming.includes('••••')) return prev;
        return incoming;
      };

      const safeTenantPayload: any = {
        tenantId: String(body.tenantId).trim(),
        name: String(body.name).trim(),
        companyEmail: String(body.companyEmail).trim().toLowerCase(),
        contactPhone: body.contactPhone !== undefined ? String(body.contactPhone).trim() : existing?.contactPhone,
        tillNumber: body.tillNumber !== undefined ? String(body.tillNumber).trim() : existing?.tillNumber,
        status: ['Active', 'Suspended', 'Trial'].includes(String(body.status)) ? body.status : (existing?.status || 'Active'),
        plan: body.plan !== undefined ? String(body.plan) : existing?.plan,
        maxMachines: body.maxMachines !== undefined ? Number(body.maxMachines) : existing?.maxMachines,
        shortCode: body.shortCode !== undefined ? String(body.shortCode).trim() : existing?.shortCode,
        consumerKey: preserveIfMasked(body.consumerKey, existing?.consumerKey),
        consumerSecret: preserveIfMasked(body.consumerSecret, existing?.consumerSecret),
        passKey: preserveIfMasked(body.passKey, existing?.passKey)
      };

      const saved = await db.saveTenant(safeTenantPayload);
      // Synchronize/upsert the associated merchant user credentials
      await db.upsertMerchantUser(safeTenantPayload.tenantId, safeTenantPayload.name, safeTenantPayload.companyEmail, body.password);
      res.json({
        success: true,
        tenant: {
          ...saved,
          consumerKey: maskSecret(saved.consumerKey),
          consumerSecret: maskSecret(saved.consumerSecret),
          passKey: maskSecret(saved.passKey)
        }
      });
    } catch (err: any) {
      res.status(500).json({ error: 'Saving tenant failed.' });
    }
  });

  // POST: Top up/adjust a tenant's SaaS prepaid wallet balance
  app.post('/api/tenants/:tenantId/topup', authenticateToken, requireAdminOrOperator, async (req: AuthRequest, res) => {
    try {
      const { tenantId } = req.params;
      const { amount } = req.body;
      
      if (!tenantId) {
        res.status(400).json({ error: 'Missing tenant ID' });
        return;
      }
      
      const parsedAmount = parseFloat(amount);
      if (isNaN(parsedAmount) || parsedAmount <= 0) {
        res.status(400).json({ error: 'Top up amount must be a valid positive number' });
        return;
      }

      // Authorization guard: operator can only top up their own tenant
      if (req.user?.role === 'operator' && req.user.tenantId !== tenantId) {
        res.status(403).json({ error: 'Forbidden: You cannot modify another merchant\'s wallet' });
        return;
      }

      // If user is an operator, require a phoneNumber and trigger M-Pesa STK Push
      if (req.user?.role === 'operator') {
        const { phoneNumber } = req.body;
        if (!phoneNumber) {
          res.status(400).json({ error: 'Missing Safaricom M-Pesa phone number for STK Push top-up' });
          return;
        }

        const result = await initiateWalletTopUpRequest(tenantId, phoneNumber, parsedAmount);
        res.json(result);
        return;
      }

      const updated = await db.updateTenantBalance(tenantId, parsedAmount);
      if (!updated) {
        res.status(404).json({ error: `Tenant ${tenantId} not found` });
        return;
      }

      // Log the top-up event
      await db.createLog({
        type: 'SYSTEM',
        severity: 'INFO',
        message: `SaaS Wallet Manual Adjustment: KES ${parsedAmount.toFixed(2)} added by Admin. New Balance: KES ${(updated.balance || 0).toFixed(2)}`,
        tenantId
      });

      // Broadcast update
      wsManager.broadcast({
        type: 'WALLET_UPDATED',
        data: { tenantId, balance: updated.balance }
      });

      res.json({ success: true, balance: updated.balance });
    } catch (err: any) {
      res.status(500).json({ error: 'Top up failed: ' + err.message });
    }
  });

  // GET: Retrieve a specific wallet top-up status
  app.get('/api/wallet-topups/:topUpId', authenticateToken, requireAdminOrOperator, async (req: AuthRequest, res) => {
    try {
      const { topUpId } = req.params;
      const topUp = await db.findWalletTopUpById(topUpId);
      if (!topUp) {
        res.status(404).json({ error: `Top-up transaction ${topUpId} not found` });
        return;
      }

      // Operators can only view their own tenant's top-ups
      if (req.user?.role === 'operator' && req.user.tenantId !== topUp.tenantId) {
        res.status(403).json({ error: 'Forbidden: Unauthorized access' });
        return;
      }

      res.json(topUp);
    } catch (err: any) {
      res.status(500).json({ error: 'Failed to retrieve top-up status: ' + err.message });
    }
  });

  // DELETE: Delete a tenant
  app.delete('/api/tenants/:tenantId', authenticateToken, requireAdmin, async (req, res) => {
    try {
      const { tenantId } = req.params;
      if (!tenantId) {
        res.status(400).json({ error: 'Missing tenant ID' });
        return;
      }
      await db.deleteTenant(tenantId);
      res.json({ success: true, message: `Tenant ${tenantId} deleted successfully.` });
    } catch (err: any) {
      res.status(500).json({ error: 'Deleting tenant failed: ' + err.message });
    }
  });

  // ---------------------------------------------------------------------
  // 3. CUSTOMERS, LOYALTY & WHATSAPP ENDPOINTS
  // ---------------------------------------------------------------------

  // GET: All customers (filtered for operators)
  app.get('/api/customers', authenticateToken, requireAdminOrOperator, async (req: AuthRequest, res) => {
    try {
      const tenantId = req.user?.role === 'operator' ? req.user.tenantId : undefined;
      const customers = await db.getCustomers(tenantId);
      res.json(customers);
    } catch (err: any) {
      res.status(500).json({ error: 'Failed to fetch customers: ' + err.message });
    }
  });

  // GET: Dormant customers requiring re-engagement (Tenant-scoped for operators)
  app.get('/api/customers/dormant', authenticateToken, requireAdminOrOperator, async (req: AuthRequest, res) => {
    try {
      const days = Number(req.query.days) || 7;
      const dormant = await db.getDormantCustomers(days);
      const scoped = req.user?.role === 'operator'
        ? dormant.filter((c: any) => c.tenantId === req.user?.tenantId)
        : dormant;
      res.json({
        thresholdDays: days,
        dormantCount: scoped.length,
        customers: scoped
      });
    } catch (err: any) {
      res.status(500).json({ error: 'Failed to fetch dormant customers.' });
    }
  });

  // POST: Trigger automated retention campaign for dormant customers (Admin only)
  app.post('/api/customers/retention/run', authenticateToken, requireAdmin, async (req: AuthRequest, res) => {
    try {
      const { daysThreshold, bonusPoints } = req.body;
      const result = await runDormantCustomerFollowUp(daysThreshold, bonusPoints);
      res.json({
        success: true,
        message: `Retention campaign completed. Contacted ${result.followedUpCount} dormant customers with ${result.bonusPointsAwardedTotal} bonus points.`,
        data: result
      });
    } catch (err: any) {
      res.status(500).json({ error: 'Failed to run retention campaign.' });
    }
  });

  // POST: Adjust customer points (Admin only)
  app.post('/api/customers/points', authenticateToken, requireAdmin, async (req: AuthRequest, res) => {
    try {
      const { phoneNumber, pointsDelta, reason, type } = req.body;
      if (!phoneNumber || pointsDelta === undefined) {
        res.status(400).json({ error: 'phoneNumber and pointsDelta are required' });
        return;
      }
      const allowedPointsTypes = ['EARN', 'REDEEM', 'BONUS_FOLLOWUP', 'ADMIN_ADJUST'] as const;
      const safeType = allowedPointsTypes.includes(type) ? type : 'ADMIN_ADJUST';
      const updated = await db.updateCustomerPoints(
        String(phoneNumber),
        Number(pointsDelta),
        String(reason || 'Manual admin adjustment'),
        safeType
      );
      res.json({ success: true, customer: updated });
    } catch (err: any) {
      res.status(500).json({ error: 'Failed to adjust points.' });
    }
  });

  // POST: Update customer name / first name (Tenant ownership verified for operators)
  app.post('/api/customers/name', authenticateToken, requireAdminOrOperator, async (req: AuthRequest, res) => {
    try {
      const { phoneNumber, name, firstName } = req.body;
      if (!phoneNumber) {
        res.status(400).json({ error: 'phoneNumber is required' });
        return;
      }
      const cust = await db.getCustomerByPhone(String(phoneNumber));
      if (cust && req.user?.role === 'operator' && cust.tenantId !== req.user.tenantId) {
        res.status(403).json({ error: 'Forbidden: Customer belongs to another tenant.' });
        return;
      }
      const updated = await db.updateCustomerName(String(phoneNumber), name, firstName);
      res.json({ success: true, customer: updated });
    } catch (err: any) {
      res.status(500).json({ error: 'Failed to update customer name.' });
    }
  });

  // GET: Loyalty audit logs (Tenant-scoped for operators)
  app.get('/api/loyalty/logs', authenticateToken, requireAdminOrOperator, async (req: AuthRequest, res) => {
    try {
      const phone = req.query.phone ? String(req.query.phone) : undefined;
      const limit = Number(req.query.limit) || 100;
      let logs = await db.getLoyaltyLogs(phone, limit);
      if (req.user?.role === 'operator') {
        const tenantCustomers = await db.getCustomers(req.user.tenantId);
        const allowedPhones = new Set(tenantCustomers.map((c: any) => c.phoneNumber));
        logs = logs.filter((l: any) => allowedPhones.has(l.phoneNumber));
      }
      res.json(logs);
    } catch (err: any) {
      res.status(500).json({ error: 'Failed to fetch loyalty logs.' });
    }
  });

  // GET: WhatsApp message history logs (Admin only)
  app.get('/api/whatsapp/logs', authenticateToken, requireAdmin, async (req: AuthRequest, res) => {
    try {
      const limit = Number(req.query.limit) || 100;
      const logs = await db.getWhatsAppLogs(limit);
      res.json(logs);
    } catch (err: any) {
      res.status(500).json({ error: 'Failed to fetch WhatsApp logs.' });
    }
  });

  // POST: Process or Test an interactive WhatsApp message (Admin only)
  app.post('/api/whatsapp/message', authenticateToken, requireAdmin, async (req: AuthRequest, res) => {
    try {
      const { phoneNumber, message } = req.body;
      if (!phoneNumber || !message) {
        res.status(400).json({ error: 'phoneNumber and message are required' });
        return;
      }
      const roleContext = await identifyUserRole(phoneNumber);
      const reply = await processIncomingWhatsAppMessage(phoneNumber, message);
      res.json({
        success: true,
        role: roleContext.role,
        displayName: roleContext.displayName,
        userMessage: message,
        reply
      });
    } catch (err: any) {
      res.status(500).json({ error: 'Failed to process WhatsApp message.' });
    }
  });

  // POST: Send direct outbound WhatsApp message (Admin only)
  app.post('/api/whatsapp/send', authenticateToken, requireAdmin, async (req: AuthRequest, res) => {
    try {
      const { phoneNumber, message, role, intent } = req.body;
      if (!phoneNumber || !message) {
        res.status(400).json({ error: 'phoneNumber and message are required' });
        return;
      }
      const result = await sendWhatsAppMessage(phoneNumber, message, role || 'customer', intent || 'manual');
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ error: 'Failed to send WhatsApp message.' });
    }
  });

  // GET: WhatsApp and Loyalty configuration (Staff gets loyalty params; Admin also sees masked provider metadata)
  app.get('/api/whatsapp/config', authenticateToken, requireAdminOrOperator, async (req: AuthRequest, res) => {
    try {
      const config = await db.getWhatsAppConfig();
      const baseLoyaltyConfig = {
        pointsPerKes: config.pointsPerKes,
        redemptionKesPerPoint: config.redemptionKesPerPoint,
        dormantDaysThreshold: config.dormantDaysThreshold,
        dormantBonusPoints: config.dormantBonusPoints,
        autoFollowUpEnabled: config.autoFollowUpEnabled
      };
      if (req.user?.role !== 'admin') {
        res.json(baseLoyaltyConfig);
        return;
      }

      const safeConfig = {
        ...config,
        ...baseLoyaltyConfig,
        metaAccessToken: maskSecret(config.metaAccessToken),
        twilioAuthToken: maskSecret(config.twilioAuthToken),
        metaVerifyToken: maskSecret(config.metaVerifyToken)
      };
      res.json(safeConfig);
    } catch (err: any) {
      res.status(500).json({ error: 'Failed to fetch WhatsApp config.' });
    }
  });

  // POST: Update WhatsApp and Loyalty configuration (Admin only, strictly whitelisted)
  app.post('/api/whatsapp/config', authenticateToken, requireAdmin, async (req: AuthRequest, res) => {
    try {
      const body = req.body || {};
      const existing = await db.getWhatsAppConfig();

      const preserveMasked = (incoming?: string, prev?: string) => {
        if (incoming === undefined) return prev;
        if (typeof incoming === 'string' && incoming.includes('••••')) return prev;
        return incoming;
      };

      const updates: Record<string, any> = {};
      if (body.provider !== undefined) updates.provider = body.provider;
      if (body.metaPhoneNumberId !== undefined) updates.metaPhoneNumberId = String(body.metaPhoneNumberId);
      if (body.metaVerifyToken !== undefined) updates.metaVerifyToken = preserveMasked(body.metaVerifyToken, existing.metaVerifyToken);
      if (body.metaAccessToken !== undefined) updates.metaAccessToken = preserveMasked(body.metaAccessToken, existing.metaAccessToken);
      if (body.twilioAccountSid !== undefined) updates.twilioAccountSid = String(body.twilioAccountSid);
      if (body.twilioAuthToken !== undefined) updates.twilioAuthToken = preserveMasked(body.twilioAuthToken, existing.twilioAuthToken);
      if (body.twilioPhoneNumber !== undefined) updates.twilioPhoneNumber = String(body.twilioPhoneNumber);
      if (body.autoReplyEnabled !== undefined) updates.autoReplyEnabled = Boolean(body.autoReplyEnabled);
      if (body.pointsPerKes !== undefined) updates.pointsPerKes = Number(body.pointsPerKes);
      if (body.redemptionKesPerPoint !== undefined) updates.redemptionKesPerPoint = Number(body.redemptionKesPerPoint);
      if (body.dormantDaysThreshold !== undefined) updates.dormantDaysThreshold = Number(body.dormantDaysThreshold);
      if (body.dormantBonusPoints !== undefined) updates.dormantBonusPoints = Number(body.dormantBonusPoints);
      if (body.autoFollowUpEnabled !== undefined) updates.autoFollowUpEnabled = Boolean(body.autoFollowUpEnabled);

      const updated = await db.updateWhatsAppConfig(updates);

      // Immediately broadcast updated loyalty parameters down to all connected ESP32 ATM devices via MQTT
      try {
        const { broadcastLoyaltyConfigUpdate } = await import('./src/server/mqtt.js');
        await broadcastLoyaltyConfigUpdate();
      } catch (mqttErr: any) {
        console.error('MQTT broadcast of loyalty config failed:', mqttErr?.message);
      }

      res.json({
        success: true,
        config: {
          ...updated,
          metaAccessToken: maskSecret(updated.metaAccessToken),
          twilioAuthToken: maskSecret(updated.twilioAuthToken),
          metaVerifyToken: maskSecret(updated.metaVerifyToken)
        }
      });
    } catch (err: any) {
      res.status(500).json({ error: 'Failed to update WhatsApp config.' });
    }
  });

  // POST: Send a real-time test WhatsApp message (Admin only)
  app.post('/api/whatsapp/test-send', authenticateToken, requireAdmin, async (req: AuthRequest, res) => {
    try {
      const { phoneNumber, message } = req.body;
      if (!phoneNumber) {
        res.status(400).json({ error: 'Phone number is required' });
        return;
      }
      const testMsg = message || '🥛 *Korapay Smart ATM Connection Test*\n\nYour WhatsApp Business connection to Korapay is active and operating smoothly!\n\n_Try replying: BUY 1L MILK_';
      const result = await sendWhatsAppMessage(phoneNumber, testMsg, undefined, 'system_notification');
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ error: 'Failed to send test message.' });
    }
  });

  // GET: Download complete ESP32 C++ firmware file (Authenticated Admin/Operator only)
  app.get('/api/firmware/download', authenticateToken, requireAdminOrOperator, (req, res) => {
    const filePath = path.join(process.cwd(), 'firmware', 'Milk_ATM_ESP32.ino');
    res.download(filePath, 'Milk_ATM_ESP32.ino');
  });

  // ---------------------------------------------------------------------
  // 4. FRONTEND INTERFACING (Vite Middleware & SPAs)
  // ---------------------------------------------------------------------

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  // Bind the unified HTTP server (including standard Websockets upgrades)
  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`🚀 Unified express server listening on port ${PORT}`);
  });
}

startServer();
