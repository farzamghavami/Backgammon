export type PlayerColor = 'white' | 'black';

export type GamePhase =
  | 'rolling'
  | 'moving'
  | 'double_offered'
  | 'round_over'
  | 'match_over';

export type AIDifficulty = 'easy' | 'medium' | 'hard';

export type GameMode = 'ai' | 'local' | 'online';

export type WinType = 'none' | 'normal' | 'gammon' | 'backgammon' | 'resign' | 'drop';

export type MoveOrigin = number | 'bar'; // 0..23 or 'bar'
export type MoveDest = number | 'off'; // 0..23 or 'off'

export interface SingleMove {
  from: MoveOrigin;
  to: MoveDest;
  die: number;
  isHit: boolean;
}

export interface MoveSequence {
  moves: SingleMove[];
  resultingState: CoreBoardState;
}

export interface CoreBoardState {
  /** 24 points (index 0 = Point 1, index 23 = Point 24). >0 white, <0 black. */
  points: number[];
  barWhite: number;
  barBlack: number;
  borneOffWhite: number;
  borneOffBlack: number;
}

export interface TurnSnapshot {
  points: number[];
  barWhite: number;
  barBlack: number;
  borneOffWhite: number;
  borneOffBlack: number;
  remainingDice: number[];
}

export interface MatchState extends CoreBoardState {
  turn: PlayerColor;
  phase: GamePhase;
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
  lastWinType: WinType;
  matchWinner: 'none' | PlayerColor;
  lastActionNote: string;
  /** Local undo stack for moves made within the active turn */
  turnUndoStack?: TurnSnapshot[];
  /** Last executed move highlight for visual feedback */
  lastMoveHighlight?: { from: MoveOrigin; to: MoveDest } | null;
}

export interface PlayerProfile {
  uid: string;
  displayName: string;
  photoURL: string;
  rating: number;
  wins: number;
  losses: number;
  gamesPlayed: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface OnlineRoom extends Omit<MatchState, 'turnUndoStack' | 'lastMoveHighlight'> {
  roomCode: string;
  isPublic: boolean;
  lobbyState: 'public_waiting' | 'private_waiting' | 'playing' | 'finished';
  whiteUid: string;
  whiteName: string;
  blackUid: string;
  blackName: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface RoomChatMessage {
  id: string;
  senderUid: string;
  senderName: string;
  text: string;
  kind: 'chat' | 'emoji';
  createdAt?: unknown;
}
