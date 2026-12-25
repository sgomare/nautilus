import 'dotenv/config';
import { z } from 'zod';

// ==============================================================================
// Environment configuration. All external integrations are optional except
// Firebase (Auth + Firestore + Storage), which the platform is built on.
// ==============================================================================

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(8080),
  PUBLIC_APP_URL: z.string().url().default('http://localhost:3000'),
  CORS_ORIGINS: z.string().default('http://localhost:3000'),

  // Firebase (privileged, server-only)
  FIREBASE_PROJECT_ID: z.string().optional(),
  FIREBASE_CLIENT_EMAIL: z.string().optional(),
  FIREBASE_PRIVATE_KEY: z.string().optional(),
  FIREBASE_STORAGE_BUCKET: z.string().optional(),
  GOOGLE_APPLICATION_CREDENTIALS: z.string().optional(),

  // Storage driver. 'firebase' = Cloud Storage for Firebase (requires the paid
  // Blaze plan since Feb 2026); 'local' = files on the API host's disk, which
  // keeps the app 100% free / Spark-compatible.
  STORAGE_DRIVER: z.enum(['firebase', 'local']).default('firebase'),
  LOCAL_UPLOAD_DIR: z.string().default('.data/uploads'),

  // Admin bootstrap
  ADMIN_EMAILS: z.string().default(''),
  REVIEWER_EMAILS: z.string().default(''),

  // Gemini
  GEMINI_API_KEY: z.string().optional(),
  GEMINI_MODEL: z.string().default('gemini-2.5-flash'),
  GEMINI_TIMEOUT_MS: z.coerce.number().int().positive().default(120_000),
  AI_MOCK: z.enum(['true', 'false']).default('false'),

  // AI provider selection. 'gemini' = Google Gemini API (above). 'openai' =
  // any OpenAI-compatible /chat/completions endpoint (vLLM, Ollama's OpenAI
  // shim, LM Studio, LocalAI, ...) - including a local LLM server. The endpoint
  // must support JSON response formats; vision inputs are sent as data URIs.
  AI_PROVIDER: z.enum(['gemini', 'openai']).default('gemini'),
  AI_BASE_URL: z.string().default(''), // e.g. http://10.0.20.12:8787/v1
  AI_MODEL: z.string().default(''), // optional; auto-detected from GET /models when empty
  AI_API_KEY: z.string().default(''), // optional bearer token for the endpoint
  AI_TIMEOUT_MS: z.coerce.number().int().positive().default(300_000),

  // Stripe
  STRIPE_SECRET_KEY: z.string().optional(),
  STRIPE_WEBHOOK_SECRET: z.string().optional(),
  SIMULATE_PAYMENTS: z.enum(['true', 'false']).default('false'),

  // Resend
  RESEND_API_KEY: z.string().optional(),
  EMAIL_FROM: z.string().default('Nautilus <onboarding@resend.dev>'),

  // Limits
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60_000),
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(240),
  MAX_UPLOAD_BYTES: z.coerce.number().int().positive().default(20 * 1024 * 1024),
  DOWNLOAD_TOKEN_TTL_HOURS: z.coerce.number().int().positive().default(72),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  // eslint-disable-next-line no-console
  console.error('❌ Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

const raw = parsed.data;

export const env = {
  ...raw,
  corsOrigins: raw.CORS_ORIGINS.split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  adminEmails: raw.ADMIN_EMAILS.split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean),
  reviewerEmails: raw.REVIEWER_EMAILS.split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean),
};

export const features = {
  isProduction: env.NODE_ENV === 'production',
  aiProvider: env.AI_MOCK === 'true' ? ('mock' as const) : env.AI_PROVIDER,
  aiConfigured:
    Boolean(env.GEMINI_API_KEY) || (env.AI_PROVIDER === 'openai' && Boolean(env.AI_BASE_URL)),
  aiMock: env.AI_MOCK === 'true',
  stripeConfigured: Boolean(env.STRIPE_SECRET_KEY),
  stripeWebhookConfigured: Boolean(env.STRIPE_WEBHOOK_SECRET),
  resendConfigured: Boolean(env.RESEND_API_KEY),
  simulatePayments: env.SIMULATE_PAYMENTS === 'true',
  firebaseConfigured: Boolean(
    (env.FIREBASE_PROJECT_ID && env.FIREBASE_CLIENT_EMAIL && env.FIREBASE_PRIVATE_KEY) ||
      env.GOOGLE_APPLICATION_CREDENTIALS
  ),
  storageLocal: env.STORAGE_DRIVER === 'local',
};

// Hard safety guards: dev-only conveniences must never run in production.
if (features.isProduction && features.simulatePayments) {
  // eslint-disable-next-line no-console
  console.error('❌ Refusing to start: SIMULATE_PAYMENTS=true is not allowed in production.');
  process.exit(1);
}
if (features.isProduction && features.aiMock) {
  // eslint-disable-next-line no-console
  console.error('❌ Refusing to start: AI_MOCK=true is not allowed in production.');
  process.exit(1);
}