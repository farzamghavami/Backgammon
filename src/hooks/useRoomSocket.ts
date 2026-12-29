import { useCallback, useEffect, useRef, useState } from 'react';
import { User } from 'firebase/auth';
import { MatchState, OnlineRoom, RoomChatMessage } from '../game/types';
import { getRoomWebSocketUrl, SERVER_URL_CHANGED_EVENT } from '../utils/platform';

export type SocketEventType =
  | 'roll'
  | 'move'
  | 'hit'
  | 'bear_off'
  | 'undo'
  | 'turn_end'
  | 'double_offer'
  | 'double_accept'
  | 'double_drop'
  | 'resign'
  | 'round_over'
  | 'match_over'
  | 'next_round'
  | 'sync';

interface UseRoomSocketOptions {
  enabled: boolean;
  roomCode: string | null;
  user: User | null;
  roomMeta: OnlineRoom | null;
  currentState?: MatchState | null;
  onRemoteState: (state: MatchState, eventType: SocketEventType, seq: number) => void;
  onServerRoll?: (state: MatchState, seq: number) => void;
  onServerSync: (state: MatchState, seq: number, isReject: boolean) => void;
  onLiveChat?: (message: RoomChatMessage) => void;
}

function stripLocalOnlyFields(state: MatchState) {
  return {
    points: state.points,
    barWhite: state.barWhite,
    barBlack: state.barBlack,
    borneOffWhite: state.borneOffWhite,
    borneOffBlack: state.borneOffBlack,
    turn: state.turn,
    phase: state.phase,
    dice: state.dice,
    remainingDice: state.remainingDice,
    cubeValue: state.cubeValue,
    cubeOwner: state.cubeOwner,
    doubleOfferedBy: state.doubleOfferedBy,
    targetScore: state.targetScore,
    useDoublingCube: state.useDoublingCube,
    scoreWhite: state.scoreWhite,
    scoreBlack: state.scoreBlack,
    roundNumber: state.roundNumber,
    crawfordUsed: state.crawfordUsed,
    isCrawfordGame: state.isCrawfordGame,
    lastRoundWinner: state.lastRoundWinner,
    lastRoundPoints: state.lastRoundPoints,
    lastWinType: state.lastWinType,
    matchWinner: state.matchWinner,
    lastActionNote: (state.lastActionNote || '').slice(0, 140),
    lastMoveHighlight: state.lastMoveHighlight ?? null,
  };
}

export function useRoomSocket({
  enabled,
  roomCode,
  user,
  roomMeta,
  currentState,
  onRemoteState,
  onServerRoll,
  onServerSync,
  onLiveChat,
}: UseRoomSocketOptions) {
  const [connected, setConnected] = useState(false);
  const [onlineUids, setOnlineUids] = useState<string[]>([]);

  const wsRef = useRef<WebSocket | null>(null);
  const joinedRef = useRef(false);
  const reconnectTimerRef = useRef<number | null>(null);
  const pingTimerRef = useRef<number | null>(null);
  const backoffRef = useRef(600);
  const pendingOutgoingRef = useRef<{ state: MatchState; eventType: SocketEventType } | null>(
    null
  );

  const onRemoteStateRef = useRef(onRemoteState);
  const onServerRollRef = useRef(onServerRoll);
  const onServerSyncRef = useRef(onServerSync);
  const onLiveChatRef = useRef(onLiveChat);
  const roomMetaRef = useRef(roomMeta);
  const currentStateRef = useRef(currentState);

  useEffect(() => {
    onRemoteStateRef.current = onRemoteState;
  }, [onRemoteState]);

  useEffect(() => {
    onServerRollRef.current = onServerRoll;
  }, [onServerRoll]);

  useEffect(() => {
    onServerSyncRef.current = onServerSync;
  }, [onServerSync]);

  useEffect(() => {
    onLiveChatRef.current = onLiveChat;
  }, [onLiveChat]);

  useEffect(() => {
    roomMetaRef.current = roomMeta;
  }, [roomMeta]);

  useEffect(() => {
    currentStateRef.current = currentState;
  }, [currentState]);

  const sendRollRequest = useCallback((): boolean => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN && joinedRef.current) {
      ws.send(JSON.stringify({ type: 'room:roll' }));
      return true;
    }
    return false;
  }, []);

  const sendStateUpdate = useCallback(
    (state: MatchState, eventType: SocketEventType) => {
      if (eventType === 'roll') return;
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN && joinedRef.current) {
        ws.send(
          JSON.stringify({
            type: 'room:update',
            eventType,
            state: stripLocalOnlyFields(state),
          })
        );
        pendingOutgoingRef.current = null;
      } else {
        // Keep latest unsent state to flush right after reconnect
        pendingOutgoingRef.current = { state, eventType };
      }
    },
    []
  );

  const sendLiveChat = useCallback(
    (text: string, kind: 'chat' | 'emoji', clientMsgId: string) => {
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN && joinedRef.current) {
        ws.send(
          JSON.stringify({
            type: 'room:chat',
            text,
            kind,
            clientMsgId,
          })
        );
      }
    },
    []
  );

  const hasRoomMeta = Boolean(roomMeta && roomMeta.whiteUid && roomMeta.blackUid);

  useEffect(() => {
    if (!enabled || !roomCode || !user || !hasRoomMeta) {
      setConnected(false);
      setOnlineUids([]);
      return;
    }

    let disposed = false;

    const clearTimers = () => {
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      if (pingTimerRef.current !== null) {
        window.clearInterval(pingTimerRef.current);
        pingTimerRef.current = null;
      }
    };

    const connect = () => {
      if (disposed) return;
      clearTimers();

      const wsUrl = getRoomWebSocketUrl();
      if (!wsUrl) {
        // Native build without VITE_SERVER_URL: Firestore real-time snapshots handle sync cleanly
        return;
      }

      let ws: WebSocket;
      try {
        ws = new WebSocket(wsUrl);
      } catch {
        scheduleReconnect();
        return;
      }

      wsRef.current = ws;
      joinedRef.current = false;

      ws.onopen = async () => {
        if (disposed || wsRef.current !== ws) return;
        backoffRef.current = 600;
        const meta = roomMetaRef.current;
        if (!meta) return;

        try {
          const idToken = await user.getIdToken();
          if (disposed || ws.readyState !== WebSocket.OPEN) return;

          const seedState = currentStateRef.current || {
            ...meta,
            turnUndoStack: [],
            lastMoveHighlight: null,
          };

          ws.send(
            JSON.stringify({
              type: 'room:join',
              roomCode,
              idToken,
              whiteUid: meta.whiteUid,
              whiteName: meta.whiteName,
              blackUid: meta.blackUid,
              blackName: meta.blackName,
              initialState: stripLocalOnlyFields(seedState),
            })
          );
        } catch {
          ws.close();
          return;
        }

        pingTimerRef.current = window.setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'ping' }));
          }
        }, 20_000);
      };

      ws.onmessage = (event) => {
        if (disposed) return;
        let data: Record<string, unknown>;
        try {
          data = JSON.parse(String(event.data)) as Record<string, unknown>;
        } catch {
          return;
        }

        if (data.type === 'room:joined') {
          joinedRef.current = true;
          setConnected(true);

          const serverState = data.state as MatchState | undefined;
          const seq = typeof data.seq === 'number' ? data.seq : 0;

          if (pendingOutgoingRef.current) {
            const pending = pendingOutgoingRef.current;
            pendingOutgoingRef.current = null;
            ws.send(
              JSON.stringify({
                type: 'room:update',
                eventType: pending.eventType,
                state: stripLocalOnlyFields(pending.state),
              })
            );
          } else if (serverState) {
            onServerSyncRef.current(
              {
                ...serverState,
                turnUndoStack: [],
                lastMoveHighlight: serverState.lastMoveHighlight ?? null,
              },
              seq,
              false
            );
          }
          return;
        }

        if (data.type === 'room:ack') {
          if (data.eventType === 'roll' && data.state && onServerRollRef.current) {
            const rolledState = data.state as MatchState;
            const seq = typeof data.seq === 'number' ? data.seq : 0;
            onServerRollRef.current(
              {
                ...rolledState,
                turnUndoStack: [],
                lastMoveHighlight: rolledState.lastMoveHighlight ?? null,
              },
              seq
            );
          }
          return;
        }

        if (data.type === 'room:presence' && Array.isArray(data.onlineUids)) {
          setOnlineUids(data.onlineUids.filter((id): id is string => typeof id === 'string'));
          return;
        }

        if (data.type === 'room:state' && data.state) {
          const remoteState = data.state as MatchState;
          const eventType = (data.eventType as SocketEventType) || 'move';
          const seq = typeof data.seq === 'number' ? data.seq : 0;
          onRemoteStateRef.current(
            {
              ...remoteState,
              turnUndoStack: [],
              lastMoveHighlight: remoteState.lastMoveHighlight ?? null,
            },
            eventType,
            seq
          );
          return;
        }

        if (data.type === 'room:reject' && data.state) {
          const authState = data.state as MatchState;
          const seq = typeof data.seq === 'number' ? data.seq : 0;
          onServerSyncRef.current(
            {
              ...authState,
              turnUndoStack: [],
              lastMoveHighlight: authState.lastMoveHighlight ?? null,
            },
            seq,
            true
          );
          return;
        }

        if (data.type === 'room:chat' && data.message && onLiveChatRef.current) {
          onLiveChatRef.current(data.message as RoomChatMessage);
        }
      };

      ws.onclose = () => {
        if (wsRef.current === ws) {
          wsRef.current = null;
        }
        joinedRef.current = false;
        setConnected(false);
        clearTimers();
        if (!disposed) {
          scheduleReconnect();
        }
      };

      ws.onerror = () => {
        try {
          ws.close();
        } catch {
          // ignore
        }
      };
    };

    const scheduleReconnect = () => {
      if (disposed || reconnectTimerRef.current !== null) return;
      const delay = backoffRef.current;
      backoffRef.current = Math.min(6000, Math.round(delay * 1.7));
      reconnectTimerRef.current = window.setTimeout(() => {
        reconnectTimerRef.current = null;
        connect();
      }, delay);
    };

    const handleResume = () => {
      if (disposed) return;
      if (document.visibilityState === 'visible') {
        const ws = wsRef.current;
        if (!ws || ws.readyState === WebSocket.CLOSED || ws.readyState === WebSocket.CLOSING) {
          backoffRef.current = 600;
          connect();
        }
      }
    };

    const handleOnline = () => {
      if (disposed) return;
      const ws = wsRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN) {
        backoffRef.current = 600;
        connect();
      }
    };

    const handleServerUrlChanged = () => {
      if (disposed) return;
      backoffRef.current = 600;
      const existing = wsRef.current;
      wsRef.current = null;
      joinedRef.current = false;
      setConnected(false);
      if (existing) {
        try {
          existing.close();
        } catch {
          // ignore
        }
      }
      connect();
    };

    connect();
    document.addEventListener('visibilitychange', handleResume);
    window.addEventListener('online', handleOnline);
    window.addEventListener(SERVER_URL_CHANGED_EVENT, handleServerUrlChanged);

    return () => {
      disposed = true;
      clearTimers();
      document.removeEventListener('visibilitychange', handleResume);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener(SERVER_URL_CHANGED_EVENT, handleServerUrlChanged);
      joinedRef.current = false;
      const ws = wsRef.current;
      wsRef.current = null;
      if (ws) {
        try {
          ws.close();
        } catch {
          // ignore
        }
      }
    };
  }, [enabled, roomCode, user, hasRoomMeta]);

  return {
    connected,
    onlineUids,
    sendRollRequest,
    sendStateUpdate,
    sendLiveChat,
  };
}
