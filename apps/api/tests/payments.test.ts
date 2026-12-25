import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import {
  createApp,
  createUser,
  resetAll,
  seedAssessment,
  seedStorageFile,
  authed,
  fakeDb,
  stripeCompletedEvent,
} from './helpers';
import { drainJobs } from '../src/services/jobs';

async function getPayment(assessmentId: string) {
  const snap = await fakeDb.collection('payments').where('assessmentId', '==', assessmentId).get();
  expect(snap.docs.length).toBeGreaterThanOrEqual(1);
  const doc = snap.docs[snap.docs.length - 1];
  return { id: doc.id, ...(doc.data() as Record<string, unknown>) };
}

describe('Payments: checkout, webhook verification, idempotency, simulation', () => {
  beforeEach(() => {
    resetAll();
  });

  async function seedReadyForPayment(email = 'buyer@nautilus.test') {
    const user = await createUser(email);
    // The detailed AI workflow reads the diagram from storage, so attach one.
    const diagramPath = `assessments/${user.uid}/diagram.png`;
    seedStorageFile(diagramPath);
    const assessmentId = await seedAssessment({
      userId: user.uid,
      title: 'Warehouse automation AI',
      status: 'Preliminary Ready',
      file: {
        path: diagramPath,
        fileName: 'diagram.png',
        originalName: 'diagram.png',
        contentType: 'image/png',
        sizeBytes: 1024,
      },
    });
    return { user, assessmentId };
  }

  it('creates a Stripe checkout session and moves the assessment to Awaiting Payment', async () => {
    const { user, assessmentId } = await seedReadyForPayment();
    const app = createApp();

    const res = await authed(app, user.token).post(`/api/assessments/${assessmentId}/checkout`).send({
      tier: 'detailed',
    });
    expect(res.status).toBe(201);
    expect(res.body.mode).toBe('stripe');
    expect(res.body.checkoutUrl).toContain('https://checkout.stripe.test');

    const payment = await getPayment(assessmentId);
    expect(payment.paymentStatus).toBe('pending');
    expect(payment.amount).toBe(39);
    expect(payment.productTier).toBe('detailed');

    const assessment = await fakeDb.collection('assessments').doc(assessmentId).get();
    expect((assessment.data() as { status: string }).status).toBe('Awaiting Payment');
  });

  it('rejects checkout for invalid tiers', async () => {
    const { user, assessmentId } = await seedReadyForPayment('buyer2@nautilus.test');
    const res = await authed(createApp(), user.token)
      .post(`/api/assessments/${assessmentId}/checkout`)
      .send({ tier: 'free' });
    expect(res.status).toBe(400);
  });

  it('rejects checkout when the assessment is not preliminary-ready', async () => {
    const { user, assessmentId } = await seedReadyForPayment('buyer3@nautilus.test');
    await fakeDb.collection('assessments').doc(assessmentId).update({ status: 'Draft' });
    const res = await authed(createApp(), user.token)
      .post(`/api/assessments/${assessmentId}/checkout`)
      .send({ tier: 'detailed' });
    expect(res.status).toBe(409);
  });

  it('rejects webhooks with missing or invalid signatures', async () => {
    const app = createApp();
    const event = stripeCompletedEvent({ paymentId: 'x', amountTotal: 3900 });

    const noSig = await request(app)
      .post('/api/payments/webhook')
      .set('Content-Type', 'application/json')
      .send(event);
    expect(noSig.status).toBe(400);

    const badSig = await request(app)
      .post('/api/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('stripe-signature', 't=1,v1=wrong')
      .send(event);
    expect(badSig.status).toBe(400);
  });

  it('verifies payment server-side, marks it paid and triggers the detailed workflow', async () => {
    const { user, assessmentId } = await seedReadyForPayment('buyer4@nautilus.test');
    const app = createApp();

    const checkout = await authed(app, user.token)
      .post(`/api/assessments/${assessmentId}/checkout`)
      .send({ tier: 'detailed' });
    const payment = await getPayment(assessmentId);

    const event = stripeCompletedEvent({ paymentId: payment.id, amountTotal: 3900 });
    const hook = await request(app)
      .post('/api/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('stripe-signature', 't=1,v1=test')
      .send(event);
    expect(hook.status).toBe(200);

    await drainJobs();

    const updated = await getPayment(assessmentId);
    expect(updated.paymentStatus).toBe('paid');
    expect(updated.stripePaymentIntentId).toBe('pi_test_123');

    const assessment = await fakeDb.collection('assessments').doc(assessmentId).get();
    const assessmentData = assessment.data() as { status: string; purchasedTier: string };
    // Detailed report generated (mock AI) → awaiting human review.
    expect(assessmentData.status).toBe('Pending Human Review');
    expect(assessmentData.purchasedTier).toBe('detailed');

    const reports = await fakeDb.collection('detailedReports').where('assessmentId', '==', assessmentId).get();
    expect(reports.docs.length).toBe(1);
    expect((reports.docs[0].data() as { reviewStatus: string }).reviewStatus).toBe('pending');

    // Customer received a payment confirmation email; NOT the report itself.
    const { sentEmails } = await import('./fake-store');
    const subjects = sentEmails.map((e) => e.subject);
    expect(subjects.some((s) => s.includes('Payment confirmed'))).toBe(true);
    expect(subjects.some((s) => s.includes('approved report'))).toBe(false);
  });

  it('is idempotent: duplicate webhooks do not duplicate reports or payments', async () => {
    const { user, assessmentId } = await seedReadyForPayment('buyer5@nautilus.test');
    const app = createApp();

    await authed(app, user.token).post(`/api/assessments/${assessmentId}/checkout`).send({ tier: 'detailed' });
    const payment = await getPayment(assessmentId);
    const event = stripeCompletedEvent({ paymentId: payment.id, amountTotal: 3900 });

    for (let i = 0; i < 3; i++) {
      const hook = await request(app)
        .post('/api/payments/webhook')
        .set('Content-Type', 'application/json')
        .set('stripe-signature', 't=1,v1=test')
        .send(event);
      expect(hook.status).toBe(200);
    }
    await drainJobs();

    const reports = await fakeDb.collection('detailedReports').where('assessmentId', '==', assessmentId).get();
    expect(reports.docs.length).toBe(1);
    const payments = await fakeDb.collection('payments').where('assessmentId', '==', assessmentId).get();
    const paidCount = payments.docs.filter((d) => (d.data() as { paymentStatus: string }).paymentStatus === 'paid').length;
    expect(paidCount).toBe(1);
  });

  it('fails payments whose amount does not match the order', async () => {
    const { user, assessmentId } = await seedReadyForPayment('buyer6@nautilus.test');
    const app = createApp();

    await authed(app, user.token).post(`/api/assessments/${assessmentId}/checkout`).send({ tier: 'detailed' });
    const payment = await getPayment(assessmentId);

    const event = stripeCompletedEvent({ paymentId: payment.id, amountTotal: 100 }); // $1 instead of $39
    const hook = await request(app)
      .post('/api/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('stripe-signature', 't=1,v1=test')
      .send(event);
    expect(hook.status).toBe(200); // ACKed, but rejected internally

    await drainJobs();
    const updated = await getPayment(assessmentId);
    expect(updated.paymentStatus).toBe('failed');
    expect(updated.failureReason).toBe('amount_mismatch');

    const assessment = await fakeDb.collection('assessments').doc(assessmentId).get();
    expect((assessment.data() as { status: string }).status).not.toBe('Paid');
  });

  it('supports simulated payments in development mode', async () => {
    const { user, assessmentId } = await seedReadyForPayment('buyer7@nautilus.test');
    const app = createApp();

    const checkout = await authed(app, user.token)
      .post(`/api/assessments/${assessmentId}/checkout`)
      .send({ tier: 'expert' });
    // Stripe IS configured in the test env, so mode is stripe; simulate still
    // works on pending payments for development testing.
    expect(checkout.status).toBe(201);
    const payment = await getPayment(assessmentId);

    const sim = await authed(app, user.token).post(`/api/payments/${payment.id}/simulate`);
    expect(sim.status).toBe(200);

    await drainJobs();
    const updated = await getPayment(assessmentId);
    expect(updated.paymentStatus).toBe('paid');

    const assessment = await fakeDb.collection('assessments').doc(assessmentId).get();
    expect((assessment.data() as { status: string }).status).toBe('Pending Human Review');
  });

  it('prevents simulating another users payment', async () => {
    const { user, assessmentId } = await seedReadyForPayment('buyer8@nautilus.test');
    const attacker = await createUser('attacker@nautilus.test');
    const app = createApp();

    await authed(app, user.token).post(`/api/assessments/${assessmentId}/checkout`).send({ tier: 'detailed' });
    const payment = await getPayment(assessmentId);

    const res = await authed(app, attacker.token).post(`/api/payments/${payment.id}/simulate`);
    expect(res.status).toBe(403);
  });

  it('prevents double payment for the same assessment', async () => {
    const { user, assessmentId } = await seedReadyForPayment('buyer9@nautilus.test');
    const app = createApp();

    await authed(app, user.token).post(`/api/assessments/${assessmentId}/checkout`).send({ tier: 'detailed' });
    const payment = await getPayment(assessmentId);
    await request(app)
      .post('/api/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('stripe-signature', 't=1,v1=test')
      .send(stripeCompletedEvent({ paymentId: payment.id, amountTotal: 3900 }));
    await drainJobs();

    const again = await authed(app, user.token)
      .post(`/api/assessments/${assessmentId}/checkout`)
      .send({ tier: 'detailed' });
    expect(again.status).toBe(409);
  });

  it('lists the callers own payments only', async () => {
    const { user, assessmentId } = await seedReadyForPayment('buyer10@nautilus.test');
    const other = await createUser('other@nautilus.test');
    const app = createApp();

    await authed(app, user.token).post(`/api/assessments/${assessmentId}/checkout`).send({ tier: 'detailed' });

    const mine = await authed(app, user.token).get('/api/payments/mine');
    expect(mine.body.payments.length).toBe(1);

    const theirs = await authed(app, other.token).get('/api/payments/mine');
    expect(theirs.body.payments.length).toBe(0);
  });
});