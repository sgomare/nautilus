import fs from 'node:fs/promises';
import path from 'node:path';
import { ALLOWED_UPLOAD_TYPES, DEFAULT_MAX_UPLOAD_BYTES } from '@nautilus/shared';
import { storageAdmin, storageBucketName } from '../lib/firebase';
import { env } from '../config/env';
import { ApiError } from '../utils/errors';
import type { ArchitectureFile } from '@nautilus/shared';

// ==============================================================================
// Storage drivers (private objects; access only via the backend).
// ------------------------------------------------------------------------------
// Two interchangeable backends behind the same exported function signatures:
//
//   • firebase (default) — Cloud Storage for Firebase. Requires the paid Blaze
//     plan (Google ended free Spark-tier Storage access in Feb 2026) and can
//     issue short-lived signed read URLs.
//   • local — files on the API host's disk under LOCAL_UPLOAD_DIR. 100% free
//     and Spark-compatible. Signed URLs are impossible without an object
//     authority, so reads go through the authenticated API routes instead
//     (GET /api/assessments/:id/file, /api/reports/:id/pdf, the tokenized
//     public download link, etc.).
//
// Both drivers use identical relative paths (assessments/{uid}/{id}/...,
// reports/{id}/...). The local driver resolves them against LOCAL_UPLOAD_DIR
// and rejects anything that escapes the root (path-traversal guard).
// ==============================================================================

export interface DownloadedFile {
  buffer: Buffer;
  contentType: string;
  sizeBytes: number;
}

function useLocalDriver(): boolean {
  return env.STORAGE_DRIVER === 'local';
}

// -----------------------------------------------------------------------------
// Firebase driver (Cloud Storage for Firebase)
// -----------------------------------------------------------------------------

function bucket() {
  return storageAdmin().bucket(storageBucketName());
}

async function firebaseDownloadFile(p: string): Promise<DownloadedFile> {
  const file = bucket().file(p);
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

async function firebaseFileExists(p: string): Promise<boolean> {
  const [exists] = await bucket().file(p).exists();
  return exists;
}

async function firebaseVerifyUploadedFile(meta: {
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

async function firebaseSavePdf(p: string, buffer: Buffer): Promise<void> {
  await bucket().file(p).save(buffer, {
    contentType: 'application/pdf',
    metadata: { cacheControl: 'private, max-age=0' },
    resumable: false,
  });
}

async function firebaseSaveUpload(p: string, buffer: Buffer): Promise<void> {
  // Content type is inferred by Cloud Storage from the object path extension.
  await bucket().file(p).save(buffer, { resumable: false });
}

async function firebaseGetReadUrl(p: string, minutes = 10): Promise<string> {
  const expires = Date.now() + minutes * 60_000;
  const [url] = await bucket().file(p).getSignedUrl({
    version: 'v4',
    action: 'read',
    expires,
  });
  return url;
}

async function firebaseDeleteFiles(paths: string[]): Promise<void> {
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

// -----------------------------------------------------------------------------
// Local driver (API host disk)
// -----------------------------------------------------------------------------

function localRoot(): string {
  return path.resolve(env.LOCAL_UPLOAD_DIR);
}

/**
 * Resolve a relative storage path under LOCAL_UPLOAD_DIR. Rejects absolute
 * paths and any path that escapes the root via ".." segments or symlinks-free
 * prefix checks (path-traversal guard).
 */
function localPath(relativePath: string): string {
  const root = localRoot();
  const resolved = path.resolve(root, relativePath);
  if (resolved !== root && !resolved.startsWith(root + path.sep)) {
    throw ApiError.badRequest('Invalid storage path');
  }
  return resolved;
}

function contentTypeForPath(p: string): string {
  switch (path.extname(p).toLowerCase()) {
    case '.png':
      return 'image/png';
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    case '.pdf':
      return 'application/pdf';
    default:
      return 'application/octet-stream';
  }
}

async function localDownloadFile(p: string): Promise<DownloadedFile> {
  const file = localPath(p);
  let buffer: Buffer;
  try {
    buffer = await fs.readFile(file);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      throw ApiError.notFound('Uploaded file not found in storage');
    }
    throw err;
  }
  return { buffer, contentType: contentTypeForPath(p), sizeBytes: buffer.length };
}

async function localFileExists(p: string): Promise<boolean> {
  try {
    const stats = await fs.stat(localPath(p));
    return stats.isFile();
  } catch {
    return false;
  }
}

async function localVerifyUploadedFile(meta: {
  path: string;
  fileName: string;
  originalName: string;
  contentType: string;
  sizeBytes: number;
}): Promise<ArchitectureFile> {
  const maxBytes = env.MAX_UPLOAD_BYTES || DEFAULT_MAX_UPLOAD_BYTES;

  // Same validations as the firebase driver: path prefix, allowed types, size
  // bounds. The disk carries no content-type metadata, so the reported type is
  // taken as-is; the byte count IS verifiable and must match exactly.
  if (!meta.path.startsWith('assessments/')) {
    throw ApiError.badRequest('Invalid upload path');
  }
  if (!(ALLOWED_UPLOAD_TYPES as readonly string[]).includes(meta.contentType)) {
    throw ApiError.badRequest('Unsupported file type. Upload PNG, JPG/JPEG or PDF.');
  }
  if (meta.sizeBytes <= 0 || meta.sizeBytes > maxBytes) {
    throw ApiError.badRequest(`File size must be between 1 byte and ${Math.round(maxBytes / (1024 * 1024))} MB`);
  }

  const file = localPath(meta.path);
  const stats = await fs.stat(file).catch(() => null);
  if (!stats || !stats.isFile()) {
    throw ApiError.badRequest('Uploaded file was not found. Please retry the upload.');
  }
  if (stats.size !== meta.sizeBytes) {
    throw ApiError.badRequest('File size mismatch. Please re-upload the file.');
  }

  return {
    path: meta.path,
    fileName: meta.fileName,
    originalName: meta.originalName,
    contentType: meta.contentType as ArchitectureFile['contentType'],
    sizeBytes: stats.size,
  };
}

async function localWriteFile(p: string, buffer: Buffer): Promise<void> {
  const file = localPath(p);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, buffer);
}

async function localSavePdf(p: string, buffer: Buffer): Promise<void> {
  await localWriteFile(p, buffer);
}

async function localSaveUpload(p: string, buffer: Buffer): Promise<void> {
  await localWriteFile(p, buffer);
}

function localGetReadUrl(_p: string, _minutes = 10): never {
  throw new ApiError(
    501,
    'Signed URLs are not available with the local storage driver — use the authenticated file endpoint',
    'not_implemented'
  );
}

async function localDeleteFiles(paths: string[]): Promise<void> {
  await Promise.all(
    paths.map(async (p) => {
      try {
        await fs.unlink(localPath(p));
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') return; // already gone
        // eslint-disable-next-line no-console
        console.error('[storage] Failed to delete', p, err);
      }
    })
  );
}

// -----------------------------------------------------------------------------
// Dispatch — exported signatures are identical for both drivers.
// -----------------------------------------------------------------------------

export async function downloadFile(p: string): Promise<DownloadedFile> {
  return useLocalDriver() ? localDownloadFile(p) : firebaseDownloadFile(p);
}

export async function fileExists(p: string): Promise<boolean> {
  return useLocalDriver() ? localFileExists(p) : firebaseFileExists(p);
}

/** Verify a client-reported upload before attaching it to an assessment. */
export async function verifyUploadedFile(meta: {
  path: string;
  fileName: string;
  originalName: string;
  contentType: string;
  sizeBytes: number;
}): Promise<ArchitectureFile> {
  return useLocalDriver() ? localVerifyUploadedFile(meta) : firebaseVerifyUploadedFile(meta);
}

export async function savePdf(p: string, buffer: Buffer): Promise<void> {
  if (useLocalDriver()) return localSavePdf(p, buffer);
  return firebaseSavePdf(p, buffer);
}

/**
 * Persist raw uploaded bytes (e.g. a diagram uploaded straight to the API) via
 * the active driver. Currently used by the direct-upload route, which is only
 * reachable with the local driver.
 */
export async function saveUpload(p: string, buffer: Buffer): Promise<void> {
  if (useLocalDriver()) return localSaveUpload(p, buffer);
  return firebaseSaveUpload(p, buffer);
}

/** Short-lived signed read URL (default 10 minutes) for private objects. */
export async function getReadUrl(p: string, minutes = 10): Promise<string> {
  return useLocalDriver() ? localGetReadUrl(p, minutes) : firebaseGetReadUrl(p, minutes);
}

export async function deleteFiles(paths: string[]): Promise<void> {
  if (useLocalDriver()) return localDeleteFiles(paths);
  return firebaseDeleteFiles(paths);
}
