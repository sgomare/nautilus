'use client';

import { useState } from 'react';
import type { PricingConfig } from '@nautilus/shared';
import { DEFAULT_DETAILED_PRICE_USD, DEFAULT_EXECUTIVE_PRICE_USD, DEFAULT_EXPERT_PRICE_USD } from '@nautilus/shared';
import { api, ApiError } from '@/lib/api';
import { formatUsd } from '@/lib/format';
import { Alert, Spinner } from './ui';

/** Purchasable report tiers (the free tier is not part of this upsell). */
type PurchasableTier = 'detailed' | 'executive' | 'expert';

/** Report naming used in the post-purchase notice, per tier. */
const REPORT_LABEL: Record<PurchasableTier, string> = {
  detailed: 'detailed report',
  executive: 'executive report',
  expert: 'expert-reviewed report',
};

interface UpgradePanelProps {
  assessmentId: string;
  pricing: PricingConfig | null;
  onCompleted: () => void;
}

/**
 * "Unlock Your Architecture & ROI Assessment" upsell section shown on the
 * preliminary results page. Handles Stripe checkout redirect and dev-mode
 * simulated payments.
 */
export function UpgradePanel({ assessmentId, pricing, onCompleted }: UpgradePanelProps) {
  const [busyTier, setBusyTier] = useState<PurchasableTier | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function startCheckout(tier: PurchasableTier) {
    setBusyTier(tier);
    setError(null);
    setNotice(null);
    try {
      const res = await api.post<{
        checkoutUrl?: string;
        simulated?: boolean;
        paymentId?: string;
        mode?: string;
      }>(`/api/assessments/${assessmentId}/checkout`, { tier });

      if (res.mode === 'stripe' && res.checkoutUrl) {
        // Hand off to Stripe Checkout; the webhook (not the redirect) confirms payment.
        window.location.href = res.checkoutUrl;
        return;
      }

      if (res.simulated && res.paymentId) {
        setNotice('Development mode: Stripe is not configured. Completing simulated payment…');
        await api.post(`/api/payments/${res.paymentId}/simulate`);
        setNotice(`Simulated payment completed. Generating your ${REPORT_LABEL[tier]}…`);
        onCompleted();
        return;
      }

      throw new ApiError('Unexpected checkout response.', 500);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Checkout failed. Please try again.');
      setBusyTier(null);
    }
  }

  const detailedPrice = pricing?.tiers.detailed.priceUsd ?? DEFAULT_DETAILED_PRICE_USD;
  const executivePrice = pricing?.tiers.executive.priceUsd ?? DEFAULT_EXECUTIVE_PRICE_USD;
  const expertPrice = pricing?.tiers.expert.priceUsd ?? DEFAULT_EXPERT_PRICE_USD;
  const executiveDescription =
    pricing?.tiers.executive.description ?? 'A concise, decision-ready summary with weight cards and next steps';

  return (
    <section className="card overflow-hidden border-navy-200">
      <div className="bg-navy-900 px-6 py-5 text-white">
        <h2 className="text-lg font-bold">Unlock Your Architecture &amp; ROI Assessment</h2>
        <p className="mt-1 text-sm text-navy-100">
          Go beyond the preliminary snapshot with a full technical and financial assessment.
        </p>
      </div>
      <div className="grid gap-6 p-6 md:grid-cols-2">
        <div>
          <h3 className="text-sm font-bold uppercase tracking-wide text-slate-500">What you get</h3>
          <ul className="mt-3 space-y-2 text-sm text-slate-700">
            {[
              'Executive summary & component-by-component analysis',
              'Recommended target architecture with migration notes',
              'Infrastructure & LLM cost estimates (assumptions stated)',
              'ROI analysis: conservative, moderate & optimistic scenarios',
              'Implementation roadmap with phases and outcomes',
              'Security, compliance & risk mitigation plan',
              'Professional PDF, reviewed by a human expert before delivery',
            ].map((item) => (
              <li key={item} className="flex items-start gap-2">
                <span className="mt-0.5 text-green-600">✓</span>
                <span>{item}</span>
              </li>
            ))}
          </ul>
          <p className="mt-4 text-xs text-slate-500">
            Every paid report is reviewed by a human expert before it is delivered - you never receive an
            unreviewed AI output.
          </p>
        </div>

        <div className="space-y-4">
          {error && <Alert kind="error">{error}</Alert>}
          {notice && <Alert kind="info">{notice}</Alert>}

          <div className="rounded-xl border border-blue-200 bg-blue-50/60 p-4">
            <div className="flex items-center justify-between">
              <div>
                <p className="font-semibold text-navy-900">Detailed Report</p>
                <p className="text-xs text-slate-600">Full AI assessment + human review</p>
              </div>
              <p className="text-2xl font-bold text-navy-900">{formatUsd(detailedPrice)}</p>
            </div>
            <button
              onClick={() => void startCheckout('detailed')}
              disabled={busyTier !== null}
              className="btn-primary mt-3 w-full"
            >
              {busyTier === 'detailed' && <Spinner className="h-4 w-4" />}
              {busyTier === 'detailed' ? 'Redirecting…' : 'Get Detailed Report'}
            </button>
          </div>

          <div className="rounded-xl border border-slate-200 p-4">
            <div className="flex items-center justify-between">
              <div>
                <p className="font-semibold text-navy-900">Expert-Reviewed Report</p>
                <p className="text-xs text-slate-600">Detailed Report + hands-on expert validation &amp; refinement</p>
              </div>
              <p className="text-2xl font-bold text-navy-900">{formatUsd(expertPrice)}</p>
            </div>
            <button
              onClick={() => void startCheckout('expert')}
              disabled={busyTier !== null}
              className="btn-navy mt-3 w-full"
            >
              {busyTier === 'expert' && <Spinner className="h-4 w-4" />}
              {busyTier === 'expert' ? 'Redirecting…' : 'Get Expert-Reviewed Report'}
            </button>
          </div>

          <div className="rounded-xl border border-slate-200 p-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="font-semibold text-navy-900">Executive Report</p>
                {/* Config descriptions can run long; clamp so the option cards stay compact. */}
                <p className="line-clamp-2 text-xs text-slate-600">{executiveDescription}</p>
              </div>
              <p className="shrink-0 text-2xl font-bold text-navy-900">{formatUsd(executivePrice)}</p>
            </div>
            <button
              onClick={() => void startCheckout('executive')}
              disabled={busyTier !== null}
              className="btn-secondary mt-3 w-full"
            >
              {busyTier === 'executive' && <Spinner className="h-4 w-4" />}
              {busyTier === 'executive' ? 'Redirecting…' : 'Get Executive Report'}
            </button>
          </div>

          <p className="text-center text-xs text-slate-500">
            Secure checkout via Stripe. Payments are verified server-side before any report is generated.
          </p>
        </div>
      </div>
    </section>
  );
}