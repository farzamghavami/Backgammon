import { NATIVE_APP_SCHEME } from './platform';

const PENDING_AUTH_STORAGE_KEY = 'nard_native_auth_pending_v1';
const PENDING_AUTH_TTL_MS = 10 * 60 * 1000; // 10 minutes

interface PendingNativeAuthSession {
  keyB64: string;
  state: string;
  createdAt: number;
}

export interface NativeAuthTokens {
  idToken: string | null;
  accessToken: string | null;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(b64url: string): Uint8Array {
  const padded = b64url.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  const base64 = padded + '='.repeat(padLen);
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function randomBase64Url(byteLength: number): string {
  const buf = new Uint8Array(byteLength);
  crypto.getRandomValues(buf);
  return bytesToBase64Url(buf);
}

async function importAesKey(keyB64: string): Promise<CryptoKey> {
  const raw = base64UrlToBytes(keyB64);
  return crypto.subtle.importKey(
    'raw',
    raw.buffer as ArrayBuffer,
    { name: 'AES-GCM' },
    false,
    ['encrypt', 'decrypt']
  );
}

function readPendingSession(): PendingNativeAuthSession | null {
  try {
    const raw = localStorage.getItem(PENDING_AUTH_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PendingNativeAuthSession>;
    if (
      typeof parsed.keyB64 !== 'string' ||
      typeof parsed.state !== 'string' ||
      typeof parsed.createdAt !== 'number'
    ) {
      return null;
    }
    if (Date.now() - parsed.createdAt > PENDING_AUTH_TTL_MS) {
      localStorage.removeItem(PENDING_AUTH_STORAGE_KEY);
      return null;
    }
    return {
      keyB64: parsed.keyB64,
      state: parsed.state,
      createdAt: parsed.createdAt,
    };
  } catch {
    return null;
  }
}

export function hasPendingNativeAuth(): boolean {
  return readPendingSession() !== null;
}

export function clearPendingNativeAuth(): void {
  try {
    localStorage.removeItem(PENDING_AUTH_STORAGE_KEY);
  } catch {
    // ignore
  }
}

/**
 * Generates an ephemeral 256-bit AES-GCM key and anti-CSRF state nonce, stores them
 * locally inside the APK, and returns the Chrome Custom Tabs URL for the hosted auth bridge.
 * Sensitive key material stays in the URL fragment (#) so it is never sent to any HTTP server.
 */
export function createNativeAuthRequest(serverUrl: string): {
  authUrl: string;
  state: string;
} {
  const keyB64 = randomBase64Url(32);
  const state = randomBase64Url(16);
  const session: PendingNativeAuthSession = {
    keyB64,
    state,
    createdAt: Date.now(),
  };

  try {
    localStorage.setItem(PENDING_AUTH_STORAGE_KEY, JSON.stringify(session));
  } catch {
    // ignore storage quota errors
  }

  const cleanBase = serverUrl.replace(/\/+$/, '');
  const authUrl = `${cleanBase}/?native_auth=1#k=${encodeURIComponent(keyB64)}&s=${encodeURIComponent(state)}`;
  return { authUrl, state };
}

/**
 * Runs inside the hosted web auth bridge (Chrome Custom Tabs).
 * Encrypts the Google OAuth tokens using the APK's ephemeral AES-256-GCM key
 * and builds both a deep link callback URL and a manual copyable login code.
 */
export async function encryptNativeAuthTokens(
  keyB64: string,
  state: string,
  tokens: NativeAuthTokens
): Promise<{ loginCode: string; deepLinkUrl: string }> {
  const key = await importAesKey(keyB64);
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);

  const plaintext = new TextEncoder().encode(
    JSON.stringify({
      idToken: tokens.idToken || null,
      accessToken: tokens.accessToken || null,
      s: state,
      ts: Date.now(),
    })
  );

  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext)
  );

  const loginCode = `v1.${state}.${bytesToBase64Url(iv)}.${bytesToBase64Url(ciphertext)}`;
  const deepLinkUrl = `${NATIVE_APP_SCHEME}://auth#code=${encodeURIComponent(loginCode)}`;
  return { loginCode, deepLinkUrl };
}

/**
 * Extracts a `v1.<state>.<iv>.<ct>` encrypted login code from either a full deep-link URL
 * (`ir.takhtenard.app://auth#code=...`) or a manually pasted code string.
 */
export function extractNativeAuthCode(rawInput: string): string | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith('v1.')) {
    return trimmed;
  }

  try {
    const parsed = new URL(trimmed);
    const hashParams = new URLSearchParams(parsed.hash.replace(/^#/, ''));
    const fromHash = hashParams.get('code');
    if (fromHash && fromHash.startsWith('v1.')) {
      return fromHash;
    }
    const fromQuery = parsed.searchParams.get('code');
    if (fromQuery && fromQuery.startsWith('v1.')) {
      return fromQuery;
    }
  } catch {
    // Not a full URL; fall back to substring extraction
    const match = trimmed.match(/v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/);
    if (match) return match[0];
  }

  return null;
}

/**
 * Runs inside the Android APK when receiving a deep link or pasted login code.
 * Verifies the anti-CSRF state, decrypts the Google tokens with the ephemeral key,
 * checks timestamp freshness, and clears the one-time session.
 */
export async function decryptNativeAuthPayload(
  rawInput: string
): Promise<NativeAuthTokens> {
  const pending = readPendingSession();
  if (!pending) {
    throw new Error('نشست ورود منقضی شده است. لطفاً دوباره روی دکمه ورود با گوگل بزنید.');
  }

  const code = extractNativeAuthCode(rawInput);
  if (!code) {
    throw new Error('کد ورود نامعتبر است.');
  }

  const parts = code.split('.');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw new Error('قالب کد ورود معتبر نیست.');
  }

  const [, state, ivB64, ctB64] = parts;
  if (state !== pending.state) {
    throw new Error('این کد متعلق به درخواست ورود فعلی نیست. لطفاً دوباره تلاش کنید.');
  }

  try {
    const key = await importAesKey(pending.keyB64);
    const iv = base64UrlToBytes(ivB64);
    const ct = base64UrlToBytes(ctB64);
    const plainBuf = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv.buffer as ArrayBuffer },
      key,
      ct.buffer as ArrayBuffer
    );
    const payload = JSON.parse(new TextDecoder().decode(plainBuf)) as {
      idToken?: string | null;
      accessToken?: string | null;
      s?: string;
      ts?: number;
    };

    if (
      payload.s !== pending.state ||
      typeof payload.ts !== 'number' ||
      Date.now() - payload.ts > PENDING_AUTH_TTL_MS
    ) {
      throw new Error('کد ورود منقضی شده است. لطفاً دوباره اقدام کنید.');
    }

    if (!payload.idToken && !payload.accessToken) {
      throw new Error('توکن احراز هویت گوگل دریافت نشد.');
    }

    clearPendingNativeAuth();
    return {
      idToken: payload.idToken || null,
      accessToken: payload.accessToken || null,
    };
  } catch (err) {
    if (err instanceof Error && err.message.includes('منقضی')) {
      throw err;
    }
    throw new Error('رمزگشایی کد ورود ناموفق بود. لطفاً دوباره ورود را آغاز کنید.');
  }
}

/**
 * Extracts a room code from an app deep link like `ir.takhtenard.app://room/K7M4P2`
 * or `https://.../ ?room=K7M4P2`.
 */
export function extractRoomCodeFromUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    const queryRoom = parsed.searchParams.get('room');
    if (queryRoom) {
      const cleaned = queryRoom.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
      if (cleaned.length >= 4 && cleaned.length <= 16) return cleaned;
    }
    if (parsed.protocol === `${NATIVE_APP_SCHEME}:` && parsed.hostname === 'room') {
      const segment = parsed.pathname.replace(/^\/+/, '').split('/')[0] || '';
      const cleaned = segment.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
      if (cleaned.length >= 4 && cleaned.length <= 16) return cleaned;
    }
  } catch {
    // ignore malformed URL
  }
  return null;
}
