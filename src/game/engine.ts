import type {
  CoreBoardState,
  MatchState,
  MoveDest,
  MoveOrigin,
  MoveSequence,
  PlayerColor,
  SingleMove,
  TurnSnapshot,
  WinType,
} from './types.ts';

export function opponentOf(player: PlayerColor): PlayerColor {
  return player === 'white' ? 'black' : 'white';
}

export function createInitialBoard(): CoreBoardState {
  const points = new Array<number>(24).fill(0);
  // White (moves 23 -> 0, bears off past 0):
  // Point 24 (idx 23): 2, Point 13 (idx 12): 5, Point 8 (idx 7): 3, Point 6 (idx 5): 5
  points[23] = 2;
  points[12] = 5;
  points[7] = 3;
  points[5] = 5;

  // Black (moves 0 -> 23, bears off past 23):
  // Point 1 (idx 0): -2, Point 12 (idx 11): -5, Point 17 (idx 16): -3, Point 19 (idx 18): -5
  points[0] = -2;
  points[11] = -5;
  points[16] = -3;
  points[18] = -5;

  return {
    points,
    barWhite: 0,
    barBlack: 0,
    borneOffWhite: 0,
    borneOffBlack: 0,
  };
}

export function createInitialMatchState(
  targetScore: number = 3,
  useDoublingCube: boolean = true,
  startingTurn: PlayerColor = 'white'
): MatchState {
  const board = createInitialBoard();
  return {
    ...board,
    turn: startingTurn,
    phase: 'rolling',
    dice: [],
    remainingDice: [],
    cubeValue: 1,
    cubeOwner: 'center',
    doubleOfferedBy: 'none',
    targetScore,
    useDoublingCube,
    scoreWhite: 0,
    scoreBlack: 0,
    roundNumber: 1,
    crawfordUsed: false,
    isCrawfordGame: false,
    lastRoundWinner: 'none',
    lastRoundPoints: 0,
    lastWinType: 'none',
    matchWinner: 'none',
    lastActionNote: 'بازی آغاز شد؛ برای ریختن تاس کلیک کنید.',
    turnUndoStack: [],
    lastMoveHighlight: null,
  };
}

export function rollDicePair(): [number, number] {
  const d1 = Math.floor(Math.random() * 6) + 1;
  const d2 = Math.floor(Math.random() * 6) + 1;
  return [d1, d2];
}

export function expandDice(dice: number[]): number[] {
  if (dice.length !== 2) return [];
  if (dice[0] === dice[1]) {
    return [dice[0], dice[0], dice[0], dice[0]];
  }
  return [dice[0], dice[1]];
}

export function getBarCount(state: CoreBoardState, player: PlayerColor): number {
  return player === 'white' ? state.barWhite : state.barBlack;
}

export function getBorneOffCount(state: CoreBoardState, player: PlayerColor): number {
  return player === 'white' ? state.borneOffWhite : state.borneOffBlack;
}

export function countAtPoint(points: number[], index: number, player: PlayerColor): number {
  const val = points[index];
  if (player === 'white') return val > 0 ? val : 0;
  return val < 0 ? -val : 0;
}

export function canPlayerBearOff(state: CoreBoardState, player: PlayerColor): boolean {
  if (getBarCount(state, player) > 0) return false;
  if (player === 'white') {
    // All white checkers must be in indices 0..5
    for (let i = 6; i < 24; i++) {
      if (state.points[i] > 0) return false;
    }
    return true;
  } else {
    // All black checkers must be in indices 18..23
    for (let i = 0; i < 18; i++) {
      if (state.points[i] < 0) return false;
    }
    return true;
  }
}

export function isPointOpen(points: number[], index: number, player: PlayerColor): boolean {
  const val = points[index];
  if (player === 'white') {
    // Open if empty, white's own, or at most 1 black blot (-1)
    return val >= -1;
  } else {
    // Open if empty, black's own, or at most 1 white blot (+1)
    return val <= 1;
  }
}

export function isOpponentBlot(points: number[], index: number, player: PlayerColor): boolean {
  const val = points[index];
  return player === 'white' ? val === -1 : val === 1;
}

function hasFurtherHomeChecker(points: number[], fromIdx: number, player: PlayerColor): boolean {
  if (player === 'white') {
    for (let i = fromIdx + 1; i <= 5; i++) {
      if (points[i] > 0) return true;
    }
    return false;
  } else {
    for (let i = 18; i < fromIdx; i++) {
      if (points[i] < 0) return true;
    }
    return false;
  }
}

/** Generate all immediate single-die legal moves for `player` using a single die value. */
export function getSingleDieMoves(
  state: CoreBoardState,
  player: PlayerColor,
  die: number
): SingleMove[] {
  const moves: SingleMove[] = [];
  const bar = getBarCount(state, player);

  if (bar > 0) {
    const destIdx = player === 'white' ? 24 - die : die - 1;
    if (isPointOpen(state.points, destIdx, player)) {
      moves.push({
        from: 'bar',
        to: destIdx,
        die,
        isHit: isOpponentBlot(state.points, destIdx, player),
      });
    }
    return moves;
  }

  const bearingOff = canPlayerBearOff(state, player);

  for (let i = 0; i < 24; i++) {
    if (countAtPoint(state.points, i, player) <= 0) continue;

    if (player === 'white') {
      const dest = i - die;
      if (dest >= 0) {
        if (isPointOpen(state.points, dest, player)) {
          moves.push({
            from: i,
            to: dest,
            die,
            isHit: isOpponentBlot(state.points, dest, player),
          });
        }
      } else if (bearingOff) {
        // Exact bear off (dest === -1) OR over-roll with no checker on higher points
        if (dest === -1 || !hasFurtherHomeChecker(state.points, i, player)) {
          moves.push({
            from: i,
            to: 'off',
            die,
            isHit: false,
          });
        }
      }
    } else {
      const dest = i + die;
      if (dest <= 23) {
        if (isPointOpen(state.points, dest, player)) {
          moves.push({
            from: i,
            to: dest,
            die,
            isHit: isOpponentBlot(state.points, dest, player),
          });
        }
      } else if (bearingOff) {
        // Exact bear off (dest === 24) OR over-roll with no checker on further home points
        if (dest === 24 || !hasFurtherHomeChecker(state.points, i, player)) {
          moves.push({
            from: i,
            to: 'off',
            die,
            isHit: false,
          });
        }
      }
    }
  }

  return moves;
}

export function applySingleMove(
  state: CoreBoardState,
  player: PlayerColor,
  move: SingleMove
): CoreBoardState {
  const nextPoints = state.points.slice();
  let barWhite = state.barWhite;
  let barBlack = state.barBlack;
  let borneOffWhite = state.borneOffWhite;
  let borneOffBlack = state.borneOffBlack;

  // Remove from origin
  if (move.from === 'bar') {
    if (player === 'white') barWhite -= 1;
    else barBlack -= 1;
  } else {
    if (player === 'white') nextPoints[move.from] -= 1;
    else nextPoints[move.from] += 1;
  }

  // Place on destination
  if (move.to === 'off') {
    if (player === 'white') borneOffWhite += 1;
    else borneOffBlack += 1;
  } else {
    if (player === 'white') {
      if (nextPoints[move.to] === -1) {
        nextPoints[move.to] = 1;
        barBlack += 1;
      } else {
        nextPoints[move.to] += 1;
      }
    } else {
      if (nextPoints[move.to] === 1) {
        nextPoints[move.to] = -1;
        barWhite += 1;
      } else {
        nextPoints[move.to] -= 1;
      }
    }
  }

  return {
    points: nextPoints,
    barWhite,
    barBlack,
    borneOffWhite,
    borneOffBlack,
  };
}

function boardSignature(state: CoreBoardState, remainingDice: number[]): string {
  return `${state.points.join(',')}|${state.barWhite},${state.barBlack}|${state.borneOffWhite},${state.borneOffBlack}|${remainingDice.join(',')}`;
}

/**
 * Computes all maximal legal move sequences for the current turn, strictly obeying:
 * 1) Bar re-entry priority
 * 2) Must use as many dice as possible
 * 3) If only one die of two distinct dice can be used, MUST play the larger die.
 */
export function computeAllLegalTurnSequences(
  state: CoreBoardState,
  player: PlayerColor,
  remainingDice: number[]
): MoveSequence[] {
  if (remainingDice.length === 0) return [];

  const allTerminal: MoveSequence[] = [];
  const visitedByDepth = new Set<string>();

  function dfs(
    curState: CoreBoardState,
    diceLeft: number[],
    path: SingleMove[]
  ) {
    // Check if player already won the hand
    if (getBorneOffCount(curState, player) === 15) {
      allTerminal.push({ moves: path, resultingState: curState });
      return;
    }

    const sortedDice = [...diceLeft].sort((a, b) => b - a);
    const sig = boardSignature(curState, sortedDice) + `|${path.length}`;
    if (visitedByDepth.has(sig)) return;
    visitedByDepth.add(sig);

    const uniqueDice = Array.from(new Set(sortedDice));
    let anyMoveFound = false;

    for (const die of uniqueDice) {
      const moves = getSingleDieMoves(curState, player, die);
      if (moves.length === 0) continue;
      anyMoveFound = true;

      const nextDice = [...diceLeft];
      const idx = nextDice.indexOf(die);
      nextDice.splice(idx, 1);

      for (const mv of moves) {
        const nextState = applySingleMove(curState, player, mv);
        if (nextDice.length === 0) {
          allTerminal.push({ moves: [...path, mv], resultingState: nextState });
        } else {
          dfs(nextState, nextDice, [...path, mv]);
        }
      }
    }

    if (!anyMoveFound && path.length > 0) {
      allTerminal.push({ moves: path, resultingState: curState });
    }
  }

  dfs(state, remainingDice, []);

  if (allTerminal.length === 0) return [];

  const effectiveLen = (seq: MoveSequence) =>
    getBorneOffCount(seq.resultingState, player) >= 15
      ? remainingDice.length
      : seq.moves.length;

  let maxLen = 0;
  for (const seq of allTerminal) {
    const len = effectiveLen(seq);
    if (len > maxLen) maxLen = len;
  }

  let filtered = allTerminal.filter((s) => effectiveLen(s) === maxLen);

  // Rule: When 2 distinct dice remain and only 1 die can be played, must play the higher die
  if (
    maxLen === 1 &&
    remainingDice.length === 2 &&
    remainingDice[0] !== remainingDice[1]
  ) {
    const maxDie = Math.max(...filtered.map((s) => s.moves[0].die));
    filtered = filtered.filter((s) => s.moves[0].die === maxDie);
  }

  return filtered;
}

export interface LegalTargetOption {
  from: MoveOrigin;
  to: MoveDest;
  /** Ordered sequence of single-die steps to execute when user clicks `to` */
  steps: SingleMove[];
  isCombined: boolean;
  hasHit: boolean;
}

/**
 * Returns ALL valid first single-die moves AND ALL valid chained single-checker destinations
 * from every legal origin. Uses exact memoized DP (`maxSatisfiedDice`) rather than DFS path
 * deduplication so doubles never lock out valid checker origins regardless of move order.
 */
export function getLegalMoveOptions(
  state: CoreBoardState,
  player: PlayerColor,
  remainingDice: number[]
): {
  validOrigins: Set<MoveOrigin>;
  byOrigin: Map<MoveOrigin, LegalTargetOption[]>;
  hasAnyLegalMove: boolean;
} {
  const validOrigins = new Set<MoveOrigin>();
  const byOrigin = new Map<MoveOrigin, LegalTargetOption[]>();

  if (remainingDice.length === 0 || getBorneOffCount(state, player) >= 15) {
    return { validOrigins, byOrigin, hasAnyLegalMove: false };
  }

  // Exact memoized solver: maximum number of remaining dice playable (or satisfied by winning) from a state
  const memo = new Map<string, number>();

  function maxSatisfiedDice(curState: CoreBoardState, diceLeft: number[]): number {
    if (diceLeft.length === 0) return 0;
    // If all 15 checkers are borne off, all remaining dice are satisfied (hand won)
    if (getBorneOffCount(curState, player) >= 15) return diceLeft.length;

    const sortedDice = [...diceLeft].sort((a, b) => b - a);
    const key = boardSignature(curState, sortedDice);
    const cached = memo.get(key);
    if (cached !== undefined) return cached;

    const uniqueDice = Array.from(new Set(sortedDice));
    let best = 0;

    for (const die of uniqueDice) {
      const moves = getSingleDieMoves(curState, player, die);
      if (moves.length === 0) continue;

      const nextDice = [...diceLeft];
      const dIdx = nextDice.indexOf(die);
      nextDice.splice(dIdx, 1);

      for (const mv of moves) {
        const nextState = applySingleMove(curState, player, mv);
        const total = 1 + maxSatisfiedDice(nextState, nextDice);
        if (total > best) {
          best = total;
          if (best === diceLeft.length) {
            memo.set(key, best);
            return best;
          }
        }
      }
    }

    memo.set(key, best);
    return best;
  }

  const maxTotal = maxSatisfiedDice(state, remainingDice);
  if (maxTotal === 0) {
    return { validOrigins, byOrigin, hasAnyLegalMove: false };
  }

  // Rule: When 2 distinct dice remain and only 1 die can be played, must play the higher die if possible
  let requiredSingleDie: number | null = null;
  if (
    maxTotal === 1 &&
    remainingDice.length === 2 &&
    remainingDice[0] !== remainingDice[1]
  ) {
    const hiDie = Math.max(remainingDice[0], remainingDice[1]);
    if (getSingleDieMoves(state, player, hiDie).length > 0) {
      requiredSingleDie = hiDie;
    }
  }

  const seenKey = new Set<string>();

  interface ChainNode {
    origin: MoveOrigin;
    pos: MoveDest;
    board: CoreBoardState;
    diceLeft: number[];
    steps: SingleMove[];
  }

  let currentLayer: ChainNode[] = [];

  // Pass 1: Collect EVERY legal 1-die move across ALL checkers (sorted high-die first)
  const sortedInitialDice = [...remainingDice].sort((a, b) => b - a);
  const initialUniqueDice = Array.from(new Set(sortedInitialDice));

  for (const die of initialUniqueDice) {
    if (requiredSingleDie !== null && die !== requiredSingleDie) continue;

    const moves = getSingleDieMoves(state, player, die);
    if (moves.length === 0) continue;

    const nextDice = [...remainingDice];
    const dIdx = nextDice.indexOf(die);
    nextDice.splice(dIdx, 1);

    for (const mv of moves) {
      const nextState = applySingleMove(state, player, mv);
      const totalReachable = 1 + maxSatisfiedDice(nextState, nextDice);
      if (totalReachable !== maxTotal) continue;

      validOrigins.add(mv.from);

      const singleKey = `${mv.from}->${mv.to}`;
      if (!seenKey.has(singleKey)) {
        seenKey.add(singleKey);
        const list = byOrigin.get(mv.from) || [];
        list.push({
          from: mv.from,
          to: mv.to,
          steps: [mv],
          isCombined: false,
          hasHit: mv.isHit,
        });
        byOrigin.set(mv.from, list);
      }

      if (
        mv.to !== 'off' &&
        nextDice.length > 0 &&
        getBorneOffCount(nextState, player) < 15
      ) {
        currentLayer.push({
          origin: mv.from,
          pos: mv.to,
          board: nextState,
          diceLeft: nextDice,
          steps: [mv],
        });
      }
    }
  }

  // Pass 2: Breadth-first same-checker chaining (2, 3, 4 dice in one click/drag)
  // BFS guarantees shorter chains always take priority if two lengths reach the same destination (e.g. bear-off)
  while (currentLayer.length > 0) {
    const nextLayer: ChainNode[] = [];
    const seenChainNode = new Set<string>();

    for (const node of currentLayer) {
      if (node.pos === 'off' || node.diceLeft.length === 0) continue;

      const sortedLeft = [...node.diceLeft].sort((a, b) => b - a);
      const uniqueLeft = Array.from(new Set(sortedLeft));

      for (const die of uniqueLeft) {
        const moves = getSingleDieMoves(node.board, player, die);
        if (moves.length === 0) continue;

        const nextDice = [...node.diceLeft];
        const dIdx = nextDice.indexOf(die);
        nextDice.splice(dIdx, 1);

        for (const mv of moves) {
          // Only chain the SAME checker from its current landed position
          if (mv.from !== node.pos) continue;

          const nextState = applySingleMove(node.board, player, mv);
          const stepsUsed = node.steps.length + 1;
          if (stepsUsed + maxSatisfiedDice(nextState, nextDice) !== maxTotal) {
            continue;
          }

          const nextSteps = [...node.steps, mv];
          const combKey = `${node.origin}->${mv.to}`;
          if (!seenKey.has(combKey)) {
            seenKey.add(combKey);
            const list = byOrigin.get(node.origin) || [];
            list.push({
              from: node.origin,
              to: mv.to,
              steps: nextSteps,
              isCombined: true,
              hasHit: nextSteps.some((st) => st.isHit),
            });
            byOrigin.set(node.origin, list);
          }

          if (
            mv.to !== 'off' &&
            nextDice.length > 0 &&
            getBorneOffCount(nextState, player) < 15
          ) {
            const nodeSig = `${node.origin}|${mv.to}|${boardSignature(nextState, nextDice)}`;
            if (!seenChainNode.has(nodeSig)) {
              seenChainNode.add(nodeSig);
              nextLayer.push({
                origin: node.origin,
                pos: mv.to,
                board: nextState,
                diceLeft: nextDice,
                steps: nextSteps,
              });
            }
          }
        }
      }
    }

    currentLayer = nextLayer;
  }

  return { validOrigins, byOrigin, hasAnyLegalMove: validOrigins.size > 0 };
}

export function calculatePipCount(state: CoreBoardState, player: PlayerColor): number {
  let pips = 0;
  if (player === 'white') {
    pips += state.barWhite * 25;
    for (let i = 0; i < 24; i++) {
      if (state.points[i] > 0) {
        pips += state.points[i] * (i + 1);
      }
    }
  } else {
    pips += state.barBlack * 25;
    for (let i = 0; i < 24; i++) {
      if (state.points[i] < 0) {
        pips += -state.points[i] * (24 - i);
      }
    }
  }
  return pips;
}

export function determineWinMultiplier(
  state: CoreBoardState,
  winner: PlayerColor
): { multiplier: 1 | 2 | 3; winType: WinType } {
  const loser = opponentOf(winner);
  const loserBorneOff = getBorneOffCount(state, loser);
  if (loserBorneOff > 0) {
    return { multiplier: 1, winType: 'normal' };
  }

  // Check for Backgammon (loser on bar OR inside winner's home board)
  if (getBarCount(state, loser) > 0) {
    return { multiplier: 3, winType: 'backgammon' };
  }

  if (winner === 'white') {
    // Winner's home board is indices 0..5
    for (let i = 0; i <= 5; i++) {
      if (state.points[i] < 0) {
        return { multiplier: 3, winType: 'backgammon' };
      }
    }
  } else {
    // Winner's home board is indices 18..23
    for (let i = 18; i <= 23; i++) {
      if (state.points[i] > 0) {
        return { multiplier: 3, winType: 'backgammon' };
      }
    }
  }

  return { multiplier: 2, winType: 'gammon' };
}

export function canOfferDouble(state: MatchState, player: PlayerColor): boolean {
  if (!state.useDoublingCube) return false;
  if (state.phase !== 'rolling') return false;
  if (state.turn !== player) return false;
  if (state.isCrawfordGame) return false;
  if (state.cubeValue >= 64) return false;
  if (state.cubeOwner !== 'center' && state.cubeOwner !== player) return false;
  // In multi-point match, don't offer if player's current cube already wins the match (unless 1-point game where cube is fun/allowed)
  if (state.targetScore > 1) {
    const myScore = player === 'white' ? state.scoreWhite : state.scoreBlack;
    if (myScore + state.cubeValue >= state.targetScore) return false;
  }
  return true;
}

/** Finish a round and compute updated match scores, Crawford state, and whether match is over. */
export function resolveRoundVictory(
  state: MatchState,
  winner: PlayerColor,
  pointsAwarded: number,
  winType: WinType,
  note: string
): MatchState {
  const nextWhite = state.scoreWhite + (winner === 'white' ? pointsAwarded : 0);
  const nextBlack = state.scoreBlack + (winner === 'black' ? pointsAwarded : 0);

  const reachedTarget =
    (winner === 'white' && nextWhite >= state.targetScore) ||
    (winner === 'black' && nextBlack >= state.targetScore);

  return {
    ...state,
    scoreWhite: nextWhite,
    scoreBlack: nextBlack,
    phase: reachedTarget ? 'match_over' : 'round_over',
    remainingDice: [],
    doubleOfferedBy: 'none',
    lastRoundWinner: winner,
    lastRoundPoints: pointsAwarded,
    lastWinType: winType,
    matchWinner: reachedTarget ? winner : 'none',
    lastActionNote: note,
    turnUndoStack: [],
  };
}

/** Start the next hand in a multi-point match while preserving scores and Crawford rule. */
export function startNextRound(state: MatchState): MatchState {
  const board = createInitialBoard();
  const nextRoundNumber = state.roundNumber + 1;
  const isOneAway =
    state.targetScore > 1 &&
    (state.scoreWhite === state.targetScore - 1 || state.scoreBlack === state.targetScore - 1);

  const isCrawfordGame = !state.crawfordUsed && isOneAway;
  const crawfordUsed = state.crawfordUsed || isCrawfordGame;

  // Alternate starting player or let previous round winner start
  const nextStarter: PlayerColor =
    state.lastRoundWinner === 'white' || state.lastRoundWinner === 'black'
      ? state.lastRoundWinner
      : 'white';

  return {
    ...state,
    ...board,
    turn: nextStarter,
    phase: 'rolling',
    dice: [],
    remainingDice: [],
    cubeValue: 1,
    cubeOwner: 'center',
    doubleOfferedBy: 'none',
    roundNumber: nextRoundNumber,
    crawfordUsed,
    isCrawfordGame,
    lastRoundWinner: 'none',
    lastRoundPoints: 0,
    lastWinType: 'none',
    matchWinner: 'none',
    lastActionNote: isCrawfordGame
      ? `دست ${nextRoundNumber} (قانون کرافورد — دابل در این دست غیرفعال است)`
      : `دست ${nextRoundNumber} آغاز شد؛ برای ریختن تاس کلیک کنید.`,
    turnUndoStack: [],
    lastMoveHighlight: null,
  };
}

/** Execute a list of validated steps (1 or more dice) and update match state. */
export function executeStepsOnState(
  state: MatchState,
  steps: SingleMove[],
  playerLabel: string
): { nextState: MatchState; anyHit: boolean; anyBearOff: boolean; handWon: boolean } {
  let curBoard: CoreBoardState = {
    points: state.points.slice(),
    barWhite: state.barWhite,
    barBlack: state.barBlack,
    borneOffWhite: state.borneOffWhite,
    borneOffBlack: state.borneOffBlack,
  };

  const nextRemaining = state.remainingDice.slice();
  const undoStack = [...(state.turnUndoStack || [])];

  // Push snapshot before executing these steps so Undo reverts cleanly
  undoStack.push({
    points: state.points.slice(),
    barWhite: state.barWhite,
    barBlack: state.barBlack,
    borneOffWhite: state.borneOffWhite,
    borneOffBlack: state.borneOffBlack,
    remainingDice: state.remainingDice.slice(),
  });

  let anyHit = false;
  let anyBearOff = false;

  for (const step of steps) {
    if (step.isHit) anyHit = true;
    if (step.to === 'off') anyBearOff = true;
    curBoard = applySingleMove(curBoard, state.turn, step);
    const dieIdx = nextRemaining.indexOf(step.die);
    if (dieIdx !== -1) {
      nextRemaining.splice(dieIdx, 1);
    }
  }

  const lastStep = steps[steps.length - 1];
  const highlight = lastStep ? { from: steps[0].from, to: lastStep.to } : null;

  // Check if player just won the hand by bearing off all 15 checkers
  if (getBorneOffCount(curBoard, state.turn) >= 15) {
    const { multiplier, winType } = determineWinMultiplier(curBoard, state.turn);
    const pts = multiplier * state.cubeValue;
    const winLabel =
      winType === 'backgammon'
        ? 'بک‌گمون (۳ برابر)'
        : winType === 'gammon'
        ? 'مارس (۲ برابر)'
        : 'برد عادی';
    const nextMatch = resolveRoundVictory(
      { ...state, ...curBoard, lastMoveHighlight: highlight },
      state.turn,
      pts,
      winType,
      `${playerLabel} این دست را با ${winLabel} (+${pts} امتیاز) برد!`
    );
    return { nextState: nextMatch, anyHit, anyBearOff, handWon: true };
  }

  // Check if remaining dice still have legal moves
  const stillHasMoves =
    nextRemaining.length > 0 &&
    computeAllLegalTurnSequences(curBoard, state.turn, nextRemaining).length > 0;

  if (!stillHasMoves) {
    // End of turn -> keep phase 'moving' ONLY if user wants to review/undo?
    // Actually in smooth Backgammon UX, we can allow Undo until user clicks "تأیید نوبت" OR auto-advance when 0 dice left?
    // Better UX: If there is at least 1 move done in turnUndoStack, let's check:
    // If we provide a crisp "تأیید نوبت" (Confirm Turn) button when remainingDice === 0 or no moves left, the player ALWAYS has a chance to Undo their move before handing over the turn!
    // Wait: What if a player prefers fast play? Clicking "تأیید نوبت" OR clicking the dice/next-turn button immediately passes the turn — and when 0 legal moves exist right after rolling (blocked on bar), auto-pass after short notice!
    return {
      nextState: {
        ...state,
        ...curBoard,
        remainingDice: [],
        lastMoveHighlight: highlight,
        turnUndoStack: undoStack,
        lastActionNote: anyHit
          ? `${playerLabel} مهره حریف را زد! برای پایان نوبت «تأیید نوبت» را بزنید یا بازگشت کنید.`
          : 'حرکت‌های این نوبت کامل شد؛ «تأیید نوبت» یا «بازگشت حرکت» را بزنید.',
      },
      anyHit,
      anyBearOff,
      handWon: false,
    };
  }

  return {
    nextState: {
      ...state,
      ...curBoard,
      remainingDice: nextRemaining,
      lastMoveHighlight: highlight,
      turnUndoStack: undoStack,
      lastActionNote: anyHit
        ? `${playerLabel} مهره حریف را زد! ادامه حرکت را انجام دهید.`
        : `تاس‌های باقی‌مانده: ${nextRemaining.join(' و ')}`,
    },
    anyHit,
    anyBearOff,
    handWon: false,
  };
}

export function undoLastStepInTurn(state: MatchState): MatchState {
  const stack = state.turnUndoStack || [];
  if (stack.length === 0 || state.phase !== 'moving') return state;

  const prev = stack[stack.length - 1];
  return {
    ...state,
    points: prev.points.slice(),
    barWhite: prev.barWhite,
    barBlack: prev.barBlack,
    borneOffWhite: prev.borneOffWhite,
    borneOffBlack: prev.borneOffBlack,
    remainingDice: prev.remainingDice.slice(),
    turnUndoStack: stack.slice(0, -1),
    lastMoveHighlight: null,
    lastActionNote: 'حرکت قبلی بازگردانده شد.',
  };
}

export function commitTurnToOpponent(state: MatchState): MatchState {
  const nextTurn = opponentOf(state.turn);
  return {
    ...state,
    turn: nextTurn,
    phase: 'rolling',
    dice: [],
    remainingDice: [],
    turnUndoStack: [],
    lastMoveHighlight: null,
    lastActionNote:
      nextTurn === 'white'
        ? 'نوبت مهره سفید (عاجی) است؛ تاس بریزید.'
        : 'نوبت مهره سیاه (آبنوس) است؛ تاس بریزید.',
  };
}

export function toPersianDigits(val: number | string): string {
  const persian = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'];
  return String(val).replace(/\d/g, (d) => persian[Number(d)]);
}

function sameNumberArray(a: number[], b: number[], ignoreOrder = false): boolean {
  if (a.length !== b.length) return false;
  if (!ignoreOrder) {
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) return false;
    }
    return true;
  }
  const sa = [...a].sort((x, y) => x - y);
  const sb = [...b].sort((x, y) => x - y);
  for (let i = 0; i < sa.length; i++) {
    if (sa[i] !== sb[i]) return false;
  }
  return true;
}

export function isCanonicalMatchStateEqual(a: MatchState, b: MatchState): boolean {
  return (
    sameNumberArray(a.points, b.points, false) &&
    a.barWhite === b.barWhite &&
    a.barBlack === b.barBlack &&
    a.borneOffWhite === b.borneOffWhite &&
    a.borneOffBlack === b.borneOffBlack &&
    a.turn === b.turn &&
    a.phase === b.phase &&
    sameNumberArray(a.dice, b.dice, false) &&
    sameNumberArray(a.remainingDice, b.remainingDice, true) &&
    a.cubeValue === b.cubeValue &&
    a.cubeOwner === b.cubeOwner &&
    a.doubleOfferedBy === b.doubleOfferedBy &&
    a.targetScore === b.targetScore &&
    a.useDoublingCube === b.useDoublingCube &&
    a.scoreWhite === b.scoreWhite &&
    a.scoreBlack === b.scoreBlack &&
    a.roundNumber === b.roundNumber &&
    a.crawfordUsed === b.crawfordUsed &&
    a.isCrawfordGame === b.isCrawfordGame &&
    a.lastRoundWinner === b.lastRoundWinner &&
    a.lastRoundPoints === b.lastRoundPoints &&
    a.lastWinType === b.lastWinType &&
    a.matchWinner === b.matchWinner
  );
}

/**
 * Validates that transitioning from `cur` to `next` under `eventType` by `actorRole`
 * obeys official Backgammon rules, turn order, and scoring invariants.
 */
export function validateMatchStateTransition(
  cur: MatchState,
  next: MatchState,
  actorRole: PlayerColor,
  eventType: string,
  turnHistory: TurnSnapshot[] = []
): boolean {
  if (cur.phase === 'match_over') return false;
  if (cur.targetScore !== next.targetScore || cur.useDoublingCube !== next.useDoublingCube) {
    return false;
  }

  if (eventType === 'resign') {
    if (cur.phase === 'round_over') return false;
    const winner = opponentOf(actorRole);
    const winnerScore = winner === 'white' ? cur.scoreWhite : cur.scoreBlack;
    const handResign = resolveRoundVictory(cur, winner, cur.cubeValue, 'resign', '');
    const pointsNeeded = Math.max(cur.cubeValue, cur.targetScore - winnerScore);
    const matchResign = resolveRoundVictory(cur, winner, pointsNeeded, 'resign', '');
    return (
      isCanonicalMatchStateEqual(handResign, next) ||
      isCanonicalMatchStateEqual(matchResign, next)
    );
  }

  if (eventType === 'next_round') {
    if (cur.phase !== 'round_over') return false;
    return isCanonicalMatchStateEqual(startNextRound(cur), next);
  }

  if (eventType === 'double_offer') {
    if (!canOfferDouble(cur, actorRole)) return false;
    const expected: MatchState = {
      ...cur,
      phase: 'double_offered',
      doubleOfferedBy: actorRole,
    };
    return isCanonicalMatchStateEqual(expected, next);
  }

  if (eventType === 'double_accept') {
    if (
      cur.phase !== 'double_offered' ||
      cur.doubleOfferedBy === 'none' ||
      actorRole === cur.doubleOfferedBy
    ) {
      return false;
    }
    const expected: MatchState = {
      ...cur,
      cubeValue: cur.cubeValue * 2,
      cubeOwner: actorRole,
      phase: 'rolling',
      doubleOfferedBy: 'none',
    };
    return isCanonicalMatchStateEqual(expected, next);
  }

  if (eventType === 'double_drop') {
    if (
      cur.phase !== 'double_offered' ||
      cur.doubleOfferedBy === 'none' ||
      actorRole === cur.doubleOfferedBy
    ) {
      return false;
    }
    const expected = resolveRoundVictory(cur, cur.doubleOfferedBy, cur.cubeValue, 'drop', '');
    return isCanonicalMatchStateEqual(expected, next);
  }

  if (eventType === 'turn_end') {
    if (cur.phase !== 'moving' || actorRole !== cur.turn) return false;
    const legal = getLegalMoveOptions(cur, cur.turn, cur.remainingDice);
    if (legal.hasAnyLegalMove) return false;
    return isCanonicalMatchStateEqual(commitTurnToOpponent(cur), next);
  }

  if (eventType === 'undo') {
    if (cur.phase !== 'moving' || actorRole !== cur.turn || turnHistory.length === 0) {
      return false;
    }
    const prev = turnHistory[turnHistory.length - 1];
    const expected: MatchState = {
      ...cur,
      points: prev.points,
      barWhite: prev.barWhite,
      barBlack: prev.barBlack,
      borneOffWhite: prev.borneOffWhite,
      borneOffBlack: prev.borneOffBlack,
      remainingDice: prev.remainingDice,
    };
    return isCanonicalMatchStateEqual(expected, next);
  }

  if (
    eventType === 'move' ||
    eventType === 'hit' ||
    eventType === 'bear_off' ||
    eventType === 'round_over' ||
    eventType === 'match_over'
  ) {
    if (cur.phase !== 'moving' || actorRole !== cur.turn) return false;
    const legal = getLegalMoveOptions(cur, cur.turn, cur.remainingDice);
    for (const opts of legal.byOrigin.values()) {
      for (const opt of opts) {
        const { nextState } = executeStepsOnState(cur, opt.steps, '');
        if (isCanonicalMatchStateEqual(nextState, next)) {
          return true;
        }
      }
    }
    return false;
  }

  return false;
}
