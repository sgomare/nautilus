import { z } from 'zod';
import { CLOUD_PROVIDERS } from './types';

// ==============================================================================
// Request validation schemas (used by the API; types inferred here are shared
// with the frontend so both sides agree on payloads).
// ==============================================================================

const trimmed = (min: number, max: number) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .transform((s) => s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, ''));

const optionalTrimmed = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((s) => (s.length === 0 ? undefined : s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')))
    .optional();

// --- Assessments ----------------------------------------------------------------

export const createAssessmentSchema = z.object({
  title: trimmed(3, 200),
});
export type CreateAssessmentInput = z.infer<typeof createAssessmentSchema>;

export const attachFileSchema = z.object({
  path: z.string().min(3).max(500),
  fileName: z.string().min(1).max(300),
  originalName: z.string().min(1).max(300),
  contentType: z.enum(['image/png', 'image/jpeg', 'application/pdf']),
  sizeBytes: z.number().int().positive().max(20 * 1024 * 1024),
});
export type AttachFileInput = z.infer<typeof attachFileSchema>;

export const businessContextSchema = z.object({
  companyName: optionalTrimmed(200),
  industry: optionalTrimmed(100),
  businessObjective: optionalTrimmed(4000),
  architectureDescription: optionalTrimmed(8000),
  cloudProvider: z.enum(CLOUD_PROVIDERS).optional(),
  infrastructureCost: z.number().min(0).max(100_000_000).nullable().optional(),
  expectedWorkload: optionalTrimmed(500),
  challenges: optionalTrimmed(4000),
  expectedOutcomes: optionalTrimmed(4000),
});
export type BusinessContextInput = z.infer<typeof businessContextSchema>;

// Fields required before an assessment may be submitted for AI analysis.
export const REQUIRED_CONTEXT_FIELDS = ['industry', 'businessObjective', 'cloudProvider'] as const;

// --- Payments ---------------------------------------------------------------------

export const checkoutSchema = z.object({
  tier: z.enum(['detailed', 'executive', 'expert']),
});
export type CheckoutInput = z.infer<typeof checkoutSchema>;

// --- Admin --------------------------------------------------------------------------

export const adminReportEditSchema = z.object({
  reviewerNotes: optionalTrimmed(8000),
  comment: optionalTrimmed(4000),
  content: z
    .object({
      executiveSummary: z.string().max(20000).optional(),
      architectureAnalysis: z.string().max(40000).optional(),
      finalRecommendations: z.array(z.string().max(4000)).max(50).optional(),
      assumptions: z.array(z.string().max(2000)).max(100).optional(),
      reviewerNotesOverride: z.string().max(8000).optional(),
    })
    .optional(),
});
export type AdminReportEditInput = z.infer<typeof adminReportEditSchema>;

export const adminExecutiveReportEditSchema = z.object({
  reviewerNotes: optionalTrimmed(8000),
  comment: optionalTrimmed(4000),
  content: z
    .object({
      headline: z.string().max(2000).optional(),
      summary: z.string().max(4000).optional(),
      recommendedNextSteps: z.array(z.string().max(2000)).max(20).optional(),
      reviewerNotesOverride: z.string().max(8000).optional(),
    })
    .optional(),
});
export type AdminExecutiveReportEditInput = z.infer<typeof adminExecutiveReportEditSchema>;

export const requestChangesSchema = z.object({
  message: trimmed(5, 4000),
});
export type RequestChangesInput = z.infer<typeof requestChangesSchema>;

export const regenerateSchema = z.object({
  reportType: z.enum(['preliminary', 'detailed', 'executive']),
});
export type RegenerateInput = z.infer<typeof regenerateSchema>;

export const pricingUpdateSchema = z.object({
  detailedPriceUsd: z.number().min(1).max(100_000),
  executivePriceUsd: z.number().min(1).max(100_000),
  expertPriceUsd: z.number().min(1).max(100_000),
});
export type PricingUpdateInput = z.infer<typeof pricingUpdateSchema>;

export const updateRoleSchema = z.object({
  role: z.enum(['customer', 'administrator', 'reviewer']),
});
export type UpdateRoleInput = z.infer<typeof updateRoleSchema>;

export const updateProfileSchema = z.object({
  displayName: optionalTrimmed(120),
});
export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;

// ==============================================================================
// API error envelope
// ==============================================================================

export interface ApiErrorBody {
  error: {
    message: string;
    code?: string;
    details?: unknown;
  };
}