import crypto from 'node:crypto';
import { db, nowIso, newId } from './db.js';
import { config } from './config.js';
import { ApiError, hashToken, newToken, sanitizeUser } from './core.js';

export const SESSION_COOKIE = 'postly_session';

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { hash, salt };
}

export function verifyPassword(password, hash, salt) {
  if (!hash || !salt) return false;
  const candidate = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(hash, 'hex');
  if (candidate.length !== expected.length) return false;
  return crypto.timingSafeEqual(candidate, expected);
}

function isSecureRequest(req) {
  return req.secure || req.headers['x-forwarded-proto'] === 'https';
}

export async function createSession(user, req, res) {
  const token = newToken();
  const now = nowIso();
  const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
  await db.run('INSERT INTO sessions (id, user_id, expires_at, created_at, user_agent, ip) VALUES (?, ?, ?, ?, ?, ?)', [
    hashToken(token),
    user.id,
    expiresAt,
    now,
    String(req.headers['user-agent'] || '').slice(0, 300),
    String(req.ip || '').slice(0, 80),
  ]);
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isSecureRequest(req),
    path: '/',
    maxAge: 30 * 24 * 60 * 60 * 1000,
  });
  return token;
}

export async function destroySession(req, res) {
  if (req.sessionId) {
    await db.run('DELETE FROM sessions WHERE id = ?', [req.sessionId]);
  }
  res.clearCookie(SESSION_COOKIE, { path: '/' });
}

export async function attachUser(req, _res, next) {
  const token = req.cookies?.[SESSION_COOKIE];
  if (!token) return next();
  const sessionId = hashToken(token);
  const session = await db.get('SELECT * FROM sessions WHERE id = ?', [sessionId]);
  if (!session) return next();
  if (session.expires_at < nowIso()) {
    await db.run('DELETE FROM sessions WHERE id = ?', [sessionId]);
    return next();
  }
  const user = await db.get('SELECT * FROM users WHERE id = ?', [session.user_id]);
  if (!user || user.status !== 'active') {
    await db.run('DELETE FROM sessions WHERE id = ?', [sessionId]);
    return next();
  }
  req.user = sanitizeUser(user);
  req.userRow = user;
  req.sessionId = sessionId;
  next();
}

export function requireAuth(req, _res, next) {
  if (!req.user) return next(new ApiError(401, 'UNAUTHENTICATED', 'You need to sign in to continue.'));
  next();
}

export function requireAdmin(req, _res, next) {
  if (!req.user) return next(new ApiError(401, 'UNAUTHENTICATED', 'You need to sign in to continue.'));
  if (req.user.role !== 'admin') return next(new ApiError(403, 'FORBIDDEN', 'Administrator access is required.'));
  next();
}

export async function createAuthToken(userId, type, ttlMs) {
  const raw = newToken();
  const now = nowIso();
  await db.run('INSERT INTO auth_tokens (id, user_id, token_hash, type, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)', [
    newId('tok'),
    userId,
    hashToken(raw),
    type,
    new Date(Date.now() + ttlMs).toISOString(),
    now,
  ]);
  return raw;
}

export async function consumeAuthToken(raw, type) {
  if (!raw || typeof raw !== 'string') return null;
  const row = await db.get('SELECT * FROM auth_tokens WHERE token_hash = ? AND type = ?', [hashToken(raw), type]);
  if (!row) return null;
  if (row.used_at) return null;
  if (row.expires_at < nowIso()) return null;
  await db.run('UPDATE auth_tokens SET used_at = ? WHERE id = ?', [nowIso(), row.id]);
  return row;
}

export async function promoteIfAdmin(user) {
  if (user && user.role !== 'admin' && config.adminEmails.includes(String(user.email || '').toLowerCase())) {
    await db.run("UPDATE users SET role = 'admin', updated_at = ? WHERE id = ?", [nowIso(), user.id]);
    return { ...user, role: 'admin' };
  }
  return user;
}

export function googleConfigured() {
  return Boolean(config.google.clientId && config.google.clientSecret);
}
