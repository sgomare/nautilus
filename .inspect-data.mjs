// Dev-only inspection: lists Firestore contents so we can decide precisely
// what to delete before a clean re-test.
import { readFileSync } from 'node:fs';
import { initializeApp, cert, getApps } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';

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
      privateKey: env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n'),
    }),
    projectId: env.FIREBASE_PROJECT_ID,
  });
}
const db = getFirestore();
const auth = getAuth();

const collections = [
  'users', 'assessments', 'preliminaryReports', 'detailedReports',
  'executiveReports', 'payments', 'auditLogs', 'config',
];
console.log('=== collection counts ===');
for (const name of collections) {
  const snap = await db.collection(name).get();
  console.log(`  ${name}: ${snap.size}`);
}

console.log('\n=== users (auth + firestore) ===');
const usersSnap = await db.collection('users').get();
for (const doc of usersSnap.docs) {
  const d = doc.data();
  let authExists = false;
  try { await auth.getUser(doc.id); authExists = true; } catch { /* gone */ }
  console.log(`  ${doc.id} | ${d.email ?? '?'} | role=${d.role ?? '?'} | auth=${authExists ? 'yes' : 'NO'}`);
}

console.log('\n=== assessments ===');
const asmtSnap = await db.collection('assessments').get();
for (const doc of asmtSnap.docs) {
  const d = doc.data();
  console.log(`  ${doc.id} | "${d.title ?? '?'}" | status=${d.status ?? '?'} | tier=${d.purchasedTier ?? '-'} | user=${d.userId ?? '?'}`);
}

console.log('\n=== auth accounts (all) ===');
const list = await auth.listUsers(1000);
for (const u of list.users) {
  console.log(`  ${u.uid} | ${u.email ?? '?'} | disabled=${u.disabled}`);
}
process.exit(0);
