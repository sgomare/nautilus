'use client';

import type { ExecutiveReportContent, ReviewStatus, Severity } from '@nautilus/shared';

// ==============================================================================
// ExecutiveViewer - the concise, executive-grade deliverable.
//
// A verdict headline, a short summary, a handful of weight cards, key findings
// with a status, top risks and the recommended next steps. Deliberately short:
// it is meant to be read in a couple of minutes, not audited.
// ==============================================================================

/**
 * An executive report as the API exposes it to a customer. `content` is only
 * present once a human reviewer has approved the report (staff always see it),
 * mirroring the detailed report visibility rule.
 */
export interface ExecutiveReportView {
  id: string;
  reviewStatus: ReviewStatus;
  content?: ExecutiveReportContent;
  contentHidden?: boolean;
  message?: string;
  reviewerNotes?: string | null;
  approvedAt?: string | null;
  deliveredAt?: string | null;
  pdfAvailable?: boolean;
}

type FindingStatus = ExecutiveReportContent['keyFindings'][number]['status'];

const FINDING_STATUS_STYLES: Record<FindingStatus, { label: string; className: string }> = {
  strength: { label: 'Strength', className: 'bg-green-50 text-green-700' },
  watch: { label: 'Watch', className: 'bg-amber-50 text-amber-700' },
  critical: { label: 'Critical', className: 'bg-red-50 text-red-700' },
};

const SEVERITY_STYLES: Record<Severity, string> = {
  Critical: 'bg-red-50 text-red-700',
  High: 'bg-orange-50 text-orange-700',
  Medium: 'bg-amber-50 text-amber-700',
  Low: 'bg-slate-100 text-slate-600',
};

function findingStatus(status: FindingStatus) {
  return FINDING_STATUS_STYLES[status] ?? { label: status, className: 'bg-slate-100 text-slate-600' };
}

function severityStyle(impact: Severity) {
  return SEVERITY_STYLES[impact] ?? 'bg-slate-100 text-slate-600';
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="card p-6">
      <h2 className="section-title mb-3">{title}</h2>
      {children}
    </section>
  );
}

export function ExecutiveViewer({ content }: { content: ExecutiveReportContent }) {
  const cards = content.cards ?? [];
  const keyFindings = content.keyFindings ?? [];
  const topRisks = content.topRisks ?? [];
  const nextSteps = content.recommendedNextSteps ?? [];

  return (
    <div className="space-y-6">
      {/* Verdict + summary */}
      <section className="card border-navy-200 bg-navy-900 p-6 text-white">
        <p className="text-xs font-semibold uppercase tracking-wide text-navy-200">Executive report</p>
        <h2 className="mt-2 text-2xl font-bold leading-snug text-white">{content.headline}</h2>
        {content.summary && (
          <p className="mt-3 whitespace-pre-wrap text-sm leading-relaxed text-navy-100">{content.summary}</p>
        )}
      </section>

      {/* Weight cards */}
      {cards.length > 0 && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {cards.map((card, i) => (
            <div key={i} className="card p-5">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{card.label}</p>
              <p className="mt-2 text-3xl font-bold text-navy-900">{card.value}</p>
              {card.detail && <p className="mt-1 text-xs leading-snug text-slate-500">{card.detail}</p>}
            </div>
          ))}
        </div>
      )}

      {/* Key findings */}
      {keyFindings.length > 0 && (
        <Section title="Key findings">
          <ul className="space-y-3">
            {keyFindings.map((finding, i) => {
              const status = findingStatus(finding.status);
              return (
                <li key={i} className="flex items-start gap-3 rounded-lg border border-slate-200 p-3">
                  <span className={`badge shrink-0 ${status.className}`}>{status.label}</span>
                  <p className="text-sm leading-relaxed text-slate-700">{finding.finding}</p>
                </li>
              );
            })}
          </ul>
        </Section>
      )}

      {/* Top risks */}
      {topRisks.length > 0 && (
        <Section title="Top risks">
          <ul className="space-y-3">
            {topRisks.map((risk, i) => (
              <li key={i} className="flex items-start gap-3 rounded-lg border border-slate-200 p-3">
                <span className={`badge shrink-0 ${severityStyle(risk.impact)}`}>{risk.impact}</span>
                <p className="text-sm leading-relaxed text-slate-700">{risk.risk}</p>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {/* Recommended next steps */}
      {nextSteps.length > 0 && (
        <Section title="Recommended next steps">
          <ol className="space-y-2">
            {nextSteps.map((step, i) => (
              <li key={i} className="flex items-start gap-3 text-sm text-slate-700">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-navy-900 text-[10px] font-bold text-white">
                  {i + 1}
                </span>
                <span className="leading-relaxed">{step}</span>
              </li>
            ))}
          </ol>
        </Section>
      )}

      <p className="rounded-lg bg-slate-100 p-3 text-xs text-slate-500">
        This executive summary is a decision aid derived from your submitted architecture and context. Financial
        figures are planning estimates unless marked as verified customer inputs.
      </p>
    </div>
  );
}