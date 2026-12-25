'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import type { Assessment, PricingConfig, PreliminaryReport } from '@nautilus/shared';
import { IN_FLIGHT_STATUSES, REVIEW_STATUS_LABELS, type ReviewStatus } from '@nautilus/shared';
import { Shell } from '@/components/Shell';
import { Alert, LoadingBlock, Spinner, StatusBadge } from '@/components/ui';
import { ExecutiveViewer, type ExecutiveReportView } from '@/components/ExecutiveViewer';
import { UpgradePanel } from '@/components/UpgradePanel';
import { useAuth } from '@/lib/auth';
import { api, ApiError } from '@/lib/api';
import { formatShortDate } from '@/lib/format';

// ---------------------------------------------------------------------------
// Small presentational helpers
// ---------------------------------------------------------------------------

function RatingPill({ label, value }: { label: string; value: string }) {
  const color =
    value === 'High' || value === 'Cannot Determine'
      ? value === 'High'
        ? 'bg-green-50 text-green-700'
        : 'bg-slate-100 text-slate-600'
      : value === 'Medium'
        ? 'bg-amber-50 text-amber-700'
        : 'bg-red-50 text-red-700';
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</p>
      <span className={`badge mt-2 text-sm ${color}`}>{value}</span>
    </div>
  );
}

function List({ items }: { items: string[] }) {
  if (!items?.length) return null;
  return (
    <ul className="mt-2 space-y-1.5">
      {items.map((item, i) => (
        <li key={i} className="flex items-start gap-2 text-sm text-slate-700">
          <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-navy-400" />
          <span>{item}</span>
        </li>
      ))}
    </ul>
  );
}

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="card p-6">
      <h2 className="section-title mb-3">{title}</h2>
      {children}
    </section>
  );
}

function PreliminaryView({ preliminary }: { preliminary: PreliminaryReport }) {
  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2">
        <RatingPill label="Technical feasibility" value={preliminary.feasibilityRating} />
        <RatingPill label="ROI potential" value={preliminary.roiPotential} />
      </div>

      <Block title="Architecture Summary">
        <p className="whitespace-pre-wrap text-sm leading-relaxed text-slate-700">{preliminary.architectureSummary}</p>
        {preliminary.technologies?.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-2">
            {preliminary.technologies.map((t) => (
              <span key={t} className="badge bg-slate-100 text-slate-600">
                {t}
              </span>
            ))}
          </div>
        )}
      </Block>

      {preliminary.diagramObservations?.length > 0 && (
        <Block title="What we see in your diagram">
          <List items={preliminary.diagramObservations} />
        </Block>
      )}

      {preliminary.components?.length > 0 && (
        <Block title="Components">
          <div className="grid gap-3 md:grid-cols-2">
            {preliminary.components.map((c, i) => (
              <div key={i} className="rounded-lg border border-slate-200 p-3">
                <p className="text-sm font-bold text-navy-900">
                  {c.name} <span className="badge ml-1 bg-slate-100 text-slate-600">{c.type}</span>
                </p>
                <p className="mt-1 text-xs font-medium text-slate-500">{c.role}</p>
                <p className="mt-1 text-sm text-slate-600">{c.observations}</p>
              </div>
            ))}
          </div>
        </Block>
      )}

      <div className="grid gap-6 md:grid-cols-2">
        <Block title="Strengths">
          <List items={preliminary.strengths} />
        </Block>
        <Block title="Weaknesses">
          <List items={preliminary.weaknesses} />
        </Block>
      </div>

      {preliminary.aiOpportunities?.length > 0 && (
        <Block title="AI opportunities">
          <div className="grid gap-3 md:grid-cols-2">
            {preliminary.aiOpportunities.map((o, i) => (
              <div key={i} className="rounded-lg border border-slate-200 p-4">
                <h3 className="text-sm font-bold text-navy-900">{o.title}</h3>
                <p className="mt-1 text-sm text-slate-600">{o.description}</p>
                <div className="mt-2 flex flex-wrap gap-2 text-xs">
                  <span className="badge bg-indigo-50 text-indigo-700">Feasibility: {o.feasibility}</span>
                  <span className="badge bg-slate-100 text-slate-600">Complexity: {o.implementationComplexity}</span>
                </div>
              </div>
            ))}
          </div>
        </Block>
      )}

      {preliminary.topRisks?.length > 0 && (
        <Block title="Top risks">
          <div className="space-y-3">
            {preliminary.topRisks.map((r, i) => (
              <div key={i} className="rounded-lg border border-slate-200 p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-sm font-bold text-navy-900">{r.risk}</p>
                  <span className="badge bg-orange-50 text-orange-700">Impact: {r.impact}</span>
                  <span className="badge bg-slate-100 text-slate-600">Likelihood: {r.likelihood}</span>
                </div>
                <p className="mt-1 text-sm text-slate-600">
                  <span className="font-semibold">Mitigation: </span>
                  {r.mitigation}
                </p>
              </div>
            ))}
          </div>
        </Block>
      )}

      {preliminary.improvementOpportunities?.length > 0 && (
        <Block title="Improvement opportunities">
          <div className="space-y-3">
            {preliminary.improvementOpportunities.map((imp, i) => (
              <div key={i} className="rounded-lg border border-slate-200 p-3">
                <p className="text-sm font-bold text-navy-900">{imp.area}</p>
                <p className="mt-1 text-sm text-slate-700">{imp.recommendation}</p>
                <p className="mt-1 text-xs text-slate-500">Expected benefit: {imp.expectedBenefit}</p>
              </div>
            ))}
          </div>
        </Block>
      )}

      {preliminary.recommendedNextSteps?.length > 0 && (
        <Block title="Recommended next steps">
          <ol className="mt-1 space-y-2">
            {preliminary.recommendedNextSteps.map((step, i) => (
              <li key={i} className="flex items-start gap-3 text-sm text-slate-700">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-navy-900 text-[10px] font-bold text-white">
                  {i + 1}
                </span>
                <span>{step}</span>
              </li>
            ))}
          </ol>
        </Block>
      )}

      {(preliminary.assumptions?.length > 0 || preliminary.limitations?.length > 0) && (
        <Block title="Assumptions & limitations">
          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <p className="text-xs font-semibold uppercase text-slate-500">Assumptions</p>
              <List items={preliminary.assumptions} />
            </div>
            <div>
              <p className="text-xs font-semibold uppercase text-slate-500">Limitations</p>
              <List items={preliminary.limitations} />
            </div>
          </div>
        </Block>
      )}
    </div>
  );
}

type DetailedViewData = {
  id: string;
  reviewStatus: ReviewStatus;
  approvedAt?: string | null;
  deliveredAt?: string | null;
  contentHidden?: boolean;
  message?: string;
};

function DetailedStatusView({ detailed }: { detailed: DetailedViewData }) {
  const reviewStatus = detailed.reviewStatus;
  const hidden = Boolean(detailed.contentHidden);

  if (hidden) {
    const label = REVIEW_STATUS_LABELS[reviewStatus] ?? reviewStatus;
    return (
      <section className="card p-6">
        <h2 className="section-title mb-2">Detailed report</h2>
        <Alert kind="info">
          Your detailed report is being reviewed by a human expert (status: <strong>{label}</strong>). You will be
          emailed as soon as it is approved - and you can also view it here afterwards.
        </Alert>
      </section>
    );
  }
  return null;
}

/** Shown while an approved executive report is still in the review pipeline. */
function ExecutiveStatusView({ executive }: { executive: ExecutiveReportView }) {
  const label = REVIEW_STATUS_LABELS[executive.reviewStatus] ?? executive.reviewStatus;
  return (
    <section className="card p-6">
      <h2 className="section-title mb-2">Executive report</h2>
      <Alert kind="info">
        {executive.message ??
          `Your executive report is being reviewed by a human expert (status: ${label}). You will be emailed as soon as it is approved - and you can also view it here afterwards.`}
      </Alert>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

interface AssessmentDetailResponse {
  assessment: Assessment;
  preliminary: PreliminaryReport | null;
  detailed:
    | {
        id: string;
        reviewStatus: ReviewStatus;
        approvedAt?: string | null;
        deliveredAt?: string | null;
        contentHidden?: boolean;
        message?: string;
        rawResponse?: unknown;
      }
    | null;
  /** Executive report. `content` is only present once approved (staff always). */
  executive?: ExecutiveReportView | null;
}

function AssessmentContent({ id }: { id: string }) {
  const [data, setData] = useState<AssessmentDetailResponse | null>(null);
  const [pricing, setPricing] = useState<PricingConfig | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  const pollRef = useRef<number | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await api.get<AssessmentDetailResponse>(`/api/assessments/${id}`);
      setData(res);
      setError(null);
      return res;
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Failed to load assessment');
      return null;
    }
  }, [id]);

  useEffect(() => {
    void load();
    api
      .get<{ pricing: PricingConfig }>('/api/pricing')
      .then((d) => setPricing(d.pricing))
      .catch(() => undefined);
  }, [load]);

  // Poll while the assessment is in an in-flight state (AI running, payment
  // processing, etc.).
  useEffect(() => {
    if (!data) return;
    const status = data.assessment.status;
    if (!IN_FLIGHT_STATUSES.includes(status)) return;
    pollRef.current = window.setInterval(async () => {
      const next = await load();
      if (next && !IN_FLIGHT_STATUSES.includes(next.assessment.status) && pollRef.current) {
        window.clearInterval(pollRef.current);
        pollRef.current = null;
      }
    }, 4000);
    return () => {
      if (pollRef.current) window.clearInterval(pollRef.current);
    };
  }, [data?.assessment.status, data, load]);

  async function retry() {
    setRetrying(true);
    try {
      await api.post(`/api/assessments/${id}/analyze/retry`);
      await load();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Retry failed');
    } finally {
      setRetrying(false);
    }
  }

  if (error && !data) {
    return (
      <div className="container-page max-w-4xl py-10">
        <Alert kind="error">{error}</Alert>
        <Link href="/dashboard" className="btn-secondary mt-6">
          Back to dashboard
        </Link>
      </div>
    );
  }
  if (!data) {
    return (
      <div className="container-page max-w-4xl py-10">
        <LoadingBlock label="Loading assessment…" />
      </div>
    );
  }

  const { assessment, preliminary, detailed, executive } = data;
  const inFlight = IN_FLIGHT_STATUSES.includes(assessment.status);
  // The executive deliverable replaces the detailed report when it is visible.
  const executiveContent = executive?.content ?? null;
  const hasPaidReport = Boolean(detailed || executive);
  const reportNoun =
    assessment.status === 'Generating Executive Report' || assessment.purchasedTier === 'executive'
      ? 'executive report'
      : 'detailed report';

  return (
    <div className="container-page max-w-4xl py-10">
      <Link href="/dashboard" className="text-sm text-slate-500 hover:text-navy-900">
        ← Back to dashboard
      </Link>

      <div className="mt-3 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-navy-900">{assessment.title}</h1>
          <p className="mt-1 text-sm text-slate-500">
            Created {formatShortDate(assessment.createdAt)}
            {assessment.companyName ? ` · ${assessment.companyName}` : ''}
            {assessment.industry ? ` · ${assessment.industry}` : ''}
          </p>
        </div>
        <div className="flex flex-col items-start gap-2 sm:items-end">
          <StatusBadge status={assessment.status} />
          {hasPaidReport && (
            <Link href={`/report?id=${assessment.id}`} className="link text-sm">
              View report page →
            </Link>
          )}
        </div>
      </div>

      {assessment.status === 'Failed' && (
        <div className="mt-6">
          <Alert kind="error">
            <p className="font-semibold">Analysis failed.</p>
            <p className="mt-1">{assessment.lastError ?? 'Something went wrong during AI analysis.'}</p>
            <button onClick={() => void retry()} disabled={retrying} className="btn-secondary btn-sm mt-3">
              {retrying && <Spinner className="h-3 w-3" />}
              Retry analysis
            </button>
          </Alert>
        </div>
      )}

      {/* In-flight progress view */}
      {inFlight && (
        <section className="card mt-6 p-8 text-center">
          <Spinner className="mx-auto h-8 w-8" />
          <h2 className="mt-4 text-lg font-bold text-navy-900">
            {assessment.status === 'Analyzing' || assessment.status === 'Submitted'
              ? 'AI is analyzing your architecture…'
              : assessment.status === 'Paid'
                ? `Payment confirmed - preparing your ${reportNoun}…`
                : `Generating your ${reportNoun}…`}
          </h2>
          <p className="mx-auto mt-2 max-w-md text-sm text-slate-500">
            This usually takes under two minutes. This page updates automatically - feel free to keep it open.
          </p>
        </section>
      )}

      {/* Preliminary results */}
      {preliminary && !inFlight && (
        <div className="mt-6 space-y-6">
          <PreliminaryView preliminary={preliminary} />
        </div>
      )}

      {/* Paid report: an approved executive report takes precedence over the
          detailed deliverable, which the customer does not see inline here. */}
      {!inFlight && executiveContent && (
        <div className="mt-6">
          <ExecutiveViewer content={executiveContent} />
        </div>
      )}

      {!inFlight && !executiveContent && executive && (
        <div className="mt-6">
          <ExecutiveStatusView executive={executive} />
        </div>
      )}

      {!inFlight && !executive && detailed && (
        <div className="mt-6">
          <DetailedStatusView detailed={detailed} />
        </div>
      )}

      {/* Upgrade panel - shown when there is no paid report yet */}
      {!hasPaidReport && preliminary && !inFlight && (
        <div className="mt-8">
          <UpgradePanel assessmentId={assessment.id} pricing={pricing} onCompleted={() => void load()} />
        </div>
      )}

      {!preliminary && !inFlight && assessment.status !== 'Failed' && (
        <div className="mt-6">
          <Alert kind="info">No analysis results yet for this assessment.</Alert>
        </div>
      )}
    </div>
  );
}

function AssessmentPageInner() {
  const searchParams = useSearchParams();
  const id = searchParams.get('id');
  const { loading } = useAuth();

  if (loading) {
    return (
      <Shell>
        <div className="container-page py-16">
          <LoadingBlock />
        </div>
      </Shell>
    );
  }
  if (!id) {
    return (
      <Shell>
        <div className="container-page max-w-4xl py-16">
          <Alert kind="error">No assessment selected. Open an assessment from your dashboard.</Alert>
        </div>
      </Shell>
    );
  }

  return (
    <Shell>
      <AssessmentContent id={id} />
    </Shell>
  );
}

export default function AssessmentPage() {
  return (
    <Suspense
      fallback={
        <Shell>
          <div className="container-page py-16">
            <LoadingBlock />
          </div>
        </Shell>
      }
    >
      <AssessmentPageInner />
    </Suspense>
  );
}