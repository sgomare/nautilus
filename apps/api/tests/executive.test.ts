import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp, createUser, resetAll, seedAssessment, seedStorageFile, authed, fakeDb, sentEmails } from './helpers';
import { mockExecutiveOutput } from '../src/services/ai/mock';
import { drainJobs } from '../src/services/jobs';

async function seedPendingExecutiveReport(assessmentId: string, contentOverrides: Record<string, unknown> = {}) {
  const now = new Date().toISOString();
  const ref = await fakeDb.collection('executiveReports').add({
    assessmentId,
    content: { ...mockExecutiveOutput(), ...contentOverrides },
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

async function seedPaidExecutivePayment(assessmentId: string, userId: string) {
  const now = new Date().toISOString();
  const ref = await fakeDb.collection('payments').add({
    userId,
    assessmentId,
    amount: 199,
    currency: 'usd',
    productTier: 'executive',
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

describe('Executive report workflow', () => {
  beforeEach(() => {
    resetAll();
  });

  it('checkout with the executive tier creates an executive-priced payment', async () => {
    const customer = await createUser('exec-cust@nautilus.test');
    const assessmentId = await seedAssessment({ userId: customer.uid, status: 'Preliminary Ready' });

    const res = await authed(createApp(), customer.token)
      .post(`/api/assessments/${assessmentId}/checkout`)
      .send({ tier: 'executive' });
    expect(res.status).toBe(201);

    const payments = await fakeDb.collection('payments').where('assessmentId', '==', assessmentId).get();
    expect(payments.docs.length).toBe(1);
    const payment = payments.docs[0].data() as { productTier: string; amount: number };
    expect(payment.productTier).toBe('executive');
    expect(payment.amount).toBe(199); // default executive price

    const assessmentSnap = await fakeDb.collection('assessments').doc(assessmentId).get();
    expect((assessmentSnap.data() as { status: string }).status).toBe('Awaiting Payment');
  });

  it('simulated payment triggers the executive AI workflow end to end', async () => {
    const customer = await createUser('exec-flow@nautilus.test');
    // The executive workflow reads the diagram from storage, so attach one.
    const diagramPath = `assessments/${customer.uid}/exec-diagram.png`;
    seedStorageFile(diagramPath);
    const assessmentId = await seedAssessment({
      userId: customer.uid,
      status: 'Preliminary Ready',
      file: {
        path: diagramPath,
        fileName: 'exec-diagram.png',
        originalName: 'exec-diagram.png',
        contentType: 'image/png',
        sizeBytes: 1024,
      },
    });
    const app = createApp();

    const checkout = await authed(app, customer.token)
      .post(`/api/assessments/${assessmentId}/checkout`)
      .send({ tier: 'executive' });
    expect(checkout.status).toBe(201);
    const paymentId = checkout.body.paymentId as string;

    const paid = await authed(app, customer.token).post(`/api/payments/${paymentId}/simulate`);
    expect(paid.status).toBe(200);
    await drainJobs();

    // Executive report created from the mock workflow.
    const reports = await fakeDb.collection('executiveReports').where('assessmentId', '==', assessmentId).get();
    expect(reports.docs.length).toBe(1);
    const report = reports.docs[0].data() as { content: { headline: string; cards: unknown[] }; reviewStatus: string };
    expect(report.reviewStatus).toBe('pending');
    expect(report.content.headline).toBe(mockExecutiveOutput().headline);
    expect(report.content.cards.length).toBeGreaterThanOrEqual(3);

    // Assessment moved through the executive generation status into review.
    const assessmentSnap = await fakeDb.collection('assessments').doc(assessmentId).get();
    expect((assessmentSnap.data() as { status: string }).status).toBe('Pending Human Review');
    expect((assessmentSnap.data() as { purchasedTier: string }).purchasedTier).toBe('executive');

    // No detailed report was generated for an executive purchase.
    const detailed = await fakeDb.collection('detailedReports').where('assessmentId', '==', assessmentId).get();
    expect(detailed.docs.length).toBe(0);

    // Admins were notified about the review queue.
    const queueEmail = sentEmails.find((e) => e.subject.includes('Review queue'));
    expect(queueEmail).toBeDefined();
    expect(queueEmail!.html).toContain('Executive Report');
  });

  it('hides executive content from the customer before approval', async () => {
    const customer = await createUser('exec-hidden@nautilus.test');
    const assessmentId = await seedAssessment({ userId: customer.uid, status: 'Pending Human Review' });
    await seedPendingExecutiveReport(assessmentId);

    const res = await authed(createApp(), customer.token).get(`/api/assessments/${assessmentId}`);
    expect(res.status).toBe(200);
    const body = res.body as { executive: { contentHidden?: boolean; content?: unknown } | null };
    expect(body.executive).not.toBeNull();
    expect(body.executive!.contentHidden).toBe(true);
    expect(body.executive!.content).toBeUndefined();
  });

  it('approves an executive report: PDF, delivery, and customer visibility', async () => {
    const customer = await createUser('exec-ok@nautilus.test');
    const admin = await createUser('exec-admin@nautilus.test', { role: 'administrator' });
    const assessmentId = await seedAssessment({
      userId: customer.uid,
      title: 'Executive AI plan',
      status: 'Pending Human Review',
      purchasedTier: 'executive',
    });
    const reportId = await seedPendingExecutiveReport(assessmentId);
    const app = createApp();

    const res = await authed(app, admin.token).post(`/api/admin/executive-reports/${reportId}/approve`);
    expect(res.status).toBe(200);
    expect(res.body.approved).toBe(true);
    expect(res.body.delivered).toBe(true);

    const reportSnap = await fakeDb.collection('executiveReports').doc(reportId).get();
    const report = reportSnap.data() as Record<string, unknown>;
    expect(report.reviewStatus).toBe('approved');
    expect(report.pdfPath).toContain('reports/');
    expect(report.downloadToken).toBeTruthy();
    expect(report.deliveredAt).toBeTruthy();

    const { fakeStorageState } = await import('./fake-store');
    expect(fakeStorageState.files.has(report.pdfPath as string)).toBe(true);

    const assessmentSnap = await fakeDb.collection('assessments').doc(assessmentId).get();
    expect((assessmentSnap.data() as { status: string }).status).toBe('Delivered');

    // Customer now sees the executive content.
    const bundle = await authed(app, customer.token).get(`/api/assessments/${assessmentId}`);
    const body = bundle.body as { executive: { contentHidden?: boolean; content: { headline: string } } | null };
    expect(body.executive!.contentHidden).toBe(false);
    expect(body.executive!.content.headline).toBe(mockExecutiveOutput().headline);

    // Tokenized public download works for executive report ids.
    const download = await request(createApp())
      .get(`/api/public/reports/${reportId}/download?token=${report.downloadToken as string}`);
    expect(download.status).toBe(200);
    expect(download.headers['content-type']).toContain('application/pdf');

    // The delivery email links to the assessment id (the report page resolves
    // ?id= as the assessment id), not the report document id.
    const delivery = sentEmails.find((e) => e.subject.includes('approved report is ready'));
    expect(delivery).toBeDefined();
    expect(delivery!.html).toContain(`/report?id=${assessmentId}`);
    expect(delivery!.html).not.toContain(`/report?id=${reportId}`);
  });

  it('refuses to approve an incomplete executive report', async () => {
    const customer = await createUser('exec-incomplete@nautilus.test');
    const admin = await createUser('exec-admin2@nautilus.test', { role: 'administrator' });
    const assessmentId = await seedAssessment({ userId: customer.uid, status: 'Pending Human Review' });
    const reportId = await seedPendingExecutiveReport(assessmentId, { headline: 'short' });

    const res = await authed(createApp(), admin.token).post(`/api/admin/executive-reports/${reportId}/approve`);
    expect(res.status).toBe(422);
  });

  it('supports editing executive content before approval', async () => {
    const customer = await createUser('exec-edit@nautilus.test');
    const reviewer = await createUser('exec-reviewer@nautilus.test', { role: 'reviewer' });
    const assessmentId = await seedAssessment({ userId: customer.uid, status: 'Pending Human Review' });
    const reportId = await seedPendingExecutiveReport(assessmentId);
    const app = createApp();

    const edit = await authed(app, reviewer.token).patch(`/api/admin/executive-reports/${reportId}`).send({
      content: {
        headline: 'Revised verdict validated by the human expert after reviewing the diagram.',
        recommendedNextSteps: ['Share cost figures', 'Approve the pilot scope'],
      },
      comment: 'Headline tightened.',
    });
    expect(edit.status).toBe(200);
    expect(edit.body.report.reviewStatus).toBe('in_review');

    const approve = await authed(app, reviewer.token).post(`/api/admin/executive-reports/${reportId}/approve`);
    expect(approve.status).toBe(200);
    // Effective content reflects the reviewer edit.
    expect(approve.body.report.reviewerEditedContent.headline).toContain('human expert');
  });

  it('requests changes and resumes an executive report', async () => {
    const customer = await createUser('exec-changes@nautilus.test');
    const admin = await createUser('exec-admin3@nautilus.test', { role: 'administrator' });
    const assessmentId = await seedAssessment({ userId: customer.uid, status: 'Pending Human Review' });
    const reportId = await seedPendingExecutiveReport(assessmentId);
    const app = createApp();

    const changes = await authed(app, admin.token)
      .post(`/api/admin/executive-reports/${reportId}/request-changes`)
      .send({ message: 'Please confirm the monthly token budget.' });
    expect(changes.status).toBe(200);

    let assessmentSnap = await fakeDb.collection('assessments').doc(assessmentId).get();
    expect((assessmentSnap.data() as { status: string }).status).toBe('Changes Requested');

    const resume = await authed(app, admin.token).post(`/api/admin/executive-reports/${reportId}/resume`);
    expect(resume.status).toBe(200);
    assessmentSnap = await fakeDb.collection('assessments').doc(assessmentId).get();
    expect((assessmentSnap.data() as { status: string }).status).toBe('Pending Human Review');
  });

  it('serves a PDF preview of unapproved executive content', async () => {
    const customer = await createUser('exec-preview@nautilus.test');
    const admin = await createUser('exec-admin4@nautilus.test', { role: 'administrator' });
    const assessmentId = await seedAssessment({ userId: customer.uid, status: 'Pending Human Review' });
    const reportId = await seedPendingExecutiveReport(assessmentId);

    const res = await authed(createApp(), admin.token).get(`/api/admin/executive-reports/${reportId}/pdf/preview`);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('application/pdf');
  });

  it('refuses executive regeneration without a verified payment', async () => {
    const customer = await createUser('exec-noregen@nautilus.test');
    const admin = await createUser('exec-admin5@nautilus.test', { role: 'administrator' });
    const assessmentId = await seedAssessment({ userId: customer.uid, status: 'Preliminary Ready' });

    const res = await authed(createApp(), admin.token)
      .post(`/api/admin/assessments/${assessmentId}/regenerate`)
      .send({ reportType: 'executive' });
    expect(res.status).toBe(409);
  });

  it('regenerates the executive report for paid assessments (replaces the old one)', async () => {
    const customer = await createUser('exec-regen@nautilus.test');
    const admin = await createUser('exec-admin6@nautilus.test', { role: 'administrator' });
    const diagramPath = `assessments/${customer.uid}/exec-regen.png`;
    seedStorageFile(diagramPath);
    const assessmentId = await seedAssessment({
      userId: customer.uid,
      status: 'Pending Human Review',
      purchasedTier: 'executive',
      file: {
        path: diagramPath,
        fileName: 'exec-regen.png',
        originalName: 'exec-regen.png',
        contentType: 'image/png',
        sizeBytes: 1024,
      },
    });
    await seedPaidExecutivePayment(assessmentId, customer.uid);
    const oldReportId = await seedPendingExecutiveReport(assessmentId);
    const app = createApp();

    const regen = await authed(app, admin.token)
      .post(`/api/admin/assessments/${assessmentId}/regenerate`)
      .send({ reportType: 'executive' });
    expect(regen.status).toBe(202);
    await drainJobs();

    const reports = await fakeDb.collection('executiveReports').where('assessmentId', '==', assessmentId).get();
    expect(reports.docs.length).toBe(1);
    expect(reports.docs[0].id).not.toBe(oldReportId);

    const assessmentSnap = await fakeDb.collection('assessments').doc(assessmentId).get();
    expect((assessmentSnap.data() as { status: string }).status).toBe('Pending Human Review');
  });

  it('refuses to approve an executive report while the assessment is in Changes Requested', async () => {
    const customer = await createUser('exec-cr@nautilus.test');
    const admin = await createUser('exec-cr-admin@nautilus.test', { role: 'administrator' });
    const assessmentId = await seedAssessment({
      userId: customer.uid,
      status: 'Changes Requested',
      purchasedTier: 'executive',
    });
    const reportId = await seedPendingExecutiveReport(assessmentId);
    const app = createApp();

    const res = await authed(app, admin.token).post(`/api/admin/executive-reports/${reportId}/approve`);
    expect(res.status).toBe(409);

    // The report must not have been mutated: no approval, no PDF, no token.
    const reportSnap = await fakeDb.collection('executiveReports').doc(reportId).get();
    const report = reportSnap.data() as Record<string, unknown>;
    expect(report.reviewStatus).toBe('pending');
    expect(report.pdfPath).toBeNull();
    expect(report.downloadToken).toBeNull();

    // The assessment is untouched and can still be resumed.
    const assessmentSnap = await fakeDb.collection('assessments').doc(assessmentId).get();
    expect((assessmentSnap.data() as { status: string }).status).toBe('Changes Requested');
  });

  it('serves reviewer-edited executive content in the customer bundle (no internal leaks)', async () => {
    const customer = await createUser('exec-eff@nautilus.test');
    const reviewer = await createUser('exec-eff-rev@nautilus.test', { role: 'reviewer' });
    const assessmentId = await seedAssessment({
      userId: customer.uid,
      status: 'Pending Human Review',
      purchasedTier: 'executive',
    });
    const reportId = await seedPendingExecutiveReport(assessmentId);
    const app = createApp();

    const edit = await authed(app, reviewer.token)
      .patch(`/api/admin/executive-reports/${reportId}`)
      .send({
        content: {
          headline: 'Expert-validated verdict: proceed with the pilot and fund the rollout.',
        },
        comment: 'Headline updated after validation.',
      });
    expect(edit.status).toBe(200);

    const approve = await authed(app, reviewer.token).post(`/api/admin/executive-reports/${reportId}/approve`);
    expect(approve.status).toBe(200);

    const bundle = await authed(createApp(), customer.token).get(`/api/assessments/${assessmentId}`);
    const body = bundle.body as {
      executive: { content: { headline: string }; downloadToken?: string; reviewerId?: string } | null;
    };
    // The bundle merges reviewer edits (same as the /reports endpoint).
    expect(body.executive!.content.headline).toContain('Expert-validated verdict');
    // Internal fields never leak through the customer bundle.
    expect(body.executive!.downloadToken).toBeUndefined();
    expect(body.executive!.reviewerId).toBeUndefined();
  });

  it('admin bundle includes executiveReports and the pricing config includes the executive tier', async () => {
    const customer = await createUser('exec-bundle@nautilus.test');
    const admin = await createUser('exec-admin7@nautilus.test', { role: 'administrator' });
    const assessmentId = await seedAssessment({ userId: customer.uid, status: 'Pending Human Review' });
    await seedPendingExecutiveReport(assessmentId);
    const app = createApp();

    const bundle = await authed(app, admin.token).get(`/api/admin/assessments/${assessmentId}`);
    expect(bundle.status).toBe(200);
    const body = bundle.body as { executiveReports: { id: string; rawResponse?: string }[] };
    expect(body.executiveReports.length).toBe(1);
    expect(body.executiveReports[0].rawResponse).toBeUndefined();

    const pricing = await authed(app, admin.token).get('/api/admin/pricing');
    const tiers = (pricing.body as { pricing: { tiers: Record<string, { name: string }> } }).pricing.tiers;
    expect(tiers.executive).toBeDefined();
    expect(tiers.executive.name).toBe('Executive Report');
  });
});