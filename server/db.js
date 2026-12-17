import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { config } from './config.js';

const require = createRequire(import.meta.url);
export const nowIso = () => new Date().toISOString();
export const newId = (prefix = 'id') => `${prefix}_${crypto.randomBytes(9).toString('hex')}`;

const DDL = [
  `CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT,
    password_salt TEXT,
    name TEXT NOT NULL DEFAULT '',
    avatar_url TEXT,
    role TEXT NOT NULL DEFAULT 'user',
    status TEXT NOT NULL DEFAULT 'active',
    email_verified INTEGER NOT NULL DEFAULT 0,
    provider TEXT NOT NULL DEFAULT 'password',
    google_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    last_login_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    user_agent TEXT,
    ip TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS profiles (
    user_id TEXT PRIMARY KEY,
    business_name TEXT NOT NULL DEFAULT '',
    bio TEXT NOT NULL DEFAULT '',
    country TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL DEFAULT '',
    website TEXT NOT NULL DEFAULT '',
    timezone TEXT NOT NULL DEFAULT 'UTC',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS plans (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    tagline TEXT NOT NULL DEFAULT '',
    price_monthly INTEGER NOT NULL DEFAULT 0,
    price_yearly INTEGER NOT NULL DEFAULT 0,
    currency TEXT NOT NULL DEFAULT 'USD',
    features TEXT NOT NULL DEFAULT '[]',
    limits TEXT NOT NULL DEFAULT '{}',
    is_popular INTEGER NOT NULL DEFAULT 0,
    sort_order INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS subscriptions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    plan_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active',
    provider TEXT NOT NULL DEFAULT 'manual',
    provider_customer_id TEXT,
    provider_subscription_id TEXT,
    current_period_start TEXT,
    current_period_end TEXT,
    cancel_at_period_end INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    title TEXT NOT NULL DEFAULT 'Untitled project',
    description TEXT NOT NULL DEFAULT '',
    folder TEXT NOT NULL DEFAULT '',
    type TEXT NOT NULL DEFAULT 'poster',
    thumbnail TEXT,
    data TEXT NOT NULL DEFAULT '{}',
    status TEXT NOT NULL DEFAULT 'saved',
    generation_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS generations (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    project_id TEXT,
    kind TEXT NOT NULL,
    provider TEXT,
    model TEXT,
    prompt TEXT,
    result TEXT NOT NULL DEFAULT '{}',
    image_url TEXT,
    tokens_in INTEGER NOT NULL DEFAULT 0,
    tokens_out INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS brand_kits (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    name TEXT NOT NULL DEFAULT 'My brand',
    business_name TEXT NOT NULL DEFAULT '',
    slogan TEXT NOT NULL DEFAULT '',
    logo_url TEXT,
    colors TEXT NOT NULL DEFAULT '{}',
    fonts TEXT NOT NULL DEFAULT '{}',
    contact TEXT NOT NULL DEFAULT '{}',
    is_default INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS calendar_items (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    title TEXT NOT NULL DEFAULT '',
    caption TEXT NOT NULL DEFAULT '',
    platform TEXT NOT NULL DEFAULT 'instagram',
    category TEXT NOT NULL DEFAULT 'promo',
    status TEXT NOT NULL DEFAULT 'idea',
    scheduled_date TEXT NOT NULL,
    scheduled_time TEXT NOT NULL DEFAULT '',
    project_id TEXT,
    generation_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS usage_logs (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    action TEXT NOT NULL,
    model TEXT,
    tokens_in INTEGER NOT NULL DEFAULT 0,
    tokens_out INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'success',
    meta TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS payments (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    subscription_id TEXT,
    provider TEXT NOT NULL DEFAULT 'manual',
    provider_ref TEXT,
    amount INTEGER NOT NULL DEFAULT 0,
    currency TEXT NOT NULL DEFAULT 'USD',
    plan_id TEXT NOT NULL,
    cycle TEXT NOT NULL DEFAULT 'monthly',
    status TEXT NOT NULL DEFAULT 'pending',
    description TEXT NOT NULL DEFAULT '',
    invoice_url TEXT,
    meta TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS admin_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS issues (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    subject TEXT NOT NULL,
    description TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'general',
    status TEXT NOT NULL DEFAULT 'open',
    admin_note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS conversations (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    brand_kit_id TEXT,
    title TEXT NOT NULL DEFAULT 'New conversation',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS auth_tokens (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    token_hash TEXT NOT NULL,
    type TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    used_at TEXT,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id)`,
  `CREATE INDEX IF NOT EXISTS idx_projects_user ON projects(user_id)`,
  `CREATE INDEX IF NOT EXISTS idx_generations_user ON generations(user_id)`,
  `CREATE INDEX IF NOT EXISTS idx_brand_kits_user ON brand_kits(user_id)`,
  `CREATE INDEX IF NOT EXISTS idx_calendar_user ON calendar_items(user_id)`,
  `CREATE INDEX IF NOT EXISTS idx_usage_user ON usage_logs(user_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_payments_user ON payments(user_id)`,
  `CREATE INDEX IF NOT EXISTS idx_subscriptions_user ON subscriptions(user_id)`,
  `CREATE INDEX IF NOT EXISTS idx_messages_conversation ON messages(conversation_id)`,
  `CREATE INDEX IF NOT EXISTS idx_auth_tokens_hash ON auth_tokens(token_hash)`,
  `CREATE INDEX IF NOT EXISTS idx_issues_user ON issues(user_id)`,
];

export const DEFAULT_PLANS = [
  {
    id: 'free',
    name: 'Free',
    tagline: 'For trying AI content creation',
    price_monthly: 0,
    price_yearly: 0,
    currency: 'USD',
    is_popular: 0,
    sort_order: 1,
    active: 1,
    features: ['Limited AI generations', 'Basic templates', 'Caption generator', 'Personal workspace'],
    limits: {
      captionsPerMonth: 10,
      postersPerMonth: 4,
      assistantMessagesPerMonth: 0,
      brandKits: 1,
      projects: 15,
      imageVariations: 1,
      premiumStyles: false,
      advancedCaptions: false,
      watermark: true,
    },
  },
  {
    id: 'pro',
    name: 'Pro',
    tagline: 'For growing brands and creators',
    price_monthly: 1900,
    price_yearly: 19000,
    currency: 'USD',
    is_popular: 1,
    sort_order: 2,
    active: 1,
    features: [
      'More AI generations',
      'Premium templates',
      'Brand customization',
      'Advanced caption generation',
      'High-quality export',
      'Marketing assistant',
    ],
    limits: {
      captionsPerMonth: 200,
      postersPerMonth: 60,
      assistantMessagesPerMonth: 300,
      brandKits: 3,
      projects: 200,
      imageVariations: 2,
      premiumStyles: true,
      advancedCaptions: true,
      watermark: false,
    },
  },
  {
    id: 'agency',
    name: 'Agency',
    tagline: 'For agencies managing multiple brands',
    price_monthly: 4900,
    price_yearly: 49000,
    currency: 'USD',
    is_popular: 0,
    sort_order: 3,
    active: 1,
    features: [
      'Multiple brand workspaces',
      'Client management',
      'Team collaboration',
      'Campaign creation',
      'Advanced brand kits',
    ],
    limits: {
      captionsPerMonth: 1000,
      postersPerMonth: 300,
      assistantMessagesPerMonth: 1500,
      brandKits: 10,
      projects: 1000,
      imageVariations: 4,
      premiumStyles: true,
      advancedCaptions: true,
      watermark: false,
    },
  },
];

export const DEFAULT_SETTINGS = {
  site_name: 'POSTLY AI',
  support_email: 'support@postly.ai',
  announcement: '',
  manual_payments_enabled: '1',
  payment_instructions:
    'Payments are confirmed manually by our team. After submitting a plan request you will see payment instructions here once configured by the workspace administrator.',
  payment_account_details: '',
  feature_flags: JSON.stringify({
    poster: true,
    caption: true,
    assistant: true,
    calendar: true,
    brandKit: true,
    analytics: true,
    projects: true,
  }),
};

let driver = null;

function sqliteLocateFile() {
  const dir = path.dirname(require.resolve('sql.js/package.json'));
  return (file) => path.join(dir, 'dist', file);
}

async function createSqliteDriver() {
  const initSqlJs = require('sql.js');
  const SQL = await initSqlJs({ locateFile: sqliteLocateFile() });
  const filePath = config.dbPath || path.join(config.dataDir, 'postly.sqlite');
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  let database;
  if (fs.existsSync(filePath) && fs.statSync(filePath).size > 0) {
    database = new SQL.Database(fs.readFileSync(filePath));
  } else {
    database = new SQL.Database();
  }
  let dirty = false;
  const persist = () => {
    dirty = true;
    const data = database.export();
    const tmp = `${filePath}.tmp`;
    fs.writeFileSync(tmp, Buffer.from(data));
    fs.renameSync(tmp, filePath);
    dirty = false;
  };
  return {
    dialect: 'sqlite',
    filePath,
    async all(sql, params = []) {
      const stmt = database.prepare(sql);
      try {
        stmt.bind(params);
        const rows = [];
        while (stmt.step()) rows.push(stmt.getAsObject());
        return rows;
      } finally {
        stmt.free();
      }
    },
    async get(sql, params = []) {
      const rows = await this.all(sql, params);
      return rows[0] ?? null;
    },
    async run(sql, params = []) {
      database.run(sql, params);
      const changes = database.getRowsModified();
      persist();
      return { changes };
    },
    async exec(sql) {
      database.run(sql);
      persist();
    },
    async close() {
      if (dirty) persist();
      database.close();
    },
  };
}

async function createPgDriver() {
  const { Pool } = require('pg');
  let connectionString = config.databaseUrl;
  const sslMode = /[?&]sslmode=([^&]+)/.exec(connectionString)?.[1] || '';
  const sslDisabled = sslMode === 'disable' || sslMode === 'allow';
  const host = (() => {
    try {
      return new URL(connectionString).hostname;
    } catch {
      return '';
    }
  })();
  // Remove libpq-only parameters that node-postgres does not understand.
  try {
    const u = new URL(connectionString);
    u.searchParams.delete('sslmode');
    connectionString = u.toString();
  } catch {
    /* keep as-is */
  }
  let ssl = false;
  if (!sslDisabled) {
    if (config.supabaseDbCaCert) {
      ssl = { ca: config.supabaseDbCaCert, rejectUnauthorized: true };
    } else if (/supabase\.(co|com)$/.test(host) || sslMode === 'require' || sslMode === 'verify-ca' || sslMode === 'verify-full') {
      ssl = { rejectUnauthorized: false };
    }
  }
  const pool = new Pool({ connectionString, ssl, max: 5, idleTimeoutMillis: 30000, connectionTimeoutMillis: 10000 });
  const translate = (sql) => {
    let i = 0;
    return sql.replace(/\?/g, () => `$${++i}`);
  };
  return {
    dialect: 'postgres',
    async all(sql, params = []) {
      const result = await pool.query(translate(sql), params);
      return result.rows;
    },
    async get(sql, params = []) {
      const result = await pool.query(translate(sql), params);
      return result.rows[0] ?? null;
    },
    async run(sql, params = []) {
      const result = await pool.query(translate(sql), params);
      return { changes: result.rowCount || 0 };
    },
    async exec(sql) {
      await pool.query(sql);
    },
    async close() {
      await pool.end();
    },
  };
}

export const db = {
  get dialect() {
    return driver?.dialect || 'sqlite';
  },
  async all(sql, params) {
    return driver.all(sql, params);
  },
  async get(sql, params) {
    return driver.get(sql, params);
  },
  async run(sql, params) {
    return driver.run(sql, params);
  },
  async close() {
    if (driver) await driver.close();
    driver = null;
  },
};

export async function initDb() {
  if (driver) return;
  driver = config.databaseUrl ? await createPgDriver() : await createSqliteDriver();
  for (const statement of DDL) {
    await driver.run(statement);
  }
  // Seed plans
  const now = nowIso();
  for (const plan of DEFAULT_PLANS) {
    const existing = await driver.get('SELECT id FROM plans WHERE id = ?', [plan.id]);
    if (!existing) {
      await driver.run(
        `INSERT INTO plans (id, name, tagline, price_monthly, price_yearly, currency, features, limits, is_popular, sort_order, active, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          plan.id,
          plan.name,
          plan.tagline,
          plan.price_monthly,
          plan.price_yearly,
          plan.currency,
          JSON.stringify(plan.features),
          JSON.stringify(plan.limits),
          plan.is_popular,
          plan.sort_order,
          plan.active,
          now,
        ],
      );
    }
  }
  // Seed default settings
  for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
    const existing = await driver.get('SELECT key FROM admin_settings WHERE key = ?', [key]);
    if (!existing) {
      await driver.run('INSERT INTO admin_settings (key, value, updated_at) VALUES (?, ?, ?)', [key, value, now]);
    }
  }
}
