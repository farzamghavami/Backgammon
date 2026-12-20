import { Capacitor } from '@capacitor/core';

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
 * Optional public server URL (e.g. https://your-app.run.app) configured via VITE_SERVER_URL
 * so native Android builds can connect to the live WebSocket relay and generate shareable links.
 */
export function getConfiguredServerUrl(): string | null {
  const raw = (import.meta.env.VITE_SERVER_URL as string | undefined)?.trim();
  if (!raw) return null;
  return raw.replace(/\/+$/, '');
}

/**
 * Resolves the WebSocket endpoint for live room sync.
 * Returns null on native builds when no remote VITE_SERVER_URL is configured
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
