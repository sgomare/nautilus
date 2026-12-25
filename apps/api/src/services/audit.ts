import type { AssessmentStatus, UserRole } from '@nautilus/shared';
import { db } from '../lib/firebase';
import { nowIso } from '../utils/asyncHandler';

export interface AuditEntry {
  assessmentId: string;
  actorId: string;
  actorEmail?: string;
  actorRole?: UserRole | 'system';
  action: string;
  previousStatus?: AssessmentStatus | null;
  newStatus?: AssessmentStatus | null;
  metadata?: Record<string, unknown>;
}

/** Append a timestamped entry to the assessment audit trail. */
export async function logAudit(entry: AuditEntry): Promise<void> {
  try {
    await db()
      .collection('auditLogs')
      .add({
        ...entry,
        timestamp: nowIso(),
      });
  } catch (err) {
    // Audit failures must never break the main flow, but they must be visible.
    // eslint-disable-next-line no-console
    console.error('[audit] Failed to write audit log:', err);
  }
}