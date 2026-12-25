import type { NextFunction, Request, Response } from 'express';
import type { ZodTypeAny } from 'zod';
import { ApiError } from '../utils/errors';

/** Validate a request part (body/query/params) against a zod schema. */
export function validate<S extends ZodTypeAny>(schema: S, source: 'body' | 'query' | 'params' = 'body') {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const result = schema.safeParse(req[source]);
    if (!result.success) {
      next(
        ApiError.badRequest('Validation failed', {
          fields: result.error.flatten().fieldErrors,
        })
      );
      return;
    }
    req.validated = result.data;
    next();
  };
}