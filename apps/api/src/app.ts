import express, { type Express } from 'express';
import helmet from 'helmet';
import cors from 'cors';
import morgan from 'morgan';
import { env } from './config/env';
import { apiRateLimit } from './middleware/rateLimit';
import { errorHandler, notFoundHandler } from './utils/errors';
import apiRoutes from './routes';

/** Build the Express application (exported separately for tests). */
export function createApp(): Express {
  const app = express();

  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use(helmet());
  app.use(
    cors({
      origin: (origin, callback) => {
        // Allow same-origin/non-browser callers (no origin header) and the allowlist.
        if (!origin || env.corsOrigins.includes(origin)) {
          callback(null, true);
        } else {
          callback(new Error('Not allowed by CORS'));
        }
      },
      credentials: false,
    })
  );

  // Stripe webhooks need the raw body for signature verification - mount the
  // raw parser BEFORE the JSON parser, scoped to the webhook path only.
  // NOTE: raw parsers must NEVER be mounted globally. The direct diagram
  // upload route (POST /api/assessments/:id/file/upload) applies its own
  // express.raw scoped to that single route; a global raw parser would
  // swallow the JSON bodies of every other endpoint.
  app.use('/api/payments/webhook', express.raw({ type: 'application/json' }));
  app.use(express.json({ limit: '1mb' }));

  if (env.NODE_ENV !== 'test') {
    app.use(morgan(env.NODE_ENV === 'production' ? 'combined' : 'dev'));
  }

  app.use('/api', apiRateLimit);
  app.use('/api', apiRoutes);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}