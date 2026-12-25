'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import type {
  Assessment,
  AuditLog,
  DetailedReport,
  ExecutiveReport,
  ExecutiveReportContent,
  Payment,
  PreliminaryReport,
  ReviewComment,
  UserProfile,
} from '@nautilus/shared';
import { REVIEW_STATUS_LABELS } from '@nautilus/shared';
import { Shell } from '@/components/Shell';
import { Alert, LoadingBlock, Spinner, StatusBadge } from '@/components/ui';
import { ExecutiveViewer } from '@/components/ExecutiveViewer';
import { ReportViewer } from '@/components/ReportViewer';
import { useAuth, useIsStaff } from '@/lib/auth';
import { api, ApiError } from '@/lib/api';
import type { StorageDriver } from '@/lib/config';
import { formatMoney, formatShortDate } from '@/lib/format';

interface AdminBundle {
  assessment: Assessment;
  user: UserProfile | null;
  preliminaryReports: PreliminaryReport[];
  detailedReports: (Omit<DetailedReport, 'id'> & { id: string; rawResponse?: unknown })[];
  /** Optional so the page keeps working against an API that has not shipped it yet. */
  executiveReports?: (Omit<ExecutiveReport, 'id'> & { id: string; rawResponse?: unknown })[];
  payments: (Omit<Payment, 'id'> & { id: string })[];
  timeline: (Omit<AuditLog, 'logId'> & { logId: string })[];
}

/** Merge reviewer edits over AI content - mirrors the backend effectiveContent(). */
function effectiveContent(report: { aiGeneratedContent: DetailedReport['aiGeneratedContent']; reviewerEditedContent?: Partial<DetailedReport['aiGeneratedContent']> | null }): DetailedReport['aiGeneratedContent'] {
  return { ...report.aiGeneratedContent, ...(report.reviewerEditedContent ?? {}) };
}

/** Same merge for the executive report (its AI content lives in `content`). */
function effectiveExecutiveContent(
  report: { content: ExecutiveReportContent; reviewerEditedContent?: Partial<ExecutiveReportContent> | null }
): ExecutiveReportContent {
  return { ...report.content, ...(report.reviewerEditedContent ?? {}) };
}

function ReviewContent({ id }: { id: string }) {
  const { user, profile } = useAuth();
  const isStaff = useIsStaff();

  const [bundle, setBundle] = useState<AdminBundle | null>(null);
  const [fileUrl, setFileUrl] = useState<string | null>(null);
  const [fileDriver, setFileDriver] = useState<StorageDriver | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null); // action key
  const [notice, setNotice] = useState<string | null>(null);

  // Editable fields (executive summary, architecture analysis, recommendations,
  // assumptions, reviewer notes) - the fields the backend edit endpoint accepts.
  const [executiveSummary, setExecutiveSummary] = useState('');
  const [architectureAnalysis, setArchitectureAnalysis] = useState('');
  const [finalRecommendations, setFinalRecommendations] = useState('');
  const [assumptions, setAssumptions] = useState('');
  const [reviewerNotes, setReviewerNotes] = useState('');
  const [comment, setComment] = useState('');
  const [changeMessage, setChangeMessage] = useState('');
  const [dirty, setDirty] = useState(false);

  // Executive report editor (headline, summary, recommended next steps).
  const [execHeadline, setExecHeadline] = useState('');
  const [execSummary, setExecSummary] = useState('');
  const [execNextSteps, setExecNextSteps] = useState('');
  const [execReviewerNotes, setExecReviewerNotes] = useState('');
  const [execComment, setExecComment] = useState('');
  const [execChangeMessage, setExecChangeMessage] = useState('');

  const isAdmin = profile?.role === 'administrator';

  const load = useCallback(async () => {
    try {
      const res = await api.get<AdminBundle>(`/api/admin/assessments/${id}`);
      setBundle(res);
      setError(null);
      return res;
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Failed to load review bundle');
      return null;
    }
  }, [id]);

  // Load the latest pending report into the editor.
  useEffect(() => {
    void load().then((b) => {
      if (!b) return;
      const latest = b.detailedReports[0];
      if (latest) {
        const content = effectiveContent(latest);
        setExecutiveSummary(content.executiveSummary ?? '');
        setArchitectureAnalysis(content.architectureAnalysis ?? '');
        setFinalRecommendations((content.finalRecommendations ?? []).join('\n'));
        setAssumptions((content.assumptions ?? []).join('\n'));
        setReviewerNotes(latest.reviewerNotes ?? '');
        setDirty(false);
      }
      const executiveReport = b.executiveReports?.[0];
      if (executiveReport) {
        const execContent = effectiveExecutiveContent(executiveReport);
        setExecHeadline(execContent.headline ?? '');
        setExecSummary(execContent.summary ?? '');
        setExecNextSteps((execContent.recommendedNextSteps ?? []).join('\n'));
        setExecReviewerNotes(executiveReport.reviewerNotes ?? '');
      }
    });
  }, [load]);

  // Diagram URL: with the Firebase driver the API hands out a signed URL
  // (10-minute expiry); with the local driver it returns url === null and the
  // raw bytes must be fetched through the authenticated API endpoint instead.
  useEffect(() => {
    if (!bundle?.assessment.file) return;
    let cancelled = false;
    let objectUrl: string | null = null;

    (async () => {
      try {
        const d = await api.get<{ url: string | null; driver: StorageDriver }>(
          `/api/admin/assessments/${id}/file-url`
        );
        if (cancelled) return;
        if (d.url && d.driver !== 'local') {
          setFileUrl(d.url);
          setFileDriver('firebase');
          return;
        }
        // Local driver: stream the raw bytes with the auth header and display
        // them via an object URL.
        const blob = await api.downloadRaw(`/api/assessments/${id}/file`);
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setFileUrl(objectUrl);
        setFileDriver('local');
      } catch {
        if (!cancelled) {
          setFileUrl(null);
          setFileDriver(null);
        }
      }
    })();

    return () => {
      cancelled = true;
      // Revoke the object URL when the diagram changes or we unmount.
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      setFileUrl(null);
      setFileDriver(null);
    };
  }, [bundle?.assessment.file, id]);

  const latestReport = bundle?.detailedReports[0] ?? null;
  const latestExecutive = bundle?.executiveReports?.[0] ?? null;

  async function run(action: string, fn: () => Promise<void>) {
    setBusy(action);
    setNotice(null);
    setError(null);
    try {
      await fn();
      await load();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : `${action} failed`);
    } finally {
      setBusy(null);
    }
  }

  async function saveEdits() {
    if (!latestReport) return;
    await run('save', async () => {
      const content: Record<string, unknown> = {};
      if (executiveSummary !== effectiveContent(latestReport).executiveSummary) content.executiveSummary = executiveSummary;
      if (architectureAnalysis !== effectiveContent(latestReport).architectureAnalysis) content.architectureAnalysis = architectureAnalysis;
      const recs = finalRecommendations.split('\n').map((s) => s.trim()).filter(Boolean);
      if (JSON.stringify(recs) !== JSON.stringify(effectiveContent(latestReport).finalRecommendations ?? [])) content.finalRecommendations = recs;
      const asm = assumptions.split('\n').map((s) => s.trim()).filter(Boolean);
      if (JSON.stringify(asm) !== JSON.stringify(effectiveContent(latestReport).assumptions ?? [])) content.assumptions = asm;
      await api.patch(`/api/admin/reports/${latestReport.id}`, {
        content: Object.keys(content).length ? content : undefined,
        reviewerNotes,
        comment: comment.trim() || undefined,
      });
      setComment('');
      setNotice('Saved. The report moved into review.');
      setDirty(false);
    });
  }

  async function approve() {
    if (!latestReport) return;
    if (!window.confirm('Approve this report? This generates the final PDF and emails it to the customer.')) return;
    await run('approve', async () => {
      const res = await api.post<{ approved: boolean; delivered: boolean }>(`/api/admin/reports/${latestReport.id}/approve`);
      setNotice(res.delivered ? 'Approved and delivered to the customer.' : 'Approved. Delivery email could not be sent - use "Send report".');
    });
  }

  async function requestChanges() {
    if (!latestReport || !changeMessage.trim()) return;
    await run('changes', async () => {
      await api.post(`/api/admin/reports/${latestReport.id}/request-changes`, { message: changeMessage.trim() });
      setChangeMessage('');
      setNotice('Changes requested - the customer was emailed.');
    });
  }

  async function resume() {
    if (!latestReport) return;
    await run('resume', async () => {
      await api.post(`/api/admin/reports/${latestReport.id}/resume`);
      setNotice('Review resumed.');
    });
  }

  async function sendReport() {
    if (!latestReport) return;
    await run('send', async () => {
      await api.post(`/api/admin/reports/${latestReport.id}/send`);
      setNotice('Report email sent.');
    });
  }

  /** Generate a PDF preview from current content and open it in a new tab. */
  async function openPdfPreview(apiPath: string) {
    setBusy('preview');
    try {
      const { firebaseAuth } = await import('@/lib/firebase');
      const idToken = firebaseAuth?.currentUser ? await firebaseAuth.currentUser.getIdToken() : null;
      const res = await fetch(
        `${(process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:8080').replace(/\/$/, '')}/api/admin/${apiPath}`,
        { headers: idToken ? { Authorization: `Bearer ${idToken}` } : {} }
      );
      if (!res.ok) throw new ApiError('Preview generation failed', res.status);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      window.open(url, '_blank');
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Preview failed');
    } finally {
      setBusy(null);
    }
  }

  function previewPdf() {
    if (!latestReport) return;
    void openPdfPreview(`reports/${latestReport.id}/pdf/preview`);
  }

  function previewExecutivePdf() {
    if (!latestExecutive) return;
    void openPdfPreview(`executive-reports/${latestExecutive.id}/pdf/preview`);
  }

  // ---------------------------------------------------------------------------
  // Executive report actions - the same lifecycle as the detailed report, on
  // the mirrored /api/admin/executive-reports endpoints.
  // ---------------------------------------------------------------------------

  async function saveExecutiveEdits() {
    if (!latestExecutive) return;
    await run('exec-save', async () => {
      const current = effectiveExecutiveContent(latestExecutive);
      const content: Record<string, unknown> = {};
      if (execHeadline !== current.headline) content.headline = execHeadline;
      if (execSummary !== current.summary) content.summary = execSummary;
      const steps = execNextSteps.split('\n').map((s) => s.trim()).filter(Boolean);
      if (JSON.stringify(steps) !== JSON.stringify(current.recommendedNextSteps ?? [])) content.recommendedNextSteps = steps;
      await api.patch(`/api/admin/executive-reports/${latestExecutive.id}`, {
        content: Object.keys(content).length ? content : undefined,
        reviewerNotes: execReviewerNotes,
        comment: execComment.trim() || undefined,
      });
      setExecComment('');
      setNotice('Executive report saved.');
    });
  }

  async function approveExecutive() {
    if (!latestExecutive) return;
    if (!window.confirm('Approve this executive report? This generates the final PDF and emails it to the customer.')) return;
    await run('exec-approve', async () => {
      const res = await api.post<{ approved: boolean; delivered: boolean }>(
        `/api/admin/executive-reports/${latestExecutive.id}/approve`
      );
      setNotice(
        res.delivered
          ? 'Executive report approved and delivered to the customer.'
          : 'Approved. Delivery email could not be sent - use "Send report".'
      );
    });
  }

  async function requestExecutiveChanges() {
    if (!latestExecutive || !execChangeMessage.trim()) return;
    await run('exec-changes', async () => {
      await api.post(`/api/admin/executive-reports/${latestExecutive.id}/request-changes`, {
        message: execChangeMessage.trim(),
      });
      setExecChangeMessage('');
      setNotice('Changes requested on the executive report - the customer was emailed.');
    });
  }

  async function resumeExecutive() {
    if (!latestExecutive) return;
    await run('exec-resume', async () => {
      await api.post(`/api/admin/executive-reports/${latestExecutive.id}/resume`);
      setNotice('Executive review resumed.');
    });
  }

  async function sendExecutiveReport() {
    if (!latestExecutive) return;
    await run('exec-send', async () => {
      await api.post(`/api/admin/executive-reports/${latestExecutive.id}/send`);
      setNotice('Executive report email sent.');
    });
  }

  async function regenerate(workflow: 'preliminary' | 'detailed' | 'executive') {
    const replaces =
      workflow === 'detailed'
        ? 'This replaces the current detailed report draft.'
        : workflow === 'executive'
          ? 'This replaces the current executive report draft.'
          : '';
    if (!window.confirm(`Re-run the ${workflow} AI workflow? ${replaces}`)) return;
    await run('regen', async () => {
      await api.post(`/api/admin/assessments/${id}/regenerate`, { reportType: workflow });
      setNotice(`Regeneration queued (${workflow}).`);
    });
  }

  if (!isStaff) {
    return (
      <div className="container-page max-w-2xl py-16">
        <Alert kind="error">Reviewer or administrator access required.</Alert>
      </div>
    );
  }
  if (error && !bundle) {
    return (
      <div className="container-page max-w-4xl py-16">
        <Alert kind="error">{error}</Alert>
        <Link href="/admin" className="btn-secondary mt-6">
          Back to admin
        </Link>
      </div>
    );
  }
  if (!bundle) {
    return (
      <div className="container-page max-w-4xl py-16">
        <LoadingBlock label="Loading review bundle…" />
      </div>
    );
  }

  const { assessment, user: customer, preliminaryReports, detailedReports, payments, timeline } = bundle;
  const executiveReports = bundle.executiveReports ?? [];

  return (
    <div className="container-page max-w-6xl py-10">
      <Link href="/admin" className="text-sm text-slate-500 hover:text-navy-900">
        ← Back to admin
      </Link>

      <div className="mt-3 flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-navy-900">{assessment.title}</h1>
          <p className="mt-1 text-sm text-slate-500">
            {customer ? `${customer.displayName} · ${customer.email}` : 'Unknown customer'} · Created{' '}
            {formatShortDate(assessment.createdAt)}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge status={assessment.status} />
          {latestReport && (
            <span className="badge bg-purple-50 text-purple-700">
              Review: {REVIEW_STATUS_LABELS[latestReport.reviewStatus] ?? latestReport.reviewStatus}
            </span>
          )}
          {latestExecutive && (
            <span className="badge bg-indigo-50 text-indigo-700">
              Executive: {REVIEW_STATUS_LABELS[latestExecutive.reviewStatus] ?? latestExecutive.reviewStatus}
            </span>
          )}
        </div>
      </div>

      {error && (
        <div className="mt-4">
          <Alert kind="error">{error}</Alert>
        </div>
      )}
      {notice && (
        <div className="mt-4">
          <Alert kind="success">{notice}</Alert>
        </div>
      )}

      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        {/* Left column: diagram + context */}
        <div className="space-y-6">
          <section className="card p-5">
            <h2 className="section-title mb-3">Architecture diagram</h2>
            {fileUrl ? (
              assessment.file?.contentType === 'application/pdf' ? (
                // Signed URL (firebase) or an object URL over the API's raw
                // bytes (local) - both open in a new tab.
                <a href={fileUrl} target="_blank" rel="noreferrer" className="btn-secondary w-full">
                  Open PDF diagram
                </a>
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={fileUrl} alt="Architecture diagram" className="w-full rounded-lg border border-slate-200" />
              )
            ) : assessment.file ? (
              <p className="text-sm text-slate-500">
                Diagram attached ({assessment.file.originalName}) - could not load the diagram.
              </p>
            ) : (
              <p className="text-sm text-slate-500">No diagram attached.</p>
            )}
            {assessment.file && (
              <p className="mt-2 text-xs text-slate-400">
                {assessment.file.originalName} · {Math.round(assessment.file.sizeBytes / 1024)} KB
                {fileDriver === 'firebase' ? ' · signed link expires in 10 min' : ''}
              </p>
            )}
          </section>

          <section className="card p-5">
            <h2 className="section-title mb-3">Business context</h2>
            <dl className="space-y-2 text-sm">
              {[
                ['Company', assessment.companyName],
                ['Industry', assessment.industry],
                ['Cloud provider', assessment.cloudProvider],
                ['Objective', assessment.businessObjective],
                ['Architecture notes', assessment.architectureDescription],
                [
                  'Infrastructure cost (monthly)',
                  assessment.infrastructureCost != null ? formatMoney({ min: assessment.infrastructureCost, max: assessment.infrastructureCost, currency: 'USD', basis: 'verified' }) : undefined,
                ],
                ['Workload', assessment.expectedWorkload],
                ['Challenges', assessment.challenges],
                ['Expected outcomes', assessment.expectedOutcomes],
              ]
                .filter(([, v]) => v)
                .map(([k, v]) => (
                  <div key={k as string}>
                    <dt className="text-xs font-semibold uppercase text-slate-500">{k}</dt>
                    <dd className="whitespace-pre-wrap text-slate-700">{v}</dd>
                  </div>
                ))}
            </dl>
          </section>

          <section className="card p-5">
            <h2 className="section-title mb-3">Payments</h2>
            {payments.length === 0 ? (
              <p className="text-sm text-slate-500">No payment records (free assessment).</p>
            ) : (
              <ul className="space-y-2 text-sm">
                {payments.map((p) => (
                  <li key={p.id} className="rounded-lg border border-slate-200 p-3">
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-navy-900">
                        {p.productTier} · ${p.amount} {p.currency.toUpperCase()}
                      </span>
                      <span
                        className={`badge ${
                          p.paymentStatus === 'paid'
                            ? 'bg-teal-50 text-teal-700'
                            : p.paymentStatus === 'failed'
                              ? 'bg-red-50 text-red-700'
                              : 'bg-amber-50 text-amber-700'
                        }`}
                      >
                        {p.paymentStatus}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-slate-500">
                      Mode: {p.mode} · {formatShortDate(p.createdAt)}
                      {p.paidAt ? ` · paid ${formatShortDate(p.paidAt)}` : ''}
                      {p.failureReason ? ` · ${p.failureReason}` : ''}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        {/* Middle column: report editor */}
        <div className="space-y-6 lg:col-span-2">
          {detailedReports.length === 0 ? (
            <section className="card p-6">
              <h2 className="section-title">Detailed report</h2>
              <p className="mt-2 text-sm text-slate-500">
                No detailed report has been generated yet. It is generated automatically after payment is verified, or
                you can trigger it manually below.
              </p>
              <div className="mt-4 flex flex-wrap gap-3">
                <button onClick={() => void regenerate('detailed')} disabled={busy === 'regen'} className="btn-secondary btn-sm">
                  {busy === 'regen' && <Spinner className="h-3 w-3" />} Generate detailed report
                </button>
                <button onClick={() => void regenerate('preliminary')} disabled={busy === 'regen' || !assessment.file} className="btn-secondary btn-sm">
                  Re-run preliminary analysis
                </button>
              </div>
            </section>
          ) : (
            latestReport && (
              <section className="card p-6">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 className="section-title">Report editor</h2>
                  <div className="flex flex-wrap gap-2">
                    <button onClick={() => void previewPdf()} disabled={busy === 'preview'} className="btn-secondary btn-sm">
                      {busy === 'preview' && <Spinner className="h-3 w-3" />} Preview PDF
                    </button>
                    {latestReport.reviewStatus === 'changes_requested' ? (
                      <button onClick={() => void resume()} disabled={busy === 'resume'} className="btn-secondary btn-sm">
                        Resume review
                      </button>
                    ) : latestReport.reviewStatus !== 'approved' ? (
                      <button onClick={() => void approve()} disabled={busy === 'approve'} className="btn-primary btn-sm">
                        {busy === 'approve' && <Spinner className="h-3 w-3" />} Approve &amp; deliver
                      </button>
                    ) : (
                      <button onClick={() => void sendReport()} disabled={busy === 'send'} className="btn-primary btn-sm">
                        {busy === 'send' && <Spinner className="h-3 w-3" />} Send report
                      </button>
                    )}
                  </div>
                </div>

                {latestReport.reviewStatus === 'approved' && (
                  <div className="mt-4">
                    <Alert kind="success">
                      Approved {latestReport.approvedAt ? formatShortDate(latestReport.approvedAt) : ''}
                      {latestReport.deliveredAt ? ` · delivered ${formatShortDate(latestReport.deliveredAt)}` : ' · not yet delivered'}
                    </Alert>
                  </div>
                )}

                {/* Editable fields */}
                <div className="mt-5 space-y-5">
                  <div>
                    <label className="label" htmlFor="exec">
                      Executive summary
                    </label>
                    <textarea
                      id="exec"
                      className="input min-h-[140px] font-mono text-xs"
                      value={executiveSummary}
                      onChange={(e) => {
                        setExecutiveSummary(e.target.value);
                        setDirty(true);
                      }}
                    />
                  </div>
                  <div>
                    <label className="label" htmlFor="arch">
                      Architecture analysis
                    </label>
                    <textarea
                      id="arch"
                      className="input min-h-[140px] font-mono text-xs"
                      value={architectureAnalysis}
                      onChange={(e) => {
                        setArchitectureAnalysis(e.target.value);
                        setDirty(true);
                      }}
                    />
                  </div>
                  <div>
                    <label className="label" htmlFor="recs">
                      Final recommendations (one per line)
                    </label>
                    <textarea
                      id="recs"
                      className="input min-h-[110px] font-mono text-xs"
                      value={finalRecommendations}
                      onChange={(e) => {
                        setFinalRecommendations(e.target.value);
                        setDirty(true);
                      }}
                    />
                  </div>
                  <div>
                    <label className="label" htmlFor="asm">
                      Assumptions (one per line)
                    </label>
                    <textarea
                      id="asm"
                      className="input min-h-[110px] font-mono text-xs"
                      value={assumptions}
                      onChange={(e) => {
                        setAssumptions(e.target.value);
                        setDirty(true);
                      }}
                    />
                  </div>
                  <div>
                    <label className="label" htmlFor="notes">
                      Reviewer notes (internal)
                    </label>
                    <textarea
                      id="notes"
                      className="input min-h-[70px]"
                      value={reviewerNotes}
                      onChange={(e) => {
                        setReviewerNotes(e.target.value);
                        setDirty(true);
                      }}
                    />
                  </div>

                  <div className="flex flex-wrap items-end gap-3">
                    <div className="min-w-[240px] flex-1">
                      <label className="label" htmlFor="comment">
                        Add a review comment (optional)
                      </label>
                      <input
                        id="comment"
                        className="input"
                        placeholder="e.g. Verified cost ranges against customer invoice"
                        value={comment}
                        onChange={(e) => setComment(e.target.value)}
                      />
                    </div>
                    <button onClick={() => void saveEdits()} disabled={busy === 'save'} className="btn-primary">
                      {busy === 'save' && <Spinner className="h-4 w-4" />}
                      Save edits
                    </button>
                  </div>

                  {latestReport.reviewStatus !== 'approved' && latestReport.reviewStatus !== 'changes_requested' && (
                    <div className="rounded-lg border border-amber-200 bg-amber-50 p-4">
                      <label className="label text-amber-900" htmlFor="changeMsg">
                        Request additional information from the customer
                      </label>
                      <div className="flex flex-wrap gap-3">
                        <input
                          id="changeMsg"
                          className="input flex-1"
                          placeholder="e.g. Please share monthly document volumes…"
                          value={changeMessage}
                          onChange={(e) => setChangeMessage(e.target.value)}
                        />
                        <button onClick={() => void requestChanges()} disabled={busy === 'changes' || !changeMessage.trim()} className="btn-secondary">
                          {busy === 'changes' && <Spinner className="h-4 w-4" />} Request changes
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {/* Review comments */}
                {latestReport.reviewComments?.length > 0 && (
                  <div className="mt-6 border-t border-slate-200 pt-4">
                    <h3 className="text-sm font-bold text-navy-900">Review comments</h3>
                    <ul className="mt-2 space-y-2">
                      {latestReport.reviewComments.map((c: ReviewComment, i: number) => (
                        <li key={i} className="rounded-lg bg-slate-50 p-3 text-sm">
                          <p className="text-xs text-slate-500">
                            {c.authorEmail} · {formatShortDate(c.createdAt)}
                          </p>
                          <p className="mt-1 text-slate-700">{c.comment}</p>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* Full rendered preview of effective content */}
                <div className="mt-6 border-t border-slate-200 pt-4">
                  <h3 className="mb-3 text-sm font-bold text-navy-900">Full report preview (effective content)</h3>
                  <ReportViewer content={effectiveContent(latestReport)} />
                </div>
              </section>
            )
          )}

          {/* Executive report - same lifecycle as the detailed report, on the
              mirrored /api/admin/executive-reports endpoints. */}
          {executiveReports.length === 0 ? (
            <section className="card p-6">
              <h2 className="section-title">Executive report</h2>
              <p className="mt-2 text-sm text-slate-500">
                No executive report has been generated yet. It is generated after an executive-tier payment is
                verified, or you can trigger it manually below.
              </p>
              <div className="mt-4 flex flex-wrap gap-3">
                <button onClick={() => void regenerate('executive')} disabled={busy === 'regen'} className="btn-secondary btn-sm">
                  {busy === 'regen' && <Spinner className="h-3 w-3" />} Generate executive report
                </button>
              </div>
            </section>
          ) : (
            latestExecutive && (
              <section className="card p-6">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 className="section-title">Executive report editor</h2>
                  <div className="flex flex-wrap gap-2">
                    <button onClick={previewExecutivePdf} disabled={busy === 'preview'} className="btn-secondary btn-sm">
                      {busy === 'preview' && <Spinner className="h-3 w-3" />} Preview PDF
                    </button>
                    {latestExecutive.reviewStatus === 'changes_requested' ? (
                      <button onClick={() => void resumeExecutive()} disabled={busy === 'exec-resume'} className="btn-secondary btn-sm">
                        Resume review
                      </button>
                    ) : latestExecutive.reviewStatus !== 'approved' ? (
                      <button onClick={() => void approveExecutive()} disabled={busy === 'exec-approve'} className="btn-primary btn-sm">
                        {busy === 'exec-approve' && <Spinner className="h-3 w-3" />} Approve &amp; deliver
                      </button>
                    ) : (
                      <button onClick={() => void sendExecutiveReport()} disabled={busy === 'exec-send'} className="btn-primary btn-sm">
                        {busy === 'exec-send' && <Spinner className="h-3 w-3" />} Send report
                      </button>
                    )}
                  </div>
                </div>

                {latestExecutive.reviewStatus === 'approved' && (
                  <div className="mt-4">
                    <Alert kind="success">
                      Approved {latestExecutive.approvedAt ? formatShortDate(latestExecutive.approvedAt) : ''}
                      {latestExecutive.deliveredAt
                        ? ` · delivered ${formatShortDate(latestExecutive.deliveredAt)}`
                        : ' · not yet delivered'}
                    </Alert>
                  </div>
                )}

                {/* Editable fields (the ones the executive edit schema accepts) */}
                <div className="mt-5 space-y-5">
                  <div>
                    <label className="label" htmlFor="execHeadline">
                      Headline
                    </label>
                    <input
                      id="execHeadline"
                      className="input"
                      value={execHeadline}
                      onChange={(e) => setExecHeadline(e.target.value)}
                    />
                  </div>
                  <div>
                    <label className="label" htmlFor="execSummary">
                      Summary
                    </label>
                    <textarea
                      id="execSummary"
                      className="input min-h-[140px] font-mono text-xs"
                      value={execSummary}
                      onChange={(e) => setExecSummary(e.target.value)}
                    />
                  </div>
                  <div>
                    <label className="label" htmlFor="execSteps">
                      Recommended next steps (one per line)
                    </label>
                    <textarea
                      id="execSteps"
                      className="input min-h-[110px] font-mono text-xs"
                      value={execNextSteps}
                      onChange={(e) => setExecNextSteps(e.target.value)}
                    />
                  </div>
                  <div>
                    <label className="label" htmlFor="execNotes">
                      Reviewer notes (internal)
                    </label>
                    <textarea
                      id="execNotes"
                      className="input min-h-[70px]"
                      value={execReviewerNotes}
                      onChange={(e) => setExecReviewerNotes(e.target.value)}
                    />
                  </div>

                  <div className="flex flex-wrap items-end gap-3">
                    <div className="min-w-[240px] flex-1">
                      <label className="label" htmlFor="execComment">
                        Add a review comment (optional)
                      </label>
                      <input
                        id="execComment"
                        className="input"
                        placeholder="e.g. Tightened the risk language"
                        value={execComment}
                        onChange={(e) => setExecComment(e.target.value)}
                      />
                    </div>
                    <button onClick={() => void saveExecutiveEdits()} disabled={busy === 'exec-save'} className="btn-primary">
                      {busy === 'exec-save' && <Spinner className="h-4 w-4" />}
                      Save edits
                    </button>
                  </div>

                  {latestExecutive.reviewStatus !== 'approved' && latestExecutive.reviewStatus !== 'changes_requested' && (
                    <div className="rounded-lg border border-amber-200 bg-amber-50 p-4">
                      <label className="label text-amber-900" htmlFor="execChangeMsg">
                        Request additional information from the customer
                      </label>
                      <div className="flex flex-wrap gap-3">
                        <input
                          id="execChangeMsg"
                          className="input flex-1"
                          placeholder="e.g. Please confirm the monthly document volumes…"
                          value={execChangeMessage}
                          onChange={(e) => setExecChangeMessage(e.target.value)}
                        />
                        <button
                          onClick={() => void requestExecutiveChanges()}
                          disabled={busy === 'exec-changes' || !execChangeMessage.trim()}
                          className="btn-secondary"
                        >
                          {busy === 'exec-changes' && <Spinner className="h-4 w-4" />} Request changes
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {/* Review comments */}
                {latestExecutive.reviewComments?.length > 0 && (
                  <div className="mt-6 border-t border-slate-200 pt-4">
                    <h3 className="text-sm font-bold text-navy-900">Review comments</h3>
                    <ul className="mt-2 space-y-2">
                      {latestExecutive.reviewComments.map((c: ReviewComment, i: number) => (
                        <li key={i} className="rounded-lg bg-slate-50 p-3 text-sm">
                          <p className="text-xs text-slate-500">
                            {c.authorEmail} · {formatShortDate(c.createdAt)}
                          </p>
                          <p className="mt-1 text-slate-700">{c.comment}</p>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* Full rendered preview of the effective executive content */}
                <div className="mt-6 border-t border-slate-200 pt-4">
                  <h3 className="mb-3 text-sm font-bold text-navy-900">Executive preview (effective content)</h3>
                  <ExecutiveViewer content={effectiveExecutiveContent(latestExecutive)} />
                </div>
              </section>
            )
          )}

          {/* Preliminary reports */}
          {preliminaryReports.length > 0 && (
            <section className="card p-6">
              <h2 className="section-title">Preliminary analyses ({preliminaryReports.length})</h2>
              <div className="mt-3 space-y-3">
                {preliminaryReports.map((p) => (
                  <details key={p.id} className="rounded-lg border border-slate-200 p-4">
                    <summary className="cursor-pointer text-sm font-medium text-navy-900">
                      {formatShortDate(p.createdAt)} · feasibility {p.feasibilityRating} · ROI {p.roiPotential}
                    </summary>
                    <p className="mt-3 whitespace-pre-wrap text-sm text-slate-600">{p.architectureSummary}</p>
                  </details>
                ))}
              </div>
            </section>
          )}
        </div>
      </div>

      {/* Audit timeline */}
      <section className="card mt-6 p-6">
        <h2 className="section-title mb-4">Audit timeline</h2>
        <ol className="relative space-y-4 border-l border-slate-200 pl-6">
          {timeline.map((t) => (
            <li key={t.logId} className="relative">
              <span className="absolute -left-[31px] top-1 h-2.5 w-2.5 rounded-full bg-navy-400" />
              <p className="text-sm font-medium text-slate-800">
                {t.action}
                {t.previousStatus && t.newStatus && t.previousStatus !== t.newStatus && (
                  <span className="ml-2 text-xs text-slate-500">
                    {t.previousStatus} → {t.newStatus}
                  </span>
                )}
              </p>
              <p className="text-xs text-slate-500">
                {formatShortDate(t.timestamp)} · {t.actorEmail ?? t.actorId} {t.actorRole ? `(${t.actorRole})` : ''}
              </p>
            </li>
          ))}
          {timeline.length === 0 && <li className="text-sm text-slate-500">No audit entries yet.</li>}
        </ol>
      </section>
    </div>
  );
}

function ReviewPageInner() {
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
        <div className="container-page max-w-2xl py-16">
          <Alert kind="error">No assessment selected.</Alert>
        </div>
      </Shell>
    );
  }

  return (
    <Shell>
      <ReviewContent id={id} />
    </Shell>
  );
}

export default function ReviewPage() {
  return (
    <Suspense fallback={<LoadingBlock />}>
      <ReviewPageInner />
    </Suspense>
  );
}