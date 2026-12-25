import express, { type RequestHandler, Router } from 'express';
import {
  ALLOWED_UPLOAD_TYPES,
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
import { env, features } from '../config/env';
import {
  assertCanAccess,
  createAssessment,
  effectiveContent,
  effectiveExecutiveContent,
  getAssessment,
  latestDetailedReport,
  latestExecutiveReport,
  latestPreliminaryReport,
  runPreliminaryAnalysis,
  submitAssessment,
  transitionAssessment,
} from '../services/assessments';
import { deleteFiles, downloadFile, saveUpload, verifyUploadedFile } from '../services/storage';
import { AUDIT_ACTIONS } from '@nautilus/shared';
import { logAudit } from '../services/audit';
import { enqueueJob } from '../services/jobs';

const router = Router();
router.use(requireAuth);

// ---------------------------------------------------------------------------
// GET /api/assessments - list the caller's assessments with derived counters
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
        const detailedData = detailed.empty ? null : (detailed.docs[0].data() as { reviewStatus?: string; deliveredAt?: string });
        const executiveData = executive.empty ? null : (executive.docs[0].data() as { reviewStatus?: string; deliveredAt?: string });
        return {
          ...assessment,
          hasPreliminary: !preliminary.empty,
          hasDetailed: !detailed.empty,
          hasExecutive: !executive.empty,
          detailedReviewStatus: detailedData?.reviewStatus as AssessmentSummary['detailedReviewStatus'],
          executiveReviewStatus: executiveData?.reviewStatus as AssessmentSummary['executiveReviewStatus'],
          paymentStatus: paidPayment.empty ? undefined : 'paid',
          reportAvailable: Boolean(
            (detailedData && detailedData.reviewStatus === 'approved') ||
              (executiveData && executiveData.reviewStatus === 'approved')
          ),
        };
      })
    );

    res.json({ assessments: items });
  })
);

// ---------------------------------------------------------------------------
// POST /api/assessments - create a draft (wizard step 0)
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
// GET /api/assessments/:id - full assessment (owner or staff)
// ---------------------------------------------------------------------------
router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const assessment = await getAssessment(req.params.id);
    assertCanAccess(req.user!, assessment);

    const [preliminary, detailed, executive] = await Promise.all([
      latestPreliminaryReport(assessment.id),
      latestDetailedReport(assessment.id),
      latestExecutiveReport(assessment.id),
    ]);

    // Customers only see report content after human approval.
    const isStaff = req.user!.role === 'administrator' || req.user!.role === 'reviewer';
    const detailedVisible =
      detailed && (isStaff || detailed.reviewStatus === 'approved') ? detailed : null;
    const executiveVisible =
      executive && (isStaff || executive.reviewStatus === 'approved') ? executive : null;

    // Visible reports are projected (never the raw document): customers and
    // staff alike only get the effective (AI + reviewer-edited) content plus
    // delivery metadata - internal fields like download tokens, reviewer ids
    // and usage stats stay server-side. Mirrors GET /:id/reports exactly.
    res.json({
      assessment,
      preliminary: preliminary ? { ...preliminary, rawResponse: undefined } : null,
      detailed: detailed
        ? detailedVisible
          ? {
              id: detailed.id,
              reviewStatus: detailed.reviewStatus,
              content: effectiveContent(detailed),
              reviewerNotes: detailed.reviewerNotes ?? null,
              approvedAt: detailed.approvedAt ?? null,
              deliveredAt: detailed.deliveredAt ?? null,
              pdfAvailable: Boolean(detailed.pdfPath),
              contentHidden: false,
            }
          : {
              id: detailed.id,
              reviewStatus: detailed.reviewStatus,
              approvedAt: detailed.approvedAt ?? null,
              deliveredAt: detailed.deliveredAt ?? null,
              pdfAvailable: false,
              contentHidden: true,
            }
        : null,
      executive: executive
        ? executiveVisible
          ? {
              id: executive.id,
              reviewStatus: executive.reviewStatus,
              content: effectiveExecutiveContent(executive),
              reviewerNotes: executive.reviewerNotes ?? null,
              approvedAt: executive.approvedAt ?? null,
              deliveredAt: executive.deliveredAt ?? null,
              pdfAvailable: Boolean(executive.pdfPath),
              contentHidden: false,
            }
          : {
              id: executive.id,
              reviewStatus: executive.reviewStatus,
              approvedAt: executive.approvedAt ?? null,
              deliveredAt: executive.deliveredAt ?? null,
              pdfAvailable: false,
              contentHidden: true,
            }
        : null,
    });
  })
);

// ---------------------------------------------------------------------------
// PATCH /api/assessments/:id/file - attach an uploaded diagram (wizard step 1)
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
    // Best effort: remove the previously attached diagram - otherwise
    // re-attaching accumulates orphaned files forever (especially with the
    // local driver, where the disk is the whole point).
    if (assessment.file && assessment.file.path !== file.path) {
      await deleteFiles([assessment.file.path]);
    }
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
// POST /api/assessments/:id/file/upload - direct upload to the local driver
// ---------------------------------------------------------------------------
// The client POSTs the raw file bytes straight to the API (no signed-URL /
// client-side resumable upload flow):
//   Content-Type: the file's MIME type (image/png | image/jpeg | application/pdf)
//   X-File-Name:  the original file name
//   Body:         raw bytes, at most MAX_UPLOAD_BYTES
// Only available with STORAGE_DRIVER=local - the web client calls this route
// exclusively in local mode. NOTE: express.raw is scoped to THIS route (see
// app.ts); a global raw parser would swallow the JSON bodies of every other
// endpoint.
const LOCAL_DRIVER_ONLY: RequestHandler = (_req, _res, next) => {
  if (!features.storageLocal) {
    next(new ApiError(501, 'Direct API uploads require the local storage driver', 'not_implemented'));
    return;
  }
  next();
};

const EXTENSION_BY_CONTENT_TYPE: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpeg',
  'application/pdf': 'pdf',
};

router.post(
  '/:id/file/upload',
  LOCAL_DRIVER_ONLY,
  express.raw({ type: '*/*', limit: env.MAX_UPLOAD_BYTES }),
  asyncHandler(async (req, res) => {
    const assessment = await getAssessment(req.params.id);
    assertCanAccess(req.user!, assessment);
    if (assessment.status !== 'Draft' && assessment.status !== 'Failed') {
      throw ApiError.conflict(`Cannot attach a file while the assessment is "${assessment.status}".`);
    }

    const contentType = String(req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
    if (!(ALLOWED_UPLOAD_TYPES as readonly string[]).includes(contentType)) {
      throw ApiError.badRequest('Unsupported file type. Upload PNG, JPG/JPEG or PDF.');
    }

    // The web client URI-encodes the filename (HTTP header values must be
    // ASCII-safe). Decode it server-side; fall back to the raw value when the
    // percent-encoding is malformed.
    const rawName = String(req.headers['x-file-name'] ?? '').trim();
    if (!rawName) throw ApiError.badRequest('Missing X-File-Name header.');
    let originalName = rawName;
    try {
      originalName = decodeURIComponent(rawName);
    } catch {
      // Malformed percent-encoding - keep the raw value; sanitized below.
    }

    // Sanitize: the name is stored as originalName and flows into
    // Content-Disposition, so strip path separators and control characters
    // (disk paths are server-generated, so this is defense in depth) and cap
    // the length.
    originalName = originalName
      .replace(/[/\\\u0000-\u001f\u007f]/g, '')
      .replace(/"/g, '_')
      .trim();
    // Cap at 200 codepoints - never split a surrogate pair.
    const codepoints = Array.from(originalName);
    originalName = codepoints.length > 200 ? codepoints.slice(0, 200).join('') : originalName;
    if (!originalName) throw ApiError.badRequest('Invalid X-File-Name header.');

    const body = req.body;
    if (!Buffer.isBuffer(body) || body.length === 0) {
      throw ApiError.badRequest('Empty upload body.');
    }
    if (body.length > env.MAX_UPLOAD_BYTES) {
      throw ApiError.badRequest(
        `File size must be between 1 byte and ${Math.round(env.MAX_UPLOAD_BYTES / (1024 * 1024))} MB`
      );
    }

    // Server-generated path inside the owner's folder - never trust client paths.
    const ext = EXTENSION_BY_CONTENT_TYPE[contentType] ?? 'bin';
    const uploadPath = `assessments/${assessment.userId}/${assessment.id}/diagram_${Date.now()}.${ext}`;
    await saveUpload(uploadPath, body);

    const file = await verifyUploadedFile({
      path: uploadPath,
      fileName: uploadPath.slice(uploadPath.lastIndexOf('/') + 1),
      originalName,
      contentType,
      sizeBytes: body.length,
    });

    await db()
      .collection('assessments')
      .doc(assessment.id)
      .update({ file, updatedAt: new Date().toISOString() });
    // Best effort: remove the previously attached diagram (see PATCH /:id/file).
    if (assessment.file && assessment.file.path !== file.path) {
      await deleteFiles([assessment.file.path]);
    }
    await logAudit({
      assessmentId: assessment.id,
      actorId: req.user!.uid,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: AUDIT_ACTIONS.FILE_ATTACHED,
      metadata: { path: file.path, sizeBytes: file.sizeBytes },
    });

    const updated = await getAssessment(assessment.id);
    res.status(201).json({ assessment: updated });
  })
);

// ---------------------------------------------------------------------------
// GET /api/assessments/:id/file - stream the attached diagram (owner or staff)
// ---------------------------------------------------------------------------
// Works with BOTH storage drivers: Cloud Storage for the firebase driver, the
// API host's disk for the local driver. This is the authenticated replacement
// for signed URLs (which the local driver cannot issue).
router.get(
  '/:id/file',
  asyncHandler(async (req, res) => {
    const assessment = await getAssessment(req.params.id);
    // Owner or staff (assertCanAccess already permits staff roles).
    assertCanAccess(req.user!, assessment);
    if (!assessment.file) throw ApiError.notFound('No architecture diagram attached');

    const file = await downloadFile(assessment.file.path);
    // Neutralise header-injection characters in the user-supplied name.
    const safeName = assessment.file.originalName.replace(/["\r\n]/g, '_');
    // Node rejects header values containing anything outside Latin-1, so raw
    // UTF-8 names (CJK, Cyrillic, emoji, …) cannot go into a plain filename=.
    // Emit an ASCII fallback plus the RFC 5987 extended parameter
    // (UTF-8'' + percent-encoding), which is pure ASCII and preferred by all
    // modern browsers.
    const asciiFallback = safeName.replace(/[^\x20-\x7e]/g, '_').trim() || 'diagram';
    res.setHeader('Content-Type', file.contentType);
    res.setHeader(
      'Content-Disposition',
      `inline; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(safeName)}`
    );
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(file.buffer);
  })
);

// ---------------------------------------------------------------------------
// PATCH /api/assessments/:id/context - business context (wizard step 2)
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
// POST /api/assessments/:id/submit - start the free AI analysis (wizard step 4)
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
// POST /api/assessments/:id/analyze/retry - retry after a failure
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
    // that has already been paid for - doing so would demote it to a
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
// GET /api/assessments/:id/timeline - audit history for processing/status views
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
// DELETE /api/assessments/:id - owner may delete pre-submission assessments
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
    for (const collection of ['preliminaryReports', 'detailedReports', 'executiveReports', 'payments', 'auditLogs']) {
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