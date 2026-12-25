// ==============================================================================
// Default (firebase) driver - the NEW shared routes must behave correctly with
// the firebase backend too. No env overrides here: tests/setup.ts deletes
// STORAGE_DRIVER/LOCAL_UPLOAD_DIR for every file, so this suite runs against
// the 'firebase' default and the in-memory storage fake.
// ==============================================================================
import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp, createUser, seedAssessment, seedStorageFile, authed, resetAll } from './helpers';

describe('Firebase driver: shared file routes', () => {
  beforeEach(() => {
    resetAll();
  });

  it('/api/config reports the firebase driver by default', async () => {
    const res = await request(createApp()).get('/api/config');
    expect(res.status).toBe(200);
    expect(res.body.storageDriver).toBe('firebase');
  });

  it('rejects direct API uploads with 501 (local driver only)', async () => {
    const user = await createUser('fb-up@nautilus.test');
    const app = createApp();
    const draft = await authed(app, user.token).post('/api/assessments').send({ title: 'Firebase driver' });
    const id = draft.body.assessment.id as string;

    const res = await authed(app, user.token)
      .post(`/api/assessments/${id}/file/upload`)
      .set('Content-Type', 'image/png')
      .set('X-File-Name', 'diagram.png')
      .send(Buffer.alloc(64));
    expect(res.status).toBe(501);
    expect(res.body.error.message).toContain('local storage driver');
  });

  it('GET /:id/file serves the diagram from Cloud Storage (fake)', async () => {
    const user = await createUser('fb-get@nautilus.test');
    const assessmentId = await seedAssessment({
      userId: user.uid,
      file: {
        path: `assessments/${user.uid}/diagram.png`,
        fileName: 'diagram.png',
        originalName: 'diagram.png',
        contentType: 'image/png',
        sizeBytes: 1024,
      },
    });
    seedStorageFile(`assessments/${user.uid}/diagram.png`, 'image/png', 1024);

    const res = await authed(createApp(), user.token).get(`/api/assessments/${assessmentId}/file`);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('image/png');
    expect(res.headers['content-disposition']).toContain('inline');
    expect(res.body.length).toBe(1024);
  });
});
