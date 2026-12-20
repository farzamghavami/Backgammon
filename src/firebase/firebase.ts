import { initializeApp } from 'firebase/app';
import {
  Auth,
  GoogleAuthProvider,
  User,
  browserLocalPersistence,
  browserPopupRedirectResolver,
  getAuth,
  inMemoryPersistence,
  indexedDBLocalPersistence,
  initializeAuth,
  onAuthStateChanged,
  signInWithPopup,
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
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import { createInitialMatchState } from '../game/engine';
import { MatchState, OnlineRoom, PlayerProfile, RoomChatMessage } from '../game/types';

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

export const db = createResilientFirestore();
export const auth = createResilientAuth();
const googleProvider = new GoogleAuthProvider();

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
  const errInfo: FirestoreErrorInfo = {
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
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

// Startup connectivity test (required by Firebase Integration guidelines)
async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
testConnection();

export function subscribeAuth(cb: (user: User | null) => void): Unsubscribe {
  return onAuthStateChanged(auth, cb);
}

export async function signInWithGoogle(): Promise<User> {
  const res = await signInWithPopup(auth, googleProvider);
  return res.user;
}

export async function signOutUser(): Promise<void> {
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

export async function ensurePlayerProfile(user: User): Promise<PlayerProfile> {
  const existingPromise = inFlightProfileEnsure.get(user.uid);
  if (existingPromise) {
    return existingPromise;
  }

  const run = (async (): Promise<PlayerProfile> => {
    const path = `profiles/${user.uid}`;
    const ref = doc(db, 'profiles', user.uid);

    let snap;
    try {
      snap = await getDoc(ref);
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, path);
    }

    if (snap.exists()) {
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
      return {
        ...newProfile,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
    } catch (error) {
      // If a concurrent tab/session just created the profile milliseconds earlier, read it back cleanly
      try {
        const retrySnap = await getDoc(ref);
        if (retrySnap.exists()) {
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
  won: boolean,
  bonusMultiplier: number = 1
): Promise<PlayerProfile | null> {
  const path = `profiles/${uid}`;
  const ref = doc(db, 'profiles', uid);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) return null;
    const cur = snap.data() as PlayerProfile;
    const baseDelta = won ? 20 + (bonusMultiplier - 1) * 8 : -16;
    const clampedDelta = Math.max(-50, Math.min(50, baseDelta));
    const nextRating = Math.max(100, Math.min(4000, cur.rating + clampedDelta));
    const nextWins = cur.wins + (won ? 1 : 0);
    const nextLosses = cur.losses + (won ? 0 : 1);
    const nextGames = nextWins + nextLosses;

    await updateDoc(ref, {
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
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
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

export async function createOnlineRoom(
  user: User,
  options: { isPublic: boolean; targetScore: number; useDoublingCube: boolean }
): Promise<string> {
  const roomCode = generateRoomCode();
  const path = `rooms/${roomCode}`;
  const initial = createInitialMatchState(options.targetScore, options.useDoublingCube, 'white');

  const roomDoc = {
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
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'rooms', roomCode), roomDoc);
    return roomCode;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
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
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      return { status: 'not_found', roomCode };
    }
    const data = snap.data() as OnlineRoom;
    if (data.whiteUid === user.uid || data.blackUid === user.uid) {
      return { status: 'rejoined', roomCode };
    }
    if (
      (data.lobbyState !== 'public_waiting' && data.lobbyState !== 'private_waiting') ||
      data.blackUid !== ''
    ) {
      return { status: 'full', roomCode };
    }

    const joinerName = sanitizeDisplayName(user.displayName);
    await updateDoc(ref, {
      blackUid: user.uid,
      blackName: joinerName,
      lobbyState: 'playing',
      lastActionNote: `${joinerName} به میز پیوست! نوبت مهره سفید است.`,
      updatedAt: serverTimestamp(),
    });
    return { status: 'joined', roomCode };
  } catch (error) {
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
  nextState: MatchState
): Promise<void> {
  const path = `rooms/${roomCode}`;
  const isFinished = nextState.phase === 'match_over';
  try {
    await updateDoc(doc(db, 'rooms', roomCode), {
      lobbyState: isFinished ? 'finished' : 'playing',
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
    });
  } catch (error) {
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
      if (onError) onError(err);
      handleFirestoreError(err, OperationType.LIST, path);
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
    (err) => handleFirestoreError(err, OperationType.LIST, path)
  );

  const unsub2 = onSnapshot(
    qBlack,
    (snap) => {
      blackRooms = snap.docs.map((d) => d.data() as OnlineRoom);
      emit();
    },
    (err) => handleFirestoreError(err, OperationType.LIST, path)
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
      if (onError) onError(err);
      handleFirestoreError(err, OperationType.GET, path);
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
    (err) => handleFirestoreError(err, OperationType.LIST, path)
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
