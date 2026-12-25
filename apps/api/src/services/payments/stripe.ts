import Stripe from 'stripe';
import { env, features } from '../../config/env';
import type { Assessment, Payment } from '@nautilus/shared';

// ==============================================================================
// Stripe Checkout integration (server-side only).
// When STRIPE_SECRET_KEY is absent, the payments layer falls back to dev-only
// simulated payments (guarded by SIMULATE_PAYMENTS and blocked in production).
// ==============================================================================

let client: Stripe | null = null;

export function stripeClient(): Stripe | null {
  if (!features.stripeConfigured) return null;
  if (!client) {
    client = new Stripe(env.STRIPE_SECRET_KEY as string, {
      apiVersion: '2024-06-20' as Stripe.LatestApiVersion,
    });
  }
  return client;
}

export function constructWebhookEvent(rawBody: Buffer, signature: string): Stripe.Event {
  const stripe = stripeClient();
  if (!stripe) throw new Error('Stripe is not configured');
  if (!env.STRIPE_WEBHOOK_SECRET) throw new Error('Stripe webhook secret is not configured');
  return stripe.webhooks.constructEvent(rawBody, signature, env.STRIPE_WEBHOOK_SECRET);
}

export async function createCheckoutSession(args: {
  payment: Payment;
  assessment: Assessment;
  tierName: string;
  customerEmail: string;
}): Promise<{ sessionId: string; url: string }> {
  const stripe = stripeClient();
  if (!stripe) throw new Error('Stripe is not configured');

  const { payment, assessment, tierName, customerEmail } = args;
  const unitAmount = Math.round(payment.amount * 100);

  const session = await stripe.checkout.sessions.create({
    mode: 'payment',
    customer_email: customerEmail,
    client_reference_id: payment.userId,
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: payment.currency,
          unit_amount: unitAmount,
          product_data: {
            name: `Nautilus — ${tierName}`,
            description: `Detailed Architecture & ROI Report for "${assessment.title}"`,
          },
        },
      },
    ],
    success_url: `${env.PUBLIC_APP_URL}/assessment?id=${assessment.id}&checkout=success&payment=${payment.id}`,
    cancel_url: `${env.PUBLIC_APP_URL}/assessment?id=${assessment.id}&checkout=cancelled&payment=${payment.id}`,
    metadata: {
      paymentId: payment.id,
      assessmentId: assessment.id,
      userId: payment.userId,
      tier: payment.productTier,
    },
  });

  if (!session.url || !session.id) {
    throw new Error('Stripe did not return a checkout session URL');
  }
  return { sessionId: session.id, url: session.url };
}