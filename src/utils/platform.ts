import { Capacitor } from '@capacitor/core';

export const NATIVE_APP_SCHEME = 'ir.takhtenard.app';
export const DEFAULT_PUBLIC_SERVER_URL = 'https://backgommonghavami.ai.studio';
const CUSTOM_SERVER_URL_KEY = 'nard_native_server_url_v1';
export const SERVER_URL_CHANGED_EVENT = 'nard:server-url-changed';

/**
 * Returns true when running inside the packaged Capacitor Android/iOS app.
 */
export function isNativeApp(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

/**
 * Validates and normalizes an external server URL (must be https://, or http://localhost for dev).
 */
export function normalizeServerUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let candidate = raw.trim();
  if (!candidate) return null;
  if (!/^https?:\/\//i.test(candidate)) {
    candidate = `https://${candidate}`;
  }
  try {
    const parsed = new URL(candidate);
    const isLocal =
      parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
    if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLocal)) {
      return null;
    }
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return null;
  }
}

/**
 * Returns the server URL baked into the build via VITE_SERVER_URL, or the default
 * Firebase-authorized published app URL so APK builds work out of the box with zero setup.
 */
export function getBakedServerUrl(): string | null {
  return (
    normalizeServerUrl(import.meta.env.VITE_SERVER_URL as string | undefined) ||
    DEFAULT_PUBLIC_SERVER_URL
  );
}

/**
 * Returns the optional user-saved server URL stored inside the native app.
 */
export function getCustomServerUrl(): string | null {
  try {
    return normalizeServerUrl(localStorage.getItem(CUSTOM_SERVER_URL_KEY));
  } catch {
    return null;
  }
}

/**
 * Saves or clears a custom public server URL inside the native app.
 */
export function setCustomServerUrl(raw: string): string | null {
  const normalized = normalizeServerUrl(raw);
  if (!normalized) return null;
  try {
    localStorage.setItem(CUSTOM_SERVER_URL_KEY, normalized);
  } catch {
    // ignore storage errors
  }
  window.dispatchEvent(new CustomEvent(SERVER_URL_CHANGED_EVENT, { detail: normalized }));
  return normalized;
}

export function clearCustomServerUrl(): void {
  try {
    localStorage.removeItem(CUSTOM_SERVER_URL_KEY);
  } catch {
    // ignore
  }
  window.dispatchEvent(new CustomEvent(SERVER_URL_CHANGED_EVENT, { detail: null }));
}

/**
 * Public server URL (e.g. https://your-app.run.app) configured via VITE_SERVER_URL
 * or saved inside the native APK settings, used for Chrome Custom Tabs Google login,
 * live WebSocket relay, and shareable invite links.
 */
export function getConfiguredServerUrl(): string | null {
  return getCustomServerUrl() || getBakedServerUrl();
}

/**
 * Resolves the WebSocket endpoint for live room sync.
 * Returns null on native builds when no remote server URL is configured
 * (Firestore real-time snapshots continue to sync online rooms automatically).
 */
export function getRoomWebSocketUrl(): string | null {
  const configured = getConfiguredServerUrl();
  if (configured) {
    try {
      const parsed = new URL(configured);
      const wsProtocol = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
      return `${wsProtocol}//${parsed.host}/ws`;
    } catch {
      // Fall through to default resolution
    }
  }

  if (isNativeApp()) {
    return null;
  }

  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/ws`;
}

/**
 * Resolves a shareable invite link for an online room.
 * On native builds without a configured public web URL, returns null so only the room code is shown.
 */
export function getRoomShareLink(roomCode: string): string | null {
  const configured = getConfiguredServerUrl();
  if (configured) {
    return `${configured}/?room=${roomCode}`;
  }

  if (isNativeApp()) {
    return null;
  }

  return `${window.location.origin}${window.location.pathname}?room=${roomCode}`;
}

/**
 * Verifies whether a candidate published server URL responds to /api/health.
 */
export async function verifyServerUrlReachable(
  rawUrl: string
): Promise<{ ok: boolean; normalizedUrl: string | null }> {
  const normalizedUrl = normalizeServerUrl(rawUrl);
  if (!normalizedUrl) {
    return { ok: false, normalizedUrl: null };
  }
  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 7000);
    const res = await fetch(`${normalizedUrl}/api/health`, {
      method: 'GET',
      mode: 'cors',
      cache: 'no-store',
      signal: controller.signal,
    });
    window.clearTimeout(timer);
    if (!res.ok) {
      return { ok: false, normalizedUrl };
    }
    const data = (await res.json().catch(() => null)) as { ok?: boolean } | null;
    return { ok: Boolean(data && data.ok), normalizedUrl };
  } catch {
    return { ok: false, normalizedUrl };
  }
}
