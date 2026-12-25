import { Router } from 'express';
import {
  attachFileSchema,
  businessContextSchema,
  createAssessmentSchema,
  type Assessment,
  type AssessmentSummary,
} from '@nautilus/shared';
import { requireAuth } from '../middleware/auth';
import { validate } from '../middleware/validate';
import { aiRateLimit } from '../middleware/rateLimit';
import { asyncHandler } from '../utils/asyncHandler';
import { ApiError } from '../utils/errors';
import { db } from '../lib/firebase';
import {
  assertCanAccess,
  createAssessment,
  getAssessment,
  latestDetailedReport,
  latestPreliminaryReport,
  runPreliminaryAnalysis,
  submitAssessment,
  transitionAssessment,
} from '../services/assessments';
import { verifyUploadedFile, deleteFiles } from '../services/storage';
import { AUDIT_ACTIONS } from '@nautilus/shared';
import { logAudit } from '../services/audit';
import { enqueueJob } from '../services/jobs';

const router = Router();
router.use(requireAuth);

// ---------------------------------------------------------------------------
// GET /api/assessments — list the caller's assessments with derived counters
// ---------------------------------------------------------------------------
router.get(
  '/',
  asyncHandler(async (req, res) => {
    const user = req.user!;
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));

    const snap = await db()
      .collection('assessments')
      .where('userId', '==', user.uid)
      .orderBy('createdAt', 'desc')
      .limit(limit)
      .get();

    const items: AssessmentSummary[] = await Promise.all(
      snap.docs.map(async (doc) => {
        const assessment = { id: doc.id, ...(doc.data() as Omit<Assessment, 'id'>) };
        const [preliminary, detailed, paidPayment] = await Promise.all([
          db().collection('preliminaryReports').where('assessmentId', '==', assessment.id).limit(1).get(),
          db().collection('detailedReports').where('assessmentId', '==', assessment.id).limit(1).get(),
          db()
            .collection('payments')
            .where('assessmentId', '==', assessment.id)
            .where('paymentStatus', '==', 'paid')
            .limit(1)
            .get(),
        ]);
        const detailedData = detailed.empty ? null : (detailed.docs[0].data() as { reviewStatus?: string; deliveredAt?: string });
        return {
          ...assessment,
          hasPreliminary: !preliminary.empty,
          hasDetailed: !detailed.empty,
          detailedReviewStatus: detailedData?.reviewStatus as AssessmentSummary['detailedReviewStatus'],
          paymentStatus: paidPayment.empty ? undefined : 'paid',
          reportAvailable: Boolean(detailedData && detailedData.reviewStatus === 'approved'),
        };
      })
    );

    res.json({ assessments: items });
  })
);

// ---------------------------------------------------------------------------
// POST /api/assessments — create a draft (wizard step 0)
// ---------------------------------------------------------------------------
router.post(
  '/',
  validate(createAssessmentSchema),
  asyncHandler(async (req, res) => {
    const { title } = req.validated as { title: string };
    const assessment = await createAssessment(req.user!, title);
    res.status(201).json({ assessment });
  })
);

// ---------------------------------------------------------------------------
// GET /api/assessments/:id — full assessment (owner or staff)
// ---------------------------------------------------------------------------
router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const assessment = await getAssessment(req.params.id);
    assertCanAccess(req.user!, assessment);

    const [preliminary, detailed] = await Promise.all([
      latestPreliminaryReport(assessment.id),
      latestDetailedReport(assessment.id),
    ]);

    // Customers only see detailed content after human approval.
    const isStaff = req.user!.role === 'administrator' || req.user!.role === 'reviewer';
    const detailedVisible =
      detailed && (isStaff || detailed.reviewStatus === 'approved') ? detailed : null;

    res.json({
      assessment,
      preliminary: preliminary ? { ...preliminary, rawResponse: undefined } : null,
      detailed: detailedVisible
        ? { ...detailedVisible, rawResponse: undefined }
        : detailed
          ? {
              id: detailed.id,
              assessmentId: detailed.assessmentId,
              reviewStatus: detailed.reviewStatus,
              approvedAt: detailed.approvedAt,
              deliveredAt: detailed.deliveredAt,
              contentHidden: true,
            }
          : null,
    });
  })
);

// ---------------------------------------------------------------------------
// PATCH /api/assessments/:id/file — attach an uploaded diagram (wizard step 1)
// ---------------------------------------------------------------------------
router.patch(
  '/:id/file',
  validate(attachFileSchema),
  asyncHandler(async (req, res) => {
    const assessment = await getAssessment(req.params.id);
    assertCanAccess(req.user!, assessment);
    if (assessment.status !== 'Draft' && assessment.status !== 'Failed') {
      throw ApiError.conflict(`Cannot attach a file while the assessment is "${assessment.status}".`);
    }

    const meta = req.validated as {
      path: string;
      fileName: string;
      originalName: string;
      contentType: string;
      sizeBytes: number;
    };
    // Security: the path must belong to this user's storage folder.
    if (!meta.path.startsWith(`assessments/${assessment.userId}/`)) {
      throw ApiError.forbidden('Upload path does not belong to your account');
    }

    const file = await verifyUploadedFile(meta);
    await db()
      .collection('assessments')
      .doc(assessment.id)
      .update({ file, updatedAt: new Date().toISOString() });
    await logAudit({
      assessmentId: assessment.id,
      actorId: req.user!.uid,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: AUDIT_ACTIONS.FILE_ATTACHED,
      metadata: { path: file.path, sizeBytes: file.sizeBytes },
    });

    const updated = await getAssessment(assessment.id);
    res.json({ assessment: updated });
  })
);

// ---------------------------------------------------------------------------
// PATCH /api/assessments/:id/context — business context (wizard step 2)
// ---------------------------------------------------------------------------
router.patch(
  '/:id/context',
  validate(businessContextSchema),
  asyncHandler(async (req, res) => {
    const assessment = await getAssessment(req.params.id);
    assertCanAccess(req.user!, assessment);
    if (assessment.status !== 'Draft' && assessment.status !== 'Failed') {
      throw ApiError.conflict(`Cannot edit context while the assessment is "${assessment.status}".`);
    }

    const context = req.validated as Record<string, unknown>;
    const updates: Record<string, unknown> = { updatedAt: new Date().toISOString() };
    for (const [key, value] of Object.entries(context)) {
      if (value !== undefined) updates[key] = value;
    }
    await db().collection('assessments').doc(assessment.id).update(updates);
    await logAudit({
      assessmentId: assessment.id,
      actorId: req.user!.uid,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: AUDIT_ACTIONS.CONTEXT_UPDATED,
    });

    const updated = await getAssessment(assessment.id);
    res.json({ assessment: updated });
  })
);

// ---------------------------------------------------------------------------
// POST /api/assessments/:id/submit — start the free AI analysis (wizard step 4)
// ---------------------------------------------------------------------------
router.post(
  '/:id/submit',
  aiRateLimit,
  asyncHandler(async (req, res) => {
    const assessment = await getAssessment(req.params.id);
    assertCanAccess(req.user!, assessment);
    await submitAssessment(req.user!, assessment);
    const updated = await getAssessment(assessment.id);
    res.status(202).json({ assessment: updated, message: 'Assessment submitted for AI analysis.' });
  })
);

// ---------------------------------------------------------------------------
// POST /api/assessments/:id/analyze/retry — retry after a failure
// ---------------------------------------------------------------------------
router.post(
  '/:id/analyze/retry',
  aiRateLimit,
  asyncHandler(async (req, res) => {
    const assessment = await getAssessment(req.params.id);
    assertCanAccess(req.user!, assessment);
    if (assessment.status !== 'Failed') {
      throw ApiError.conflict('Only failed assessments can be retried.');
    }
    if (!assessment.file) {
      throw ApiError.unprocessable('No architecture diagram attached.');
    }
    // H1 guard: never re-run the FREE preliminary workflow on an assessment
    // that has already been paid for — doing so would demote it to a
    // pre-payment state and allow a second purchase (double-charge). Paid
    // reports are regenerated exclusively through the staff-only flow, which
    // re-verifies the paid payment server-side.
    if (assessment.purchasedTier) {
      throw ApiError.conflict(
        'This assessment has already been paid for and cannot be retried here. Contact support if the detailed report failed to generate.'
      );
    }
    const paidSnap = await db()
      .collection('payments')
      .where('assessmentId', '==', assessment.id)
      .where('paymentStatus', '==', 'paid')
      .limit(1)
      .get();
    if (!paidSnap.empty) {
      throw ApiError.conflict(
        'This assessment has already been paid for and cannot be retried here. Contact support if the detailed report failed to generate.'
      );
    }
    await transitionAssessment(assessment.id, 'Analyzing', req.user!, {
      extraUpdates: { lastError: null },
      metadata: { action: AUDIT_ACTIONS.ANALYSIS_STARTED, retry: true },
    });
    enqueueJob(() => runPreliminaryAnalysis(assessment.id));
    res.status(202).json({ message: 'Analysis retried.' });
  })
);

// ---------------------------------------------------------------------------
// GET /api/assessments/:id/timeline — audit history for processing/status views
// ---------------------------------------------------------------------------
router.get(
  '/:id/timeline',
  asyncHandler(async (req, res) => {
    const assessment = await getAssessment(req.params.id);
    assertCanAccess(req.user!, assessment);
    const snap = await db()
      .collection('auditLogs')
      .where('assessmentId', '==', assessment.id)
      .orderBy('timestamp', 'asc')
      .limit(200)
      .get();
    res.json({ timeline: snap.docs.map((d) => ({ logId: d.id, ...d.data() })) });
  })
);

// ---------------------------------------------------------------------------
// DELETE /api/assessments/:id — owner may delete pre-submission assessments
// ---------------------------------------------------------------------------
router.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const assessment = await getAssessment(req.params.id);
    if (assessment.userId !== req.user!.uid) {
      throw ApiError.forbidden('Only the owner can delete an assessment');
    }
    if (assessment.status !== 'Draft' && assessment.status !== 'Failed') {
      throw ApiError.conflict('Only draft or failed assessments can be deleted. Contact support for data deletion of submitted assessments.');
    }

    const paths: string[] = [];
    if (assessment.file) paths.push(assessment.file.path);

    const batch = db().batch();
    for (const collection of ['preliminaryReports', 'detailedReports', 'payments', 'auditLogs']) {
      const snap = await db().collection(collection).where('assessmentId', '==', assessment.id).get();
      snap.docs.forEach((d) => batch.delete(d.ref));
    }
    batch.delete(db().collection('assessments').doc(assessment.id));
    await batch.commit();
    await deleteFiles(paths);

    res.json({ deleted: true });
  })
);

export default router;