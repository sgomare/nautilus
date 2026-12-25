// ==============================================================================
// Vitest global setup: environment + module mocks.
// ------------------------------------------------------------------------------
// All external services (Firestore, Auth, Storage, Stripe, Resend, Gemini) are
// replaced with in-memory fakes so the full HTTP → service → AI → storage
// pipeline can be exercised without credentials or network access.
// ==============================================================================
import { vi } from 'vitest';

// --- Environment (parsed once by src/config/env.ts at first import) -----------
process.env.NODE_ENV = 'test';
process.env.FIREBASE_PROJECT_ID = 'nautilus-test';
process.env.FIREBASE_CLIENT_EMAIL = 'test@nautilus-test.iam.gserviceaccount.com';
process.env.FIREBASE_PRIVATE_KEY = '-----BEGIN PRIVATE KEY-----\\ntest\\n-----END PRIVATE KEY-----';
process.env.FIREBASE_STORAGE_BUCKET = 'nautilus-test.appspot.com';
process.env.STRIPE_SECRET_KEY = 'sk_test_123';
process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test_123';
process.env.SIMULATE_PAYMENTS = 'true';
process.env.RESEND_API_KEY = 're_test_123';
process.env.EMAIL_FROM = 'Nautilus <test@nautilus.test>';
process.env.ADMIN_EMAILS = 'admin@nautilus.test';
process.env.AI_MOCK = 'true';
// AI provider: the dev .env may point AI_PROVIDER at a local OpenAI-compatible
// endpoint; tests always run against the mock client regardless.
process.env.AI_PROVIDER = 'gemini';
delete process.env.AI_BASE_URL;
delete process.env.AI_MODEL;
process.env.PUBLIC_APP_URL = 'http://localhost:3000';
process.env.CORS_ORIGINS = 'http://localhost:3000';

// Storage driver: tests/storage-local.test.ts flips these per file BEFORE
// importing any src module (env.ts parses process.env once at load). Pin the
// firebase default explicitly here - deleting is NOT enough, because
// apps/api/.env may set STORAGE_DRIVER=local for local development and
// dotenv/config (imported by src/config/env.ts) would reload it into every
// suite. An explicit value can never be overridden by dotenv.
process.env.STORAGE_DRIVER = 'firebase';
delete process.env.LOCAL_UPLOAD_DIR;
delete process.env.MAX_UPLOAD_BYTES;

// --- Module mocks ---------------------------------------------------------------

let adminAppInitialized = false;

vi.mock('firebase-admin/app', () => ({
  cert: () => ({}),
  getApps: () => (adminAppInitialized ? [{}] : []),
  initializeApp: () => {
    adminAppInitialized = true;
    return {};
  },
}));

vi.mock('firebase-admin/auth', async () => {
  const { fakeAuth } = await import('./fake-store');
  return { getAuth: () => fakeAuth };
});

vi.mock('firebase-admin/firestore', async () => {
  const { fakeDb } = await import('./fake-store');
  return { getFirestore: () => fakeDb };
});

vi.mock('firebase-admin/storage', async () => {
  const { fakeStorage } = await import('./fake-store');
  return { getStorage: () => fakeStorage };
});

vi.mock('stripe', () => {
  class MockStripe {
    checkout = {
      sessions: {
        create: async (params: { metadata?: Record<string, string> }) => ({
          id: `cs_test_${Math.random().toString(36).slice(2)}`,
          url: 'https://checkout.stripe.test/session',
          metadata: params.metadata,
        }),
      },
    };
    webhooks = {
      constructEvent: (raw: Buffer, signature: string) => {
        if (signature !== 't=1,v1=test') {
          throw new Error('signature verification failed');
        }
        return JSON.parse(raw.toString('utf8'));
      },
    };
  }
  return { default: MockStripe };
});

vi.mock('resend', async () => {
  const { sentEmails } = await import('./fake-store');
  return {
    Resend: class MockResend {
      emails = {
        send: async (params: { to: string | string[]; subject: string; html: string }) => {
          sentEmails.push(params);
          return { data: { id: `em_${sentEmails.length}` } };
        },
      };
    },
  };
});