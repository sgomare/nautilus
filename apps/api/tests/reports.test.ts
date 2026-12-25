import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp, createUser, resetAll, seedAssessment, seedStorageFile, authed, fakeDb } from './helpers';
import { mockDetailedOutput } from '../src/services/ai/mock';

async function seedDetailedReport(assessmentId: string, overrides: Record<string, unknown> = {}) {
  const now = new Date().toISOString();
  const report = {
    assessmentId,
    aiGeneratedContent: mockDetailedOutput(),
    rawResponse: '{}',
    usage: { model: 'mock', generatedAt: now },
    reviewerEditedContent: null,
    reviewerNotes: '',
    reviewStatus: 'pending',
    reviewerId: null,
    reviewComments: [],
    pdfPath: null,
    downloadToken: null,
    downloadTokenExpiresAt: null,
    approvedAt: null,
    approvedBy: null,
    deliveredAt: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
  const ref = await fakeDb.collection('detailedReports').add(report);
  return ref.id;
}

describe('Report access control', () => {
  beforeEach(() => {
    resetAll();
  });

  it('owner sees their preliminary report but not unapproved detailed content', async () => {
    const user = await createUser('reader@nautilus.test');
    const assessmentId = await seedAssessment({ userId: user.uid, status: 'Paid' });
    await fakeDb.collection('preliminaryReports').add({
      assessmentId,
      architectureSummary: 'Summary',
      feasibilityRating: 'Medium',
      createdAt: new Date().toISOString(),
    });
    await seedDetailedReport(assessmentId, { reviewStatus: 'pending' });

    const res = await authed(createApp(), user.token).get(`/api/assessments/${assessmentId}/reports`);
    expect(res.status).toBe(200);
    expect(res.body.preliminary.architectureSummary).toBe('Summary');
    expect(res.body.detailed.contentHidden).toBe(true);
    expect(res.body.detailed.content).toBeUndefined();
    expect(res.body.detailed.message).toContain('reviewed by a human expert');
  });

  it('owner sees detailed content once approved', async () => {
    const user = await createUser('reader2@nautilus.test');
    const assessmentId = await seedAssessment({ userId: user.uid, status: 'Delivered' });
    await seedDetailedReport(assessmentId, {
      reviewStatus: 'approved',
      approvedAt: new Date().toISOString(),
    });

    const res = await authed(createApp(), user.token).get(`/api/assessments/${assessmentId}/reports`);
    expect(res.status).toBe(200);
    expect(res.body.detailed.contentHidden).toBe(false);
    expect(res.body.detailed.content.executiveSummary).toBeTruthy();
  });

  it('blocks other customers', async () => {
    const owner = await createUser('owner2@nautilus.test');
    const stranger = await createUser('stranger@nautilus.test');
    const assessmentId = await seedAssessment({ userId: owner.uid, status: 'Preliminary Ready' });
    await seedDetailedReport(assessmentId);

    const res = await authed(createApp(), stranger.token).get(`/api/assessments/${assessmentId}/reports`);
    expect(res.status).toBe(403);
  });

  it('staff see everything, including pending reports', async () => {
    const owner = await createUser('owner3@nautilus.test');
    const reviewer = await createUser('reviewer2@nautilus.test', { role: 'reviewer' });
    const assessmentId = await seedAssessment({ userId: owner.uid, status: 'Pending Human Review' });
    const reportId = await seedDetailedReport(assessmentId, { reviewStatus: 'pending' });

    const res = await authed(createApp(), reviewer.token).get(`/api/assessments/${assessmentId}/reports`);
    expect(res.status).toBe(200);
    expect(res.body.detailed.contentHidden).toBe(false);
    expect(res.body.detailed.content.gaps.length).toBeGreaterThan(0);
    expect(reportId).toBeTruthy();
  });

  it('authenticated owner can download the final PDF', async () => {
    const user = await createUser('owner4@nautilus.test');
    const assessmentId = await seedAssessment({ userId: user.uid, status: 'Delivered' });
    const pdfPath = `reports/${assessmentId}/rep1.pdf`;
    seedStorageFile(pdfPath, 'application/pdf', 2048);
    const reportId = await seedDetailedReport(assessmentId, {
      reviewStatus: 'approved',
      pdfPath,
      downloadToken: 'tok123',
      downloadTokenExpiresAt: new Date(Date.now() + 3600_000).toISOString(),
    });

    const res = await authed(createApp(), user.token).get(`/api/reports/${reportId}/pdf`);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('application/pdf');
    expect(res.body.length).toBe(2048);
  });
});

describe('Tokenized report download (delivery email link)', () => {
  beforeEach(() => {
    resetAll();
  });

  async function seedDeliverable() {
    const user = await createUser('customer-x@nautilus.test');
    const assessmentId = await seedAssessment({ userId: user.uid, status: 'Delivered' });
    const pdfPath = `reports/${assessmentId}/rep.pdf`;
    seedStorageFile(pdfPath, 'application/pdf', 4096);
    const future = new Date(Date.now() + 24 * 3600_000).toISOString();
    const reportId = await seedDetailedReport(assessmentId, {
      reviewStatus: 'approved',
      pdfPath,
      downloadToken: 'secret-token',
      downloadTokenExpiresAt: future,
      deliveredAt: new Date().toISOString(),
    });
    return { assessmentId, reportId };
  }

  it('serves the PDF with a valid token (no Firebase auth required)', async () => {
    const { reportId } = await seedDeliverable();
    const res = await request(createApp()).get(`/api/public/reports/${reportId}/download?token=secret-token`);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('application/pdf');
    expect(res.headers['content-disposition']).toContain('attachment');
    expect(res.body.length).toBe(4096);
  });

  it('rejects an invalid token', async () => {
    const { reportId } = await seedDeliverable();
    const res = await request(createApp()).get(`/api/public/reports/${reportId}/download?token=wrong`);
    expect(res.status).toBe(403);
  });

  it('rejects an expired token', async () => {
    const { reportId } = await seedDeliverable();
    await fakeDb
      .collection('detailedReports')
      .doc(reportId)
      .update({ downloadTokenExpiresAt: new Date(Date.now() - 1000).toISOString() });
    const res = await request(createApp()).get(`/api/public/reports/${reportId}/download?token=secret-token`);
    expect(res.status).toBe(403);
    expect(res.body.error.message).toContain('expired');
  });

  it('rejects download of a non-approved report', async () => {
    const { reportId } = await seedDeliverable();
    await fakeDb.collection('detailedReports').doc(reportId).update({ reviewStatus: 'pending' });
    const res = await request(createApp()).get(`/api/public/reports/${reportId}/download?token=secret-token`);
    expect(res.status).toBe(403);
  });

  it('rejects a missing token', async () => {
    const { reportId } = await seedDeliverable();
    const res = await request(createApp()).get(`/api/public/reports/${reportId}/download`);
    expect(res.status).toBe(401);
  });
});