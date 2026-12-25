'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import type { AssessmentSummary, PricingConfig } from '@nautilus/shared';
import { Shell } from '@/components/Shell';
import { EmptyState, LoadingBlock, StatCard } from '@/components/ui';
import { StatusBadge } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { api, ApiError } from '@/lib/api';
import { formatShortDate, formatUsd } from '@/lib/format';

export default function DashboardPage() {
  const { user, profile, loading } = useAuth();
  const router = useRouter();
  const [assessments, setAssessments] = useState<AssessmentSummary[] | null>(null);
  const [pricing, setPricing] = useState<PricingConfig | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!loading && !user) router.replace('/login');
  }, [user, loading, router]);

  useEffect(() => {
    if (!user) return;
    api
      .get<{ assessments: AssessmentSummary[] }>('/api/assessments')
      .then((d) => setAssessments(d.assessments))
      .catch((e) => setError(e instanceof ApiError ? e.message : 'Failed to load assessments'));
    api
      .get<{ pricing: PricingConfig }>('/api/pricing')
      .then((d) => setPricing(d.pricing))
      .catch(() => undefined);
  }, [user]);

  if (loading || !user) {
    return (
      <Shell>
        <div className="container-page py-16">
          <LoadingBlock label="Loading your dashboard…" />
        </div>
      </Shell>
    );
  }

  const list = assessments ?? [];
  const completed = list.filter((a) =>
    ['Preliminary Ready', 'Awaiting Payment', 'Paid', 'Generating Detailed Report', 'Generating Executive Report', 'Pending Human Review', 'Changes Requested', 'Approved', 'Delivered'].includes(a.status)
  ).length;
  const awaitingReview = list.filter(
    (a) =>
      ['pending', 'in_review'].includes(a.detailedReviewStatus ?? '') ||
      ['pending', 'in_review'].includes(a.executiveReviewStatus ?? '')
  ).length;
  const purchased = list.filter((a) => a.paymentStatus === 'paid').length;

  return (
    <Shell>
      {/* min-h keeps the site footer below the first screen (100vh minus the
          sticky h-16 nav) even when the list is short - otherwise its top edge
          peeks into the viewport and looks clipped. */}
      <div className="container-page min-h-[calc(100vh-4rem)] py-10">
        <div className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-2xl font-bold text-navy-900">
              Welcome back{profile?.displayName ? `, ${profile.displayName}` : ''} 👋
            </h1>
            <p className="mt-1 text-sm text-slate-500">
              Upload an architecture diagram to get your free AI-powered feasibility &amp; ROI assessment.
            </p>
          </div>
          <Link href="/new-assessment" className="btn-primary">
            + Create New Assessment
          </Link>
        </div>

        {error && (
          <div className="mb-6 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>
        )}

        <div className="mb-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard label="Total assessments" value={assessments ? list.length : '-'} />
          <StatCard label="Completed analyses" value={assessments ? completed : '-'} hint="Preliminary results or beyond" />
          <StatCard label="Awaiting review" value={assessments ? awaitingReview : '-'} hint="Your paid reports in human review" />
          <StatCard
            label="Purchased reports"
            value={assessments ? purchased : '-'}
            hint={
              pricing
                ? `Detailed: ${formatUsd(pricing.tiers.detailed.priceUsd)} · Executive: ${formatUsd(
                    pricing.tiers.executive.priceUsd
                  )} · Expert: ${formatUsd(pricing.tiers.expert.priceUsd)}`
                : undefined
            }
          />
        </div>

        <div className="card overflow-hidden">
          <div className="border-b border-slate-200 px-6 py-4">
            <h2 className="section-title">Recent assessments</h2>
          </div>

          {assessments === null ? (
            <LoadingBlock />
          ) : list.length === 0 ? (
            <div className="p-6">
              <EmptyState
                title="No assessments yet"
                description="Create your first assessment to receive a free AI-powered preliminary analysis of your architecture."
                action={
                  <Link href="/new-assessment" className="btn-primary mt-2">
                    Analyze My Architecture
                  </Link>
                }
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full">
                <thead className="border-b border-slate-200 bg-slate-50">
                  <tr>
                    <th className="th">Assessment</th>
                    <th className="th">Submitted</th>
                    <th className="th">AI status</th>
                    <th className="th">Payment</th>
                    <th className="th">Review</th>
                    <th className="th">Report</th>
                    <th className="th" />
                  </tr>
                </thead>
                <tbody>
                  {list.map((a) => (
                    <tr key={a.id} className="border-b border-slate-100 last:border-0 hover:bg-slate-50/60">
                      <td className="td">
                        <Link href={`/assessment?id=${a.id}`} className="font-medium text-navy-900 hover:text-blue-700">
                          {a.title}
                        </Link>
                        {a.companyName && <p className="text-xs text-slate-500">{a.companyName}</p>}
                        {a.hasExecutive && (
                          <span className="badge ml-2 bg-indigo-50 text-indigo-700">Executive report</span>
                        )}
                      </td>
                      <td className="td whitespace-nowrap text-slate-500">{formatShortDate(a.createdAt)}</td>
                      <td className="td">
                        <StatusBadge status={a.status} />
                      </td>
                      <td className="td">
                        {a.paymentStatus === 'paid' ? (
                          <span className="badge bg-teal-50 text-teal-700">Paid</span>
                        ) : a.purchasedTier ? (
                          <span className="badge bg-amber-50 text-amber-700">Pending</span>
                        ) : (
                          <span className="text-xs text-slate-400">Free tier</span>
                        )}
                      </td>
                      <td className="td">
                        <div className="flex flex-wrap gap-1">
                          {a.detailedReviewStatus && (
                            <span className="badge bg-purple-50 text-purple-700 capitalize">
                              {a.detailedReviewStatus.replace('_', ' ')}
                            </span>
                          )}
                          {a.hasExecutive && a.executiveReviewStatus && (
                            <span className="badge bg-indigo-50 text-indigo-700 capitalize">
                              Executive · {a.executiveReviewStatus.replace('_', ' ')}
                            </span>
                          )}
                          {!a.detailedReviewStatus && !a.executiveReviewStatus && (
                            <span className="text-xs text-slate-400">-</span>
                          )}
                        </div>
                      </td>
                      <td className="td">
                        {a.reportAvailable || a.hasExecutive ? (
                          <Link href={`/report?id=${a.id}`} className="link text-sm">
                            View report
                          </Link>
                        ) : (
                          <span className="text-xs text-slate-400">Not available</span>
                        )}
                      </td>
                      <td className="td text-right">
                        <Link href={`/assessment?id=${a.id}`} className="btn-secondary btn-sm">
                          Open
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </Shell>
  );
}