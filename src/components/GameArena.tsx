import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { User } from 'firebase/auth';
import {
  ArrowRight,
  Check,
  Copy,
  Flag,
  Hash,
  Maximize2,
  MessageSquare,
  RotateCcw,
  Share2,
  Trash2,
  Trophy,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useMobileLandscape } from '../hooks/useMobileLandscape';
import { SocketEventType, useRoomSocket } from '../hooks/useRoomSocket';
import { getRoomShareLink } from '../utils/platform';
import {
  cancelWaitingRoom,
  pushOnlineRoomState,
  recordMatchResultForMe,
  sendRoomMessage,
  subscribeOnlineRoom,
  subscribeRoomMessages,
} from '../firebase/firebase';
import {
  chooseAIMoveSequence,
  shouldAIAcceptDouble,
  shouldAIOfferDouble,
} from '../game/ai';
import {
  LegalTargetOption,
  calculatePipCount,
  canOfferDouble,
  commitTurnToOpponent,
  createInitialMatchState,
  executeStepsOnState,
  expandDice,
  getBarCount,
  getLegalMoveOptions,
  opponentOf,
  resolveRoundVictory,
  rollDicePair,
  startNextRound,
  toPersianDigits,
  undoLastStepInTurn,
} from '../game/engine';
import { soundEngine } from '../game/sound';
import {
  AIDifficulty,
  GameMode,
  MatchState,
  MoveOrigin,
  OnlineRoom,
  PlayerColor,
  RoomChatMessage,
} from '../game/types';
import { BackgammonBoard } from './BackgammonBoard';
import { DoublingCube } from './DiceAndCube';
import { RoomChatPanel } from './RoomChatPanel';

export const OFFLINE_SAVE_KEY = 'nard_shahane_offline_save_v1';

function buildMatchStateSignature(s: MatchState): string {
  return [
    s.points.join(','),
    s.barWhite,
    s.barBlack,
    s.borneOffWhite,
    s.borneOffBlack,
    s.turn,
    s.phase,
    s.dice.join(','),
    s.remainingDice.join(','),
    s.scoreWhite,
    s.scoreBlack,
    s.roundNumber,
    s.cubeValue,
    s.cubeOwner,
    s.doubleOfferedBy,
    s.matchWinner,
  ].join('|');
}

export interface OfflineSavedSession {
  mode: 'ai' | 'local';
  aiDifficulty: AIDifficulty;
  state: MatchState;
  savedAt: number;
}

interface GameArenaProps {
  mode: GameMode;
  aiDifficulty: AIDifficulty;
  targetScore: number;
  useDoublingCube: boolean;
  initialOfflineState?: MatchState | null;
  onlineRoomCode?: string | null;
  user: User | null;
  onExit: () => void;
}

export const GameArena: React.FC<GameArenaProps> = ({
  mode,
  aiDifficulty,
  targetScore,
  useDoublingCube,
  initialOfflineState = null,
  onlineRoomCode = null,
  user,
  onExit,
}) => {
  // Offline state
  const [offlineState, setOfflineState] = useState<MatchState>(() => {
    if (initialOfflineState) return initialOfflineState;
    return createInitialMatchState(targetScore, useDoublingCube, 'white');
  });

  // Online room synced state (Firestore metadata + WebSocket live board state)
  const [onlineRoom, setOnlineRoom] = useState<OnlineRoom | null>(null);
  const [liveOnlineState, setLiveOnlineState] = useState<MatchState | null>(null);
  const [onlineLoading, setOnlineLoading] = useState(mode === 'online');
  const [onlineError, setOnlineError] = useState<string | null>(null);
  const [messages, setMessages] = useState<RoomChatMessage[]>([]);
  const [copiedType, setCopiedType] = useState<'code' | 'link' | null>(null);
  const [waitingError, setWaitingError] = useState<string | null>(null);
  const [syncingMove, setSyncingMove] = useState(false);

  // Shared UI state
  const [selectedOrigin, setSelectedOrigin] = useState<MoveOrigin | null>(null);
  const [isRollingAnim, setIsRollingAnim] = useState(false);
  const [muted, setMuted] = useState(() => soundEngine.isMuted());
  const [showPointNumbers, setShowPointNumbers] = useState(true);
  const [confirmResign, setConfirmResign] = useState(false);
  const [landscapeChatOpen, setLandscapeChatOpen] = useState(false);
  const [lastSeenLandscapeChatCount, setLastSeenLandscapeChatCount] = useState(0);
  const { isPortraitPhone, isLandscapePhone, requestLandscapeMode } =
    useMobileLandscape();

  const aiTimersRef = useRef<number[]>([]);
  const diceAnimTimerRef = useRef<number | null>(null);
  const offlineSaveTimerRef = useRef<number | null>(null);
  const rollTimeoutRef = useRef<number | null>(null);
  const offlineStateRef = useRef<MatchState>(offlineState);
  const prevOnlineMsgCountRef = useRef<number>(0);
  const lastAppliedSigRef = useRef<string>('');
  const recordedMatchRef = useRef<string | null>(null);
  const liveOnlineStateRef = useRef<MatchState | null>(null);
  const lastLocalActionAtRef = useRef<number>(0);
  const lastRemoteWsAtRef = useRef<number>(0);
  const lastRemoteFirestoreAtRef = useRef<number>(0);
  const wsConnectedRef = useRef<boolean>(false);
  const pendingFirestoreQueueRef = useRef<
    { state: MatchState; isNextRound: boolean }[]
  >([]);
  const flushingFirestoreRef = useRef<boolean>(false);
  const roomFinishedPersistedRef = useRef<boolean>(false);

  useEffect(() => {
    liveOnlineStateRef.current = liveOnlineState;
  }, [liveOnlineState]);

  useEffect(() => {
    offlineStateRef.current = offlineState;
  }, [offlineState]);

  const flushOfflineSave = useCallback(() => {
    if (mode === 'online') return;
    if (offlineSaveTimerRef.current !== null) {
      window.clearTimeout(offlineSaveTimerRef.current);
      offlineSaveTimerRef.current = null;
    }
    const latest = offlineStateRef.current;
    try {
      if (latest.phase === 'match_over') {
        localStorage.removeItem(OFFLINE_SAVE_KEY);
      } else {
        const payload: OfflineSavedSession = {
          mode,
          aiDifficulty,
          state: { ...latest, turnUndoStack: [] },
          savedAt: Date.now(),
        };
        localStorage.setItem(OFFLINE_SAVE_KEY, JSON.stringify(payload));
      }
    } catch {
      // Ignore storage quota errors
    }
  }, [mode, aiDifficulty]);

  const clearAITimers = useCallback(() => {
    for (const t of aiTimersRef.current) {
      window.clearTimeout(t);
    }
    aiTimersRef.current = [];
  }, []);

  useEffect(() => {
    const handlePageHide = () => {
      flushOfflineSave();
    };
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('beforeunload', handlePageHide);
    return () => {
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('beforeunload', handlePageHide);
      clearAITimers();
      if (diceAnimTimerRef.current !== null) {
        window.clearTimeout(diceAnimTimerRef.current);
      }
      if (rollTimeoutRef.current !== null) {
        window.clearTimeout(rollTimeoutRef.current);
      }
      flushOfflineSave();
    };
  }, [clearAITimers, flushOfflineSave]);

  const handleExitArena = useCallback(() => {
    flushOfflineSave();
    onExit();
  }, [flushOfflineSave, onExit]);

  // Persist offline match state cleanly (debounced so localStorage I/O never stalls animations)
  useEffect(() => {
    if (mode === 'online') return;
    if (offlineSaveTimerRef.current !== null) {
      window.clearTimeout(offlineSaveTimerRef.current);
    }
    offlineSaveTimerRef.current = window.setTimeout(() => {
      offlineSaveTimerRef.current = null;
      flushOfflineSave();
    }, 350);
  }, [mode, aiDifficulty, offlineState, flushOfflineSave]);

  // Coalesced background Firestore persistence (preserves round/match milestones in order without dropping transitions)
  const persistOnlineStateToFirestore = useCallback(
    (nextState: MatchState, isNextRound: boolean = false) => {
      if (mode !== 'online' || !onlineRoomCode) return;
      if (roomFinishedPersistedRef.current) return;

      const queue = pendingFirestoreQueueRef.current;
      const isMilestone =
        isNextRound ||
        nextState.phase === 'round_over' ||
        nextState.phase === 'match_over';

      if (queue.length > 0 && !isMilestone) {
        const last = queue[queue.length - 1];
        const lastIsMilestone =
          last.isNextRound ||
          last.state.phase === 'round_over' ||
          last.state.phase === 'match_over';
        if (!lastIsMilestone && last.state.roundNumber === nextState.roundNumber) {
          queue[queue.length - 1] = { state: nextState, isNextRound: false };
        } else {
          queue.push({ state: nextState, isNextRound: false });
        }
      } else {
        queue.push({ state: nextState, isNextRound });
      }

      if (flushingFirestoreRef.current) return;
      flushingFirestoreRef.current = true;

      void (async () => {
        try {
          while (pendingFirestoreQueueRef.current.length > 0) {
            const toPersist = pendingFirestoreQueueRef.current.shift()!;
            if (roomFinishedPersistedRef.current) {
              pendingFirestoreQueueRef.current = [];
              break;
            }
            try {
              await pushOnlineRoomState(onlineRoomCode, toPersist.state, {
                isNextRound: toPersist.isNextRound,
              });
              if (toPersist.state.phase === 'match_over') {
                roomFinishedPersistedRef.current = true;
                pendingFirestoreQueueRef.current = [];
              }
            } catch {
              // Ignore transient network errors; live WebSocket keeps opponent synced
            }
          }
        } finally {
          flushingFirestoreRef.current = false;
        }
      })();
    },
    [mode, onlineRoomCode]
  );

  const triggerDiceAnim = useCallback(() => {
    if (diceAnimTimerRef.current !== null) {
      window.clearTimeout(diceAnimTimerRef.current);
      diceAnimTimerRef.current = null;
    }
    setIsRollingAnim(false);
    requestAnimationFrame(() => {
      setIsRollingAnim(true);
      diceAnimTimerRef.current = window.setTimeout(() => {
        diceAnimTimerRef.current = null;
        setIsRollingAnim(false);
      }, 360);
    });
  }, []);

  // Handle instantaneous live state pushed from opponent over WebSocket
  const handleRemoteSocketState = useCallback(
    (remoteState: MatchState, eventType: SocketEventType) => {
      const sig = buildMatchStateSignature(remoteState);
      lastRemoteWsAtRef.current = Date.now();
      lastAppliedSigRef.current = sig;
      setSelectedOrigin(null);
      setLiveOnlineState(remoteState);

      if (eventType === 'roll') {
        soundEngine.playDiceRoll();
        triggerDiceAnim();
      } else if (eventType === 'hit') {
        soundEngine.playCheckerHit();
      } else if (eventType === 'bear_off') {
        soundEngine.playBearOff();
      } else if (
        eventType === 'double_offer' ||
        eventType === 'double_accept'
      ) {
        soundEngine.playDoubleCube();
      } else if (
        eventType === 'round_over' ||
        eventType === 'match_over' ||
        eventType === 'double_drop' ||
        eventType === 'resign'
      ) {
        soundEngine.playWin();
      } else if (eventType === 'move' || eventType === 'undo') {
        soundEngine.playCheckerMove();
      }
    },
    [triggerDiceAnim]
  );

  // Handle server-authoritative dice roll acknowledgment for active player
  const handleServerRollAck = useCallback(
    (rolledState: MatchState) => {
      if (rollTimeoutRef.current !== null) {
        window.clearTimeout(rollTimeoutRef.current);
        rollTimeoutRef.current = null;
      }
      setSyncingMove(false);
      const sig = buildMatchStateSignature(rolledState);
      lastLocalActionAtRef.current = Date.now();
      lastRemoteWsAtRef.current = Date.now();
      lastAppliedSigRef.current = sig;
      setSelectedOrigin(null);
      setLiveOnlineState(rolledState);
      soundEngine.playDiceRoll();
      triggerDiceAnim();
      persistOnlineStateToFirestore(rolledState);
    },
    [triggerDiceAnim, persistOnlineStateToFirestore]
  );

  // Handle authoritative server sync on WebSocket join / reconnect / reject
  const handleServerSocketSync = useCallback(
    (serverState: MatchState, _seq: number, isReject: boolean) => {
      if (rollTimeoutRef.current !== null) {
        window.clearTimeout(rollTimeoutRef.current);
        rollTimeoutRef.current = null;
      }
      setSyncingMove(false);
      const local = liveOnlineStateRef.current;
      const msSinceLocal = Date.now() - lastLocalActionAtRef.current;
      const msSinceFirestore = Date.now() - lastRemoteFirestoreAtRef.current;

      if (isReject) {
        const sig = buildMatchStateSignature(serverState);
        lastRemoteWsAtRef.current = Date.now();
        lastAppliedSigRef.current = sig;
        setSelectedOrigin(null);
        setLiveOnlineState(serverState);
        return;
      }

      // Never revert an active optimistic local roll/move or recent Firestore progress
      if (local && (msSinceLocal < 2500 || msSinceFirestore < 5000)) {
        return;
      }

      const localScore = local ? local.scoreWhite + local.scoreBlack : 0;
      const serverScore = serverState.scoreWhite + serverState.scoreBlack;
      const localIsAhead =
        Boolean(local) &&
        (local!.roundNumber > serverState.roundNumber ||
          localScore > serverScore ||
          (local!.phase === 'match_over' && serverState.phase !== 'match_over'));
      if (localIsAhead) {
        return;
      }

      const sig = buildMatchStateSignature(serverState);
      if (
        !local ||
        serverState.roundNumber > local.roundNumber ||
        serverScore > localScore ||
        serverState.phase === 'match_over' ||
        sig !== lastAppliedSigRef.current
      ) {
        lastRemoteWsAtRef.current = Date.now();
        lastAppliedSigRef.current = sig;
        setLiveOnlineState(serverState);
      }
    },
    []
  );

  // Live WebSocket chat relay (deduplicated with Firestore messages)
  const handleLiveSocketChat = useCallback((incoming: RoomChatMessage) => {
    setMessages((prev) => {
      if (
        prev.some(
          (m) =>
            m.id === incoming.id ||
            (m.senderUid === incoming.senderUid &&
              m.text === incoming.text &&
              Math.abs(
                (typeof m.createdAt === 'number' ? m.createdAt : Date.now()) -
                  Date.now()
              ) < 4000)
        )
      ) {
        return prev;
      }
      soundEngine.playChatPop();
      return [...prev, incoming];
    });
  }, []);

  // Connect WebSocket as soon as both players are seated and playing
  const {
    connected: wsConnected,
    onlineUids,
    sendRollRequest,
    sendStateUpdate,
    sendLiveChat,
  } = useRoomSocket({
    enabled:
      mode === 'online' &&
      Boolean(onlineRoomCode) &&
      Boolean(user) &&
      onlineRoom?.lobbyState === 'playing',
    roomCode: onlineRoomCode,
    user,
    roomMeta: onlineRoom,
    currentState: liveOnlineState,
    onRemoteState: handleRemoteSocketState,
    onServerRoll: handleServerRollAck,
    onServerSync: handleServerSocketSync,
    onLiveChat: handleLiveSocketChat,
  });

  useEffect(() => {
    wsConnectedRef.current = wsConnected;
    if (!wsConnected) {
      setSyncingMove(false);
    }
  }, [wsConnected]);

  useEffect(() => {
    if (landscapeChatOpen) {
      setLastSeenLandscapeChatCount(messages.length);
    }
  }, [landscapeChatOpen, messages.length]);

  // Subscribe to online room (Firestore metadata + multi-instance live fallback sync) & messages
  useEffect(() => {
    if (mode !== 'online' || !onlineRoomCode) return;
    setOnlineLoading(true);
    setOnlineError(null);
    roomFinishedPersistedRef.current = false;

    const unsubRoom = subscribeOnlineRoom(
      onlineRoomCode,
      (room) => {
        setOnlineLoading(false);
        if (!room) {
          setOnlineRoom(null);
          setLiveOnlineState(null);
          setOnlineError('این اتاق حذف شده یا دیگر وجود ندارد.');
          return;
        }
        setOnlineRoom(room);
        if (room.lobbyState === 'finished') {
          roomFinishedPersistedRef.current = true;
        }

        const firestoreMatchState: MatchState = {
          ...room,
          turnUndoStack: [],
          lastMoveHighlight: null,
        };
        const incomingSig = buildMatchStateSignature(firestoreMatchState);

        const currentLive = liveOnlineStateRef.current;
        if (!currentLive) {
          lastAppliedSigRef.current = incomingSig;
          setLiveOnlineState(firestoreMatchState);
          return;
        }

        // Exact duplicate of state already shown via WebSocket or local move -> skip cleanly
        if (incomingSig === lastAppliedSigRef.current) {
          return;
        }

        const now = Date.now();
        const msSinceLocalAction = now - lastLocalActionAtRef.current;
        const msSinceRemoteWs = now - lastRemoteWsAtRef.current;
        const localWriteInFlight =
          flushingFirestoreRef.current || pendingFirestoreQueueRef.current.length > 0;

        // Guard 1: Never let a lagging echo of our OWN in-flight write roll back our current clicks
        const myRole: PlayerColor | null =
          user?.uid === room.whiteUid
            ? 'white'
            : user?.uid === room.blackUid
            ? 'black'
            : null;
        if (
          (localWriteInFlight || msSinceLocalAction < 1800) &&
          currentLive.turn === myRole &&
          room.turn === myRole &&
          room.roundNumber === currentLive.roundNumber
        ) {
          return;
        }

        // Guard 2: If WebSocket just delivered a newer opponent move within 1.2s, don't jump backward to an older Firestore echo
        if (
          msSinceRemoteWs < 1200 &&
          room.turn === currentLive.turn &&
          room.phase === currentLive.phase &&
          room.roundNumber === currentLive.roundNumber &&
          room.remainingDice.length > currentLive.remainingDice.length
        ) {
          return;
        }

        // Apply Firestore update (guarantees live delivery across devices & multiple Cloud Run instances!)
        if (room.phase === 'moving' && room.remainingDice.length >= 2 && currentLive.phase === 'rolling') {
          soundEngine.playDiceRoll();
          triggerDiceAnim();
        } else if (room.phase === 'double_offered' && currentLive.phase !== 'double_offered') {
          soundEngine.playDoubleCube();
        } else if (
          (room.phase === 'round_over' || room.phase === 'match_over') &&
          currentLive.phase !== room.phase
        ) {
          soundEngine.playWin();
        } else if (room.turn === currentLive.turn && room.phase === 'moving') {
          soundEngine.playCheckerMove();
        }

        lastRemoteFirestoreAtRef.current = Date.now();
        lastAppliedSigRef.current = incomingSig;
        setSelectedOrigin(null);
        setLiveOnlineState(firestoreMatchState);
      },
      () => {
        setOnlineLoading(false);
        setOnlineError('خطا در اتصال به اتاق آنلاین.');
      }
    );

    const unsubMsgs = subscribeRoomMessages(onlineRoomCode, (msgs) => {
      if (
        prevOnlineMsgCountRef.current > 0 &&
        msgs.length > prevOnlineMsgCountRef.current
      ) {
        const last = msgs[msgs.length - 1];
        if (last.senderUid !== user?.uid && !wsConnectedRef.current) {
          soundEngine.playChatPop();
        }
      }
      prevOnlineMsgCountRef.current = msgs.length;
      setMessages(msgs);
    });

    return () => {
      unsubRoom();
      unsubMsgs();
    };
  }, [mode, onlineRoomCode, user?.uid, triggerDiceAnim]);

  // Determine player's color in Online mode
  const myOnlineColor: PlayerColor | null = useMemo(() => {
    if (mode !== 'online' || !onlineRoom || !user) return null;
    if (onlineRoom.whiteUid === user.uid) return 'white';
    if (onlineRoom.blackUid === user.uid) return 'black';
    return null;
  }, [mode, onlineRoom, user]);

  // Record online match result to player's own leaderboard profile once when match finishes
  useEffect(() => {
    const resolvedState = liveOnlineState || onlineRoom;
    if (
      mode !== 'online' ||
      !onlineRoom ||
      !resolvedState ||
      !user ||
      !myOnlineColor ||
      onlineRoom.lobbyState !== 'finished' ||
      resolvedState.phase !== 'match_over' ||
      resolvedState.matchWinner === 'none'
    ) {
      return;
    }
    if (recordedMatchRef.current === onlineRoom.roomCode) return;
    recordedMatchRef.current = onlineRoom.roomCode;

    recordMatchResultForMe(user.uid, onlineRoom.roomCode).catch(() => {});
  }, [mode, onlineRoom, liveOnlineState, user, myOnlineColor]);

  // Unified active match state (WebSocket live state overrides Firestore metadata cleanly)
  const activeState: MatchState = useMemo(() => {
    if (mode === 'online') {
      if (liveOnlineState) return liveOnlineState;
      if (onlineRoom) {
        return {
          ...onlineRoom,
          turnUndoStack: [],
          lastMoveHighlight: null,
        };
      }
    }
    return offlineState;
  }, [mode, liveOnlineState, onlineRoom, offlineState]);

  const isWaitingOnline =
    mode === 'online' &&
    onlineRoom &&
    (onlineRoom.lobbyState === 'public_waiting' ||
      onlineRoom.lobbyState === 'private_waiting');

  const whiteLabel =
    mode === 'online'
      ? onlineRoom?.whiteName || 'بازیکن سفید'
      : mode === 'ai'
      ? 'شما (سفید)'
      : 'بازیکن ۱ (سفید)';

  const blackLabel =
    mode === 'online'
      ? onlineRoom?.blackName || 'در انتظار حریف'
      : mode === 'ai'
      ? aiDifficulty === 'hard'
        ? 'هوش مصنوعی (استاد)'
        : aiDifficulty === 'medium'
        ? 'هوش مصنوعی (متوسط)'
        : 'هوش مصنوعی (آسان)'
      : 'بازیکن ۲ (سیاه)';

  const isMyTurn = useMemo(() => {
    if (mode === 'local') return true;
    if (mode === 'ai') return activeState.turn === 'white';
    if (mode === 'online') {
      if (!onlineRoom || onlineRoom.lobbyState !== 'playing' || !myOnlineColor) {
        return false;
      }
      if (activeState.phase === 'double_offered') {
        // Responder is the player who did NOT offer the double
        return activeState.doubleOfferedBy !== myOnlineColor;
      }
      return activeState.turn === myOnlineColor;
    }
    return false;
  }, [mode, activeState.turn, activeState.phase, activeState.doubleOfferedBy, onlineRoom, myOnlineColor]);

  const canInteractBoard =
    isMyTurn && activeState.phase === 'moving' && !syncingMove;

  // Legal moves computation for current active state
  const legalMoveInfo = useMemo(() => {
    if (activeState.phase !== 'moving' || activeState.remainingDice.length === 0) {
      return {
        validOrigins: new Set<MoveOrigin>(),
        byOrigin: new Map<MoveOrigin, LegalTargetOption[]>(),
        hasAnyLegalMove: false,
      };
    }
    return getLegalMoveOptions(
      activeState,
      activeState.turn,
      activeState.remainingDice
    );
  }, [activeState]);

  // Auto-select 'bar' whenever the active human player must re-enter from bar
  useEffect(() => {
    if (
      canInteractBoard &&
      getBarCount(activeState, activeState.turn) > 0 &&
      legalMoveInfo.validOrigins.has('bar')
    ) {
      setSelectedOrigin('bar');
    } else if (
      selectedOrigin !== null &&
      !legalMoveInfo.validOrigins.has(selectedOrigin)
    ) {
      setSelectedOrigin(null);
    }
  }, [canInteractBoard, activeState, legalMoveInfo.validOrigins, selectedOrigin]);

  const legalTargetsForSelected = useMemo(() => {
    if (selectedOrigin === null) return [];
    return legalMoveInfo.byOrigin.get(selectedOrigin) || [];
  }, [selectedOrigin, legalMoveInfo.byOrigin]);

  // Optimistic local state update + live WebSocket broadcast + coalesced Firestore persistence
  const applyNewState = useCallback(
    (
      next: MatchState,
      eventType: SocketEventType,
      persistToFirestore: boolean = true
    ) => {
      if (mode === 'online') {
        lastLocalActionAtRef.current = Date.now();
        lastAppliedSigRef.current = buildMatchStateSignature(next);
        setLiveOnlineState(next);
        sendStateUpdate(next, eventType);
        if (persistToFirestore) {
          persistOnlineStateToFirestore(next, eventType === 'next_round');
        }
      } else {
        setOfflineState(next);
      }
    },
    [mode, sendStateUpdate, persistOnlineStateToFirestore]
  );

  // Action: Roll Dice (Server-authoritative when connected over WebSocket, with mobile fallback)
  const executeLocalRoll = useCallback(
    (baseState: MatchState) => {
      const rolled = rollDicePair();
      const expanded = expandDice(rolled);
      soundEngine.playDiceRoll();
      triggerDiceAnim();

      const legalCheck = getLegalMoveOptions(baseState, baseState.turn, expanded);
      const curName = baseState.turn === 'white' ? whiteLabel : blackLabel;

      if (!legalCheck.hasAnyLegalMove) {
        const blockedNote = `${curName} تاس ${toPersianDigits(rolled[0])} و ${toPersianDigits(rolled[1])} آورد اما حرکت مجازی ندارد؛ نوبت به حریف می‌رسد.`;
        const nextTurn = opponentOf(baseState.turn);
        const passedState: MatchState = {
          ...baseState,
          turn: nextTurn,
          phase: 'rolling',
          dice: rolled,
          remainingDice: [],
          turnUndoStack: [],
          lastMoveHighlight: null,
          lastActionNote: blockedNote,
        };
        applyNewState(passedState, 'roll', true);
        return;
      }

      const movingState: MatchState = {
        ...baseState,
        phase: 'moving',
        dice: rolled,
        remainingDice: expanded,
        turnUndoStack: [],
        lastMoveHighlight: null,
        lastActionNote: `${curName} تاس ${toPersianDigits(rolled[0])} و ${toPersianDigits(rolled[1])} آورد.`,
      };

      applyNewState(movingState, 'roll', true);
    },
    [whiteLabel, blackLabel, applyNewState, triggerDiceAnim]
  );

  const handleRollDice = useCallback(() => {
    if (!isMyTurn || activeState.phase !== 'rolling' || syncingMove) {
      return;
    }

    if (mode === 'online' && wsConnected && sendRollRequest()) {
      setSyncingMove(true);
      const snapshotBeforeRoll = activeState;
      if (rollTimeoutRef.current !== null) {
        window.clearTimeout(rollTimeoutRef.current);
      }
      rollTimeoutRef.current = window.setTimeout(() => {
        rollTimeoutRef.current = null;
        setSyncingMove(false);
        const latest = liveOnlineStateRef.current || snapshotBeforeRoll;
        if (latest.phase === 'rolling' && latest.turn === snapshotBeforeRoll.turn) {
          executeLocalRoll(latest);
        }
      }, 3500);
      return;
    }

    executeLocalRoll(activeState);
  }, [
    isMyTurn,
    activeState,
    syncingMove,
    mode,
    wsConnected,
    sendRollRequest,
    executeLocalRoll,
  ]);

  // Action: Execute Move Option (Broadcasts EVERY checker move LIVE via WebSocket + Firestore!)
  const handleExecuteOption = useCallback(
    (option: LegalTargetOption) => {
      if (!canInteractBoard) return;

      const curName = activeState.turn === 'white' ? whiteLabel : blackLabel;
      const { nextState, anyHit, anyBearOff, handWon } = executeStepsOnState(
        activeState,
        option.steps,
        curName
      );

      if (handWon) {
        soundEngine.playWin();
      } else if (anyHit) {
        soundEngine.playCheckerHit();
      } else if (anyBearOff) {
        soundEngine.playBearOff();
      } else {
        soundEngine.playCheckerMove();
      }

      setSelectedOrigin(null);

      const eventType: SocketEventType = handWon
        ? nextState.phase === 'match_over'
          ? 'match_over'
          : 'round_over'
        : anyHit
        ? 'hit'
        : anyBearOff
        ? 'bear_off'
        : 'move';

      // Broadcast THIS checker movement LIVE immediately so the opponent watches every step!
      applyNewState(nextState, eventType, true);
    },
    [canInteractBoard, activeState, whiteLabel, blackLabel, applyNewState]
  );

  // Action: Quick Move on Double-Click
  const handleQuickMoveFromOrigin = useCallback(
    (origin: MoveOrigin) => {
      const options = legalMoveInfo.byOrigin.get(origin);
      if (!options || options.length === 0) return;
      const singleSteps = options.filter((o) => !o.isCombined);
      const candidates = singleSteps.length > 0 ? singleSteps : options;
      const sorted = [...candidates].sort((a, b) => {
        if (a.to === 'off' && b.to !== 'off') return -1;
        if (b.to === 'off' && a.to !== 'off') return 1;
        return b.steps[0].die - a.steps[0].die;
      });
      handleExecuteOption(sorted[0]);
    },
    [legalMoveInfo.byOrigin, handleExecuteOption]
  );

  // Action: Undo Move in Current Turn (broadcasts live via WebSocket + Firestore)
  const handleUndo = useCallback(() => {
    if (!canInteractBoard) return;
    if (!activeState.turnUndoStack || activeState.turnUndoStack.length === 0) return;
    soundEngine.playCheckerMove();
    const reverted = undoLastStepInTurn(activeState);
    setSelectedOrigin(null);
    applyNewState(reverted, 'undo', true);
  }, [canInteractBoard, activeState, applyNewState]);

  // Action: Confirm Completed Turn & Hand Dice to Opponent
  const handleCommitTurn = useCallback(() => {
    if (!canInteractBoard || legalMoveInfo.hasAnyLegalMove) return;
    const committed = commitTurnToOpponent(activeState);
    setSelectedOrigin(null);
    applyNewState(committed, 'turn_end', true);
  }, [canInteractBoard, legalMoveInfo.hasAnyLegalMove, activeState, applyNewState]);

  // Action: Offer Doubling Cube
  const handleOfferDouble = useCallback(() => {
    if (!isMyTurn || !canOfferDouble(activeState, activeState.turn) || syncingMove) {
      return;
    }
    soundEngine.playDoubleCube();
    const curName = activeState.turn === 'white' ? whiteLabel : blackLabel;
    const next: MatchState = {
      ...activeState,
      phase: 'double_offered',
      doubleOfferedBy: activeState.turn,
      lastActionNote: `${curName} پیشنهاد دابل (×${toPersianDigits(activeState.cubeValue * 2)}) داد!`,
    };
    applyNewState(next, 'double_offer', true);
  }, [isMyTurn, activeState, syncingMove, whiteLabel, blackLabel, applyNewState]);

  // Action: Respond to Doubling Cube
  const handleRespondDouble = useCallback(
    (accept: boolean) => {
      if (activeState.phase !== 'double_offered' || activeState.doubleOfferedBy === 'none') {
        return;
      }
      const offerer = activeState.doubleOfferedBy;
      const responder = opponentOf(offerer);
      if (mode === 'online' && myOnlineColor !== responder) return;
      if (mode === 'ai' && responder !== 'white') return;

      const responderName = responder === 'white' ? whiteLabel : blackLabel;
      const offererName = offerer === 'white' ? whiteLabel : blackLabel;

      if (accept) {
        soundEngine.playDoubleCube();
        const next: MatchState = {
          ...activeState,
          cubeValue: activeState.cubeValue * 2,
          cubeOwner: responder,
          phase: 'rolling',
          doubleOfferedBy: 'none',
          lastActionNote: `${responderName} دابل را پذیرفت! مکعب اکنون روی ${toPersianDigits(activeState.cubeValue * 2)} است.`,
        };
        applyNewState(next, 'double_accept', true);
      } else {
        soundEngine.playWin();
        const next = resolveRoundVictory(
          activeState,
          offerer,
          activeState.cubeValue,
          'drop',
          `${responderName} از پذیرش دابل انصراف داد؛ ${offererName} +${toPersianDigits(activeState.cubeValue)} امتیاز گرفت.`
        );
        applyNewState(next, 'double_drop', true);
      }
    },
    [activeState, mode, myOnlineColor, whiteLabel, blackLabel, applyNewState]
  );

  // Action: Resign current hand
  const handleResignHand = useCallback(() => {
    if (activeState.phase === 'round_over' || activeState.phase === 'match_over') return;
    clearAITimers();
    const loser: PlayerColor =
      mode === 'online' && myOnlineColor
        ? myOnlineColor
        : mode === 'ai'
        ? 'white'
        : activeState.turn;
    const winner = opponentOf(loser);
    const loserName = loser === 'white' ? whiteLabel : blackLabel;
    const winnerName = winner === 'white' ? whiteLabel : blackLabel;

    soundEngine.playWin();
    const next = resolveRoundVictory(
      activeState,
      winner,
      activeState.cubeValue,
      'resign',
      `${loserName} این دست را واگذار کرد؛ ${winnerName} +${toPersianDigits(activeState.cubeValue)} امتیاز گرفت.`
    );
    setSelectedOrigin(null);
    setConfirmResign(false);
    applyNewState(next, 'resign', true);
  }, [activeState, mode, myOnlineColor, whiteLabel, blackLabel, applyNewState, clearAITimers]);

  // Action: Resign entire match immediately
  const handleResignMatch = useCallback(() => {
    if (activeState.phase === 'match_over') return;
    clearAITimers();
    const loser: PlayerColor =
      mode === 'online' && myOnlineColor
        ? myOnlineColor
        : mode === 'ai'
        ? 'white'
        : activeState.turn;
    const winner = opponentOf(loser);
    const loserName = loser === 'white' ? whiteLabel : blackLabel;
    const winnerName = winner === 'white' ? whiteLabel : blackLabel;
    const winnerScore = winner === 'white' ? activeState.scoreWhite : activeState.scoreBlack;
    const pointsNeeded = Math.max(
      activeState.cubeValue,
      activeState.targetScore - winnerScore
    );

    soundEngine.playWin();
    const next = resolveRoundVictory(
      activeState,
      winner,
      pointsNeeded,
      'resign',
      `${loserName} تسلیم شد؛ ${winnerName} برنده مسابقه اعلام شد.`
    );
    setSelectedOrigin(null);
    setConfirmResign(false);
    applyNewState(next, 'resign', true);
  }, [activeState, mode, myOnlineColor, whiteLabel, blackLabel, applyNewState, clearAITimers]);

  // Action: Next Round or Restart Offline Match
  const handleNextRound = useCallback(() => {
    if (activeState.phase !== 'round_over') return;
    const next = startNextRound(activeState);
    setSelectedOrigin(null);
    applyNewState(next, 'next_round', true);
  }, [activeState, applyNewState]);

  const handleSendRoomChat = useCallback(
    async (txt: string, kind: 'chat' | 'emoji') => {
      if (!onlineRoom || !user) return;
      const clientMsgId = `msg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      // Instant WebSocket delivery + persistent Firestore archive
      sendLiveChat(txt, kind, clientMsgId);
      await sendRoomMessage(onlineRoom.roomCode, user, txt, kind);
    },
    [onlineRoom, user, sendLiveChat]
  );

  const handleRestartOffline = () => {
    clearAITimers();
    setSelectedOrigin(null);
    setOfflineState(createInitialMatchState(targetScore, useDoublingCube, 'white'));
  };

  // Keyboard shortcuts: Space = Roll, Enter = Confirm Turn, Z = Undo, Escape = Close modal
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (confirmResign) {
        if (e.key === 'Escape') {
          setConfirmResign(false);
        }
        return;
      }
      if (landscapeChatOpen) {
        if (e.key === 'Escape') {
          setLandscapeChatOpen(false);
        }
        return;
      }
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.code === 'Space' && isMyTurn && activeState.phase === 'rolling') {
        e.preventDefault();
        handleRollDice();
      } else if (
        e.key === 'Enter' &&
        canInteractBoard &&
        !legalMoveInfo.hasAnyLegalMove
      ) {
        e.preventDefault();
        handleCommitTurn();
      } else if (
        (e.key === 'z' || e.key === 'Z') &&
        canInteractBoard &&
        (activeState.turnUndoStack?.length || 0) > 0
      ) {
        e.preventDefault();
        handleUndo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    confirmResign,
    landscapeChatOpen,
    isMyTurn,
    activeState.phase,
    activeState.turnUndoStack,
    canInteractBoard,
    legalMoveInfo.hasAnyLegalMove,
    handleRollDice,
    handleCommitTurn,
    handleUndo,
  ]);

  // ---------------------------------------------------------------------------
  // AI Automated Turn Orchestrator (Offline vs AI mode)
  // ---------------------------------------------------------------------------
  useEffect(() => {
    if (mode !== 'ai') return;
    clearAITimers();

    // 1) AI responds to human double offer
    if (
      offlineState.phase === 'double_offered' &&
      offlineState.doubleOfferedBy === 'white'
    ) {
      const t = window.setTimeout(() => {
        const accept = shouldAIAcceptDouble(offlineState, 'black', aiDifficulty);
        if (accept) {
          soundEngine.playDoubleCube();
          setOfflineState((prev) => ({
            ...prev,
            cubeValue: prev.cubeValue * 2,
            cubeOwner: 'black',
            phase: 'rolling',
            doubleOfferedBy: 'none',
            lastActionNote: `هوش مصنوعی دابل را پذیرفت! مکعب روی ${toPersianDigits(prev.cubeValue * 2)} رفت.`,
          }));
        } else {
          soundEngine.playWin();
          setOfflineState((prev) =>
            resolveRoundVictory(
              prev,
              'white',
              prev.cubeValue,
              'drop',
              `هوش مصنوعی انصراف داد؛ شما +${toPersianDigits(prev.cubeValue)} امتیاز گرفتید.`
            )
          );
        }
      }, 460);
      aiTimersRef.current.push(t);
      return;
    }

    // 2) AI rolling turn
    if (offlineState.turn === 'black' && offlineState.phase === 'rolling') {
      const t = window.setTimeout(() => {
        // Check if AI wants to offer a double first
        if (
          canOfferDouble(offlineState, 'black') &&
          shouldAIOfferDouble(offlineState, 'black', aiDifficulty)
        ) {
          soundEngine.playDoubleCube();
          setOfflineState((prev) => ({
            ...prev,
            phase: 'double_offered',
            doubleOfferedBy: 'black',
            lastActionNote: `هوش مصنوعی پیشنهاد دابل (×${toPersianDigits(prev.cubeValue * 2)}) داد!`,
          }));
          return;
        }

        // Otherwise roll dice
        const rolled = rollDicePair();
        const expanded = expandDice(rolled);
        soundEngine.playDiceRoll();
        triggerDiceAnim();

        const legalCheck = getLegalMoveOptions(offlineState, 'black', expanded);
        if (!legalCheck.hasAnyLegalMove) {
          setOfflineState((prev) => ({
            ...prev,
            turn: 'white',
            phase: 'rolling',
            dice: rolled,
            remainingDice: [],
            lastActionNote: `هوش مصنوعی تاس ${toPersianDigits(rolled[0])} و ${toPersianDigits(rolled[1])} آورد اما حرکتی ندارد؛ نوبت شماست.`,
          }));
          return;
        }

        setOfflineState((prev) => ({
          ...prev,
          phase: 'moving',
          dice: rolled,
          remainingDice: expanded,
          lastActionNote: `هوش مصنوعی تاس ${toPersianDigits(rolled[0])} و ${toPersianDigits(rolled[1])} آورد...`,
        }));
      }, 360);
      aiTimersRef.current.push(t);
      return;
    }

    // 3) AI moving turn — compute AFTER dice tumble completes so dice animation never drops frames
    if (offlineState.turn === 'black' && offlineState.phase === 'moving') {
      const thinkTimer = window.setTimeout(() => {
        const chosenMoves = chooseAIMoveSequence(
          offlineState,
          'black',
          offlineState.remainingDice,
          aiDifficulty
        );

        if (chosenMoves.length === 0) {
          const t = window.setTimeout(() => {
            setOfflineState((prev) => commitTurnToOpponent(prev));
          }, 220);
          aiTimersRef.current.push(t);
          return;
        }

        let curSnapshot = offlineState;
        chosenMoves.forEach((mv, idx) => {
          const delay = idx * 380;
          const t = window.setTimeout(() => {
            const { nextState, anyHit, anyBearOff, handWon } = executeStepsOnState(
              curSnapshot,
              [mv],
              blackLabel
            );
            curSnapshot = nextState;

            if (handWon) soundEngine.playWin();
            else if (anyHit) soundEngine.playCheckerHit();
            else if (anyBearOff) soundEngine.playBearOff();
            else soundEngine.playCheckerMove();

            setOfflineState(nextState);

            if (!handWon && idx === chosenMoves.length - 1) {
              const finishTimer = window.setTimeout(() => {
                setOfflineState((prev) =>
                  prev.turn === 'black' && prev.phase === 'moving'
                    ? commitTurnToOpponent(prev)
                    : prev
                );
              }, 260);
              aiTimersRef.current.push(finishTimer);
            }
          }, delay);
          aiTimersRef.current.push(t);
        });
      }, 310);
      aiTimersRef.current.push(thinkTimer);
    }
  }, [
    mode,
    offlineState.turn,
    offlineState.phase,
    offlineState.dice,
    offlineState.doubleOfferedBy,
    aiDifficulty,
    blackLabel,
    clearAITimers,
  ]);

  // Online Waiting Room View
  if (mode === 'online' && onlineLoading) {
    return (
      <div className="max-w-4xl mx-auto py-16 px-4 text-center text-[#C8B9A4]">
        در حال اتصال به میز آنلاین...
      </div>
    );
  }

  if (mode === 'online' && (onlineError || !onlineRoom)) {
    return (
      <div className="max-w-md mx-auto py-14 px-4">
        <div className="bg-[#221812] border border-[#C99A49]/30 rounded-2xl p-8 text-center space-y-5">
          <h2 className="text-2xl font-display text-[#E6C78A]">اتاق در دسترس نیست</h2>
          <p className="text-sm text-[#D8CBB8]">
            {onlineError || 'این اتاق پیدا نشد.'}
          </p>
          <button
            type="button"
            onClick={onExit}
            className="px-5 py-2.5 rounded-xl bg-[#C99A49] text-[#18110C] font-semibold text-sm hover:bg-[#D7B068] transition-colors cursor-pointer"
          >
            بازگشت به لابی
          </button>
        </div>
      </div>
    );
  }

  if (isWaitingOnline && onlineRoom) {
    const shareLink = getRoomShareLink(onlineRoom.roomCode);
    const copyText = (val: string, kind: 'code' | 'link') => {
      navigator.clipboard?.writeText(val).catch(() => {});
      setCopiedType(kind);
      window.setTimeout(() => setCopiedType(null), 2000);
    };

    return (
      <div className="max-w-lg mx-auto py-12 px-4">
        <div className="bg-[#221812] border border-[#C99A49]/35 rounded-2xl p-8 text-center space-y-6 shadow-2xl">
          <div className="space-y-2">
            <h1 className="text-3xl font-display text-[#E6C78A]">
              در انتظار پیوستن حریف
            </h1>
            <p className="text-sm text-[#C8B9A4]">
              {onlineRoom.isPublic
                ? 'میز شما در لابی عمومی نمایش داده می‌شود؛ همچنین می‌توانید کد زیر را برای دوستتان بفرستید.'
                : shareLink
                  ? 'کد یا لینک دعوت زیر را برای دوستتان بفرستید تا به محض ورود، بازی آغاز شود.'
                  : 'کد دعوت زیر را برای دوستتان بفرستید تا به محض ورود، بازی آغاز شود.'}
            </p>
          </div>

          <div className="bg-[#18110C] border border-[#C99A49]/40 rounded-2xl p-5 space-y-3">
            <span className="text-xs text-[#A89882] block">کد دعوت اتاق</span>
            <div
              dir="ltr"
              className="font-mono text-3xl sm:text-4xl font-bold tracking-[0.28em] text-[#FAF5EC]"
            >
              {onlineRoom.roomCode}
            </div>
            <div className="flex items-center justify-center gap-2 pt-2">
              <button
                type="button"
                onClick={() => copyText(onlineRoom.roomCode, 'code')}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#C99A49] text-[#18110C] text-xs font-bold hover:bg-[#D7B068] transition-colors cursor-pointer"
              >
                {copiedType === 'code' ? (
                  <Check className="w-4 h-4" />
                ) : (
                  <Copy className="w-4 h-4" />
                )}
                <span>{copiedType === 'code' ? 'کد کپی شد' : 'کپی کد دعوت'}</span>
              </button>
              {shareLink && (
                <button
                  type="button"
                  onClick={() => copyText(shareLink, 'link')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#2E2018] border border-[#C99A49]/35 text-[#E6C78A] text-xs font-semibold hover:bg-[#3B281E] transition-colors cursor-pointer"
                >
                  {copiedType === 'link' ? (
                    <Check className="w-4 h-4" />
                  ) : (
                    <Share2 className="w-4 h-4" />
                  )}
                  <span>{copiedType === 'link' ? 'لینک کپی شد' : 'کپی لینک مستقیم'}</span>
                </button>
              )}
            </div>
          </div>

          <div className="text-xs text-[#B8A894] flex items-center justify-center gap-2 tabular-nums-fa">
            <span>مسابقه {toPersianDigits(onlineRoom.targetScore)} دستی</span>
            <span aria-hidden="true">·</span>
            <span>{onlineRoom.useDoublingCube ? 'با مکعب دابل' : 'بدون دابل'}</span>
          </div>

          <div className="flex items-center justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={handleExitArena}
              className="px-4 py-2.5 rounded-xl bg-[#2A1E17] text-[#D8CBB8] text-xs font-medium hover:bg-[#3A281E] transition-colors cursor-pointer"
            >
              بازگشت به لابی
            </button>
            {user && onlineRoom.whiteUid === user.uid && (
              <button
                type="button"
                onClick={async () => {
                  setWaitingError(null);
                  try {
                    await cancelWaitingRoom(onlineRoom.roomCode);
                    handleExitArena();
                  } catch {
                    setWaitingError('حذف اتاق انجام نشد؛ ممکن است حریف هم‌اکنون وارد میز شده باشد.');
                  }
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#5E1B16]/70 text-[#FAF5EC] text-xs font-semibold hover:bg-[#7A241E] transition-colors cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>لغو و حذف اتاق</span>
              </button>
            )}
          </div>
          {waitingError && (
            <p className="text-xs text-[#FCA5A5] pt-1">{waitingError}</p>
          )}
        </div>
      </div>
    );
  }

  // Pip counts & layout helpers
  const whitePips = calculatePipCount(activeState, 'white');
  const blackPips = calculatePipCount(activeState, 'black');
  const flipped = mode === 'online' && myOnlineColor === 'black';
  const opponentUid =
    mode === 'online' && onlineRoom && myOnlineColor
      ? myOnlineColor === 'white'
        ? onlineRoom.blackUid
        : onlineRoom.whiteUid
      : '';
  const opponentOnline =
    mode === 'online' && Boolean(opponentUid) && onlineUids.includes(opponentUid);
  const landscapeUnreadCount = Math.max(
    0,
    messages.length - lastSeenLandscapeChatCount
  );
  const roundWinTypeLabel =
    activeState.lastWinType === 'backgammon'
      ? 'بک‌گمون (×۳)'
      : activeState.lastWinType === 'gammon'
      ? 'مارس (×۲)'
      : activeState.lastWinType === 'drop'
      ? 'انصراف از دابل'
      : activeState.lastWinType === 'resign'
      ? 'واگذاری دست'
      : 'برد عادی';

  const canRollNow = isMyTurn && activeState.phase === 'rolling' && !syncingMove;
  const canCommitNow =
    canInteractBoard && !legalMoveInfo.hasAnyLegalMove && activeState.phase === 'moving';
  const canUndoNow =
    canInteractBoard && (activeState.turnUndoStack?.length || 0) > 0;
  const canDoubleNow =
    isMyTurn && canOfferDouble(activeState, activeState.turn) && !syncingMove;

  const isResponderForDouble =
    activeState.phase === 'double_offered' &&
    activeState.doubleOfferedBy !== 'none' &&
    (mode === 'local' ||
      (mode === 'ai' && activeState.doubleOfferedBy === 'black') ||
      (mode === 'online' && myOnlineColor !== activeState.doubleOfferedBy));

  const toggleSound = () => {
    const next = !muted;
    soundEngine.setMuted(next);
    setMuted(next);
  };

  const canResignNow =
    activeState.phase !== 'round_over' && activeState.phase !== 'match_over';

  const resignConfirmModal = confirmResign && canResignNow ? (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="resign-modal-title"
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={() => setConfirmResign(false)}
    >
      <div
        className="max-w-xs sm:max-w-sm w-full bg-[#221812] border border-[#C99A49]/45 rounded-2xl p-5 sm:p-6 space-y-4 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[#C99A49]/20 pb-3">
          <div className="flex items-center gap-2">
            <Flag className="w-4 h-4 text-[#E07A6F]" />
            <h3 id="resign-modal-title" className="text-xl font-display text-[#FAF5EC]">
              تسلیم شدن
            </h3>
          </div>
          <button
            type="button"
            onClick={() => setConfirmResign(false)}
            className="p-1.5 rounded-lg text-[#C8B9A4] hover:text-[#FAF5EC] cursor-pointer"
            aria-label="بستن"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-xs sm:text-sm text-[#D8CBB8] leading-relaxed">
          {activeState.targetScore > 1
            ? `آیا می‌خواهید این دست را با ${toPersianDigits(activeState.cubeValue)} امتیاز به حریف واگذار کنید یا در کل مسابقه تسلیم شوید؟`
            : 'با تأیید تسلیم شدن، این مسابقه بلافاصله به سود حریف به پایان می‌رسد.'}
        </p>

        <div className="space-y-2 pt-1">
          {activeState.targetScore > 1 && (
            <button
              type="button"
              onClick={handleResignHand}
              className="w-full min-h-[42px] px-4 py-2.5 rounded-xl bg-[#5E1B16] border border-[#E07A6F]/35 text-[#FAF5EC] text-xs font-bold hover:bg-[#7A241E] transition-colors cursor-pointer"
            >
              واگذاری همین دست (+{toPersianDigits(activeState.cubeValue)} امتیاز برای حریف)
            </button>
          )}

          <button
            type="button"
            onClick={handleResignMatch}
            className="w-full min-h-[42px] px-4 py-2.5 rounded-xl bg-[#8F241D] text-[#FAF5EC] text-xs font-bold hover:bg-[#A62B23] transition-colors cursor-pointer"
          >
            {activeState.targetScore > 1 ? 'تسلیم در کل مسابقه' : 'بله، تسلیم می‌شوم'}
          </button>

          <button
            type="button"
            onClick={() => setConfirmResign(false)}
            className="w-full min-h-[40px] px-4 py-2 rounded-xl bg-[#2E2018] border border-[#C99A49]/25 text-[#D8CBB8] text-xs font-medium hover:bg-[#3B281E] transition-colors cursor-pointer"
          >
            ادامه بازی
          </button>
        </div>
      </div>
    </div>
  ) : null;

  // Dedicated Zero-Scroll Full-Viewport Landscape Layout for ALL Mobile Phones (height <= 540px)
  if (isLandscapePhone) {
    return (
      <div className="h-[100dvh] w-full overflow-hidden px-safe py-1.5 flex items-stretch gap-2">
        {/* Right Control Rail (First child in RTL = Right thumb side!) */}
        <aside className="w-[clamp(164px,23vw,210px)] shrink-0 h-full bg-[#221812]/96 border border-[#C99A49]/30 rounded-xl p-1.5 flex flex-col justify-between gap-1 overflow-y-auto">
          {/* Top Compact Icon Toolbar */}
          <div className="flex items-center justify-between gap-1 border-b border-[#C99A49]/15 pb-1 shrink-0">
            <button
              type="button"
              onClick={handleExitArena}
              className="inline-flex items-center gap-1 px-1.5 h-7 rounded-lg bg-[#2E2018] text-[10.5px] font-semibold text-[#E6C78A] cursor-pointer shrink-0"
              title="خروج از میز"
            >
              <ArrowRight className="w-3.5 h-3.5" />
              <span>خروج</span>
            </button>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={toggleSound}
                className="w-7 h-7 flex items-center justify-center rounded-lg bg-[#2E2018] text-[#E6C78A] cursor-pointer"
                aria-label={muted ? 'وصل صدا' : 'قطع صدا'}
              >
                {muted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
              </button>

              {mode === 'online' ? (
                <button
                  type="button"
                  onClick={() => setLandscapeChatOpen(true)}
                  className="relative w-7 h-7 flex items-center justify-center rounded-lg bg-[#2E2018] text-[#E6C78A] cursor-pointer"
                  aria-label="گفتگوی اتاق"
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                  {landscapeUnreadCount > 0 && (
                    <span className="absolute -top-1 -left-1 min-w-[14px] h-[14px] px-0.5 rounded-full bg-[#C99A49] text-[#18110C] text-[9px] font-bold flex items-center justify-center tabular-nums-fa">
                      {toPersianDigits(Math.min(landscapeUnreadCount, 99))}
                    </span>
                  )}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleRestartOffline}
                  className="w-7 h-7 flex items-center justify-center rounded-lg bg-[#2E2018] text-[#E6C78A] cursor-pointer"
                  title="شروع مجدد"
                  aria-label="شروع مجدد"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
              )}

              <button
                type="button"
                onClick={() => setShowPointNumbers((v) => !v)}
                className={`w-7 h-7 flex items-center justify-center rounded-lg cursor-pointer ${
                  showPointNumbers
                    ? 'bg-[#3B281E] text-[#E6C78A]'
                    : 'bg-[#1A120D] text-[#8E7D6A]'
                }`}
                aria-label="شماره خانه‌ها"
              >
                <Hash className="w-3.5 h-3.5" />
              </button>

              {canResignNow && (
                <button
                  type="button"
                  onClick={() => setConfirmResign(true)}
                  className="w-7 h-7 flex items-center justify-center rounded-lg bg-[#4A1915] border border-[#E07A6F]/30 text-[#F2B8B0] cursor-pointer"
                  title="تسلیم شدن"
                  aria-label="تسلیم شدن"
                >
                  <Flag className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Compact Scorecards & Match Info */}
          <div className="space-y-1 shrink-0">
            <div className="flex items-center justify-between text-[9.5px] text-[#B8A894] px-0.5 tabular-nums-fa">
              <span className="truncate">
                {mode === 'online' && onlineRoom ? `${onlineRoom.roomCode} · ` : ''}
                دست {toPersianDigits(activeState.roundNumber)} · تا{' '}
                {toPersianDigits(activeState.targetScore)}
              </span>
              {activeState.useDoublingCube && (
                <span className="text-[#E6C78A] font-bold shrink-0">
                  {activeState.isCrawfordGame
                    ? 'کرافورد'
                    : `داو ×${toPersianDigits(activeState.cubeValue)}`}
                </span>
              )}
            </div>

            {mode === 'online' && (
              <div className="flex items-center justify-between text-[9px] px-1 text-[#B8A894]">
                <span className="inline-flex items-center gap-1">
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      opponentOnline ? 'bg-[#34D399]' : 'bg-[#9E8E7A]'
                    }`}
                  />
                  <span>{opponentOnline ? 'حریف آنلاین' : 'اتصال غیرمستقیم'}</span>
                </span>
                <span>{wsConnected ? 'زنده' : 'همگام‌سازی'}</span>
              </div>
            )}

            {/* White Score Row */}
            <div
              className={`rounded-lg px-2 py-1 border flex items-center justify-between gap-1.5 ${
                activeState.turn === 'white' &&
                activeState.phase !== 'round_over' &&
                activeState.phase !== 'match_over'
                  ? 'bg-[#312218] border-[#E6C78A]/80'
                  : 'bg-[#1B130E] border-[#C99A49]/15'
              }`}
            >
              <div className="flex items-center gap-1.5 min-w-0">
                <span
                  className="w-3 h-3 rounded-full shrink-0 border border-[#B99860]"
                  style={{
                    background:
                      'radial-gradient(circle at 35% 30%, #FFFDF8 0%, #DFC89F 100%)',
                  }}
                />
                <div className="min-w-0">
                  <div className="text-[10.5px] font-bold text-[#FAF5EC] truncate leading-tight">
                    {whiteLabel}
                  </div>
                  <div className="text-[9px] text-[#B8A894] tabular-nums-fa leading-tight">
                    پیپ {toPersianDigits(whitePips)} · خروج {toPersianDigits(activeState.borneOffWhite)}
                  </div>
                </div>
              </div>
              <span className="text-sm font-display text-[#E6C78A] tabular-nums-fa shrink-0">
                {toPersianDigits(activeState.scoreWhite)}
              </span>
            </div>

            {/* Black Score Row */}
            <div
              className={`rounded-lg px-2 py-1 border flex items-center justify-between gap-1.5 ${
                activeState.turn === 'black' &&
                activeState.phase !== 'round_over' &&
                activeState.phase !== 'match_over'
                  ? 'bg-[#312218] border-[#E6C78A]/80'
                  : 'bg-[#1B130E] border-[#C99A49]/15'
              }`}
            >
              <div className="flex items-center gap-1.5 min-w-0">
                <span
                  className="w-3 h-3 rounded-full shrink-0 border border-[#C99A49]/60"
                  style={{
                    background:
                      'radial-gradient(circle at 35% 30%, #4E392E 0%, #160D09 100%)',
                  }}
                />
                <div className="min-w-0">
                  <div className="text-[10.5px] font-bold text-[#FAF5EC] truncate leading-tight">
                    {blackLabel}
                  </div>
                  <div className="text-[9px] text-[#B8A894] tabular-nums-fa leading-tight">
                    پیپ {toPersianDigits(blackPips)} · خروج {toPersianDigits(activeState.borneOffBlack)}
                  </div>
                </div>
              </div>
              <span className="text-sm font-display text-[#E6C78A] tabular-nums-fa shrink-0">
                {toPersianDigits(activeState.scoreBlack)}
              </span>
            </div>
          </div>

          {/* Live Action Note & Round Summary */}
          <div className="space-y-1 shrink-0">
            {activeState.lastActionNote && (
              <div className="rounded-lg bg-[#1A120D] border border-[#C99A49]/20 px-2 py-1 text-[9.5px] text-[#D8CBB8] leading-snug line-clamp-2">
                {activeState.lastActionNote}
              </div>
            )}

            {activeState.phase === 'round_over' && (
              <div className="space-y-1">
                {activeState.lastRoundWinner !== 'none' && (
                  <div className="rounded-lg bg-[#2B1D14] border border-[#E6C78A]/40 px-2 py-1 text-[9.5px] text-[#FAF5EC] text-center tabular-nums-fa">
                    <span className="font-bold text-[#E6C78A]">
                      {activeState.lastRoundWinner === 'white' ? whiteLabel : blackLabel}
                    </span>{' '}
                    · {roundWinTypeLabel} (+{toPersianDigits(activeState.lastRoundPoints)})
                  </div>
                )}
                <button
                  type="button"
                  onClick={handleNextRound}
                  disabled={syncingMove}
                  className="w-full min-h-[40px] px-3 rounded-xl bg-[#C99A49] text-[#18110C] font-bold text-xs cursor-pointer"
                >
                  شروع دست بعدی
                </button>
              </div>
            )}

            {activeState.phase === 'match_over' && (
              <button
                type="button"
                onClick={mode === 'online' ? handleExitArena : handleRestartOffline}
                className="w-full min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 rounded-xl bg-[#C99A49] text-[#18110C] font-bold text-xs cursor-pointer"
              >
                <Trophy className="w-3.5 h-3.5" />
                <span>{mode === 'online' ? 'بازگشت به لابی' : 'مسابقه جدید'}</span>
              </button>
            )}
          </div>
        </aside>

        {/* Full-Height Board Canvas (Left/Center ~77% width, 100% height) */}
        <div className="relative flex-1 min-w-0 h-full">
          <BackgammonBoard
            state={activeState}
            flipped={flipped}
            myColor={mode === 'online' ? myOnlineColor : mode === 'ai' ? 'white' : null}
            canInteract={canInteractBoard}
            canRoll={canRollNow}
            onRollDice={handleRollDice}
            canCommit={canCommitNow}
            onCommitTurn={handleCommitTurn}
            canOfferDouble={canDoubleNow}
            onOfferDouble={handleOfferDouble}
            canUndo={canUndoNow}
            onUndo={handleUndo}
            canRespondDouble={isResponderForDouble}
            respondDoubleDisabled={syncingMove}
            onRespondDouble={handleRespondDouble}
            selectedOrigin={selectedOrigin}
            validOrigins={legalMoveInfo.validOrigins}
            legalTargetsForSelected={legalTargetsForSelected}
            legalTargetsByOrigin={legalMoveInfo.byOrigin}
            isRollingAnim={isRollingAnim}
            showPointNumbers={showPointNumbers}
            onSelectOrigin={setSelectedOrigin}
            onExecuteOption={handleExecuteOption}
            onQuickMoveFromOrigin={handleQuickMoveFromOrigin}
          />

          {/* Compact Victory Overlay inside board when match ends in landscape */}
          {activeState.phase === 'match_over' && activeState.matchWinner !== 'none' && (
            <div className="absolute inset-0 z-30 bg-black/65 backdrop-blur-xs rounded-xl flex items-center justify-center p-4">
              <div className="bg-[#241811] border border-[#E6C78A]/65 rounded-2xl p-5 text-center space-y-2 max-w-xs w-full shadow-2xl">
                <Trophy className="w-8 h-8 text-[#E6C78A] mx-auto" />
                <h2 className="text-xl font-display text-[#FAF5EC]">
                  قهرمان: {activeState.matchWinner === 'white' ? whiteLabel : blackLabel}
                </h2>
                <p className="text-xs text-[#D8CBB8] tabular-nums-fa">
                  نتیجه: {toPersianDigits(activeState.scoreWhite)} -{' '}
                  {toPersianDigits(activeState.scoreBlack)}
                </p>
                <button
                  type="button"
                  onClick={mode === 'online' ? handleExitArena : handleRestartOffline}
                  className="w-full py-2.5 rounded-xl bg-[#C99A49] text-[#18110C] font-bold text-xs cursor-pointer"
                >
                  {mode === 'online' ? 'بازگشت به لابی' : 'مسابقه جدید'}
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Slide-Over Chat Modal in Landscape Online Mode */}
        {landscapeChatOpen && mode === 'online' && onlineRoom && user && (
          <div
            className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-end p-2 px-safe"
            onClick={() => setLandscapeChatOpen(false)}
          >
            <div
              className="w-full max-w-sm h-full max-h-[96dvh] relative"
              onClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                onClick={() => setLandscapeChatOpen(false)}
                className="absolute top-2.5 left-2.5 z-10 p-1.5 rounded-lg bg-[#2E2018] text-[#E6C78A] cursor-pointer"
                aria-label="بستن گفتگو"
              >
                <X className="w-4 h-4" />
              </button>
              <RoomChatPanel
                messages={messages}
                myUid={user.uid}
                onSend={handleSendRoomChat}
              />
            </div>
          </div>
        )}
        {resignConfirmModal}
      </div>
    );
  }

  return (
    <div className="max-w-[1380px] mx-auto px-1.5 sm:px-6 pt-safe py-2 sm:py-6 pb-safe space-y-2.5 sm:space-y-4">
      {/* 1-Tap Fullscreen Landscape Prompt when user is holding phone vertically */}
      {isPortraitPhone && (
        <div className="bg-[#2A1D14] border border-[#C99A49]/45 rounded-xl px-3 py-2 flex items-center justify-between gap-2">
          <span className="text-[11px] text-[#E5DAC8] leading-snug">
            برای نمایش کامل و بزرگ‌تر تمام اجزای تخته، گوشی را افقی کنید
          </span>
          <button
            type="button"
            onClick={requestLandscapeMode}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#C99A49] text-[#18110C] text-[11px] font-bold shrink-0 whitespace-nowrap cursor-pointer"
          >
            <Maximize2 className="w-3.5 h-3.5" />
            <span>حالت افقی</span>
          </button>
        </div>
      )}

      {/* Compact Top HUD Row */}
      <div className="flex items-center justify-between gap-2 bg-[#221812]/95 border border-[#C99A49]/25 rounded-xl sm:rounded-2xl px-2.5 py-2 sm:px-4 sm:py-3">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          <button
            type="button"
            onClick={handleExitArena}
            className="inline-flex items-center gap-1 min-h-[38px] px-1.5 text-xs font-semibold text-[#E6C78A] hover:text-[#FAF5EC] transition-colors cursor-pointer shrink-0 whitespace-nowrap"
          >
            <ArrowRight className="w-4 h-4" />
            <span>خروج</span>
          </button>
          <span aria-hidden="true" className="text-[#6E5C49]">
            |
          </span>
          <div className="text-[11px] sm:text-xs text-[#C8B9A4] flex items-center gap-1.5 sm:gap-2 truncate tabular-nums-fa">
            <span className="hidden sm:inline">
              {mode === 'online'
                ? `اتاق ${onlineRoom?.roomCode}`
                : mode === 'ai'
                ? 'آفلاین با هوش مصنوعی'
                : 'دونفره آفلاین'}
            </span>
            <span className="hidden sm:inline" aria-hidden="true">
              ·
            </span>
            <span>دست {toPersianDigits(activeState.roundNumber)}</span>
            <span aria-hidden="true">·</span>
            <span>تا {toPersianDigits(activeState.targetScore)}</span>
            {activeState.isCrawfordGame && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-[#E6C78A] font-semibold">کرافورد</span>
              </>
            )}
            {mode === 'online' && (
              <>
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1 text-[10.5px]">
                  <span
                    className={`w-2 h-2 rounded-full ${
                      opponentOnline ? 'bg-[#34D399]' : 'bg-[#9E8E7A]'
                    }`}
                  />
                  <span className="hidden sm:inline">
                    {opponentOnline ? 'حریف آنلاین' : 'حریف در انتظار/فایربیس'}
                  </span>
                </span>
              </>
            )}
          </div>
        </div>

        {/* Utility Toolbar */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowPointNumbers((v) => !v)}
            className={`w-9 h-9 sm:w-auto sm:h-auto sm:p-2 flex items-center justify-center rounded-xl border text-xs transition-colors cursor-pointer ${
              showPointNumbers
                ? 'bg-[#2E2018] border-[#C99A49]/40 text-[#E6C78A]'
                : 'bg-[#1A120D] border-[#52392B]/40 text-[#9E8E7A]'
            }`}
            title="نمایش شماره خانه‌ها"
            aria-label="نمایش شماره خانه‌ها"
          >
            <Hash className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={toggleSound}
            className="w-9 h-9 sm:w-auto sm:h-auto sm:p-2 flex items-center justify-center rounded-xl bg-[#2E2018] border border-[#C99A49]/35 text-[#E6C78A] hover:bg-[#3B281E] transition-colors cursor-pointer"
            title={muted ? 'وصل کردن صدا' : 'قطع صدا'}
            aria-label={muted ? 'وصل کردن صدا' : 'قطع صدا'}
          >
            {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
          </button>

          {mode !== 'online' && (
            <button
              type="button"
              onClick={handleRestartOffline}
              className="inline-flex items-center justify-center gap-1.5 w-9 h-9 sm:w-auto sm:h-auto sm:px-3 sm:py-2 rounded-xl bg-[#2E2018] border border-[#C99A49]/30 text-xs font-medium text-[#E6C78A] hover:bg-[#3B281E] transition-colors cursor-pointer whitespace-nowrap"
              title="شروع مجدد بازی"
            >
              <RotateCcw className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
              <span className="hidden sm:inline">بازی جدید</span>
            </button>
          )}

          {canResignNow && (
            <button
              type="button"
              onClick={() => setConfirmResign(true)}
              className="inline-flex items-center justify-center gap-1.5 h-9 px-2.5 sm:h-auto sm:px-3 sm:py-2 rounded-xl bg-[#4A1915]/85 border border-[#E07A6F]/35 text-xs font-semibold text-[#F5C6C0] hover:bg-[#6E221B] transition-colors cursor-pointer whitespace-nowrap"
              title="تسلیم شدن"
              aria-label="تسلیم شدن"
            >
              <Flag className="w-3.5 h-3.5 shrink-0" />
              <span>تسلیم</span>
            </button>
          )}
        </div>
      </div>

      {/* Main Arena Layout */}
      <div
        className={`grid grid-cols-1 gap-3 sm:gap-4 items-start ${
          mode === 'online' ? 'lg:grid-cols-[1fr_310px]' : 'lg:grid-cols-[1fr_270px]'
        }`}
      >
        <div className="space-y-2.5 sm:space-y-3.5">
          {/* Compact Player Score Strip */}
          <div className="grid grid-cols-2 gap-2 sm:gap-3">
            {/* White Player Scorecard */}
            <div
              className={`rounded-xl sm:rounded-2xl px-2.5 py-2 sm:px-4 sm:py-3 border transition-colors flex items-center justify-between gap-2 ${
                activeState.turn === 'white' &&
                activeState.phase !== 'round_over' &&
                activeState.phase !== 'match_over'
                  ? 'bg-[#2E2017] border-[#E6C78A]/80 shadow-[0_0_12px_rgba(201,154,73,0.18)]'
                  : 'bg-[#201611] border-[#C99A49]/20'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className="w-4 h-4 sm:w-5 sm:h-5 rounded-full shrink-0 border border-[#B99860]"
                  style={{
                    background:
                      'radial-gradient(circle at 35% 30%, #FFFDF8 0%, #DFC89F 100%)',
                  }}
                />
                <div className="min-w-0">
                  <div className="text-xs sm:text-sm font-bold text-[#FAF5EC] truncate">
                    {whiteLabel}
                  </div>
                  <div className="text-[10px] sm:text-[11px] text-[#B8A894] tabular-nums-fa truncate">
                    پیپ {toPersianDigits(whitePips)} · خروج {toPersianDigits(activeState.borneOffWhite)}
                  </div>
                </div>
              </div>
              <div className="text-left shrink-0">
                <div className="text-lg sm:text-xl font-display text-[#E6C78A] tabular-nums-fa leading-none">
                  {toPersianDigits(activeState.scoreWhite)}
                </div>
              </div>
            </div>

            {/* Black Player Scorecard */}
            <div
              className={`rounded-xl sm:rounded-2xl px-2.5 py-2 sm:px-4 sm:py-3 border transition-colors flex items-center justify-between gap-2 ${
                activeState.turn === 'black' &&
                activeState.phase !== 'round_over' &&
                activeState.phase !== 'match_over'
                  ? 'bg-[#2E2017] border-[#E6C78A]/80 shadow-[0_0_12px_rgba(201,154,73,0.18)]'
                  : 'bg-[#201611] border-[#C99A49]/20'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className="w-4 h-4 sm:w-5 sm:h-5 rounded-full shrink-0 border border-[#C99A49]/60"
                  style={{
                    background:
                      'radial-gradient(circle at 35% 30%, #4E392E 0%, #160D09 100%)',
                  }}
                />
                <div className="min-w-0">
                  <div className="text-xs sm:text-sm font-bold text-[#FAF5EC] truncate">
                    {blackLabel}
                  </div>
                  <div className="text-[10px] sm:text-[11px] text-[#B8A894] tabular-nums-fa truncate">
                    پیپ {toPersianDigits(blackPips)} · خروج {toPersianDigits(activeState.borneOffBlack)}
                  </div>
                </div>
              </div>
              <div className="text-left shrink-0">
                <div className="text-lg sm:text-xl font-display text-[#E6C78A] tabular-nums-fa leading-none">
                  {toPersianDigits(activeState.scoreBlack)}
                </div>
              </div>
            </div>
          </div>

          {/* Interactive Khatamkari Board */}
          <BackgammonBoard
            state={activeState}
            flipped={flipped}
            myColor={mode === 'online' ? myOnlineColor : mode === 'ai' ? 'white' : null}
            canInteract={canInteractBoard}
            canRoll={canRollNow}
            onRollDice={handleRollDice}
            canCommit={canCommitNow}
            onCommitTurn={handleCommitTurn}
            canOfferDouble={canDoubleNow}
            onOfferDouble={handleOfferDouble}
            canUndo={canUndoNow}
            onUndo={handleUndo}
            canRespondDouble={isResponderForDouble}
            respondDoubleDisabled={syncingMove}
            onRespondDouble={handleRespondDouble}
            selectedOrigin={selectedOrigin}
            validOrigins={legalMoveInfo.validOrigins}
            legalTargetsForSelected={legalTargetsForSelected}
            legalTargetsByOrigin={legalMoveInfo.byOrigin}
            isRollingAnim={isRollingAnim}
            showPointNumbers={showPointNumbers}
            onSelectOrigin={setSelectedOrigin}
            onExecuteOption={handleExecuteOption}
            onQuickMoveFromOrigin={handleQuickMoveFromOrigin}
          />

          {/* Last Action Note Strip */}
          {activeState.lastActionNote && (
            <div
              role="status"
              aria-live="polite"
              className="rounded-xl bg-[#201611]/95 border border-[#C99A49]/25 px-3 py-2 text-xs text-[#E5DAC8] flex items-center justify-between gap-2"
            >
              <span className="leading-relaxed">{activeState.lastActionNote}</span>
              {syncingMove && (
                <span className="text-[11px] text-[#E6C78A] shrink-0">
                  در حال ارسال...
                </span>
              )}
            </div>
          )}

          {/* Contextual Bottom Actions (only visible when round/match-over is active) */}
          {(activeState.phase === 'round_over' ||
            activeState.phase === 'match_over') && (
            <div className="space-y-2.5 pt-1">
              {activeState.phase === 'round_over' &&
                activeState.lastRoundWinner !== 'none' && (
                  <div className="bg-[#291C14] border border-[#E6C78A]/45 rounded-2xl px-4 py-3 text-center space-y-1 animate-subtle-pop">
                    <div className="text-sm sm:text-base font-bold text-[#FAF5EC]">
                      برنده دست {toPersianDigits(activeState.roundNumber)}:{' '}
                      <span className="text-[#E6C78A]">
                        {activeState.lastRoundWinner === 'white'
                          ? whiteLabel
                          : blackLabel}
                      </span>
                    </div>
                    <div className="text-xs text-[#D8CBB8] tabular-nums-fa">
                      {roundWinTypeLabel} · +{toPersianDigits(activeState.lastRoundPoints)}{' '}
                      امتیاز
                    </div>
                  </div>
                )}

              <div className="flex flex-wrap items-center justify-center gap-2">
                {/* Round Over / Match Over Actions */}
                {activeState.phase === 'round_over' && (
                  <button
                    type="button"
                    onClick={handleNextRound}
                    disabled={syncingMove}
                    className="flex-1 sm:flex-initial min-h-[46px] inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-[#C99A49] text-[#18110C] font-bold text-sm hover:bg-[#D7B068] transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <span>شروع دست بعدی</span>
                  </button>
                )}

                {activeState.phase === 'match_over' && (
                  <button
                    type="button"
                    onClick={mode === 'online' ? handleExitArena : handleRestartOffline}
                    className="flex-1 sm:flex-initial min-h-[46px] inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-[#C99A49] text-[#18110C] font-bold text-sm hover:bg-[#D7B068] transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Trophy className="w-4 h-4" />
                    <span>{mode === 'online' ? 'بازگشت به لابی' : 'مسابقه جدید'}</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Match Over Celebration Banner */}
          {activeState.phase === 'match_over' && activeState.matchWinner !== 'none' && (
            <div className="bg-[#2B1D14] border border-[#E6C78A]/60 rounded-2xl p-5 sm:p-6 text-center space-y-2 animate-subtle-pop">
              <Trophy className="w-8 h-8 sm:w-9 sm:h-9 text-[#E6C78A] mx-auto" />
              <h2 className="text-2xl sm:text-3xl font-display text-[#FAF5EC]">
                قهرمان مسابقه:{' '}
                {activeState.matchWinner === 'white' ? whiteLabel : blackLabel}
              </h2>
              <p className="text-xs sm:text-sm text-[#D8CBB8] tabular-nums-fa">
                نتیجه نهایی: {whiteLabel} ({toPersianDigits(activeState.scoreWhite)}) —{' '}
                {blackLabel} ({toPersianDigits(activeState.scoreBlack)})
              </p>
              {mode === 'online' && (
                <p className="text-xs text-[#C99A49]">
                  نتیجه این مسابقه در جدول رده‌بندی ثبت شد.
                </p>
              )}
            </div>
          )}
        </div>

        {/* Desktop Sidebar (Doubling Cube + Match Stats) & Online Room Chat */}
        <aside className="space-y-4">
          <div className="hidden lg:block bg-[#221812] border border-[#C99A49]/25 rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="text-xs text-[#A89882]">نوبت فعلی</div>
                <div className="text-base font-bold text-[#FAF5EC] mt-0.5">
                  {activeState.phase === 'match_over'
                    ? 'پایان مسابقه'
                    : activeState.phase === 'round_over'
                    ? 'پایان دست'
                    : activeState.turn === 'white'
                    ? whiteLabel
                    : blackLabel}
                </div>
              </div>

              <DoublingCube
                value={activeState.cubeValue}
                owner={activeState.cubeOwner}
                enabled={activeState.useDoublingCube}
                isCrawford={activeState.isCrawfordGame}
                canOffer={canDoubleNow}
                onOfferDouble={handleOfferDouble}
              />
            </div>

            <div className="h-[1px] bg-[#C99A49]/15" />

            <div className="space-y-2 text-xs text-[#C8B9A4]">
              <div className="flex items-center justify-between">
                <span>ضریب فعلی دست</span>
                <span className="font-bold text-[#E6C78A] tabular-nums-fa">
                  ×{toPersianDigits(activeState.cubeValue)}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span>اختلاف پیپ</span>
                <span className="font-semibold text-[#FAF5EC] tabular-nums-fa">
                  {whitePips === blackPips
                    ? 'برابر'
                    : whitePips < blackPips
                    ? `سفید +${toPersianDigits(blackPips - whitePips)} جلوتر`
                    : `سیاه +${toPersianDigits(whitePips - blackPips)} جلوتر`}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span>راهنمای سریع</span>
                <span className="text-[#A89882]">کشیدن مهره یا لمس = حرکت</span>
              </div>
            </div>
          </div>

          {mode === 'online' && onlineRoom && user && (
            <RoomChatPanel
              messages={messages}
              myUid={user.uid}
              onSend={handleSendRoomChat}
            />
          )}
        </aside>
      </div>
      {resignConfirmModal}
    </div>
  );
};
