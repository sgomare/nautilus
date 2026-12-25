import { Router } from 'express';
import crypto from 'node:crypto';
import {
  ASSESSMENT_STATUSES,
  AUDIT_ACTIONS,
  canTransition,
  type Assessment,
  type AssessmentStatus,
  type AssessmentSummary,
  type DetailedReport,
  type ExecutiveReport,
  type Payment,
  type ReviewStatus,
} from '@nautilus/shared';
import { requireAuth, requireAdmin, requireStaff } from '../middleware/auth';
import { validate } from '../middleware/validate';
import {
  adminExecutiveReportEditSchema,
  adminReportEditSchema,
  pricingUpdateSchema,
  regenerateSchema,
  requestChangesSchema,
  updateRoleSchema,
} from '@nautilus/shared';
import { asyncHandler, nowIso } from '../utils/asyncHandler';
import { ApiError } from '../utils/errors';
import { db } from '../lib/firebase';
import { env, features } from '../config/env';
import {
  effectiveContent,
  effectiveExecutiveContent,
  getAssessment,
  runDetailedAnalysis,
  runExecutiveAnalysis,
  runPreliminaryAnalysis,
  transitionAssessment,
} from '../services/assessments';
import { getPricing, updatePricing } from '../services/pricing';
import { generateExecutiveReportPdf, generateReportPdf } from '../services/pdf';
import { getReadUrl, savePdf } from '../services/storage';
import { logAudit } from '../services/audit';
import { enqueueJob } from '../services/jobs';
import { sendEmail, templates } from '../services/email';
import type { AuthUser } from '../types/express';

const router = Router();
router.use(requireAuth, requireStaff);

const SYSTEM_ACTOR = { uid: 'system', email: 'system', role: 'system' } as const;

async function getDetailedReport(id: string): Promise<DetailedReport> {
  const snap = await db().collection('detailedReports').doc(id).get();
  if (!snap.exists) throw ApiError.notFound('Report not found');
  return { id: snap.id, ...(snap.data() as Omit<DetailedReport, 'id'>) };
}

async function getExecutiveReport(id: string): Promise<ExecutiveReport> {
  const snap = await db().collection('executiveReports').doc(id).get();
  if (!snap.exists) throw ApiError.notFound('Report not found');
  return { id: snap.id, ...(snap.data() as Omit<ExecutiveReport, 'id'>) };
}

async function getUserEmail(uid: string): Promise<string> {
  const snap = await db().collection('users').doc(uid).get();
  return (snap.data() as { email?: string })?.email ?? '';
}

// ---------------------------------------------------------------------------
// GET /api/admin/overview - dashboard metrics
// ---------------------------------------------------------------------------
router.get(
  '/overview',
  asyncHandler(async (_req, res) => {
    const [usersCount, assessmentsCount, paidCount, revenueSnap, queueCount, executiveQueueCount, deliveredCount, executiveDeliveredCount] = await Promise.all([
      db().collection('users').count().get(),
      db().collection('assessments').count().get(),
      db()
        .collection('assessments')
        .where('status', 'in', [
          'Paid',
          'Generating Detailed Report',
          'Generating Executive Report',
          'Pending Human Review',
          'Changes Requested',
          'Approved',
          'Delivered',
        ])
        .count()
        .get(),
      db().collection('payments').where('paymentStatus', '==', 'paid').get(),
      db()
        .collection('detailedReports')
        .where('reviewStatus', 'in', ['pending', 'in_review'])
        .count()
        .get(),
      db()
        .collection('executiveReports')
        .where('reviewStatus', 'in', ['pending', 'in_review'])
        .count()
        .get(),
      db().collection('detailedReports').where('deliveredAt', '>=', '0').count().get(),
      db().collection('executiveReports').where('deliveredAt', '>=', '0').count().get(),
    ]);

    const revenueUsd = revenueSnap.docs.reduce((sum, d) => {
      const amount = (d.data() as Payment).amount;
      return sum + (typeof amount === 'number' ? amount : 0);
    }, 0);

    res.json({
      overview: {
        totalCustomers: usersCount.data().count,
        totalAssessments: assessmentsCount.data().count,
        freeAssessments: Math.max(0, assessmentsCount.data().count - paidCount.data().count),
        paidAssessments: paidCount.data().count,
        revenueUsd,
        reportsAwaitingReview: queueCount.data().count + executiveQueueCount.data().count,
        reportsDelivered: deliveredCount.data().count + executiveDeliveredCount.data().count,
      },
    });
  })
);

// ---------------------------------------------------------------------------
// GET /api/admin/assessments - searchable/filterable list
// ---------------------------------------------------------------------------
router.get(
  '/assessments',
  asyncHandler(async (req, res) => {
    const status = req.query.status ? String(req.query.status) : undefined;
    if (status && !(ASSESSMENT_STATUSES as readonly string[]).includes(status)) {
      throw ApiError.badRequest(`Invalid status filter. Allowed: ${ASSESSMENT_STATUSES.join(', ')}`);
    }
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
    const q = req.query.q ? String(req.query.q).toLowerCase().trim() : undefined;

    let query = db().collection('assessments').orderBy('createdAt', 'desc').limit(limit * 2);
    if (status) {
      query = db().collection('assessments').where('status', '==', status).orderBy('createdAt', 'desc').limit(limit * 2);
    }
    const snap = await query.get();

    const items: AssessmentSummary[] = [];
    for (const doc of snap.docs) {
      const assessment = { id: doc.id, ...(doc.data() as Omit<Assessment, 'id'>) };
      if (q) {
        const haystack = `${assessment.title} ${assessment.companyName ?? ''} ${assessment.id}`.toLowerCase();
        if (!haystack.includes(q)) continue;
      }
      const [preliminary, detailed, executive, paidPayment] = await Promise.all([
        db().collection('preliminaryReports').where('assessmentId', '==', assessment.id).limit(1).get(),
        db().collection('detailedReports').where('assessmentId', '==', assessment.id).limit(1).get(),
        db().collection('executiveReports').where('assessmentId', '==', assessment.id).limit(1).get(),
        db()
          .collection('payments')
          .where('assessmentId', '==', assessment.id)
          .where('paymentStatus', '==', 'paid')
          .limit(1)
          .get(),
      ]);
      const detailedData = detailed.empty ? null : (detailed.docs[0].data() as { reviewStatus?: ReviewStatus });
      const executiveData = executive.empty ? null : (executive.docs[0].data() as { reviewStatus?: ReviewStatus });
      items.push({
        ...assessment,
        hasPreliminary: !preliminary.empty,
        hasDetailed: !detailed.empty,
        hasExecutive: !executive.empty,
        detailedReviewStatus: detailedData?.reviewStatus,
        executiveReviewStatus: executiveData?.reviewStatus,
        paymentStatus: paidPayment.empty ? undefined : 'paid',
        reportAvailable: Boolean(
          (detailedData && detailedData.reviewStatus === 'approved') ||
            (executiveData && executiveData.reviewStatus === 'approved')
        ),
      });
      if (items.length >= limit) break;
    }

    res.json({ assessments: items });
  })
);

// ---------------------------------------------------------------------------
// GET /api/admin/assessments/:id - full review bundle
// ---------------------------------------------------------------------------
router.get(
  '/assessments/:id',
  asyncHandler(async (req, res) => {
    const assessment = await getAssessment(req.params.id);

    const [prelimSnap, detailedSnap, executiveSnap, paymentsSnap, auditSnap, userSnap] = await Promise.all([
      db().collection('preliminaryReports').where('assessmentId', '==', assessment.id).orderBy('createdAt', 'desc').limit(5).get(),
      db().collection('detailedReports').where('assessmentId', '==', assessment.id).orderBy('createdAt', 'desc').limit(5).get(),
      db().collection('executiveReports').where('assessmentId', '==', assessment.id).orderBy('createdAt', 'desc').limit(5).get(),
      db().collection('payments').where('assessmentId', '==', assessment.id).get(),
      db().collection('auditLogs').where('assessmentId', '==', assessment.id).orderBy('timestamp', 'asc').limit(300).get(),
      db().collection('users').doc(assessment.userId).get(),
    ]);

    res.json({
      assessment,
      user: userSnap.exists ? { uid: assessment.userId, ...(userSnap.data() as object) } : null,
      preliminaryReports: prelimSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
      detailedReports: detailedSnap.docs.map((d) => {
        const data = d.data() as Omit<DetailedReport, 'id'>;
        return { id: d.id, ...data, rawResponse: undefined };
      }),
      executiveReports: executiveSnap.docs.map((d) => {
        const data = d.data() as Omit<ExecutiveReport, 'id'>;
        return { id: d.id, ...data, rawResponse: undefined };
      }),
      payments: paymentsSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
      timeline: auditSnap.docs.map((d) => ({ logId: d.id, ...d.data() })),
    });
  })
);

// ---------------------------------------------------------------------------
// GET /api/admin/assessments/:id/file-url - short-lived signed URL for the diagram
// ---------------------------------------------------------------------------
router.get(
  '/assessments/:id/file-url',
  asyncHandler(async (req, res) => {
    const assessment = await getAssessment(req.params.id);
    if (!assessment.file) throw ApiError.notFound('No architecture diagram attached');
    if (features.storageLocal) {
      // The local driver cannot issue signed URLs - the web client falls back
      // to the authenticated GET /api/assessments/:id/file endpoint instead.
      res.json({ url: null, driver: 'local' });
      return;
    }
    const url = await getReadUrl(assessment.file.path, 10);
    res.json({ url, expiresInMinutes: 10 });
  })
);

// ---------------------------------------------------------------------------
// PATCH /api/admin/reports/:id - edit report content / add comments
// ---------------------------------------------------------------------------
router.patch(
  '/reports/:id',
  validate(adminReportEditSchema),
  asyncHandler(async (req, res) => {
    const report = await getDetailedReport(req.params.id);
    const assessment = await getAssessment(report.assessmentId);
    const body = req.validated as {
      reviewerNotes?: string;
      comment?: string;
      content?: {
        executiveSummary?: string;
        architectureAnalysis?: string;
        finalRecommendations?: string[];
        assumptions?: string[];
        reviewerNotesOverride?: string;
      };
    };

    const updates: Record<string, unknown> = { updatedAt: nowIso() };

    if (body.content && Object.keys(body.content).length > 0) {
      const { reviewerNotesOverride, ...contentEdits } = body.content;
      const merged = { ...(report.reviewerEditedContent ?? {}), ...contentEdits };
      updates.reviewerEditedContent = merged;
      if (reviewerNotesOverride !== undefined) updates.reviewerNotes = reviewerNotesOverride;
    } else if (body.reviewerNotes !== undefined) {
      updates.reviewerNotes = body.reviewerNotes;
    }

    if (body.comment) {
      const comment = {
        authorId: req.user!.uid,
        authorEmail: req.user!.email,
        comment: body.comment,
        createdAt: nowIso(),
      };
      updates.reviewComments = [...(report.reviewComments ?? []), comment];
    }

    // First substantive edit moves a pending report into review.
    if (report.reviewStatus === 'pending' && (body.content || body.comment || body.reviewerNotes !== undefined)) {
      updates.reviewStatus = 'in_review';
    }

    await db().collection('detailedReports').doc(report.id).update(updates);
    await logAudit({
      assessmentId: assessment.id,
      actorId: req.user!.uid,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: AUDIT_ACTIONS.REPORT_EDITED,
      metadata: { reportId: report.id, fields: Object.keys(updates) },
    });

    const updated = await getDetailedReport(report.id);
    res.json({ report: { ...updated, rawResponse: undefined } });
  })
);

// ---------------------------------------------------------------------------
// POST /api/admin/reports/:id/approve - approve, generate PDF, deliver
// ---------------------------------------------------------------------------
router.post(
  '/reports/:id/approve',
  asyncHandler(async (req, res) => {
    const report = await getDetailedReport(req.params.id);
    const assessment = await getAssessment(report.assessmentId);

    if (report.reviewStatus === 'approved') {
      throw ApiError.conflict('This report has already been approved.');
    }

    // Fail BEFORE any mutation: approving transitions the assessment to
    // 'Approved', which is only valid from certain statuses (e.g. not from
    // 'Changes Requested'). Mutating first would leave the report approved
    // while the assessment stays stuck.
    if (!canTransition(assessment.status, 'Approved')) {
      throw ApiError.conflict(
        `Cannot approve while the assessment is "${assessment.status}" - resume the report first if changes were requested.`
      );
    }

    const content = effectiveContent(report);
    if (!content.executiveSummary || content.executiveSummary.trim().length < 20) {
      throw ApiError.unprocessable('Report content is incomplete - the executive summary must be filled in before approval.');
    }

    const pricing = await getPricing();
    const tierName =
      assessment.purchasedTier === 'expert' ? pricing.tiers.expert.name : pricing.tiers.detailed.name;

    // 1. Generate the final PDF from the effective (AI + human-edited) content.
    const pdfBuffer = await generateReportPdf({
      assessment,
      content,
      tierName,
      reportId: report.id,
    });
    const pdfPath = `reports/${assessment.id}/${report.id}.pdf`;
    await savePdf(pdfPath, pdfBuffer);

    // 2. Create a secure download token for the delivery email.
    const downloadToken = crypto.randomBytes(24).toString('hex');
    const downloadTokenExpiresAt = new Date(Date.now() + env.DOWNLOAD_TOKEN_TTL_HOURS * 3600_000).toISOString();

    // 3. Persist approval.
    await db()
      .collection('detailedReports')
      .doc(report.id)
      .update({
        reviewStatus: 'approved',
        reviewerId: req.user!.uid,
        approvedAt: nowIso(),
        approvedBy: req.user!.uid,
        pdfPath,
        downloadToken,
        downloadTokenExpiresAt,
        updatedAt: nowIso(),
      });

    await logAudit({
      assessmentId: assessment.id,
      actorId: req.user!.uid,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: AUDIT_ACTIONS.REPORT_APPROVED,
      previousStatus: assessment.status,
      newStatus: 'Approved',
      metadata: { reportId: report.id, pdfPath },
    });

    await transitionAssessment(assessment.id, 'Approved', req.user!, {
      metadata: { action: AUDIT_ACTIONS.REPORT_APPROVED, reportId: report.id },
    });
    await logAudit({
      assessmentId: assessment.id,
      actorId: req.user!.uid,
      actorRole: req.user!.role,
      action: AUDIT_ACTIONS.PDF_GENERATED,
      metadata: { reportId: report.id, pdfPath, bytes: pdfBuffer.length },
    });

    // 4. Deliver to the customer (email with secure link).
    let delivered = false;
    const customerEmail = await getUserEmail(assessment.userId);
    if (customerEmail) {
      const result = await sendEmail({
        ...templates.finalReport(assessment.title, assessment.id, downloadToken, tierName),
        to: customerEmail,
      });
      if (result.sent) {
        delivered = true;
        await db()
          .collection('detailedReports')
          .doc(report.id)
          .update({ deliveredAt: nowIso(), updatedAt: nowIso() });
        await transitionAssessment(assessment.id, 'Delivered', SYSTEM_ACTOR, {
          metadata: { action: AUDIT_ACTIONS.REPORT_SENT, reportId: report.id },
        });
        await logAudit({
          assessmentId: assessment.id,
          actorId: req.user!.uid,
          actorRole: req.user!.role,
          action: AUDIT_ACTIONS.REPORT_SENT,
          metadata: { reportId: report.id, channel: 'email' },
        });
      }
    }

    const updated = await getDetailedReport(report.id);
    res.json({ approved: true, delivered, report: { ...updated, rawResponse: undefined } });
  })
);

// ---------------------------------------------------------------------------
// POST /api/admin/reports/:id/request-changes - ask the customer for info
// ---------------------------------------------------------------------------
router.post(
  '/reports/:id/request-changes',
  validate(requestChangesSchema),
  asyncHandler(async (req, res) => {
    const report = await getDetailedReport(req.params.id);
    const assessment = await getAssessment(report.assessmentId);
    const { message } = req.validated as { message: string };

    if (report.reviewStatus === 'approved') {
      throw ApiError.conflict('Cannot request changes on an approved report.');
    }

    const comment = {
      authorId: req.user!.uid,
      authorEmail: req.user!.email,
      comment: `[Changes requested] ${message}`,
      createdAt: nowIso(),
    };
    await db()
      .collection('detailedReports')
      .doc(report.id)
      .update({
        reviewStatus: 'changes_requested',
        reviewerId: req.user!.uid,
        reviewComments: [...(report.reviewComments ?? []), comment],
        updatedAt: nowIso(),
      });

    await transitionAssessment(assessment.id, 'Changes Requested', req.user!, {
      metadata: { action: AUDIT_ACTIONS.CHANGES_REQUESTED, reportId: report.id },
    });

    const customerEmail = await getUserEmail(assessment.userId);
    if (customerEmail) {
      await sendEmail({
        ...templates.changesRequested(assessment.title, assessment.id, message),
        to: customerEmail,
      });
    }

    res.json({ changesRequested: true });
  })
);

// ---------------------------------------------------------------------------
// POST /api/admin/reports/:id/resume - move a changes-requested report back
// ---------------------------------------------------------------------------
router.post(
  '/reports/:id/resume',
  asyncHandler(async (req, res) => {
    const report = await getDetailedReport(req.params.id);
    const assessment = await getAssessment(report.assessmentId);

    if (report.reviewStatus !== 'changes_requested') {
      throw ApiError.conflict('Only reports with requested changes can be resumed.');
    }

    await db()
      .collection('detailedReports')
      .doc(report.id)
      .update({ reviewStatus: 'in_review', updatedAt: nowIso() });
    await transitionAssessment(assessment.id, 'Pending Human Review', req.user!, {
      metadata: { action: 'report.resumed', reportId: report.id },
    });

    res.json({ resumed: true });
  })
);

// ---------------------------------------------------------------------------
// POST /api/admin/reports/:id/send - (re)send the final report email
// ---------------------------------------------------------------------------
router.post(
  '/reports/:id/send',
  asyncHandler(async (req, res) => {
    const report = await getDetailedReport(req.params.id);
    const assessment = await getAssessment(report.assessmentId);

    if (report.reviewStatus !== 'approved' || !report.pdfPath) {
      throw ApiError.conflict('The report must be approved and have a generated PDF before sending.');
    }

    // Rotate the download token if the previous one expired.
    let token = report.downloadToken ?? null;
    const expired =
      !report.downloadTokenExpiresAt || new Date(report.downloadTokenExpiresAt).getTime() < Date.now();
    if (!token || expired) {
      token = crypto.randomBytes(24).toString('hex');
      await db()
        .collection('detailedReports')
        .doc(report.id)
        .update({
          downloadToken: token,
          downloadTokenExpiresAt: new Date(Date.now() + env.DOWNLOAD_TOKEN_TTL_HOURS * 3600_000).toISOString(),
        });
    }

    const pricing = await getPricing();
    const tierName = assessment.purchasedTier === 'expert' ? pricing.tiers.expert.name : pricing.tiers.detailed.name;
    const customerEmail = await getUserEmail(assessment.userId);
    if (!customerEmail) throw ApiError.conflict('Customer email not found.');

    const result = await sendEmail({
      ...templates.finalReport(assessment.title, report.id, token, tierName),
      to: customerEmail,
    });
    if (!result.sent && !env.RESEND_API_KEY) {
      // Dev mode without Resend: succeed but tell the caller nothing was sent.
      throw ApiError.unavailable('Email delivery is not configured (set RESEND_API_KEY). In development you can preview the PDF instead.');
    }
    if (!result.sent) throw ApiError.badGateway('Email delivery failed. Check Resend configuration.');

    if (!report.deliveredAt) {
      await db().collection('detailedReports').doc(report.id).update({ deliveredAt: nowIso() });
      if (assessment.status === 'Approved') {
        await transitionAssessment(assessment.id, 'Delivered', req.user!, {
          metadata: { action: AUDIT_ACTIONS.REPORT_SENT, reportId: report.id },
        });
      }
    }
    await logAudit({
      assessmentId: assessment.id,
      actorId: req.user!.uid,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: AUDIT_ACTIONS.REPORT_SENT,
      metadata: { reportId: report.id, resend: Boolean(report.deliveredAt) },
    });

    res.json({ sent: true });
  })
);

// ---------------------------------------------------------------------------
// GET /api/admin/reports/:id/pdf/preview - render PDF from current content
// ---------------------------------------------------------------------------
router.get(
  '/reports/:id/pdf/preview',
  asyncHandler(async (req, res) => {
    const report = await getDetailedReport(req.params.id);
    const assessment = await getAssessment(report.assessmentId);
    const pricing = await getPricing();
    const tierName = assessment.purchasedTier === 'expert' ? pricing.tiers.expert.name : pricing.tiers.detailed.name;

    const pdfBuffer = await generateReportPdf({
      assessment,
      content: effectiveContent(report),
      tierName,
      reportId: report.id,
      generatedLabel: 'PREVIEW',
    });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'inline; filename="preview.pdf"');
    res.setHeader('Cache-Control', 'no-store');
    res.send(pdfBuffer);
  })
);

// ---------------------------------------------------------------------------
// Executive report review endpoints (mirror the detailed ones above).
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// PATCH /api/admin/executive-reports/:id - edit content / add comments
// ---------------------------------------------------------------------------
router.patch(
  '/executive-reports/:id',
  validate(adminExecutiveReportEditSchema),
  asyncHandler(async (req, res) => {
    const report = await getExecutiveReport(req.params.id);
    const assessment = await getAssessment(report.assessmentId);
    const body = req.validated as {
      reviewerNotes?: string;
      comment?: string;
      content?: {
        headline?: string;
        summary?: string;
        recommendedNextSteps?: string[];
        reviewerNotesOverride?: string;
      };
    };

    const updates: Record<string, unknown> = { updatedAt: nowIso() };

    if (body.content && Object.keys(body.content).length > 0) {
      const { reviewerNotesOverride, ...contentEdits } = body.content;
      const merged = { ...(report.reviewerEditedContent ?? {}), ...contentEdits };
      updates.reviewerEditedContent = merged;
      if (reviewerNotesOverride !== undefined) updates.reviewerNotes = reviewerNotesOverride;
    } else if (body.reviewerNotes !== undefined) {
      updates.reviewerNotes = body.reviewerNotes;
    }

    if (body.comment) {
      const comment = {
        authorId: req.user!.uid,
        authorEmail: req.user!.email,
        comment: body.comment,
        createdAt: nowIso(),
      };
      updates.reviewComments = [...(report.reviewComments ?? []), comment];
    }

    // First substantive edit moves a pending report into review.
    if (report.reviewStatus === 'pending' && (body.content || body.comment || body.reviewerNotes !== undefined)) {
      updates.reviewStatus = 'in_review';
    }

    await db().collection('executiveReports').doc(report.id).update(updates);
    await logAudit({
      assessmentId: assessment.id,
      actorId: req.user!.uid,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: AUDIT_ACTIONS.REPORT_EDITED,
      metadata: { reportId: report.id, workflow: 'executive', fields: Object.keys(updates) },
    });

    const updated = await getExecutiveReport(report.id);
    res.json({ report: { ...updated, rawResponse: undefined } });
  })
);

// ---------------------------------------------------------------------------
// POST /api/admin/executive-reports/:id/approve - approve, generate PDF, deliver
// ---------------------------------------------------------------------------
router.post(
  '/executive-reports/:id/approve',
  asyncHandler(async (req, res) => {
    const report = await getExecutiveReport(req.params.id);
    const assessment = await getAssessment(report.assessmentId);

    if (report.reviewStatus === 'approved') {
      throw ApiError.conflict('This report has already been approved.');
    }

    // Fail BEFORE any mutation: approving transitions the assessment to
    // 'Approved', which is only valid from certain statuses (e.g. not from
    // 'Changes Requested'). Mutating first would leave the report approved
    // while the assessment stays stuck.
    if (!canTransition(assessment.status, 'Approved')) {
      throw ApiError.conflict(
        `Cannot approve while the assessment is "${assessment.status}" - resume the report first if changes were requested.`
      );
    }

    const content = effectiveExecutiveContent(report);
    if (!content.headline || content.headline.trim().length < 10) {
      throw ApiError.unprocessable('Report content is incomplete - the headline must be filled in before approval.');
    }
    if (!content.summary || content.summary.trim().length < 20) {
      throw ApiError.unprocessable('Report content is incomplete - the summary must be filled in before approval.');
    }

    const pricing = await getPricing();
    const tierName =
      assessment.purchasedTier === 'expert' ? pricing.tiers.expert.name : pricing.tiers.executive.name;

    // 1. Generate the final PDF from the effective (AI + human-edited) content.
    const pdfBuffer = await generateExecutiveReportPdf({
      assessment,
      content,
      tierName,
      reportId: report.id,
    });
    const pdfPath = `reports/${assessment.id}/${report.id}.pdf`;
    await savePdf(pdfPath, pdfBuffer);

    // 2. Create a secure download token for the delivery email.
    const downloadToken = crypto.randomBytes(24).toString('hex');
    const downloadTokenExpiresAt = new Date(Date.now() + env.DOWNLOAD_TOKEN_TTL_HOURS * 3600_000).toISOString();

    // 3. Persist approval.
    await db()
      .collection('executiveReports')
      .doc(report.id)
      .update({
        reviewStatus: 'approved',
        reviewerId: req.user!.uid,
        approvedAt: nowIso(),
        approvedBy: req.user!.uid,
        pdfPath,
        downloadToken,
        downloadTokenExpiresAt,
        updatedAt: nowIso(),
      });

    await logAudit({
      assessmentId: assessment.id,
      actorId: req.user!.uid,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: AUDIT_ACTIONS.REPORT_APPROVED,
      previousStatus: assessment.status,
      newStatus: 'Approved',
      metadata: { reportId: report.id, workflow: 'executive', pdfPath },
    });

    await transitionAssessment(assessment.id, 'Approved', req.user!, {
      metadata: { action: AUDIT_ACTIONS.REPORT_APPROVED, reportId: report.id },
    });
    await logAudit({
      assessmentId: assessment.id,
      actorId: req.user!.uid,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: AUDIT_ACTIONS.PDF_GENERATED,
      metadata: { reportId: report.id, workflow: 'executive', pdfPath, bytes: pdfBuffer.length },
    });

    // 4. Deliver to the customer (email with secure link).
    let delivered = false;
    const customerEmail = await getUserEmail(assessment.userId);
    if (customerEmail) {
      const result = await sendEmail({
        ...templates.finalReport(assessment.title, assessment.id, downloadToken, tierName),
        to: customerEmail,
      });
      if (result.sent) {
        delivered = true;
        await db()
          .collection('executiveReports')
          .doc(report.id)
          .update({ deliveredAt: nowIso(), updatedAt: nowIso() });
        await transitionAssessment(assessment.id, 'Delivered', SYSTEM_ACTOR, {
          metadata: { action: AUDIT_ACTIONS.REPORT_SENT, reportId: report.id },
        });
        await logAudit({
          assessmentId: assessment.id,
          actorId: req.user!.uid,
          actorEmail: req.user!.email,
          actorRole: req.user!.role,
          action: AUDIT_ACTIONS.REPORT_SENT,
          metadata: { reportId: report.id, workflow: 'executive', channel: 'email' },
        });
      }
    }

    const updated = await getExecutiveReport(report.id);
    res.json({ approved: true, delivered, report: { ...updated, rawResponse: undefined } });
  })
);

// ---------------------------------------------------------------------------
// POST /api/admin/executive-reports/:id/request-changes
// ---------------------------------------------------------------------------
router.post(
  '/executive-reports/:id/request-changes',
  validate(requestChangesSchema),
  asyncHandler(async (req, res) => {
    const report = await getExecutiveReport(req.params.id);
    const assessment = await getAssessment(report.assessmentId);
    const { message } = req.validated as { message: string };

    if (report.reviewStatus === 'approved') {
      throw ApiError.conflict('Cannot request changes on an approved report.');
    }

    const comment = {
      authorId: req.user!.uid,
      authorEmail: req.user!.email,
      comment: `[Changes requested] ${message}`,
      createdAt: nowIso(),
    };
    await db()
      .collection('executiveReports')
      .doc(report.id)
      .update({
        reviewStatus: 'changes_requested',
        reviewerId: req.user!.uid,
        reviewComments: [...(report.reviewComments ?? []), comment],
        updatedAt: nowIso(),
      });

    await transitionAssessment(assessment.id, 'Changes Requested', req.user!, {
      metadata: { action: AUDIT_ACTIONS.CHANGES_REQUESTED, reportId: report.id },
    });

    const customerEmail = await getUserEmail(assessment.userId);
    if (customerEmail) {
      await sendEmail({
        ...templates.changesRequested(assessment.title, assessment.id, message),
        to: customerEmail,
      });
    }

    res.json({ changesRequested: true });
  })
);

// ---------------------------------------------------------------------------
// POST /api/admin/executive-reports/:id/resume
// ---------------------------------------------------------------------------
router.post(
  '/executive-reports/:id/resume',
  asyncHandler(async (req, res) => {
    const report = await getExecutiveReport(req.params.id);
    const assessment = await getAssessment(report.assessmentId);

    if (report.reviewStatus !== 'changes_requested') {
      throw ApiError.conflict('Only reports with requested changes can be resumed.');
    }

    await db()
      .collection('executiveReports')
      .doc(report.id)
      .update({ reviewStatus: 'in_review', updatedAt: nowIso() });
    await transitionAssessment(assessment.id, 'Pending Human Review', req.user!, {
      metadata: { action: 'report.resumed', reportId: report.id },
    });

    res.json({ resumed: true });
  })
);

// ---------------------------------------------------------------------------
// POST /api/admin/executive-reports/:id/send - (re)send the final report email
// ---------------------------------------------------------------------------
router.post(
  '/executive-reports/:id/send',
  asyncHandler(async (req, res) => {
    const report = await getExecutiveReport(req.params.id);
    const assessment = await getAssessment(report.assessmentId);

    if (report.reviewStatus !== 'approved' || !report.pdfPath) {
      throw ApiError.conflict('The report must be approved and have a generated PDF before sending.');
    }

    // Rotate the download token if the previous one expired.
    let token = report.downloadToken ?? null;
    const expired =
      !report.downloadTokenExpiresAt || new Date(report.downloadTokenExpiresAt).getTime() < Date.now();
    if (!token || expired) {
      token = crypto.randomBytes(24).toString('hex');
      await db()
        .collection('executiveReports')
        .doc(report.id)
        .update({
          downloadToken: token,
          downloadTokenExpiresAt: new Date(Date.now() + env.DOWNLOAD_TOKEN_TTL_HOURS * 3600_000).toISOString(),
        });
    }

    const pricing = await getPricing();
    const tierName =
      assessment.purchasedTier === 'expert' ? pricing.tiers.expert.name : pricing.tiers.executive.name;
    const customerEmail = await getUserEmail(assessment.userId);
    if (!customerEmail) throw ApiError.conflict('Customer email not found.');

    const result = await sendEmail({
      ...templates.finalReport(assessment.title, report.id, token, tierName),
      to: customerEmail,
    });
    if (!result.sent && !env.RESEND_API_KEY) {
      // Dev mode without Resend: succeed but tell the caller nothing was sent.
      throw ApiError.unavailable('Email delivery is not configured (set RESEND_API_KEY). In development you can preview the PDF instead.');
    }
    if (!result.sent) throw ApiError.badGateway('Email delivery failed. Check Resend configuration.');

    if (!report.deliveredAt) {
      await db().collection('executiveReports').doc(report.id).update({ deliveredAt: nowIso() });
      if (assessment.status === 'Approved') {
        await transitionAssessment(assessment.id, 'Delivered', req.user!, {
          metadata: { action: AUDIT_ACTIONS.REPORT_SENT, reportId: report.id },
        });
      }
    }
    await logAudit({
      assessmentId: assessment.id,
      actorId: req.user!.uid,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: AUDIT_ACTIONS.REPORT_SENT,
      metadata: { reportId: report.id, workflow: 'executive', resend: Boolean(report.deliveredAt) },
    });

    res.json({ sent: true });
  })
);

// ---------------------------------------------------------------------------
// GET /api/admin/executive-reports/:id/pdf/preview - render PDF from current content
// ---------------------------------------------------------------------------
router.get(
  '/executive-reports/:id/pdf/preview',
  asyncHandler(async (req, res) => {
    const report = await getExecutiveReport(req.params.id);
    const assessment = await getAssessment(report.assessmentId);
    const pricing = await getPricing();
    const tierName =
      assessment.purchasedTier === 'expert' ? pricing.tiers.expert.name : pricing.tiers.executive.name;

    const pdfBuffer = await generateExecutiveReportPdf({
      assessment,
      content: effectiveExecutiveContent(report),
      tierName,
      reportId: report.id,
      generatedLabel: 'PREVIEW',
    });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'inline; filename="preview.pdf"');
    res.setHeader('Cache-Control', 'no-store');
    res.send(pdfBuffer);
  })
);

// ---------------------------------------------------------------------------
// POST /api/assessments/:id/regenerate - re-run an AI workflow (staff)
// ---------------------------------------------------------------------------
router.post(
  '/assessments/:id/regenerate',
  validate(regenerateSchema),
  asyncHandler(async (req, res) => {
    const assessment = await getAssessment(req.params.id);
    const { reportType } = req.validated as { reportType: 'preliminary' | 'detailed' | 'executive' };

    if (reportType === 'preliminary') {
      if (!assessment.file) throw ApiError.unprocessable('No architecture diagram attached.');
      await transitionAssessment(assessment.id, 'Analyzing', req.user!, {
        force: true,
        extraUpdates: { lastError: null },
        metadata: { action: AUDIT_ACTIONS.REGENERATED, workflow: 'preliminary' },
      });
      enqueueJob(() => runPreliminaryAnalysis(assessment.id));
      res.status(202).json({ queued: true, workflow: 'preliminary' });
      return;
    }

    // Paid workflows: require a verified paid payment.
    const paid = await db()
      .collection('payments')
      .where('assessmentId', '==', assessment.id)
      .where('paymentStatus', '==', 'paid')
      .limit(1)
      .get();
    if (paid.empty) {
      throw ApiError.conflict('Paid reports can only be regenerated for paid assessments.');
    }

    if (reportType === 'executive') {
      await transitionAssessment(assessment.id, 'Generating Executive Report', req.user!, {
        force: true,
        metadata: { action: AUDIT_ACTIONS.REGENERATED, workflow: 'executive' },
      });
      enqueueJob(() => runExecutiveAnalysis(assessment.id, { force: true }));
      res.status(202).json({ queued: true, workflow: 'executive' });
      return;
    }

    await transitionAssessment(assessment.id, 'Generating Detailed Report', req.user!, {
      force: true,
      metadata: { action: AUDIT_ACTIONS.REGENERATED, workflow: 'detailed' },
    });
    enqueueJob(() => runDetailedAnalysis(assessment.id, { force: true }));
    res.status(202).json({ queued: true, workflow: 'detailed' });
  })
);

// ---------------------------------------------------------------------------
// Pricing configuration (read: staff; write: administrators)
// ---------------------------------------------------------------------------
router.get(
  '/pricing',
  asyncHandler(async (_req, res) => {
    res.json({ pricing: await getPricing() });
  })
);

router.put(
  '/pricing',
  requireAdmin,
  validate(pricingUpdateSchema),
  asyncHandler(async (req, res) => {
    const { detailedPriceUsd, executivePriceUsd, expertPriceUsd } = req.validated as {
      detailedPriceUsd: number;
      executivePriceUsd: number;
      expertPriceUsd: number;
    };
    const pricing = await updatePricing(detailedPriceUsd, executivePriceUsd, expertPriceUsd, req.user!.uid);
    res.json({ pricing });
  })
);

// ---------------------------------------------------------------------------
// User management (administrators only)
// ---------------------------------------------------------------------------
router.get(
  '/users',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
    const role = req.query.role ? String(req.query.role) : undefined;
    let query = db().collection('users').orderBy('createdAt', 'desc').limit(limit);
    if (role) query = db().collection('users').where('role', '==', role).orderBy('createdAt', 'desc').limit(limit);
    const snap = await query.get();
    res.json({ users: snap.docs.map((d) => ({ uid: d.id, ...d.data() })) });
  })
);

router.patch(
  '/users/:uid/role',
  requireAdmin,
  validate(updateRoleSchema),
  asyncHandler(async (req, res) => {
    const { role } = req.validated as { role: 'customer' | 'administrator' | 'reviewer' };
    if (req.params.uid === req.user!.uid) {
      throw ApiError.badRequest('You cannot change your own role.');
    }
    const snap = await db().collection('users').doc(req.params.uid).get();
    if (!snap.exists) throw ApiError.notFound('User not found');
    await db().collection('users').doc(req.params.uid).update({ role, updatedAt: nowIso() });
    res.json({ updated: true, uid: req.params.uid, role });
  })
);

export default router;