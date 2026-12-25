'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import type { PricingConfig, TierPricing } from '@nautilus/shared';
import { api } from '@/lib/api';
import { formatUsd } from '@/lib/format';
import { LoadingBlock } from './ui';

/** Display order of the tiers. Anything the API does not return is skipped, so
 *  the grid always mirrors the pricing config rather than a hardcoded list. */
const TIER_ORDER: (keyof PricingConfig['tiers'])[] = ['free', 'detailed', 'expert', 'executive'];

/**
 * Pricing tier cards.
 *
 * Layout is 2x2 from `md` and four across at `xl`. The type scale steps down at
 * `xl` (and the padding tightens) so the hero plus the cards still fit the
 * first viewport on the pricing page, where the block is vertically centered
 * inside `min-h-[calc(100vh-4rem)]`.
 */
export function PricingCards({ ctaHref = '/register', compact = false }: { ctaHref?: string; compact?: boolean }) {
  const [pricing, setPricing] = useState<PricingConfig | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .getPublic<{ pricing: PricingConfig }>('/api/pricing')
      .then((d) => setPricing(d.pricing))
      .catch((e) => setError(e.message));
  }, []);

  if (error) {
    return (
      <p className="text-sm text-red-600">
        Could not load pricing ({error}). Make sure the API is running.
      </p>
    );
  }
  if (!pricing) return <LoadingBlock label="Loading pricing…" />;

  const tiers = TIER_ORDER.map((key) => pricing.tiers[key]).filter((tier): tier is TierPricing => Boolean(tier));
  const bodyText = compact ? 'text-xs leading-snug' : 'text-[13px] leading-snug lg:text-sm xl:text-xs';

  return (
    <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-4 xl:gap-4">
      {tiers.map((tier) => {
        // The Executive tier is the flagship (human expert review included),
        // so it carries the "Most popular" badge rather than the entry tier.
        const featured = tier.tier === 'executive';
        return (
          <div
            key={tier.tier}
            className={`card relative flex flex-col ${compact ? 'p-4' : 'p-5 xl:p-4'} ${
              featured ? 'border-blue-600 shadow-card-lg ring-1 ring-blue-600' : ''
            }`}
          >
            {featured && (
              <span className="absolute -top-3 left-1/2 -translate-x-1/2 rounded-full bg-blue-600 px-3 py-1 text-xs font-semibold text-white">
                Most popular
              </span>
            )}
            <h3 className="text-base font-bold text-navy-900">{tier.name}</h3>
            <p className="mt-1.5 text-2xl font-bold text-navy-900">
              {tier.priceUsd === 0 ? 'Free' : formatUsd(tier.priceUsd)}
              {tier.priceUsd > 0 && <span className="text-sm font-medium text-slate-500"> / report</span>}
            </p>
            <p className={`mt-2 flex-1 ${bodyText}`}>{tier.description}</p>
            <ul className="mt-2 space-y-1 xl:space-y-0.5">
              {tier.features.map((f) => (
                <li key={f} className={`flex items-start gap-2 ${bodyText}`}>
                  <span className="mt-0.5 text-green-600">✓</span>
                  <span>{f}</span>
                </li>
              ))}
            </ul>
            <Link href={ctaHref} className={`mt-4 w-full xl:mt-3 ${featured ? 'btn-primary' : 'btn-secondary'}`}>
              {tier.tier === 'free' ? 'Start free assessment' : `Get ${tier.name}`}
            </Link>
          </div>
        );
      })}
    </div>
  );
}