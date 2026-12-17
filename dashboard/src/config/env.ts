/**
 * Environment Configuration for JMS / Capermint Dashboard
 * Controlled by VITE_APP_ENV in .env:
 * - 'LOCAL': Uses local FastAPI (http://localhost:8000) and local Auth (http://localhost:5000)
 * - 'PROD': Uses production API endpoint (placeholder/configurable)
 */

export type AppEnvironment = 'LOCAL' | 'PROD';

const rawEnv = (import.meta.env.VITE_APP_ENV || 'LOCAL').trim().toUpperCase();

export const APP_ENV: AppEnvironment = rawEnv === 'PROD' ? 'PROD' : 'LOCAL';
export const IS_LOCAL = APP_ENV === 'LOCAL';
export const IS_PROD = APP_ENV === 'PROD';

// Optional per-session override via ?api=https://xxxx.trycloudflare.com (never persisted to
// localStorage so an expired quick-tunnel URL cannot break future visits).
const isAllowedTunnel = (value: string): boolean => {
  try {
    const u = new URL(value);
    return u.protocol === 'https:' && u.hostname.endsWith('.trycloudflare.com');
  } catch {
    return false;
  }
};
const resolveProdApiUrl = (): string => {
  const fallback = import.meta.env.VITE_PROD_API_URL || '';
  if (typeof window === 'undefined') return fallback;
  try {
    // Purge any stale tunnel override left by earlier versions.
    localStorage.removeItem('jms_api_url');
    const fromQuery = new URLSearchParams(window.location.search).get('api');
    if (fromQuery && isAllowedTunnel(fromQuery)) {
      return new URL(fromQuery).origin;
    }
  } catch {
    // Ignore storage/URL errors and use the build-time URL
  }
  return fallback;
};
const PROD_API_URL = IS_LOCAL ? '' : resolveProdApiUrl();

// FastAPI Base URL (Camera workers, Footfall analytics, Health)
export const FASTAPI_BASE_URL = IS_LOCAL
  ? (import.meta.env.VITE_LOCAL_API_URL || 'http://localhost:8000')
  : PROD_API_URL;

// Express Auth Base URL
export const AUTH_BASE_URL = IS_LOCAL
  ? (import.meta.env.VITE_LOCAL_AUTH_URL || 'http://localhost:5000')
  : PROD_API_URL;

export const ENV_CONFIG = {
  env: APP_ENV,
  isLocal: IS_LOCAL,
  isProd: IS_PROD,
  fastApiUrl: FASTAPI_BASE_URL,
  authUrl: AUTH_BASE_URL,
  prodUrl: PROD_API_URL,
};
