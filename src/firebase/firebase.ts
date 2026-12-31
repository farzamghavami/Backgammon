import { initializeApp } from 'firebase/app';
import {
  Auth,
  GoogleAuthProvider,
  User,
  browserLocalPersistence,
  browserPopupRedirectResolver,
  getAuth,
  getRedirectResult,
  inMemoryPersistence,
  indexedDBLocalPersistence,
  initializeAuth,
  onAuthStateChanged,
  signInWithCredential,
  signInWithPopup,
  signInWithRedirect,
  signOut,
} from 'firebase/auth';
import {
  Firestore,
  Unsubscribe,
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  initializeFirestore,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { FirebaseAuthentication } from '@capacitor-firebase/authentication';
import firebaseConfig from '../../firebase-applet-config.json';
import { createInitialMatchState } from '../game/engine';
import { MatchState, OnlineRoom, PlayerProfile, RoomChatMessage } from '../game/types';
import { isNativeApp } from '../utils/platform';

const app = initializeApp(firebaseConfig);

function createResilientFirestore(): Firestore {
  try {
    return initializeFirestore(
      app,
      { experimentalAutoDetectLongPolling: true },
      firebaseConfig.firestoreDatabaseId
    );
  } catch {
    return getFirestore(app, firebaseConfig.firestoreDatabaseId);
  }
}

function createResilientAuth(): Auth {
  try {
    return initializeAuth(app, {
      persistence: [
        indexedDBLocalPersistence,
        browserLocalPersistence,
        inMemoryPersistence,
      ],
      popupRedirectResolver: browserPopupRedirectResolver,
    });
  } catch {
    return getAuth(app);
  }
}

export const auth = createResilientAuth();
export const db = createResilientFirestore();
const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

async function testConnection(): Promise<void> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return;
  }
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
void testConnection();

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo = buildFirestoreErrorInfo(error, operationType, path);
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

function buildFirestoreErrorInfo(
  error: unknown,
  operationType: OperationType,
  path: string | null
): FirestoreErrorInfo {
  return {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
}

function logFirestoreListenerError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): void {
  const errInfo = buildFirestoreErrorInfo(error, operationType, path);
  console.error('Firestore Listener Error: ', JSON.stringify(errInfo));
}

export function subscribeAuth(cb: (user: User | null) => void): Unsubscribe {
  return onAuthStateChanged(auth, cb);
}

export async function signInWithGoogle(): Promise<User> {
  const res = await signInWithPopup(auth, googleProvider);
  return res.user;
}

export async function signInWithGoogleForBridge(): Promise<{
  user: User;
  idToken: string | null;
  accessToken: string | null;
}> {
  const res = await signInWithPopup(auth, googleProvider);
  const credential = GoogleAuthProvider.credentialFromResult(res);
  return {
    user: res.user,
    idToken: credential?.idToken || null,
    accessToken: credential?.accessToken || null,
  };
}

export async function startGoogleRedirectForBridge(): Promise<void> {
  await signInWithRedirect(auth, googleProvider);
}

export async function completeGoogleRedirectForBridge(): Promise<{
  user: User;
  idToken: string | null;
  accessToken: string | null;
} | null> {
  const res = await getRedirectResult(auth);
  if (!res) return null;
  const credential = GoogleAuthProvider.credentialFromResult(res);
  return {
    user: res.user,
    idToken: credential?.idToken || null,
    accessToken: credential?.accessToken || null,
  };
}

export async function signInWithGoogleTokens(
  idToken: string | null,
  accessToken: string | null
): Promise<User> {
  if (!idToken && !accessToken) {
    throw new Error('توکن احراز هویت گوگل خالی است.');
  }
  const credential = GoogleAuthProvider.credential(idToken || null, accessToken || null);
  const res = await signInWithCredential(auth, credential);
  return res.user;
}

export function isNativeSignInCancelledError(error: unknown): boolean {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code || '')
      : '';
  const msg = (error instanceof Error ? error.message : String(error || '')).toLowerCase();
  return (
    code === '12501' ||
    code === '16' ||
    msg.includes('cancel') ||
    msg.includes('12501') ||
    msg.includes('user_cancelled') ||
    msg.includes('popup-closed-by-user') ||
    msg.includes('getcredentialcancellationexception')
  );
}

export function isNativeSignInConfigError(error: unknown): boolean {
  const msg = (error instanceof Error ? error.message : String(error || '')).toLowerCase();
  return (
    msg.includes('developer_error') ||
    msg.includes('statuscode=10') ||
    msg.includes(': 10:') ||
    msg.includes('10:') ||
    msg.includes('default_web_client_id') ||
    msg.includes('nocredentialexception') ||
    msg.includes('getcredentialproviderconfigurationexception')
  );
}

export async function signInWithGoogleNative(): Promise<User> {
  let result;
  try {
    result = await FirebaseAuthentication.signInWithGoogle({
      skipNativeAuth: true,
      useCredentialManager: true,
    });
  } catch (err) {
    if (isNativeSignInCancelledError(err)) {
      throw err;
    }
    // Fallback to classic Google Play Services account chooser (covers older Android / devices without Credential Manager)
    result = await FirebaseAuthentication.signInWithGoogle({
      skipNativeAuth: true,
      useCredentialManager: false,
    });
  }

  const idToken = result.credential?.idToken || null;
  const accessToken = result.credential?.accessToken || null;
  if (!idToken && !accessToken) {
    throw new Error('توکن احراز هویت گوگل دریافت نشد.');
  }
  return signInWithGoogleTokens(idToken, accessToken);
}

export async function signOutUser(): Promise<void> {
  if (isNativeApp()) {
    await FirebaseAuthentication.signOut().catch(() => {});
  }
  await signOut(auth);
}

function sanitizeDisplayName(name: string | null | undefined): string {
  const cleaned = (name || 'بازیکن نرد').trim().slice(0, 60);
  return cleaned.length > 0 ? cleaned : 'بازیکن نرد';
}

function sanitizePhotoURL(url: string | null | undefined): string {
  return (url || '').trim().slice(0, 500);
}

const inFlightProfileEnsure = new Map<string, Promise<PlayerProfile>>();
const syncedProfileUids = new Set<string>();

export function isFirestoreOfflineError(error: unknown): boolean {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code || '').toLowerCase()
      : '';
  const msg = (error instanceof Error ? error.message : String(error || '')).toLowerCase();
  return (
    code === 'unavailable' ||
    code === 'deadline-exceeded' ||
    code === 'failed-precondition' ||
    msg.includes('client is offline') ||
    msg.includes('could not reach cloud firestore backend') ||
    msg.includes("backend didn't respond") ||
    msg.includes('firestore_write_timeout') ||
    msg.includes('timed out') ||
    msg.includes('failed to fetch') ||
    msg.includes('network error')
  );
}

function buildFallbackProfile(user: User): PlayerProfile {
  return {
    uid: user.uid,
    displayName: sanitizeDisplayName(user.displayName),
    photoURL: sanitizePhotoURL(user.photoURL),
    rating: 1000,
    wins: 0,
    losses: 0,
    gamesPlayed: 0,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

export function isPlayerProfileSynced(uid: string): boolean {
  return syncedProfileUids.has(uid);
}

export async function ensurePlayerProfile(user: User): Promise<PlayerProfile> {
  const existingPromise = inFlightProfileEnsure.get(user.uid);
  if (existingPromise) {
    return existingPromise;
  }

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return buildFallbackProfile(user);
  }

  const run = (async (): Promise<PlayerProfile> => {
    const path = `profiles/${user.uid}`;
    const ref = doc(db, 'profiles', user.uid);

    let snap;
    try {
      snap = await getDoc(ref);
    } catch (error) {
      if (isFirestoreOfflineError(error)) {
        // Retry once after brief backoff in case VPN/network just finished handshaking
        if (typeof navigator === 'undefined' || navigator.onLine) {
          await new Promise((resolve) => setTimeout(resolve, 1500));
          try {
            snap = await getDoc(ref);
          } catch (retryErr) {
            if (isFirestoreOfflineError(retryErr)) {
              return buildFallbackProfile(user);
            }
            handleFirestoreError(retryErr, OperationType.GET, path);
          }
        } else {
          return buildFallbackProfile(user);
        }
      } else {
        handleFirestoreError(error, OperationType.GET, path);
      }
    }

    if (snap && snap.exists()) {
      syncedProfileUids.add(user.uid);
      return snap.data() as PlayerProfile;
    }

    const newProfile = {
      uid: user.uid,
      displayName: sanitizeDisplayName(user.displayName),
      photoURL: sanitizePhotoURL(user.photoURL),
      rating: 1000,
      wins: 0,
      losses: 0,
      gamesPlayed: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    try {
      await setDoc(ref, newProfile);
      syncedProfileUids.add(user.uid);
      return {
        ...newProfile,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
    } catch (error) {
      if (isFirestoreOfflineError(error)) {
        return buildFallbackProfile(user);
      }
      // If a concurrent tab/session just created the profile milliseconds earlier, read it back cleanly
      try {
        const retrySnap = await getDoc(ref);
        if (retrySnap.exists()) {
          syncedProfileUids.add(user.uid);
          return retrySnap.data() as PlayerProfile;
        }
      } catch {
        // Fall through to structured error handler below
      }
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  })();

  inFlightProfileEnsure.set(user.uid, run);
  try {
    return await run;
  } finally {
    inFlightProfileEnsure.delete(user.uid);
  }
}

export async function getPlayerProfile(uid: string): Promise<PlayerProfile | null> {
  const path = `profiles/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'profiles', uid));
    return snap.exists() ? (snap.data() as PlayerProfile) : null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function fetchLeaderboard(): Promise<PlayerProfile[]> {
  const path = 'profiles';
  try {
    const q = query(
      collection(db, path),
      where('rating', '>=', 0),
      orderBy('rating', 'desc'),
      limit(30)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as PlayerProfile);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function recordMatchResultForMe(
  uid: string,
  roomCode: string
): Promise<PlayerProfile | null> {
  const path = `profiles/${uid}`;
  const profileRef = doc(db, 'profiles', uid);
  const roomRef = doc(db, 'rooms', roomCode);
  const recordRef = doc(db, 'profiles', uid, 'matchRecords', roomCode);

  try {
    return await runTransaction(db, async (tx) => {
      const [roomSnap, profileSnap, recordSnap] = await Promise.all([
        tx.get(roomRef),
        tx.get(profileRef),
        tx.get(recordRef),
      ]);

      if (!profileSnap.exists()) return null;
      const cur = profileSnap.data() as PlayerProfile;

      // Already recorded idempotently
      if (recordSnap.exists()) {
        return cur;
      }

      if (!roomSnap.exists()) return null;
      const room = roomSnap.data() as OnlineRoom;
      if (
        room.lobbyState !== 'finished' ||
        (room.matchWinner !== 'white' && room.matchWinner !== 'black')
      ) {
        return null;
      }

      const myColor =
        room.whiteUid === uid ? 'white' : room.blackUid === uid ? 'black' : null;
      if (!myColor) return null;

      const won = room.matchWinner === myColor;
      const bonusMultiplier =
        room.lastWinType === 'backgammon'
          ? 3
          : room.lastWinType === 'gammon'
          ? 2
          : 1;

      const baseDelta = won ? 20 + (bonusMultiplier - 1) * 8 : -16;
      const clampedDelta = Math.max(-50, Math.min(50, baseDelta));
      const nextRating = Math.max(100, Math.min(4000, cur.rating + clampedDelta));
      const nextWins = cur.wins + (won ? 1 : 0);
      const nextLosses = cur.losses + (won ? 0 : 1);
      const nextGames = nextWins + nextLosses;

      tx.set(recordRef, {
        roomCode,
        won,
        recordedAt: serverTimestamp(),
      });

      tx.update(profileRef, {
        rating: nextRating,
        wins: nextWins,
        losses: nextLosses,
        gamesPlayed: nextGames,
        updatedAt: serverTimestamp(),
      });

      return {
        ...cur,
        rating: nextRating,
        wins: nextWins,
        losses: nextLosses,
        gamesPlayed: nextGames,
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function syncUnrecordedFinishedMatches(uid: string): Promise<void> {
  try {
    const [whiteSnap, blackSnap, recordsSnap] = await Promise.all([
      getDocs(query(collection(db, 'rooms'), where('whiteUid', '==', uid), limit(10))),
      getDocs(query(collection(db, 'rooms'), where('blackUid', '==', uid), limit(10))),
      getDocs(collection(db, 'profiles', uid, 'matchRecords')),
    ]);

    const recordedCodes = new Set(recordsSnap.docs.map((d) => d.id));
    const finishedRooms = new Map<string, OnlineRoom>();
    for (const snap of [whiteSnap, blackSnap]) {
      for (const d of snap.docs) {
        const room = d.data() as OnlineRoom;
        if (
          room.lobbyState === 'finished' &&
          (room.matchWinner === 'white' || room.matchWinner === 'black') &&
          !recordedCodes.has(room.roomCode)
        ) {
          finishedRooms.set(room.roomCode, room);
        }
      }
    }

    for (const roomCode of finishedRooms.keys()) {
      await recordMatchResultForMe(uid, roomCode).catch(() => {});
    }
  } catch {
    // Non-critical background sync; ignore offline/transient errors
  }
}

function generateRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return code;
}

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

function toFirestoreRestValue(val: unknown): Record<string, unknown> {
  if (typeof val === 'string') return { stringValue: val };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (Array.isArray(val)) {
    return {
      arrayValue: {
        values: val.map((item) => toFirestoreRestValue(item)),
      },
    };
  }
  return { nullValue: null };
}

async function createRoomViaRestFallback(
  user: User,
  roomCode: string,
  plainFields: Record<string, unknown>,
  forceTokenRefresh: boolean = false
): Promise<void> {
  const idToken = await user.getIdToken(forceTokenRefresh);
  const projectId = firebaseConfig.projectId;
  const databaseId = firebaseConfig.firestoreDatabaseId || '(default)';
  const docName = `projects/${projectId}/databases/${databaseId}/documents/rooms/${roomCode}`;
  const fields: Record<string, Record<string, unknown>> = {};
  for (const [key, val] of Object.entries(plainFields)) {
    fields[key] = toFirestoreRestValue(val);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const res = await fetch(
      `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(databaseId)}/documents:commit`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${idToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          writes: [
            {
              update: {
                name: docName,
                fields,
              },
              currentDocument: { exists: false },
              updateTransforms: [
                { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
                { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
              ],
            },
          ],
        }),
        signal: controller.signal,
      }
    );
    if (!res.ok) {
      let errMsg = `Firestore REST error (${res.status})`;
      try {
        const body = (await res.json()) as { error?: { message?: string } };
        if (body?.error?.message) {
          errMsg = body.error.message;
        }
      } catch {
        // Ignore JSON parse error
      }
      throw new Error(errMsg);
    }
  } finally {
    clearTimeout(timer);
  }
}

export async function getAuthTokenDiagnostics(user: User): Promise<{
  emailVerified: boolean;
  provider: string;
}> {
  try {
    const result = await user.getIdTokenResult();
    return {
      emailVerified: Boolean(result.claims?.email_verified ?? user.emailVerified),
      provider: String(result.signInProvider || user.providerData?.[0]?.providerId || 'unknown'),
    };
  } catch {
    return {
      emailVerified: Boolean(user.emailVerified),
      provider: String(user.providerData?.[0]?.providerId || 'unknown'),
    };
  }
}

export async function createOnlineRoom(
  user: User,
  options: { isPublic: boolean; targetScore: number; useDoublingCube: boolean }
): Promise<string> {
  const roomCode = generateRoomCode();
  const path = `rooms/${roomCode}`;
  const initial = createInitialMatchState(options.targetScore, options.useDoublingCube, 'white');

  const plainRoomFields = {
    roomCode,
    isPublic: options.isPublic,
    lobbyState: options.isPublic ? 'public_waiting' : 'private_waiting',
    targetScore: options.targetScore,
    useDoublingCube: options.useDoublingCube,
    whiteUid: user.uid,
    whiteName: sanitizeDisplayName(user.displayName),
    blackUid: '',
    blackName: '',
    points: initial.points,
    barWhite: initial.barWhite,
    barBlack: initial.barBlack,
    borneOffWhite: initial.borneOffWhite,
    borneOffBlack: initial.borneOffBlack,
    turn: initial.turn,
    phase: initial.phase,
    dice: initial.dice,
    remainingDice: initial.remainingDice,
    cubeValue: initial.cubeValue,
    cubeOwner: initial.cubeOwner,
    doubleOfferedBy: initial.doubleOfferedBy,
    scoreWhite: initial.scoreWhite,
    scoreBlack: initial.scoreBlack,
    roundNumber: initial.roundNumber,
    crawfordUsed: initial.crawfordUsed,
    isCrawfordGame: initial.isCrawfordGame,
    lastRoundWinner: initial.lastRoundWinner,
    lastRoundPoints: initial.lastRoundPoints,
    lastWinType: initial.lastWinType,
    matchWinner: initial.matchWinner,
    lastActionNote: 'اتاق ساخته شد؛ در انتظار پیوستن حریف...',
  };

  const roomDoc = {
    ...plainRoomFields,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const activeUser = auth.currentUser || user;
  // Ensure Firebase Auth has an active ID token before initiating the Firestore write
  await activeUser.getIdToken(false).catch(() => {});

  try {
    await withTimeout(
      setDoc(doc(db, 'rooms', roomCode), roomDoc),
      10_000,
      'FIRESTORE_WRITE_TIMEOUT: Could not reach Cloud Firestore backend.'
    );
    return roomCode;
  } catch (error) {
    if (isFirestoreOfflineError(error)) {
      try {
        await createRoomViaRestFallback(activeUser, roomCode, plainRoomFields, false);
        return roomCode;
      } catch (restErr) {
        handleFirestoreError(restErr, OperationType.CREATE, path);
      }
    }
    if (isPermissionDeniedError(error)) {
      // Force-refresh ID token and retry once via direct authenticated REST commit
      // in case Firestore's WebChannel stream held a stale/unauthenticated session.
      try {
        await createRoomViaRestFallback(activeUser, roomCode, plainRoomFields, true);
        return roomCode;
      } catch (retryErr) {
        handleFirestoreError(retryErr, OperationType.CREATE, path);
      }
    }
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

function isPermissionDeniedError(error: unknown): boolean {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code || '')
      : '';
  const msg = error instanceof Error ? error.message : String(error);
  return (
    code === 'permission-denied' ||
    code === 'PERMISSION_DENIED' ||
    msg.includes('permission-denied') ||
    msg.includes('PERMISSION_DENIED') ||
    msg.includes('Missing or insufficient permissions')
  );
}

export async function joinOnlineRoomByCode(
  user: User,
  rawCode: string
): Promise<{ status: 'joined' | 'rejoined' | 'not_found' | 'full'; roomCode: string }> {
  const roomCode = rawCode.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
  if (roomCode.length < 4 || roomCode.length > 16) {
    return { status: 'not_found', roomCode };
  }
  const path = `rooms/${roomCode}`;
  const ref = doc(db, 'rooms', roomCode);
  try {
    return await withTimeout(
      runTransaction(db, async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists()) {
          return { status: 'not_found' as const, roomCode };
        }
        const data = snap.data() as OnlineRoom;
        if (data.whiteUid === user.uid || data.blackUid === user.uid) {
          return { status: 'rejoined' as const, roomCode };
        }
        if (
          (data.lobbyState !== 'public_waiting' && data.lobbyState !== 'private_waiting') ||
          data.blackUid !== ''
        ) {
          return { status: 'full' as const, roomCode };
        }

        const joinerName = sanitizeDisplayName(user.displayName);
        const openingTurn = Math.random() < 0.5 ? 'white' : 'black';
        const starterLabel = openingTurn === 'white' ? 'سفید' : 'سیاه';
        tx.update(ref, {
          blackUid: user.uid,
          blackName: joinerName,
          lobbyState: 'playing',
          turn: openingTurn,
          lastActionNote: `${joinerName} به میز پیوست! نوبت مهره ${starterLabel} است.`.slice(0, 140),
          updatedAt: serverTimestamp(),
        });
        return { status: 'joined' as const, roomCode };
      }),
      15_000,
      'FIRESTORE_WRITE_TIMEOUT: Could not reach Cloud Firestore backend.'
    );
  } catch (error) {
    if (isPermissionDeniedError(error)) {
      return { status: 'full', roomCode };
    }
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function cancelWaitingRoom(roomCode: string): Promise<void> {
  const path = `rooms/${roomCode}`;
  try {
    await deleteDoc(doc(db, 'rooms', roomCode));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function pushOnlineRoomState(
  roomCode: string,
  nextState: MatchState,
  options?: { isNextRound?: boolean }
): Promise<void> {
  const path = `rooms/${roomCode}`;
  const isFinished = nextState.phase === 'match_over';
  const payload = {
    lobbyState: isFinished ? ('finished' as const) : ('playing' as const),
    points: nextState.points,
    barWhite: nextState.barWhite,
    barBlack: nextState.barBlack,
    borneOffWhite: nextState.borneOffWhite,
    borneOffBlack: nextState.borneOffBlack,
    turn: nextState.turn,
    phase: nextState.phase,
    dice: nextState.dice,
    remainingDice: nextState.remainingDice,
    cubeValue: nextState.cubeValue,
    cubeOwner: nextState.cubeOwner,
    doubleOfferedBy: nextState.doubleOfferedBy,
    scoreWhite: nextState.scoreWhite,
    scoreBlack: nextState.scoreBlack,
    roundNumber: nextState.roundNumber,
    crawfordUsed: nextState.crawfordUsed,
    isCrawfordGame: nextState.isCrawfordGame,
    lastRoundWinner: nextState.lastRoundWinner,
    lastRoundPoints: nextState.lastRoundPoints,
    lastWinType: nextState.lastWinType,
    matchWinner: nextState.matchWinner,
    lastActionNote: (nextState.lastActionNote || '').slice(0, 140),
    updatedAt: serverTimestamp(),
  };

  const ref = doc(db, 'rooms', roomCode);
  try {
    if (options?.isNextRound) {
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists()) return;
        const cur = snap.data() as OnlineRoom;
        const scoreAdvanced =
          nextState.scoreWhite + nextState.scoreBlack >
          cur.scoreWhite + cur.scoreBlack;
        if (
          cur.lobbyState === 'finished' ||
          cur.roundNumber !== nextState.roundNumber - 1 ||
          (cur.phase !== 'round_over' && !scoreAdvanced)
        ) {
          return;
        }
        tx.update(ref, payload);
      });
      return;
    }
    await updateDoc(ref, payload);
  } catch (error) {
    // Handle benign concurrent races where Firestore already advanced past this stale write
    // (e.g., match already finished or opponent already started the next round via WebSocket).
    if (isPermissionDeniedError(error)) {
      try {
        const latestSnap = await getDoc(ref);
        if (!latestSnap.exists()) {
          return;
        }
        const cur = latestSnap.data() as OnlineRoom;
        const superseded =
          cur.lobbyState === 'finished' ||
          cur.roundNumber > nextState.roundNumber ||
          cur.scoreWhite > nextState.scoreWhite ||
          cur.scoreBlack > nextState.scoreBlack;
        if (superseded) {
          return;
        }
      } catch {
        // Fall through to structured Firestore error handler below
      }
    }
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export function subscribePublicRooms(
  onUpdate: (rooms: OnlineRoom[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const path = 'rooms';
  const q = query(
    collection(db, path),
    where('lobbyState', '==', 'public_waiting'),
    limit(20)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) => d.data() as OnlineRoom);
      onUpdate(list);
    },
    (err) => {
      logFirestoreListenerError(err, OperationType.LIST, path);
      if (onError) onError(err);
    }
  );
}

export function subscribeMyRooms(
  uid: string,
  onUpdate: (rooms: OnlineRoom[]) => void
): Unsubscribe {
  const path = 'rooms';
  const qWhite = query(collection(db, path), where('whiteUid', '==', uid), limit(10));
  const qBlack = query(collection(db, path), where('blackUid', '==', uid), limit(10));

  let whiteRooms: OnlineRoom[] = [];
  let blackRooms: OnlineRoom[] = [];

  const emit = () => {
    const map = new Map<string, OnlineRoom>();
    for (const r of [...whiteRooms, ...blackRooms]) {
      if (r.lobbyState !== 'finished') {
        map.set(r.roomCode, r);
      }
    }
    onUpdate(Array.from(map.values()));
  };

  const unsub1 = onSnapshot(
    qWhite,
    (snap) => {
      whiteRooms = snap.docs.map((d) => d.data() as OnlineRoom);
      emit();
    },
    (err) => logFirestoreListenerError(err, OperationType.LIST, path)
  );

  const unsub2 = onSnapshot(
    qBlack,
    (snap) => {
      blackRooms = snap.docs.map((d) => d.data() as OnlineRoom);
      emit();
    },
    (err) => logFirestoreListenerError(err, OperationType.LIST, path)
  );

  return () => {
    unsub1();
    unsub2();
  };
}

export function subscribeOnlineRoom(
  roomCode: string,
  onUpdate: (room: OnlineRoom | null) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const path = `rooms/${roomCode}`;
  return onSnapshot(
    doc(db, 'rooms', roomCode),
    (snap) => {
      if (!snap.exists()) {
        onUpdate(null);
      } else {
        onUpdate(snap.data() as OnlineRoom);
      }
    },
    (err) => {
      logFirestoreListenerError(err, OperationType.GET, path);
      if (onError) onError(err);
    }
  );
}

export function subscribeRoomMessages(
  roomCode: string,
  onUpdate: (messages: RoomChatMessage[]) => void
): Unsubscribe {
  const path = `rooms/${roomCode}/messages`;
  const q = query(collection(db, path), orderBy('createdAt', 'asc'), limit(60));
  return onSnapshot(
    q,
    (snap) => {
      const list: RoomChatMessage[] = snap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<RoomChatMessage, 'id'>),
      }));
      onUpdate(list);
    },
    (err) => logFirestoreListenerError(err, OperationType.LIST, path)
  );
}

export async function sendRoomMessage(
  roomCode: string,
  user: User,
  text: string,
  kind: 'chat' | 'emoji' = 'chat'
): Promise<void> {
  const cleaned = text.trim().slice(0, 160);
  if (!cleaned) return;
  const path = `rooms/${roomCode}/messages`;
  try {
    await addDoc(collection(db, path), {
      senderUid: user.uid,
      senderName: sanitizeDisplayName(user.displayName),
      text: cleaned,
      kind,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}
