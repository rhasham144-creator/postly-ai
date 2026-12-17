import express from 'express';
import { z } from 'zod';
import { db, nowIso, newId } from '../db.js';
import { requireAuth, requireAdmin } from '../auth.js';
import {
  ApiError,
  validate,
  parseJson,
  parsePlan,
  DEFAULT_LIMITS,
  DEFAULT_FEATURE_FLAGS,
  getSettings,
  setSetting,
  addMonthsIso,
  addDaysIso,
  monthStartIso,
  getPlan,
  sanitizeUser,
} from '../core.js';
import { activateSubscription } from './billing.js';

const router = express.Router();
router.use(requireAuth, requireAdmin);

const limitSchema = z
  .object({
    captionsPerMonth: z.coerce.number().int().min(0).max(100000).optional(),
    postersPerMonth: z.coerce.number().int().min(0).max(100000).optional(),
    assistantMessagesPerMonth: z.coerce.number().int().min(0).max(100000).optional(),
    brandKits: z.coerce.number().int().min(0).max(1000).optional(),
    projects: z.coerce.number().int().min(0).max(100000).optional(),
    imageVariations: z.coerce.number().int().min(1).max(4).optional(),
    premiumStyles: z.boolean().optional(),
    advancedCaptions: z.boolean().optional(),
    watermark: z.boolean().optional(),
  })
  .partial();

function mergeLimits(base, incoming) {
  const merged = { ...DEFAULT_LIMITS, ...(base || {}) };
  for (const key of Object.keys(DEFAULT_LIMITS)) {
    if (incoming && incoming[key] !== undefined) merged[key] = incoming[key];
  }
  return merged;
}

// ---------------- Overview ----------------
router.get('/overview', async (_req, res) => {
  const totalUsers = Number((await db.get("SELECT COUNT(*) AS cnt FROM users"))?.cnt || 0);
  const adminCount = Number((await db.get("SELECT COUNT(*) AS cnt FROM users WHERE role = 'admin'"))?.cnt || 0);
  const newUsers7d = Number((await db.get('SELECT COUNT(*) AS cnt FROM users WHERE created_at >= ?', [addDaysIso(nowIso(), -7)]))?.cnt || 0);
  const activeSubs = await db.all("SELECT s.*, p.name AS plan_name, p.price_monthly FROM subscriptions s JOIN plans p ON p.id = s.plan_id WHERE s.status IN ('active','past_due') AND s.plan_id != 'free'");
  const mrr = activeSubs.reduce((sum, row) => sum + (Number(row.price_monthly) || 0), 0);
  const generations = Number((await db.get('SELECT COUNT(*) AS cnt FROM generations'))?.cnt || 0);
  const monthStart = monthStartIso();
  const usageThisMonth = await db.all("SELECT action, COUNT(*) AS cnt, SUM(tokens_in + tokens_out) AS tokens FROM usage_logs WHERE status = 'success' AND created_at >= ? GROUP BY action", [monthStart]);
  const usageByAction = {};
  for (const row of usageThisMonth) usageByAction[row.action] = { count: Number(row.cnt) || 0, tokens: Number(row.tokens) || 0 };
  const openIssues = Number((await db.get("SELECT COUNT(*) AS cnt FROM issues WHERE status = 'open'"))?.cnt || 0);
  const pendingPayments = Number((await db.get("SELECT COUNT(*) AS cnt FROM payments WHERE status = 'pending' AND provider = 'manual'"))?.cnt || 0);
  const projectCount = Number((await db.get('SELECT COUNT(*) AS cnt FROM projects'))?.cnt || 0);
  const calendarCount = Number((await db.get('SELECT COUNT(*) AS cnt FROM calendar_items'))?.cnt || 0);
  const brandKitCount = Number((await db.get('SELECT COUNT(*) AS cnt FROM brand_kits'))?.cnt || 0);

  const days = 14;
  const signupRows = await db.all('SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS cnt FROM users WHERE created_at >= ? GROUP BY substr(created_at, 1, 10)', [addDaysIso(nowIso(), -days)]);
  const signupMap = Object.fromEntries(signupRows.map((r) => [r.day, Number(r.cnt)]));
  const genRows = await db.all('SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS cnt FROM generations WHERE created_at >= ? GROUP BY substr(created_at, 1, 10)', [addDaysIso(nowIso(), -days)]);
  const genMap = Object.fromEntries(genRows.map((r) => [r.day, Number(r.cnt)]));
  const series = [];
  for (let i = days; i >= 0; i--) {
    const day = addDaysIso(nowIso(), -i).slice(0, 10);
    series.push({ day, signups: signupMap[day] || 0, generations: genMap[day] || 0 });
  }

  const recentLogs = await db.all(
    'SELECT u.action, u.model, u.status, u.tokens_in, u.tokens_out, u.created_at, usr.email FROM usage_logs u JOIN users usr ON usr.id = u.user_id ORDER BY u.created_at DESC LIMIT 15',
  );

  res.json({
    totals: {
      users: totalUsers,
      admins: adminCount,
      newUsers7d,
      activePaidSubscriptions: activeSubs.length,
      mrr,
      generations,
      openIssues,
      pendingPayments,
      projects: projectCount,
      calendarItems: calendarCount,
      brandKits: brandKitCount,
    },
    usageByAction,
    series,
    recentActivity: recentLogs.map((r) => ({
      action: r.action,
      model: r.model,
      status: r.status,
      tokensIn: r.tokens_in,
      tokensOut: r.tokens_out,
      createdAt: r.created_at,
      email: r.email,
    })),
  });
});

// ---------------- Users ----------------
router.get('/users', async (req, res) => {
  const search = String(req.query.search || '').trim().toLowerCase();
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 25));
  const offset = Math.max(0, Number(req.query.offset) || 0);
  const where = search ? 'WHERE LOWER(u.email) LIKE ? OR LOWER(u.name) LIKE ?' : '';
  const params = search ? [`%${search}%`, `%${search}%`] : [];
  const totalRow = await db.get(`SELECT COUNT(*) AS cnt FROM users u ${where}`, params);
  const rows = await db.all(
    `SELECT u.*, p.business_name AS business_name
     FROM users u LEFT JOIN profiles p ON p.user_id = u.id
     ${where} ORDER BY u.created_at DESC LIMIT ? OFFSET ?`,
    [...params, limit, offset],
  );
  const ids = rows.map((r) => r.id);
  const now = nowIso();
  const subs = ids.length
    ? await db.all(
        `SELECT s.*, pl.name AS plan_name FROM subscriptions s JOIN plans pl ON pl.id = s.plan_id
         WHERE s.status IN ('active','past_due') ORDER BY s.created_at DESC`,
      )
    : [];
  const subByUser = {};
  for (const sub of subs) {
    if (!subByUser[sub.user_id]) subByUser[sub.user_id] = { planId: sub.plan_id, planName: sub.plan_name, status: sub.status, provider: sub.provider, currentPeriodEnd: sub.current_period_end, cancelAtPeriodEnd: Boolean(sub.cancel_at_period_end) };
  }
  const monthStart = monthStartIso();
  const usageRows = ids.length
    ? await db.all(
        `SELECT user_id, action, COUNT(*) AS cnt FROM usage_logs WHERE status = 'success' AND created_at >= ? GROUP BY user_id, action`,
        [monthStart],
      )
    : [];
  const usageByUser = {};
  for (const row of usageRows) {
    usageByUser[row.user_id] = usageByUser[row.user_id] || {};
    usageByUser[row.user_id][row.action] = Number(row.cnt) || 0;
  }
  const projectRows = ids.length ? await db.all('SELECT user_id, COUNT(*) AS cnt FROM projects GROUP BY user_id') : [];
  const projectsByUser = Object.fromEntries(projectRows.map((r) => [r.user_id, Number(r.cnt)]));
  const users = rows.map((row) => ({
    ...sanitizeUser(row),
    businessName: row.business_name || '',
    plan: subByUser[row.id] || { planId: 'free', planName: 'Free', status: 'active', provider: 'free', currentPeriodEnd: null, cancelAtPeriodEnd: false },
    usageThisMonth: usageByUser[row.id] || {},
    projectCount: projectsByUser[row.id] || 0,
  }));
  res.json({ users, total: Number(totalRow?.cnt || 0), limit, offset });
});

router.patch('/users/:id', async (req, res) => {
  const input = validate(
    z.object({
      name: z.string().max(100).optional(),
      role: z.enum(['user', 'admin']).optional(),
      status: z.enum(['active', 'suspended']).optional(),
    }),
    req.body || {},
  );
  const target = await db.get('SELECT * FROM users WHERE id = ?', [req.params.id]);
  if (!target) throw new ApiError(404, 'NOT_FOUND', 'User not found.');
  if (target.id === req.user.id && ((input.role && input.role !== target.role) || (input.status && input.status !== target.status))) {
    throw new ApiError(409, 'SELF_CHANGE', 'You cannot change your own role or account status. Ask another administrator.');
  }
  const now = nowIso();
  if (input.name !== undefined) await db.run('UPDATE users SET name = ?, updated_at = ? WHERE id = ?', [input.name.trim(), now, target.id]);
  if (input.role !== undefined) await db.run('UPDATE users SET role = ?, updated_at = ? WHERE id = ?', [input.role, now, target.id]);
  if (input.status !== undefined) {
    await db.run('UPDATE users SET status = ?, updated_at = ? WHERE id = ?', [input.status, now, target.id]);
    if (input.status === 'suspended') await db.run('DELETE FROM sessions WHERE user_id = ?', [target.id]);
  }
  const updated = await db.get('SELECT * FROM users WHERE id = ?', [target.id]);
  res.json({ user: sanitizeUser(updated) });
});

router.post('/users/:id/subscription', async (req, res) => {
  const input = validate(
    z.object({
      planId: z.string().min(1).max(60),
      cycle: z.enum(['monthly', 'yearly']).optional().default('monthly'),
      status: z.enum(['active', 'canceled']).optional().default('active'),
      note: z.string().max(200).optional().default(''),
    }),
    req.body || {},
  );
  const target = await db.get('SELECT * FROM users WHERE id = ?', [req.params.id]);
  if (!target) throw new ApiError(404, 'NOT_FOUND', 'User not found.');
  const plan = await getPlan(input.planId);
  if (!plan) throw new ApiError(404, 'PLAN_NOT_FOUND', 'Plan not found.');
  const now = nowIso();
  if (input.status === 'canceled' || plan.id === 'free') {
    await db.run("UPDATE subscriptions SET status = 'canceled', updated_at = ? WHERE user_id = ? AND status IN ('active','past_due')", [now, target.id]);
    if (plan.id !== 'free') await activateSubscription({ userId: target.id, planId: 'free', provider: 'admin' });
  } else {
    const end = input.cycle === 'yearly' ? addMonthsIso(now, 12) : addMonthsIso(now, 1);
    await activateSubscription({ userId: target.id, planId: plan.id, provider: 'admin', periodStart: now, periodEnd: end });
  }
  const sub = await db.get("SELECT s.*, p.name AS plan_name FROM subscriptions s JOIN plans p ON p.id = s.plan_id WHERE s.user_id = ? AND s.status IN ('active','past_due') ORDER BY s.created_at DESC LIMIT 1", [target.id]);
  res.json({ subscription: sub ? { id: sub.id, planId: sub.plan_id, planName: sub.plan_name, status: sub.status, provider: sub.provider, currentPeriodEnd: sub.current_period_end } : null });
});

// ---------------- Plans & pricing editor ----------------
router.get('/plans', async (_req, res) => {
  const rows = await db.all('SELECT * FROM plans ORDER BY sort_order ASC, price_monthly ASC');
  res.json({ plans: rows.map(parsePlan) });
});

function planPayload(input) {
  const out = {};
  if (input.name !== undefined) out.name = input.name.trim();
  if (input.tagline !== undefined) out.tagline = input.tagline.trim();
  if (input.priceMonthly !== undefined) out.price_monthly = input.priceMonthly;
  if (input.priceYearly !== undefined) out.price_yearly = input.priceYearly;
  if (input.currency !== undefined) out.currency = input.currency;
  if (input.features !== undefined) out.features = JSON.stringify(input.features.map((f) => String(f).trim()).filter(Boolean));
  if (input.limits !== undefined) out.limits = JSON.stringify(input.limits);
  if (input.isPopular !== undefined) out.is_popular = input.isPopular ? 1 : 0;
  if (input.sortOrder !== undefined) out.sort_order = input.sortOrder;
  if (input.active !== undefined) out.active = input.active ? 1 : 0;
  return out;
}

const planBodySchema = z.object({
  name: z.string().min(1).max(60).optional(),
  tagline: z.string().max(120).optional(),
  priceMonthly: z.coerce.number().int().min(0).max(1000000).optional(),
  priceYearly: z.coerce.number().int().min(0).max(10000000).optional(),
  currency: z.string().length(3).toUpperCase().optional(),
  features: z.array(z.string().max(120)).max(20).optional(),
  limits: limitSchema.optional(),
  isPopular: z.boolean().optional(),
  sortOrder: z.coerce.number().int().min(0).max(999).optional(),
  active: z.boolean().optional(),
});

router.put('/plans/:id', async (req, res) => {
  const input = validate(planBodySchema, req.body || {});
  const existingRow = await db.get('SELECT * FROM plans WHERE id = ?', [req.params.id]);
  if (!existingRow) throw new ApiError(404, 'PLAN_NOT_FOUND', 'Plan not found.');
  const existing = parsePlan(existingRow);
  if (existing.id === 'free' && (input.priceMonthly > 0 || input.priceYearly > 0)) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'The Free plan must stay free.');
  }
  if (existing.id === 'free' && input.active === false) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'The Free plan is the default fallback and cannot be disabled.');
  }
  if (input.limits && existing.id === 'free' && input.limits.imageVariations !== undefined && input.limits.imageVariations > 1) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Free plan variation count must be 1.');
  }
  const payload = planPayload(input);
  if (input.limits !== undefined) {
    payload.limits = JSON.stringify(mergeLimits(existing.limits, input.limits));
  }
  const keys = Object.keys(payload);
  if (keys.length === 0) throw new ApiError(400, 'VALIDATION_ERROR', 'Nothing to update.');
  const sets = keys.map((k) => `${k} = ?`).join(', ');
  const values = keys.map((k) => payload[k]);
  await db.run(`UPDATE plans SET ${sets}, updated_at = ? WHERE id = ?`, [...values, nowIso(), existing.id]);
  const updated = await db.get('SELECT * FROM plans WHERE id = ?', [existing.id]);
  res.json({ plan: parsePlan(updated) });
});

router.post('/plans', async (req, res) => {
  const input = validate(planBodySchema.extend({ name: z.string().min(1).max(60), id: z.string().regex(/^[a-z][a-z0-9-]{1,29}$/).optional() }), req.body || {});
  const id = input.id || input.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || `plan-${Date.now()}`;
  if (await db.get('SELECT id FROM plans WHERE id = ?', [id])) throw new ApiError(409, 'DUPLICATE', 'A plan with that identifier already exists.');
  const features = (input.features || []).map((f) => String(f).trim()).filter(Boolean);
  const limits = mergeLimits(DEFAULT_LIMITS, input.limits || {});
  await db.run(
    `INSERT INTO plans (id, name, tagline, price_monthly, price_yearly, currency, features, limits, is_popular, sort_order, active, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, input.name.trim(), input.tagline?.trim() || '', input.priceMonthly ?? 0, input.priceYearly ?? 0, input.currency || 'USD', JSON.stringify(features), JSON.stringify(limits), input.isPopular ? 1 : 0, input.sortOrder ?? 10, input.active === false ? 0 : 1, nowIso()],
  );
  res.status(201).json({ plan: parsePlan(await db.get('SELECT * FROM plans WHERE id = ?', [id])) });
});

router.delete('/plans/:id', async (req, res) => {
  if (req.params.id === 'free') throw new ApiError(400, 'VALIDATION_ERROR', 'The Free plan cannot be deleted.');
  const plan = await db.get('SELECT * FROM plans WHERE id = ?', [req.params.id]);
  if (!plan) throw new ApiError(404, 'PLAN_NOT_FOUND', 'Plan not found.');
  const active = await db.get("SELECT COUNT(*) AS cnt FROM subscriptions WHERE plan_id = ? AND status IN ('active','past_due')", [plan.id]);
  if (Number(active?.cnt || 0) > 0) {
    throw new ApiError(409, 'PLAN_IN_USE', 'This plan has active subscribers. Deactivate it instead of deleting it.');
  }
  await db.run('DELETE FROM plans WHERE id = ?', [plan.id]);
  res.json({ ok: true });
});

// ---------------- AI usage monitoring ----------------
router.get('/usage', async (req, res) => {
  const days = Math.min(90, Math.max(1, Number(req.query.days) || 30));
  const start = addDaysIso(nowIso(), -days);
  const recent = await db.all(
    'SELECT l.*, u.email FROM usage_logs l JOIN users u ON u.id = l.user_id WHERE l.created_at >= ? ORDER BY l.created_at DESC LIMIT 150',
    [start],
  );
  const byAction = await db.all('SELECT action, status, COUNT(*) AS cnt, SUM(tokens_in) AS tin, SUM(tokens_out) AS tout FROM usage_logs WHERE created_at >= ? GROUP BY action, status', [start]);
  const topUsers = await db.all(
    "SELECT l.user_id, u.email, COUNT(*) AS cnt, SUM(l.tokens_in + l.tokens_out) AS tokens FROM usage_logs l JOIN users u ON u.id = l.user_id WHERE l.status = 'success' AND l.created_at >= ? GROUP BY l.user_id, u.email ORDER BY cnt DESC LIMIT 10",
    [start],
  );
  const daily = await db.all(
    "SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS cnt FROM usage_logs WHERE status = 'success' AND created_at >= ? GROUP BY substr(created_at, 1, 10) ORDER BY day ASC",
    [start],
  );
  res.json({
    days,
    summary: byAction.map((r) => ({ action: r.action, status: r.status, count: Number(r.cnt) || 0, tokensIn: Number(r.tin) || 0, tokensOut: Number(r.tout) || 0 })),
    topUsers: topUsers.map((r) => ({ userId: r.user_id, email: r.email, count: Number(r.cnt) || 0, tokens: Number(r.tokens) || 0 })),
    daily: daily.map((r) => ({ day: r.day, count: Number(r.cnt) || 0 })),
    recent: recent.map((r) => ({
      id: r.id,
      email: r.email,
      action: r.action,
      model: r.model,
      status: r.status,
      tokensIn: r.tokens_in,
      tokensOut: r.tokens_out,
      createdAt: r.created_at,
      meta: parseJson(r.meta, {}),
    })),
  });
});

// ---------------- Payments ----------------
router.get('/payments', async (req, res) => {
  const status = String(req.query.status || '').trim();
  const rows = await db.all(
    `SELECT p.*, u.email FROM payments p JOIN users u ON u.id = p.user_id ${status ? 'WHERE p.status = ?' : ''} ORDER BY p.created_at DESC LIMIT 200`,
    status ? [status] : [],
  );
  res.json({
    payments: rows.map((r) => ({
      id: r.id,
      userId: r.user_id,
      email: r.email,
      provider: r.provider,
      providerRef: r.provider_ref,
      amount: Number(r.amount) || 0,
      currency: r.currency,
      planId: r.plan_id,
      cycle: r.cycle,
      status: r.status,
      description: r.description,
      invoiceUrl: r.invoice_url,
      meta: parseJson(r.meta, {}),
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    })),
  });
});

router.post('/payments/:id/confirm', async (req, res) => {
  const input = validate(z.object({ action: z.enum(['approve', 'reject']), note: z.string().max(300).optional().default('') }), req.body || {});
  const payment = await db.get('SELECT * FROM payments WHERE id = ?', [req.params.id]);
  if (!payment) throw new ApiError(404, 'NOT_FOUND', 'Payment not found.');
  if (payment.status !== 'pending') throw new ApiError(409, 'INVALID_STATE', `This payment is already ${payment.status}.`);
  const now = nowIso();
  const meta = { ...parseJson(payment.meta, {}), adminNote: input.note, reviewedBy: req.user.id, reviewedAt: now };
  if (input.action === 'reject') {
    await db.run("UPDATE payments SET status = 'rejected', meta = ?, updated_at = ? WHERE id = ?", [JSON.stringify(meta), now, payment.id]);
    res.json({ payment: { id: payment.id, status: 'rejected' } });
    return;
  }
  // Approve manual payment: verify evidence reference was submitted (unless admin explicitly recorded offline payment).
  if (!meta.reference && payment.provider === 'manual' && !meta.adminOverride) {
    throw new ApiError(409, 'NO_REFERENCE', 'The user has not submitted a payment reference yet. Ask them to add it, or reject the request.');
  }
  const plan = await getPlan(payment.plan_id);
  if (!plan) throw new ApiError(404, 'PLAN_NOT_FOUND', 'Plan not found.');
  let subscriptionId = payment.subscription_id;
  if (meta.kind === 'renewal' && payment.subscription_id) {
    const sub = await db.get('SELECT * FROM subscriptions WHERE id = ?', [payment.subscription_id]);
    if (sub) {
      const base = sub.current_period_end && sub.current_period_end > now ? sub.current_period_end : now;
      const end = payment.cycle === 'yearly' ? addMonthsIso(base, 12) : addMonthsIso(base, 1);
      await db.run("UPDATE subscriptions SET status = 'active', current_period_end = ?, updated_at = ? WHERE id = ?", [end, now, sub.id]);
    } else {
      subscriptionId = await activateSubscription({ userId: payment.user_id, planId: payment.plan_id, provider: 'manual', periodStart: now, periodEnd: payment.cycle === 'yearly' ? addMonthsIso(now, 12) : addMonthsIso(now, 1) });
    }
  } else {
    subscriptionId = await activateSubscription({
      userId: payment.user_id,
      planId: payment.plan_id,
      provider: 'manual',
      periodStart: now,
      periodEnd: payment.cycle === 'yearly' ? addMonthsIso(now, 12) : addMonthsIso(now, 1),
    });
  }
  await db.run("UPDATE payments SET status = 'succeeded', subscription_id = ?, meta = ?, updated_at = ? WHERE id = ?", [subscriptionId, JSON.stringify(meta), now, payment.id]);
  res.json({ payment: { id: payment.id, status: 'succeeded', subscriptionId } });
});

// ---------------- Issues ----------------
router.get('/issues', async (req, res) => {
  const status = String(req.query.status || '').trim();
  if (status === 'open') {
    // include in_progress as active work, keep filter explicit values otherwise
  }
  const rows = await db.all(
    `SELECT i.*, u.email FROM issues i JOIN users u ON u.id = i.user_id ${status ? 'WHERE i.status = ?' : ''} ORDER BY i.created_at DESC LIMIT 200`,
    status ? [status] : [],
  );
  res.json({
    issues: rows.map((r) => ({
      id: r.id,
      userId: r.user_id,
      email: r.email,
      subject: r.subject,
      description: r.description,
      category: r.category,
      status: r.status,
      adminNote: r.admin_note || '',
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    })),
  });
});

router.patch('/issues/:id', async (req, res) => {
  const input = validate(z.object({ status: z.enum(['open', 'in_progress', 'resolved', 'closed']), adminNote: z.string().max(1000).optional() }), req.body || {});
  const issue = await db.get('SELECT * FROM issues WHERE id = ?', [req.params.id]);
  if (!issue) throw new ApiError(404, 'NOT_FOUND', 'Issue not found.');
  await db.run('UPDATE issues SET status = ?, admin_note = ?, updated_at = ? WHERE id = ?', [input.status, input.adminNote !== undefined ? input.adminNote : issue.admin_note, nowIso(), issue.id]);
  res.json({ ok: true });
});

// ---------------- Settings & feature flags ----------------
router.get('/settings', async (_req, res) => {
  const s = await getSettings();
  res.json({
    settings: {
      siteName: s.site_name || 'POSTLY AI',
      supportEmail: s.support_email || '',
      announcement: s.announcement || '',
      manualPaymentsEnabled: s.manual_payments_enabled !== '0',
      paymentInstructions: s.payment_instructions || '',
      paymentAccountDetails: s.payment_account_details || '',
      featureFlags: { ...DEFAULT_FEATURE_FLAGS, ...parseJson(s.feature_flags, {}) },
    },
  });
});

router.put('/settings', async (req, res) => {
  const input = validate(
    z.object({
      siteName: z.string().min(1).max(60).optional(),
      supportEmail: z.string().email().max(160).or(z.literal('')).optional(),
      announcement: z.string().max(300).optional(),
      manualPaymentsEnabled: z.boolean().optional(),
      paymentInstructions: z.string().max(2000).optional(),
      paymentAccountDetails: z.string().max(1000).optional(),
      featureFlags: z.record(z.string(), z.boolean()).optional(),
    }),
    req.body || {},
  );
  if (input.siteName !== undefined) await setSetting('site_name', input.siteName);
  if (input.supportEmail !== undefined) await setSetting('support_email', input.supportEmail);
  if (input.announcement !== undefined) await setSetting('announcement', input.announcement);
  if (input.manualPaymentsEnabled !== undefined) await setSetting('manual_payments_enabled', input.manualPaymentsEnabled ? '1' : '0');
  if (input.paymentInstructions !== undefined) await setSetting('payment_instructions', input.paymentInstructions);
  if (input.paymentAccountDetails !== undefined) await setSetting('payment_account_details', input.paymentAccountDetails);
  if (input.featureFlags !== undefined) {
    const current = { ...DEFAULT_FEATURE_FLAGS, ...parseJson(await db.get('SELECT value FROM admin_settings WHERE key = ?', ['feature_flags']).then((r) => r?.value || '{}'), {}) };
    for (const [key, value] of Object.entries(input.featureFlags)) {
      if (key in DEFAULT_FEATURE_FLAGS) current[key] = Boolean(value);
    }
    await setSetting('feature_flags', JSON.stringify(current));
  }
  const s = await getSettings();
  res.json({
    settings: {
      siteName: s.site_name || 'POSTLY AI',
      supportEmail: s.support_email || '',
      announcement: s.announcement || '',
      manualPaymentsEnabled: s.manual_payments_enabled !== '0',
      paymentInstructions: s.payment_instructions || '',
      paymentAccountDetails: s.payment_account_details || '',
      featureFlags: { ...DEFAULT_FEATURE_FLAGS, ...parseJson(s.feature_flags, {}) },
    },
  });
});

export default router;
