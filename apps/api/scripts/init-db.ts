/**
 * Database initialization script.
 * ------------------------------------------------------------------------------
 * Run with: npm run init:db  (from the repo root or apps/api)
 *
 * 1. Seeds config/pricing with the default tier prices (if not already set).
 * 2. Grants the administrator/reviewer roles to the emails listed in
 *    ADMIN_EMAILS / REVIEWER_EMAILS. If the Firebase Auth user does not exist
 *    yet, the role is granted automatically on their first API login (see
 *    middleware/auth.ts), so this step is best-effort for new accounts.
 */
import 'dotenv/config';
import { initFirebase, db, authAdmin } from '../src/lib/firebase';
import { env } from '../src/config/env';
import { defaultPricing } from '../src/services/pricing';
import { nowIso } from '../src/utils/asyncHandler';

async function main(): Promise<void> {
  initFirebase();
  // eslint-disable-next-line no-console
  console.log('🐚 Initializing Nautilus database…');

  // 1. Pricing configuration.
  const pricingRef = db().collection('config').doc('pricing');
  const existing = await pricingRef.get();
  if (!existing.exists) {
    await pricingRef.set(defaultPricing());
    // eslint-disable-next-line no-console
    console.log('   ✅ Seeded config/pricing with default tier prices.');
  } else {
    // Merge in any tiers missing from a previously seeded document (e.g. the
    // executive tier added after the first seed) so the stored config stays
    // complete. Existing tier prices are never overwritten.
    const stored = existing.data() as { tiers?: Record<string, unknown> };
    const defaults = defaultPricing();
    const missing = (Object.keys(defaults.tiers) as (keyof typeof defaults.tiers)[]).filter(
      (tier) => !stored.tiers?.[tier]
    );
    if (missing.length > 0) {
      await pricingRef.set(
        {
          tiers: {
            ...stored.tiers,
            ...Object.fromEntries(missing.map((tier) => [tier, defaults.tiers[tier]])),
          },
          updatedAt: nowIso(),
        },
        { merge: true }
      );
      // eslint-disable-next-line no-console
      console.log(`   ✅ Merged missing tiers into config/pricing: ${missing.join(', ')}.`);
    } else {
      // eslint-disable-next-line no-console
      console.log('   ℹ️  config/pricing already exists - leaving it untouched.');
    }
  }

  // 2. Bootstrap staff roles.
  const staff: { email: string; role: 'administrator' | 'reviewer' }[] = [
    ...env.adminEmails.map((email) => ({ email, role: 'administrator' as const })),
    ...env.reviewerEmails.map((email) => ({ email, role: 'reviewer' as const })),
  ];

  for (const { email, role } of staff) {
    try {
      const user = await authAdmin().getUserByEmail(email);
      await db()
        .collection('users')
        .doc(user.uid)
        .set(
          {
            uid: user.uid,
            email: email.toLowerCase(),
            displayName: user.displayName || email.split('@')[0],
            role,
            updatedAt: nowIso(),
          },
          { merge: true }
        );
      // eslint-disable-next-line no-console
      console.log(`   ✅ Granted "${role}" to ${email} (${user.uid}).`);
    } catch {
      // eslint-disable-next-line no-console
      console.log(
        `   ℹ️  No Auth account yet for ${email} - the "${role}" role will be granted automatically on first login.`
      );
    }
  }

  // eslint-disable-next-line no-console
  console.log('Done.');
  process.exit(0);
}

main().catch((err) => {
  // eslint-disable-next-line no-console
  console.error('init:db failed:', err);
  process.exit(1);
});