// ==============================================================================
// Public app configuration served by the API (GET /api/config, no auth).
//
// The backend reports which storage driver it uses ('firebase' or 'local') so
// upload/display flows can branch accordingly. The result is fetched once and
// the promise is cached for the lifetime of the page. On any failure we
// degrade to storageDriver 'firebase' so behaviour matches the existing flow.
// ==============================================================================

import { useEffect, useState } from 'react';

const API_URL = (process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:8080').replace(/\/$/, '');

export type StorageDriver = 'firebase' | 'local';

export interface AppConfig {
  appUrl: string;
  storageDriver: StorageDriver;
}

const FALLBACK_CONFIG: AppConfig = { appUrl: '', storageDriver: 'firebase' };

let cachedConfig: Promise<AppConfig> | null = null;

/** Fetch GET /api/config once and cache the promise. Never rejects. */
export function getAppConfig(): Promise<AppConfig> {
  if (!cachedConfig) {
    cachedConfig = (async (): Promise<AppConfig> => {
      try {
        const res = await fetch(`${API_URL}/api/config`);
        if (!res.ok) return FALLBACK_CONFIG;
        const data = (await res.json()) as Partial<AppConfig> | null;
        return {
          appUrl: typeof data?.appUrl === 'string' ? data.appUrl : FALLBACK_CONFIG.appUrl,
          storageDriver: data?.storageDriver === 'local' ? 'local' : 'firebase',
        };
      } catch {
        // Network/server failure — degrade to the existing Firebase flow.
        return FALLBACK_CONFIG;
      }
    })();
  }
  return cachedConfig;
}

/** React hook wrapper around getAppConfig() for client components. */
export function useAppConfig(): { config: AppConfig | null; loading: boolean } {
  const [config, setConfig] = useState<AppConfig | null>(null);

  useEffect(() => {
    let active = true;
    void getAppConfig().then((c) => {
      if (active) setConfig(c);
    });
    return () => {
      active = false;
    };
  }, []);

  return { config, loading: config === null };
}