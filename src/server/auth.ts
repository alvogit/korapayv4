import { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { db } from './db.js';

const LEGACY_PLACEHOLDER_SECRET = 'my_super_secure_jwt_secret_phrase_change_in_production';
const configuredJwtSecret = (process.env.JWT_SECRET || '').trim();
const JWT_SECRET =
  configuredJwtSecret && configuredJwtSecret !== LEGACY_PLACEHOLDER_SECRET
    ? configuredJwtSecret
    : crypto.randomBytes(32).toString('hex');

if (!configuredJwtSecret || configuredJwtSecret === LEGACY_PLACEHOLDER_SECRET) {
  console.warn('⚠️ JWT_SECRET is missing or uses the legacy default; generated an ephemeral in-memory signing key. Set a strong JWT_SECRET in your environment for persistent sessions.');
}

export interface AuthRequest extends Request {
  user?: {
    userId: string;
    email: string;
    name: string;
    role: 'admin' | 'operator' | 'attendant';
    tenantId?: string;
    assignedMachineIds?: string[];
  };
  customerCard?: {
    cardUid: string;
    scope: 'rfid_portal';
  };
}

/**
 * Generates high-entropy JSON Web Tokens containing the user profile
 */
export function generateToken(payload: { id: string; email: string; name: string; role: 'admin' | 'operator' | 'attendant'; tenantId?: string; assignedMachineIds?: string[] }): string {
  return jwt.sign(
    {
      userId: payload.id,
      email: payload.email,
      name: payload.name,
      role: payload.role,
      tenantId: payload.tenantId,
      assignedMachineIds: Array.isArray(payload.assignedMachineIds) ? payload.assignedMachineIds : [],
      tokenType: 'staff'
    },
    JWT_SECRET,
    { expiresIn: '7d' }
  );
}

/**
 * Generates short-lived customer RFID portal tokens scoped to a single card UID
 */
export function generateCustomerPortalToken(cardUid: string): string {
  return jwt.sign(
    {
      cardUid: cardUid.trim().toUpperCase(),
      scope: 'rfid_portal',
      tokenType: 'customer'
    },
    JWT_SECRET,
    { expiresIn: '2h' }
  );
}

export function generateOrderStatusToken(transactionId: string): string {
  return jwt.sign(
    {
      transactionId: transactionId.trim(),
      scope: 'public_order',
      tokenType: 'public_order'
    },
    JWT_SECRET,
    { expiresIn: '2h' }
  );
}

export function verifyOrderStatusToken(token: string): { transactionId: string } | null {
  try {
    const decoded: any = jwt.verify(token, JWT_SECRET);
    if (decoded && decoded.tokenType === 'public_order' && decoded.scope === 'public_order' && decoded.transactionId) {
      return { transactionId: String(decoded.transactionId) };
    }
    return null;
  } catch {
    return null;
  }
}

export function verifyJwtToken(token: string): any | null {
  try {
    const decoded: any = jwt.verify(token, JWT_SECRET);
    if (!decoded || decoded.tokenType === 'customer' || decoded.tokenType === 'public_order') {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}

export function verifyCustomerPortalToken(token: string): { cardUid: string; scope: 'rfid_portal' } | null {
  try {
    const decoded: any = jwt.verify(token, JWT_SECRET);
    if (decoded && decoded.scope === 'rfid_portal' && decoded.cardUid) {
      return { cardUid: String(decoded.cardUid).toUpperCase(), scope: 'rfid_portal' };
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Lightweight in-memory sliding-window rate limiter to protect auth, PIN, and OTP endpoints
 */
const rateLimitBuckets = new Map<string, { count: number; resetAt: number }>();

export function createRateLimiter(bucketName: string, maxRequests: number, windowMs: number) {
  return (req: Request, res: Response, next: NextFunction) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const key = `${bucketName}:${ip}`;
    const now = Date.now();
    const existing = rateLimitBuckets.get(key);

    if (!existing || now > existing.resetAt) {
      rateLimitBuckets.set(key, { count: 1, resetAt: now + windowMs });
      next();
      return;
    }

    existing.count += 1;
    if (existing.count > maxRequests) {
      res.status(429).json({ error: 'Too many requests. Please wait a few minutes before trying again.' });
      return;
    }
    next();
  };
}

/**
 * Express Middleware protecting Rest APIs. Rejects expired or malformed auth signatures.
 */
export function authenticateToken(req: AuthRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];

  if (!token) {
    res.status(401).json({ error: 'Authentication required. Authorization header missing.' });
    return;
  }

  const decoded = verifyJwtToken(token);
  if (!decoded) {
    res.status(403).json({ error: 'AccessToken is either expired or invalid.' });
    return;
  }

  req.user = decoded;
  next();
}

/**
 * Middleware allowing either authenticated staff JWT OR valid hardware ATM device API key
 */
export function authenticateDeviceOrStaff(req: AuthRequest, res: Response, next: NextFunction) {
  const configuredDeviceKey = (process.env.ATM_DEVICE_API_KEY || '').trim();
  const providedDeviceKey = String(req.headers['x-atm-device-key'] || '').trim();

  if (configuredDeviceKey && providedDeviceKey) {
    const expectedBuf = Buffer.from(configuredDeviceKey);
    const providedBuf = Buffer.from(providedDeviceKey);
    if (expectedBuf.length === providedBuf.length && crypto.timingSafeEqual(expectedBuf, providedBuf)) {
      next();
      return;
    }
    res.status(403).json({ error: 'Invalid ATM device API key.' });
    return;
  }

  authenticateToken(req, res, next);
}

/**
 * Express Middleware restricting endpoint interaction to Admin accounts only.
 */
export function requireAdmin(req: AuthRequest, res: Response, next: NextFunction) {
  if (!req.user) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }

  if (req.user.role !== 'admin') {
    res.status(403).json({ error: 'Privilege escalation blocked. Required Admin status not satisfied.' });
    return;
  }

  next();
}

/**
 * Restricts administrative/merchant configuration routes away from station attendants.
 */
export function requireAdminOrOperator(req: AuthRequest, res: Response, next: NextFunction) {
  if (!req.user) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }

  if (req.user.role !== 'admin' && req.user.role !== 'operator') {
    res.status(403).json({ error: 'Forbidden: This endpoint requires Admin or Merchant Operator privileges.' });
    return;
  }

  next();
}

/**
 * Returns whether initial first-run admin setup is required
 */
export async function getAdminSetupStatus(_req: Request, res: Response) {
  try {
    const hasAdmin = await db.hasAnyAdminUser();
    const envAdminConfigured = Boolean((process.env.ADMIN_PASSWORD || '').trim());
    res.json({ needsSetup: !hasAdmin && !envAdminConfigured });
  } catch (err: any) {
    res.status(503).json({ error: err?.message || 'MongoDB is not connected. Configure MONGODB_URI.' });
  }
}

/**
 * One-time atomic bootstrap to claim the first admin account when no admin exists yet
 */
export async function setupInitialAdmin(req: Request, res: Response) {
  try {
    const envAdminConfigured = Boolean((process.env.ADMIN_PASSWORD || '').trim());
    if (envAdminConfigured || (await db.hasAnyAdminUser())) {
      res.status(403).json({ error: 'Initial administrator setup is already locked.' });
      return;
    }

    const { name, email, password } = req.body || {};
    const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    const cleanName = typeof name === 'string' ? name.trim() : '';
    const cleanPassword = typeof password === 'string' ? password : '';

    if (!cleanEmail || !cleanEmail.includes('@') || !cleanName || cleanPassword.length < 8) {
      res.status(400).json({ error: 'Valid name, email, and password (minimum 8 characters) are required.' });
      return;
    }

    const existing = await db.findUserByEmail(cleanEmail);
    if (existing) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }

    const passwordHash = await bcrypt.hash(cleanPassword, 12);
    const created = await db.createUser({
      email: cleanEmail,
      password: passwordHash,
      name: cleanName,
      role: 'admin'
    });

    const userId = created.id || created._id?.toString();
    const token = generateToken({
      id: userId,
      email: cleanEmail,
      name: cleanName,
      role: 'admin'
    });

    res.json({
      success: true,
      token,
      user: {
        email: cleanEmail,
        name: cleanName,
        role: 'admin'
      }
    });
  } catch (error: any) {
    console.error('Admin setup error:', error);
    res.status(500).json({ error: 'Failed to complete initial administrator setup.' });
  }
}

/**
 * Route handler: Authenticate users during portal login
 */
export async function loginUser(req: Request, res: Response) {
  try {
    const { email, password } = req.body || {};

    if (typeof email !== 'string' || typeof password !== 'string' || !email.trim() || !password) {
      res.status(400).json({ error: 'Email and password inputs are required.' });
      return;
    }

    const user = await db.findUserByEmail(email.trim());
    if (!user) {
      res.status(401).json({ error: 'Invalid authentication credentials.' });
      return;
    }

    if ((user.role === 'operator' || user.role === 'attendant') && user.tenantId) {
      const tenant = await db.getTenantById(user.tenantId);
      if (tenant && tenant.status === 'Suspended') {
        res.status(403).json({ error: 'Access denied. Your SaaS tenant account has been suspended by the platform administrator.' });
        return;
      }
    }

    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) {
      res.status(401).json({ error: 'Invalid authentication credentials.' });
      return;
    }

    const assignedMachineIds = Array.isArray(user.assignedMachineIds) ? user.assignedMachineIds : [];
    const token = generateToken({
      id: user.id || user._id?.toString(),
      email: user.email,
      name: user.name,
      role: user.role,
      tenantId: user.tenantId,
      assignedMachineIds
    });

    res.json({
      success: true,
      token,
      user: {
        email: user.email,
        name: user.name,
        firstName: user.firstName || '',
        lastName: user.lastName || '',
        phoneNumber: user.phoneNumber || '',
        role: user.role,
        tenantId: user.tenantId,
        assignedMachineIds
      }
    });

    db.createLog({
      type: 'AUTH',
      severity: 'INFO',
      message: `${user.name} (${user.role}) logged in successfully from dashboard.`
    });
  } catch (error: any) {
    console.error('Login error:', error);
    res.status(500).json({ error: 'Authentication service error.' });
  }
}
