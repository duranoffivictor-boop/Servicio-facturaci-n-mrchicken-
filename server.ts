import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { adminAuth } from './src/lib/firebase-admin.ts';
import { requireAuth, type AuthRequest } from './src/middleware/auth.ts';
import {
  findAppCredentialByUsername,
  getAppCredentialForUser,
  getFirstAppCredential,
  upsertAppCredentialForUser,
  type AppCredentialRecord,
} from './src/db/credentials.ts';
import { getOrCreateUser } from './src/db/users.ts';
import {
  getPosStateForUser,
  savePosStateForUser,
  type PersistedPosState,
} from './src/db/posStore.ts';
import {
  findUserUidByRelayKey,
  getOrCreateRelayKey,
  rotateRelayKey,
} from './src/db/printerRelays.ts';

interface RelayPrintJob {
  id: string;
  title: string;
  escposBase64?: string;
  plainText?: string;
  createdAt: number;
}

interface RelayAckResult {
  ok: boolean;
  detail?: string;
  error?: string;
}

interface RelayUserBucket {
  lastSeenAt: number;
  driver: string;
  queue: RelayPrintJob[];
  waiter: ((job: RelayPrintJob | null) => void) | null;
  pendingAcks: Map<
    string,
    { resolve: (result: RelayAckResult) => void; timer: ReturnType<typeof setTimeout> }
  >;
}

const relayBuckets = new Map<string, RelayUserBucket>();

function getOrCreateRelayBucket(uid: string): RelayUserBucket {
  let bucket = relayBuckets.get(uid);
  if (!bucket) {
    bucket = {
      lastSeenAt: 0,
      driver: '',
      queue: [],
      waiter: null,
      pendingAcks: new Map(),
    };
    relayBuckets.set(uid, bucket);
  }
  return bucket;
}

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';
const ROOT_DIR = process.cwd();
const LEGACY_DATA_DIR = path.resolve(ROOT_DIR, 'server-data');
const LEGACY_AUTH_FILE = path.resolve(LEGACY_DATA_DIR, 'auth.json');
const LEGACY_DB_FILE = path.resolve(LEGACY_DATA_DIR, 'db.json');

// Ephemeral HMAC key fallback if SESSION_SECRET is not defined in environment
const SESSION_SECRET =
  process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 16
    ? process.env.SESSION_SECRET
    : crypto.randomBytes(32).toString('hex');

interface LegacyAdminRecord {
  username: string;
  salt: string;
  hash: string;
}

interface LoginAttemptState {
  failures: number;
  lockedUntil: number;
}

const loginAttempts = new Map<string, LoginAttemptState>();

function ensureSafeLegacyPath(targetPath: string): string {
  const resolved = path.resolve(targetPath);
  if (!resolved.startsWith(LEGACY_DATA_DIR + path.sep)) {
    throw new Error('Ruta de archivo fuera del directorio permitido');
  }
  return resolved;
}

function readLegacyAdminRecord(): LegacyAdminRecord | null {
  try {
    const safePath = ensureSafeLegacyPath(LEGACY_AUTH_FILE);
    if (!fs.existsSync(safePath)) return null;
    const raw = fs.readFileSync(safePath, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<LegacyAdminRecord>;
    if (!parsed.username || !parsed.salt || !parsed.hash) return null;
    return {
      username: String(parsed.username),
      salt: String(parsed.salt),
      hash: String(parsed.hash),
    };
  } catch {
    return null;
  }
}

function readLegacyDbStateOnce(): Partial<PersistedPosState> | null {
  try {
    const safePath = ensureSafeLegacyPath(LEGACY_DB_FILE);
    if (!fs.existsSync(safePath)) return null;
    const raw = fs.readFileSync(safePath, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<PersistedPosState>;
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function hashPassword(password: string, saltHex?: string): { salt: string; hash: string } {
  const salt = saltHex || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return { salt, hash: derived };
}

function verifyPassword(password: string, salt: string, expectedHashHex: string): boolean {
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHashHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function constantTimeStringEqual(a: string, b: string): boolean {
  const bufA = crypto.createHash('sha256').update(a).digest();
  const bufB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(bufA, bufB);
}

function getEnvAdminConfig(): { username: string; passcode: string } | null {
  const passcode = process.env.ADMIN_PASSCODE?.trim();
  if (!passcode) return null;
  const username = process.env.ADMIN_USERNAME?.trim() || 'Azira';
  return { username, passcode };
}

function signAppUnlockToken(uid: string, username: string): string {
  const payload = {
    uid,
    sub: username,
    owner: 'Azira Arcia',
    iat: Date.now(),
    exp: Date.now() + 12 * 60 * 60 * 1000, // 12 hours
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payloadB64)
    .digest('base64url');
  return `${payloadB64}.${sig}`;
}

function verifyAppUnlockTokenPayload(
  token: string
): { uid: string; sub: string; owner: string } | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sigB64] = parts;
  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payloadB64)
    .digest('base64url');

  const sigBuf = Buffer.from(sigB64);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf-8')) as {
      uid: string;
      sub: string;
      owner: string;
      exp: number;
    };
    if (!parsed.exp || Date.now() > parsed.exp || !parsed.uid || !parsed.sub) return null;
    return { uid: parsed.uid, sub: parsed.sub, owner: parsed.owner || 'Azira Arcia' };
  } catch {
    return null;
  }
}

function verifyAppUnlockToken(
  token: string,
  expectedUid: string
): { sub: string; owner: string } | null {
  const payload = verifyAppUnlockTokenPayload(token);
  if (!payload || payload.uid !== expectedUid) return null;
  return { sub: payload.sub, owner: payload.owner };
}

async function resolveOrMigrateCredential(uid: string): Promise<AppCredentialRecord | null> {
  const existing = await getAppCredentialForUser(uid);
  if (existing) return existing;

  const legacy = readLegacyAdminRecord();
  if (!legacy) return null;

  return upsertAppCredentialForUser(uid, legacy.username, legacy.salt, legacy.hash);
}

const LOCAL_OWNER_UID = 'pos-owner-local';
const LOCAL_OWNER_EMAIL = 'local@victorduran.pos';

async function resolveOrMigrateFirstCredential(): Promise<AppCredentialRecord | null> {
  const existing = await getFirstAppCredential();
  if (existing) return existing;

  const legacy = readLegacyAdminRecord();
  if (!legacy) return null;

  await getOrCreateUser(LOCAL_OWNER_UID, LOCAL_OWNER_EMAIL);
  return upsertAppCredentialForUser(LOCAL_OWNER_UID, legacy.username, legacy.salt, legacy.hash);
}

interface PosSessionRequest extends Request {
  posUid?: string;
  appSession?: { uid: string; sub: string; owner: string };
}

async function requirePosSession(
  req: PosSessionRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const rawHeader = req.headers['x-app-token'];
  const appToken = typeof rawHeader === 'string' ? rawHeader.trim() : '';
  if (!appToken) {
    res.status(401).json({ error: 'Se requiere verificar usuario y contraseña del sistema.' });
    return;
  }

  const appSession = verifyAppUnlockTokenPayload(appToken);
  if (!appSession) {
    res.status(401).json({ error: 'Tu sesión expiró. Inicia sesión nuevamente.' });
    return;
  }

  // If a Google Firebase token is also supplied, enforce that both tokens belong to the same user
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const firebaseToken = authHeader.slice(7).trim();
    if (firebaseToken) {
      try {
        const decoded = await adminAuth.verifyIdToken(firebaseToken);
        if (decoded.uid !== appSession.uid) {
          res.status(401).json({ error: 'La cuenta de Google no coincide con la sesión activa.' });
          return;
        }
      } catch {
        res.status(401).json({ error: 'Sesión de Google inválida o expirada.' });
        return;
      }
    }
  }

  req.posUid = appSession.uid;
  req.appSession = appSession;
  next();
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '12mb' }));

  // Secondary POS credential status (Step 2 after Google Sign-In)
  app.get('/api/app-auth/status', requireAuth, async (req: AuthRequest, res: Response) => {
    const uid = req.user?.uid;
    if (!uid) {
      res.status(401).json({ error: 'Usuario no autenticado' });
      return;
    }

    try {
      const envAdmin = getEnvAdminConfig();
      const stored = envAdmin ? null : await resolveOrMigrateCredential(uid);
      const needsSetup = !envAdmin && !stored;

      const rawHeader = req.headers['x-app-token'];
      const appToken = typeof rawHeader === 'string' ? rawHeader.trim() : '';
      const session = appToken ? verifyAppUnlockToken(appToken, uid) : null;

      res.json({
        needsSetup,
        unlocked: Boolean(session),
        username: session?.sub || null,
        ownerName: session?.owner || 'Azira Arcia',
      });
    } catch (error) {
      console.error('Failed to check app auth status:', error);
      res.status(500).json({ error: 'Error al consultar el estado de acceso.' });
    }
  });

  // One-time setup if the user had no previous credentials yet
  app.post('/api/app-auth/setup', requireAuth, async (req: AuthRequest, res: Response) => {
    const uid = req.user?.uid;
    if (!uid) {
      res.status(401).json({ error: 'Usuario no autenticado' });
      return;
    }

    try {
      const envAdmin = getEnvAdminConfig();
      const existing = envAdmin ? null : await resolveOrMigrateCredential(uid);
      if (envAdmin || existing) {
        res.status(409).json({ error: 'La cuenta de acceso ya fue configurada.' });
        return;
      }

      const body = req.body as { username?: unknown; password?: unknown };
      const username = typeof body.username === 'string' ? body.username.trim() : '';
      const password = typeof body.password === 'string' ? body.password : '';

      if (username.length < 3 || username.length > 40) {
        res.status(400).json({ error: 'El usuario debe tener entre 3 y 40 caracteres.' });
        return;
      }
      if (password.length < 6 || password.length > 100) {
        res.status(400).json({ error: 'La contraseña debe tener al menos 6 caracteres.' });
        return;
      }

      const { salt, hash } = hashPassword(password);
      await upsertAppCredentialForUser(uid, username, salt, hash);

      const appToken = signAppUnlockToken(uid, username);
      res.status(201).json({
        appToken,
        username,
        ownerName: 'Azira Arcia',
      });
    } catch (error) {
      console.error('Failed to set up app credentials:', error);
      res.status(500).json({ error: 'No se pudo guardar el usuario y contraseña.' });
    }
  });

  // Verify username and password after Google Sign-In
  app.post('/api/app-auth/login', requireAuth, async (req: AuthRequest, res: Response) => {
    const uid = req.user?.uid;
    if (!uid) {
      res.status(401).json({ error: 'Usuario no autenticado' });
      return;
    }

    const attemptKey = `${uid}:${req.ip || 'unknown'}`;
    const now = Date.now();
    const attempt = loginAttempts.get(attemptKey);
    if (attempt && attempt.lockedUntil > now) {
      const waitSecs = Math.ceil((attempt.lockedUntil - now) / 1000);
      res.status(429).json({
        error: `Demasiados intentos fallidos. Espera ${waitSecs} segundos antes de reintentar.`,
      });
      return;
    }

    const body = req.body as { username?: unknown; password?: unknown };
    const username = typeof body.username === 'string' ? body.username.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';

    if (!username || !password) {
      res.status(400).json({ error: 'Ingresa tu usuario y contraseña.' });
      return;
    }

    try {
      let valid = false;
      const envAdmin = getEnvAdminConfig();
      if (envAdmin) {
        const userMatch = constantTimeStringEqual(
          username.toLowerCase(),
          envAdmin.username.toLowerCase()
        );
        const passMatch = constantTimeStringEqual(password, envAdmin.passcode);
        valid = userMatch && passMatch;
      } else {
        const stored = await resolveOrMigrateCredential(uid);
        if (!stored) {
          res.status(409).json({ error: 'Debes registrar tu usuario y contraseña primero.' });
          return;
        }
        const userMatch = constantTimeStringEqual(
          username.toLowerCase(),
          stored.username.toLowerCase()
        );
        const passMatch = verifyPassword(password, stored.salt, stored.hash);
        valid = userMatch && passMatch;
      }

      if (!valid) {
        const currentFailures = (attempt?.failures || 0) + 1;
        const lockedUntil = currentFailures >= 5 ? now + 2 * 60 * 1000 : 0;
        loginAttempts.set(attemptKey, {
          failures: currentFailures >= 5 ? 0 : currentFailures,
          lockedUntil,
        });
        res.status(401).json({ error: 'Usuario o contraseña incorrectos.' });
        return;
      }

      loginAttempts.delete(attemptKey);
      const appToken = signAppUnlockToken(uid, username);
      res.json({
        appToken,
        username,
        ownerName: 'Azira Arcia',
      });
    } catch (error) {
      console.error('Failed to verify app credentials:', error);
      res.status(500).json({ error: 'Error al validar tus credenciales.' });
    }
  });

  // Direct POS credential status (when user skips Google Sign-In)
  app.get('/api/app-auth/direct-status', async (req: Request, res: Response) => {
    try {
      const envAdmin = getEnvAdminConfig();
      const stored = envAdmin ? null : await resolveOrMigrateFirstCredential();
      const needsSetup = !envAdmin && !stored;

      const rawHeader = req.headers['x-app-token'];
      const appToken = typeof rawHeader === 'string' ? rawHeader.trim() : '';
      const session = appToken ? verifyAppUnlockTokenPayload(appToken) : null;

      res.json({
        needsSetup,
        unlocked: Boolean(session),
        username: session?.sub || null,
        ownerName: session?.owner || 'Azira Arcia',
      });
    } catch (error) {
      console.error('Failed to check direct app auth status:', error);
      res.status(500).json({ error: 'Error al consultar el estado de acceso.' });
    }
  });

  // One-time direct setup when skipping Google Sign-In
  app.post('/api/app-auth/direct-setup', async (req: Request, res: Response) => {
    try {
      const envAdmin = getEnvAdminConfig();
      const existing = envAdmin ? null : await resolveOrMigrateFirstCredential();
      if (envAdmin || existing) {
        res.status(409).json({ error: 'La cuenta de acceso ya fue configurada.' });
        return;
      }

      const body = req.body as { username?: unknown; password?: unknown };
      const username = typeof body.username === 'string' ? body.username.trim() : '';
      const password = typeof body.password === 'string' ? body.password : '';

      if (username.length < 3 || username.length > 40) {
        res.status(400).json({ error: 'El usuario debe tener entre 3 y 40 caracteres.' });
        return;
      }
      if (password.length < 6 || password.length > 100) {
        res.status(400).json({ error: 'La contraseña debe tener al menos 6 caracteres.' });
        return;
      }

      await getOrCreateUser(LOCAL_OWNER_UID, LOCAL_OWNER_EMAIL);
      const { salt, hash } = hashPassword(password);
      await upsertAppCredentialForUser(LOCAL_OWNER_UID, username, salt, hash);

      const appToken = signAppUnlockToken(LOCAL_OWNER_UID, username);
      res.status(201).json({
        appToken,
        username,
        ownerName: 'Azira Arcia',
      });
    } catch (error) {
      console.error('Failed to set up direct app credentials:', error);
      res.status(500).json({ error: 'No se pudo guardar el usuario y contraseña.' });
    }
  });

  // Direct login with username and password (skipping Google Sign-In)
  app.post('/api/app-auth/direct-login', async (req: Request, res: Response) => {
    const attemptKey = `direct:${req.ip || 'unknown'}`;
    const now = Date.now();
    const attempt = loginAttempts.get(attemptKey);
    if (attempt && attempt.lockedUntil > now) {
      const waitSecs = Math.ceil((attempt.lockedUntil - now) / 1000);
      res.status(429).json({
        error: `Demasiados intentos fallidos. Espera ${waitSecs} segundos antes de reintentar.`,
      });
      return;
    }

    const body = req.body as { username?: unknown; password?: unknown };
    const username = typeof body.username === 'string' ? body.username.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';

    if (!username || !password) {
      res.status(400).json({ error: 'Ingresa tu usuario y contraseña.' });
      return;
    }

    try {
      let valid = false;
      let targetUid = LOCAL_OWNER_UID;
      let resolvedUsername = username;

      const envAdmin = getEnvAdminConfig();
      if (envAdmin) {
        const userMatch = constantTimeStringEqual(
          username.toLowerCase(),
          envAdmin.username.toLowerCase()
        );
        const passMatch = constantTimeStringEqual(password, envAdmin.passcode);
        valid = userMatch && passMatch;
        if (valid) {
          const existing = await getFirstAppCredential();
          targetUid = existing?.userUid || LOCAL_OWNER_UID;
          if (targetUid === LOCAL_OWNER_UID) {
            await getOrCreateUser(LOCAL_OWNER_UID, LOCAL_OWNER_EMAIL);
          }
          resolvedUsername = envAdmin.username;
        }
      } else {
        let stored = await findAppCredentialByUsername(username);
        if (!stored) {
          const anyStored = await resolveOrMigrateFirstCredential();
          if (!anyStored) {
            res.status(409).json({ error: 'Debes registrar tu usuario y contraseña primero.' });
            return;
          }
          if (
            constantTimeStringEqual(username.toLowerCase(), anyStored.username.toLowerCase())
          ) {
            stored = anyStored;
          }
        }

        if (stored) {
          const userMatch = constantTimeStringEqual(
            username.toLowerCase(),
            stored.username.toLowerCase()
          );
          const passMatch = verifyPassword(password, stored.salt, stored.hash);
          valid = userMatch && passMatch;
          if (valid) {
            targetUid = stored.userUid;
            resolvedUsername = stored.username;
          }
        }
      }

      if (!valid) {
        const currentFailures = (attempt?.failures || 0) + 1;
        const lockedUntil = currentFailures >= 5 ? now + 2 * 60 * 1000 : 0;
        loginAttempts.set(attemptKey, {
          failures: currentFailures >= 5 ? 0 : currentFailures,
          lockedUntil,
        });
        res.status(401).json({ error: 'Usuario o contraseña incorrectos.' });
        return;
      }

      loginAttempts.delete(attemptKey);
      const appToken = signAppUnlockToken(targetUid, resolvedUsername);
      res.json({
        appToken,
        username: resolvedUsername,
        ownerName: 'Azira Arcia',
      });
    } catch (error) {
      console.error('Failed to verify direct app credentials:', error);
      res.status(500).json({ error: 'Error al validar tus credenciales.' });
    }
  });

  // Protected POS store endpoints (accepts Google+Password or direct Password session)
  app.get('/api/store', requirePosSession, async (req: PosSessionRequest, res: Response) => {
    const uid = req.posUid;
    if (!uid) {
      res.status(401).json({ error: 'Usuario no autenticado' });
      return;
    }

    try {
      let state = await getPosStateForUser(uid);

      // Migrate legacy local server-data/db.json into PostgreSQL once if DB is empty for this user
      if (!state) {
        const legacy = readLegacyDbStateOnce();
        if (legacy && legacy.settings) {
          const migrated: PersistedPosState = {
            products: Array.isArray(legacy.products) ? legacy.products : [],
            customers: Array.isArray(legacy.customers) ? legacy.customers : [],
            invoices: Array.isArray(legacy.invoices) ? legacy.invoices : [],
            shifts: Array.isArray(legacy.shifts) ? legacy.shifts : [],
            settings: legacy.settings,
          };
          await savePosStateForUser(uid, migrated);
          state = await getPosStateForUser(uid);
        }
      }

      res.json({ state });
    } catch (error) {
      console.error('Failed to fetch POS store:', error);
      res.status(500).json({
        error: 'No se pudieron cargar los datos guardados. Intenta nuevamente.',
      });
    }
  });

  app.put('/api/store', requirePosSession, async (req: PosSessionRequest, res: Response) => {
    const uid = req.posUid;
    if (!uid) {
      res.status(401).json({ error: 'Usuario no autenticado' });
      return;
    }

    const body = req.body as { state?: unknown };
    if (!body || typeof body.state !== 'object' || body.state === null) {
      res.status(400).json({ error: 'Formato de datos inválido' });
      return;
    }

    const candidate = body.state as Partial<PersistedPosState>;
    if (!candidate.settings || typeof candidate.settings !== 'object') {
      res.status(400).json({ error: 'Falta la configuración del negocio' });
      return;
    }

    const normalizedState: PersistedPosState = {
      products: Array.isArray(candidate.products) ? candidate.products : [],
      customers: Array.isArray(candidate.customers) ? candidate.customers : [],
      invoices: Array.isArray(candidate.invoices) ? candidate.invoices : [],
      shifts: Array.isArray(candidate.shifts) ? candidate.shifts : [],
      settings: candidate.settings,
    };

    try {
      await savePosStateForUser(uid, normalizedState);
      res.json({ ok: true, savedAt: new Date().toISOString() });
    } catch (error) {
      console.error('Failed to save POS store:', error);
      res.status(500).json({
        error: 'No se pudieron guardar los cambios en el servidor.',
      });
    }
  });

  // Render Printer Relay endpoints (lets Render web app send ESC/POS jobs to local USB server.js)
  app.get('/api/printer-relay/config', requirePosSession, async (req: PosSessionRequest, res: Response) => {
    const uid = req.posUid;
    if (!uid) {
      res.status(401).json({ error: 'Usuario no autenticado' });
      return;
    }

    try {
      const relayKey = await getOrCreateRelayKey(uid);
      const bucket = getOrCreateRelayBucket(uid);
      const online = bucket.lastSeenAt > 0 && Date.now() - bucket.lastSeenAt < 30000;
      res.json({
        relayKey,
        online,
        lastSeenAt: bucket.lastSeenAt || null,
        driver: bucket.driver || '',
      });
    } catch (error) {
      console.error('Failed to read relay config:', error);
      res.status(500).json({ error: 'No se pudo obtener la configuración del puente Render.' });
    }
  });

  app.post('/api/printer-relay/rotate', requirePosSession, async (req: PosSessionRequest, res: Response) => {
    const uid = req.posUid;
    if (!uid) {
      res.status(401).json({ error: 'Usuario no autenticado' });
      return;
    }

    try {
      const relayKey = await rotateRelayKey(uid);
      const bucket = getOrCreateRelayBucket(uid);
      bucket.lastSeenAt = 0;
      bucket.driver = '';
      if (bucket.waiter) {
        bucket.waiter(null);
        bucket.waiter = null;
      }
      res.json({ relayKey });
    } catch (error) {
      console.error('Failed to rotate relay key:', error);
      res.status(500).json({ error: 'No se pudo regenerar la clave del puente Render.' });
    }
  });

  app.post('/api/printer-relay/enqueue', requirePosSession, async (req: PosSessionRequest, res: Response) => {
    const uid = req.posUid;
    if (!uid) {
      res.status(401).json({ error: 'Usuario no autenticado' });
      return;
    }

    const body = req.body as { title?: unknown; escposBase64?: unknown; plainText?: unknown };
    const title =
      typeof body?.title === 'string' && body.title.trim()
        ? body.title.trim().slice(0, 120)
        : 'Ticket Victor Duran Work system';
    const escposBase64 =
      typeof body?.escposBase64 === 'string' && body.escposBase64.trim()
        ? body.escposBase64.trim()
        : undefined;
    const plainText =
      typeof body?.plainText === 'string' && body.plainText.trim()
        ? body.plainText
        : undefined;

    if (!escposBase64 && !plainText) {
      res.status(400).json({ error: 'El trabajo de impresión está vacío.' });
      return;
    }

    const bucket = getOrCreateRelayBucket(uid);
    const isAgentOnline = bucket.lastSeenAt > 0 && Date.now() - bucket.lastSeenAt < 30000;
    if (!isAgentOnline) {
      res.status(503).json({
        error:
          'No hay ninguna PC conectada al relay de Render. Ejecuta `node server.js --render-url ... --relay-key ...` en la PC con la impresora USB.',
      });
      return;
    }

    const job: RelayPrintJob = {
      id: `job-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`,
      title,
      escposBase64,
      plainText,
      createdAt: Date.now(),
    };

    const ackPromise = new Promise<RelayAckResult>((resolve) => {
      const timer = setTimeout(() => {
        bucket.pendingAcks.delete(job.id);
        resolve({
          ok: false,
          error: 'Tiempo agotado esperando respuesta de la impresora USB local.',
        });
      }, 15000);
      bucket.pendingAcks.set(job.id, { resolve, timer });
    });

    if (bucket.waiter) {
      const wake = bucket.waiter;
      bucket.waiter = null;
      wake(job);
    } else {
      // Purge stale jobs older than 60s before pushing
      const cutoff = Date.now() - 60000;
      bucket.queue = bucket.queue.filter((j) => j.createdAt >= cutoff);
      bucket.queue.push(job);
    }

    const result = await ackPromise;
    if (!result.ok) {
      res.status(502).json({ error: result.error || 'Error al imprimir en la impresora USB.' });
      return;
    }
    res.json({ ok: true, detail: result.detail || 'Impreso correctamente vía Render.' });
  });

  app.get('/api/printer-relay/poll', async (req, res: Response) => {
    const authHeader = req.headers.authorization || '';
    const relayKey = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!relayKey) {
      res.status(401).json({ error: 'Relay key requerida' });
      return;
    }

    let uid: string | null = null;
    try {
      uid = await findUserUidByRelayKey(relayKey);
    } catch {
      res.status(500).json({ error: 'Error validando clave de impresora' });
      return;
    }

    if (!uid) {
      res.status(401).json({ error: 'Relay key inválida' });
      return;
    }

    const bucket = getOrCreateRelayBucket(uid);
    bucket.lastSeenAt = Date.now();
    if (typeof req.query.driver === 'string' && req.query.driver.trim()) {
      bucket.driver = req.query.driver.trim().slice(0, 120);
    }

    if (bucket.queue.length > 0) {
      const nextJob = bucket.queue.shift() || null;
      res.json({ job: nextJob });
      return;
    }

    if (bucket.waiter) {
      bucket.waiter(null);
      bucket.waiter = null;
    }

    const job = await new Promise<RelayPrintJob | null>((resolve) => {
      const timer = setTimeout(() => {
        if (bucket.waiter === onJob) {
          bucket.waiter = null;
        }
        resolve(null);
      }, 18000);

      const onJob = (incoming: RelayPrintJob | null) => {
        clearTimeout(timer);
        resolve(incoming);
      };

      bucket.waiter = onJob;
      req.on('close', () => {
        clearTimeout(timer);
        if (bucket.waiter === onJob) {
          bucket.waiter = null;
        }
        resolve(null);
      });
    });

    bucket.lastSeenAt = Date.now();
    res.json({ job });
  });

  app.post('/api/printer-relay/ack', async (req, res: Response) => {
    const authHeader = req.headers.authorization || '';
    const relayKey = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!relayKey) {
      res.status(401).json({ error: 'Relay key requerida' });
      return;
    }

    let uid: string | null = null;
    try {
      uid = await findUserUidByRelayKey(relayKey);
    } catch {
      res.status(500).json({ error: 'Error validando clave de impresora' });
      return;
    }

    if (!uid) {
      res.status(401).json({ error: 'Relay key inválida' });
      return;
    }

    const body = req.body as { jobId?: unknown; ok?: unknown; detail?: unknown; error?: unknown };
    const jobId = typeof body?.jobId === 'string' ? body.jobId : '';
    const bucket = getOrCreateRelayBucket(uid);
    bucket.lastSeenAt = Date.now();

    const pending = bucket.pendingAcks.get(jobId);
    if (pending) {
      clearTimeout(pending.timer);
      bucket.pendingAcks.delete(jobId);
      pending.resolve({
        ok: Boolean(body?.ok),
        detail: typeof body?.detail === 'string' ? body.detail : undefined,
        error: typeof body?.error === 'string' ? body.error : undefined,
      });
    }

    res.json({ ok: true });
  });

  // Download standalone local USB printer server (server.js)
  app.get('/api/printer-server.js', (_req, res: Response) => {
    const printerServerPath = path.resolve(ROOT_DIR, 'server.js');
    if (!fs.existsSync(printerServerPath)) {
      res.status(404).json({ error: 'Archivo server.js no encontrado' });
      return;
    }
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="server.js"');
    res.sendFile(printerServerPath);
  });

  // Mount Vite in dev or serve built assets in production
  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(ROOT_DIR, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res: Response) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Victor Duran Work system ejecutándose en http://0.0.0.0:${PORT}`);
  });
}

void startServer();
