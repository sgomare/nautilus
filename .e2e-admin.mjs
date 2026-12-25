// Dev-only E2E helper. Uses the API service account (read from apps/api/.env,
// which is gitignored) to promote/demote a user role and read report
// documents directly from Firestore.
// Usage:
//   node .e2e-admin.mjs promote <email>
//   node .e2e-admin.mjs demote <email>
//   node .e2e-admin.mjs read <assessmentId> <collection>
import { readFileSync } from 'node:fs';
import { initializeApp, cert, getApps } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

const envText = readFileSync(new URL('./apps/api/.env', import.meta.url), 'utf8');
const env = {};
for (const line of envText.split('\n')) {
  const m = line.match(/^([A-Z_]+)=(.*)$/);
  if (m) env[m[1]] = m[2].replace(/^"(.*)"$/, '$1').replace(/^'(.*)'$/, '$1');
}

if (!getApps().length) {
  initializeApp({
    credential: cert({
      projectId: env.FIREBASE_PROJECT_ID,
      clientEmail: env.FIREBASE_CLIENT_EMAIL,
      privateKey: (env.FIREBASE_PRIVATE_KEY ?? '').replace(/\\n/g, '\n'),
    }),
    projectId: env.FIREBASE_PROJECT_ID,
  });
}
const db = getFirestore();

const [cmd, arg1, arg2] = process.argv.slice(2);

async function findByEmail(email) {
  const snap = await db.collection('users').where('email', '==', email.toLowerCase()).limit(1).get();
  if (snap.empty) throw new Error(`user not found: ${email}`);
  return snap.docs[0];
}

if (cmd === 'promote' || cmd === 'demote') {
  const doc = await findByEmail(arg1);
  const role = cmd === 'promote' ? 'administrator' : 'customer';
  await doc.ref.update({ role, updatedAt: new Date().toISOString() });
  console.log(`${cmd}: ${arg1} -> ${role}`);
} else if (cmd === 'read') {
  const snap = await db
    .collection(arg2)
    .where('assessmentId', '==', arg1)
    .orderBy('createdAt', 'desc')
    .limit(1)
    .get();
  if (snap.empty) {
    console.log('none');
    process.exit(0);
  }
  const data = snap.docs[0].data();
  delete data.rawResponse;
  console.log(JSON.stringify({ id: snap.docs[0].id, ...data }, null, 2));
} else {
  console.error('unknown command');
  process.exit(1);
}
process.exit(0);