import type { AssessmentStatus, ReviewStatus } from './types';

// ==============================================================================
// Assessment lifecycle statuses
// ==============================================================================

export const ASSESSMENT_STATUSES = [
  'Draft',
  'Submitted',
  'Analyzing',
  'Preliminary Ready',
  'Awaiting Payment',
  'Paid',
  'Generating Detailed Report',
  'Generating Executive Report',
  'Pending Human Review',
  'Changes Requested',
  'Approved',
  'Delivered',
  'Failed',
] as const;

/** Allowed status transitions. Every write must pass through
 *  `assertTransition()` on the backend so the audit trail stays consistent. */
export const STATUS_TRANSITIONS: Record<AssessmentStatus, AssessmentStatus[]> = {
  Draft: ['Submitted'],
  Submitted: ['Analyzing', 'Failed'],
  Analyzing: ['Preliminary Ready', 'Failed'],
  'Preliminary Ready': ['Awaiting Payment', 'Paid', 'Failed'],
  'Awaiting Payment': ['Paid', 'Preliminary Ready', 'Failed'],
  Paid: ['Generating Detailed Report', 'Generating Executive Report', 'Failed'],
  'Generating Detailed Report': ['Pending Human Review', 'Failed'],
  'Generating Executive Report': ['Pending Human Review', 'Failed'],
  'Pending Human Review': ['Approved', 'Changes Requested'],
  'Changes Requested': ['Pending Human Review', 'Failed'],
  Approved: ['Delivered'],
  Delivered: [],
  Failed: ['Submitted', 'Analyzing'],
};

export function canTransition(from: AssessmentStatus, to: AssessmentStatus): boolean {
  return (STATUS_TRANSITIONS[from] ?? []).includes(to);
}

export const STATUS_LABELS: Record<AssessmentStatus, string> = {
  Draft: 'Draft',
  Submitted: 'Submitted',
  Analyzing: 'AI analyzing…',
  'Preliminary Ready': 'Preliminary results ready',
  'Awaiting Payment': 'Awaiting payment',
  Paid: 'Paid',
  'Generating Detailed Report': 'Generating detailed report…',
  'Generating Executive Report': 'Generating executive report…',
  'Pending Human Review': 'Pending human review',
  'Changes Requested': 'Changes requested',
  Approved: 'Approved',
  Delivered: 'Delivered',
  Failed: 'Failed',
};

/** Statuses considered "in-flight" (used for polling / progress UI). */
export const IN_FLIGHT_STATUSES: AssessmentStatus[] = [
  'Submitted',
  'Analyzing',
  'Paid',
  'Generating Detailed Report',
  'Generating Executive Report',
];

export const REVIEW_STATUS_LABELS: Record<ReviewStatus, string> = {
  not_started: 'Not started',
  pending: 'Awaiting reviewer',
  in_review: 'In review',
  changes_requested: 'Changes requested',
  approved: 'Approved',
};

// ==============================================================================
// Upload constraints
// ==============================================================================

export const ALLOWED_UPLOAD_TYPES = ['image/png', 'image/jpeg', 'application/pdf'] as const;
export const ALLOWED_UPLOAD_EXTENSIONS = ['png', 'jpg', 'jpeg', 'pdf'] as const;
export const DEFAULT_MAX_UPLOAD_BYTES = 20 * 1024 * 1024; // 20 MB

// ==============================================================================
// Audit actions (free-form strings; kept here for consistency)
// ==============================================================================

export const AUDIT_ACTIONS = {
  ASSESSMENT_CREATED: 'assessment.created',
  FILE_ATTACHED: 'assessment.file_attached',
  CONTEXT_UPDATED: 'assessment.context_updated',
  SUBMITTED: 'assessment.submitted',
  ANALYSIS_STARTED: 'analysis.preliminary_started',
  PRELIMINARY_READY: 'analysis.preliminary_ready',
  ANALYSIS_FAILED: 'analysis.failed',
  CHECKOUT_CREATED: 'payment.checkout_created',
  PAYMENT_PAID: 'payment.paid',
  PAYMENT_FAILED: 'payment.failed',
  PAYMENT_SIMULATED: 'payment.simulated',
  DETAILED_STARTED: 'analysis.detailed_started',
  DETAILED_READY: 'analysis.detailed_ready',
  EXECUTIVE_STARTED: 'analysis.executive_started',
  EXECUTIVE_READY: 'analysis.executive_ready',
  REPORT_EDITED: 'report.edited',
  REPORT_APPROVED: 'report.approved',
  CHANGES_REQUESTED: 'report.changes_requested',
  PDF_GENERATED: 'report.pdf_generated',
  REPORT_SENT: 'report.sent',
  REGENERATED: 'analysis.regenerated',
  ACCOUNT_DELETED: 'account.deleted',
} as const;

// ==============================================================================
// Defaults
// ==============================================================================

export const DEFAULT_DETAILED_PRICE_USD = 39;
export const DEFAULT_EXECUTIVE_PRICE_USD = 199;
export const DEFAULT_EXPERT_PRICE_USD = 149;