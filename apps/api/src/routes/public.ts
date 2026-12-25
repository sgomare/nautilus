import { Router } from 'express';
import { createHash, timingSafeEqual } from 'node:crypto';
import type { DetailedReport, ExecutiveReport } from '@nautilus/shared';
import { asyncHandler } from '../utils/asyncHandler';
import { ApiError } from '../utils/errors';
import { db } from '../lib/firebase';
import { env, features } from '../config/env';
import { getPricing } from '../services/pricing';
import { downloadFile } from '../services/storage';

const router = Router();

// ---------------------------------------------------------------------------
// GET /api/health - liveness + integration status (no secrets exposed)
// ---------------------------------------------------------------------------
router.get('/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'nautilus-api',
    version: '0.1.0',
    uptimeSeconds: Math.round(process.uptime()),
    features: {
      ai: features.aiConfigured || features.aiMock,
      aiMock: features.aiMock,
      aiProvider: features.aiProvider,
      payments: features.stripeConfigured,
      simulatedPayments: features.simulatePayments,
      email: features.resendConfigured,
    },
  });
});

// ---------------------------------------------------------------------------
// GET /api/pricing - public pricing (used by landing + pricing pages)
// ---------------------------------------------------------------------------
router.get('/pricing', asyncHandler(async (_req, res) => {
  res.json({ pricing: await getPricing() });
}));

// ---------------------------------------------------------------------------
// GET /api/public/reports/:id/download?token=...
// ------------------------------------------------------------------------------
// Tokenized report download used by the delivery email link. No Firebase auth
// required - the single-purpose token (rotated on approval, expiring) is the
// credential. Tokens are stored hashed-equivalent (plain) on the report doc and
// expire automatically.
// ---------------------------------------------------------------------------
router.get(
  '/public/reports/:id/download',
  asyncHandler(async (req, res) => {
    const token = String(req.query.token ?? '');
    if (!token) throw ApiError.unauthorized('Missing download token');

    // Resolve the id against both report collections (detailed first, then
    // executive) so one tokenized route serves every report type.
    let snap = await db().collection('detailedReports').doc(req.params.id).get();
    if (!snap.exists) {
      snap = await db().collection('executiveReports').doc(req.params.id).get();
    }
    if (!snap.exists) throw ApiError.notFound('Report not found');
    const report = { id: snap.id, ...(snap.data() as Omit<DetailedReport & ExecutiveReport, 'id'>) };

    if (report.reviewStatus !== 'approved' || !report.pdfPath) {
      throw ApiError.forbidden('This report is not approved for delivery yet.');
    }
    if (!report.downloadToken) {
      throw ApiError.forbidden('Invalid download token.');
    }
    // Timing-safe comparison: hash both values to a fixed-length digest so
    // the comparison neither leaks length/first-mismatch info nor short-circuits.
    const expected = createHash('sha256').update(report.downloadToken).digest();
    const actual = createHash('sha256').update(token).digest();
    if (!timingSafeEqual(expected, actual)) {
      throw ApiError.forbidden('Invalid download token.');
    }
    if (!report.downloadTokenExpiresAt || new Date(report.downloadTokenExpiresAt).getTime() < Date.now()) {
      throw ApiError.forbidden('This download link has expired. Please contact support for a new link.');
    }

    const file = await downloadFile(report.pdfPath);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="nautilus-report-${report.assessmentId}.pdf"`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(file.buffer);
  })
);

// ---------------------------------------------------------------------------
// GET /api/config - small public configuration blob (app URL echo for emails,
// storage driver so the web client knows whether to use direct API uploads)
// ---------------------------------------------------------------------------
router.get('/config', (_req, res) => {
  res.json({ appUrl: env.PUBLIC_APP_URL, storageDriver: env.STORAGE_DRIVER });
});

export default router;