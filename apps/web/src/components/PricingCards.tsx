'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import type { PricingConfig, TierPricing } from '@nautilus/shared';
import { api } from '@/lib/api';
import { formatUsd } from '@/lib/format';
import { LoadingBlock } from './ui';

const TIER_ORDER: ('free' | 'detailed' | 'expert')[] = ['free', 'detailed', 'expert'];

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

  return (
    <div className={`grid gap-6 ${compact ? 'md:grid-cols-3' : 'md:grid-cols-3'}`}>
      {TIER_ORDER.map((key) => {
        const tier: TierPricing = pricing.tiers[key];
        const featured = key === 'detailed';
        return (
          <div
            key={key}
            className={`card relative flex flex-col p-5 ${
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
            <p className="mt-2 flex-1 text-[13px] leading-snug text-slate-600 lg:text-sm">{tier.description}</p>
            <ul className="mt-2 space-y-1 lg:space-y-1.5">
              {tier.features.map((f) => (
                <li key={f} className="flex items-start gap-2 text-[13px] leading-snug text-slate-700 lg:text-sm">
                  <span className="mt-0.5 text-green-600">✓</span>
                  <span>{f}</span>
                </li>
              ))}
            </ul>
            <Link href={ctaHref} className={`mt-4 w-full ${featured ? 'btn-primary' : 'btn-secondary'}`}>
              {key === 'free' ? 'Start free assessment' : `Get ${tier.name}`}
            </Link>
          </div>
        );
      })}
    </div>
  );
}