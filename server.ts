import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { WebSocket, WebSocketServer } from 'ws';
import {
  expandDice,
  getLegalMoveOptions,
  opponentOf,
  toPersianDigits,
  validateMatchStateTransition,
} from './src/game/engine.ts';
import type { MatchState, PlayerColor, TurnSnapshot } from './src/game/types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const DIST_DIR = path.resolve(__dirname, 'dist');
const FIREBASE_CONFIG_PATH = path.resolve(__dirname, 'firebase-applet-config.json');

const ROOM_CODE_RE = /^[A-Z0-9-]{4,16}$/;
const UID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const VALID_PHASES = new Set([
  'rolling',
  'moving',
  'double_offered',
  'round_over',
  'match_over',
]);
const VALID_CUBE_VALUES = new Set([1, 2, 4, 8, 16, 32, 64]);
const VALID_WIN_TYPES = new Set([
  'none',
  'normal',
  'gammon',
  'backgammon',
  'resign',
  'drop',
]);
const VALID_EVENT_TYPES = new Set([
  'move',
  'hit',
  'bear_off',
  'undo',
  'turn_end',
  'double_offer',
  'double_accept',
  'double_drop',
  'resign',
  'round_over',
  'match_over',
  'next_round',
]);

interface MoveHighlight {
  from: number | 'bar';
  to: number | 'off';
}

interface SyncedGameState {
  points: number[];
  barWhite: number;
  barBlack: number;
  borneOffWhite: number;
  borneOffBlack: number;
  turn: PlayerColor;
  phase: 'rolling' | 'moving' | 'double_offered' | 'round_over' | 'match_over';
  dice: number[];
  remainingDice: number[];
  cubeValue: number;
  cubeOwner: 'center' | PlayerColor;
  doubleOfferedBy: 'none' | PlayerColor;
  targetScore: number;
  useDoublingCube: boolean;
  scoreWhite: number;
  scoreBlack: number;
  roundNumber: number;
  crawfordUsed: boolean;
  isCrawfordGame: boolean;
  lastRoundWinner: 'none' | PlayerColor;
  lastRoundPoints: number;
  lastWinType: 'none' | 'normal' | 'gammon' | 'backgammon' | 'resign' | 'drop';
  matchWinner: 'none' | PlayerColor;
  lastActionNote: string;
  lastMoveHighlight?: MoveHighlight | null;
}

interface ClientSession {
  ws: WebSocket;
  uid: string;
  idToken: string;
  displayName: string;
  role: PlayerColor;
  roomCode: string;
  isAlive: boolean;
}

interface LiveRoom {
  roomCode: string;
  whiteUid: string;
  whiteName: string;
  blackUid: string;
  blackName: string;
  seq: number;
  state: SyncedGameState;
  turnHistory: TurnSnapshot[];
  updatedAt: number;
  lastFirestoreUpdatedAtMs: number;
  clients: Set<ClientSession>;
}

// -----------------------------------------------------------------------------
// Firebase ID Token Verification (Cryptographic RSA-SHA256 using Google X.509)
// -----------------------------------------------------------------------------
let firebaseProjectId = '';
let firestoreDatabaseId = '(default)';
try {
  const raw = fs.readFileSync(FIREBASE_CONFIG_PATH, 'utf-8');
  const parsed = JSON.parse(raw) as { projectId?: string; firestoreDatabaseId?: string };
  firebaseProjectId = typeof parsed.projectId === 'string' ? parsed.projectId : '';
  firestoreDatabaseId =
    typeof parsed.firestoreDatabaseId === 'string' && parsed.firestoreDatabaseId.trim()
      ? parsed.firestoreDatabaseId.trim()
      : '(default)';
} catch {
  firebaseProjectId = '';
  firestoreDatabaseId = '(default)';
}

const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

let cachedCerts: Record<string, string> = {};
let certsExpiresAt = 0;

async function getFirebasePublicCerts(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && now < certsExpiresAt && Object.keys(cachedCerts).length > 0) {
    return cachedCerts;
  }

  const response = await fetch(GOOGLE_CERTS_URL, {
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) {
    throw new Error(`Failed to fetch Firebase public certs (${response.status})`);
  }

  const cacheControl = response.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeSec = maxAgeMatch ? Math.max(60, Number(maxAgeMatch[1])) : 3600;
  const certs = (await response.json()) as Record<string, string>;

  cachedCerts = certs;
  certsExpiresAt = now + maxAgeSec * 1000;
  return certs;
}

function decodeBase64UrlJson<T>(segment: string): T | null {
  try {
    const padded = segment.replace(/-/g, '+').replace(/_/g, '/');
    const json = Buffer.from(padded, 'base64').toString('utf-8');
    return JSON.parse(json) as T;
  } catch {
    return null;
  }
}

async function verifyFirebaseIdToken(
  idToken: unknown
): Promise<{ uid: string; name: string } | null> {
  if (typeof idToken !== 'string' || idToken.length < 40 || idToken.length > 8192) {
    return null;
  }
  if (!firebaseProjectId) {
    return null;
  }

  const parts = idToken.split('.');
  if (parts.length !== 3) return null;

  const [headerB64, payloadB64, sigB64] = parts;
  const header = decodeBase64UrlJson<{ alg?: string; kid?: string }>(headerB64);
  const payload = decodeBase64UrlJson<{
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    name?: string;
  }>(payloadB64);

  if (!header || !payload) return null;
  if (header.alg !== 'RS256' || typeof header.kid !== 'string') return null;

  const nowSec = Math.floor(Date.now() / 1000);
  const expectedIssuer = `https://securetoken.google.com/${firebaseProjectId}`;
  if (
    payload.aud !== firebaseProjectId ||
    payload.iss !== expectedIssuer ||
    typeof payload.sub !== 'string' ||
    !UID_RE.test(payload.sub) ||
    typeof payload.exp !== 'number' ||
    payload.exp <= nowSec - 30 ||
    typeof payload.iat !== 'number' ||
    payload.iat > nowSec + 300
  ) {
    return null;
  }

  let certs = await getFirebasePublicCerts(false);
  let cert = certs[header.kid];
  if (!cert) {
    certs = await getFirebasePublicCerts(true);
    cert = certs[header.kid];
  }
  if (!cert) return null;

  try {
    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${headerB64}.${payloadB64}`);
    verifier.end();
    const signature = Buffer.from(
      sigB64.replace(/-/g, '+').replace(/_/g, '/'),
      'base64'
    );
    const valid = verifier.verify(cert, signature);
    if (!valid) return null;
    const cleanName =
      typeof payload.name === 'string' && payload.name.trim().length > 0
        ? payload.name.trim().slice(0, 60)
        : 'بازیکن نرد';
    return { uid: payload.sub, name: cleanName };
  } catch {
    return null;
  }
}

// -----------------------------------------------------------------------------
// Game State Validation (Server-side integrity & anti-tampering)
// -----------------------------------------------------------------------------
function isValidHighlight(val: unknown): val is MoveHighlight | null | undefined {
  if (val === null || val === undefined) return true;
  if (typeof val !== 'object') return false;
  const obj = val as Record<string, unknown>;
  const validFrom =
    obj.from === 'bar' ||
    (typeof obj.from === 'number' &&
      Number.isInteger(obj.from) &&
      obj.from >= 0 &&
      obj.from <= 23);
  const validTo =
    obj.to === 'off' ||
    (typeof obj.to === 'number' &&
      Number.isInteger(obj.to) &&
      obj.to >= 0 &&
      obj.to <= 23);
  return validFrom && validTo;
}

function sanitizeAndValidateState(raw: unknown): SyncedGameState | null {
  if (!raw || typeof raw !== 'object') return null;
  const s = raw as Record<string, unknown>;

  if (!Array.isArray(s.points) || s.points.length !== 24) return null;
  let whiteCount = 0;
  let blackCount = 0;
  const points: number[] = [];
  for (let i = 0; i < 24; i++) {
    const v = s.points[i];
    if (typeof v !== 'number' || !Number.isInteger(v) || v < -15 || v > 15) {
      return null;
    }
    points.push(v);
    if (v > 0) whiteCount += v;
    if (v < 0) blackCount += -v;
  }

  const barWhite = s.barWhite;
  const barBlack = s.barBlack;
  const borneOffWhite = s.borneOffWhite;
  const borneOffBlack = s.borneOffBlack;
  if (
    typeof barWhite !== 'number' ||
    !Number.isInteger(barWhite) ||
    barWhite < 0 ||
    barWhite > 15 ||
    typeof barBlack !== 'number' ||
    !Number.isInteger(barBlack) ||
    barBlack < 0 ||
    barBlack > 15 ||
    typeof borneOffWhite !== 'number' ||
    !Number.isInteger(borneOffWhite) ||
    borneOffWhite < 0 ||
    borneOffWhite > 15 ||
    typeof borneOffBlack !== 'number' ||
    !Number.isInteger(borneOffBlack) ||
    borneOffBlack < 0 ||
    borneOffBlack > 15
  ) {
    return null;
  }

  // Conservation of checkers: always 15 white and 15 black checkers
  if (whiteCount + barWhite + borneOffWhite !== 15) return null;
  if (blackCount + barBlack + borneOffBlack !== 15) return null;

  if (s.turn !== 'white' && s.turn !== 'black') return null;
  if (typeof s.phase !== 'string' || !VALID_PHASES.has(s.phase)) return null;

  if (!Array.isArray(s.dice) || s.dice.length > 2) return null;
  const dice: number[] = [];
  for (const d of s.dice) {
    if (typeof d !== 'number' || !Number.isInteger(d) || d < 1 || d > 6) return null;
    dice.push(d);
  }

  if (!Array.isArray(s.remainingDice) || s.remainingDice.length > 4) return null;
  const remainingDice: number[] = [];
  for (const d of s.remainingDice) {
    if (typeof d !== 'number' || !Number.isInteger(d) || d < 1 || d > 6) return null;
    remainingDice.push(d);
  }

  if (typeof s.cubeValue !== 'number' || !VALID_CUBE_VALUES.has(s.cubeValue)) return null;
  if (s.cubeOwner !== 'center' && s.cubeOwner !== 'white' && s.cubeOwner !== 'black') {
    return null;
  }
  if (
    s.doubleOfferedBy !== 'none' &&
    s.doubleOfferedBy !== 'white' &&
    s.doubleOfferedBy !== 'black'
  ) {
    return null;
  }

  if (
    typeof s.targetScore !== 'number' ||
    ![1, 3, 5, 7].includes(s.targetScore) ||
    typeof s.useDoublingCube !== 'boolean'
  ) {
    return null;
  }

  if (
    typeof s.scoreWhite !== 'number' ||
    !Number.isInteger(s.scoreWhite) ||
    s.scoreWhite < 0 ||
    s.scoreWhite > 200 ||
    typeof s.scoreBlack !== 'number' ||
    !Number.isInteger(s.scoreBlack) ||
    s.scoreBlack < 0 ||
    s.scoreBlack > 200 ||
    typeof s.roundNumber !== 'number' ||
    !Number.isInteger(s.roundNumber) ||
    s.roundNumber < 1 ||
    s.roundNumber > 100
  ) {
    return null;
  }

  if (typeof s.crawfordUsed !== 'boolean' || typeof s.isCrawfordGame !== 'boolean') {
    return null;
  }

  if (
    s.lastRoundWinner !== 'none' &&
    s.lastRoundWinner !== 'white' &&
    s.lastRoundWinner !== 'black'
  ) {
    return null;
  }
  if (
    typeof s.lastRoundPoints !== 'number' ||
    !Number.isInteger(s.lastRoundPoints) ||
    s.lastRoundPoints < 0 ||
    s.lastRoundPoints > 192
  ) {
    return null;
  }
  if (typeof s.lastWinType !== 'string' || !VALID_WIN_TYPES.has(s.lastWinType)) {
    return null;
  }
  if (
    s.matchWinner !== 'none' &&
    s.matchWinner !== 'white' &&
    s.matchWinner !== 'black'
  ) {
    return null;
  }

  if (!isValidHighlight(s.lastMoveHighlight)) return null;

  const lastActionNote =
    typeof s.lastActionNote === 'string' ? s.lastActionNote.slice(0, 140) : '';

  return {
    points,
    barWhite,
    barBlack,
    borneOffWhite,
    borneOffBlack,
    turn: s.turn,
    phase: s.phase as SyncedGameState['phase'],
    dice,
    remainingDice,
    cubeValue: s.cubeValue,
    cubeOwner: s.cubeOwner,
    doubleOfferedBy: s.doubleOfferedBy,
    targetScore: s.targetScore,
    useDoublingCube: s.useDoublingCube,
    scoreWhite: s.scoreWhite,
    scoreBlack: s.scoreBlack,
    roundNumber: s.roundNumber,
    crawfordUsed: s.crawfordUsed,
    isCrawfordGame: s.isCrawfordGame,
    lastRoundWinner: s.lastRoundWinner,
    lastRoundPoints: s.lastRoundPoints,
    lastWinType: s.lastWinType as SyncedGameState['lastWinType'],
    matchWinner: s.matchWinner,
    lastActionNote,
    lastMoveHighlight: s.lastMoveHighlight ?? null,
  };
}

function asMatchState(s: SyncedGameState): MatchState {
  return { ...s, turnUndoStack: [] };
}

function fromFirestoreValue(val: unknown): unknown {
  if (!val || typeof val !== 'object') return undefined;
  const v = val as Record<string, unknown>;
  if ('stringValue' in v) return String(v.stringValue);
  if ('booleanValue' in v) return Boolean(v.booleanValue);
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('timestampValue' in v) return String(v.timestampValue);
  if ('nullValue' in v) return null;
  if ('arrayValue' in v && v.arrayValue && typeof v.arrayValue === 'object') {
    const arr = (v.arrayValue as { values?: unknown[] }).values;
    return Array.isArray(arr) ? arr.map(fromFirestoreValue) : [];
  }
  if ('mapValue' in v && v.mapValue && typeof v.mapValue === 'object') {
    const fields = (v.mapValue as { fields?: Record<string, unknown> }).fields || {};
    const out: Record<string, unknown> = {};
    for (const [k, fv] of Object.entries(fields)) {
      out[k] = fromFirestoreValue(fv);
    }
    return out;
  }
  return undefined;
}

interface FirestoreRoomSnapshot {
  whiteUid: string;
  whiteName: string;
  blackUid: string;
  blackName: string;
  lobbyState: string;
  updatedAtMs: number;
  state: SyncedGameState;
}

type FirestoreRoomResult =
  | { ok: true; data: FirestoreRoomSnapshot }
  | { ok: false; status: 'not_found' | 'forbidden' | 'unavailable' };

async function fetchFirestoreRoom(
  roomCode: string,
  idToken: string
): Promise<FirestoreRoomResult> {
  if (!firebaseProjectId || !firestoreDatabaseId) {
    return { ok: false, status: 'unavailable' };
  }
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    firebaseProjectId
  )}/databases/${encodeURIComponent(firestoreDatabaseId)}/documents/rooms/${encodeURIComponent(
    roomCode
  )}`;

  try {
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${idToken}` },
      signal: AbortSignal.timeout(4500),
    });
    if (res.status === 404) return { ok: false, status: 'not_found' };
    if (res.status === 401 || res.status === 403) return { ok: false, status: 'forbidden' };
    if (!res.ok) return { ok: false, status: 'unavailable' };

    const docJson = (await res.json()) as { fields?: Record<string, unknown> };
    if (!docJson.fields) return { ok: false, status: 'not_found' };

    const raw: Record<string, unknown> = {};
    for (const [k, fv] of Object.entries(docJson.fields)) {
      raw[k] = fromFirestoreValue(fv);
    }

    const state = sanitizeAndValidateState(raw);
    const whiteUid = typeof raw.whiteUid === 'string' && UID_RE.test(raw.whiteUid) ? raw.whiteUid : '';
    const blackUid =
      typeof raw.blackUid === 'string' && (raw.blackUid === '' || UID_RE.test(raw.blackUid))
        ? raw.blackUid
        : '';
    if (!state || !whiteUid) {
      return { ok: false, status: 'unavailable' };
    }

    const updatedAtMs =
      typeof raw.updatedAt === 'string' ? Date.parse(raw.updatedAt) || 0 : 0;

    return {
      ok: true,
      data: {
        whiteUid,
        whiteName: typeof raw.whiteName === 'string' ? raw.whiteName.trim().slice(0, 60) : 'سفید',
        blackUid,
        blackName: typeof raw.blackName === 'string' ? raw.blackName.trim().slice(0, 60) : '',
        lobbyState: typeof raw.lobbyState === 'string' ? raw.lobbyState : 'playing',
        updatedAtMs,
        state,
      },
    };
  } catch {
    return { ok: false, status: 'unavailable' };
  }
}

function isFirestoreSnapshotAhead(
  cur: SyncedGameState,
  lastFirestoreUpdatedAtMs: number,
  fsData: FirestoreRoomSnapshot
): boolean {
  const next = fsData.state;
  if (next.phase === 'match_over' && cur.phase !== 'match_over') return true;
  if (next.roundNumber > cur.roundNumber) return true;
  if (
    next.roundNumber === cur.roundNumber &&
    next.scoreWhite + next.scoreBlack > cur.scoreWhite + cur.scoreBlack
  ) {
    return true;
  }
  if (
    next.roundNumber === cur.roundNumber &&
    next.scoreWhite + next.scoreBlack === cur.scoreWhite + cur.scoreBlack &&
    fsData.updatedAtMs > lastFirestoreUpdatedAtMs &&
    (next.turn !== cur.turn ||
      next.phase !== cur.phase ||
      next.cubeValue > cur.cubeValue ||
      next.remainingDice.length !== cur.remainingDice.length ||
      next.points.some((v, idx) => v !== cur.points[idx]))
  ) {
    return true;
  }
  return false;
}

async function syncRoomFromFirestore(room: LiveRoom, idToken: string): Promise<boolean> {
  const res = await fetchFirestoreRoom(room.roomCode, idToken);
  if (!res.ok) return false;
  const { data } = res;
  if (room.blackUid === '' && data.blackUid !== '') {
    room.blackUid = data.blackUid;
    room.blackName = data.blackName;
  }
  if (isFirestoreSnapshotAhead(room.state, room.lastFirestoreUpdatedAtMs, data)) {
    room.state = data.state;
    room.turnHistory = [];
    room.seq += 1;
    room.updatedAt = Math.max(Date.now(), data.updatedAtMs);
    room.lastFirestoreUpdatedAtMs = Math.max(room.lastFirestoreUpdatedAtMs, data.updatedAtMs);
    return true;
  }
  return false;
}

// -----------------------------------------------------------------------------
// Live WebSocket Rooms Store
// -----------------------------------------------------------------------------
const liveRooms = new Map<string, LiveRoom>();

function sendJson(ws: WebSocket, payload: Record<string, unknown>): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function broadcastToRoom(
  room: LiveRoom,
  payload: Record<string, unknown>,
  exclude?: ClientSession
): void {
  const serialized = JSON.stringify(payload);
  for (const client of room.clients) {
    if (exclude && client === exclude) continue;
    if (client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(serialized);
    }
  }
}

function broadcastPresence(room: LiveRoom): void {
  const onlineUids = Array.from(new Set(Array.from(room.clients).map((c) => c.uid)));
  broadcastToRoom(room, {
    type: 'room:presence',
    roomCode: room.roomCode,
    onlineUids,
  });
}

function detachSession(session: ClientSession | null): void {
  if (!session) return;
  const room = liveRooms.get(session.roomCode);
  if (!room) return;
  room.clients.delete(session);
  broadcastPresence(room);
}

// Periodically evict stale empty rooms (>30 min inactive)
setInterval(() => {
  const cutoff = Date.now() - 30 * 60 * 1000;
  for (const [code, room] of liveRooms.entries()) {
    if (room.clients.size === 0 && room.updatedAt < cutoff) {
      liveRooms.delete(code);
    }
  }
}, 5 * 60 * 1000).unref();

// -----------------------------------------------------------------------------
// Express + HTTP + WebSocket Server Bootstrap
// -----------------------------------------------------------------------------
async function startServer(): Promise<void> {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '64kb' }));

  // Allow CORS on /api/* for Capacitor native apps (https://localhost, capacitor://localhost)
  app.use('/api', (req, res, next) => {
    const origin = req.headers.origin;
    if (origin) {
      try {
        const parsed = new URL(origin);
        const isAllowedApiOrigin =
          parsed.hostname === 'localhost' ||
          parsed.hostname === '127.0.0.1' ||
          parsed.hostname.endsWith('.run.app') ||
          parsed.hostname.endsWith('.ai.studio') ||
          parsed.hostname.endsWith('.web.app') ||
          parsed.hostname.endsWith('.firebaseapp.com');
        if (isAllowedApiOrigin) {
          res.setHeader('Access-Control-Allow-Origin', origin);
          res.setHeader('Vary', 'Origin');
          res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
          res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
        }
      } catch {
        // Ignore malformed Origin header
      }
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, activeRooms: liveRooms.size });
  });

  const isProd =
    process.env.NODE_ENV === 'production' ||
    (process.env.NODE_ENV !== 'development' &&
      fs.existsSync(path.join(DIST_DIR, 'index.html')));

  const server = http.createServer(app);
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: 32 * 1024,
  });

  // Handle ONLY /ws upgrades so Vite middlewares (if active) never collide
  server.on('upgrade', (request, socket, head) => {
    try {
      const forwardedHost = (request.headers['x-forwarded-host'] as string | undefined)
        ?.split(',')[0]
        ?.trim();
      const host = forwardedHost || request.headers.host || 'localhost';
      const parsedUrl = new URL(request.url || '/', `http://${host}`);
      if (parsedUrl.pathname !== '/ws') {
        if (isProd) {
          socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
          socket.destroy();
        }
        return;
      }

      // Cross-Site WebSocket Hijacking (CSWSH) protection compatible with Cloud Run & AI Studio proxies
      const originHeader = request.headers.origin;
      if (originHeader) {
        const parsedOrigin = new URL(originHeader);
        const originHost = parsedOrigin.host;
        const originHostname = parsedOrigin.hostname;
        const allowedHosts = new Set(
          [request.headers.host, forwardedHost].filter(Boolean) as string[]
        );
        const isTrustedProxyHost =
          originHostname === 'localhost' ||
          originHostname === '127.0.0.1' ||
          originHostname.endsWith('.run.app') ||
          originHostname.endsWith('.ai.studio') ||
          originHostname.endsWith('.web.app') ||
          originHostname.endsWith('.firebaseapp.com');

        if (
          allowedHosts.size > 0 &&
          !allowedHosts.has(originHost) &&
          !isTrustedProxyHost
        ) {
          socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
          socket.destroy();
          return;
        }
      }

      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    } catch {
      socket.destroy();
    }
  });

  const socketAlive = new WeakMap<WebSocket, boolean>();

  // Heartbeat keep-alive (cleans up dropped mobile sockets and unjoined idle sockets)
  const heartbeatInterval = setInterval(() => {
    for (const ws of wss.clients) {
      const alive = socketAlive.get(ws) ?? false;
      if (!alive) {
        ws.terminate();
        continue;
      }
      socketAlive.set(ws, false);
      try {
        ws.ping();
      } catch {
        ws.terminate();
      }
    }
  }, 25_000);
  heartbeatInterval.unref();

  wss.on('connection', (ws) => {
    let session: ClientSession | null = null;
    let msgWindowStart = Date.now();
    let msgWindowCount = 0;
    socketAlive.set(ws, true);

    const authTimeout = setTimeout(() => {
      if (!session && ws.readyState === WebSocket.OPEN) {
        sendJson(ws, { type: 'error', code: 'auth_timeout' });
        ws.terminate();
      }
    }, 10_000);
    authTimeout.unref();

    ws.on('pong', () => {
      socketAlive.set(ws, true);
      if (session) session.isAlive = true;
    });

    ws.on('close', () => {
      clearTimeout(authTimeout);
      detachSession(session);
      session = null;
    });

    ws.on('error', () => {
      clearTimeout(authTimeout);
      detachSession(session);
      session = null;
    });

    ws.on('message', async (rawData) => {
      const now = Date.now();
      if (now - msgWindowStart > 5_000) {
        msgWindowStart = now;
        msgWindowCount = 0;
      }
      msgWindowCount += 1;
      if (msgWindowCount > 45) {
        sendJson(ws, { type: 'error', code: 'rate_limited' });
        return;
      }

      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(rawData.toString('utf-8')) as Record<string, unknown>;
      } catch {
        sendJson(ws, { type: 'error', code: 'invalid_json' });
        return;
      }

      if (!msg || typeof msg.type !== 'string') return;

      // Client-initiated ping
      if (msg.type === 'ping') {
        socketAlive.set(ws, true);
        if (session) session.isAlive = true;
        sendJson(ws, { type: 'pong', ts: Date.now() });
        return;
      }

      // 1) Authenticate & Join Room (verified against Firestore room document)
      if (msg.type === 'room:join') {
        const roomCode =
          typeof msg.roomCode === 'string' ? msg.roomCode.trim().toUpperCase() : '';
        if (!ROOM_CODE_RE.test(roomCode)) {
          sendJson(ws, { type: 'error', code: 'invalid_room_code' });
          return;
        }

        const rawToken = typeof msg.idToken === 'string' ? msg.idToken : '';
        const verified = await verifyFirebaseIdToken(rawToken);
        if (!verified) {
          sendJson(ws, { type: 'error', code: 'unauthorized' });
          return;
        }

        const fsResult = await fetchFirestoreRoom(roomCode, rawToken);
        if (!fsResult.ok && (fsResult.status === 'not_found' || fsResult.status === 'forbidden')) {
          sendJson(ws, {
            type: 'error',
            code: fsResult.status === 'not_found' ? 'room_not_found' : 'not_a_participant',
          });
          return;
        }

        let room = liveRooms.get(roomCode);
        if (fsResult.ok) {
          const fsData = fsResult.data;
          if (
            verified.uid !== fsData.whiteUid &&
            (fsData.blackUid === '' || verified.uid !== fsData.blackUid)
          ) {
            sendJson(ws, { type: 'error', code: 'not_a_participant' });
            return;
          }

          if (!room) {
            room = {
              roomCode,
              whiteUid: fsData.whiteUid,
              whiteName: fsData.whiteName || 'سفید',
              blackUid: fsData.blackUid,
              blackName: fsData.blackName,
              seq: 1,
              state: fsData.state,
              turnHistory: [],
              updatedAt: Math.max(Date.now(), fsData.updatedAtMs),
              lastFirestoreUpdatedAtMs: fsData.updatedAtMs,
              clients: new Set(),
            };
            liveRooms.set(roomCode, room);
          } else {
            if (room.whiteUid !== fsData.whiteUid) {
              sendJson(ws, { type: 'error', code: 'room_owner_mismatch' });
              return;
            }
            if (room.blackUid === '' && fsData.blackUid !== '' && fsData.blackUid !== room.whiteUid) {
              room.blackUid = fsData.blackUid;
              room.blackName = fsData.blackName || verified.name;
              room.updatedAt = Date.now();
            }
            if (verified.uid !== room.whiteUid && verified.uid !== room.blackUid) {
              sendJson(ws, { type: 'error', code: 'room_full' });
              return;
            }
            if (isFirestoreSnapshotAhead(room.state, room.lastFirestoreUpdatedAtMs, fsData)) {
              room.state = fsData.state;
              room.turnHistory = [];
              room.seq += 1;
              room.updatedAt = Math.max(Date.now(), fsData.updatedAtMs);
              room.lastFirestoreUpdatedAtMs = Math.max(
                room.lastFirestoreUpdatedAtMs,
                fsData.updatedAtMs
              );
            }
          }
        } else {
          // Firestore momentarily unavailable: only allow joining an already-verified live room
          if (!room) {
            sendJson(ws, { type: 'error', code: 'room_verification_failed' });
            return;
          }
          if (verified.uid !== room.whiteUid && verified.uid !== room.blackUid) {
            sendJson(ws, { type: 'error', code: 'not_a_participant' });
            return;
          }
        }

        // Detach previous session if client rejoined
        if (session) {
          detachSession(session);
        }
        clearTimeout(authTimeout);

        const role: PlayerColor = verified.uid === room.whiteUid ? 'white' : 'black';
        const newSession: ClientSession = {
          ws,
          uid: verified.uid,
          idToken: rawToken,
          displayName: role === 'white' ? room.whiteName : room.blackName || verified.name,
          role,
          roomCode,
          isAlive: true,
        };
        session = newSession;
        room.clients.add(newSession);

        // Send authoritative live room state back to joining client
        sendJson(ws, {
          type: 'room:joined',
          roomCode,
          role,
          seq: room.seq,
          state: room.state,
          whiteUid: room.whiteUid,
          whiteName: room.whiteName,
          blackUid: room.blackUid,
          blackName: room.blackName,
        });

        broadcastPresence(room);
        return;
      }

      // All subsequent events require an authenticated joined session
      if (!session) {
        sendJson(ws, { type: 'error', code: 'not_joined' });
        return;
      }

      const room = liveRooms.get(session.roomCode);
      if (!room) {
        sendJson(ws, { type: 'error', code: 'room_not_found' });
        return;
      }

      // 2a) Cryptographic Server-Authoritative Dice Roll
      if (msg.type === 'room:roll') {
        const distinctConnectedUids = new Set(Array.from(room.clients).map((c) => c.uid));
        if (
          distinctConnectedUids.size < 2 &&
          (room.state.phase !== 'rolling' || room.state.turn !== session.role)
        ) {
          await syncRoomFromFirestore(room, session.idToken);
        }

        const cur = room.state;
        if (cur.phase === 'match_over') {
          sendJson(ws, { type: 'room:reject', reason: 'match_finished', seq: room.seq, state: cur });
          return;
        }
        if (cur.phase !== 'rolling' || cur.turn !== session.role) {
          sendJson(ws, { type: 'room:reject', reason: 'not_your_turn', seq: room.seq, state: cur });
          return;
        }

        const d1 = crypto.randomInt(1, 7);
        const d2 = crypto.randomInt(1, 7);
        const rolled = [d1, d2];
        const expanded = expandDice(rolled);
        const curName = cur.turn === 'white' ? room.whiteName : room.blackName || session.displayName;
        const legalCheck = getLegalMoveOptions(asMatchState(cur), cur.turn, expanded);

        let nextState: SyncedGameState;
        if (!legalCheck.hasAnyLegalMove) {
          nextState = {
            ...cur,
            turn: opponentOf(cur.turn),
            phase: 'rolling',
            dice: rolled,
            remainingDice: [],
            lastMoveHighlight: null,
            lastActionNote: `${curName} تاس ${toPersianDigits(d1)} و ${toPersianDigits(d2)} آورد اما حرکت مجازی ندارد؛ نوبت به حریف می‌رسد.`,
          };
        } else {
          nextState = {
            ...cur,
            phase: 'moving',
            dice: rolled,
            remainingDice: expanded,
            lastMoveHighlight: null,
            lastActionNote: `${curName} تاس ${toPersianDigits(d1)} و ${toPersianDigits(d2)} آورد.`,
          };
        }

        room.turnHistory = [];
        room.seq += 1;
        room.state = nextState;
        room.updatedAt = Date.now();

        sendJson(ws, {
          type: 'room:ack',
          roomCode: room.roomCode,
          seq: room.seq,
          eventType: 'roll',
          state: nextState,
        });

        broadcastToRoom(
          room,
          {
            type: 'room:state',
            roomCode: room.roomCode,
            seq: room.seq,
            eventType: 'roll',
            actorUid: session.uid,
            actorRole: session.role,
            state: nextState,
          },
          session
        );
        return;
      }

      // 2b) Live Move / Undo / Turn-End / Double / Resign Broadcast (Rule-Validated)
      if (msg.type === 'room:update') {
        const eventType =
          typeof msg.eventType === 'string' && VALID_EVENT_TYPES.has(msg.eventType)
            ? msg.eventType
            : '';

        if (!eventType) {
          sendJson(ws, { type: 'room:reject', reason: 'invalid_event_type', seq: room.seq, state: room.state });
          return;
        }

        const nextState = sanitizeAndValidateState(msg.state);
        if (!nextState) {
          sendJson(ws, { type: 'room:reject', reason: 'invalid_state', seq: room.seq, state: room.state });
          return;
        }

        const distinctConnectedUids = new Set(Array.from(room.clients).map((c) => c.uid));
        let valid = validateMatchStateTransition(
          asMatchState(room.state),
          asMatchState(nextState),
          session.role,
          eventType,
          room.turnHistory
        );

        // If opponent is syncing via Firestore on another instance/native app, refresh from Firestore before rejecting
        if (!valid && distinctConnectedUids.size < 2) {
          const synced = await syncRoomFromFirestore(room, session.idToken);
          if (synced) {
            valid = validateMatchStateTransition(
              asMatchState(room.state),
              asMatchState(nextState),
              session.role,
              eventType,
              room.turnHistory
            );
          }
        }

        if (!valid) {
          sendJson(ws, {
            type: 'room:reject',
            reason: room.state.phase === 'match_over' ? 'match_finished' : 'illegal_transition',
            seq: room.seq,
            state: room.state,
          });
          return;
        }

        const prev = room.state;
        if (eventType === 'move' || eventType === 'hit' || eventType === 'bear_off') {
          room.turnHistory.push({
            points: prev.points.slice(),
            barWhite: prev.barWhite,
            barBlack: prev.barBlack,
            borneOffWhite: prev.borneOffWhite,
            borneOffBlack: prev.borneOffBlack,
            remainingDice: prev.remainingDice.slice(),
          });
        } else if (eventType === 'undo') {
          room.turnHistory.pop();
        } else {
          room.turnHistory = [];
        }

        room.seq += 1;
        room.state = nextState;
        room.updatedAt = Date.now();

        // Acknowledge sender
        sendJson(ws, {
          type: 'room:ack',
          roomCode: room.roomCode,
          seq: room.seq,
          eventType,
        });

        // Broadcast LIVE to opponent (and any other tab of same user)
        broadcastToRoom(
          room,
          {
            type: 'room:state',
            roomCode: room.roomCode,
            seq: room.seq,
            eventType,
            actorUid: session.uid,
            actorRole: session.role,
            state: nextState,
          },
          session
        );
        return;
      }

      // 3) Instant Live Room Chat Relay (Firestore also persists history)
      if (msg.type === 'room:chat') {
        const text = typeof msg.text === 'string' ? msg.text.trim().slice(0, 160) : '';
        const kind = msg.kind === 'emoji' ? 'emoji' : 'chat';
        const clientMsgId =
          typeof msg.clientMsgId === 'string' ? msg.clientMsgId.slice(0, 64) : '';
        if (!text) return;

        broadcastToRoom(
          room,
          {
            type: 'room:chat',
            roomCode: room.roomCode,
            message: {
              id: clientMsgId || `ws_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
              senderUid: session.uid,
              senderName: session.displayName,
              text,
              kind,
              createdAt: Date.now(),
            },
          },
          session
        );
      }
    });
  });

  if (isProd) {
    // Serve immutable hashed Vite assets with long cache; never fall back missing assets to index.html
    app.use(
      '/assets',
      express.static(path.join(DIST_DIR, 'assets'), {
        maxAge: '1y',
        immutable: true,
        fallthrough: false,
      })
    );
    app.use('/assets', (_err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
      res.status(404).end();
    });

    // Ensure Service Worker and Web Manifest are always revalidated on iOS Safari
    app.use(
      express.static(DIST_DIR, {
        index: false,
        setHeaders(res, filePath) {
          if (
            filePath.endsWith('sw.js') ||
            filePath.endsWith('manifest.webmanifest') ||
            filePath.endsWith('index.html')
          ) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          } else {
            res.setHeader('Cache-Control', 'public, max-age=3600');
          }
        },
      })
    );

    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/') || req.path.startsWith('/ws')) {
        return next();
      }
      // Never serve HTML for missing static asset requests (prevents iOS Safari MIME-type boot lockouts)
      if (/\.(?:js|mjs|css|map|png|jpg|jpeg|webp|svg|ico|woff|woff2|json|webmanifest)$/i.test(req.path)) {
        return res.status(404).end();
      }
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.sendFile(path.join(DIST_DIR, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: {
          server,
          path: '/__vite_hmr',
        },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(
      `[نرد شاهانه] Server listening on http://0.0.0.0:${PORT} (${isProd ? 'production' : 'development'})`
    );
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
