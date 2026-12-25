// ==============================================================================
// Core domain types shared by the web app and the API.
// ==============================================================================

export type UserRole = 'customer' | 'administrator' | 'reviewer';

export const CLOUD_PROVIDERS = ['AWS', 'Azure', 'GCP', 'Hybrid', 'Other'] as const;
export type CloudProvider = (typeof CLOUD_PROVIDERS)[number];

export const INDUSTRIES = [
  'Financial Services',
  'Healthcare',
  'Retail & E-commerce',
  'Manufacturing',
  'Logistics & Supply Chain',
  'Media & Entertainment',
  'Education',
  'Public Sector',
  'Energy & Utilities',
  'Telecommunications',
  'Real Estate',
  'Insurance',
  'Legal',
  'Travel & Hospitality',
  'SaaS / Technology',
  'Other',
] as const;

export type FeasibilityRating = 'High' | 'Medium' | 'Low' | 'Insufficient Information';
export type RoiPotential = 'High' | 'Medium' | 'Low' | 'Cannot Determine';
export type Severity = 'Critical' | 'High' | 'Medium' | 'Low';
export type Complexity = 'Low' | 'Medium' | 'High';
export type Likelihood = 'Low' | 'Medium' | 'High';
export type DataBasis = 'verified' | 'estimate' | 'unknown';

/** Assessment lifecycle status. Source of truth for the state machine is
 *  STATUS_TRANSITIONS in constants.ts. */
export type AssessmentStatus =
  | 'Draft'
  | 'Submitted'
  | 'Analyzing'
  | 'Preliminary Ready'
  | 'Awaiting Payment'
  | 'Paid'
  | 'Generating Detailed Report'
  | 'Generating Executive Report'
  | 'Pending Human Review'
  | 'Changes Requested'
  | 'Approved'
  | 'Delivered'
  | 'Failed';

// ---------------------------------------------------------------------------
// User
// ---------------------------------------------------------------------------

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  role: UserRole;
  createdAt: string;
  updatedAt?: string;
  deletedAt?: string;
}

// ---------------------------------------------------------------------------
// Assessment
// ---------------------------------------------------------------------------

export interface ArchitectureFile {
  /** Storage object path, e.g. assessments/{uid}/{assessmentId}/diagram.png */
  path: string;
  fileName: string;
  originalName: string;
  contentType: 'image/png' | 'image/jpeg' | 'application/pdf';
  sizeBytes: number;
}

export interface Assessment {
  id: string;
  userId: string;
  title: string;
  companyName?: string;
  industry?: string;
  businessObjective?: string;
  architectureDescription?: string;
  cloudProvider?: CloudProvider;
  /** Monthly infrastructure cost in USD, if the customer is willing to share it. */
  infrastructureCost?: number | null;
  expectedWorkload?: string;
  challenges?: string;
  expectedOutcomes?: string;
  file: ArchitectureFile | null;
  status: AssessmentStatus;
  /** Tier of the paid report purchased for this assessment (if any). */
  purchasedTier?: 'detailed' | 'executive' | 'expert' | null;
  createdAt: string;
  updatedAt: string;
  submittedAt?: string;
  completedAt?: string;
  /** Set when preliminary analysis failed; shown to the customer. */
  lastError?: string;
}

/** Lightweight row used in lists/dashboards (assessment + derived counters). */
export interface AssessmentSummary extends Assessment {
  hasPreliminary: boolean;
  hasDetailed: boolean;
  hasExecutive: boolean;
  detailedReviewStatus?: ReviewStatus;
  executiveReviewStatus?: ReviewStatus;
  paymentStatus?: PaymentStatus;
  reportAvailable: boolean;
}

// ---------------------------------------------------------------------------
// Preliminary (free) report - Workflow A
// ---------------------------------------------------------------------------

export interface AiComponent {
  name: string;
  type: string;
  role: string;
  observations: string;
}

export interface AiOpportunity {
  title: string;
  description: string;
  feasibility: FeasibilityRating;
  implementationComplexity: Complexity;
}

export interface AiRisk {
  risk: string;
  impact: Severity;
  likelihood: Likelihood;
  mitigation: string;
}

export interface AiImprovement {
  area: string;
  recommendation: string;
  expectedBenefit: string;
}

export interface AiUsage {
  model: string;
  promptTokenCount?: number;
  candidatesTokenCount?: number;
  totalTokenCount?: number;
  generatedAt: string;
}

export interface PreliminaryReport {
  id: string;
  assessmentId: string;
  architectureSummary: string;
  technologies: string[];
  components: AiComponent[];
  strengths: string[];
  weaknesses: string[];
  aiOpportunities: AiOpportunity[];
  feasibilityRating: FeasibilityRating;
  roiPotential: RoiPotential;
  topRisks: AiRisk[];
  improvementOpportunities: AiImprovement[];
  recommendedNextSteps: string[];
  diagramObservations: string[];
  assumptions: string[];
  limitations: string[];
  /** Original model response, stored verbatim for auditability. */
  rawResponse: unknown;
  usage: AiUsage;
  createdAt: string;
}

// ---------------------------------------------------------------------------
// Detailed (paid) report - Workflow B
// ---------------------------------------------------------------------------

/** A monetary figure. `unknown` basis means the AI could not determine it and
 *  deliberately did NOT invent a number. */
export interface MoneyFigure {
  min: number | null;
  max: number | null;
  currency: string;
  basis: DataBasis;
  notes?: string;
}

export interface ComponentAnalysis {
  component: string;
  category: string;
  analysis: string;
  risks: string[];
  recommendations: string[];
}

export interface Gap {
  area: string;
  description: string;
  severity: Severity;
  recommendation: string;
}

export interface DetailedAiOpportunity extends AiOpportunity {
  expectedBusinessValue: string;
  prerequisites: string[];
}

export interface TargetArchitecture {
  description: string;
  keyComponents: string[];
  proposedChanges: string[];
  migrationNotes: string;
  /** Mermaid flowchart refining the customer's presented architecture.
   *  Rendered live on the web; embedded as a source block in the PDF. */
  mermaidDiagram?: string;
}

export interface TechnologyRecommendation {
  area: string;
  recommendation: string;
  rationale: string;
}

export interface CostEstimates {
  assumptions: string[];
  currentInfrastructureMonthly: MoneyFigure | null;
  targetInfrastructureMonthly: MoneyFigure | null;
  llmCostsMonthly: MoneyFigure | null;
  implementationCost: MoneyFigure | null;
  ongoingOperatingCostMonthly: MoneyFigure | null;
}

export interface RoiScenario {
  name: 'conservative' | 'moderate' | 'optimistic';
  annualOperationalSavings: MoneyFigure | null;
  requiredInvestment: MoneyFigure | null;
  paybackPeriodMonths: number | null;
  rationale: string;
}

export interface RoiAnalysis {
  scenarios: RoiScenario[];
  assumptions: string[];
  paybackCalculable: boolean;
  insufficientDataNotes: string[];
}

export interface ImplementationComplexityAssessment {
  rating: Complexity;
  rationale: string;
  estimatedPhases: number;
  keyDependencies: string[];
}

export interface SecurityCompliance {
  considerations: string[];
  potentialGaps: string[];
  recommendations: string[];
}

export interface RoadmapPhase {
  phaseNumber: number;
  title: string;
  suggestedDuration: string;
  activities: string[];
  expectedOutcomes: string[];
}

export interface DataQuality {
  verifiedInputs: string[];
  estimates: string[];
  missingInformation: string[];
}

/** The editable body of a detailed report (AI-generated, then human-refined). */
export interface DetailedReportContent {
  executiveSummary: string;
  architectureAnalysis: string;
  componentAnalyses: ComponentAnalysis[];
  feasibilityAssessment: { rating: FeasibilityRating; rationale: string; conditionsForSuccess: string[] };
  gaps: Gap[];
  aiOpportunities: DetailedAiOpportunity[];
  targetArchitecture: TargetArchitecture;
  technologyRecommendations: TechnologyRecommendation[];
  costEstimates: CostEstimates;
  roiAnalysis: RoiAnalysis;
  implementationComplexity: ImplementationComplexityAssessment;
  securityCompliance: SecurityCompliance;
  risks: AiRisk[];
  roadmap: RoadmapPhase[];
  finalRecommendations: string[];
  assumptions: string[];
  dataQuality: DataQuality;
}

export interface ReviewComment {
  authorId: string;
  authorEmail: string;
  comment: string;
  createdAt: string;
}

export type ReviewStatus =
  | 'not_started'
  | 'pending'
  | 'in_review'
  | 'changes_requested'
  | 'approved';

export interface DetailedReport {
  id: string;
  assessmentId: string;
  /** AI-generated content, stored verbatim. */
  aiGeneratedContent: DetailedReportContent;
  rawResponse: unknown;
  usage: AiUsage;
  /** Fields overridden/edited by a human reviewer (merged over AI content for PDF). */
  reviewerEditedContent?: Partial<DetailedReportContent> | null;
  reviewerNotes?: string;
  reviewStatus: ReviewStatus;
  reviewerId?: string | null;
  reviewComments: ReviewComment[];
  pdfPath?: string | null;
  /** Token embedded in the customer delivery email link. */
  downloadToken?: string | null;
  downloadTokenExpiresAt?: string | null;
  approvedAt?: string | null;
  approvedBy?: string | null;
  deliveredAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

/** The effective report content shown to customers / rendered to PDF. */
export type EffectiveDetailedReport = DetailedReport & {
  content: DetailedReportContent;
};

// ---------------------------------------------------------------------------
// Executive (paid, concise) report - Workflow C
// ------------------------------------------------------------------------------
// Executive-grade deliverable: a one-line verdict, a short summary, a few
// weight cards, key findings with status, top risks and next steps. Stored in
// the executiveReports collection; review/lifecycle fields mirror DetailedReport.
// ---------------------------------------------------------------------------

export type ReportKind = 'detailed' | 'executive';

export interface ExecutiveCard {
  label: string;
  value: string;
  detail: string;
}

export interface ExecutiveKeyFinding {
  finding: string;
  status: 'strength' | 'watch' | 'critical';
}

export interface ExecutiveTopRisk {
  risk: string;
  impact: Severity;
}

export interface ExecutiveReportContent {
  headline: string;
  summary: string;
  cards: ExecutiveCard[];
  keyFindings: ExecutiveKeyFinding[];
  topRisks: ExecutiveTopRisk[];
  recommendedNextSteps: string[];
}

export interface ExecutiveReport {
  id: string;
  assessmentId: string;
  content: ExecutiveReportContent;
  reviewerEditedContent?: Partial<ExecutiveReportContent> | null;
  reviewerNotes?: string;
  reviewStatus: ReviewStatus;
  reviewerId?: string | null;
  reviewComments: ReviewComment[];
  pdfPath?: string | null;
  downloadToken?: string | null;
  downloadTokenExpiresAt?: string | null;
  approvedAt?: string | null;
  approvedBy?: string | null;
  deliveredAt?: string | null;
  rawResponse: unknown;
  usage: AiUsage;
  createdAt: string;
  updatedAt: string;
}

export type EffectiveExecutiveReport = ExecutiveReport & { content: ExecutiveReportContent };

// ---------------------------------------------------------------------------
// Payments
// ---------------------------------------------------------------------------

export type PaymentStatus = 'pending' | 'paid' | 'failed' | 'refunded';

export interface Payment {
  id: string;
  userId: string;
  assessmentId: string;
  amount: number;
  currency: string;
  productTier: 'detailed' | 'executive' | 'expert';
  stripeSessionId?: string | null;
  stripePaymentIntentId?: string | null;
  paymentStatus: PaymentStatus;
  /** 'stripe' when created via Stripe Checkout, 'simulated' in dev mode. */
  mode: 'stripe' | 'simulated';
  failureReason?: string;
  createdAt: string;
  updatedAt: string;
  paidAt?: string | null;
}

// ---------------------------------------------------------------------------
// Audit
// ---------------------------------------------------------------------------

export interface AuditLog {
  logId: string;
  assessmentId: string;
  actorId: string;
  actorEmail?: string;
  actorRole?: UserRole | 'system';
  action: string;
  previousStatus?: AssessmentStatus | null;
  newStatus?: AssessmentStatus | null;
  metadata?: Record<string, unknown>;
  timestamp: string;
}

// ---------------------------------------------------------------------------
// Pricing configuration (admin-editable, stored in config/pricing)
// ---------------------------------------------------------------------------

export interface TierPricing {
  tier: 'free' | 'detailed' | 'executive' | 'expert';
  name: string;
  priceUsd: number;
  currency: 'usd';
  description: string;
  features: string[];
}

export interface PricingConfig {
  currency: 'usd';
  tiers: {
    free: TierPricing;
    detailed: TierPricing;
    executive: TierPricing;
    expert: TierPricing;
  };
  updatedAt: string;
  updatedBy?: string;
}

// ---------------------------------------------------------------------------
// Dashboard aggregates
// ---------------------------------------------------------------------------

export interface CustomerDashboardStats {
  totalAssessments: number;
  completedAssessments: number;
  awaitingReview: number;
  purchasedReports: number;
}

export interface AdminOverviewStats {
  totalCustomers: number;
  totalAssessments: number;
  freeAssessments: number;
  paidAssessments: number;
  revenueUsd: number;
  reportsAwaitingReview: number;
  reportsDelivered: number;
}