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
    if (!firebaseAuth) {
      throw new ApiError(FIREBASE_SETUP_HINT, 0, 'firebase_not_configured');
    }
    const token = await getAuthToken();
    if (!token) {
      throw new ApiError('You must be signed in.', 401, 'unauthorized');
    }
    headers.Authorization = `Bearer ${token}`;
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
    const errBody = (data as { error?: { message?: string; code?: string; details?: unknown } })?.error;
    throw new ApiError(errBody?.message ?? `Request failed with status ${res.status}`, res.status, errBody?.code, errBody?.details);
  }

  return data as T;
}

export const api = {
  get: <T = Record<string, unknown>>(path: string, signal?: AbortSignal) => apiFetch<T>(path, { signal }),
  post: <T = Record<string, unknown>>(path: string, body?: unknown) => apiFetch<T>(path, { method: 'POST', body }),
  patch: <T = Record<string, unknown>>(path: string, body?: unknown) => apiFetch<T>(path, { method: 'PATCH', body }),
  put: <T = Record<string, unknown>>(path: string, body?: unknown) => apiFetch<T>(path, { method: 'PUT', body }),
  del: <T = Record<string, unknown>>(path: string) => apiFetch<T>(path, { method: 'DELETE' }),
};