// Dev-only wipe: removes all test/assessment data so the E2E can run against
// a clean slate. NEVER touches the `users` collection or the `config`
// (pricing) doc - those are kept deliberately.
import { readFileSync, rmSync, existsSync, readdirSync, statSync } from 'node:fs';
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
      privateKey: env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n'),
    }),
    projectId: env.FIREBASE_PROJECT_ID,
  });
}
const db = getFirestore();

let counts = { assessments: 0, preliminaryReports: 0, detailedReports: 0, executiveReports: 0, payments: 0, auditLogs: 0 };

// 1. Delete every assessment and its document group.
const asmtSnap = await db.collection('assessments').get();
for (const a of asmtSnap.docs) {
  const batch = db.batch();
  for (const cg of ['preliminaryReports', 'detailedReports', 'executiveReports']) {
    const s = await db.collection(cg).where('assessmentId', '==', a.id).get();
    s.docs.forEach((d) => batch.delete(d.ref));
    counts[cg] += s.size;
  }
  const pay = await db.collection('payments').where('assessmentId', '==', a.id).get();
  pay.docs.forEach((d) => batch.delete(d.ref));
  counts.payments += pay.size;
  const logs = await db.collection('auditLogs').where('assessmentId', '==', a.id).get();
  logs.docs.forEach((d) => batch.delete(d.ref));
  counts.auditLogs += logs.size;
  batch.delete(a.ref);
  await batch.commit();
  counts.assessments += 1;
}

// 2. Delete any leftover audit logs (e.g. keyed only by userId).
const leftover = await db.collection('auditLogs').get();
const lbatch = db.batch();
leftover.docs.forEach((d) => lbatch.delete(d.ref));
await lbatch.commit();
counts.auditLogs += leftover.size;

// 3. Delete local uploaded files (the app recreates the dir on next upload).
const uploadsDir = new URL('./apps/api/.data/uploads', import.meta.url).pathname;
let filesRemoved = 0;
if (existsSync(uploadsDir)) {
  for (const f of globFiles(uploadsDir)) { rmSync(f); filesRemoved += 1; }
}

function globFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const p = `${dir}/${entry}`;
    if (statSync(p).isDirectory()) out.push(...globFiles(p));
    else out.push(p);
  }
  return out;
}

console.log('Deleted:', JSON.stringify(counts, null, 2));
console.log(`Uploaded files removed: ${filesRemoved}`);
console.log('Kept: users collection + config/pricing (untouched).');

// Sanity: confirm users + config still present.
const usersLeft = await db.collection('users').get();
const configLeft = await db.collection('config').get();
console.log(`Sanity check -> users: ${usersLeft.size}, config: ${configLeft.size}`);
process.exit(0);
