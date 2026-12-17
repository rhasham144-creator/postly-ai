import express from 'express';
import Stripe from 'stripe';
import { z } from 'zod';
import { db, nowIso, newId } from '../db.js';
import { requireAuth } from '../auth.js';
import { config } from '../config.js';
import {
  ApiError,
  validate,
  getPlans,
  getPlan,
  parseJson,
  getActiveSubscription,
  getPlanForUser,
  getUsageSummary,
  getSettings,
  setSetting,
  addMonthsIso,
  getSetting,
  createRateLimiter,
  nowIso as isoNow,
} from '../core.js';

const router = express.Router();
const stripe = config.stripe.secretKey ? new Stripe(config.stripe.secretKey) : null;

export function stripeConfigured() {
  return Boolean(stripe);
}

const checkoutLimiter = createRateLimiter({ windowMs: 60 * 1000, max: 15, keyPrefix: 'checkout' });

const toPayment = (row) => ({
  id: row.id,
  userId: row.user_id,
  subscriptionId: row.subscription_id || null,
  provider: row.provider,
  providerRef: row.provider_ref || null,
  amount: Number(row.amount) || 0,
  currency: row.currency || 'USD',
  planId: row.plan_id,
  cycle: row.cycle,
  status: row.status,
  description: row.description || '',
  invoiceUrl: row.invoice_url || null,
  meta: parseJson(row.meta, {}),
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

function cycleAmount(plan, cycle) {
  return cycle === 'yearly' ? plan.priceYearly : plan.priceMonthly;
}

export async function activateSubscription({ userId, planId, provider, customerId = null, subscriptionId = null, periodStart = null, periodEnd = null, cancelAtPeriodEnd = false }) {
  const now = nowIso();
  await db.run("UPDATE subscriptions SET status = 'canceled', updated_at = ? WHERE user_id = ? AND status IN ('active','past_due')", [now, userId]);
  const plan = await getPlan(planId);
  const start = periodStart || now;
  const end = periodEnd || (planId === 'free' ? null : addMonthsIso(start, 1));
  const id = newId('sub');
  await db.run(
    `INSERT INTO subscriptions (id, user_id, plan_id, status, provider, provider_customer_id, provider_subscription_id, current_period_start, current_period_end, cancel_at_period_end, created_at, updated_at)
     VALUES (?, ?, ?, 'active', ?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, userId, planId, provider, customerId, subscriptionId, start, end, cancelAtPeriodEnd ? 1 : 0, now, now],
  );
  return id;
}

// ---------------- Public plan list ----------------
router.get('/plans', async (_req, res) => {
  const plans = await getPlans({ activeOnly: true });
  res.json({ plans });
});

// ---------------- Subscriber routes ----------------
router.get('/subscription', requireAuth, async (req, res) => {
  const { plan, subscription } = await getPlanForUser(req.user.id);
  const usage = await getUsageSummary(req.user.id);
  const payments = await db.all('SELECT * FROM payments WHERE user_id = ? ORDER BY created_at DESC LIMIT 50', [req.user.id]);
  const settings = await getSettings();
  res.json({
    plan,
    subscription,
    usage,
    payments: payments.map(toPayment),
    providers: {
      stripe: Boolean(stripe),
      stripeWebhook: Boolean(config.stripe.webhookSecret),
      manual: settings.manual_payments_enabled !== '0',
    },
    manualInstructions: {
      instructions: settings.payment_instructions || '',
      accountDetails: settings.payment_account_details || '',
    },
  });
});

const checkoutSchema = z.object({
  planId: z.string().min(1),
  cycle: z.enum(['monthly', 'yearly']).optional().default('monthly'),
  provider: z.enum(['stripe', 'manual']).optional(),
});

router.post('/checkout', requireAuth, checkoutLimiter, async (req, res) => {
  const input = validate(checkoutSchema, req.body || {});
  const plan = await getPlan(input.planId);
  if (!plan || !plan.active) throw new ApiError(404, 'PLAN_NOT_FOUND', 'That plan is not available.');
  if (plan.id === 'free') throw new ApiError(400, 'VALIDATION_ERROR', 'The Free plan is applied by downgrading your current subscription.');
  const amount = cycleAmount(plan, input.cycle);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'This plan has no price configured yet. Please contact support.');
  }
  const chosenProvider = input.provider || (stripe ? 'stripe' : 'manual');
  const now = nowIso();

  if (chosenProvider === 'manual') {
    const manualEnabled = (await getSetting('manual_payments_enabled', '1')) !== '0';
    if (!manualEnabled) throw new ApiError(400, 'PAYMENT_UNAVAILABLE', 'Manual payment requests are currently disabled. Please use card checkout.');
    // Do not stack duplicate pending checkout requests for the same plan and cycle.
    const existing = await db.get(
      "SELECT * FROM payments WHERE user_id = ? AND plan_id = ? AND cycle = ? AND provider = 'manual' AND status = 'pending' ORDER BY created_at DESC LIMIT 1",
      [req.user.id, plan.id, input.cycle],
    );
    if (existing) {
      res.json({ provider: 'manual', payment: toPayment(existing), reused: true });
      return;
    }
    const id = newId('pay');
    const description = `POSTLY AI ${plan.name} plan — ${input.cycle}`;
    await db.run(
      `INSERT INTO payments (id, user_id, subscription_id, provider, provider_ref, amount, currency, plan_id, cycle, status, description, meta, created_at, updated_at)
       VALUES (?, ?, NULL, 'manual', NULL, ?, ?, ?, ?, 'pending', ?, ?, ?, ?)`,
      [id, req.user.id, amount, plan.currency, plan.id, input.cycle, description, JSON.stringify({ kind: 'new_subscription' }), now, now],
    );
    const created = await db.get('SELECT * FROM payments WHERE id = ?', [id]);
    res.status(201).json({ provider: 'manual', payment: toPayment(created) });
    return;
  }

  if (!stripe) {
    throw new ApiError(503, 'PAYMENTS_NOT_CONFIGURED', 'Card checkout is not configured. Add STRIPE_SECRET_KEY in Settings → Environment variables, or request the plan via manual payment.');
  }
  const base = config.appUrl || `${req.headers['x-forwarded-proto'] || req.protocol}://${req.get('host')}`;
  try {
    const session = await stripe.checkout.sessions.create({
      mode: 'subscription',
      customer_email: req.user.email,
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: (plan.currency || 'USD').toLowerCase(),
            unit_amount: amount,
            recurring: { interval: input.cycle === 'yearly' ? 'year' : 'month' },
            product_data: { name: `POSTLY AI ${plan.name} (${input.cycle === 'yearly' ? 'yearly' : 'monthly'})` },
          },
        },
      ],
      success_url: `${base}/app/billing?checkout=success`,
      cancel_url: `${base}/app/billing?checkout=cancel`,
      client_reference_id: req.user.id,
      metadata: { userId: req.user.id, planId: plan.id, cycle: input.cycle },
      subscription_data: { metadata: { userId: req.user.id, planId: plan.id, cycle: input.cycle } },
    });
    const id = newId('pay');
    await db.run(
      `INSERT INTO payments (id, user_id, subscription_id, provider, provider_ref, amount, currency, plan_id, cycle, status, description, invoice_url, meta, created_at, updated_at)
       VALUES (?, ?, NULL, 'stripe', ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?)`,
      [
        id,
        req.user.id,
        session.id,
        amount,
        plan.currency,
        plan.id,
        input.cycle,
        `POSTLY AI ${plan.name} plan — ${input.cycle}`,
        session.url || null,
        JSON.stringify({ kind: 'new_subscription', checkoutSessionId: session.id }),
        now,
        now,
      ],
    );
    res.json({ provider: 'stripe', checkoutUrl: session.url, paymentId: id });
  } catch (error) {
    if (error?.type === 'StripeInvalidRequestError' || error?.type === 'StripeAuthenticationError') {
      throw new ApiError(502, 'STRIPE_ERROR', `Stripe rejected the checkout request: ${error.message}`);
    }
    throw new ApiError(502, 'STRIPE_ERROR', 'Could not start card checkout right now. Please try again or use manual payment.');
  }
});

router.post('/payments/:id/reference', requireAuth, checkoutLimiter, async (req, res) => {
  const input = validate(z.object({ reference: z.string().min(3).max(160) }), req.body || {});
  const payment = await db.get('SELECT * FROM payments WHERE id = ? AND user_id = ?', [req.params.id, req.user.id]);
  if (!payment) throw new ApiError(404, 'NOT_FOUND', 'Payment request not found.');
  if (payment.provider !== 'manual') throw new ApiError(400, 'VALIDATION_ERROR', 'This payment does not accept a manual reference.');
  if (payment.status !== 'pending') throw new ApiError(409, 'INVALID_STATE', 'This payment request is no longer pending.');
  const meta = { ...parseJson(payment.meta, {}), reference: input.reference.trim(), referenceSubmittedAt: nowIso() };
  await db.run("UPDATE payments SET meta = ?, updated_at = ? WHERE id = ? AND status = 'pending'", [JSON.stringify(meta), nowIso(), payment.id]);
  const updated = await db.get('SELECT * FROM payments WHERE id = ?', [payment.id]);
  res.json({ payment: toPayment(updated) });
});

router.post('/cancel', requireAuth, async (req, res) => {
  const input = validate(z.object({ immediate: z.boolean().optional().default(false) }), req.body || {});
  const { plan, subscription } = await getPlanForUser(req.user.id);
  if (!subscription || subscription.planId === 'free') {
    throw new ApiError(400, 'NO_SUBSCRIPTION', 'You are already on the Free plan.');
  }
  const now = nowIso();
  if (subscription.provider === 'stripe' && subscription.providerSubscriptionId && stripe) {
    try {
      if (input.immediate) {
        await stripe.subscriptions.cancel(subscription.providerSubscriptionId);
      } else {
        await stripe.subscriptions.update(subscription.providerSubscriptionId, { cancel_at_period_end: true });
      }
    } catch (error) {
      throw new ApiError(502, 'STRIPE_ERROR', `Stripe could not update the subscription: ${error.message}`);
    }
  }
  if (input.immediate) {
    await db.run("UPDATE subscriptions SET status = 'canceled', cancel_at_period_end = 0, updated_at = ? WHERE id = ?", [now, subscription.id]);
  } else {
    await db.run('UPDATE subscriptions SET cancel_at_period_end = 1, updated_at = ? WHERE id = ?', [now, subscription.id]);
  }
  const refreshed = await getPlanForUser(req.user.id);
  res.json({ plan: refreshed.plan, subscription: refreshed.subscription });
});

router.post('/resume', requireAuth, async (req, res) => {
  const { subscription } = await getPlanForUser(req.user.id);
  if (!subscription || !subscription.cancelAtPeriodEnd) throw new ApiError(400, 'NO_SUBSCRIPTION', 'There is no scheduled cancellation to undo.');
  if (subscription.provider === 'stripe' && subscription.providerSubscriptionId && stripe) {
    try {
      await stripe.subscriptions.update(subscription.providerSubscriptionId, { cancel_at_period_end: false });
    } catch (error) {
      throw new ApiError(502, 'STRIPE_ERROR', `Stripe could not update the subscription: ${error.message}`);
    }
  }
  await db.run('UPDATE subscriptions SET cancel_at_period_end = 0, updated_at = ? WHERE id = ?', [nowIso(), subscription.id]);
  const refreshed = await getPlanForUser(req.user.id);
  res.json({ plan: refreshed.plan, subscription: refreshed.subscription });
});

// ---------------- Stripe webhook (mounted with raw body in index.js) ----------------
export async function stripeWebhookHandler(req, res) {
  if (!stripe || !config.stripe.webhookSecret) {
    res.status(503).json({ error: 'Webhook not configured' });
    return;
  }
  let event;
  try {
    event = stripe.webhooks.constructEvent(req.body, req.headers['stripe-signature'], config.stripe.webhookSecret);
  } catch (error) {
    res.status(400).json({ error: `Webhook signature verification failed: ${error.message}` });
    return;
  }
  try {
    const obj = event.data.object;
    const now = isoNow();
    if (event.type === 'checkout.session.completed' && obj.mode === 'subscription') {
      const userId = obj.metadata?.userId || obj.client_reference_id;
      const planId = obj.metadata?.planId;
      if (userId && planId) {
        await activateSubscription({
          userId,
          planId,
          provider: 'stripe',
          customerId: typeof obj.customer === 'string' ? obj.customer : obj.customer?.id || null,
          subscriptionId: typeof obj.subscription === 'string' ? obj.subscription : obj.subscription?.id || null,
        });
      }
      await db.run(
        "UPDATE payments SET status = 'succeeded', updated_at = ? WHERE provider = 'stripe' AND provider_ref = ?",
        [now, obj.id],
      );
    } else if (event.type === 'invoice.paid') {
      const subId = typeof obj.subscription === 'string' ? obj.subscription : obj.subscription?.id;
      if (subId) {
        const sub = await db.get('SELECT * FROM subscriptions WHERE provider_subscription_id = ?', [subId]);
        if (sub) {
          let periodEnd = null;
          const line = obj.lines?.data?.[0];
          if (line?.period?.end) periodEnd = new Date(line.period.end * 1000).toISOString();
          if (!periodEnd) periodEnd = addMonthsIso(now, 1);
          await db.run(
            "UPDATE subscriptions SET status = 'active', current_period_end = ?, updated_at = ? WHERE id = ?",
            [periodEnd, now, sub.id],
          );
        }
      }
      const existingPayment = await db.get('SELECT id FROM payments WHERE provider_ref = ?', [obj.id]);
      if (!existingPayment) {
        const subRow = await db.get('SELECT * FROM subscriptions WHERE provider_subscription_id = ?', [typeof obj.subscription === 'string' ? obj.subscription : obj.subscription?.id]);
        const userId = subRow?.user_id || obj.metadata?.userId;
        if (userId) {
          await db.run(
            `INSERT INTO payments (id, user_id, subscription_id, provider, provider_ref, amount, currency, plan_id, cycle, status, description, invoice_url, meta, created_at, updated_at)
             VALUES (?, ?, ?, 'stripe', ?, ?, ?, ?, 'monthly', 'succeeded', ?, ?, ?, ?, ?)`,
            [
              newId('pay'),
              userId,
              subRow?.id || null,
              obj.id,
              Number(obj.amount_paid) || 0,
              String(obj.currency || 'usd').toUpperCase(),
              subRow?.plan_id || 'pro',
              `Invoice payment ${obj.number || obj.id}`,
              obj.hosted_invoice_url || null,
              JSON.stringify({ invoiceId: obj.id }),
              now,
              now,
            ],
          );
        }
      }
    } else if (event.type === 'invoice.payment_failed') {
      const subId = typeof obj.subscription === 'string' ? obj.subscription : obj.subscription?.id;
      if (subId) {
        await db.run("UPDATE subscriptions SET status = 'past_due', updated_at = ? WHERE provider_subscription_id = ?", [now, subId]);
      }
    } else if (event.type === 'customer.subscription.deleted') {
      await db.run(
        "UPDATE subscriptions SET status = 'canceled', cancel_at_period_end = 0, updated_at = ? WHERE provider_subscription_id = ?",
        [now, obj.id],
      );
    } else if (event.type === 'customer.subscription.updated') {
      const sub = await db.get('SELECT * FROM subscriptions WHERE provider_subscription_id = ?', [obj.id]);
      if (sub) {
        const periodEnd = obj.current_period_end ? new Date(obj.current_period_end * 1000).toISOString() : sub.current_period_end;
        const status = ['active', 'trialing'].includes(obj.status) ? 'active' : ['canceled', 'unpaid', 'incomplete_expired'].includes(obj.status) ? 'canceled' : 'past_due';
        await db.run(
          'UPDATE subscriptions SET status = ?, current_period_end = ?, cancel_at_period_end = ?, updated_at = ? WHERE id = ?',
          [status, periodEnd, obj.cancel_at_period_end ? 1 : 0, now, sub.id],
        );
      }
    }
    res.json({ received: true });
  } catch (error) {
    console.error('[stripe webhook] processing error', error);
    res.status(500).json({ error: 'Webhook processing failed' });
  }
}

// ---------------- Plan management for admins lives in admin.js ----------------

export default router;
