import { describe, it, expect, beforeEach } from 'vitest';
import { createApp, createUser, resetAll, seedAssessment, seedStorageFile, authed, fakeDb } from './helpers';
import { drainJobs } from '../src/services/jobs';

describe('Assessment lifecycle & preliminary AI workflow', () => {
  beforeEach(() => {
    resetAll();
  });

  async function makeDraft(token: string) {
    const app = createApp();
    const res = await authed(app, token).post('/api/assessments').send({ title: 'E-commerce AI readiness' });
    expect(res.status).toBe(201);
    return { app, id: res.body.assessment.id as string };
  }

  it('validates the draft title', async () => {
    const user = await createUser('c1@nautilus.test');
    const res = await authed(createApp(), user.token).post('/api/assessments').send({ title: 'x' });
    expect(res.status).toBe(400);
  });

  it('rejects uploads outside the owner storage folder', async () => {
    const user = await createUser('c2@nautilus.test');
    const { app, id } = await makeDraft(user.token);
    const res = await authed(app, user.token).patch(`/api/assessments/${id}/file`).send({
      path: `assessments/someone_else/${id}/diagram.png`,
      fileName: 'diagram.png',
      originalName: 'diagram.png',
      contentType: 'image/png',
      sizeBytes: 1024,
    });
    expect(res.status).toBe(403);
  });

  it('rejects unsupported file types', async () => {
    const user = await createUser('c3@nautilus.test');
    const { app, id } = await makeDraft(user.token);
    seedStorageFile(`assessments/${user.uid}/${id}/diagram.exe`, 'application/x-msdownload');
    const res = await authed(app, user.token).patch(`/api/assessments/${id}/file`).send({
      path: `assessments/${user.uid}/${id}/diagram.exe`,
      fileName: 'diagram.exe',
      originalName: 'diagram.exe',
      contentType: 'application/x-msdownload',
      sizeBytes: 1024,
    });
    expect(res.status).toBe(400);
  });

  it('requires required business context before submission', async () => {
    const user = await createUser('c4@nautilus.test');
    const { app, id } = await makeDraft(user.token);
    seedStorageFile(`assessments/${user.uid}/${id}/diagram.png`);
    await authed(app, user.token).patch(`/api/assessments/${id}/file`).send({
      path: `assessments/${user.uid}/${id}/diagram.png`,
      fileName: 'diagram.png',
      originalName: 'diagram.png',
      contentType: 'image/png',
      sizeBytes: 1024,
    });

    const res = await authed(app, user.token).post(`/api/assessments/${id}/submit`);
    expect(res.status).toBe(422);
    expect(res.body.error.message).toContain('industry');
  });

  it('runs the full preliminary workflow: submit → analyze → Preliminary Ready', async () => {
    const user = await createUser('c5@nautilus.test');
    const { app, id } = await makeDraft(user.token);

    seedStorageFile(`assessments/${user.uid}/${id}/diagram.png`);
    await authed(app, user.token).patch(`/api/assessments/${id}/file`).send({
      path: `assessments/${user.uid}/${id}/diagram.png`,
      fileName: 'diagram.png',
      originalName: 'diagram.png',
      contentType: 'image/png',
      sizeBytes: 1024,
    });

    const ctx = await authed(app, user.token).patch(`/api/assessments/${id}/context`).send({
      industry: 'Retail & E-commerce',
      businessObjective: 'Automate product catalog enrichment with AI.',
      cloudProvider: 'AWS',
    });
    expect(ctx.status).toBe(200);

    const submit = await authed(app, user.token).post(`/api/assessments/${id}/submit`);
    expect(submit.status).toBe(202);

    await drainJobs();

    const details = await authed(app, user.token).get(`/api/assessments/${id}`);
    expect(details.status).toBe(200);
    expect(details.body.assessment.status).toBe('Preliminary Ready');
    expect(details.body.preliminary).not.toBeNull();
    expect(details.body.preliminary.feasibilityRating).toBeDefined();
    expect(details.body.preliminary.topRisks.length).toBeGreaterThanOrEqual(1);

    // Audit timeline records the lifecycle.
    const timeline = await authed(app, user.token).get(`/api/assessments/${id}/timeline`);
    const actions = timeline.body.timeline.map((t: { action: string }) => t.action);
    expect(actions).toContain('assessment.created');
    expect(actions).toContain('assessment.submitted');
    expect(actions).toContain('analysis.preliminary_ready');
  });

  it('marks failed assessments and allows retry', async () => {
    const user = await createUser('c6@nautilus.test');
    const { app, id } = await makeDraft(user.token);

    // No file attached → submission is rejected; simulate a failed analysis
    // by forcing the status, then retrying with a file attached.
    await fakeDb.collection('assessments').doc(id).update({ status: 'Failed', lastError: 'simulated' });
    seedStorageFile(`assessments/${user.uid}/${id}/diagram.png`);
    await authed(app, user.token).patch(`/api/assessments/${id}/file`).send({
      path: `assessments/${user.uid}/${id}/diagram.png`,
      fileName: 'diagram.png',
      originalName: 'diagram.png',
      contentType: 'image/png',
      sizeBytes: 1024,
    });
    await authed(app, user.token).patch(`/api/assessments/${id}/context`).send({
      industry: 'Healthcare',
      businessObjective: 'Triage assistance.',
      cloudProvider: 'Azure',
    });

    const retry = await authed(app, user.token).post(`/api/assessments/${id}/analyze/retry`);
    expect(retry.status).toBe(202);
    await drainJobs();

    const details = await authed(app, user.token).get(`/api/assessments/${id}`);
    expect(details.body.assessment.status).toBe('Preliminary Ready');
  });

  it('rejects retry for assessments that were already paid for (no double purchase)', async () => {
    const user = await createUser('c6b@nautilus.test');
    const { app, id } = await makeDraft(user.token);
    await fakeDb.collection('assessments').doc(id).update({
      status: 'Failed',
      lastError: 'simulated',
      purchasedTier: 'detailed',
    });
    seedStorageFile(`assessments/${user.uid}/${id}/diagram.png`);
    await authed(app, user.token).patch(`/api/assessments/${id}/file`).send({
      path: `assessments/${user.uid}/${id}/diagram.png`,
      fileName: 'diagram.png',
      originalName: 'diagram.png',
      contentType: 'image/png',
      sizeBytes: 1024,
    });

    const retry = await authed(app, user.token).post(`/api/assessments/${id}/analyze/retry`);
    expect(retry.status).toBe(409);

    // Also blocked when the assessment carries a paid payment record even if
    // purchasedTier was somehow not stamped.
    await fakeDb.collection('assessments').doc(id).update({ purchasedTier: null });
    await fakeDb.collection('payments').add({
      assessmentId: id,
      userId: user.uid,
      productTier: 'detailed',
      paymentStatus: 'paid',
      amount: 39,
      currency: 'usd',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    const retry2 = await authed(app, user.token).post(`/api/assessments/${id}/analyze/retry`);
    expect(retry2.status).toBe(409);

    // Status untouched — no demotion to a pre-payment state.
    const assessment = await fakeDb.collection('assessments').doc(id).get();
    expect((assessment.data() as { status: string }).status).toBe('Failed');
  });

  it('prevents access to other users assessments', async () => {
    const owner = await createUser('owner@nautilus.test');
    const intruder = await createUser('intruder@nautilus.test');
    const { app, id } = await makeDraft(owner.token);

    const res = await authed(app, intruder.token).get(`/api/assessments/${id}`);
    expect(res.status).toBe(403);
  });
});