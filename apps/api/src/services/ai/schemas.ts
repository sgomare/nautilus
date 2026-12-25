// ==============================================================================
// Gemini structured-output response schemas (OpenAPI subset understood by
// responseSchema). Enum constraints are enforced post-hoc with zod (see
// @nautilus/shared ai-types) rather than via schema enums, which keeps the
// request body compatible across Gemini API versions.
// ==============================================================================

type Schema = Record<string, unknown>;

const str = (description: string): Schema => ({ type: 'STRING', description });
const nullableStr = (description: string): Schema => ({ type: 'STRING', description, nullable: true });
const num = (description: string): Schema => ({ type: 'NUMBER', description });
const int = (description: string): Schema => ({ type: 'INTEGER', description });
const bool = (description: string): Schema => ({ type: 'BOOLEAN', description });
const arr = (items: Schema, description: string): Schema => ({
  type: 'ARRAY',
  description,
  items,
});
const obj = (properties: Record<string, Schema>, required: string[], description = ''): Schema => ({
  type: 'OBJECT',
  ...(description ? { description } : {}),
  properties,
  required,
  propertyOrdering: Object.keys(properties),
});

// ---------------------------------------------------------------------------
// Workflow A - preliminary
// ---------------------------------------------------------------------------

export const preliminaryResponseSchema: Schema = obj(
  {
    architectureSummary: str('2-4 sentence summary of the architecture shown in the diagram.'),
    technologies: arr(str('A specific technology or cloud service.'), 'Technologies/components identified.'),
    components: arr(
      obj(
        {
          name: str('Component name as shown or implied in the diagram.'),
          type: str('Category, e.g. database, queue, compute, storage, external SaaS.'),
          role: str('What this component does in the architecture.'),
          observations: str('Observations visible in the diagram; note if something is assumed.'),
        },
        ['name', 'type', 'role', 'observations']
      ),
      'Major components identified.'
    ),
    strengths: arr(str('A specific architecture strength.'), 'Architecture strengths.'),
    weaknesses: arr(str('A specific architecture weakness or concern.'), 'Potential technical weaknesses.'),
    aiOpportunities: arr(
      obj(
        {
          title: str('Short title.'),
          description: str('What the AI opportunity is and where it fits in the architecture.'),
          feasibility: str('One of: High, Medium, Low, Insufficient Information.'),
          implementationComplexity: str('One of: Low, Medium, High.'),
        },
        ['title', 'description', 'feasibility', 'implementationComplexity']
      ),
      'AI implementation opportunities.'
    ),
    feasibilityRating: str('Overall technical feasibility. One of: High, Medium, Low, Insufficient Information.'),
    roiPotential: str('Preliminary ROI potential. One of: High, Medium, Low, Cannot Determine.'),
    topRisks: arr(
      obj(
        {
          risk: str('The risk.'),
          impact: str('One of: Critical, High, Medium, Low.'),
          likelihood: str('One of: Low, Medium, High.'),
          mitigation: str('How to mitigate.'),
        },
        ['risk', 'impact', 'likelihood', 'mitigation']
      ),
      'Top risks (target 3).'
    ),
    improvementOpportunities: arr(
      obj(
        {
          area: str('Architecture area.'),
          recommendation: str('Concrete recommendation.'),
          expectedBenefit: str('Expected benefit.'),
        },
        ['area', 'recommendation', 'expectedBenefit']
      ),
      'Improvement opportunities (target 3).'
    ),
    recommendedNextSteps: arr(str('An actionable next step.'), 'Recommended next steps.'),
    diagramObservations: arr(str('A fact directly visible in the diagram.'), 'Facts observed directly in the diagram.'),
    assumptions: arr(str('An inference NOT directly visible in the diagram.'), 'Assumptions made.'),
    limitations: arr(str('A limitation of this preliminary analysis.'), 'Limitations.'),
  },
  [
    'architectureSummary',
    'technologies',
    'components',
    'strengths',
    'weaknesses',
    'aiOpportunities',
    'feasibilityRating',
    'roiPotential',
    'topRisks',
    'improvementOpportunities',
    'recommendedNextSteps',
    'diagramObservations',
    'assumptions',
    'limitations',
  ]
);

// ---------------------------------------------------------------------------
// Workflow B - detailed
// ---------------------------------------------------------------------------

const moneyFigure = obj(
  {
    min: { type: 'NUMBER', description: 'Lower bound, or null if unknown.', nullable: true },
    max: { type: 'NUMBER', description: 'Upper bound, or null if unknown.', nullable: true },
    currency: str('ISO currency code, e.g. USD.'),
    basis: str('One of: verified (customer-provided), estimate (reasoned estimate), unknown (cannot be responsibly estimated).'),
    notes: str('Basis of the figure and what data would improve it.'),
  },
  ['min', 'max', 'currency', 'basis'],
  'A monetary figure. Use basis=unknown with null min/max when data is insufficient; never invent numbers.'
);

export const detailedResponseSchema: Schema = obj(
  {
    executiveSummary: str('Executive summary for business decision makers.'),
    architectureAnalysis: str('Thorough analysis of the existing architecture.'),
    componentAnalyses: arr(
      obj(
        {
          component: str('Component name.'),
          category: str('Category (compute, data, integration, security, etc.).'),
          analysis: str('Component-specific analysis.'),
          risks: arr(str('A risk for this component.'), 'Risks.'),
          recommendations: arr(str('A recommendation.'), 'Recommendations.'),
        },
        ['component', 'category', 'analysis', 'risks', 'recommendations']
      ),
      'Component-by-component analysis.'
    ),
    feasibilityAssessment: obj(
      {
        rating: str('One of: High, Medium, Low, Insufficient Information.'),
        rationale: str('Why.'),
        conditionsForSuccess: arr(str('A condition required for success.'), 'Conditions.'),
      },
      ['rating', 'rationale', 'conditionsForSuccess']
    ),
    gaps: arr(
      obj(
        {
          area: str('Architecture area with the gap.'),
          description: str('Description of the gap or bottleneck.'),
          severity: str('One of: Critical, High, Medium, Low.'),
          recommendation: str('How to close the gap.'),
        },
        ['area', 'description', 'severity', 'recommendation']
      ),
      'Architecture gaps and bottlenecks.'
    ),
    aiOpportunities: arr(
      obj(
        {
          title: str('Short title.'),
          description: str('Detailed description.'),
          feasibility: str('One of: High, Medium, Low, Insufficient Information.'),
          implementationComplexity: str('One of: Low, Medium, High.'),
          expectedBusinessValue: str('Expected business value.'),
          prerequisites: arr(str('A prerequisite.'), 'Prerequisites.'),
        },
        ['title', 'description', 'feasibility', 'implementationComplexity', 'expectedBusinessValue', 'prerequisites']
      ),
      'AI integration opportunities.'
    ),
    targetArchitecture: obj(
      {
        description: str('Description of the recommended target architecture.'),
        keyComponents: arr(str('A key component of the target architecture.'), 'Key components.'),
        proposedChanges: arr(str('A change from current to target.'), 'Proposed changes.'),
        migrationNotes: str('Migration considerations.'),
        mermaidDiagram: nullableStr(
          'Valid Mermaid "flowchart TD" source refining the customer presented architecture (keep customer components as nodes, mark additions with " [NEW]" labels). Use null when no concrete improvement opportunity exists.'
        ),
      },
      ['description', 'keyComponents', 'proposedChanges', 'migrationNotes', 'mermaidDiagram']
    ),
    technologyRecommendations: arr(
      obj(
        {
          area: str('Technology area.'),
          recommendation: str('Recommended technology or approach.'),
          rationale: str('Why.'),
        },
        ['area', 'recommendation', 'rationale']
      ),
      'Technology recommendations.'
    ),
    costEstimates: obj(
      {
        assumptions: arr(str('A cost estimation assumption.'), 'Assumptions underlying all figures.'),
        currentInfrastructureMonthly: moneyFigure,
        targetInfrastructureMonthly: moneyFigure,
        llmCostsMonthly: moneyFigure,
        implementationCost: moneyFigure,
        ongoingOperatingCostMonthly: moneyFigure,
      },
      ['assumptions', 'currentInfrastructureMonthly', 'targetInfrastructureMonthly', 'llmCostsMonthly', 'implementationCost', 'ongoingOperatingCostMonthly']
    ),
    roiAnalysis: obj(
      {
        scenarios: arr(
          obj(
            {
              name: str('One of: conservative, moderate, optimistic.'),
              annualOperationalSavings: moneyFigure,
              requiredInvestment: moneyFigure,
              paybackPeriodMonths: { type: 'INTEGER', description: 'Payback period in months, or null if not calculable.', nullable: true },
              rationale: str('Basis for this scenario.'),
            },
            ['name', 'annualOperationalSavings', 'requiredInvestment', 'paybackPeriodMonths', 'rationale']
          ),
          'ROI scenarios (conservative, moderate, optimistic).'
        ),
        assumptions: arr(str('An ROI assumption.'), 'ROI assumptions.'),
        paybackCalculable: bool('Whether a payback period could be calculated from available data.'),
        insufficientDataNotes: arr(str('A note about missing financial data.'), 'Notes on insufficient data.'),
      },
      ['scenarios', 'assumptions', 'paybackCalculable', 'insufficientDataNotes']
    ),
    implementationComplexity: obj(
      {
        rating: str('One of: Low, Medium, High.'),
        rationale: str('Why.'),
        estimatedPhases: int('Estimated number of implementation phases.'),
        keyDependencies: arr(str('A key dependency.'), 'Key dependencies.'),
      },
      ['rating', 'rationale', 'estimatedPhases', 'keyDependencies']
    ),
    securityCompliance: obj(
      {
        considerations: arr(str('A security/compliance consideration.'), 'Considerations.'),
        potentialGaps: arr(str('A potential gap.'), 'Potential gaps.'),
        recommendations: arr(str('A recommendation.'), 'Recommendations.'),
      },
      ['considerations', 'potentialGaps', 'recommendations']
    ),
    risks: arr(
      obj(
        {
          risk: str('The risk.'),
          likelihood: str('One of: Low, Medium, High.'),
          impact: str('One of: Critical, High, Medium, Low.'),
          mitigation: str('Mitigation.'),
        },
        ['risk', 'likelihood', 'impact', 'mitigation']
      ),
      'Risk assessment.'
    ),
    roadmap: arr(
      obj(
        {
          phaseNumber: int('Phase number, starting at 1.'),
          title: str('Phase title.'),
          suggestedDuration: str('Suggested duration, e.g. "4-6 weeks".'),
          activities: arr(str('An activity.'), 'Activities.'),
          expectedOutcomes: arr(str('An expected outcome.'), 'Expected outcomes.'),
        },
        ['phaseNumber', 'title', 'suggestedDuration', 'activities', 'expectedOutcomes']
      ),
      'Implementation roadmap phases.'
    ),
    finalRecommendations: arr(str('A final recommendation.'), 'Final recommendations.'),
    assumptions: arr(str('A global assumption of this assessment.'), 'Assumptions.'),
    dataQuality: obj(
      {
        verifiedInputs: arr(str('A verified (customer-provided) input.'), 'Verified inputs.'),
        estimates: arr(str('An estimate produced by the analysis.'), 'Estimates.'),
        missingInformation: arr(str('A piece of missing information.'), 'Missing information.'),
      },
      ['verifiedInputs', 'estimates', 'missingInformation']
    ),
  },
  [
    'executiveSummary',
    'architectureAnalysis',
    'componentAnalyses',
    'feasibilityAssessment',
    'gaps',
    'aiOpportunities',
    'targetArchitecture',
    'technologyRecommendations',
    'costEstimates',
    'roiAnalysis',
    'implementationComplexity',
    'securityCompliance',
    'risks',
    'roadmap',
    'finalRecommendations',
    'assumptions',
    'dataQuality',
  ]
);

// ---------------------------------------------------------------------------
// Workflow C - executive brief (concise, card-based)
// ---------------------------------------------------------------------------

export const executiveResponseSchema: Schema = obj(
  {
    headline: str('One-line overall verdict (<= 20 words).'),
    summary: str('3-5 sentence summary of the reasoning behind the verdict (<= 120 words).'),
    cards: arr(
      obj(
        {
          label: str('Short card label (<= 6 words), e.g. "Technical feasibility".'),
          value: str('Short rating or figure shown large, e.g. "Medium", "3 major risks", "Unknown".'),
          detail: str('One-sentence supporting detail (<= 25 words). Never invent financial figures.'),
        },
        ['label', 'value', 'detail']
      ),
      'Weight cards (4-6): technical feasibility, ROI potential, implementation complexity, top risk, one business-specific finding.'
    ),
    keyFindings: arr(
      obj(
        {
          finding: str('One-line finding (<= 20 words).'),
          status: str('One of: strength, watch, critical.'),
        },
        ['finding', 'status']
      ),
      'Key findings with status (3-5).'
    ),
    topRisks: arr(
      obj(
        {
          risk: str('The risk (<= 20 words).'),
          impact: str('One of: Critical, High, Medium, Low.'),
        },
        ['risk', 'impact']
      ),
      'Top risks (exactly 3).'
    ),
    recommendedNextSteps: arr(str('An actionable next step (<= 20 words).'), 'Recommended next steps (3-5).'),
  },
  ['headline', 'summary', 'cards', 'keyFindings', 'topRisks', 'recommendedNextSteps']
);