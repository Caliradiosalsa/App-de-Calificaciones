import crypto from 'node:crypto';
import { Request, Response, NextFunction } from 'express';
import { UserRole, User } from '../types/scoring';

export interface ServerUser extends User {
  passwordHash: string;
}

export interface Session {
  id: string;
  userId: string;
  username: string;
  role: UserRole;
  name: string;
  judgeIndex?: number;
  createdAt: number;
  expiresAt: number;
}

export interface AuthenticatedRequest extends Request {
  sessionUser?: Session;
}

// In-memory active session store
const sessions = new Map<string, Session>();
const SESSION_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derivedKey = crypto.scryptSync(password, salt, 64);
  return `scrypt:${salt}:${derivedKey.toString('hex')}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  if (!storedHash || !password) return false;
  const parts = storedHash.split(':');
  if (parts.length === 3 && parts[0] === 'scrypt') {
    const salt = parts[1];
    const key = parts[2];
    const keyBuffer = Buffer.from(key, 'hex');
    const derivedKey = crypto.scryptSync(password, salt, 64);
    return crypto.timingSafeEqual(keyBuffer, derivedKey);
  }
  // Fallback comparison for unhashed legacy records before migration
  return password === storedHash;
}

/**
 * Versión asíncrona de `verifyPassword` para el login.
 *
 * `scryptSync` bloquea el event loop durante todo el cálculo (decenas de ms con los
 * parámetros por defecto). En un servidor de una sola hebra eso convierte cada intento
 * de login en una pausa global: con suficiente concurrencia, un atacante puede degradar
 * a todos los jueces sin necesidad de acertar la contraseña. `crypto.scrypt` usa el
 * threadpool y libera la hebra principal.
 *
 * El fallback legacy (texto plano) se mantiene igual que en la versión síncrona.
 */
export function verifyPasswordAsync(password: string, storedHash: string): Promise<boolean> {
  return new Promise((resolve) => {
    if (!storedHash || !password) {
      resolve(false);
      return;
    }
    const parts = storedHash.split(':');
    if (parts.length === 3 && parts[0] === 'scrypt') {
      const salt = parts[1];
      const key = parts[2];
      if (!/^[a-f0-9]+$/i.test(key) || key.length % 2 !== 0) {
        resolve(false);
        return;
      }
      const keyBuffer = Buffer.from(key, 'hex');
      crypto.scrypt(password, salt, 64, (err, derivedKey) => {
        if (err || derivedKey.length !== keyBuffer.length) {
          resolve(false);
          return;
        }
        try {
          resolve(crypto.timingSafeEqual(keyBuffer, derivedKey));
        } catch {
          resolve(false);
        }
      });
      return;
    }
    resolve(password === storedHash);
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// Limitador de intentos de login (en memoria, por proceso)
//
// Sin límite, un atacante puede probar contraseñas indefinidamente. Se usan dos
// cubos independientes: por IP (frena la fuerza bruta desde un origen) y por
// nombre de usuario (frena el ataque distribuido contra una cuenta concreta).
// No sustituye a un WAF, pero cierra el vector trivial sin añadir dependencias.
// ─────────────────────────────────────────────────────────────────────────────

interface LoginBucket {
  count: number;
  firstAt: number;
  blockedUntil: number;
}

const loginBuckets = new Map<string, LoginBucket>();
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_FAILURES = 10;
const LOGIN_BLOCK_MS = 15 * 60 * 1000;
const LOGIN_BUCKETS_MAX = 10000;

function pruneLoginBuckets(now: number): void {
  if (loginBuckets.size <= LOGIN_BUCKETS_MAX) return;
  for (const [key, bucket] of loginBuckets) {
    if (bucket.blockedUntil <= now && now - bucket.firstAt > LOGIN_WINDOW_MS) {
      loginBuckets.delete(key);
    }
  }
}

export function getLoginBlockRemainingMs(key: string): number {
  const bucket = loginBuckets.get(key);
  if (!bucket) return 0;
  const now = Date.now();
  if (bucket.blockedUntil > now) return bucket.blockedUntil - now;
  if (now - bucket.firstAt > LOGIN_WINDOW_MS) {
    loginBuckets.delete(key);
  }
  return 0;
}

export function registerLoginFailure(key: string): void {
  const now = Date.now();
  const bucket = loginBuckets.get(key);
  if (!bucket || now - bucket.firstAt > LOGIN_WINDOW_MS) {
    loginBuckets.set(key, { count: 1, firstAt: now, blockedUntil: 0 });
  } else {
    bucket.count += 1;
    if (bucket.count >= LOGIN_MAX_FAILURES) {
      bucket.blockedUntil = now + LOGIN_BLOCK_MS;
    }
  }
  pruneLoginBuckets(now);
}

export function clearLoginFailures(key: string): void {
  loginBuckets.delete(key);
}

/**
 * Invalida todas las sesiones activas de un usuario.
 *
 * Se usa al eliminar una cuenta o al cambiarle el rol: una sesión guarda una copia
 * del rol en el momento del login, así que sin esto un juez degradado conservaría
 * sus permisos hasta 24 h. El middleware de revalidación también corrige el rol en
 * cada petición; esto además expulsa la sesión, que es la garantía fuerte.
 */
export function deleteSessionsForUser(userId: string): number {
  let deleted = 0;
  for (const [token, session] of sessions) {
    if (session.userId === userId) {
      sessions.delete(token);
      deleted += 1;
    }
  }
  return deleted;
}

export function timingSafeCompare(a: string, b: string): boolean {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const hashA = crypto.createHash('sha256').update(a).digest();
  const hashB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

export const KNOWN_WEAK_PASSWORDS = new Set([
  'admin',
  'super',
  'superadmin',
  'password',
  '12345678',
  '123456789',
  '1234567890',
  'qwertyui',
  'juez1234',
  'admin123',
  'adminadmin',
  'superadmin1',
  'calificaciones',
]);

export function validatePasswordStrength(
  password: string,
  username?: string
): { valid: boolean; error?: string } {
  if (!password || typeof password !== 'string') {
    return { valid: false, error: 'La contraseña es requerida.' };
  }

  const trimmed = password.trim();

  // 1. Longitud mínima de 8 caracteres
  if (trimmed.length < 8) {
    return {
      valid: false,
      error: 'La contraseña debe tener al menos 8 caracteres.',
    };
  }

  // 2. Debe contener al menos una letra y al menos un número
  const hasLetter = /[a-zA-Z]/.test(trimmed);
  const hasNumber = /[0-9]/.test(trimmed);
  if (!hasLetter || !hasNumber) {
    return {
      valid: false,
      error: 'La contraseña debe incluir al menos una letra y un número.',
    };
  }

  // 3. No puede coincidir con el nombre de usuario
  if (username && trimmed.toLowerCase() === username.trim().toLowerCase()) {
    return {
      valid: false,
      error: 'La contraseña no puede coincidir con el nombre de usuario.',
    };
  }

  // 4. No puede ser una contraseña débil o de demostración conocida
  const lower = trimmed.toLowerCase();
  if (KNOWN_WEAK_PASSWORDS.has(lower) || DEFAULT_USER_PASSWORDS[lower]) {
    return {
      valid: false,
      error: 'La contraseña elegida es insegura, común o una credencial de demostración.',
    };
  }

  return { valid: true };
}

export function generateSecureInitialPassword(): string {
  let candidate = '';
  do {
    candidate = crypto.randomBytes(9).toString('base64url');
  } while (!validatePasswordStrength(candidate).valid);
  return candidate;
}

export function isDemoUserWithKnownKey(u: {
  username: string;
  passwordHash?: string;
  password?: string;
  id?: string;
}): boolean {
  const defaultPass = DEFAULT_USER_PASSWORDS[u.username];
  if (defaultPass) {
    if (u.password && u.password === defaultPass) {
      return true;
    }
    if (!u.passwordHash) {
      return true;
    }
    if (verifyPassword(defaultPass, u.passwordHash)) {
      return true;
    }
  }
  const allKnownDemoPasswords = Object.values(DEFAULT_USER_PASSWORDS);
  if (u.passwordHash) {
    for (const demoPass of allKnownDemoPasswords) {
      if (verifyPassword(demoPass, u.passwordHash)) {
        return true;
      }
    }
  }
  return false;
}

export function createSession(user: { id: string; username: string; role: UserRole; name: string; judgeIndex?: number }): string {
  const token = crypto.randomBytes(32).toString('hex');
  const now = Date.now();
  sessions.set(token, {
    id: token,
    userId: user.id,
    username: user.username,
    role: user.role,
    name: user.name,
    judgeIndex: user.judgeIndex,
    createdAt: now,
    expiresAt: now + SESSION_TTL_MS,
  });
  return token;
}

export function getSession(token: string): Session | null {
  if (!token) return null;
  const session = sessions.get(token);
  if (!session) return null;
  if (Date.now() > session.expiresAt) {
    sessions.delete(token);
    return null;
  }
  return session;
}

export function deleteSession(token: string): void {
  if (token) {
    sessions.delete(token);
  }
}

export function extractToken(req: Request): string | null {
  const cookieHeader = req.headers.cookie;
  if (cookieHeader && typeof cookieHeader === 'string') {
    const cookies = cookieHeader.split(';').map((c) => c.trim());
    for (const cookie of cookies) {
      if (cookie.startsWith('danza_session=')) {
        return cookie.slice('danza_session='.length);
      }
    }
  }
  return null;
}

export function authMiddleware(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const token = extractToken(req);
  if (token) {
    const session = getSession(token);
    if (session) {
      req.sessionUser = session;
    }
  }
  next();
}

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  if (!req.sessionUser) {
    res.status(401).json({ error: 'Acceso no autorizado. Debe iniciar sesión.' });
    return;
  }
  next();
}

export function requireRole(...roles: UserRole[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (!req.sessionUser) {
      res.status(401).json({ error: 'Acceso no autorizado.' });
      return;
    }
    if (!roles.includes(req.sessionUser.role)) {
      res.status(403).json({
        error: `Permiso denegado. Se requiere uno de los siguientes roles: ${roles.join(', ')}`,
      });
      return;
    }
    next();
  };
}

export function isDemoAllowed(env?: string): boolean {
  const currentEnv = env ?? process.env.NODE_ENV;
  return currentEnv !== 'production';
}

export const DEFAULT_USER_PASSWORDS: Record<string, string> = {
  admin: 'admin',
  superadmin: 'super',
  juez1: 'juez1',
  juez2: 'juez2',
  juez3: 'juez3',
  juez4: 'juez4',
  juez5: 'juez5',
  juez6: 'juez6',
  juez7: 'juez7',
  juez8: 'juez8',
  juez9: 'juez9',
  juez10: 'juez10',
};
