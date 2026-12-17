import express from 'express';
import crypto from 'node:crypto';
import { z } from 'zod';
import { db, nowIso, newId } from '../db.js';
import { config, capabilities } from '../config.js';
import { ApiError, validate, createRateLimiter, sanitizeUser, sanitizeProfile, getSettings, publicSettings, featureEnabled } from '../core.js';
import {
  SESSION_COOKIE,
  hashPassword,
  verifyPassword,
  createSession,
  destroySession,
  createAuthToken,
  consumeAuthToken,
  promoteIfAdmin,
  requireAuth,
  googleConfigured,
} from '../auth.js';
import { sendEmail, verifyEmailTemplate, resetPasswordTemplate } from '../mail.js';
import { safeFetch } from '../http.js';

const router = express.Router();
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const emailSchema = z.string().max(254).regex(EMAIL_RE, 'Enter a valid email address');
const passwordSchema = z.string().min(8, 'Password must be at least 8 characters').max(128, 'Password is too long');

const signupSchema = z.object({
  name: z.string().max(80).optional().default(''),
  email: emailSchema,
  password: passwordSchema,
});

const loginSchema = z.object({ email: emailSchema, password: z.string().min(1).max(128) });

const limiter = {
  signup: createRateLimiter({ windowMs: 15 * 60 * 1000, max: 20, keyPrefix: 'signup' }),
  login: createRateLimiter({ windowMs: 15 * 60 * 1000, max: 30, keyPrefix: 'login' }),
  recovery: createRateLimiter({ windowMs: 15 * 60 * 1000, max: 10, keyPrefix: 'recovery' }),
};

const normalizeEmail = (email) => String(email).trim().toLowerCase();

async function ensureProfile(userId) {
  const existing = await db.get('SELECT * FROM profiles WHERE user_id = ?', [userId]);
  if (existing) return existing;
  await db.run('INSERT INTO profiles (user_id, created_at, updated_at) VALUES (?, ?, ?)', [userId, nowIso(), nowIso()]);
  return db.get('SELECT * FROM profiles WHERE user_id = ?', [userId]);
}

async function issueVerification(user, req) {
  const token = await createAuthToken(user.id, 'verify', 24 * 60 * 60 * 1000);
  const link = `${req.protocol}://${req.get('host')}/verify-email?token=${token}`;
  const template = verifyEmailTemplate({ name: user.name, link });
  const delivery = await sendEmail({ to: user.email, ...template });
  if (delivery.delivered) return { sent: true, devLink: null };
  if (config.emailDevMode) return { sent: false, devLink: link, note: 'Email delivery is not configured; use this verification link directly.' };
  return { sent: false, devLink: null, note: 'Email delivery is currently unavailable. Please try resending later.' };
}

async function issueReset(user, req) {
  const token = await createAuthToken(user.id, 'reset', 60 * 60 * 1000);
  const link = `${req.protocol}://${req.get('host')}/reset-password?token=${token}`;
  const template = resetPasswordTemplate({ name: user.name, link });
  const delivery = await sendEmail({ to: user.email, ...template });
  if (delivery.delivered) return { sent: true, devLink: null };
  if (config.emailDevMode) return { sent: false, devLink: link, note: 'Email delivery is not configured; use this link directly.' };
  return { sent: false, devLink: null, note: 'Email delivery is currently unavailable. Please try again later.' };
}

router.post('/signup', limiter.signup, async (req, res) => {
  const { name, email, password } = validate(signupSchema, req.body || {});
  const normalized = normalizeEmail(email);
  const existing = await db.get('SELECT * FROM users WHERE email = ?', [normalized]);
  if (existing) {
    throw new ApiError(
      409,
      'EMAIL_EXISTS',
      existing.provider === 'google' && !existing.password_hash
        ? 'This email is registered with Google. Continue with Google to sign in.'
        : 'An account with this email already exists. Try signing in instead.',
    );
  }
  const { hash, salt } = hashPassword(password);
  const now = nowIso();
  const userId = newId('usr');
  await db.run(
    `INSERT INTO users (id, email, password_hash, password_salt, name, role, status, email_verified, provider, created_at, updated_at, last_login_at)
     VALUES (?, ?, ?, ?, ?, 'user', 'active', 0, 'password', ?, ?, ?)`,
    [userId, normalized, hash, salt, String(name || '').trim().slice(0, 80), now, now, now],
  );
  await ensureProfile(userId);
  let user = await db.get('SELECT * FROM users WHERE id = ?', [userId]);
  user = await promoteIfAdmin(user);
  const verification = await issueVerification(user, req);
  await createSession(user, req, res);
  res.status(201).json({ user: sanitizeUser(user), verification, profile: sanitizeProfile(await ensureProfile(userId)) });
});

router.post('/login', limiter.login, async (req, res) => {
  const { email, password } = validate(loginSchema, req.body || {});
  const normalized = normalizeEmail(email);
  let user = await db.get('SELECT * FROM users WHERE email = ?', [normalized]);
  if (!user || !user.password_hash) {
    throw new ApiError(401, 'INVALID_CREDENTIALS', 'Incorrect email or password.');
  }
  if (!verifyPassword(password, user.password_hash, user.password_salt)) {
    throw new ApiError(401, 'INVALID_CREDENTIALS', 'Incorrect email or password.');
  }
  if (user.status !== 'active') {
    throw new ApiError(403, 'ACCOUNT_SUSPENDED', 'This account has been suspended. Contact support for assistance.');
  }
  user = await promoteIfAdmin(user);
  await db.run('UPDATE users SET last_login_at = ?, updated_at = ? WHERE id = ?', [nowIso(), nowIso(), user.id]);
  await createSession(user, req, res);
  res.json({ user: sanitizeUser(user), profile: sanitizeProfile(await ensureProfile(user.id)) });
});

router.post('/logout', async (req, res) => {
  await destroySession(req, res);
  res.json({ ok: true });
});

router.get('/me', async (req, res) => {
  const settings = await getSettings();
  const flags = await featureEnabled('__none__').then(async () => {
    const raw = settings.feature_flags;
    try {
      return JSON.parse(raw || '{}');
    } catch {
      return {};
    }
  });
  res.json({
    user: req.user || null,
    profile: req.user ? sanitizeProfile(await ensureProfile(req.user.id)) : null,
    capabilities: capabilities(),
    settings: publicSettings(settings),
    featureFlags: flags,
  });
});

router.post('/verify-email', async (req, res) => {
  const token = typeof req.body?.token === 'string' ? req.body.token : '';
  if (!token) throw new ApiError(400, 'VALIDATION_ERROR', 'Verification token is required.');
  const row = await consumeAuthToken(token, 'verify');
  if (!row) throw new ApiError(400, 'INVALID_TOKEN', 'This verification link is invalid or has expired.');
  await db.run('UPDATE users SET email_verified = 1, updated_at = ? WHERE id = ?', [nowIso(), row.user_id]);
  const user = await db.get('SELECT * FROM users WHERE id = ?', [row.user_id]);
  res.json({ ok: true, user: sanitizeUser(user) });
});

router.post('/resend-verification', requireAuth, limiter.recovery, async (req, res) => {
  const user = await db.get('SELECT * FROM users WHERE id = ?', [req.user.id]);
  if (user.email_verified) return res.json({ ok: true, alreadyVerified: true });
  const verification = await issueVerification(user, req);
  res.json({ ok: true, verification });
});

router.post('/forgot-password', limiter.recovery, async (req, res) => {
  const parsed = validate(z.object({ email: emailSchema }), req.body || {});
  const normalized = normalizeEmail(parsed.email);
  const user = await db.get('SELECT * FROM users WHERE email = ?', [normalized]);
  if (!user || !user.password_hash) {
    return res.json({ ok: true, message: 'If an account exists for that email, a reset link has been sent.' });
  }
  const reset = await issueReset(user, req);
  res.json({ ok: true, message: 'If an account exists for that email, a reset link has been sent.', reset });
});

router.post('/reset-password', limiter.recovery, async (req, res) => {
  const parsed = validate(z.object({ token: z.string().min(10).max(256), password: passwordSchema }), req.body || {});
  const row = await consumeAuthToken(parsed.token, 'reset');
  if (!row) throw new ApiError(400, 'INVALID_TOKEN', 'This reset link is invalid or has expired.');
  const { hash, salt } = hashPassword(parsed.password);
  await db.run('UPDATE users SET password_hash = ?, password_salt = ?, updated_at = ? WHERE id = ?', [hash, salt, nowIso(), row.user_id]);
  await db.run('DELETE FROM sessions WHERE user_id = ?', [row.user_id]);
  res.json({ ok: true, message: 'Password updated. You can now sign in with your new password.' });
});

router.post('/change-password', requireAuth, async (req, res) => {
  const parsed = validate(
    z.object({ currentPassword: z.string().min(1).max(128), newPassword: passwordSchema }),
    req.body || {},
  );
  const user = await db.get('SELECT * FROM users WHERE id = ?', [req.user.id]);
  if (!user.password_hash || !verifyPassword(parsed.currentPassword, user.password_hash, user.password_salt)) {
    throw new ApiError(400, 'INVALID_PASSWORD', 'Your current password is incorrect.');
  }
  const { hash, salt } = hashPassword(parsed.newPassword);
  await db.run('UPDATE users SET password_hash = ?, password_salt = ?, updated_at = ? WHERE id = ?', [hash, salt, nowIso(), user.id]);
  if (req.sessionId) {
    await db.run('DELETE FROM sessions WHERE user_id = ? AND id <> ?', [user.id, req.sessionId]);
  }
  res.json({ ok: true, message: 'Password changed.' });
});

// ---- Google OAuth ----
const GOOGLE_STATE_COOKIE = 'postly_oauth_state';

router.get('/google', async (req, res) => {
  if (!googleConfigured()) {
    return res.redirect('/login?error=google_not_configured');
  }
  const state = crypto.randomBytes(20).toString('hex');
  res.cookie(GOOGLE_STATE_COOKIE, state, {
    httpOnly: true,
    sameSite: 'lax',
    secure: req.secure || req.headers['x-forwarded-proto'] === 'https',
    path: '/',
    maxAge: 10 * 60 * 1000,
  });
  const redirectUri = `${req.protocol}://${req.get('host')}/api/auth/google/callback`;
  const params = new URLSearchParams({
    client_id: config.google.clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'openid email profile',
    state,
    prompt: 'select_account',
  });
  res.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
});

router.get('/google/callback', async (req, res) => {
  const fail = (reason) => res.redirect(`/login?error=${encodeURIComponent(reason)}`);
  if (!googleConfigured()) return fail('google_not_configured');
  const { code, state } = req.query;
  const expectedState = req.cookies?.[GOOGLE_STATE_COOKIE];
  res.clearCookie(GOOGLE_STATE_COOKIE, { path: '/' });
  if (!code || !state || !expectedState || state !== expectedState) return fail('google_state');
  try {
    const redirectUri = `${req.protocol}://${req.get('host')}/api/auth/google/callback`;
    const tokenResponse = await safeFetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code: String(code),
        client_id: config.google.clientId,
        client_secret: config.google.clientSecret,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      }).toString(),
    });
    const tokenData = await tokenResponse.json().catch(() => null);
    if (!tokenResponse.ok || !tokenData?.access_token) return fail('google_exchange');
    const profileResponse = await safeFetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    });
    const info = await profileResponse.json().catch(() => null);
    if (!profileResponse.ok || !info?.email) return fail('google_profile');
    const email = normalizeEmail(info.email);
    if (!EMAIL_RE.test(email)) return fail('google_profile');
    const now = nowIso();
    let user = await db.get('SELECT * FROM users WHERE google_id = ? OR email = ?', [String(info.sub || ''), email]);
    if (user) {
      if (user.status !== 'active') return fail('account_suspended');
      await db.run(
        'UPDATE users SET google_id = ?, email_verified = 1, avatar_url = COALESCE(avatar_url, ?), provider = ?, updated_at = ?, last_login_at = ? WHERE id = ?',
        [String(info.sub || ''), info.picture || null, user.provider === 'password' ? 'password' : 'google', now, now, user.id],
      );
    } else {
      const userId = newId('usr');
      await db.run(
        `INSERT INTO users (id, email, name, avatar_url, role, status, email_verified, provider, google_id, created_at, updated_at, last_login_at)
         VALUES (?, ?, ?, ?, 'user', 'active', 1, 'google', ?, ?, ?, ?)`,
        [userId, email, String(info.name || '').slice(0, 80), info.picture || null, String(info.sub || ''), now, now, now],
      );
      await ensureProfile(userId);
    }
    user = await db.get('SELECT * FROM users WHERE email = ?', [email]);
    user = await promoteIfAdmin(user);
    await createSession(user, req, res);
    return res.redirect('/dashboard');
  } catch {
    return fail('google_failed');
  }
});

export default router;
