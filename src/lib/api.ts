/**
 * Cloud-backed API client.
 * Routes all SITAB operations directly to Firebase Firestore so the app runs
 * seamlessly on Vercel, AI Studio, mobile browsers, and any device with
 * automatic cross-device cloud persistence.
 */
import { cloudApiFetch, cloudDownloadFile } from './cloudApi.ts';

let authToken: string | null = null;
let onUnauthorizedHandler: (() => void) | null = null;

export function setSessionToken(token: string | null): void {
  authToken = token;
}

export function getSessionToken(): string | null {
  return authToken;
}

export function setOnUnauthorized(fn: (() => void) | null): void {
  onUnauthorizedHandler = fn;
}

export async function apiFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  try {
    return await cloudApiFetch<T>(path, options);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('Sesi belum aktif') && onUnauthorizedHandler) {
      onUnauthorizedHandler();
    }
    throw err;
  }
}

export async function downloadAuthenticatedFile(url: string, fallbackFileName: string): Promise<void> {
  return cloudDownloadFile(url, fallbackFileName);
}
