/**
 * In-memory Bearer token API client.
 * Session tokens are kept strictly in JavaScript memory (never localStorage/sessionStorage).
 */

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
  const headers = new Headers(options.headers);
  if (!headers.has('Content-Type') && options.body && typeof options.body === 'string') {
    headers.set('Content-Type', 'application/json');
  }
  if (authToken) {
    headers.set('Authorization', `Bearer ${authToken}`);
  }

  const res = await fetch(path, { ...options, headers });
  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { error: text };
    }
  }

  if (res.status === 401 && path !== '/api/auth/login' && path !== '/api/auth/setup') {
    if (onUnauthorizedHandler) onUnauthorizedHandler();
  }

  if (!res.ok) {
    const msg =
      data && typeof data === 'object' && 'error' in data && typeof (data as { error?: unknown }).error === 'string'
        ? (data as { error: string }).error
        : `Permintaan gagal (${res.status})`;
    throw new Error(msg);
  }

  return data as T;
}

export async function downloadAuthenticatedFile(url: string, fallbackFileName: string): Promise<void> {
  const headers = new Headers();
  if (authToken) {
    headers.set('Authorization', `Bearer ${authToken}`);
  }
  const res = await fetch(url, { headers });
  if (!res.ok) {
    throw new Error(`Gagal mengunduh file (${res.status})`);
  }
  const blob = await res.blob();
  const objUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objUrl;
  const cd = res.headers.get('Content-Disposition');
  const match = cd?.match(/filename="?([^"]+)"?/i);
  a.download = match?.[1] || fallbackFileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(objUrl), 2000);
}
