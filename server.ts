import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { adminAuth } from './src/lib/firebase-admin.ts';
import { requireAuth, type AuthRequest } from './src/middleware/auth.ts';
import {
  ensureEnvConfiguredAdminUser,
  getAppCredentialForUser,
  getFirstAppCredential,
} from './src/db/credentials.ts';
import {
  getPosStateForUser,
  resetPosStateForUser,
  savePosStateForUser,
  type PersistedPosState,
} from './src/db/posStore.ts';
import {
  isSupabaseConfigured,
  uploadProductImageFromDataUrl,
} from './src/db/supabaseClient.ts';
import {
  createDefaultInventory,
  DEFAULT_CUSTOMERS,
  DEFAULT_SETTINGS,
} from './src/data/initialData.ts';
import {
  findUserUidByRelayKey,
  getOrCreateRelayKey,
  rotateRelayKey,
} from './src/db/printerRelays.ts';
import {
  createAuthSession,
  deleteAuthSession,
  findValidAuthSession,
} from './src/db/sessions.ts';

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
const SESSION_COOKIE_NAME = 'vd_pos_session';
const SESSION_MAX_AGE_SECONDS = 365 * 24 * 60 * 60; // 365 days durable session

interface LoginAttemptState {
  failures: number;
  lockedUntil: number;
}

const loginAttempts = new Map<string, LoginAttemptState>();
const resetAttempts = new Map<string, LoginAttemptState>();

function recordFailedAttempt(
  map: Map<string, LoginAttemptState>,
  key: string,
  now: number
): void {
  if (map.size > 1000) {
    for (const [entryKey, state] of map.entries()) {
      if (state.lockedUntil <= now) {
        map.delete(entryKey);
      }
    }
    if (map.size > 1000) {
      map.clear();
    }
  }
  const currentFailures = (map.get(key)?.failures || 0) + 1;
  const lockedUntil = currentFailures >= 5 ? now + 2 * 60 * 1000 : 0;
  map.set(key, {
    failures: currentFailures >= 5 ? 0 : currentFailures,
    lockedUntil,
  });
}

function verifyPassword(password: string, salt: string, expectedHashHex: string): boolean {
  try {
    if (!salt || !expectedHashHex) return false;
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHashHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function constantTimeStringEqual(a: string, b: string): boolean {
  const bufA = crypto.createHash('sha256').update(a).digest();
  const bufB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(bufA, bufB);
}

function parseCookies(req: Request): Record<string, string> {
  const header = req.headers.cookie;
  if (!header) return {};
  const parsed: Record<string, string> = {};
  for (const part of header.split(';')) {
    const eqIndex = part.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = part.slice(0, eqIndex).trim();
    const rawVal = part.slice(eqIndex + 1).trim();
    if (!key) continue;
    try {
      parsed[key] = decodeURIComponent(rawVal);
    } catch {
      parsed[key] = rawVal;
    }
  }
  return parsed;
}

function isHttpsRequest(req: Request): boolean {
  const forwardedProto =
    typeof req.headers['x-forwarded-proto'] === 'string'
      ? req.headers['x-forwarded-proto'].split(',')[0].trim().toLowerCase()
      : '';
  return req.secure || forwardedProto === 'https';
}

function buildCookieAttributes(req: Request, maxAgeSeconds: number): string {
  const base = [`Path=/`, `Max-Age=${maxAgeSeconds}`, `HttpOnly`];
  if (isHttpsRequest(req)) {
    base.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    base.push('SameSite=Lax');
  }
  return base.join('; ');
}

function setSessionCookie(req: Request, res: Response, rawToken: string): void {
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(rawToken)}; ${buildCookieAttributes(
      req,
      SESSION_MAX_AGE_SECONDS
    )}`
  );
}

function clearSessionCookie(req: Request, res: Response): void {
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=; ${buildCookieAttributes(req, 0)}`
  );
}

function extractSessionToken(req: Request): { token: string; fromCookie: boolean } {
  const cookies = parseCookies(req);
  const cookieToken = cookies[SESSION_COOKIE_NAME]?.trim() || '';
  if (cookieToken) {
    return { token: cookieToken, fromCookie: true };
  }
  const rawHeader = req.headers['x-app-token'];
  const headerToken = typeof rawHeader === 'string' ? rawHeader.trim() : '';
  return { token: headerToken, fromCookie: false };
}

function verifyCookieCsrf(req: Request): boolean {
  const xRequestedWith = req.headers['x-requested-with'];
  if (typeof xRequestedWith === 'string' && xRequestedWith.toLowerCase() === 'xmlhttprequest') {
    return true;
  }
  if (typeof req.headers['x-app-token'] === 'string' && req.headers['x-app-token'].trim()) {
    return true;
  }
  const origin = req.headers.origin;
  const host =
    (typeof req.headers['x-forwarded-host'] === 'string'
      ? req.headers['x-forwarded-host'].split(',')[0].trim()
      : '') || req.headers.host;
  if (typeof origin === 'string' && host) {
    try {
      return new URL(origin).host === host;
    } catch {
      return false;
    }
  }
  return false;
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
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase())) {
    if (!verifyCookieCsrf(req)) {
      res.status(403).json({ error: 'Solicitud bloqueada por validación de origen.' });
      return;
    }
  }

  const { token, fromCookie } = extractSessionToken(req);
  if (!token) {
    res.status(401).json({ error: 'Se requiere iniciar sesión en el sistema.' });
    return;
  }

  let activeSession;
  try {
    activeSession = await findValidAuthSession(token);
  } catch {
    res.status(500).json({ error: 'No se pudo validar la sesión guardada.' });
    return;
  }

  if (!activeSession) {
    if (fromCookie) {
      clearSessionCookie(req, res);
    }
    res.status(401).json({ error: 'Tu sesión expiró o fue cerrada. Inicia sesión nuevamente.' });
    return;
  }

  // If a Google Firebase token is also supplied, enforce that both belong to the authorized user
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const firebaseToken = authHeader.slice(7).trim();
    if (firebaseToken) {
      try {
        const decoded = await adminAuth.verifyIdToken(firebaseToken);
        if (decoded.uid !== activeSession.userUid) {
          res.status(401).json({ error: 'La cuenta de Google no coincide con la sesión activa.' });
          return;
        }
      } catch {
        res.status(401).json({ error: 'Sesión de Google inválida o expirada.' });
        return;
      }
    }
  }

  req.posUid = activeSession.userUid;
  req.appSession = {
    uid: activeSession.userUid,
    sub: activeSession.username,
    owner: activeSession.ownerName,
  };
  next();
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(express.json({ limit: '12mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true, storage: 'supabase', configured: isSupabaseConfigured() });
  });

  // Check durable session cookie on page load / refresh
  app.get('/api/app-auth/session', async (req: Request, res: Response) => {
    const { token, fromCookie } = extractSessionToken(req);
    if (!token) {
      res.json({ authenticated: false });
      return;
    }

    try {
      const session = await findValidAuthSession(token);
      if (!session) {
        if (fromCookie) {
          clearSessionCookie(req, res);
        }
        res.json({ authenticated: false });
        return;
      }

      res.json({
        authenticated: true,
        username: session.username,
        ownerName: session.ownerName,
        authMethod: session.authMethod,
      });
    } catch (error) {
      console.error('Failed to validate durable session:', error);
      res.status(500).json({ error: 'No se pudo verificar la sesión actual.' });
    }
  });

  // Explicit logout revokes DB session and clears HttpOnly cookie
  app.post('/api/app-auth/logout', async (req: Request, res: Response) => {
    if (!verifyCookieCsrf(req)) {
      res.status(403).json({ error: 'Solicitud de cierre de sesión rechazada.' });
      return;
    }

    const { token } = extractSessionToken(req);
    if (token) {
      await deleteAuthSession(token);
    }
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  // Secondary POS credential status (Step 2 after Google Sign-In)
  app.get('/api/app-auth/status', requireAuth, async (req: AuthRequest, res: Response) => {
    const uid = req.user?.uid;
    if (!uid) {
      res.status(401).json({ error: 'Usuario no autenticado' });
      return;
    }

    try {
      await ensureEnvConfiguredAdminUser();
      const stored = await getAppCredentialForUser(uid);
      if (!stored) {
        res.status(403).json({
          error: 'El registro de nuevas cuentas está deshabilitado.',
        });
        return;
      }

      const { token } = extractSessionToken(req);
      const session = token ? await findValidAuthSession(token) : null;
      const matched = session && session.userUid === uid ? session : null;

      res.json({
        needsSetup: false,
        registrationDisabled: true,
        unlocked: Boolean(matched),
        username: matched?.username || null,
        ownerName: matched?.ownerName || 'Azira Arcia',
      });
    } catch (error) {
      console.error('Failed to check app auth status:', error);
      res.status(500).json({
        error:
          error instanceof Error
            ? error.message
            : 'Error al consultar el estado de acceso.',
      });
    }
  });

  // Disabled: no new accounts or credentials may be registered
  app.post('/api/app-auth/setup', (_req: Request, res: Response) => {
    res.status(403).json({
      error: 'El registro de nuevas cuentas está deshabilitado. Solo el usuario autorizado tiene acceso.',
    });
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
      await ensureEnvConfiguredAdminUser();
      const stored = await getAppCredentialForUser(uid);
      if (!stored) {
        res.status(403).json({
          error: 'El registro de nuevas cuentas está deshabilitado.',
        });
        return;
      }
      const userMatch = constantTimeStringEqual(
        username.toLowerCase(),
        stored.username.toLowerCase()
      );
      const passMatch = verifyPassword(password, stored.salt, stored.hash);
      const valid = userMatch && passMatch;

      if (!valid) {
        recordFailedAttempt(loginAttempts, attemptKey, now);
        res.status(401).json({ error: 'Usuario o contraseña incorrectos.' });
        return;
      }

      loginAttempts.delete(attemptKey);
      const { rawToken } = await createAuthSession(uid, stored.username, 'Azira Arcia', 'google');
      setSessionCookie(req, res, rawToken);
      res.json({
        ok: true,
        username: stored.username,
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
      await ensureEnvConfiguredAdminUser();
      const configured = await getFirstAppCredential();
      if (!configured) {
        res.status(403).json({
          error: 'No hay un usuario configurado y el registro de nuevas cuentas está deshabilitado.',
        });
        return;
      }

      const { token } = extractSessionToken(req);
      const session = token ? await findValidAuthSession(token) : null;

      res.json({
        needsSetup: false,
        registrationDisabled: true,
        unlocked: Boolean(session),
        username: session?.username || null,
        ownerName: session?.ownerName || 'Azira Arcia',
      });
    } catch (error) {
      console.error('Failed to check direct app auth status:', error);
      res.status(500).json({
        error:
          error instanceof Error
            ? error.message
            : 'Error al consultar el estado de acceso.',
      });
    }
  });

  // Disabled: no new accounts or credentials may be registered
  app.post('/api/app-auth/direct-setup', (_req: Request, res: Response) => {
    res.status(403).json({
      error: 'El registro de nuevas cuentas está deshabilitado. Solo el usuario autorizado tiene acceso.',
    });
  });

  // Direct login exclusively for the already-configured user (skipping Google Sign-In)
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
      await ensureEnvConfiguredAdminUser();
      const configured = await getFirstAppCredential();
      if (!configured) {
        res.status(403).json({
          error: 'El registro de nuevas cuentas está deshabilitado.',
        });
        return;
      }

      const userMatch = constantTimeStringEqual(
        username.toLowerCase(),
        configured.username.toLowerCase()
      );
      const passMatch = verifyPassword(password, configured.salt, configured.hash);
      const valid = userMatch && passMatch;

      if (!valid) {
        recordFailedAttempt(loginAttempts, attemptKey, now);
        res.status(401).json({ error: 'Usuario o contraseña incorrectos.' });
        return;
      }

      loginAttempts.delete(attemptKey);
      const { rawToken } = await createAuthSession(
        configured.userUid,
        configured.username,
        'Azira Arcia',
        'direct'
      );
      setSessionCookie(req, res, rawToken);
      res.json({
        ok: true,
        username: configured.username,
        ownerName: 'Azira Arcia',
      });
    } catch (error) {
      console.error('Failed to verify direct app credentials:', error);
      res.status(500).json({
        error:
          error instanceof Error
            ? error.message
            : 'Error al validar tus credenciales.',
      });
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
      const state = await getPosStateForUser(uid);
      res.json({ state });
    } catch (error) {
      console.error('Failed to fetch POS store from Supabase:', error);
      res.status(500).json({
        error:
          error instanceof Error
            ? error.message
            : 'No se pudieron cargar los datos guardados desde Supabase.',
      });
    }
  });

  // Upload product image directly to Supabase Storage (bucket: product-images)
  app.post('/api/storage/product-image', requirePosSession, async (req: PosSessionRequest, res: Response) => {
    const uid = req.posUid;
    if (!uid) {
      res.status(401).json({ error: 'Usuario no autenticado' });
      return;
    }

    const body = req.body as { dataUrl?: unknown };
    const dataUrl = typeof body?.dataUrl === 'string' ? body.dataUrl : '';
    if (!dataUrl) {
      res.status(400).json({ error: 'No se recibió ninguna imagen para subir.' });
      return;
    }

    try {
      const imageUrl = await uploadProductImageFromDataUrl(uid, dataUrl);
      res.json({ ok: true, imageUrl });
    } catch (error) {
      console.error('Failed to upload product image to Supabase Storage:', error);
      res.status(500).json({
        error:
          error instanceof Error
            ? error.message
            : 'No se pudo guardar la imagen en Supabase Storage.',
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
      inventory: Array.isArray(candidate.inventory) ? candidate.inventory : undefined,
    };

    try {
      const { imageUrlOverrides } = await savePosStateForUser(uid, normalizedState);
      res.json({
        ok: true,
        savedAt: new Date().toISOString(),
        imageUrlOverrides,
      });
    } catch (error) {
      console.error('Failed to save POS store to Supabase:', error);
      res.status(500).json({
        error:
          error instanceof Error
            ? error.message
            : 'No se pudieron guardar los cambios en Supabase.',
      });
    }
  });

  app.post('/api/store/reset', requirePosSession, async (req: PosSessionRequest, res: Response) => {
    const uid = req.posUid;
    if (!uid) {
      res.status(401).json({ error: 'Usuario no autenticado' });
      return;
    }

    const attemptKey = `reset:${uid}:${req.ip || 'unknown'}`;
    const now = Date.now();
    const attempt = resetAttempts.get(attemptKey);
    if (attempt && attempt.lockedUntil > now) {
      const waitSecs = Math.ceil((attempt.lockedUntil - now) / 1000);
      res.status(429).json({
        error: `Demasiados intentos incorrectos. Espera ${waitSecs} segundos antes de reintentar.`,
      });
      return;
    }

    const body = req.body as { password?: unknown };
    const password = typeof body?.password === 'string' ? body.password.trim() : '';
    if (!password) {
      res.status(400).json({ error: 'Ingresa la contraseña de autorización para reiniciar.' });
      return;
    }

    try {
      const stored = (await getAppCredentialForUser(uid)) || (await getFirstAppCredential());
      const envResetPass = process.env.RESET_PASSCODE?.trim();

      let valid = false;
      if (envResetPass && constantTimeStringEqual(password, envResetPass)) {
        valid = true;
      } else if (stored) {
        if (verifyPassword(password, stored.salt, stored.hash)) {
          valid = true;
        } else if (password.length > 0) {
          const toggledFirst =
            password[0] === password[0].toUpperCase()
              ? password[0].toLowerCase() + password.slice(1)
              : password[0].toUpperCase() + password.slice(1);
          if (verifyPassword(toggledFirst, stored.salt, stored.hash)) {
            valid = true;
          }
        }
      }

      if (!valid) {
        recordFailedAttempt(resetAttempts, attemptKey, now);
        res.status(401).json({ error: 'Contraseña incorrecta. No se realizaron cambios.' });
        return;
      }

      resetAttempts.delete(attemptKey);

      const cleanState: PersistedPosState = {
        products: [],
        customers: [DEFAULT_CUSTOMERS[0]],
        invoices: [],
        shifts: [],
        settings: { ...DEFAULT_SETTINGS },
        inventory: createDefaultInventory(),
      };

      await resetPosStateForUser(uid, cleanState);
      res.json({ ok: true, state: cleanState });
    } catch (error) {
      console.error('Failed to reset POS store:', error);
      res.status(500).json({
        error: 'No se pudo completar el reinicio del sistema en la base de datos.',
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
      res.on('close', () => {
        if (!res.writableEnded) {
          clearTimeout(timer);
          if (bucket.waiter === onJob) {
            bucket.waiter = null;
          }
          resolve(null);
        }
      });
    });

    bucket.lastSeenAt = Date.now();
    if (!res.headersSent && !res.writableEnded) {
      res.json({ job });
    }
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
    app.use('/api', (_req: Request, res: Response) => {
      res.status(404).json({ error: 'Ruta de API no encontrada' });
    });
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
