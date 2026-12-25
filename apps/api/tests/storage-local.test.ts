// ==============================================================================
// Local storage driver (STORAGE_DRIVER=local) end-to-end suite.
// ------------------------------------------------------------------------------
// CRITICAL ORDERING: env.ts parses process.env ONCE at module load, and every
// src module (app → routes → services → env) pulls it in transitively. The
// env overrides below must therefore run BEFORE anything from src/ is
// imported — hence the dynamic imports. The vi.mock registrations in
// tests/setup.ts apply to this file's module graph (dynamic imports included),
// and tests/setup.ts resets these env vars for every other test file so the
// override can never leak into another suite via a reused worker process.
// ==============================================================================
import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

// Set BEFORE any src module is imported (see header comment).
process.env.STORAGE_DRIVER = 'local';
process.env.LOCAL_UPLOAD_DIR = await mkdtemp(path.join(tmpdir(), 'nautilus-local-uploads-'));
// Small limit so the oversized-body test stays fast instead of sending >20MB.
process.env.MAX_UPLOAD_BYTES = '4096';

const { createApp, createUser, seedAssessment, authed, fakeDb, resetAll, sentEmails } = await import('./helpers');
const { drainJobs } = await import('../src/services/jobs');

const UPLOAD_ROOT = process.env.LOCAL_UPLOAD_DIR as string;

/** Small fake PNG payload (well under MAX_UPLOAD_BYTES). */
const PNG_BYTES = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(512, 7),
]);

function localPath(rel: string): string {
  return path.join(UPLOAD_ROOT, rel);
}

describe('Local storage driver', () => {
  beforeEach(async () => {
    resetAll();
    // Fresh upload root per test — the local driver writes under LOCAL_UPLOAD_DIR.
    await rm(UPLOAD_ROOT, { recursive: true, force: true });
    await mkdir(UPLOAD_ROOT, { recursive: true });
  });

  async function makeDraft(token: string) {
    const app = createApp();
    const res = await authed(app, token).post('/api/assessments').send({ title: 'Local driver assessment' });
    expect(res.status).toBe(201);
    return { app, id: res.body.assessment.id as string };
  }

  // -------------------------------------------------------------------------
  // (a) Upload endpoint happy path
  // -------------------------------------------------------------------------
  it('uploads a diagram straight to disk and attaches it (201)', async () => {
    const user = await createUser('local-up@nautilus.test');
    const { app, id } = await makeDraft(user.token);

    const res = await authed(app, user.token)
      .post(`/api/assessments/${id}/file/upload`)
      .set('Content-Type', 'image/png')
      .set('X-File-Name', 'checkout flow.png')
      .send(PNG_BYTES);

    expect(res.status).toBe(201);
    const file = res.body.assessment.file as {
      path: string;
      fileName: string;
      originalName: string;
      contentType: string;
      sizeBytes: number;
    };
    expect(file).toBeTruthy();
    expect(file.contentType).toBe('image/png');
    expect(file.originalName).toBe('checkout flow.png');
    expect(file.sizeBytes).toBe(PNG_BYTES.length);
    // Server-generated path inside the owner's folder.
    expect(file.path).toMatch(new RegExp(`^assessments/${user.uid}/${id}/diagram_\\d+\\.png$`));

    // The bytes really landed under LOCAL_UPLOAD_DIR at the recorded path.
    const onDisk = await readFile(localPath(file.path));
    expect(onDisk.equals(PNG_BYTES)).toBe(true);

    // Same audit action as the signed-URL attach flow.
    const audit = await fakeDb.collection('auditLogs').where('assessmentId', '==', id).get();
    const actions = audit.docs.map((d) => (d.data() as { action: string }).action);
    expect(actions).toContain('assessment.file_attached');
  });

  // -------------------------------------------------------------------------
  // (b) Content-type / filename validation
  // -------------------------------------------------------------------------
  it('rejects an unsupported content type (400)', async () => {
    const user = await createUser('local-ct@nautilus.test');
    const { app, id } = await makeDraft(user.token);

    const res = await authed(app, user.token)
      .post(`/api/assessments/${id}/file/upload`)
      .set('Content-Type', 'application/x-msdownload')
      .set('X-File-Name', 'payload.exe')
      .send(Buffer.alloc(64));
    expect(res.status).toBe(400);
    expect(res.body.error.message).toContain('Unsupported file type');
  });

  it('rejects an empty body (400)', async () => {
    const user = await createUser('local-empty@nautilus.test');
    const { app, id } = await makeDraft(user.token);

    const res = await authed(app, user.token)
      .post(`/api/assessments/${id}/file/upload`)
      .set('Content-Type', 'image/png')
      .set('X-File-Name', 'empty.png')
      .send(Buffer.alloc(0));
    expect(res.status).toBe(400);
  });

  it('rejects a JSON-typed body (400)', async () => {
    const user = await createUser('local-json@nautilus.test');
    const { app, id } = await makeDraft(user.token);

    // express.json() consumes JSON-typed bodies before the route-level raw
    // parser runs; the handler must still reject gracefully with 400.
    const res = await authed(app, user.token)
      .post(`/api/assessments/${id}/file/upload`)
      .set('Content-Type', 'application/json')
      .set('X-File-Name', 'notraw.json')
      .send({ not: 'bytes' });
    expect(res.status).toBe(400);
  });

  it('rejects a missing X-File-Name header (400)', async () => {
    const user = await createUser('local-name@nautilus.test');
    const { app, id } = await makeDraft(user.token);

    const res = await authed(app, user.token)
      .post(`/api/assessments/${id}/file/upload`)
      .set('Content-Type', 'image/png')
      .send(PNG_BYTES);
    expect(res.status).toBe(400);
  });

  it('URI-decodes X-File-Name and sanitizes path separators', async () => {
    const user = await createUser('local-enc@nautilus.test');
    const { app, id } = await makeDraft(user.token);

    // The web client sends encodeURIComponent(file.name).
    const encoded = encodeURIComponent('../../plan (final).png');
    const up = await authed(app, user.token)
      .post(`/api/assessments/${id}/file/upload`)
      .set('Content-Type', 'image/png')
      .set('X-File-Name', encoded)
      .send(PNG_BYTES);
    expect(up.status).toBe(201);
    // Decoded, then separators stripped by the sanitizer (dots remain — the
    // name is metadata only; disk paths are server-generated).
    expect(up.body.assessment.file.originalName).toBe('....plan (final).png');

    // The sanitized name flows safely into Content-Disposition.
    const res = await authed(app, user.token).get(`/api/assessments/${id}/file`);
    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toContain('....plan (final).png');
  });

  it('serves diagrams with non-ASCII filenames (RFC 5987 filename*)', async () => {
    const user = await createUser('local-uni@nautilus.test');
    const { app, id } = await makeDraft(user.token);

    // CJK + emoji names are legal but cannot go into a raw header value —
    // the response must use the ASCII-safe RFC 5987 extended parameter.
    const up = await authed(app, user.token)
      .post(`/api/assessments/${id}/file/upload`)
      .set('Content-Type', 'image/png')
      .set('X-File-Name', encodeURIComponent('設計図🚀.png'))
      .send(PNG_BYTES);
    expect(up.status).toBe(201);
    expect(up.body.assessment.file.originalName).toBe('設計図🚀.png');

    const res = await authed(app, user.token).get(`/api/assessments/${id}/file`);
    expect(res.status).toBe(200); // must NOT be a 500 ERR_INVALID_CHAR
    expect(res.headers['content-disposition']).toContain("filename*=UTF-8''");
    expect(res.headers['content-disposition']).toContain(encodeURIComponent('設計図🚀.png'));
    expect(Buffer.from(res.body).equals(PNG_BYTES)).toBe(true);
  });

  // -------------------------------------------------------------------------
  // (c) Oversized body (MAX_UPLOAD_BYTES is overridden to 4096 above)
  // -------------------------------------------------------------------------
  it('rejects an oversized body (413)', async () => {
    const user = await createUser('local-big@nautilus.test');
    const { app, id } = await makeDraft(user.token);

    const res = await authed(app, user.token)
      .post(`/api/assessments/${id}/file/upload`)
      .set('Content-Type', 'image/png')
      .set('X-File-Name', 'huge.png')
      .send(Buffer.alloc(5000));
    expect(res.status).toBe(413);
  });

  // -------------------------------------------------------------------------
  // (d) Authorization mirrors PATCH /:id/file
  // -------------------------------------------------------------------------
  it('rejects an upload by a non-owner (403)', async () => {
    const owner = await createUser('local-owner@nautilus.test');
    const intruder = await createUser('local-intruder@nautilus.test');
    const { app, id } = await makeDraft(owner.token);

    const res = await authed(app, intruder.token)
      .post(`/api/assessments/${id}/file/upload`)
      .set('Content-Type', 'image/png')
      .set('X-File-Name', 'sneaky.png')
      .send(PNG_BYTES);
    expect(res.status).toBe(403);
  });

  it('rejects an upload once the assessment is no longer a draft (409)', async () => {
    const user = await createUser('local-status@nautilus.test');
    const { app, id } = await makeDraft(user.token);
    await fakeDb.collection('assessments').doc(id).update({ status: 'Analyzing' });

    const res = await authed(app, user.token)
      .post(`/api/assessments/${id}/file/upload`)
      .set('Content-Type', 'image/png')
      .set('X-File-Name', 'late.png')
      .send(PNG_BYTES);
    expect(res.status).toBe(409);
  });

  // -------------------------------------------------------------------------
  // (e) GET /api/assessments/:id/file — authenticated streaming
  // -------------------------------------------------------------------------
  it('serves the diagram to the owner with inline disposition', async () => {
    const user = await createUser('local-get@nautilus.test');
    const { app, id } = await makeDraft(user.token);

    await authed(app, user.token)
      .post(`/api/assessments/${id}/file/upload`)
      .set('Content-Type', 'image/png')
      .set('X-File-Name', 'diagram one.png')
      .send(PNG_BYTES);

    const res = await authed(app, user.token).get(`/api/assessments/${id}/file`);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('image/png');
    expect(res.headers['content-disposition']).toContain('inline');
    expect(res.headers['content-disposition']).toContain('diagram one.png');
    expect(Buffer.from(res.body).equals(PNG_BYTES)).toBe(true);
  });

  it('blocks strangers (403) but allows staff', async () => {
    const owner = await createUser('local-get2@nautilus.test');
    const stranger = await createUser('local-get3@nautilus.test');
    const reviewer = await createUser('local-get4@nautilus.test', { role: 'reviewer' });
    const { app, id } = await makeDraft(owner.token);

    const up = await authed(app, owner.token)
      .post(`/api/assessments/${id}/file/upload`)
      .set('Content-Type', 'image/png')
      .set('X-File-Name', 'diagram.png')
      .send(PNG_BYTES);
    expect(up.status).toBe(201);

    const forbidden = await authed(app, stranger.token).get(`/api/assessments/${id}/file`);
    expect(forbidden.status).toBe(403);

    const staff = await authed(app, reviewer.token).get(`/api/assessments/${id}/file`);
    expect(staff.status).toBe(200);
    expect(Buffer.from(staff.body).equals(PNG_BYTES)).toBe(true);
  });

  it('rejects path traversal attempts (400)', async () => {
    const user = await createUser('local-trav@nautilus.test');
    const app = createApp();
    const assessmentId = await seedAssessment({
      userId: user.uid,
      file: {
        path: 'assessments/x/../../../../etc/passwd',
        fileName: 'passwd',
        originalName: 'passwd',
        contentType: 'image/png',
        sizeBytes: 1,
      },
    });

    const res = await authed(app, user.token).get(`/api/assessments/${assessmentId}/file`);
    expect(res.status).toBe(400);

    // Absolute paths outside the upload root are rejected too.
    const absId = await seedAssessment({
      userId: user.uid,
      file: {
        path: '/etc/passwd',
        fileName: 'passwd',
        originalName: 'passwd',
        contentType: 'image/png',
        sizeBytes: 1,
      },
    });
    const absRes = await authed(app, user.token).get(`/api/assessments/${absId}/file`);
    expect(absRes.status).toBe(400);
  });

  it('returns 404 when the referenced file is missing on disk', async () => {
    const user = await createUser('local-missing@nautilus.test');
    const assessmentId = await seedAssessment({
      userId: user.uid,
      file: {
        path: `assessments/${user.uid}/gone.png`,
        fileName: 'gone.png',
        originalName: 'gone.png',
        contentType: 'image/png',
        sizeBytes: 16,
      },
    });

    const res = await authed(createApp(), user.token).get(`/api/assessments/${assessmentId}/file`);
    expect(res.status).toBe(404);
  });

  // -------------------------------------------------------------------------
  // (f) Full local flow: diagram on disk → detailed analysis → approve →
  //     PDF on disk → tokenized public download
  // -------------------------------------------------------------------------
  it('runs the complete paid-report flow entirely on local disk', async () => {
    const customer = await createUser('local-full-cust@nautilus.test');
    const admin = await createUser('local-full-admin@nautilus.test', { role: 'administrator' });

    // Diagram already on the API host's disk (where a direct upload would put it).
    const diagramPath = `assessments/${customer.uid}/full-diagram.png`;
    await mkdir(path.dirname(localPath(diagramPath)), { recursive: true });
    await writeFile(localPath(diagramPath), PNG_BYTES);

    const assessmentId = await seedAssessment({
      userId: customer.uid,
      title: 'Local full flow',
      status: 'Pending Human Review',
      purchasedTier: 'detailed',
      file: {
        path: diagramPath,
        fileName: 'full-diagram.png',
        originalName: 'full-diagram.png',
        contentType: 'image/png',
        sizeBytes: PNG_BYTES.length,
      },
    });
    await fakeDb.collection('payments').add({
      userId: customer.uid,
      assessmentId,
      amount: 39,
      currency: 'usd',
      productTier: 'detailed',
      stripeSessionId: null,
      stripePaymentIntentId: null,
      paymentStatus: 'paid',
      mode: 'stripe',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      paidAt: new Date().toISOString(),
    });

    const app = createApp();

    // Detailed regeneration reads the diagram via downloadFile (local driver).
    const regen = await authed(app, admin.token)
      .post(`/api/admin/assessments/${assessmentId}/regenerate`)
      .send({ reportType: 'detailed' });
    expect(regen.status).toBe(202);
    await drainJobs();

    const reports = await fakeDb.collection('detailedReports').where('assessmentId', '==', assessmentId).get();
    expect(reports.docs.length).toBe(1);
    const reportId = reports.docs[0].id;
    expect((reports.docs[0].data() as { reviewStatus: string }).reviewStatus).toBe('pending');

    // Approve → PDF generated and written under LOCAL_UPLOAD_DIR.
    const approve = await authed(app, admin.token).post(`/api/admin/reports/${reportId}/approve`);
    expect(approve.status).toBe(200);
    expect(approve.body.delivered).toBe(true);

    const reportSnap = await fakeDb.collection('detailedReports').doc(reportId).get();
    const report = reportSnap.data() as { pdfPath: string; downloadToken: string; reviewStatus: string };
    expect(report.reviewStatus).toBe('approved');
    const pdfOnDisk = await readFile(localPath(report.pdfPath));
    expect(pdfOnDisk.subarray(0, 5).toString()).toBe('%PDF-');

    // The customer got the delivery email with a tokenized link…
    const finalEmail = sentEmails.find((e) => e.subject.includes('approved report'));
    expect(finalEmail).toBeDefined();
    expect(finalEmail!.to).toContain('local-full-cust@nautilus.test');

    // …and the tokenized public download route serves the local PDF.
    const download = await request(app).get(`/api/public/reports/${reportId}/download?token=${report.downloadToken}`);
    expect(download.status).toBe(200);
    expect(download.headers['content-type']).toContain('application/pdf');
    expect(download.body.length).toBe(pdfOnDisk.length);

    // The admin file-url endpoint reports the local driver instead of a URL.
    const fileUrl = await authed(app, admin.token).get(`/api/admin/assessments/${assessmentId}/file-url`);
    expect(fileUrl.status).toBe(200);
    expect(fileUrl.body).toEqual({ url: null, driver: 'local' });
  });

  // -------------------------------------------------------------------------
  // (g) Public config exposes the driver
  // -------------------------------------------------------------------------
  it('reports the storage driver via /api/config', async () => {
    const res = await request(createApp()).get('/api/config');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ appUrl: 'http://localhost:3000', storageDriver: 'local' });
  });
});
