import { describe, it, expect, beforeEach } from 'vitest';
import { createApp, createUser, resetAll, seedAssessment, seedStorageFile, authed, fakeDb, sentEmails } from './helpers';
import { mockDetailedOutput } from '../src/services/ai/mock';
import { drainJobs } from '../src/services/jobs';

async function seedPendingReport(assessmentId: string, contentOverrides: Record<string, unknown> = {}) {
  const now = new Date().toISOString();
  const ref = await fakeDb.collection('detailedReports').add({
    assessmentId,
    aiGeneratedContent: { ...mockDetailedOutput(), ...contentOverrides },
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
  });
  return ref.id;
}

async function seedPaidPayment(assessmentId: string, userId: string) {
  const now = new Date().toISOString();
  const ref = await fakeDb.collection('payments').add({
    userId,
    assessmentId,
    amount: 39,
    currency: 'usd',
    productTier: 'detailed',
    stripeSessionId: null,
    stripePaymentIntentId: null,
    paymentStatus: 'paid',
    mode: 'stripe',
    createdAt: now,
    updatedAt: now,
    paidAt: now,
  });
  return ref.id;
}

describe('Human review & approval workflow', () => {
  beforeEach(() => {
    resetAll();
  });

  it('blocks customers from the review endpoints', async () => {
    const customer = await createUser('cust@nautilus.test');
    const assessmentId = await seedAssessment({ userId: customer.uid, status: 'Pending Human Review' });
    const reportId = await seedPendingReport(assessmentId);

    const res = await authed(createApp(), customer.token).post(`/api/admin/reports/${reportId}/approve`);
    expect(res.status).toBe(403);
  });

  it('approves a report: generates PDF, marks Delivered, emails the customer', async () => {
    const customer = await createUser('customer@nautilus.test');
    const admin = await createUser('admin2@nautilus.test', { role: 'administrator' });
    const assessmentId = await seedAssessment({
      userId: customer.uid,
      title: 'Logistics AI plan',
      status: 'Pending Human Review',
      purchasedTier: 'detailed',
    });
    const reportId = await seedPendingReport(assessmentId);
    const app = createApp();

    const res = await authed(app, admin.token).post(`/api/admin/reports/${reportId}/approve`);
    expect(res.status).toBe(200);
    expect(res.body.approved).toBe(true);
    expect(res.body.delivered).toBe(true); // Resend mock delivers

    // Report document updated.
    const reportSnap = await fakeDb.collection('detailedReports').doc(reportId).get();
    const report = reportSnap.data() as Record<string, unknown>;
    expect(report.reviewStatus).toBe('approved');
    expect(report.approvedBy).toBe(admin.uid);
    expect(report.pdfPath).toContain('reports/');
    expect(report.downloadToken).toBeTruthy();
    expect(new Date(report.downloadTokenExpiresAt as string).getTime()).toBeGreaterThan(Date.now());
    expect(report.deliveredAt).toBeTruthy();

    // PDF actually stored.
    const { fakeStorageState } = await import('./fake-store');
    expect(fakeStorageState.files.has(report.pdfPath as string)).toBe(true);

    // Assessment moved all the way to Delivered.
    const assessmentSnap = await fakeDb.collection('assessments').doc(assessmentId).get();
    expect((assessmentSnap.data() as { status: string }).status).toBe('Delivered');

    // Customer received the final report email with a tokenized link.
    const finalEmail = sentEmails.find((e) => e.subject.includes('approved report'));
    expect(finalEmail).toBeDefined();
    expect(finalEmail!.to).toContain('customer@nautilus.test');
    // The link points at the assessment (the report page resolves ?id= as the
    // assessment id), not the report document id.
    expect(finalEmail!.html).toContain(`/report?id=${assessmentId}`);
    expect(finalEmail!.html).not.toContain(`/report?id=${reportId}`);
    expect(finalEmail!.html).toContain('token=');

    // Audit trail contains the full sequence.
    const auditSnap = await fakeDb
      .collection('auditLogs')
      .where('assessmentId', '==', assessmentId)
      .get();
    const actions = auditSnap.docs.map((d) => (d.data() as { action: string }).action);
    expect(actions).toContain('report.approved');
    expect(actions).toContain('report.pdf_generated');
    expect(actions).toContain('report.sent');
  });

  it('refuses to approve an incomplete report', async () => {
    const customer = await createUser('customer2@nautilus.test');
    const admin = await createUser('admin3@nautilus.test', { role: 'administrator' });
    const assessmentId = await seedAssessment({ userId: customer.uid, status: 'Pending Human Review' });
    const reportId = await seedPendingReport(assessmentId, { executiveSummary: 'too short' });

    const res = await authed(createApp(), admin.token).post(`/api/admin/reports/${reportId}/approve`);
    expect(res.status).toBe(422);
  });

  it('cannot approve the same report twice', async () => {
    const customer = await createUser('customer3@nautilus.test');
    const admin = await createUser('admin4@nautilus.test', { role: 'administrator' });
    const assessmentId = await seedAssessment({ userId: customer.uid, status: 'Pending Human Review' });
    const reportId = await seedPendingReport(assessmentId);
    const app = createApp();

    await authed(app, admin.token).post(`/api/admin/reports/${reportId}/approve`);
    const again = await authed(app, admin.token).post(`/api/admin/reports/${reportId}/approve`);
    expect(again.status).toBe(409);
  });

  it('supports editing content and adding reviewer comments before approval', async () => {
    const customer = await createUser('customer4@nautilus.test');
    const reviewer = await createUser('reviewer3@nautilus.test', { role: 'reviewer' });
    const assessmentId = await seedAssessment({ userId: customer.uid, status: 'Pending Human Review' });
    const reportId = await seedPendingReport(assessmentId);
    const app = createApp();

    const edit = await authed(app, reviewer.token).patch(`/api/admin/reports/${reportId}`).send({
      reviewerNotes: 'Verified cost ranges against public pricing.',
      comment: 'Executive summary tightened.',
      content: {
        executiveSummary:
          'Reviewed and validated executive summary written by the human expert after checking the diagram.',
      },
    });
    expect(edit.status).toBe(200);
    expect(edit.body.report.reviewStatus).toBe('in_review');
    expect(edit.body.report.reviewComments.length).toBe(1);

    // Effective content merges reviewer edits over AI content.
    const snap = await fakeDb.collection('detailedReports').doc(reportId).get();
    const data = snap.data() as { reviewerEditedContent: { executiveSummary: string } };
    expect(data.reviewerEditedContent.executiveSummary).toContain('human expert');

    const approve = await authed(app, reviewer.token).post(`/api/admin/reports/${reportId}/approve`);
    expect(approve.status).toBe(200);
  });

  it('requests additional information and resumes review', async () => {
    const customer = await createUser('customer5@nautilus.test');
    const admin = await createUser('admin5@nautilus.test', { role: 'administrator' });
    const assessmentId = await seedAssessment({ userId: customer.uid, status: 'Pending Human Review' });
    const reportId = await seedPendingReport(assessmentId);
    const app = createApp();

    const changes = await authed(app, admin.token).post(`/api/admin/reports/${reportId}/request-changes`).send({
      message: 'Please share your monthly document volumes so we can refine the ROI model.',
    });
    expect(changes.status).toBe(200);

    let assessmentSnap = await fakeDb.collection('assessments').doc(assessmentId).get();
    expect((assessmentSnap.data() as { status: string }).status).toBe('Changes Requested');

    let reportSnap = await fakeDb.collection('detailedReports').doc(reportId).get();
    expect((reportSnap.data() as { reviewStatus: string }).reviewStatus).toBe('changes_requested');

    const email = sentEmails.find((e) => e.subject.includes('Additional information'));
    expect(email).toBeDefined();
    expect(email!.html).toContain('monthly document volumes');

    // Resume moves it back into review.
    const resume = await authed(app, admin.token).post(`/api/admin/reports/${reportId}/resume`);
    expect(resume.status).toBe(200);
    assessmentSnap = await fakeDb.collection('assessments').doc(assessmentId).get();
    expect((assessmentSnap.data() as { status: string }).status).toBe('Pending Human Review');
  });

  it('regenerates the detailed report for paid assessments (replaces the old one)', async () => {
    const customer = await createUser('customer6@nautilus.test');
    const admin = await createUser('admin6@nautilus.test', { role: 'administrator' });
    // The detailed AI workflow reads the diagram from storage, so attach one.
    const diagramPath = `assessments/${customer.uid}/regen-diagram.png`;
    seedStorageFile(diagramPath);
    const assessmentId = await seedAssessment({
      userId: customer.uid,
      status: 'Pending Human Review',
      purchasedTier: 'detailed',
      file: {
        path: diagramPath,
        fileName: 'regen-diagram.png',
        originalName: 'regen-diagram.png',
        contentType: 'image/png',
        sizeBytes: 1024,
      },
    });
    await seedPaidPayment(assessmentId, customer.uid);
    const oldReportId = await seedPendingReport(assessmentId);
    const app = createApp();

    const regen = await authed(app, admin.token).post(`/api/admin/assessments/${assessmentId}/regenerate`).send({
      reportType: 'detailed',
    });
    expect(regen.status).toBe(202);
    await drainJobs();

    const reports = await fakeDb.collection('detailedReports').where('assessmentId', '==', assessmentId).get();
    expect(reports.docs.length).toBe(1);
    expect(reports.docs[0].id).not.toBe(oldReportId);
    expect((reports.docs[0].data() as { reviewStatus: string }).reviewStatus).toBe('pending');

    const assessmentSnap = await fakeDb.collection('assessments').doc(assessmentId).get();
    expect((assessmentSnap.data() as { status: string }).status).toBe('Pending Human Review');
  });

  it('refuses detailed regeneration without a verified payment', async () => {
    const customer = await createUser('customer7@nautilus.test');
    const admin = await createUser('admin7@nautilus.test', { role: 'administrator' });
    const assessmentId = await seedAssessment({ userId: customer.uid, status: 'Preliminary Ready' });

    const res = await authed(createApp(), admin.token)
      .post(`/api/admin/assessments/${assessmentId}/regenerate`)
      .send({ reportType: 'detailed' });
    expect(res.status).toBe(409);
  });

  it('serves a PDF preview of the current (unapproved) content', async () => {
    const customer = await createUser('customer8@nautilus.test');
    const admin = await createUser('admin8@nautilus.test', { role: 'administrator' });
    const assessmentId = await seedAssessment({ userId: customer.uid, status: 'Pending Human Review' });
    const reportId = await seedPendingReport(assessmentId);

    const res = await authed(createApp(), admin.token).get(`/api/admin/reports/${reportId}/pdf/preview`);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('application/pdf');
    // Preview must NOT be persisted.
    const { fakeStorageState } = await import('./fake-store');
    for (const path of fakeStorageState.files.keys()) {
      expect(path).not.toContain(reportId);
    }
  });

  it('records every status change in the audit trail', async () => {
    const customer = await createUser('customer9@nautilus.test');
    const admin = await createUser('admin9@nautilus.test', { role: 'administrator' });
    const assessmentId = await seedAssessment({ userId: customer.uid, status: 'Pending Human Review' });
    const reportId = await seedPendingReport(assessmentId);

    await authed(createApp(), admin.token).post(`/api/admin/reports/${reportId}/approve`);

    const auditSnap = await fakeDb
      .collection('auditLogs')
      .where('assessmentId', '==', assessmentId)
      .get();
    const entries = auditSnap.docs.map((d) => d.data() as Record<string, unknown>);
    const approval = entries.find((e) => e.action === 'report.approved');
    expect(approval).toBeDefined();
    expect(approval!.previousStatus).toBe('Pending Human Review');
    expect(approval!.newStatus).toBe('Approved');
    expect(approval!.actorId).toBe(admin.uid);
    expect(approval!.timestamp).toBeTruthy();
  });
});