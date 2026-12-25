import { randomUUID } from 'node:crypto';
import type { Express } from 'express';
import request from 'supertest';
import { createApp } from '../src/app';
import { fakeAuthState, fakeDb, fakeStorageState, resetAll } from './fake-store';
import type { UserRole } from '@nautilus/shared';

export { resetAll, fakeDb, fakeStorageState, sentEmails } from './fake-store';
export { createApp };

export interface TestUser {
  uid: string;
  email: string;
  role: UserRole;
  token: string;
}

/** Create a user (Auth token + optional Firestore profile with a role). */
export async function createUser(
  email: string,
  options: { role?: UserRole; withProfile?: boolean } = {}
): Promise<TestUser> {
  const uid = `uid_${randomUUID().slice(0, 8)}`;
  const token = `tok_${randomUUID().slice(0, 8)}`;
  fakeAuthState.tokens.set(token, { uid, email, name: email.split('@')[0] });
  fakeAuthState.usersByEmail.set(email.toLowerCase(), uid);

  if (options.withProfile !== false) {
    await fakeDb
      .collection('users')
      .doc(uid)
      .set({
        uid,
        email: email.toLowerCase(),
        displayName: email.split('@')[0],
        role: options.role ?? 'customer',
        createdAt: new Date().toISOString(),
      });
  }
  return { uid, email, role: options.role ?? 'customer', token };
}

/** Seed an assessment document directly. */
export async function seedAssessment(data: Record<string, unknown>): Promise<string> {
  const id = `asmt_${randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();
  await fakeDb.collection('assessments').doc(id).set({
    userId: '',
    title: 'Test assessment',
    file: null,
    status: 'Draft',
    purchasedTier: null,
    createdAt: now,
    updatedAt: now,
    ...data,
  });
  return id;
}

/** Put a fake uploaded file into storage. */
export function seedStorageFile(path: string, contentType = 'image/png', size = 1024): void {
  fakeStorageState.files.set(path, {
    buffer: Buffer.alloc(size, 1),
    contentType,
  });
}

export function authed(app: Express, token: string) {
  // request.agent() supports .set() before choosing a method/URL.
  return request.agent(app).set('Authorization', `Bearer ${token}`);
}

/** Build a Stripe checkout.session.completed event payload. */
export function stripeCompletedEvent(args: {
  paymentId: string;
  amountTotal: number;
  currency?: string;
  sessionId?: string;
}): Record<string, unknown> {
  return {
    id: args.sessionId ?? `evt_${randomUUID().slice(0, 8)}`,
    type: 'checkout.session.completed',
    data: {
      object: {
        id: args.sessionId ?? 'cs_test_session',
        object: 'checkout.session',
        amount_total: args.amountTotal,
        currency: args.currency ?? 'usd',
        payment_intent: 'pi_test_123',
        metadata: { paymentId: args.paymentId },
      },
    },
  };
}