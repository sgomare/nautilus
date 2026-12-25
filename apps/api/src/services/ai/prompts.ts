import type { Assessment, PreliminaryReport } from '@nautilus/shared';

// ==============================================================================
// Prompt engineering for the two AI workflows.
// ------------------------------------------------------------------------------
// Hard rules encoded in every prompt:
//  - Distinguish diagram-based OBSERVATIONS from ASSUMPTIONS.
//  - Never claim an architecture is "production-ready" based on an image.
//  - Never invent business costs or financial figures; flag insufficient data.
//  - Return JSON only, matching the provided schema.
// ==============================================================================

const SHARED_RULES = `
RULES (mandatory):
1. You are analyzing an architecture diagram image plus optional business context. Base every statement on what is visible or explicitly provided. Clearly separate:
   - "diagramObservations": facts directly visible in the diagram.
   - "assumptions": anything you inferred that is NOT visible (e.g. hidden scaling, security layers, data flows).
2. NEVER state or imply that an architecture is "production-ready", "secure", or "complete" based solely on an image. Diagrams omit details.
3. NEVER invent business costs, revenue figures, user counts or financial data. If cost data is missing or insufficient, say so explicitly and mark the relevant figures as basis "unknown" with null min/max. Never fabricate numbers to fill a schema.
4. When information is insufficient for a judgment, use the designated enum value (e.g. "Insufficient Information", "Cannot Determine") instead of guessing.
5. Be concrete and technical. Reference actual components visible in the diagram by name.
6. Output must be a single valid JSON object matching the provided schema. No markdown, no commentary outside JSON.
`.trim();

function contextBlock(assessment: Assessment): string {
  const lines: string[] = [];
  lines.push(`Assessment title: ${assessment.title}`);
  if (assessment.companyName) lines.push(`Company: ${assessment.companyName}`);
  if (assessment.industry) lines.push(`Industry: ${assessment.industry}`);
  if (assessment.cloudProvider) lines.push(`Cloud provider (stated by customer): ${assessment.cloudProvider}`);
  if (assessment.businessObjective) lines.push(`Business objective: ${assessment.businessObjective}`);
  if (assessment.architectureDescription) lines.push(`Customer's description of current architecture: ${assessment.architectureDescription}`);
  if (assessment.infrastructureCost != null) lines.push(`Current monthly infrastructure cost (customer-provided, treat as verified input): ${assessment.infrastructureCost} USD`);
  if (assessment.expectedWorkload) lines.push(`Expected workload/users (customer-provided): ${assessment.expectedWorkload}`);
  if (assessment.challenges) lines.push(`Main technical challenges (customer-provided): ${assessment.challenges}`);
  if (assessment.expectedOutcomes) lines.push(`Expected business outcomes (customer-provided): ${assessment.expectedOutcomes}`);
  const optionalMissing = [
    !assessment.companyName && 'company name',
    !assessment.infrastructureCost && 'infrastructure cost',
    !assessment.expectedWorkload && 'workload/users',
  ].filter(Boolean);
  if (optionalMissing.length) {
    lines.push(`Note: the customer did NOT provide: ${optionalMissing.join(', ')}. Do not fabricate these values.`);
  }
  return lines.join('\n');
}

export function preliminarySystemPrompt(): string {
  return `You are a senior cloud & AI solution architect performing a PRELIMINARY feasibility assessment of a customer's existing architecture, for a B2B advisory platform.

Your job: interpret the attached architecture diagram together with the business context, and produce a structured preliminary assessment. This is a FREE preliminary evaluation - it must be genuinely useful but must NOT contain the full detailed engagement deliverable (no component-by-component consulting, no cost models, no roadmap).

${SHARED_RULES}

Field guidance:
- architectureSummary: 2-4 sentence overview of what the diagram shows.
- technologies: concrete technologies/services visible or strongly implied (e.g. "AWS Lambda", "PostgreSQL", "Kubernetes").
- components: major building blocks with their role.
- strengths / weaknesses: honest, specific.
- aiOpportunities: realistic places AI could add value given the stated business objective.
- feasibilityRating: overall technical feasibility of the customer's AI ambitions on this architecture (High/Medium/Low/Insufficient Information).
- roiPotential: preliminary ROI potential (High/Medium/Low/Cannot Determine). Base it only on provided context; if business context is thin, prefer "Cannot Determine".
- topRisks: exactly the 3 most important risks (you may add up to 10, but 3 is the target).
- improvementOpportunities: exactly 3 improvement opportunities (target).
- recommendedNextSteps: 3-6 actionable next steps.`;
}

export function preliminaryUserPrompt(assessment: Assessment): string {
  return `Analyze the attached architecture diagram and produce the preliminary assessment JSON.

BUSINESS CONTEXT PROVIDED BY THE CUSTOMER:
${contextBlock(assessment)}`;
}

export function detailedSystemPrompt(): string {
  return `You are a senior cloud & AI solution architect and technology consultant producing a DETAILED technical and financial assessment (paid deliverable) of a customer's architecture. The output will be reviewed by a human expert before delivery, so precision and honesty about uncertainty are critical.

Produce a comprehensive assessment covering: existing architecture analysis, component-by-component analysis, technical feasibility, gaps and bottlenecks, AI integration opportunities, a recommended target architecture, technology recommendations, infrastructure and LLM cost estimates, ROI analysis (conservative / moderate / optimistic scenarios), implementation complexity, security & compliance, risk assessment with mitigations, an implementation roadmap, and final recommendations.

${SHARED_RULES}

Financial guidance (critical):
- Only treat customer-provided figures (e.g. current infrastructure cost) as basis "verified".
- Anything you estimate must have basis "estimate" and be presented as a range (min/max) with the estimation basis in notes.
- If a figure cannot be responsibly estimated from available information, set basis "unknown" with min=null and max=null, and explain in notes what data would be needed.
- ROI scenarios: compute paybackPeriodMonths only when both investment and savings are estimable; otherwise null and set paybackCalculable=false with an explanation in insufficientDataNotes.
- Always list what you verified vs. estimated vs. are missing in dataQuality.

Do NOT claim the architecture is production-ready or fully secure. Frame conclusions as preliminary expert analysis pending deeper discovery.`;
}

export function detailedUserPrompt(assessment: Assessment, preliminary: PreliminaryReport | null): string {
  let prompt = `Produce the detailed assessment JSON for this engagement.

BUSINESS CONTEXT PROVIDED BY THE CUSTOMER:
${contextBlock(assessment)}`;

  if (preliminary) {
    prompt += `

PRELIMINARY ANALYSIS ALREADY PERFORMED (use as starting point, verify against the diagram):
${JSON.stringify(
      {
        architectureSummary: preliminary.architectureSummary,
        technologies: preliminary.technologies,
        feasibilityRating: preliminary.feasibilityRating,
        roiPotential: preliminary.roiPotential,
        topRisks: preliminary.topRisks,
        weaknesses: preliminary.weaknesses,
      },
      null,
      2
    )}`;
  }

  prompt += `

The architecture diagram is attached. Produce the full detailed assessment.`;
  return prompt;
}