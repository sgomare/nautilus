import {
  AUDIT_ACTIONS,
  canTransition,
  type Assessment,
  type AssessmentStatus,
  type DetailedReport,
  type DetailedReportContent,
  type ExecutiveReport,
  type ExecutiveReportContent,
  type PreliminaryReport,
  type ReviewStatus,
} from '@nautilus/shared';
import { db } from '../lib/firebase';
import { ApiError } from '../utils/errors';
import { nowIso } from '../utils/asyncHandler';
import { logAudit } from './audit';
import { generateDetailed, generateExecutive, generatePreliminary } from './ai';
import { enqueueJob } from './jobs';
import { sendEmail, templates } from './email';
import { env } from '../config/env';
import type { AuthUser } from '../types/express';

// ==============================================================================
// Assessment lifecycle service.
// ------------------------------------------------------------------------------
// All status changes flow through transitionAssessment(), which validates the
// transition against the state machine and writes an audit entry. AI jobs are
// enqueued through the in-process queue so HTTP requests return immediately.
// ==============================================================================

export type Actor = Pick<AuthUser, 'uid' | 'email' | 'role'> | { uid: 'system'; email: 'system'; role: 'system' };

const SYSTEM_ACTOR: Actor = { uid: 'system', email: 'system', role: 'system' };

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

export async function getAssessment(id: string): Promise<Assessment> {
  const snap = await db().collection('assessments').doc(id).get();
  if (!snap.exists) throw ApiError.notFound('Assessment not found');
  return { id: snap.id, ...(snap.data() as Omit<Assessment, 'id'>) };
}

export function assertCanAccess(user: AuthUser, assessment: Assessment): void {
  const isStaff = user.role === 'administrator' || user.role === 'reviewer';
  if (assessment.userId !== user.uid && !isStaff) {
    throw ApiError.forbidden('You do not have access to this assessment');
  }
}

export async function latestPreliminaryReport(assessmentId: string): Promise<PreliminaryReport | null> {
  const snap = await db()
    .collection('preliminaryReports')
    .where('assessmentId', '==', assessmentId)
    .orderBy('createdAt', 'desc')
    .limit(1)
    .get();
  if (snap.empty) return null;
  const doc = snap.docs[0];
  return { id: doc.id, ...(doc.data() as Omit<PreliminaryReport, 'id'>) };
}

export async function latestDetailedReport(assessmentId: string): Promise<DetailedReport | null> {
  const snap = await db()
    .collection('detailedReports')
    .where('assessmentId', '==', assessmentId)
    .orderBy('createdAt', 'desc')
    .limit(1)
    .get();
  if (snap.empty) return null;
  const doc = snap.docs[0];
  return { id: doc.id, ...(doc.data() as Omit<DetailedReport, 'id'>) };
}

export async function latestExecutiveReport(assessmentId: string): Promise<ExecutiveReport | null> {
  const snap = await db()
    .collection('executiveReports')
    .where('assessmentId', '==', assessmentId)
    .orderBy('createdAt', 'desc')
    .limit(1)
    .get();
  if (snap.empty) return null;
  const doc = snap.docs[0];
  return { id: doc.id, ...(doc.data() as Omit<ExecutiveReport, 'id'>) };
}

/** Merge AI-generated content with human reviewer edits. */
export function effectiveContent(report: DetailedReport): DetailedReportContent {
  const base = report.aiGeneratedContent;
  const edits = report.reviewerEditedContent ?? {};
  return { ...base, ...edits };
}

/** Merge AI-generated executive content with human reviewer edits. */
export function effectiveExecutiveContent(report: ExecutiveReport): ExecutiveReportContent {
  const base = report.content;
  const edits = report.reviewerEditedContent ?? {};
  return { ...base, ...edits };
}

// ---------------------------------------------------------------------------
// Status transitions (transactional + audited)
// ---------------------------------------------------------------------------

export async function transitionAssessment(
  assessmentId: string,
  to: AssessmentStatus,
  actor: Actor,
  options: { extraUpdates?: Record<string, unknown>; metadata?: Record<string, unknown>; force?: boolean } = {}
): Promise<{ previous: AssessmentStatus; changed: boolean }> {
  const ref = db().collection('assessments').doc(assessmentId);
  let previous!: AssessmentStatus;
  let changed = false;

  await db().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw ApiError.notFound('Assessment not found');
    previous = (snap.data() as Assessment).status;
    if (previous === to) return; // idempotent: no write, no audit
    if (!options.force && !canTransition(previous, to)) {
      throw ApiError.conflict(`Invalid status transition: ${previous} → ${to}`);
    }
    tx.update(ref, {
      status: to,
      updatedAt: nowIso(),
      ...(options.extraUpdates ?? {}),
    });
    changed = true;
  });

  if (changed) {
    await logAudit({
      assessmentId,
      actorId: actor.uid,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: options.metadata?.action ? String(options.metadata.action) : `status.${to.toLowerCase().replace(/\s+/g, '_')}`,
      previousStatus: previous,
      newStatus: to,
      metadata: options.metadata,
    });
  }

  return { previous: previous as AssessmentStatus, changed };
}

// ---------------------------------------------------------------------------
// Creation & wizard steps
// ---------------------------------------------------------------------------

export async function createAssessment(user: AuthUser, title: string): Promise<Assessment> {
  const ref = db().collection('assessments').doc();
  const now = nowIso();
  const assessment: Omit<Assessment, 'id'> = {
    userId: user.uid,
    title,
    file: null,
    status: 'Draft',
    purchasedTier: null,
    createdAt: now,
    updatedAt: now,
  };
  await ref.set(assessment);
  await logAudit({
    assessmentId: ref.id,
    actorId: user.uid,
    actorEmail: user.email,
    actorRole: user.role,
    action: AUDIT_ACTIONS.ASSESSMENT_CREATED,
    newStatus: 'Draft',
  });
  return { id: ref.id, ...assessment };
}

// ---------------------------------------------------------------------------
// Submission & AI workflows
// ---------------------------------------------------------------------------

export async function submitAssessment(user: AuthUser, assessment: Assessment): Promise<void> {
  // Required fields guard (schema enforces presence at the route level too).
  if (!assessment.file) {
    throw ApiError.unprocessable('Please upload your architecture diagram before submitting.');
  }
  const missing: string[] = [];
  if (!assessment.industry) missing.push('industry');
  if (!assessment.businessObjective) missing.push('business objective');
  if (!assessment.cloudProvider) missing.push('cloud provider');
  if (missing.length > 0) {
    throw ApiError.unprocessable(`Please complete the required business context fields: ${missing.join(', ')}.`);
  }

  if (assessment.status !== 'Draft' && assessment.status !== 'Failed') {
    throw ApiError.conflict(`Assessment cannot be submitted from status "${assessment.status}".`);
  }

  await transitionAssessment(assessment.id, 'Submitted', user, {
    extraUpdates: { submittedAt: nowIso(), lastError: null },
    metadata: { action: AUDIT_ACTIONS.SUBMITTED },
  });
  await transitionAssessment(assessment.id, 'Analyzing', user, {
    metadata: { action: AUDIT_ACTIONS.ANALYSIS_STARTED },
  });

  await sendEmail({
    ...templates.assessmentSubmitted(assessment.title),
    to: user.email,
  });

  enqueueJob(() => runPreliminaryAnalysis(assessment.id));
}

/** Workflow A - free preliminary assessment. */
export async function runPreliminaryAnalysis(assessmentId: string): Promise<void> {
  try {
    const assessment = await getAssessment(assessmentId);
    if (!assessment.file) throw new Error('No architecture diagram attached');

    const result = await generatePreliminary(assessment);

    const report: Omit<PreliminaryReport, 'id'> = {
      assessmentId,
      ...result.data,
      rawResponse: safeStringify(result.raw),
      usage: result.usage,
      createdAt: nowIso(),
    };
    await db().collection('preliminaryReports').add(report);

    await transitionAssessment(assessmentId, 'Preliminary Ready', SYSTEM_ACTOR, {
      metadata: { action: AUDIT_ACTIONS.PRELIMINARY_READY },
    });

    const customerEmail = await getUserEmail(assessment.userId);
    if (customerEmail) {
      await sendEmail({
        ...templates.preliminaryReady(assessment.title, assessmentId),
        to: customerEmail,
      });
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    // eslint-disable-next-line no-console
    console.error(`[analysis] Preliminary analysis failed for ${assessmentId}:`, err);
    try {
      await transitionAssessment(assessmentId, 'Failed', SYSTEM_ACTOR, {
        extraUpdates: { lastError: message.slice(0, 500) },
        metadata: { action: AUDIT_ACTIONS.ANALYSIS_FAILED, error: message.slice(0, 500) },
      });
    } catch {
      // Assessment may have been deleted mid-flight; nothing else to do.
    }
  }
}

/** Workflow B - paid detailed assessment. Triggered ONLY after verified payment.
 *  `force` is used by administrators for explicit regeneration: it bypasses the
 *  duplicate guard and the Paid-status check, and replaces any existing report. */
export async function runDetailedAnalysis(
  assessmentId: string,
  options: { force?: boolean } = {}
): Promise<void> {
  try {
    const assessment = await getAssessment(assessmentId);

    // Duplicate-generation guard: never regenerate over an existing report
    // unless explicitly forced by an administrator.
    const existing = await latestDetailedReport(assessmentId);
    if (existing && !options.force) {
      // eslint-disable-next-line no-console
      console.log(`[analysis] Detailed report already exists for ${assessmentId}; skipping duplicate generation.`);
      return;
    }
    if (existing && options.force) {
      // Archive the previous report by removing it (and its PDF) so the new
      // generation starts from a clean slate.
      if (existing.pdfPath) {
        const { deleteFiles } = await import('./storage');
        await deleteFiles([existing.pdfPath]);
      }
      await db().collection('detailedReports').doc(existing.id).delete();
    }

    if (!options.force && assessment.status !== 'Paid' && assessment.status !== 'Failed') {
      throw new Error(`Detailed analysis requires a Paid assessment (current status: ${assessment.status})`);
    }

    if (assessment.status !== 'Generating Detailed Report') {
      await transitionAssessment(assessmentId, 'Generating Detailed Report', SYSTEM_ACTOR, {
        metadata: { action: options.force ? AUDIT_ACTIONS.REGENERATED : AUDIT_ACTIONS.DETAILED_STARTED },
      });
    }

    const preliminary = await latestPreliminaryReport(assessmentId);
    const result = await generateDetailed(assessment, preliminary);

    const now = nowIso();
    const report: Omit<DetailedReport, 'id'> = {
      assessmentId,
      aiGeneratedContent: result.data as unknown as DetailedReportContent,
      rawResponse: safeStringify(result.raw),
      usage: result.usage,
      reviewerEditedContent: null,
      reviewerNotes: '',
      reviewStatus: 'pending' satisfies ReviewStatus,
      reviewerId: null,
      reviewComments: [],
      pdfPath: null,
      downloadToken: null,
      downloadTokenExpiresAt: null,
      approvedAt: null,
      approvedBy: null,
      deliveredAt: null,
      createdAt: now,
      updatedAt: now,
    };
    const reportRef = await db().collection('detailedReports').add(report);

    await transitionAssessment(assessmentId, 'Pending Human Review', SYSTEM_ACTOR, {
      metadata: { action: AUDIT_ACTIONS.DETAILED_READY, reportId: reportRef.id },
    });

    // Notify administrators/reviewers (never the customer - report is not approved yet).
    const adminEmails = env.adminEmails;
    if (adminEmails.length > 0) {
      const tierName = assessment.purchasedTier === 'expert' ? 'Expert-Reviewed Report' : 'Detailed Report';
      await sendEmail({
        ...templates.reviewQueueNotification(assessment.title, assessmentId, tierName),
        to: adminEmails,
      });
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    // eslint-disable-next-line no-console
    console.error(`[analysis] Detailed analysis failed for ${assessmentId}:`, err);
    try {
      await transitionAssessment(assessmentId, 'Failed', SYSTEM_ACTOR, {
        extraUpdates: { lastError: message.slice(0, 500) },
        metadata: { action: AUDIT_ACTIONS.ANALYSIS_FAILED, error: message.slice(0, 500), workflow: 'detailed' },
      });
    } catch {
      // ignore
    }
  }
}

/** Workflow C - paid executive brief. Triggered ONLY after verified payment.
 *  Mirrors runDetailedAnalysis but writes to the executiveReports collection
 *  and moves the assessment through 'Generating Executive Report'. `force` is
 *  used by administrators for explicit regeneration. */
export async function runExecutiveAnalysis(
  assessmentId: string,
  options: { force?: boolean } = {}
): Promise<void> {
  try {
    const assessment = await getAssessment(assessmentId);

    // Duplicate-generation guard: never regenerate over an existing report
    // unless explicitly forced by an administrator.
    const existing = await latestExecutiveReport(assessmentId);
    if (existing && !options.force) {
      // eslint-disable-next-line no-console
      console.log(`[analysis] Executive report already exists for ${assessmentId}; skipping duplicate generation.`);
      return;
    }
    if (existing && options.force) {
      if (existing.pdfPath) {
        const { deleteFiles } = await import('./storage');
        await deleteFiles([existing.pdfPath]);
      }
      await db().collection('executiveReports').doc(existing.id).delete();
    }

    if (!options.force && assessment.status !== 'Paid' && assessment.status !== 'Failed') {
      throw new Error(`Executive analysis requires a Paid assessment (current status: ${assessment.status})`);
    }

    if (assessment.status !== 'Generating Executive Report') {
      await transitionAssessment(assessmentId, 'Generating Executive Report', SYSTEM_ACTOR, {
        metadata: { action: options.force ? AUDIT_ACTIONS.REGENERATED : AUDIT_ACTIONS.EXECUTIVE_STARTED },
      });
    }

    const preliminary = await latestPreliminaryReport(assessmentId);
    const result = await generateExecutive(assessment, preliminary);

    const now = nowIso();
    const report: Omit<ExecutiveReport, 'id'> = {
      assessmentId,
      content: result.data as unknown as ExecutiveReportContent,
      rawResponse: safeStringify(result.raw),
      usage: result.usage,
      reviewerEditedContent: null,
      reviewerNotes: '',
      reviewStatus: 'pending' satisfies ReviewStatus,
      reviewerId: null,
      reviewComments: [],
      pdfPath: null,
      downloadToken: null,
      downloadTokenExpiresAt: null,
      approvedAt: null,
      approvedBy: null,
      deliveredAt: null,
      createdAt: now,
      updatedAt: now,
    };
    const reportRef = await db().collection('executiveReports').add(report);

    await transitionAssessment(assessmentId, 'Pending Human Review', SYSTEM_ACTOR, {
      metadata: { action: AUDIT_ACTIONS.EXECUTIVE_READY, reportId: reportRef.id },
    });

    // Notify administrators/reviewers (never the customer - report is not approved yet).
    const adminEmails = env.adminEmails;
    if (adminEmails.length > 0) {
      await sendEmail({
        ...templates.reviewQueueNotification(assessment.title, assessmentId, 'Executive Report'),
        to: adminEmails,
      });
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    // eslint-disable-next-line no-console
    console.error(`[analysis] Executive analysis failed for ${assessmentId}:`, err);
    try {
      await transitionAssessment(assessmentId, 'Failed', SYSTEM_ACTOR, {
        extraUpdates: { lastError: message.slice(0, 500) },
        metadata: { action: AUDIT_ACTIONS.ANALYSIS_FAILED, error: message.slice(0, 500), workflow: 'executive' },
      });
    } catch {
      // ignore
    }
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function getUserEmail(uid: string): Promise<string | null> {
  try {
    const snap = await db().collection('users').doc(uid).get();
    return snap.exists ? ((snap.data() as { email?: string }).email ?? null) : null;
  } catch {
    return null;
  }
}

function safeStringify(value: unknown): string {
  try {
    return typeof value === 'string' ? value : JSON.stringify(value);
  } catch {
    return '[unstringifiable]';
  }
}