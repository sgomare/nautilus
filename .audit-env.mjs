// Dev-only audit: compares .env.example credentials against the real
// apps/api/.env WITHOUT printing any secret material. Outputs only
// fingerprints (sha256 prefixes), body lengths, and boolean verdicts.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

function getEnvValue(text, name) {
  const m = text.match(new RegExp(`^${name}=(.*)$`, 'm'));
  if (!m) return null;
  let v = m[1];
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
  return v;
}

// Normalize a PEM value to its base64 body and fingerprint it.
function pemFingerprint(val) {
  if (!val) return null;
  const unescaped = val.replace(/\\n/g, '\n');
  const body = unescaped
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----/g, '')
    .replace(/-----END [A-Z ]*PRIVATE KEY-----/g, '')
    .replace(/\s+/g, '');
  return { bodyLength: body.length, hash: createHash('sha256').update(body).digest('hex').slice(0, 16) };
}

const ex = readFileSync('.env.example', 'utf8');
const real = readFileSync('apps/api/.env', 'utf8');

const exKey = pemFingerprint(getEnvValue(ex, 'FIREBASE_PRIVATE_KEY'));
const realKey = pemFingerprint(getEnvValue(real, 'FIREBASE_PRIVATE_KEY'));

console.log('=== FIREBASE_PRIVATE_KEY ===');
console.log('.env.example :', exKey ? `bodyLength=${exKey.bodyLength} fingerprint=${exKey.hash}` : 'absent');
console.log('apps/api/.env:', realKey ? `bodyLength=${realKey.bodyLength} fingerprint=${realKey.hash}` : 'absent');
console.log('example key == real key?', exKey && realKey ? (exKey.hash === realKey.hash ? 'YES  *** LEAK ***' : 'no (different)') : 'n/a');
console.log('example key looks like a real RSA key (body > 1000 chars)?', exKey ? (exKey.bodyLength > 1000 ? 'YES - INVESTIGATE' : 'no (short placeholder)') : 'n/a');

console.log('\n=== FIREBASE_CLIENT_EMAIL ===');
const exEmail = getEnvValue(ex, 'FIREBASE_CLIENT_EMAIL');
const realEmail = getEnvValue(real, 'FIREBASE_CLIENT_EMAIL');
console.log('example references real project (nautilus-efea3)?', exEmail && exEmail.includes('nautilus-efea3') ? 'YES - INVESTIGATE' : 'no');
console.log('example email == real email?', exEmail && realEmail ? (exEmail === realEmail ? 'YES - matches real' : 'no') : 'n/a');

console.log('\n=== other high-value keys in .env.example (should be placeholders/empty) ===');
for (const name of ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'RESEND_API_KEY', 'GEMINI_API_KEY', 'AI_API_KEY']) {
  const v = getEnvValue(ex, name);
  const empty = v === null || v === '' || /^\s*$/.test(v);
  console.log(`${name}: ${empty ? 'empty/placeholder' : `PRESENT (len=${v.length}) - review`}`);
}
