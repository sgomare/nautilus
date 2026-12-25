import { firebaseAuth, FIREBASE_SETUP_HINT } from './firebase';

// ==============================================================================
// Typed API client. Attaches the Firebase ID token to every authenticated call.
// ==============================================================================

const API_URL = (process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:8080').replace(/\/$/, '');

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code?: string,
    public readonly details?: unknown
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

async function getAuthToken(): Promise<string | null> {
  if (!firebaseAuth?.currentUser) return null;
  try {
    return await firebaseAuth.currentUser.getIdToken();
  } catch {
    return null;
  }
}

/** Build the Authorization header for an authenticated call, or throw. */
async function requireAuthHeaders(): Promise<Record<string, string>> {
  if (!firebaseAuth) {
    throw new ApiError(FIREBASE_SETUP_HINT, 0, 'firebase_not_configured');
  }
  const token = await getAuthToken();
  if (!token) {
    throw new ApiError('You must be signed in.', 401, 'unauthorized');
  }
  return { Authorization: `Bearer ${token}` };
}

/** Map a non-OK response (plus its parsed JSON body, if any) to an ApiError. */
function apiErrorFrom(res: Response, data: unknown): ApiError {
  const errBody = (data as { error?: { message?: string; code?: string; details?: unknown } })?.error;
  return new ApiError(
    errBody?.message ?? `Request failed with status ${res.status}`,
    res.status,
    errBody?.code,
    errBody?.details
  );
}

export interface ApiOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  /** Set to false for public endpoints. Default: true. */
  auth?: boolean;
  signal?: AbortSignal;
}

export async function apiFetch<T = Record<string, unknown>>(path: string, options: ApiOptions = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';

  if (options.auth !== false) {
    Object.assign(headers, await requireAuthHeaders());
  }

  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      method: options.method ?? 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: options.signal,
    });
  } catch (err) {
    throw new ApiError(
      `Cannot reach the Nautilus API at ${API_URL}. Is the backend running?`,
      0,
      'network_error',
      err instanceof Error ? err.message : err
    );
  }

  const data = await res.json().catch(() => ({}));

  if (!res.ok) {
    throw apiErrorFrom(res, data);
  }

  return data as T;
}

/**
 * Upload raw file bytes via POST (used by the "local" storage driver endpoint).
 * The raw body is the File itself; the MIME type goes in Content-Type and the
 * original filename in X-File-Name. HTTP header values must be ASCII-safe, so
 * the filename is URI-encoded with encodeURIComponent - the server decodes it.
 */
export async function apiUploadRaw<T = Record<string, unknown>>(path: string, file: File): Promise<T> {
  const headers: Record<string, string> = {
    ...(await requireAuthHeaders()),
    'Content-Type': file.type || 'application/octet-stream',
    'X-File-Name': encodeURIComponent(file.name),
  };

  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, { method: 'POST', headers, body: file });
  } catch (err) {
    throw new ApiError(
      `Cannot reach the Nautilus API at ${API_URL}. Is the backend running?`,
      0,
      'network_error',
      err instanceof Error ? err.message : err
    );
  }

  const data = await res.json().catch(() => ({}));

  if (!res.ok) {
    throw apiErrorFrom(res, data);
  }

  return data as T;
}

/** GET a binary endpoint with the auth header attached and return the body as a Blob. */
export async function apiDownloadRaw(path: string, signal?: AbortSignal): Promise<Blob> {
  const headers: Record<string, string> = await requireAuthHeaders();

  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, { headers, signal });
  } catch (err) {
    throw new ApiError(
      `Cannot reach the Nautilus API at ${API_URL}. Is the backend running?`,
      0,
      'network_error',
      err instanceof Error ? err.message : err
    );
  }

  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw apiErrorFrom(res, data);
  }

  return res.blob();
}

export const api = {
  get: <T = Record<string, unknown>>(path: string, signal?: AbortSignal) => apiFetch<T>(path, { signal }),
  /** GET a public endpoint - no auth header is attached (e.g. /api/pricing, /api/health). */
  getPublic: <T = Record<string, unknown>>(path: string, signal?: AbortSignal) =>
    apiFetch<T>(path, { auth: false, signal }),
  post: <T = Record<string, unknown>>(path: string, body?: unknown) => apiFetch<T>(path, { method: 'POST', body }),
  patch: <T = Record<string, unknown>>(path: string, body?: unknown) => apiFetch<T>(path, { method: 'PATCH', body }),
  put: <T = Record<string, unknown>>(path: string, body?: unknown) => apiFetch<T>(path, { method: 'PUT', body }),
  del: <T = Record<string, unknown>>(path: string) => apiFetch<T>(path, { method: 'DELETE' }),
  /** POST raw file bytes (local storage driver upload). See apiUploadRaw. */
  uploadRaw: <T = Record<string, unknown>>(path: string, file: File) => apiUploadRaw<T>(path, file),
  /** GET a binary endpoint with auth and return a Blob. */
  downloadRaw: (path: string, signal?: AbortSignal) => apiDownloadRaw(path, signal),
};