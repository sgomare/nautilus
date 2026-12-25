import { createApp } from './app';
import { env, features } from './config/env';
import { initFirebase } from './lib/firebase';

// ==============================================================================
// Nautilus API server entrypoint.
// ==============================================================================

async function main(): Promise<void> {
  initFirebase();

  const app = createApp();
  const server = app.listen(env.PORT, () => {
    // eslint-disable-next-line no-console
    console.log(`🐚 Nautilus API listening on port ${env.PORT} (${env.NODE_ENV})`);
    // eslint-disable-next-line no-console
    console.log(
      `   AI: ${
        features.aiMock
          ? 'MOCK (dev fixtures)'
          : env.AI_PROVIDER === 'openai'
            ? `OpenAI-compatible endpoint ${env.AI_BASE_URL || '(AI_BASE_URL not set)'} model=${env.AI_MODEL || 'auto-detect'}`
            : features.aiConfigured
              ? env.GEMINI_MODEL
              : 'NOT CONFIGURED'
      }`
    );
    // eslint-disable-next-line no-console
    console.log(`   Payments: ${features.stripeConfigured ? 'Stripe Checkout' : features.simulatePayments ? 'SIMULATED (dev only)' : 'NOT CONFIGURED'}`);
    // eslint-disable-next-line no-console
    console.log(`   Email: ${features.resendConfigured ? 'Resend' : 'console log (dev)'}`);
  });

  const shutdown = (signal: string) => {
    // eslint-disable-next-line no-console
    console.log(`\n[${signal}] Shutting down…`);
    server.close(() => process.exit(0));
    // Force exit if connections hang.
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((err) => {
  // eslint-disable-next-line no-console
  console.error('Failed to start Nautilus API:', err);
  process.exit(1);
});