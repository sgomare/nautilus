import { Router } from 'express';
import { updateProfileSchema, type Assessment, type UserProfile } from '@nautilus/shared';
import { requireAuth } from '../middleware/auth';
import { validate } from '../middleware/validate';
import { asyncHandler, nowIso } from '../utils/asyncHandler';
import { db, authAdmin } from '../lib/firebase';
import { sendEmail, templates } from '../services/email';
import { deleteFiles } from '../services/storage';
import { logAudit } from '../services/audit';
import { AUDIT_ACTIONS } from '@nautilus/shared';

const router = Router();
router.use(requireAuth);

// ---------------------------------------------------------------------------
// GET /api/users/me - current profile (also the lazy user-sync endpoint)
// ---------------------------------------------------------------------------
router.get(
  '/me',
  asyncHandler(async (req, res) => {
    res.json({ user: req.user });
  })
);

// ---------------------------------------------------------------------------
// PATCH /api/users/me - update display name
// ---------------------------------------------------------------------------
router.patch(
  '/me',
  validate(updateProfileSchema),
  asyncHandler(async (req, res) => {
    const { displayName } = req.validated as { displayName?: string };
    if (displayName) {
      await db().collection('users').doc(req.user!.uid).update({ displayName, updatedAt: nowIso() });
    }
    const snap = await db().collection('users').doc(req.user!.uid).get();
    res.json({ user: { uid: req.user!.uid, ...(snap.data() as Omit<UserProfile, 'uid'>) } });
  })
);

// ---------------------------------------------------------------------------
// POST /api/users/welcome - send the welcome email after registration
// ---------------------------------------------------------------------------
router.post(
  '/welcome',
  asyncHandler(async (req, res) => {
    const result = await sendEmail({
      ...templates.welcome(req.user!.displayName || 'there'),
      to: req.user!.email,
    });
    res.json({ ok: true, sent: result.sent });
  })
);

// ---------------------------------------------------------------------------
// DELETE /api/users/me - account deletion with full data cascade
// ------------------------------------------------------------------------------
// Removes: all assessments (documents + uploaded diagrams + generated PDFs +
// reports + payments + audit logs), the user profile, and the Firebase Auth
// account. This is irreversible.
// ---------------------------------------------------------------------------
router.delete(
  '/me',
  asyncHandler(async (req, res) => {
    const uid = req.user!.uid;
    const storagePaths: string[] = [];

    // 1. Collect and delete all assessments owned by the user.
    const assessmentsSnap = await db().collection('assessments').where('userId', '==', uid).get();
    for (const aDoc of assessmentsSnap.docs) {
      const assessment = aDoc.data() as Assessment;
      if (assessment.file?.path) storagePaths.push(assessment.file.path);

      const related: string[] = ['preliminaryReports', 'detailedReports', 'executiveReports', 'payments', 'auditLogs'];
      const batch = db().batch();
      for (const collection of related) {
        const snap = await db().collection(collection).where('assessmentId', '==', aDoc.id).get();
        snap.docs.forEach((d) => {
          const data = d.data() as { pdfPath?: string };
          if (data.pdfPath) storagePaths.push(data.pdfPath);
          batch.delete(d.ref);
        });
      }
      batch.delete(aDoc.ref);
      await batch.commit();
    }

    // 2. Delete the user profile document.
    await db().collection('users').doc(uid).delete();

    // 3. Delete the Firebase Auth account.
    try {
      await authAdmin().deleteUser(uid);
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error('[account] Failed to delete auth user (profile already removed):', err);
    }

    // 4. Delete stored files last (best effort).
    await deleteFiles(storagePaths);

    // Audit trail for the deletion itself is removed with the account by
    // design (GDPR erasure); record it server-side only.
    // eslint-disable-next-line no-console
    console.log(`[account] Account ${req.user!.email} (${uid}) deleted at ${nowIso()}`);

    res.json({ deleted: true });
  })
);

export default router;