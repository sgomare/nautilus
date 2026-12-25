import { z } from 'zod';

// ==============================================================================
// Zod schemas for the structured JSON produced by the AI workflows.
// Both workflows must return JSON that validates against these schemas; the
// backend retries with corrective feedback when validation fails.
//
// Brevity is a product requirement: executives see a few cards and a status,
// architects get the detailed report. Array caps and string limits below are
// deliberately tight so model output stays scannable; prompts target these
// limits explicitly.
// ==============================================================================

const feasibilityRating = z.enum(['High', 'Medium', 'Low', 'Insufficient Information']);
const roiPotential = z.enum(['High', 'Medium', 'Low', 'Cannot Determine']);
const severity = z.enum(['Critical', 'High', 'Medium', 'Low']);
const complexity = z.enum(['Low', 'Medium', 'High']);
const likelihood = z.enum(['Low', 'Medium', 'High']);
const basis = z.enum(['verified', 'estimate', 'unknown']);

const stringArray = (max = 40) => z.array(z.string().max(4000)).max(max);

// ---------------------------------------------------------------------------
// Workflow A - Preliminary assessment (free)
// ---------------------------------------------------------------------------

export const preliminaryAiSchema = z.object({
  architectureSummary: z.string().min(1).max(1500),
  technologies: stringArray(12),
  components: z
    .array(
      z.object({
        name: z.string().max(120),
        type: z.string().max(120),
        role: z.string().max(300),
        observations: z.string().max(400),
      })
    )
    .max(10),
  strengths: stringArray(6),
  weaknesses: stringArray(6),
  aiOpportunities: z
    .array(
      z.object({
        title: z.string().max(120),
        description: z.string().max(600),
        feasibility: feasibilityRating,
        implementationComplexity: complexity,
      })
    )
    .max(5),
  feasibilityRating,
  roiPotential,
  topRisks: z
    .array(
      z.object({
        risk: z.string().max(400),
        impact: severity,
        likelihood,
        mitigation: z.string().max(400),
      })
    )
    .min(1)
    .max(5),
  improvementOpportunities: z
    .array(
      z.object({
        area: z.string().max(120),
        recommendation: z.string().max(400),
        expectedBenefit: z.string().max(400),
      })
    )
    .min(1)
    .max(5),
  recommendedNextSteps: stringArray(5),
  diagramObservations: stringArray(6),
  assumptions: stringArray(6),
  limitations: stringArray(5),
});
export type PreliminaryAiOutput = z.infer<typeof preliminaryAiSchema>;

// ---------------------------------------------------------------------------
// Workflow B - Detailed assessment (paid, architect-facing)
// ---------------------------------------------------------------------------

export const moneyFigureSchema = z.object({
  min: z.number().nullable(),
  max: z.number().nullable(),
  currency: z.string().length(3),
  basis,
  notes: z.string().max(2000).optional(),
});
export type MoneyFigureZod = z.infer<typeof moneyFigureSchema>;

export const detailedAiSchema = z.object({
  executiveSummary: z.string().min(1).max(2500),
  architectureAnalysis: z.string().min(1).max(6000),
  componentAnalyses: z
    .array(
      z.object({
        component: z.string().max(120),
        category: z.string().max(120),
        analysis: z.string().max(1200),
        risks: stringArray(5),
        recommendations: stringArray(5),
      })
    )
    .max(12),
  feasibilityAssessment: z.object({
    rating: feasibilityRating,
    rationale: z.string().max(1500),
    conditionsForSuccess: stringArray(6),
  }),
  gaps: z
    .array(
      z.object({
        area: z.string().max(120),
        description: z.string().max(800),
        severity,
        recommendation: z.string().max(800),
      })
    )
    .max(8),
  aiOpportunities: z
    .array(
      z.object({
        title: z.string().max(120),
        description: z.string().max(1000),
        feasibility: feasibilityRating,
        implementationComplexity: complexity,
        expectedBusinessValue: z.string().max(600),
        prerequisites: stringArray(5),
      })
    )
    .max(6),
  targetArchitecture: z.object({
    description: z.string().max(2000),
    keyComponents: stringArray(10),
    proposedChanges: stringArray(10),
    migrationNotes: z.string().max(1200),
    /** Mermaid flowchart of the refined target architecture. Optional: the
     *  model includes it when it sees a concrete improvement opportunity.
     *  Must refine the diagram the customer presented (no open-ended
     *  greenfield designs). Rendered live on the web, embedded as a source
     *  block in the PDF. */
    mermaidDiagram: z.string().max(6000).optional(),
  }),
  technologyRecommendations: z
    .array(
      z.object({
        area: z.string().max(120),
        recommendation: z.string().max(600),
        rationale: z.string().max(800),
      })
    )
    .max(8),
  costEstimates: z.object({
    assumptions: stringArray(8),
    currentInfrastructureMonthly: moneyFigureSchema.nullable(),
    targetInfrastructureMonthly: moneyFigureSchema.nullable(),
    llmCostsMonthly: moneyFigureSchema.nullable(),
    implementationCost: moneyFigureSchema.nullable(),
    ongoingOperatingCostMonthly: moneyFigureSchema.nullable(),
  }),
  roiAnalysis: z.object({
    scenarios: z
      .array(
        z.object({
          name: z.enum(['conservative', 'moderate', 'optimistic']),
          annualOperationalSavings: moneyFigureSchema.nullable(),
          requiredInvestment: moneyFigureSchema.nullable(),
          paybackPeriodMonths: z.number().nullable(),
          rationale: z.string().max(800),
        })
      )
      .min(1)
      .max(3),
    assumptions: stringArray(8),
    paybackCalculable: z.boolean(),
    insufficientDataNotes: stringArray(6),
  }),
  implementationComplexity: z.object({
    rating: complexity,
    rationale: z.string().max(1200),
    estimatedPhases: z.number().int().min(1).max(12),
    keyDependencies: stringArray(6),
  }),
  securityCompliance: z.object({
    considerations: stringArray(6),
    potentialGaps: stringArray(6),
    recommendations: stringArray(6),
  }),
  risks: z
    .array(
      z.object({
        risk: z.string().max(400),
        likelihood,
        impact: severity,
        mitigation: z.string().max(600),
      })
    )
    .max(8),
  roadmap: z
    .array(
      z.object({
        phaseNumber: z.number().int().min(1).max(12),
        title: z.string().max(120),
        suggestedDuration: z.string().max(120),
        activities: stringArray(5),
        expectedOutcomes: stringArray(5),
      })
    )
    .min(1)
    .max(6),
  finalRecommendations: stringArray(8),
  assumptions: stringArray(10),
  dataQuality: z.object({
    verifiedInputs: stringArray(8),
    estimates: stringArray(8),
    missingInformation: stringArray(8),
  }),
});
export type DetailedAiOutput = z.infer<typeof detailedAiSchema>;

// ---------------------------------------------------------------------------
// Workflow C - Executive report (paid, concise, executive-facing)
// ------------------------------------------------------------------------------
// A few weight cards plus status is all an executive reads: a one-line verdict,
// a short summary, 3-6 scorecards, a handful of key findings with status, the
// top risks, and the next steps. Nothing long-form.
// ---------------------------------------------------------------------------

export const executiveAiSchema = z.object({
  headline: z.string().min(1).max(200),
  summary: z.string().min(1).max(1200),
  cards: z
    .array(
      z.object({
        label: z.string().min(1).max(60),
        value: z.string().min(1).max(80),
        detail: z.string().max(240),
      })
    )
    .min(3)
    .max(6),
  keyFindings: z
    .array(
      z.object({
        finding: z.string().min(1).max(240),
        status: z.enum(['strength', 'watch', 'critical']),
      })
    )
    .min(1)
    .max(5),
  topRisks: z
    .array(
      z.object({
        risk: z.string().min(1).max(200),
        impact: severity,
      })
    )
    .min(1)
    .max(3),
  recommendedNextSteps: z.array(z.string().min(1).max(240)).min(1).max(5),
});
export type ExecutiveAiOutput = z.infer<typeof executiveAiSchema>;