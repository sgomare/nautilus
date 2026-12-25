import type { UserRole } from '@nautilus/shared';

export interface AuthUser {
  uid: string;
  email: string;
  displayName: string;
  role: UserRole;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
      /** Populated by the `validate` middleware. */
      validated?: unknown;
    }
  }
}

export {};