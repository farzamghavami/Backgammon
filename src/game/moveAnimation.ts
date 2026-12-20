import { CoreBoardState, PlayerColor } from './types';

export type BoardLocation = number | 'bar' | 'off';

export interface DiffCheckerMove {
  color: PlayerColor;
  from: BoardLocation;
  to: BoardLocation;
  fromStackIdx: number;
  toStackIdx: number;
  isHitToBar: boolean;
  isHitImpact: boolean;
}

interface EndpointSlot {
  loc: BoardLocation;
  stackIdx: number;
}

function getColorCountAtPoint(points: number[], idx: number, color: PlayerColor): number {
  const v = points[idx] || 0;
  return color === 'white' ? Math.max(0, v) : Math.max(0, -v);
}

function locationOrderValue(loc: BoardLocation, color: PlayerColor): number {
  if (loc === 'bar') return color === 'white' ? 24 : -1;
  if (loc === 'off') return color === 'white' ? -1 : 24;
  return loc;
}

function diffSingleColor(
  prev: CoreBoardState,
  next: CoreBoardState,
  color: PlayerColor
): Array<{
  color: PlayerColor;
  from: BoardLocation;
  to: BoardLocation;
  fromStackIdx: number;
  toStackIdx: number;
}> {
  const sources: EndpointSlot[] = [];
  const dests: EndpointSlot[] = [];

  // 24 points
  for (let i = 0; i < 24; i++) {
    const pCount = getColorCountAtPoint(prev.points, i, color);
    const nCount = getColorCountAtPoint(next.points, i, color);
    if (nCount < pCount) {
      const removed = pCount - nCount;
      for (let k = 0; k < removed; k++) {
        sources.push({ loc: i, stackIdx: Math.min(4, pCount - 1 - k) });
      }
    } else if (nCount > pCount) {
      const added = nCount - pCount;
      for (let k = 0; k < added; k++) {
        dests.push({ loc: i, stackIdx: Math.min(4, pCount + k) });
      }
    }
  }

  // Bar
  const prevBar = color === 'white' ? prev.barWhite : prev.barBlack;
  const nextBar = color === 'white' ? next.barWhite : next.barBlack;
  if (nextBar < prevBar) {
    for (let k = 0; k < prevBar - nextBar; k++) {
      sources.push({ loc: 'bar', stackIdx: 0 });
    }
  } else if (nextBar > prevBar) {
    for (let k = 0; k < nextBar - prevBar; k++) {
      dests.push({ loc: 'bar', stackIdx: 0 });
    }
  }

  // Bear-off
  const prevOff = color === 'white' ? prev.borneOffWhite : prev.borneOffBlack;
  const nextOff = color === 'white' ? next.borneOffWhite : next.borneOffBlack;
  if (nextOff < prevOff) {
    for (let k = 0; k < prevOff - nextOff; k++) {
      sources.push({ loc: 'off', stackIdx: 0 });
    }
  } else if (nextOff > prevOff) {
    for (let k = 0; k < nextOff - prevOff; k++) {
      dests.push({ loc: 'off', stackIdx: 0 });
    }
  }

  if (sources.length === 0 || sources.length !== dests.length) {
    return [];
  }

  // Sort along natural forward direction so multi-checker updates pair cleanly
  const dirSign = color === 'white' ? -1 : 1;
  sources.sort(
    (a, b) =>
      (locationOrderValue(b.loc, color) - locationOrderValue(a.loc, color)) * -dirSign
  );
  dests.sort(
    (a, b) =>
      (locationOrderValue(b.loc, color) - locationOrderValue(a.loc, color)) * -dirSign
  );

  return sources.map((src, i) => ({
    color,
    from: src.loc,
    to: dests[i].loc,
    fromStackIdx: src.stackIdx,
    toStackIdx: dests[i].stackIdx,
  }));
}

/**
 * Computes exact checker transitions between two board snapshots.
 * Works identically for WebSocket live moves, Firestore snapshots, AI steps, local 2P, hits, and undo.
 */
export function diffBoardCheckerMoves(
  prev: CoreBoardState,
  next: CoreBoardState
): DiffCheckerMove[] {
  if (prev.points.length !== 24 || next.points.length !== 24) return [];

  const whiteMoves = diffSingleColor(prev, next, 'white');
  const blackMoves = diffSingleColor(prev, next, 'black');
  const combined = [...whiteMoves, ...blackMoves];

  // Ignore board resets / full-game reloads (too many simultaneous changes)
  if (combined.length === 0 || combined.length > 5) {
    return [];
  }

  const hitOrigins = new Set<number>();
  for (const m of combined) {
    if (m.to === 'bar' && typeof m.from === 'number') {
      hitOrigins.add(m.from);
    }
  }

  return combined.map((m) => ({
    ...m,
    isHitToBar: m.to === 'bar' && typeof m.from === 'number',
    isHitImpact: typeof m.to === 'number' && hitOrigins.has(m.to),
  }));
}
