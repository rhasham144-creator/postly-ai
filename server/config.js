import path from 'node:path';

const env = process.env;

export const config = {
  port: Number(env.PORT || 3000),
  nodeEnv: env.NODE_ENV || 'development',
  isProduction: env.NODE_ENV === 'production',
  dataDir: env.DATA_DIR || path.join(process.cwd(), 'data'),
  dbPath: env.DB_PATH || '',
  databaseUrl: (env.DATABASE_URL || '').trim(),
  supabaseDbCaCert: (env.SUPABASE_DB_CA_CERT || '').replace(/\\n/g, '\n'),
  appUrl: (env.APP_URL || '').replace(/\/$/, ''),
  openai: {
    apiKey: (env.OPENAI_API_KEY || '').trim(),
    baseUrl: (env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, ''),
    model: env.OPENAI_MODEL || 'gpt-4o-mini',
    imageModel: env.OPENAI_IMAGE_MODEL || 'gpt-image-1',
    imageQuality: env.OPENAI_IMAGE_QUALITY || 'medium',
  },
  google: {
    clientId: (env.GOOGLE_CLIENT_ID || '').trim(),
    clientSecret: (env.GOOGLE_CLIENT_SECRET || '').trim(),
  },
  resend: {
    apiKey: (env.RESEND_API_KEY || '').trim(),
    from: env.EMAIL_FROM || 'POSTLY AI <onboarding@resend.dev>',
  },
  // When no email provider is configured, verification/reset links are returned in the API response
  // (equivalent to delivery to the requester) unless EMAIL_DEV_MODE=false. Never used to fake payments.
  emailDevMode: env.EMAIL_DEV_MODE === 'true' || (env.EMAIL_DEV_MODE !== 'false' && !env.RESEND_API_KEY),
  stripe: {
    secretKey: (env.STRIPE_SECRET_KEY || '').trim(),
    webhookSecret: (env.STRIPE_WEBHOOK_SECRET || '').trim(),
  },
  adminEmails: (env.ADMIN_EMAILS || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean),
};

export function capabilities() {
  return {
    ai: { configured: Boolean(config.openai.apiKey), model: config.openai.model, imageModel: config.openai.imageModel },
    payments: {
      stripe: Boolean(config.stripe.secretKey),
      stripeWebhook: Boolean(config.stripe.webhookSecret),
      manual: true,
    },
    googleAuth: Boolean(config.google.clientId && config.google.clientSecret),
    email: Boolean(config.resend.apiKey),
  };
}
