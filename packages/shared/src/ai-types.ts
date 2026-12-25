import { z } from 'zod';

// ==============================================================================
// Zod schemas for the structured JSON produced by the Gemini workflows.
// Both workflows must return JSON that validates against these schemas; the
// backend retries with corrective feedback when validation fails.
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
  architectureSummary: z.string().min(1).max(8000),
  technologies: stringArray(),
  components: z
    .array(
      z.object({
        name: z.string().max(200),
        type: z.string().max(200),
        role: z.string().max(1000),
        observations: z.string().max(2000),
      })
    )
    .max(40),
  strengths: stringArray(20),
  weaknesses: stringArray(20),
  aiOpportunities: z
    .array(
      z.object({
        title: z.string().max(300),
        description: z.string().max(3000),
        feasibility: feasibilityRating,
        implementationComplexity: complexity,
      })
    )
    .max(20),
  feasibilityRating,
  roiPotential,
  topRisks: z
    .array(
      z.object({
        risk: z.string().max(1000),
        impact: severity,
        likelihood,
        mitigation: z.string().max(2000),
      })
    )
    .min(1)
    .max(10),
  improvementOpportunities: z
    .array(
      z.object({
        area: z.string().max(300),
        recommendation: z.string().max(2000),
        expectedBenefit: z.string().max(2000),
      })
    )
    .min(1)
    .max(10),
  recommendedNextSteps: stringArray(10),
  diagramObservations: stringArray(30),
  assumptions: stringArray(30),
  limitations: stringArray(20),
});
export type PreliminaryAiOutput = z.infer<typeof preliminaryAiSchema>;

// ---------------------------------------------------------------------------
// Workflow B - Detailed assessment (paid)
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
  executiveSummary: z.string().min(1).max(12000),
  architectureAnalysis: z.string().min(1).max(20000),
  componentAnalyses: z
    .array(
      z.object({
        component: z.string().max(200),
        category: z.string().max(200),
        analysis: z.string().max(4000),
        risks: stringArray(10),
        recommendations: stringArray(10),
      })
    )
    .max(60),
  feasibilityAssessment: z.object({
    rating: feasibilityRating,
    rationale: z.string().max(6000),
    conditionsForSuccess: stringArray(20),
  }),
  gaps: z
    .array(
      z.object({
        area: z.string().max(300),
        description: z.string().max(3000),
        severity,
        recommendation: z.string().max(3000),
      })
    )
    .max(40),
  aiOpportunities: z
    .array(
      z.object({
        title: z.string().max(300),
        description: z.string().max(4000),
        feasibility: feasibilityRating,
        implementationComplexity: complexity,
        expectedBusinessValue: z.string().max(3000),
        prerequisites: stringArray(20),
      })
    )
    .max(30),
  targetArchitecture: z.object({
    description: z.string().max(8000),
    keyComponents: stringArray(40),
    proposedChanges: stringArray(40),
    migrationNotes: z.string().max(6000),
  }),
  technologyRecommendations: z
    .array(
      z.object({
        area: z.string().max(300),
        recommendation: z.string().max(2000),
        rationale: z.string().max(3000),
      })
    )
    .max(40),
  costEstimates: z.object({
    assumptions: stringArray(30),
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
          rationale: z.string().max(4000),
        })
      )
      .min(1)
      .max(3),
    assumptions: stringArray(30),
    paybackCalculable: z.boolean(),
    insufficientDataNotes: stringArray(20),
  }),
  implementationComplexity: z.object({
    rating: complexity,
    rationale: z.string().max(6000),
    estimatedPhases: z.number().int().min(1).max(12),
    keyDependencies: stringArray(20),
  }),
  securityCompliance: z.object({
    considerations: stringArray(30),
    potentialGaps: stringArray(30),
    recommendations: stringArray(30),
  }),
  risks: z
    .array(
      z.object({
        risk: z.string().max(1500),
        likelihood,
        impact: severity,
        mitigation: z.string().max(3000),
      })
    )
    .max(30),
  roadmap: z
    .array(
      z.object({
        phaseNumber: z.number().int().min(1).max(12),
        title: z.string().max(300),
        suggestedDuration: z.string().max(200),
        activities: stringArray(20),
        expectedOutcomes: stringArray(20),
      })
    )
    .min(1)
    .max(12),
  finalRecommendations: stringArray(30),
  assumptions: stringArray(40),
  dataQuality: z.object({
    verifiedInputs: stringArray(30),
    estimates: stringArray(30),
    missingInformation: stringArray(30),
  }),
});
export type DetailedAiOutput = z.infer<typeof detailedAiSchema>;