'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useState, Suspense } from 'react';
import type { DetailedReportContent, PreliminaryReport } from '@nautilus/shared';
import { REVIEW_STATUS_LABELS, type ReviewStatus } from '@nautilus/shared';
import { Shell } from '@/components/Shell';
import { Alert, LoadingBlock } from '@/components/ui';
import { ReportViewer } from '@/components/ReportViewer';
import { useAuth } from '@/lib/auth';
import { api, ApiError } from '@/lib/api';

// ---------------------------------------------------------------------------
// Tokenized download (delivery email link). When ?token= is present the PDF is
// fetched via the public tokenized endpoint (no Firebase session needed).
// ---------------------------------------------------------------------------

const API_BASE = (process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:8080').replace(/\/$/, '');

function useTokenDownload(reportId: string | null, token: string | null) {
  const [state, setState] = useState<'idle' | 'ready' | 'downloading' | 'error'>('idle');
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    if (reportId && token) setState('ready');
  }, [reportId, token]);

  const download = useCallback(async () => {
    if (!reportId) return;
    setState('downloading');
    setMessage(null);
    try {
      let res: Response;
      if (token) {
        res = await fetch(`${API_BASE}/api/public/reports/${reportId}/download?token=${encodeURIComponent(token)}`);
      } else {
        // Authenticated path: attach the Firebase ID token.
        res = await fetch(`${API_BASE}/api/reports/${reportId}/pdf?download=1`, {
          headers: await buildAuthHeaders(),
        });
      }
      if (!res.ok) {
        let detail = `Download failed (${res.status}).`;
        try {
          const body = (await res.json()) as { error?: { message?: string } };
          if (body.error?.message) detail = body.error.message;
        } catch {
          /* ignore */
        }
        throw new Error(detail);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `nautilus-report-${reportId}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setState('ready');
    } catch (e) {
      setState('error');
      setMessage(e instanceof Error ? e.message : 'Download failed.');
    }
  }, [reportId, token]);

  return { state, message, download };
}

async function buildAuthHeaders(): Promise<Record<string, string>> {
  const { firebaseAuth } = await import('@/lib/firebase');
  const user = firebaseAuth?.currentUser;
  if (!user) throw new Error('You must be signed in to download your report.');
  const idToken = await user.getIdToken();
  return { Authorization: `Bearer ${idToken}` };
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

interface ReportsResponse {
  assessment: { id: string; title: string; status: string; purchasedTier: string | null };
  preliminary: PreliminaryReport | null;
  detailed: {
    id: string;
    reviewStatus: ReviewStatus;
    contentHidden?: boolean;
    message?: string;
    content?: DetailedReportContent;
    reviewerNotes?: string | null;
    approvedAt?: string | null;
    deliveredAt?: string | null;
    pdfAvailable?: boolean;
  } | null;
}

function ReportContent({ id, token }: { id: string; token: string | null }) {
  const [data, setData] = useState<ReportsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { state: dlState, message: dlMessage, download } = useTokenDownload(data?.detailed?.id ?? null, token);

  useEffect(() => {
    api
      .get<ReportsResponse>(`/api/assessments/${id}/reports`)
      .then(setData)
      .catch((e) => setError(e instanceof ApiError ? e.message : 'Failed to load report'));
  }, [id]);

  if (error) {
    return (
      <div className="container-page max-w-4xl py-16">
        <Alert kind="error">{error}</Alert>
      </div>
    );
  }
  if (!data) {
    return (
      <div className="container-page max-w-4xl py-16">
        <LoadingBlock label="Loading your report…" />
      </div>
    );
  }

  const detailed = data.detailed;
  const isDelivered = data.assessment.status === 'Delivered' || Boolean(detailed?.deliveredAt);

  return (
    <div className="container-page max-w-4xl py-10">
      <Link href={`/assessment?id=${id}`} className="text-sm text-slate-500 hover:text-navy-900">
        ← Back to assessment
      </Link>

      <div className="mt-3">
        <h1 className="text-2xl font-bold text-navy-900">{data.assessment.title}</h1>
        <p className="mt-1 text-sm text-slate-500">
          {data.assessment.purchasedTier === 'expert' ? 'Expert-Reviewed Report' : 'Detailed Report'} · Status:{' '}
          {data.assessment.status}
        </p>
      </div>

      {detailed?.contentHidden && (
        <div className="mt-6 space-y-4">
          <Alert kind="info">
            {detailed.message ??
              `Your report is ${REVIEW_STATUS_LABELS[detailed.reviewStatus] ?? detailed.reviewStatus}. It will be available here once approved.`}
          </Alert>
          {isDelivered && detailed.pdfAvailable !== false && token && (
            <button onClick={() => void download()} disabled={dlState === 'downloading'} className="btn-primary">
              {dlState === 'downloading' ? 'Preparing download…' : 'Download PDF'}
            </button>
          )}
          {dlMessage && <Alert kind="error">{dlMessage}</Alert>}
        </div>
      )}

      {detailed && !detailed.contentHidden && detailed.content && (
        <div className="mt-6 space-y-6">
          {isDelivered && (
            <div className="card flex flex-col items-start justify-between gap-4 border-emerald-200 bg-emerald-50/60 p-5 sm:flex-row sm:items-center">
              <div>
                <p className="text-sm font-bold text-emerald-800">✓ Human-reviewed &amp; approved</p>
                <p className="mt-0.5 text-xs text-emerald-700">
                  Reviewed by a Nautilus expert
                  {detailed.approvedAt ? ` on ${new Date(detailed.approvedAt).toLocaleDateString()}` : ''}.
                </p>
              </div>
              <div>
                <button onClick={() => void download()} disabled={dlState === 'downloading'} className="btn-primary">
                  {dlState === 'downloading' ? 'Preparing…' : 'Download PDF'}
                </button>
                {dlMessage && <p className="mt-2 text-xs text-red-600">{dlMessage}</p>}
              </div>
            </div>
          )}
          <ReportViewer content={detailed.content} />
        </div>
      )}

      {!detailed && data.preliminary && (
        <div className="mt-6">
          <Alert kind="info">
            You have a free preliminary assessment. <Link href="/pricing" className="link">Upgrade</Link> to unlock the
            detailed architecture &amp; ROI report.
          </Alert>
        </div>
      )}

      {!detailed && !data.preliminary && (
        <div className="mt-6">
          <Alert kind="info">No report is available for this assessment yet.</Alert>
        </div>
      )}
    </div>
  );
}

function ReportPageInner() {
  const searchParams = useSearchParams();
  const id = searchParams.get('id');
  const token = searchParams.get('token');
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
          <Alert kind="error">No report selected.</Alert>
        </div>
      </Shell>
    );
  }

  return (
    <Shell>
      <ReportContent id={id} token={token} />
    </Shell>
  );
}

export default function ReportPage() {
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
      <ReportPageInner />
    </Suspense>
  );
}