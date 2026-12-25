import { ALLOWED_UPLOAD_TYPES, DEFAULT_MAX_UPLOAD_BYTES } from '@nautilus/shared';
import { storageAdmin, storageBucketName } from '../lib/firebase';
import { env } from '../config/env';
import { ApiError } from '../utils/errors';
import type { ArchitectureFile } from '@nautilus/shared';

// ==============================================================================
// Cloud Storage helpers (private bucket; access only via backend).
// ==============================================================================

function bucket() {
  return storageAdmin().bucket(storageBucketName());
}

export interface DownloadedFile {
  buffer: Buffer;
  contentType: string;
  sizeBytes: number;
}

export async function downloadFile(path: string): Promise<DownloadedFile> {
  const file = bucket().file(path);
  const [exists] = await file.exists();
  if (!exists) throw ApiError.notFound('Uploaded file not found in storage');
  const [buffer] = await file.download();
  const [metadata] = await file.getMetadata();
  return {
    buffer,
    contentType: String(metadata.contentType ?? 'application/octet-stream'),
    sizeBytes: Number(metadata.size ?? buffer.length),
  };
}

export async function fileExists(path: string): Promise<boolean> {
  const [exists] = await bucket().file(path).exists();
  return exists;
}

/** Verify a client-reported upload before attaching it to an assessment. */
export async function verifyUploadedFile(meta: {
  path: string;
  fileName: string;
  originalName: string;
  contentType: string;
  sizeBytes: number;
}): Promise<ArchitectureFile> {
  const maxBytes = env.MAX_UPLOAD_BYTES || DEFAULT_MAX_UPLOAD_BYTES;

  if (!meta.path.startsWith('assessments/')) {
    throw ApiError.badRequest('Invalid upload path');
  }
  if (!(ALLOWED_UPLOAD_TYPES as readonly string[]).includes(meta.contentType)) {
    throw ApiError.badRequest('Unsupported file type. Upload PNG, JPG/JPEG or PDF.');
  }
  if (meta.sizeBytes <= 0 || meta.sizeBytes > maxBytes) {
    throw ApiError.badRequest(`File size must be between 1 byte and ${Math.round(maxBytes / (1024 * 1024))} MB`);
  }

  const file = bucket().file(meta.path);
  const [exists] = await file.exists();
  if (!exists) {
    throw ApiError.badRequest('Uploaded file was not found. Please retry the upload.');
  }
  const [metadata] = await file.getMetadata();
  const actualType = String(metadata.contentType ?? '');
  const actualSize = Number(metadata.size ?? 0);
  if (actualType && actualType !== meta.contentType) {
    throw ApiError.badRequest('File content type mismatch. Please re-upload the file.');
  }
  if (actualSize > maxBytes) {
    throw ApiError.badRequest('Uploaded file exceeds the size limit.');
  }

  return {
    path: meta.path,
    fileName: meta.fileName,
    originalName: meta.originalName,
    contentType: meta.contentType as ArchitectureFile['contentType'],
    sizeBytes: actualSize || meta.sizeBytes,
  };
}

export async function savePdf(path: string, buffer: Buffer): Promise<void> {
  await bucket().file(path).save(buffer, {
    contentType: 'application/pdf',
    metadata: { cacheControl: 'private, max-age=0' },
    resumable: false,
  });
}

/** Short-lived signed read URL (default 10 minutes) for private objects. */
export async function getReadUrl(path: string, minutes = 10): Promise<string> {
  const expires = Date.now() + minutes * 60_000;
  const [url] = await bucket().file(path).getSignedUrl({
    version: 'v4',
    action: 'read',
    expires,
  });
  return url;
}

export async function deleteFiles(paths: string[]): Promise<void> {
  await Promise.all(
    paths.map(async (p) => {
      try {
        await bucket().file(p).delete({ ignoreNotFound: true });
      } catch (err) {
        // eslint-disable-next-line no-console
        console.error('[storage] Failed to delete', p, err);
      }
    })
  );
}