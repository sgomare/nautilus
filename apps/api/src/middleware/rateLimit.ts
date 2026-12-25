import rateLimit from 'express-rate-limit';
import type { Request } from 'express';
import { env } from '../config/env';

function keyGenerator(req: Request): string {
  const uid = (req as Request & { user?: { uid: string } }).user?.uid;
  return uid ? `user:${uid}` : `ip:${req.ip}`;
}

const base = {
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator,
  message: { error: { message: 'Too many requests. Please slow down.', code: 'rate_limited' } },
} as const;

/** Global API limiter (per user when authenticated, per IP otherwise). */
export const apiRateLimit = rateLimit({
  ...base,
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  max: env.RATE_LIMIT_MAX,
});

/** Stricter limiter for expensive operations (AI analysis, checkout). */
export const sensitiveRateLimit = rateLimit({
  ...base,
  windowMs: 15 * 60_000,
  max: 20,
});

/** Very strict limiter for AI generation endpoints. */
export const aiRateLimit = rateLimit({
  ...base,
  windowMs: 60 * 60_000,
  max: 10,
});