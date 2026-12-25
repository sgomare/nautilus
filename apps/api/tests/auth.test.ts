import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp, createUser, resetAll, fakeDb, authed } from './helpers';

describe('Authentication & role-based authorization', () => {
  beforeEach(() => {
    resetAll();
  });

  it('rejects requests without a bearer token', async () => {
    const res = await request(createApp()).get('/api/assessments');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('unauthorized');
  });

  it('rejects invalid tokens', async () => {
    const res = await authed(createApp(), 'tok_not_a_real_token').get('/api/assessments');
    expect(res.status).toBe(401);
  });

  it('creates the user profile lazily on first authenticated contact', async () => {
    const user = await createUser('fresh@nautilus.test', { withProfile: false });
    const res = await authed(createApp(), user.token).get('/api/users/me');
    expect(res.status).toBe(200);
    expect(res.body.user.email).toBe('fresh@nautilus.test');
    expect(res.body.user.role).toBe('customer');

    const snap = await fakeDb.collection('users').doc(user.uid).get();
    expect(snap.exists).toBe(true);
  });

  it('grants the administrator role to bootstrap admin emails', async () => {
    // ADMIN_EMAILS=admin@nautilus.test is set in tests/setup.ts
    const user = await createUser('admin@nautilus.test', { withProfile: false });
    const res = await authed(createApp(), user.token).get('/api/users/me');
    expect(res.body.user.role).toBe('administrator');
  });

  it('never downgrades an existing staff role', async () => {
    const user = await createUser('admin@nautilus.test', { role: 'administrator' });
    const res = await authed(createApp(), user.token).get('/api/users/me');
    expect(res.body.user.role).toBe('administrator');
  });

  it('blocks customers from admin endpoints', async () => {
    const user = await createUser('customer@nautilus.test');
    const res = await authed(createApp(), user.token).get('/api/admin/overview');
    expect(res.status).toBe(403);
  });

  it('blocks reviewers from administrator-only endpoints (pricing writes, user management)', async () => {
    const reviewer = await createUser('reviewer@nautilus.test', { role: 'reviewer' });
    const app = createApp();

    const read = await authed(app, reviewer.token).get('/api/admin/pricing');
    expect(read.status).toBe(200);

    const write = await authed(app, reviewer.token).put('/api/admin/pricing').send({
      detailedPriceUsd: 49,
      expertPriceUsd: 199,
    });
    expect(write.status).toBe(403);

    const users = await authed(app, reviewer.token).get('/api/admin/users');
    expect(users.status).toBe(403);
  });

  it('allows administrators and reviewers on the review dashboard endpoints', async () => {
    for (const role of ['administrator', 'reviewer'] as const) {
      const staff = await createUser(`staff-${role}@nautilus.test`, { role });
      const res = await authed(createApp(), staff.token).get('/api/admin/overview');
      expect(res.status).toBe(200);
      expect(res.body.overview).toBeDefined();
    }
  });

  it('serves public endpoints without authentication', async () => {
    const app = createApp();
    const health = await request(app).get('/api/health');
    expect(health.status).toBe(200);
    expect(health.body.ok).toBe(true);
    expect(health.body.features.aiMock).toBe(true);

    const pricing = await request(app).get('/api/pricing');
    expect(pricing.status).toBe(200);
    expect(pricing.body.pricing.tiers.detailed.priceUsd).toBe(39);
    expect(pricing.body.pricing.tiers.expert.priceUsd).toBe(149);
  });
});