import { Router } from 'express';
import type Stripe from 'stripe';
import { checkoutSchema, type Payment } from '@nautilus/shared';
import { requireAuth } from '../middleware/auth';
import { validate } from '../middleware/validate';
import { sensitiveRateLimit } from '../middleware/rateLimit';
import { asyncHandler, nowIso } from '../utils/asyncHandler';
import { ApiError } from '../utils/errors';
import { db } from '../lib/firebase';
import { env, features } from '../config/env';
import { getPricing } from '../services/pricing';
import {
  assertCanAccess,
  getAssessment,
  runDetailedAnalysis,
  runExecutiveAnalysis,
  transitionAssessment,
} from '../services/assessments';
import { constructWebhookEvent, createCheckoutSession, stripeClient } from '../services/payments/stripe';
import { logAudit } from '../services/audit';
import { enqueueJob } from '../services/jobs';
import { sendEmail, templates } from '../services/email';
import { AUDIT_ACTIONS } from '@nautilus/shared';

const router = Router();

const SYSTEM_ACTOR = { uid: 'system', email: 'system', role: 'system' } as const;

async function getPayment(id: string): Promise<Payment> {
  const snap = await db().collection('payments').doc(id).get();
  if (!snap.exists) throw ApiError.notFound('Payment not found');
  return { id: snap.id, ...(snap.data() as Omit<Payment, 'id'>) };
}

async function markPaidAndTrigger(payment: Payment, opts: { simulated: boolean; paymentIntentId?: string | null }): Promise<void> {
  // Idempotency: only the pending → paid transition triggers downstream work.
  const paymentRef = db().collection('payments').doc(payment.id);
  let becamePaid = false;
  await db().runTransaction(async (tx) => {
    const snap = await tx.get(paymentRef);
    if (!snap.exists) return;
    const current = snap.data() as Payment;
    if (current.paymentStatus === 'paid') return;
    if (current.paymentStatus !== 'pending') {
      throw ApiError.conflict(`Payment is ${current.paymentStatus}; cannot mark as paid.`);
    }
    tx.update(paymentRef, {
      paymentStatus: 'paid',
      paidAt: nowIso(),
      updatedAt: nowIso(),
      stripePaymentIntentId: opts.paymentIntentId ?? current.stripePaymentIntentId ?? null,
      failureReason: null,
    });
    becamePaid = true;
  });

  if (!becamePaid) return;

  await logAudit({
    assessmentId: payment.assessmentId,
    actorId: SYSTEM_ACTOR.uid,
    actorRole: 'system',
    action: opts.simulated ? AUDIT_ACTIONS.PAYMENT_SIMULATED : AUDIT_ACTIONS.PAYMENT_PAID,
    metadata: { paymentId: payment.id, amount: payment.amount, tier: payment.productTier },
  });

  const assessment = await getAssessment(payment.assessmentId);
  if (assessment.status === 'Awaiting Payment' || assessment.status === 'Preliminary Ready') {
    await transitionAssessment(payment.assessmentId, 'Paid', SYSTEM_ACTOR, {
      extraUpdates: { purchasedTier: payment.productTier },
      metadata: { action: 'payment.paid', paymentId: payment.id },
    });
  } else if (assessment.status !== 'Paid') {
    // eslint-disable-next-line no-console
    console.warn(`[payments] Assessment ${payment.assessmentId} in unexpected status "${assessment.status}" after payment.`);
    await db()
      .collection('assessments')
      .doc(payment.assessmentId)
      .update({ purchasedTier: payment.productTier, updatedAt: nowIso() });
  }

  // Best-effort payment confirmation email.
  const pricing = await getPricing();
  const tierName =
    payment.productTier === 'expert'
      ? pricing.tiers.expert.name
      : payment.productTier === 'executive'
        ? pricing.tiers.executive.name
        : pricing.tiers.detailed.name;
  const userSnap = await db().collection('users').doc(payment.userId).get();
  const email = userSnap.exists ? (userSnap.data() as { email?: string }).email : undefined;
  if (email) {
    await sendEmail({
      ...templates.paymentConfirmed(
        assessment.title,
        assessment.id,
        tierName,
        `$${payment.amount} ${payment.currency.toUpperCase()}`
      ),
      to: email,
    });
  }

  // Trigger the paid AI workflow for the purchased tier (only from a verified
  // paid state). Executive purchases run the concise executive workflow; all
  // other tiers run the detailed workflow.
  if (assessment.status === 'Paid' || assessment.status === 'Awaiting Payment' || assessment.status === 'Preliminary Ready') {
    if (payment.productTier === 'executive') {
      enqueueJob(() => runExecutiveAnalysis(payment.assessmentId));
    } else {
      enqueueJob(() => runDetailedAnalysis(payment.assessmentId));
    }
  }
}

// ---------------------------------------------------------------------------
// POST /api/assessments/:id/checkout - start a paid order
// ---------------------------------------------------------------------------
router.post(
  '/assessments/:id/checkout',
  requireAuth,
  sensitiveRateLimit,
  validate(checkoutSchema),
  asyncHandler(async (req, res) => {
    const { tier } = req.validated as { tier: 'detailed' | 'executive' | 'expert' };
    const assessment = await getAssessment(req.params.id);
    assertCanAccess(req.user!, assessment);

    if (assessment.status === 'Paid' || assessment.status === 'Generating Detailed Report' || assessment.status === 'Generating Executive Report' || assessment.status === 'Pending Human Review' || assessment.status === 'Approved' || assessment.status === 'Delivered') {
      throw ApiError.conflict('This assessment has already been paid for.');
    }
    if (assessment.status !== 'Preliminary Ready' && assessment.status !== 'Awaiting Payment') {
      throw ApiError.conflict(`Checkout is not available while the assessment is "${assessment.status}". Complete the free assessment first.`);
    }

    const pricing = await getPricing();
    const tierConfig =
      tier === 'expert' ? pricing.tiers.expert : tier === 'executive' ? pricing.tiers.executive : pricing.tiers.detailed;

    // Supersede any stale pending payments for this assessment.
    const stale = await db()
      .collection('payments')
      .where('assessmentId', '==', assessment.id)
      .where('paymentStatus', '==', 'pending')
      .get();
    const batch = db().batch();
    stale.docs.forEach((d) =>
      batch.update(d.ref, { paymentStatus: 'failed', failureReason: 'superseded', updatedAt: nowIso() })
    );
    await batch.commit();

    const paymentRef = db().collection('payments').doc();
    const payment: Omit<Payment, 'id'> = {
      userId: req.user!.uid,
      assessmentId: assessment.id,
      amount: tierConfig.priceUsd,
      currency: 'usd',
      productTier: tier,
      stripeSessionId: null,
      stripePaymentIntentId: null,
      paymentStatus: 'pending',
      mode: features.stripeConfigured ? 'stripe' : 'simulated',
      createdAt: nowIso(),
      updatedAt: nowIso(),
      paidAt: null,
    };
    await paymentRef.set(payment);

    await logAudit({
      assessmentId: assessment.id,
      actorId: req.user!.uid,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: AUDIT_ACTIONS.CHECKOUT_CREATED,
      metadata: { paymentId: paymentRef.id, tier, amount: tierConfig.priceUsd },
    });

    // Move the assessment into the payment-pending state.
    if (assessment.status === 'Preliminary Ready') {
      await transitionAssessment(assessment.id, 'Awaiting Payment', req.user!, {
        metadata: { action: 'payment.checkout_started', paymentId: paymentRef.id },
      });
    }

    if (features.stripeConfigured) {
      const userSnap = await db().collection('users').doc(req.user!.uid).get();
      const customerEmail = (userSnap.data() as { email?: string })?.email ?? req.user!.email;
      const session = await createCheckoutSession({
        payment: { id: paymentRef.id, ...payment },
        assessment,
        tierName: tierConfig.name,
        customerEmail,
      });
      await paymentRef.update({ stripeSessionId: session.sessionId, updatedAt: nowIso() });
      res.status(201).json({ checkoutUrl: session.url, paymentId: paymentRef.id, mode: 'stripe' });
      return;
    }

    if (features.simulatePayments) {
      res.status(201).json({
        simulated: true,
        paymentId: paymentRef.id,
        mode: 'simulated',
        message:
          'Stripe is not configured. Use the simulated payment action to test the full paid-report workflow (development only).',
      });
      return;
    }

    throw ApiError.unavailable(
      'Online payments are not configured yet. Please contact support, or enable SIMULATE_PAYMENTS in development.'
    );
  })
);

// ---------------------------------------------------------------------------
// POST /api/payments/webhook - Stripe webhook (raw body; mounted before json)
// ---------------------------------------------------------------------------
router.post(
  '/payments/webhook',
  asyncHandler(async (req, res) => {
    const signature = req.headers['stripe-signature'];
    if (typeof signature !== 'string') {
      res.status(400).json({ error: { message: 'Missing stripe-signature header' } });
      return;
    }
    const rawBody: Buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.from(JSON.stringify(req.body ?? {}));

    let event: Stripe.Event;
    try {
      event = constructWebhookEvent(rawBody, signature);
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error('[webhook] Signature verification failed:', err);
      res.status(400).json({ error: { message: 'Webhook signature verification failed' } });
      return;
    }

    if (event.type === 'checkout.session.completed') {
      const session = event.data.object as Stripe.Checkout.Session;
      const paymentId = session.metadata?.paymentId;
      if (!paymentId) {
        // eslint-disable-next-line no-console
        console.warn('[webhook] checkout.session.completed without paymentId metadata');
        res.json({ received: true });
        return;
      }

      const payment = await getPayment(paymentId);

      // Backend-side payment verification: never trust the frontend.
      const expectedCents = Math.round(payment.amount * 100);
      if (session.currency !== payment.currency || session.amount_total !== expectedCents) {
        // eslint-disable-next-line no-console
        console.error(
          `[webhook] Amount/currency mismatch for payment ${payment.id}: session ${session.amount_total} ${session.currency} vs expected ${expectedCents} ${payment.currency}`
        );
        await db()
          .collection('payments')
          .doc(payment.id)
          .update({ paymentStatus: 'failed', failureReason: 'amount_mismatch', updatedAt: nowIso() });
        await logAudit({
          assessmentId: payment.assessmentId,
          actorId: SYSTEM_ACTOR.uid,
          actorRole: 'system',
          action: AUDIT_ACTIONS.PAYMENT_FAILED,
          metadata: { paymentId: payment.id, reason: 'amount_mismatch' },
        });
        res.json({ received: true });
        return;
      }

      await markPaidAndTrigger(payment, {
        simulated: false,
        paymentIntentId: typeof session.payment_intent === 'string' ? session.payment_intent : null,
      });
    } else if (event.type === 'checkout.session.expired') {
      const session = event.data.object as Stripe.Checkout.Session;
      const paymentId = session.metadata?.paymentId;
      if (paymentId) {
        const payment = await getPayment(paymentId).catch(() => null);
        if (payment && payment.paymentStatus === 'pending') {
          await db()
            .collection('payments')
            .doc(payment.id)
            .update({ paymentStatus: 'failed', failureReason: 'session_expired', updatedAt: nowIso() });
          await logAudit({
            assessmentId: payment.assessmentId,
            actorId: SYSTEM_ACTOR.uid,
            actorRole: 'system',
            action: AUDIT_ACTIONS.PAYMENT_FAILED,
            metadata: { paymentId: payment.id, reason: 'session_expired' },
          });
        }
      }
    }

    // Always ACK unknown/ignored events so Stripe stops retrying.
    res.json({ received: true });
  })
);

// ---------------------------------------------------------------------------
// POST /api/payments/:id/simulate - dev-only simulated payment (owner only)
// ---------------------------------------------------------------------------
router.post(
  '/payments/:id/simulate',
  requireAuth,
  asyncHandler(async (req, res) => {
    if (!features.simulatePayments) {
      throw ApiError.forbidden('Simulated payments are disabled. Configure STRIPE_SECRET_KEY for real payments.');
    }
    const payment = await getPayment(req.params.id);
    if (payment.userId !== req.user!.uid) {
      throw ApiError.forbidden('This payment does not belong to you');
    }
    if (payment.paymentStatus !== 'pending') {
      throw ApiError.conflict(`Payment is already "${payment.paymentStatus}".`);
    }
    await markPaidAndTrigger(payment, { simulated: true });
    res.json({ paid: true, simulated: true });
  })
);

// ---------------------------------------------------------------------------
// GET /api/payments/mine - the caller's payment history
// ---------------------------------------------------------------------------
router.get(
  '/payments/mine',
  requireAuth,
  asyncHandler(async (req, res) => {
    const snap = await db()
      .collection('payments')
      .where('userId', '==', req.user!.uid)
      .orderBy('createdAt', 'desc')
      .limit(100)
      .get();
    res.json({ payments: snap.docs.map((d) => ({ id: d.id, ...d.data() })) });
  })
);

export default router;