'use client';

import type { DetailedReportContent, MoneyFigure } from '@nautilus/shared';
import { formatMoney } from '@/lib/format';
import { MermaidBlock } from './MermaidBlock';

// ==============================================================================
// Renders the effective detailed report content (AI + human-reviewed).
// Used by the customer report page and the admin review interface.
// ==============================================================================

function MoneyCell({ fig }: { fig: MoneyFigure | null | undefined }) {
  return <span className="text-sm">{formatMoney(fig)}</span>;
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

const SEVERITY_COLORS: Record<string, string> = {
  Critical: 'bg-red-50 text-red-700',
  High: 'bg-orange-50 text-orange-700',
  Medium: 'bg-amber-50 text-amber-700',
  Low: 'bg-slate-100 text-slate-600',
};

export function ReportViewer({ content }: { content: DetailedReportContent }) {
  return (
    <div className="space-y-6">
      <Block title="Executive Summary">
        <p className="whitespace-pre-wrap text-sm leading-relaxed text-slate-700">{content.executiveSummary}</p>
      </Block>

      <Block title="Existing Architecture Analysis">
        <p className="whitespace-pre-wrap text-sm leading-relaxed text-slate-700">{content.architectureAnalysis}</p>
      </Block>

      {content.componentAnalyses?.length > 0 && (
        <Block title="Component-by-Component Analysis">
          <div className="space-y-4">
            {content.componentAnalyses.map((c, i) => (
              <div key={i} className="rounded-lg border border-slate-200 p-4">
                <div className="flex items-center gap-2">
                  <h3 className="text-sm font-bold text-navy-900">{c.component}</h3>
                  <span className="badge bg-slate-100 text-slate-600">{c.category}</span>
                </div>
                <p className="mt-2 text-sm text-slate-700">{c.analysis}</p>
                {c.risks?.length > 0 && (
                  <div className="mt-2">
                    <p className="text-xs font-semibold uppercase text-slate-500">Risks</p>
                    <List items={c.risks} />
                  </div>
                )}
                {c.recommendations?.length > 0 && (
                  <div className="mt-2">
                    <p className="text-xs font-semibold uppercase text-slate-500">Recommendations</p>
                    <List items={c.recommendations} />
                  </div>
                )}
              </div>
            ))}
          </div>
        </Block>
      )}

      <Block title="Technical Feasibility">
        <p className="text-sm">
          <span className="font-semibold text-navy-900">Rating: </span>
          <span className="badge bg-indigo-50 text-indigo-700">{content.feasibilityAssessment.rating}</span>
        </p>
        <p className="mt-2 whitespace-pre-wrap text-sm text-slate-700">{content.feasibilityAssessment.rationale}</p>
        {content.feasibilityAssessment.conditionsForSuccess?.length > 0 && (
          <>
            <p className="mt-3 text-xs font-semibold uppercase text-slate-500">Conditions for success</p>
            <List items={content.feasibilityAssessment.conditionsForSuccess} />
          </>
        )}
      </Block>

      {content.gaps?.length > 0 && (
        <Block title="Architecture Gaps & Bottlenecks">
          <div className="overflow-x-auto">
            <table className="min-w-full">
              <thead>
                <tr className="border-b border-slate-200">
                  <th className="th">Area</th>
                  <th className="th">Severity</th>
                  <th className="th">Gap</th>
                  <th className="th">Recommendation</th>
                </tr>
              </thead>
              <tbody>
                {content.gaps.map((g, i) => (
                  <tr key={i} className="border-b border-slate-100">
                    <td className="td font-medium">{g.area}</td>
                    <td className="td">
                      <span className={`badge ${SEVERITY_COLORS[g.severity] ?? SEVERITY_COLORS.Low}`}>{g.severity}</span>
                    </td>
                    <td className="td">{g.description}</td>
                    <td className="td">{g.recommendation}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Block>
      )}

      {content.aiOpportunities?.length > 0 && (
        <Block title="AI Integration Opportunities">
          <div className="grid gap-4 md:grid-cols-2">
            {content.aiOpportunities.map((o, i) => (
              <div key={i} className="rounded-lg border border-slate-200 p-4">
                <h3 className="text-sm font-bold text-navy-900">{o.title}</h3>
                <p className="mt-1 text-sm text-slate-700">{o.description}</p>
                <div className="mt-2 flex flex-wrap gap-2 text-xs">
                  <span className="badge bg-indigo-50 text-indigo-700">Feasibility: {o.feasibility}</span>
                  <span className="badge bg-slate-100 text-slate-600">Complexity: {o.implementationComplexity}</span>
                </div>
                <p className="mt-2 text-sm text-slate-600">
                  <span className="font-semibold">Business value: </span>
                  {o.expectedBusinessValue}
                </p>
                {o.prerequisites?.length > 0 && (
                  <>
                    <p className="mt-2 text-xs font-semibold uppercase text-slate-500">Prerequisites</p>
                    <List items={o.prerequisites} />
                  </>
                )}
              </div>
            ))}
          </div>
        </Block>
      )}

      <Block title="Recommended Target Architecture">
        <p className="whitespace-pre-wrap text-sm text-slate-700">{content.targetArchitecture.description}</p>
        <div className="mt-3 grid gap-4 md:grid-cols-2">
          <div>
            <p className="text-xs font-semibold uppercase text-slate-500">Key components</p>
            <List items={content.targetArchitecture.keyComponents} />
          </div>
          <div>
            <p className="text-xs font-semibold uppercase text-slate-500">Proposed changes</p>
            <List items={content.targetArchitecture.proposedChanges} />
          </div>
        </div>
        {content.targetArchitecture.mermaidDiagram && (
          <div className="mt-4">
            <h3 className="text-xs font-semibold uppercase text-slate-500">Refined target architecture (Mermaid)</h3>
            <div className="mt-2">
              <MermaidBlock source={content.targetArchitecture.mermaidDiagram} />
            </div>
          </div>
        )}
        {content.targetArchitecture.migrationNotes && (
          <p className="mt-3 rounded-lg bg-slate-50 p-3 text-sm text-slate-600">
            <span className="font-semibold">Migration notes: </span>
            {content.targetArchitecture.migrationNotes}
          </p>
        )}
      </Block>

      {content.technologyRecommendations?.length > 0 && (
        <Block title="Technology Recommendations">
          <div className="space-y-3">
            {content.technologyRecommendations.map((t, i) => (
              <div key={i} className="rounded-lg border border-slate-200 p-3">
                <p className="text-sm font-bold text-navy-900">
                  {t.area}: <span className="font-medium text-slate-700">{t.recommendation}</span>
                </p>
                <p className="mt-1 text-sm text-slate-600">{t.rationale}</p>
              </div>
            ))}
          </div>
        </Block>
      )}

      <Block title="Cost Analysis">
        {content.costEstimates?.assumptions?.length > 0 && (
          <>
            <p className="text-xs font-semibold uppercase text-slate-500">Assumptions</p>
            <List items={content.costEstimates.assumptions} />
          </>
        )}
        <div className="mt-3 overflow-x-auto">
          <table className="min-w-full">
            <tbody>
              {(
                [
                  ['Current infrastructure (monthly)', content.costEstimates?.currentInfrastructureMonthly],
                  ['Target infrastructure (monthly)', content.costEstimates?.targetInfrastructureMonthly],
                  ['LLM costs (monthly)', content.costEstimates?.llmCostsMonthly],
                  ['Implementation cost (one-time)', content.costEstimates?.implementationCost],
                  ['Ongoing operating cost (monthly)', content.costEstimates?.ongoingOperatingCostMonthly],
                ] as [string, MoneyFigure | null | undefined][]
              ).map(([label, fig]) => (
                <tr key={label} className="border-b border-slate-100">
                  <td className="td font-medium">{label}</td>
                  <td className="td">
                    <MoneyCell fig={fig} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Block>

      <Block title="ROI Assessment">
        {content.roiAnalysis?.assumptions?.length > 0 && (
          <>
            <p className="text-xs font-semibold uppercase text-slate-500">Assumptions</p>
            <List items={content.roiAnalysis.assumptions} />
          </>
        )}
        <div className="mt-3 overflow-x-auto">
          <table className="min-w-full">
            <thead>
              <tr className="border-b border-slate-200">
                <th className="th">Scenario</th>
                <th className="th">Annual savings</th>
                <th className="th">Required investment</th>
                <th className="th">Payback</th>
              </tr>
            </thead>
            <tbody>
              {content.roiAnalysis?.scenarios?.map((s, i) => (
                <tr key={i} className="border-b border-slate-100">
                  <td className="td font-medium capitalize">{s.name}</td>
                  <td className="td">
                    <MoneyCell fig={s.annualOperationalSavings} />
                  </td>
                  <td className="td">
                    <MoneyCell fig={s.requiredInvestment} />
                  </td>
                  <td className="td">
                    {s.paybackPeriodMonths != null ? `${s.paybackPeriodMonths} months` : 'Not calculable'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {content.roiAnalysis?.insufficientDataNotes?.length > 0 && (
          <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3">
            <p className="text-xs font-semibold uppercase text-amber-700">Insufficient data notes</p>
            <List items={content.roiAnalysis.insufficientDataNotes} />
          </div>
        )}
      </Block>

      <Block title="Implementation Complexity">
        <p className="text-sm">
          <span className="font-semibold text-navy-900">Rating: </span>
          <span className="badge bg-slate-100 text-slate-700">{content.implementationComplexity.rating}</span>
          <span className="ml-3 text-slate-600">
            Estimated {content.implementationComplexity.estimatedPhases} phase(s)
          </span>
        </p>
        <p className="mt-2 whitespace-pre-wrap text-sm text-slate-700">{content.implementationComplexity.rationale}</p>
        {content.implementationComplexity.keyDependencies?.length > 0 && (
          <>
            <p className="mt-3 text-xs font-semibold uppercase text-slate-500">Key dependencies</p>
            <List items={content.implementationComplexity.keyDependencies} />
          </>
        )}
      </Block>

      <Block title="Security & Compliance">
        <div className="grid gap-4 md:grid-cols-3">
          <div>
            <p className="text-xs font-semibold uppercase text-slate-500">Considerations</p>
            <List items={content.securityCompliance.considerations} />
          </div>
          <div>
            <p className="text-xs font-semibold uppercase text-slate-500">Potential gaps</p>
            <List items={content.securityCompliance.potentialGaps} />
          </div>
          <div>
            <p className="text-xs font-semibold uppercase text-slate-500">Recommendations</p>
            <List items={content.securityCompliance.recommendations} />
          </div>
        </div>
      </Block>

      {content.risks?.length > 0 && (
        <Block title="Risk Assessment & Mitigation">
          <div className="overflow-x-auto">
            <table className="min-w-full">
              <thead>
                <tr className="border-b border-slate-200">
                  <th className="th">Risk</th>
                  <th className="th">Likelihood</th>
                  <th className="th">Impact</th>
                  <th className="th">Mitigation</th>
                </tr>
              </thead>
              <tbody>
                {content.risks.map((r, i) => (
                  <tr key={i} className="border-b border-slate-100">
                    <td className="td">{r.risk}</td>
                    <td className="td">
                      <span className={`badge ${SEVERITY_COLORS[r.likelihood === 'High' ? 'High' : r.likelihood === 'Medium' ? 'Medium' : 'Low']}`}>
                        {r.likelihood}
                      </span>
                    </td>
                    <td className="td">
                      <span className={`badge ${SEVERITY_COLORS[r.impact] ?? SEVERITY_COLORS.Low}`}>{r.impact}</span>
                    </td>
                    <td className="td">{r.mitigation}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Block>
      )}

      {content.roadmap?.length > 0 && (
        <Block title="Implementation Roadmap">
          <ol className="space-y-4">
            {content.roadmap.map((phase) => (
              <li key={phase.phaseNumber} className="rounded-lg border border-slate-200 p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="flex h-6 w-6 items-center justify-center rounded-full bg-navy-900 text-xs font-bold text-white">
                    {phase.phaseNumber}
                  </span>
                  <h3 className="text-sm font-bold text-navy-900">{phase.title}</h3>
                  <span className="badge bg-slate-100 text-slate-600">{phase.suggestedDuration}</span>
                </div>
                <div className="mt-2 grid gap-4 md:grid-cols-2">
                  <div>
                    <p className="text-xs font-semibold uppercase text-slate-500">Activities</p>
                    <List items={phase.activities} />
                  </div>
                  <div>
                    <p className="text-xs font-semibold uppercase text-slate-500">Expected outcomes</p>
                    <List items={phase.expectedOutcomes} />
                  </div>
                </div>
              </li>
            ))}
          </ol>
        </Block>
      )}

      {content.finalRecommendations?.length > 0 && (
        <Block title="Final Recommendations">
          <List items={content.finalRecommendations} />
        </Block>
      )}

      <Block title="Assumptions, Data Quality & Limitations">
        <div className="grid gap-4 md:grid-cols-2">
          <div>
            <p className="text-xs font-semibold uppercase text-slate-500">Assumptions</p>
            <List items={content.assumptions} />
          </div>
          <div>
            <p className="text-xs font-semibold uppercase text-slate-500">Verified inputs</p>
            <List items={content.dataQuality?.verifiedInputs ?? []} />
          </div>
          <div>
            <p className="text-xs font-semibold uppercase text-slate-500">Estimates</p>
            <List items={content.dataQuality?.estimates ?? []} />
          </div>
          <div>
            <p className="text-xs font-semibold uppercase text-slate-500">Missing information</p>
            <List items={content.dataQuality?.missingInformation ?? []} />
          </div>
        </div>
        <p className="mt-4 rounded-lg bg-slate-50 p-3 text-xs text-slate-500">
          This assessment is based on the submitted architecture diagram and customer-provided context. It is a
          preliminary expert analysis - not a production-readiness review, security audit or investment guarantee.
          Financial figures are planning estimates unless marked as verified customer inputs.
        </p>
      </Block>
    </div>
  );
}