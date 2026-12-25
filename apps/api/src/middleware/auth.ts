import type { NextFunction, Request, Response } from 'express';
import type { UserRole } from '@nautilus/shared';
import { authAdmin, db } from '../lib/firebase';
import { env } from '../config/env';
import { ApiError } from '../utils/errors';
import { asyncHandler, nowIso } from '../utils/asyncHandler';
import type { AuthUser } from '../types/express';

// ==============================================================================
// Authentication & authorization middleware.
// Every protected endpoint verifies a Firebase ID token and loads the user's
// profile (role) from Firestore. User documents are created lazily on first
// API contact; bootstrap admins are granted their role from ADMIN_EMAILS.
// ==============================================================================

async function ensureUserProfile(decoded: {
  uid: string;
  email?: string;
  name?: string;
}): Promise<AuthUser> {
  const ref = db().collection('users').doc(decoded.uid);
  const snap = await ref.get();
  const email = (decoded.email ?? '').toLowerCase();
  const isAdminBootstrap = env.adminEmails.includes(email);
  const isReviewerBootstrap = env.reviewerEmails.includes(email);

  if (!snap.exists) {
    const role: UserRole = isAdminBootstrap ? 'administrator' : 'customer';
    const profile = {
      uid: decoded.uid,
      email,
      displayName: decoded.name ?? email.split('@')[0] ?? 'User',
      role,
      createdAt: nowIso(),
      updatedAt: nowIso(),
    };
    await ref.set(profile);
    return profile as AuthUser;
  }

  const data = snap.data() as AuthUser;
  // Never downgrade; upgrade bootstrap accounts if needed.
  if (isAdminBootstrap && data.role === 'customer') {
    await ref.update({ role: 'administrator', updatedAt: nowIso() });
    data.role = 'administrator';
  } else if (isReviewerBootstrap && data.role === 'customer') {
    await ref.update({ role: 'reviewer', updatedAt: nowIso() });
    data.role = 'reviewer';
  }
  return data;
}

export const requireAuth = asyncHandler(async (req: Request, _res: Response, next: NextFunction) => {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    throw ApiError.unauthorized('Missing bearer token');
  }
  try {
    const decoded = await authAdmin().verifyIdToken(header.slice(7));
    req.user = await ensureUserProfile(decoded);
    next();
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw ApiError.unauthorized('Invalid or expired session token');
  }
});

export function requireRole(...roles: UserRole[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(ApiError.unauthorized());
      return;
    }
    if (!roles.includes(req.user.role)) {
      next(ApiError.forbidden('You do not have permission to perform this action'));
      return;
    }
    next();
  };
}

/** Convenience guard: administrators only (stricter than staff). */
export const requireAdmin = requireRole('administrator');
/** Staff = administrators + reviewers (review dashboard access). */
export const requireStaff = requireRole('administrator', 'reviewer');