import {
  DEFAULT_DETAILED_PRICE_USD,
  DEFAULT_EXECUTIVE_PRICE_USD,
  DEFAULT_EXPERT_PRICE_USD,
  type PricingConfig,
  type TierPricing,
} from '@nautilus/shared';
import { db } from '../lib/firebase';
import { nowIso } from '../utils/asyncHandler';

// ==============================================================================
// Pricing configuration. Stored in Firestore (config/pricing) and editable by
// administrators. Falls back to launch defaults when the document is absent,
// and any tier missing from a stored document is merged from the defaults so
// older documents stay compatible when new tiers ship.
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
          'The complete technical and financial assessment: target architecture, cost estimates, ROI scenarios and an implementation roadmap - reviewed by a human expert before delivery.',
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
      executive: {
        tier: 'executive',
        name: 'Executive Report',
        priceUsd: DEFAULT_EXECUTIVE_PRICE_USD,
        currency: 'usd',
        description:
          'The definitive answer for the decision maker: a clear go/no-go verdict and what it costs. Human expert review is included, so an experienced architect stands behind the verdict, not just the model. No jargon, one page.',
        features: [
          'Everything in Free Assessment',
          'One-page go/no-go verdict & bottom line',
          'Weight cards: feasibility, ROI, complexity, top risk',
          'Key findings with strength / watch / critical status',
          'Human expert review included: the verdict is signed off before delivery',
          'Top 3 risks & recommended next steps',
          'Downloadable PDF after expert sign-off',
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

/** Merge tiers missing from a stored document with the launch defaults. */
function withDefaultTiers(stored: PricingConfig): PricingConfig {
  const defaults = defaultPricing();
  const tiers: PricingConfig['tiers'] = {
    free: stored.tiers?.free ?? defaults.tiers.free,
    detailed: stored.tiers?.detailed ?? defaults.tiers.detailed,
    executive: stored.tiers?.executive ?? defaults.tiers.executive,
    expert: stored.tiers?.expert ?? defaults.tiers.expert,
  };
  return { ...stored, tiers };
}

export async function getPricing(): Promise<PricingConfig> {
  try {
    const snap = await db().collection('config').doc('pricing').get();
    if (snap.exists) {
      const data = snap.data() as PricingConfig;
      if (data?.tiers?.detailed && data?.tiers?.expert) return withDefaultTiers(data);
    }
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error('[pricing] Failed to load config, using defaults:', err);
  }
  return defaultPricing();
}

export async function updatePricing(
  detailedPriceUsd: number,
  executivePriceUsd: number,
  expertPriceUsd: number,
  actorId: string
): Promise<PricingConfig> {
  const current = await getPricing();
  const price = (tier: TierPricing, priceUsd: number): TierPricing => ({ ...tier, priceUsd });
  const updated: PricingConfig = {
    ...current,
    tiers: {
      ...current.tiers,
      detailed: price(current.tiers.detailed, detailedPriceUsd),
      executive: price(current.tiers.executive, executivePriceUsd),
      expert: price(current.tiers.expert, expertPriceUsd),
    },
    updatedAt: nowIso(),
    updatedBy: actorId,
  };
  await db().collection('config').doc('pricing').set(updated, { merge: false });
  return updated;
}