import express from 'express';
import cookieParser from 'cookie-parser';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { initDb } from './db.js';
import { attachUser } from './auth.js';
import { ApiError } from './core.js';
import authRoutes from './routes/auth.js';
import contentRoutes from './routes/content.js';
import aiRoutes from './routes/ai.js';
import billingRoutes, { stripeWebhookHandler } from './routes/billing.js';
import adminRoutes from './routes/admin.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist');

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

// Stripe webhook needs the raw body, so it is registered before the JSON parser.
app.post('/api/billing/webhook', express.raw({ type: 'application/json' }), stripeWebhookHandler);

app.use(express.json({ limit: '12mb' }));
app.use(cookieParser());

// Basic security headers
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (config.isProduction) {
    res.setHeader('Strict-Transport-Security', 'max-age=15552000; includeSubDomains');
  }
  next();
});

// API responses are private and always reflect fresh state.
app.use('/api', (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'postly-ai', time: new Date().toISOString() });
});

app.use('/api/auth', authRoutes);
app.use('/api/billing', billingRoutes);

// Everything below requires a signed-in user.
app.use('/api/ai', attachUser, aiRoutes);
app.use('/api/admin', attachUser, adminRoutes);
app.use('/api', attachUser, contentRoutes);

app.use('/api', (_req, res) => {
  res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Endpoint not found.' } });
});

// Static frontend
if (fs.existsSync(distDir)) {
  app.use(
    express.static(distDir, {
      index: false,
      setHeaders: (res, filePath) => {
        if (filePath.includes(`${path.sep}assets${path.sep}`)) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        }
      },
    }),
  );
  // SPA fallback for client-side routes (Express 5 named wildcard)
  app.get('/{*splat}', (req, res, next) => {
    if (req.path.startsWith('/api/')) return next();
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(path.join(distDir, 'index.html'));
  });
} else {
  app.get('/', (_req, res) => {
    res.status(200).send('POSTLY AI API is running. Build the frontend with "npm run build".');
  });
}

// Central error handler
app.use((err, req, res, _next) => {
  if (res.headersSent) return;
  if (err instanceof ApiError) {
    return res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details } });
  }
  if (err?.type === 'entity.too.large') {
    return res.status(413).json({ error: { code: 'PAYLOAD_TOO_LARGE', message: 'Request payload is too large.' } });
  }
  if (err instanceof SyntaxError && 'body' in err) {
    return res.status(400).json({ error: { code: 'INVALID_JSON', message: 'Request body is not valid JSON.' } });
  }
  console.error('[error]', req.method, req.path, err?.message || err);
  res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Something went wrong on our side. Please try again.' } });
});

async function main() {
  await initDb();
  const server = app.listen(config.port, '0.0.0.0', () => {
    console.log(`[postly-ai] server listening on http://0.0.0.0:${config.port} (${config.nodeEnv})`);
  });
  const shutdown = () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch((error) => {
  console.error('[postly-ai] fatal startup error:', error);
  process.exit(1);
});
