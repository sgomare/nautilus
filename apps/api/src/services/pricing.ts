import {
  DEFAULT_DETAILED_PRICE_USD,
  DEFAULT_EXPERT_PRICE_USD,
  type PricingConfig,
} from '@nautilus/shared';
import { db } from '../lib/firebase';
import { nowIso } from '../utils/asyncHandler';

// ==============================================================================
// Pricing configuration. Stored in Firestore (config/pricing) and editable by
// administrators. Falls back to launch defaults when the document is absent.
// ==============================================================================

export function defaultPricing(): PricingConfig {
  return {
    currency: 'usd',
    tiers: {
      free: {
        tier: 'free',
        name: 'Free Assessment',
        priceUsd: 0,
        currency: 'usd',
        description:
          'AI-powered preliminary analysis of your architecture diagram: feasibility, ROI potential, top risks and improvement opportunities.',
        features: [
          'Architecture diagram analysis',
          'Preliminary technical feasibility rating',
          'Preliminary ROI potential',
          'Top 3 risks & improvement opportunities',
          'Recommended next steps',
        ],
      },
      detailed: {
        tier: 'detailed',
        name: 'Detailed Report',
        priceUsd: DEFAULT_DETAILED_PRICE_USD,
        currency: 'usd',
        description:
          'The complete technical and financial assessment: target architecture, cost estimates, ROI scenarios and an implementation roadmap — reviewed by a human expert before delivery.',
        features: [
          'Everything in Free Assessment',
          'Component-by-component analysis',
          'Recommended target architecture',
          'Infrastructure & LLM cost estimates',
          'ROI analysis with conservative / moderate / optimistic scenarios',
          'Implementation roadmap & final recommendations',
          'Downloadable PDF after human review',
        ],
      },
      expert: {
        tier: 'expert',
        name: 'Expert-Reviewed Report',
        priceUsd: DEFAULT_EXPERT_PRICE_USD,
        currency: 'usd',
        description:
          'Everything in the Detailed Report, plus hands-on expert validation of the findings, refined financial assumptions and prioritized expert recommendations.',
        features: [
          'Everything in Detailed Report',
          'Human technical validation of every finding',
          'Refined financial assumptions',
          'Expert recommendations & prioritization',
          'Approved final PDF delivered to your inbox',
        ],
      },
    },
    updatedAt: nowIso(),
  };
}

export async function getPricing(): Promise<PricingConfig> {
  try {
    const snap = await db().collection('config').doc('pricing').get();
    if (snap.exists) {
      const data = snap.data() as PricingConfig;
      if (data?.tiers?.detailed && data?.tiers?.expert) return data;
    }
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error('[pricing] Failed to load config, using defaults:', err);
  }
  return defaultPricing();
}

export async function updatePricing(
  detailedPriceUsd: number,
  expertPriceUsd: number,
  actorId: string
): Promise<PricingConfig> {
  const current = await getPricing();
  const updated: PricingConfig = {
    ...current,
    tiers: {
      ...current.tiers,
      detailed: { ...current.tiers.detailed, priceUsd: detailedPriceUsd },
      expert: { ...current.tiers.expert, priceUsd: expertPriceUsd },
    },
    updatedAt: nowIso(),
    updatedBy: actorId,
  };
  await db().collection('config').doc('pricing').set(updated, { merge: false });
  return updated;
}