import crypto from 'node:crypto';
import { db, nowIso, newId } from './db.js';
import { config, capabilities } from './config.js';

export class ApiError extends Error {
  constructor(status, code, message, details = undefined) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const DEFAULT_LIMITS = {
  captionsPerMonth: 10,
  postersPerMonth: 4,
  assistantMessagesPerMonth: 0,
  brandKits: 1,
  projects: 15,
  imageVariations: 1,
  premiumStyles: false,
  advancedCaptions: false,
  watermark: true,
};

export const DEFAULT_FEATURE_FLAGS = {
  poster: true,
  caption: true,
  assistant: true,
  calendar: true,
  brandKit: true,
  analytics: true,
  projects: true,
};

export function parseJson(value, fallback) {
  if (value == null) return fallback;
  if (typeof value === 'object') return value;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

export function sanitizeUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    email: row.email,
    name: row.name || '',
    avatarUrl: row.avatar_url || '',
    role: row.role || 'user',
    status: row.status || 'active',
    emailVerified: Boolean(row.email_verified),
    provider: row.provider || 'password',
    createdAt: row.created_at,
    lastLoginAt: row.last_login_at || null,
  };
}

export function sanitizeProfile(row) {
  if (!row) return null;
  return {
    businessName: row.business_name || '',
    bio: row.bio || '',
    country: row.country || '',
    phone: row.phone || '',
    website: row.website || '',
    timezone: row.timezone || 'UTC',
  };
}

export function parsePlan(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    tagline: row.tagline || '',
    priceMonthly: Number(row.price_monthly) || 0,
    priceYearly: Number(row.price_yearly) || 0,
    currency: row.currency || 'USD',
    features: parseJson(row.features, []),
    limits: { ...DEFAULT_LIMITS, ...parseJson(row.limits, {}) },
    isPopular: Boolean(row.is_popular),
    sortOrder: Number(row.sort_order) || 0,
    active: Boolean(row.active),
    updatedAt: row.updated_at,
  };
}

export function parseSubscription(row) {
  if (!row) return null;
  return {
    id: row.id,
    userId: row.user_id,
    planId: row.plan_id,
    status: row.status,
    provider: row.provider,
    currentPeriodStart: row.current_period_start,
    currentPeriodEnd: row.current_period_end,
    cancelAtPeriodEnd: Boolean(row.cancel_at_period_end),
    createdAt: row.created_at,
  };
}

export async function getPlans({ activeOnly = true } = {}) {
  const rows = await db.all(`SELECT * FROM plans ${activeOnly ? 'WHERE active = 1' : ''} ORDER BY sort_order ASC, price_monthly ASC`);
  return rows.map(parsePlan);
}

export async function getPlan(planId) {
  const row = await db.get('SELECT * FROM plans WHERE id = ?', [planId]);
  return parsePlan(row);
}

export function monthStartIso(date = new Date()) {
  return `${date.toISOString().slice(0, 7)}-01T00:00:00.000Z`;
}

export function addMonthsIso(fromIso, months) {
  const d = new Date(fromIso);
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.toISOString();
}

export function addDaysIso(fromIso, days) {
  const d = new Date(fromIso);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString();
}

export async function cancelExpiredSubscriptions(userId) {
  const now = nowIso();
  const rows = await db.all(
    "SELECT * FROM subscriptions WHERE user_id = ? AND status IN ('active','past_due') AND current_period_end IS NOT NULL AND current_period_end < ?",
    [userId, now],
  );
  for (const row of rows) {
    await db.run("UPDATE subscriptions SET status = 'canceled', updated_at = ? WHERE id = ?", [now, row.id]);
  }
}

export async function getActiveSubscription(userId) {
  await cancelExpiredSubscriptions(userId);
  const row = await db.get(
    "SELECT * FROM subscriptions WHERE user_id = ? AND status IN ('active','past_due') ORDER BY created_at DESC LIMIT 1",
    [userId],
  );
  return parseSubscription(row);
}

export async function getPlanForUser(userId) {
  const subscription = await getActiveSubscription(userId);
  let plan = subscription ? await getPlan(subscription.planId) : null;
  if (!plan) plan = (await getPlan('free')) || parsePlan(null);
  return { plan, subscription };
}

export async function getUsageSummary(userId) {
  const { plan } = await getPlanForUser(userId);
  const start = monthStartIso();
  const usageRows = await db.all(
    "SELECT action, COUNT(*) AS cnt FROM usage_logs WHERE user_id = ? AND status = 'success' AND created_at >= ? GROUP BY action",
    [userId, start],
  );
  const counts = {};
  for (const row of usageRows) counts[row.action] = Number(row.cnt) || 0;
  const brandKits = Number((await db.get('SELECT COUNT(*) AS cnt FROM brand_kits WHERE user_id = ?', [userId]))?.cnt || 0);
  const projects = Number((await db.get('SELECT COUNT(*) AS cnt FROM projects WHERE user_id = ?', [userId]))?.cnt || 0);
  return {
    planId: plan.id,
    captions: { used: counts.caption || 0, limit: plan.limits.captionsPerMonth },
    posters: { used: counts.poster || 0, limit: plan.limits.postersPerMonth },
    assistant: { used: counts.assistant || 0, limit: plan.limits.assistantMessagesPerMonth },
    brandKits: { used: brandKits, limit: plan.limits.brandKits },
    projects: { used: projects, limit: plan.limits.projects },
  };
}

export async function getSettings() {
  const rows = await db.all('SELECT key, value FROM admin_settings');
  const out = {};
  for (const row of rows) out[row.key] = row.value;
  return out;
}

export async function getSetting(key, fallback = '') {
  const row = await db.get('SELECT value FROM admin_settings WHERE key = ?', [key]);
  return row ? row.value : fallback;
}

export async function setSetting(key, value) {
  const existing = await db.get('SELECT key FROM admin_settings WHERE key = ?', [key]);
  if (existing) {
    await db.run('UPDATE admin_settings SET value = ?, updated_at = ? WHERE key = ?', [String(value), nowIso(), key]);
  } else {
    await db.run('INSERT INTO admin_settings (key, value, updated_at) VALUES (?, ?, ?)', [key, String(value), nowIso()]);
  }
}

export async function getFeatureFlags() {
  const raw = await getSetting('feature_flags', JSON.stringify(DEFAULT_FEATURE_FLAGS));
  return { ...DEFAULT_FEATURE_FLAGS, ...parseJson(raw, {}) };
}

export async function featureEnabled(key) {
  if (!key) return true;
  const flags = await getFeatureFlags();
  return flags[key] !== false;
}

export function assertFeature(flags, key) {
  if (flags && flags[key] === false) {
    throw new ApiError(403, 'FEATURE_DISABLED', 'This feature is currently unavailable. Please contact the workspace administrator.');
  }
}

export async function logUsage({ userId, action, model = null, tokensIn = 0, tokensOut = 0, status = 'success', meta = {} }) {
  await db.run(
    'INSERT INTO usage_logs (id, user_id, action, model, tokens_in, tokens_out, status, meta, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [newId('use'), userId, action, model, tokensIn, tokensOut, status, JSON.stringify(meta || {}), nowIso()],
  );
}

export function publicSettings(settings) {
  return {
    siteName: settings.site_name || 'POSTLY AI',
    supportEmail: settings.support_email || '',
    announcement: settings.announcement || '',
    manualPaymentsEnabled: settings.manual_payments_enabled !== '0',
    paymentInstructions: settings.payment_instructions || '',
    paymentAccountDetails: settings.payment_account_details || '',
  };
}

export function validate(schema, data) {
  const result = schema.safeParse(data);
  if (!result.success) {
    const issues = result.error.issues || [];
    const first = issues[0];
    throw new ApiError(400, 'VALIDATION_ERROR', first ? `${first.path.join('.') || 'Input'}: ${first.message}` : 'Invalid input', issues);
  }
  return result.data;
}

export function createRateLimiter({ windowMs, max, keyPrefix = 'rl', message = 'Too many requests. Please slow down and try again shortly.' }) {
  const hits = new Map();
  const timer = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of hits) {
      if (entry.resetAt <= now) hits.delete(key);
    }
  }, Math.min(windowMs, 60_000));
  timer.unref?.();
  return (req, res, next) => {
    const ip = req.ip || req.socket?.remoteAddress || 'unknown';
    const key = `${keyPrefix}:${req.user ? req.user.id : ip}`;
    const now = Date.now();
    let entry = hits.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMs };
      hits.set(key, entry);
    }
    entry.count += 1;
    if (entry.count > max) {
      res.setHeader('Retry-After', String(Math.ceil((entry.resetAt - now) / 1000)));
      return res.status(429).json({ error: { code: 'RATE_LIMITED', message } });
    }
    next();
  };
}

export function newToken() {
  return crypto.randomBytes(32).toString('hex');
}

export function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function baseUrl(req) {
  if (config.appUrl) return config.appUrl;
  const proto = req.headers['x-forwarded-proto'] || req.protocol || 'http';
  return `${proto}://${req.get('host')}`;
}

export function capabilitiesPayload() {
  const caps = capabilities();
  return caps;
}

export { nowIso, newId };
