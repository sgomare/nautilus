'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import type { AdminOverviewStats, AssessmentStatus, AssessmentSummary, PricingConfig, UserProfile } from '@nautilus/shared';
import { ASSESSMENT_STATUSES } from '@nautilus/shared';
import { Shell } from '@/components/Shell';
import { Alert, LoadingBlock, StatCard, StatusBadge } from '@/components/ui';
import { useAuth, useIsStaff } from '@/lib/auth';
import { api, ApiError } from '@/lib/api';
import { formatShortDate, formatUsd } from '@/lib/format';

export default function AdminPage() {
  const { user, profile, loading } = useAuth();
  const isStaff = useIsStaff();
  const router = useRouter();

  const [overview, setOverview] = useState<AdminOverviewStats | null>(null);
  const [assessments, setAssessments] = useState<AssessmentSummary[] | null>(null);
  const [users, setUsers] = useState<UserProfile[] | null>(null);
  const [pricing, setPricing] = useState<PricingConfig | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [error, setError] = useState<string | null>(null);

  // Price editor state (administrators only)
  const [detailedPrice, setDetailedPrice] = useState('');
  const [executivePrice, setExecutivePrice] = useState('');
  const [expertPrice, setExpertPrice] = useState('');
  const [priceMsg, setPriceMsg] = useState<string | null>(null);
  const [priceError, setPriceError] = useState<string | null>(null);
  const [savingPrices, setSavingPrices] = useState(false);

  const isAdmin = profile?.role === 'administrator';

  useEffect(() => {
    if (!loading && !user) router.replace('/login');
  }, [user, loading, router]);

  useEffect(() => {
    if (!user || !isStaff) return;
    api
      .get<{ overview: AdminOverviewStats }>('/api/admin/overview')
      .then((d) => setOverview(d.overview))
      .catch((e) => setError(e instanceof ApiError ? e.message : 'Failed to load overview'));
    api
      .get<{ pricing: PricingConfig }>('/api/admin/pricing')
      .then((d) => {
        setPricing(d.pricing);
        setDetailedPrice(String(d.pricing.tiers.detailed.priceUsd));
        setExecutivePrice(String(d.pricing.tiers.executive.priceUsd));
        setExpertPrice(String(d.pricing.tiers.expert.priceUsd));
      })
      .catch(() => undefined);
    if (isAdmin) {
      api
        .get<{ users: UserProfile[] }>('/api/admin/users')
        .then((d) => setUsers(d.users))
        .catch(() => undefined);
    }
  }, [user, isStaff, isAdmin]);

  useEffect(() => {
    if (!user || !isStaff) return;
    const qs = statusFilter ? `?status=${encodeURIComponent(statusFilter)}` : '';
    api
      .get<{ assessments: AssessmentSummary[] }>(`/api/admin/assessments${qs}`)
      .then((d) => setAssessments(d.assessments))
      .catch((e) => setError(e instanceof ApiError ? e.message : 'Failed to load assessments'));
  }, [user, isStaff, statusFilter]);

  if (loading || !user) {
    return (
      <Shell>
        <div className="container-page py-16">
          <LoadingBlock />
        </div>
      </Shell>
    );
  }

  if (!isStaff) {
    return (
      <Shell>
        <div className="container-page max-w-2xl py-16">
          <Alert kind="error">
            You need an administrator or reviewer role to access this area.{' '}
            <Link href="/dashboard" className="link">
              Back to dashboard
            </Link>
          </Alert>
        </div>
      </Shell>
    );
  }

  async function savePricing() {
    setSavingPrices(true);
    setPriceMsg(null);
    setPriceError(null);
    try {
      const res = await api.put<{ pricing: PricingConfig }>('/api/admin/pricing', {
        detailedPriceUsd: Number(detailedPrice),
        executivePriceUsd: Number(executivePrice),
        expertPriceUsd: Number(expertPrice),
      });
      setPricing(res.pricing);
      setPriceMsg('Pricing updated.');
    } catch (e) {
      setPriceError(e instanceof ApiError ? e.message : 'Could not update pricing.');
    } finally {
      setSavingPrices(false);
    }
  }

  async function changeRole(uid: string, role: string) {
    try {
      await api.patch(`/api/admin/users/${uid}/role`, { role });
      setUsers((prev) => prev?.map((u) => (u.uid === uid ? { ...u, role: role as UserProfile['role'] } : u)) ?? null);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Role update failed');
    }
  }

  return (
    <Shell>
      <div className="container-page py-10">
        <h1 className="text-2xl font-bold text-navy-900">Admin dashboard</h1>
        <p className="mt-1 text-sm text-slate-500">Review queue, metrics and configuration.</p>

        {error && (
          <div className="mt-4">
            <Alert kind="error">{error}</Alert>
          </div>
        )}

        {/* Metrics */}
        <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard label="Customers" value={overview ? overview.totalCustomers : '-'} />
          <StatCard label="Assessments" value={overview ? overview.totalAssessments : '-'} hint={overview ? `${overview.freeAssessments} free · ${overview.paidAssessments} paid` : undefined} />
          <StatCard
            label="Revenue (paid)"
            value={overview ? formatUsd(overview.revenueUsd) : '-'}
            hint={overview ? `${overview.reportsDelivered} reports delivered` : undefined}
          />
          <StatCard label="Awaiting review" value={overview ? overview.reportsAwaitingReview : '-'} hint="Reports in the human review queue" />
        </div>

        <div className="mt-8 grid gap-8 lg:grid-cols-3">
          {/* Assessments table */}
          <div className="lg:col-span-2">
            <div className="card overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-6 py-4">
                <h2 className="section-title">Assessments</h2>
                <select className="input w-auto py-1.5 text-sm" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                  <option value="">All statuses</option>
                  {ASSESSMENT_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>
              {assessments === null ? (
                <LoadingBlock />
              ) : (
                <div className="overflow-x-auto">
                  <table className="min-w-full">
                    <thead className="border-b border-slate-200 bg-slate-50">
                      <tr>
                        <th className="th">Assessment</th>
                        <th className="th">Customer</th>
                        <th className="th">Status</th>
                        <th className="th">Review</th>
                        <th className="th">Payment</th>
                        <th className="th">Created</th>
                        <th className="th" />
                      </tr>
                    </thead>
                    <tbody>
                      {assessments.map((a) => (
                        <tr key={a.id} className="border-b border-slate-100 last:border-0 hover:bg-slate-50/60">
                          <td className="td font-medium text-navy-900">{a.title}</td>
                          <td className="td text-slate-500">{a.companyName ?? '-'}</td>
                          <td className="td">
                            <StatusBadge status={a.status as AssessmentStatus} />
                          </td>
                          <td className="td">
                            {a.detailedReviewStatus ? (
                              <span className="badge bg-purple-50 text-purple-700">{a.detailedReviewStatus.replace('_', ' ')}</span>
                            ) : (
                              <span className="text-xs text-slate-400">-</span>
                            )}
                          </td>
                          <td className="td">
                            {a.paymentStatus === 'paid' ? (
                              <span className="badge bg-teal-50 text-teal-700">Paid</span>
                            ) : (
                              <span className="text-xs text-slate-400">Free</span>
                            )}
                          </td>
                          <td className="td whitespace-nowrap text-slate-500">{formatShortDate(a.createdAt)}</td>
                          <td className="td text-right">
                            <Link href={`/admin/review?id=${a.id}`} className="btn-secondary btn-sm">
                              Review
                            </Link>
                          </td>
                        </tr>
                      ))}
                      {assessments.length === 0 && (
                        <tr>
                          <td className="td py-8 text-center text-slate-400" colSpan={7}>
                            No assessments found.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>

          {/* Side column: pricing + users */}
          <div className="space-y-8">
            <section className="card p-6">
              <h2 className="section-title">Pricing</h2>
              <div className="mt-4 space-y-4">
                <div>
                  <label className="label" htmlFor="dp">
                    Detailed report (USD)
                  </label>
                  <input
                    id="dp"
                    type="number"
                    min={1}
                    className="input"
                    value={detailedPrice}
                    onChange={(e) => setDetailedPrice(e.target.value)}
                    disabled={!isAdmin}
                  />
                </div>
                <div>
                  <label className="label" htmlFor="ep">
                    Executive report (USD)
                  </label>
                  <input
                    id="ep"
                    type="number"
                    min={1}
                    className="input"
                    value={executivePrice}
                    onChange={(e) => setExecutivePrice(e.target.value)}
                    disabled={!isAdmin}
                  />
                </div>
                <div>
                  <label className="label" htmlFor="xp">
                    Expert-reviewed report (USD)
                  </label>
                  <input
                    id="xp"
                    type="number"
                    min={1}
                    className="input"
                    value={expertPrice}
                    onChange={(e) => setExpertPrice(e.target.value)}
                    disabled={!isAdmin}
                  />
                </div>
                {priceMsg && <Alert kind="success">{priceMsg}</Alert>}
                {priceError && <Alert kind="error">{priceError}</Alert>}
                {isAdmin ? (
                  <button
                    onClick={() => void savePricing()}
                    disabled={savingPrices || !detailedPrice || !executivePrice || !expertPrice}
                    className="btn-primary w-full"
                  >
                    {savingPrices ? 'Saving…' : 'Save pricing'}
                  </button>
                ) : (
                  <p className="help">Only administrators can change pricing.</p>
                )}
              </div>
            </section>

            {isAdmin && (
              <section className="card p-6">
                <h2 className="section-title">Users</h2>
                {users === null ? (
                  <p className="mt-3 text-sm text-slate-500">Loading…</p>
                ) : (
                  <div className="mt-3 max-h-96 space-y-3 overflow-y-auto">
                    {users.map((u) => (
                      <div key={u.uid} className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 p-3">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-slate-800">{u.displayName}</p>
                          <p className="truncate text-xs text-slate-500">{u.email}</p>
                        </div>
                        <select
                          className="input w-auto py-1 text-xs"
                          value={u.role}
                          onChange={(e) => void changeRole(u.uid, e.target.value)}
                        >
                          <option value="customer">customer</option>
                          <option value="reviewer">reviewer</option>
                          <option value="administrator">administrator</option>
                        </select>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}
          </div>
        </div>
      </div>
    </Shell>
  );
}