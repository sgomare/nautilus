// Full E2E against the real API + real local LLM (no mocks):
// 1. Executive flow: signup -> draft -> upload -> context -> submit -> preliminary
//    -> checkout executive -> simulated payment -> poll Pending Human Review
//    -> admin approves (promoted via .e2e-admin.mjs) -> customer sees content
//    -> tokenized public download.
// 2. Detailed flow: second assessment -> checkout detailed -> payment ->
//    poll -> admin reads targetArchitecture.mermaidDiagram -> approves.
// 3. Cleanup: demote + delete user (cascade).
import { deflateSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const API = 'http://localhost:8080';
const EMAIL = 'llm-e2e-exec@nautilus.test';
const PASSWORD = 'LlmE2e!2026';
const WEB_ENV = '/Users/shankar/Projects/nautilus/apps/web/.env.local';
const ADMIN_HELPER = new URL('./.e2e-admin.mjs', import.meta.url).pathname;

function admin(...args) {
  return execFileSync(process.execPath, [ADMIN_HELPER, ...args], { encoding: 'utf8' }).trim();
}

// --- minimal PNG writer (synthetic 3-box diagram) ----------------------------
function crc32(buf) {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body) >>> 0);
  return Buffer.concat([len, body, crc]);
}
function makePng(w, h, draw) {
  const raw = Buffer.alloc(h * (1 + w * 3));
  for (let y = 0; y < h; y++) {
    const row = y * (1 + w * 3);
    raw[row] = 0;
    for (let x = 0; x < w; x++) {
      const [r, g, b] = draw(x, y);
      raw[row + 1 + x * 3] = r;
      raw[row + 2 + x * 3] = g;
      raw[row + 3 + x * 3] = b;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
const png = makePng(320, 200, (x, y) => {
  const inRect = (x0, y0, x1, y1) => x >= x0 && x < x1 && y >= y0 && y < y1;
  if (inRect(20, 20, 110, 80)) return [37, 99, 235];
  if (inRect(200, 20, 290, 80)) return [22, 163, 74];
  if (inRect(110, 120, 200, 180)) return [234, 88, 12];
  if (y >= 49 && y <= 51 && x >= 110 && x < 200) return [15, 23, 42];
  if (x >= 64 && x <= 66 && y >= 80 && y < 120) return [15, 23, 42];
  return [255, 255, 255];
});

async function waitForStatus(token, id, statuses, timeoutMs = 600_000) {
  const deadline = Date.now() + timeoutMs;
  let last = '';
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 5000));
    const data = await fetch(`${API}/api/assessments/${id}`, {
      headers: { Authorization: `Bearer ${token}` },
    }).then((r) => r.json());
    last = data.assessment?.status ?? '';
    console.log(`  status: ${last}`);
    if (statuses.includes(last)) return data;
    if (last === 'Failed') throw new Error(`assessment failed: ${data.assessment?.lastError ?? 'unknown'}`);
  }
  throw new Error(`timed out waiting for ${statuses.join('/')} (last: ${last})`);
}

async function runCycle({ token, auth, title, tier }) {
  // create draft
  const created = await fetch(`${API}/api/assessments`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({ title }),
  }).then((r) => r.json());
  if (!created.assessment?.id) throw new Error(`create failed: ${JSON.stringify(created)}`);
  const id = created.assessment.id;
  console.log(`${tier} draft: ${id}`);

  // upload diagram
  const up = await fetch(`${API}/api/assessments/${id}/file/upload`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'image/png', 'X-File-Name': 'e2e-diagram.png' },
    body: png,
  });
  if (up.status !== 201) throw new Error(`upload failed (${up.status}): ${await up.text()}`);

  // context + submit
  const ctx = await fetch(`${API}/api/assessments/${id}/context`, {
    method: 'PATCH',
    headers: auth,
    body: JSON.stringify({
      industry: 'Logistics',
      businessObjective: 'Cut manual dispatch work in half with AI-assisted routing.',
      cloudProvider: 'AWS',
    }),
  });
  if (!ctx.ok) throw new Error(`context failed (${ctx.status}): ${await ctx.text()}`);
  const sub = await fetch(`${API}/api/assessments/${id}/submit`, { method: 'POST', headers: auth });
  if (sub.status !== 202) throw new Error(`submit failed (${sub.status}): ${await sub.text()}`);
  console.log(`${tier}: submitted, polling preliminary analysis...`);

  // preliminary
  await waitForStatus(token, id, ['Preliminary Ready']);
  console.log(`${tier}: preliminary ready`);

  // checkout + simulated payment
  const checkout = await fetch(`${API}/api/assessments/${id}/checkout`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({ tier }),
  }).then((r) => r.json());
  if (!checkout.paymentId) throw new Error(`checkout failed: ${JSON.stringify(checkout)}`);
  const paid = await fetch(`${API}/api/payments/${checkout.paymentId}/simulate`, {
    method: 'POST',
    headers: auth,
  });
  if (!paid.ok) throw new Error(`simulate failed (${paid.status}): ${await paid.text()}`);
  console.log(`${tier}: paid (simulated), polling ${tier} analysis...`);

  // paid analysis
  await waitForStatus(token, id, ['Pending Human Review']);
  return id;
}

async function main() {
  const key = readFileSync(WEB_ENV, 'utf8').match(/NEXT_PUBLIC_FIREBASE_API_KEY="?([^"\n]+)"?/)[1];
  const creds = { email: EMAIL, password: PASSWORD, returnSecureToken: true };
  let authRes = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${key}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(creds),
  }).then((r) => r.json());
  if (!authRes.idToken) {
    authRes = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=${key}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(creds),
    }).then((r) => r.json());
  }
  if (!authRes.idToken) throw new Error(`auth failed: ${JSON.stringify(authRes)}`);
  const token = authRes.idToken;
  const auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  console.log(`signed in as ${EMAIL}`);

  try {
    // === 1. Executive flow =====================================================
    const execId = await runCycle({ token, auth, title: 'E2E executive brief', tier: 'executive' });

    // Promote to administrator so we can review/approve via the admin API.
    console.log(admin('promote', EMAIL));

    // Admin bundle must contain the executive report.
    const bundle = await fetch(`${API}/api/admin/assessments/${execId}`, { headers: auth }).then((r) => r.json());
    const execReports = bundle.executiveReports ?? [];
    if (execReports.length !== 1) throw new Error(`expected 1 executive report, got ${execReports.length}`);
    const execReport = execReports[0];
    const ec = execReport.content;
    console.log('executive content:');
    console.log('  headline:', ec.headline);
    console.log('  summary:', String(ec.summary).slice(0, 220));
    console.log('  cards:', ec.cards.map((c) => `${c.label}=${c.value}`).join(' | '));
    console.log('  findings:', ec.keyFindings.map((f) => `${f.finding} [${f.status}]`).join(' | '));
    console.log('  risks:', ec.topRisks.map((r) => `${r.risk} (${r.impact})`).join(' | '));
    console.log('  next steps:', ec.recommendedNextSteps.join(' | '));
    if (!ec.headline || ec.cards.length < 3 || ec.keyFindings.length < 1 || ec.topRisks.length < 3) {
      throw new Error('executive content failed quality gates');
    }

    // Approve as admin.
    const approve = await fetch(`${API}/api/admin/executive-reports/${execReport.id}/approve`, {
      method: 'POST',
      headers: auth,
    }).then(async (r) => ({ status: r.status, body: await r.json() }));
    if (approve.status !== 200) throw new Error(`approve failed (${approve.status}): ${JSON.stringify(approve.body)}`);
    console.log(`executive approved (delivered=${approve.body.delivered}, pdf=${approve.body.report?.pdfPath})`);

    // Customer now sees the approved executive content.
    const custBundle = await fetch(`${API}/api/assessments/${execId}`, { headers: auth }).then((r) => r.json());
    if (!custBundle.executive || custBundle.executive.contentHidden || !custBundle.executive.content?.headline) {
      throw new Error(`customer executive content not visible: ${JSON.stringify(custBundle.executive)?.slice(0, 200)}`);
    }
    console.log('customer sees executive content: ok');

    // Tokenized public download.
    const dl = await fetch(
      `${API}/api/public/reports/${execReport.id}/download?token=${approve.body.report.downloadToken}`
    );
    if (dl.status !== 200) throw new Error(`public download failed (${dl.status})`);
    const buf = Buffer.from(await dl.arrayBuffer());
    if (buf.subarray(0, 5).toString() !== '%PDF-') throw new Error('downloaded file is not a PDF');
    console.log(`public download: ok (${buf.length} bytes)`);

    // === 2. Detailed flow (mermaid check) ======================================
    const detId = await runCycle({ token, auth, title: 'E2E detailed report', tier: 'detailed' });

    const detBundle = await fetch(`${API}/api/admin/assessments/${detId}`, { headers: auth }).then((r) => r.json());
    const detReports = detBundle.detailedReports ?? [];
    if (detReports.length !== 1) throw new Error(`expected 1 detailed report, got ${detReports.length}`);
    const detReport = detReports[0];
    const ta = detReport.aiGeneratedContent?.targetArchitecture ?? detReport.content?.targetArchitecture;
    console.log('detailed targetArchitecture.mermaidDiagram present:', Boolean(ta?.mermaidDiagram));
    if (ta?.mermaidDiagram) console.log(String(ta.mermaidDiagram).split('\n').slice(0, 8).join('\n'));
    console.log('detailed executiveSummary:', String(detReport.aiGeneratedContent?.executiveSummary ?? '').slice(0, 200));

    const detApprove = await fetch(`${API}/api/admin/reports/${detReport.id}/approve`, {
      method: 'POST',
      headers: auth,
    }).then(async (r) => ({ status: r.status, body: await r.json() }));
    if (detApprove.status !== 200) throw new Error(`detailed approve failed (${detApprove.status}): ${JSON.stringify(detApprove.body)}`);
    console.log('detailed approved: ok');

    console.log('E2E PASS: executive + detailed workflows validated against the real local LLM');
  } finally {
    // === 3. Cleanup ============================================================
    try {
      console.log(admin('demote', EMAIL));
      const del = await fetch(`${API}/api/users/me`, { method: 'DELETE', headers: auth }).then((r) => r.json());
      console.log('cleanup:', JSON.stringify(del));
    } catch (err) {
      console.error('cleanup error:', err instanceof Error ? err.message : err);
    }
  }
}

main().catch((err) => {
  console.error('E2E FAIL:', err instanceof Error ? err.message : err);
  process.exit(1);
});