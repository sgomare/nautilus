import type { NextFunction, Request, Response } from 'express';

/** Typed API error with an HTTP status and optional machine-readable code. */
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly code?: string,
    public readonly details?: unknown
  ) {
    super(message);
    this.name = 'ApiError';
  }

  static badRequest(message = 'Bad request', details?: unknown): ApiError {
    return new ApiError(400, message, 'bad_request', details);
  }
  static unauthorized(message = 'Authentication required'): ApiError {
    return new ApiError(401, message, 'unauthorized');
  }
  static forbidden(message = 'Access denied'): ApiError {
    return new ApiError(403, message, 'forbidden');
  }
  static notFound(message = 'Not found'): ApiError {
    return new ApiError(404, message, 'not_found');
  }
  static conflict(message = 'Conflict', details?: unknown): ApiError {
    return new ApiError(409, message, 'conflict', details);
  }
  static unprocessable(message = 'Unprocessable entity', details?: unknown): ApiError {
    return new ApiError(422, message, 'unprocessable', details);
  }
  static tooMany(message = 'Too many requests'): ApiError {
    return new ApiError(429, message, 'rate_limited');
  }
  static unavailable(message = 'Service unavailable'): ApiError {
    return new ApiError(503, message, 'unavailable');
  }
  static badGateway(message = 'Upstream provider error'): ApiError {
    return new ApiError(502, message, 'bad_gateway');
  }
  static internal(message = 'Internal server error'): ApiError {
    return new ApiError(500, message, 'internal_error');
  }
}

export function notFoundHandler(_req: Request, res: Response): void {
  res.status(404).json({ error: { message: 'Endpoint not found', code: 'not_found' } });
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction): void {
  if (err instanceof ApiError) {
    res.status(err.status).json({
      error: { message: err.message, code: err.code, details: err.details },
    });
    return;
  }
  // Body-parser errors (express.raw/json/urlencoded) are http-errors with an
  // HTTP status + expose flag (e.g. 413 "request entity too large" when an
  // upload exceeds the configured limit). Surface the real status instead of
  // masking it as a 500.
  const httpError = err as { status?: unknown; expose?: unknown } | null;
  if (
    httpError &&
    typeof httpError.status === 'number' &&
    httpError.status >= 400 &&
    httpError.status < 600 &&
    httpError.expose === true
  ) {
    res.status(httpError.status).json({
      error: {
        message: err instanceof Error && err.message ? err.message : 'Invalid request payload',
        code: 'request_payload_error',
      },
    });
    return;
  }
  // Unexpected errors: log server-side only, never leak internals to clients.
  // eslint-disable-next-line no-console
  console.error('[error] Unhandled exception:', err);
  const message =
    process.env.NODE_ENV === 'production' ? 'Internal server error' : err instanceof Error ? err.message : 'Internal server error';
  res.status(500).json({ error: { message, code: 'internal_error' } });
}