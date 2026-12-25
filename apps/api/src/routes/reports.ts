import { Router } from 'express';
import type { DetailedReport } from '@nautilus/shared';
import { requireAuth } from '../middleware/auth';
import { asyncHandler } from '../utils/asyncHandler';
import { ApiError } from '../utils/errors';
import { db } from '../lib/firebase';
import {
  assertCanAccess,
  effectiveContent,
  getAssessment,
  latestDetailedReport,
  latestPreliminaryReport,
} from '../services/assessments';
import { downloadFile } from '../services/storage';

const router = Router();

// NOTE: this router is mounted at the API root (it serves both
// /assessments/:id/reports and /reports/:id/pdf), so auth must be applied per
// route - a global `router.use(requireAuth)` here would also guard unrelated
// public routes (health, pricing, webhooks) mounted elsewhere.

// ---------------------------------------------------------------------------
// GET /api/assessments/:id/reports - preliminary + detailed report access
// ------------------------------------------------------------------------------
// Preliminary reports are visible to the owner as soon as they exist.
// Detailed report CONTENT is only exposed after human approval (or to staff).
// Before approval the owner sees review metadata only.
// ---------------------------------------------------------------------------
router.get(
  '/assessments/:id/reports',
  requireAuth,
  asyncHandler(async (req, res) => {
    const assessment = await getAssessment(req.params.id);
    assertCanAccess(req.user!, assessment);

    const [preliminary, detailed] = await Promise.all([
      latestPreliminaryReport(assessment.id),
      latestDetailedReport(assessment.id),
    ]);

    const isStaff = req.user!.role === 'administrator' || req.user!.role === 'reviewer';
    const canSeeDetailedContent = Boolean(detailed && (isStaff || detailed.reviewStatus === 'approved'));

    res.json({
      assessment: {
        id: assessment.id,
        title: assessment.title,
        status: assessment.status,
        purchasedTier: assessment.purchasedTier ?? null,
      },
      preliminary: preliminary ? { ...preliminary, rawResponse: undefined } : null,
      detailed: detailed
        ? canSeeDetailedContent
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
              message:
                detailed.reviewStatus === 'pending' || detailed.reviewStatus === 'in_review'
                  ? 'Your detailed report is being reviewed by a human expert. You will be emailed as soon as it is approved.'
                  : 'Your report is not available yet.',
            }
        : null,
    });
  })
);

// ---------------------------------------------------------------------------
// GET /api/reports/:id/pdf - authenticated owner/staff PDF access
// ---------------------------------------------------------------------------
router.get(
  '/reports/:id/pdf',
  requireAuth,
  asyncHandler(async (req, res) => {
    const snap = await db().collection('detailedReports').doc(req.params.id).get();
    if (!snap.exists) throw ApiError.notFound('Report not found');
    const report = { id: snap.id, ...(snap.data() as Omit<DetailedReport, 'id'>) };

    const assessment = await getAssessment(report.assessmentId);
    assertCanAccess(req.user!, assessment);

    if (!report.pdfPath) {
      throw ApiError.notFound('The final PDF has not been generated for this report yet.');
    }

    const file = await downloadFile(report.pdfPath);
    const disposition = req.query.download === '1' ? 'attachment' : 'inline';
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `${disposition}; filename="nautilus-report-${assessment.id}.pdf"`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(file.buffer);
  })
);

export default router;