import {
  calculatePipCount,
  canPlayerBearOff,
  computeAllLegalTurnSequences,
  countAtPoint,
  expandDice,
  getBarCount,
  getBorneOffCount,
  opponentOf,
} from './engine';
import {
  AIDifficulty,
  CoreBoardState,
  MatchState,
  MoveSequence,
  PlayerColor,
  SingleMove,
} from './types';

// All 21 distinct dice rolls with exact weights out of 36 (1 for doubles, 2 for non-doubles)
const ALL_21_ROLLS: ReadonlyArray<{ dice: [number, number]; weight: number }> = [
  { dice: [6, 5], weight: 2 },
  { dice: [6, 4], weight: 2 },
  { dice: [6, 3], weight: 2 },
  { dice: [6, 2], weight: 2 },
  { dice: [6, 1], weight: 2 },
  { dice: [5, 4], weight: 2 },
  { dice: [5, 3], weight: 2 },
  { dice: [5, 2], weight: 2 },
  { dice: [5, 1], weight: 2 },
  { dice: [4, 3], weight: 2 },
  { dice: [4, 2], weight: 2 },
  { dice: [4, 1], weight: 2 },
  { dice: [3, 2], weight: 2 },
  { dice: [3, 1], weight: 2 },
  { dice: [2, 1], weight: 2 },
  { dice: [6, 6], weight: 1 },
  { dice: [5, 5], weight: 1 },
  { dice: [4, 4], weight: 1 },
  { dice: [3, 3], weight: 1 },
  { dice: [2, 2], weight: 1 },
  { dice: [1, 1], weight: 1 },
];

// Championship opening plays expressed in player-relative 1..24 distances (24 = furthest back, 1 = ace point)
const OPENING_BOOK: Record<string, Array<[number, number]>> = {
  '3-1': [
    [8, 5],
    [6, 5],
  ],
  '6-1': [
    [13, 7],
    [8, 7],
  ],
  '4-2': [
    [8, 4],
    [6, 4],
  ],
  '5-3': [
    [8, 3],
    [6, 3],
  ],
  '6-5': [
    [24, 18],
    [18, 13],
  ],
  '6-4': [
    [24, 18],
    [18, 14],
  ],
  '6-3': [
    [24, 18],
    [13, 10],
  ],
  '6-2': [
    [24, 18],
    [13, 11],
  ],
  '5-4': [
    [24, 20],
    [13, 8],
  ],
  '5-2': [
    [24, 22],
    [13, 8],
  ],
  '5-1': [
    [24, 23],
    [13, 8],
  ],
  '4-3': [
    [24, 20],
    [13, 10],
  ],
  '4-1': [
    [24, 23],
    [13, 9],
  ],
  '3-2': [
    [24, 21],
    [13, 11],
  ],
  '2-1': [
    [24, 23],
    [13, 11],
  ],
};

// Strategic point values indexed by player-relative distance (1..24)
// 5-point (golden point), 7-point (bar), 4-point, 6-point, 3-point, plus golden anchors (20, 21)
const MADE_POINT_VALUE = [
  0, // unused 0
  2.0, // 1-point (ace — valuable mostly when blitzing/closed board, bad to bury early)
  7.0, // 2-point
  12.5, // 3-point
  16.5, // 4-point
  22.5, // 5-point (Golden Point)
  14.5, // 6-point
  17.5, // 7-point (Bar Point)
  10.5, // 8-point
  6.5, // 9-point
  4.5, // 10-point
  4.0, // 11-point
  4.5, // 12-point
  8.0, // 13-point (Midpoint)
  3.0, // 14-point
  3.0, // 15-point
  3.5, // 16-point
  5.0, // 17-point
  12.5, // 18-point (Opponent's bar point anchor)
  9.0, // 19-point
  19.5, // 20-point (Golden Anchor — opponent's 5-point)
  16.0, // 21-point (Opponent's 4-point anchor)
  11.5, // 22-point (Opponent's 3-point anchor)
  7.5, // 23-point (Opponent's 2-point anchor)
  5.0, // 24-point (Opponent's 1-point anchor)
];

function isContactPosition(state: CoreBoardState): boolean {
  if (state.barWhite > 0 || state.barBlack > 0) return true;
  let highestWhite = -1;
  let lowestBlack = 24;
  for (let i = 0; i < 24; i++) {
    const v = state.points[i];
    if (v > 0 && i > highestWhite) highestWhite = i;
    if (v < 0 && i < lowestBlack) lowestBlack = i;
  }
  return highestWhite > lowestBlack;
}

function distToIdx(dist: number, player: PlayerColor): number {
  return player === 'white' ? dist - 1 : 24 - dist;
}

function boardResultKey(s: CoreBoardState): string {
  return `${s.points.join(',')}|${s.barWhite},${s.barBlack}|${s.borneOffWhite},${s.borneOffBlack}`;
}

function isPureOpeningBoardForPlayer(state: CoreBoardState, player: PlayerColor): boolean {
  if (state.barWhite > 0 || state.barBlack > 0) return false;
  if (state.borneOffWhite > 0 || state.borneOffBlack > 0) return false;
  // Player's own checkers must still be in exact starting configuration (24:2, 13:5, 8:3, 6:5)
  const pts = state.points;
  return (
    countAtPoint(pts, distToIdx(24, player), player) === 2 &&
    countAtPoint(pts, distToIdx(13, player), player) === 5 &&
    countAtPoint(pts, distToIdx(8, player), player) === 3 &&
    countAtPoint(pts, distToIdx(6, player), player) === 5
  );
}

/**
 * Exact count of opponent rolls (out of 36) that can hit a blot of `victim` standing at `blotIdx`.
 * Accounts for bar re-entry constraints, blocked intermediate points, and doubles.
 */
function countExactHittingRolls(
  state: CoreBoardState,
  victim: PlayerColor,
  blotIdx: number
): number {
  const attacker = opponentOf(victim);
  const attackerBar = getBarCount(state, attacker);
  const pts = state.points;
  const victimDist = victim === 'white' ? blotIdx + 1 : 24 - blotIdx;

  // Helper: is board index blocked by victim (2+ victim checkers)?
  const isBlocked = (idx: number): boolean => {
    if (idx < 0 || idx > 23) return true;
    const v = pts[idx];
    return victim === 'white' ? v >= 2 : v <= -2;
  };

  // Helper: does attacker have a checker at `step` distance behind `blotIdx`?
  // Attacker approaches white's blot from lower indices (blotIdx - step), black's blot from higher indices (blotIdx + step)
  const dirFromBlot = victim === 'white' ? -1 : 1;
  const hasAttackerAtStep = (step: number): boolean => {
    const srcIdx = blotIdx + dirFromBlot * step;
    if (srcIdx < 0 || srcIdx > 23) return false;
    const v = pts[srcIdx];
    return attacker === 'white' ? v > 0 : v < 0;
  };

  // Special case: attacker has checkers on the bar
  if (attackerBar > 0) {
    // Attacker enters victim's home board (victimDist 1..6) using die = victimDist
    let hitRolls = 0;
    for (let d1 = 1; d1 <= 6; d1++) {
      for (let d2 = d1; d2 <= 6; d2++) {
        const weight = d1 === d2 ? 1 : 2;
        let hits = false;

        if (victimDist <= 6) {
          // Direct bar entry hit on blot
          if (d1 === victimDist || d2 === victimDist) {
            hits = true;
          } else if (attackerBar === 1) {
            // Enter with one die, then hit with the other (or double)
            const enter1Idx = distToIdx(d1, victim);
            const enter2Idx = distToIdx(d2, victim);
            if (!isBlocked(enter1Idx) && d1 + d2 === victimDist) hits = true;
            if (!isBlocked(enter2Idx) && d1 + d2 === victimDist) hits = true;
            if (d1 === d2 && !isBlocked(enter1Idx)) {
              // 2x, 3x, 4x from bar
              for (let mult = 2; mult <= 4; mult++) {
                if (d1 * mult === victimDist) {
                  let clear = true;
                  for (let k = 1; k < mult; k++) {
                    if (isBlocked(distToIdx(d1 * k, victim))) {
                      clear = false;
                      break;
                    }
                  }
                  if (clear) hits = true;
                }
              }
            }
          }
        } else if (attackerBar === 1) {
          // Blot outside victim's home board: attacker must enter with one die and hit with remaining die(s)
          const enter1Idx = distToIdx(d1, victim);
          const enter2Idx = distToIdx(d2, victim);
          if (d1 !== d2) {
            // Enter with d1, then move board checker by d2 -> hit if hasAttackerAtStep(d2) or entered checker hits
            if (!isBlocked(enter1Idx)) {
              if (d1 + d2 === victimDist || hasAttackerAtStep(d2)) hits = true;
            }
            if (!isBlocked(enter2Idx)) {
              if (d1 + d2 === victimDist || hasAttackerAtStep(d1)) hits = true;
            }
          } else {
            // Double: enter with 1 die, 3 dice left!
            if (!isBlocked(enter1Idx)) {
              for (let mult = 2; mult <= 4; mult++) {
                if (d1 * mult === victimDist) {
                  let clear = true;
                  for (let k = 1; k < mult; k++) {
                    if (isBlocked(distToIdx(d1 * k, victim))) {
                      clear = false;
                      break;
                    }
                  }
                  if (clear) hits = true;
                }
              }
              if (!hits) {
                for (let mult = 1; mult <= 3; mult++) {
                  const step = d1 * mult;
                  if (hasAttackerAtStep(step)) {
                    let clear = true;
                    for (let k = 1; k < mult; k++) {
                      if (isBlocked(blotIdx + dirFromBlot * (step - d1 * k))) {
                        clear = false;
                        break;
                      }
                    }
                    if (clear) hits = true;
                  }
                }
              }
            }
          }
        }

        if (hits) hitRolls += weight;
      }
    }
    return hitRolls;
  }

  // Normal case: attacker has no checkers on bar
  let hitRolls = 0;
  for (let d1 = 1; d1 <= 6; d1++) {
    for (let d2 = d1; d2 <= 6; d2++) {
      const weight = d1 === d2 ? 1 : 2;
      let hits = false;

      if (hasAttackerAtStep(d1) || hasAttackerAtStep(d2)) {
        hits = true;
      } else if (d1 !== d2) {
        // Two-die indirect hit (d1 + d2), requires at least one intermediate point unblocked
        const sum = d1 + d2;
        if (hasAttackerAtStep(sum)) {
          const mid1 = blotIdx + dirFromBlot * d2; // src -> src + d1 = blot - d2
          const mid2 = blotIdx + dirFromBlot * d1; // src -> src + d2 = blot - d1
          if (!isBlocked(mid1) || !isBlocked(mid2)) {
            hits = true;
          }
        }
      } else {
        // Double: 2*d, 3*d, 4*d with unblocked stepping stones
        for (let mult = 2; mult <= 4; mult++) {
          const step = d1 * mult;
          if (hasAttackerAtStep(step)) {
            let clear = true;
            for (let k = 1; k < mult; k++) {
              if (isBlocked(blotIdx + dirFromBlot * (d1 * k))) {
                clear = false;
                break;
              }
            }
            if (clear) {
              hits = true;
              break;
            }
          }
        }
      }

      if (hits) hitRolls += weight;
    }
  }

  return hitRolls;
}

/**
 * Pure Race / Bear-off evaluation (no contact remaining).
 * Models effective pip count, bear-off wastage, gap penalties, and gammon acceleration.
 */
function evaluateRacePosition(state: CoreBoardState, player: PlayerColor): number {
  const opp = opponentOf(player);
  const myOff = getBorneOffCount(state, player);
  const oppOff = getBorneOffCount(state, opp);

  if (myOff >= 15) return 100000;
  if (oppOff >= 15) return -100000;

  const evalSideWastage = (p: PlayerColor): number => {
    const off = getBorneOffCount(state, p);
    const pips = calculatePipCount(state, p);
    let wastage = 0;

    let highestHomeDist = 0;
    let homeCheckers = 0;
    let outerCheckers = 0;

    for (let dist = 1; dist <= 24; dist++) {
      const cnt = countAtPoint(state.points, distToIdx(dist, p), p);
      if (cnt === 0) continue;
      if (dist <= 6) {
        homeCheckers += cnt;
        if (dist > highestHomeDist) highestHomeDist = dist;
      } else {
        outerCheckers += cnt;
      }
    }

    // Effective pip penalties (Keith-inspired bear-off smoothness)
    const c1 = countAtPoint(state.points, distToIdx(1, p), p);
    const c2 = countAtPoint(state.points, distToIdx(2, p), p);
    const c3 = countAtPoint(state.points, distToIdx(3, p), p);

    // Excess checkers buried on low points waste high dice rolls
    if (c1 > 2) wastage += (c1 - 2) * 1.6;
    if (c2 > 2) wastage += (c2 - 2) * 0.9;
    if (c3 > 3) wastage += (c3 - 3) * 0.5;

    // Gentle penalty for mid-home gaps (3/4/5) only when stacked high — never large enough to discourage bearing off
    if (outerCheckers === 0 && highestHomeDist >= 5) {
      for (let d = 3; d < highestHomeDist; d++) {
        if (countAtPoint(state.points, distToIdx(d, p), p) === 0) {
          wastage += 0.45;
        }
      }
    }

    // Slight odd-checker parity adjustment (small enough that taking a checker off always wins)
    const remainingCheckers = 15 - off;
    if (outerCheckers === 0 && remainingCheckers > 1 && remainingCheckers % 2 === 1) {
      wastage += 0.35;
    }

    // Checkers still outside home board delay bearing off
    wastage += outerCheckers * 0.85;

    // Penalize leaving tall towers on 5/6 when bearing off
    if (outerCheckers === 0 && homeCheckers > 0) {
      for (let d = 4; d <= 6; d++) {
        const cnt = countAtPoint(state.points, distToIdx(d, p), p);
        if (cnt > 3) wastage += (cnt - 3) * 0.65;
      }
    }

    return pips + wastage;
  };

  const myEffPips = evalSideWastage(player);
  const oppEffPips = evalSideWastage(opp);

  let score = (oppEffPips - myEffPips) * 2.0;

  // Taking checkers off is worth ~half a roll (~13.5 score pts) — always prioritize clean bear-offs and Gammon wins
  const gammonBoost = oppOff === 0 ? 1.28 : 1.0;
  const saveGammonBoost = myOff === 0 ? 1.28 : 1.0;
  score += myOff * 13.5 * gammonBoost;
  score -= oppOff * 12.8 * saveGammonBoost;

  // Extra endgame precision when 1-2 checkers remain
  const myRem = 15 - myOff;
  const oppRem = 15 - oppOff;
  if (myRem === 1) score += 10;
  else if (myRem === 2) score += 4;
  if (oppRem === 1) score -= 10;
  else if (oppRem === 2) score -= 4;

  return score;
}

/**
 * Evaluates one side's contact position features (primes, anchors, blots, builders, blitzing).
 * Combined symmetrically as `sideScore(player) - sideScore(opp)` for principled Grandmaster play.
 */
function evaluateContactSide(
  state: CoreBoardState,
  player: PlayerColor,
  exactBlotHits: boolean
): number {
  const opp = opponentOf(player);
  const pts = state.points;

  const myBar = getBarCount(state, player);
  const oppBar = getBarCount(state, opp);
  const myOff = getBorneOffCount(state, player);
  const myPips = calculatePipCount(state, player);
  const oppPips = calculatePipCount(state, opp);

  // Find deepest opponent checker (measured in `player`'s 1..24 distance coordinates!)
  // An opponent checker in player's home board has small dist (1..6); if opp is on bar, dist = 0.
  let oppDeepestDistInMyCoords = 25;
  let oppTrappedCheckersCount = oppBar;
  if (oppBar > 0) {
    oppDeepestDistInMyCoords = 0;
  }
  for (let dist = 1; dist <= 24; dist++) {
    const cnt = countAtPoint(pts, distToIdx(dist, player), opp);
    if (cnt > 0) {
      if (dist < oppDeepestDistInMyCoords) oppDeepestDistInMyCoords = dist;
    }
  }

  // Count made home board points for both sides
  let myHomeMade = 0;
  let oppHomeMade = 0;
  for (let dist = 1; dist <= 6; dist++) {
    if (countAtPoint(pts, distToIdx(dist, player), player) >= 2) myHomeMade++;
    if (countAtPoint(pts, distToIdx(dist, opp), opp) >= 2) oppHomeMade++;
  }

  let score = 0;

  // 1) Racing pips (weighted gently during contact, stronger when ahead)
  score -= myPips * 0.62;

  // 2) Borne off checkers (if bearing off while contact remains)
  score += myOff * 16;

  // 3) Bar penalty scaled sharply by opponent's home board strength
  if (myBar > 0) {
    const enterFailureFactor = oppHomeMade >= 6 ? 6.5 : 1 + oppHomeMade * oppHomeMade * 0.24;
    score -= myBar * 24 * enterFailureFactor;
    if (myBar >= 2) {
      score -= (myBar - 1) * (14 + oppHomeMade * 6);
    }
  }

  // 4) Made points, Primes directly in front of opponent's back checkers, Anchors, Builders, and Blots
  let currentPrime = 0;
  let bestEffectivePrime = 0;
  let bestRawPrime = 0;
  let primeEndDist = 0;

  let myBackCheckersInOppHome = 0;
  let hasAdvancedAnchor = false;
  let homeBuilders = 0;
  let exposedBlotsCount = 0;

  const myBearingOff = canPlayerBearOff(state, player);

  for (let dist = 1; dist <= 24; dist++) {
    const idx = distToIdx(dist, player);
    const myCount = countAtPoint(pts, idx, player);

    if (dist >= 19 && myCount > 0) {
      myBackCheckersInOppHome += myCount;
    }

    if (myCount >= 2) {
      currentPrime++;
      if (currentPrime > bestRawPrime) bestRawPrime = currentPrime;

      // Is this prime actively trapping opponent's deepest checker(s)?
      // Opponent moves toward HIGHER `dist` in `player`'s coords (from dist 1..6 towards 24).
      // So a prime spanning points ABOVE `oppDeepestDistInMyCoords` blocks opponent from escaping!
      if (dist > oppDeepestDistInMyCoords) {
        // Count how many consecutive points of this prime lie in front of oppDeepestDistInMyCoords
        const primeStart = dist - currentPrime + 1;
        const effectiveLen =
          primeStart > oppDeepestDistInMyCoords
            ? currentPrime
            : dist - oppDeepestDistInMyCoords;
        if (effectiveLen > bestEffectivePrime) {
          bestEffectivePrime = effectiveLen;
          primeEndDist = dist;
        }
      }

      // Base strategic value of made point
      let ptVal = MADE_POINT_VALUE[dist];

      // Bonus for making inner-board points when opponent is on bar or trapped in our home board
      if (dist <= 6 && (oppBar > 0 || oppDeepestDistInMyCoords <= 6)) {
        ptVal *= 1.3;
      }

      // Track golden / high defensive anchors
      if (dist >= 18 && dist <= 22) {
        hasAdvancedAnchor = true;
      }

      score += ptVal;

      // Penalize burying checkers deep on the 1-point & 2-point early in contact
      if (!myBearingOff) {
        if (dist === 1 && myCount > 2) {
          score -= (myCount - 2) * (oppBar > 0 ? 3.5 : 8.0);
        } else if (dist === 2 && myCount > 3) {
          score -= (myCount - 3) * 4.5;
        }
      }

      // Penalize inflexible candlesticks (overstacked towers)
      if (dist !== 13 && myCount >= 5) {
        score -= (myCount - 4) * 3.5;
      } else if (dist === 13 && myCount >= 6) {
        score -= (myCount - 5) * 3.0;
      }

      // Spare checkers on 6..11 act as valuable builders aimed at home board & bar point
      if (dist >= 6 && dist <= 11 && myCount >= 3) {
        homeBuilders += Math.min(2, myCount - 2);
      }
    } else {
      currentPrime = 0;
    }

    // 5) Exposed blot evaluation
    if (myCount === 1) {
      // Safe if behind all opponent checkers (no opponent can reach this point)
      const isContactBlot = dist > oppDeepestDistInMyCoords;
      if (isContactBlot) {
        const hitRolls = exactBlotHits
          ? countExactHittingRolls(state, player, idx)
          : quickEstimateHittingRolls(state, player, idx);

        if (hitRolls > 0) {
          exposedBlotsCount++;
          const hitProb = hitRolls / 36; // 0..1

          // Cost of being sent to bar: pip loss + tempo loss + opponent's board lethality
          const pipLoss = 25 - dist;
          const boardLethality = 1 + oppHomeMade * 0.24 + (oppHomeMade >= 4 ? 0.5 : 0);
          // Being hit while ahead in the race hurts even more
          const raceLeadFactor = oppPips > myPips + 15 ? 1.25 : 1.0;

          // Blots in opponent's home board (dist 20..24) are much cheaper (splitting is often GOOD!)
          const splitDiscount = dist >= 20 ? 0.58 : dist >= 18 ? 0.72 : 1.0;

          // Blots left inside our OWN home board when opponent is on bar / anchored are very risky
          const homeDanger = dist <= 6 ? 1.22 : 1.0;

          const blotPenalty =
            hitProb *
            (18 + pipLoss * 1.45) *
            boardLethality *
            raceLeadFactor *
            splitDiscount *
            homeDanger;

          score -= blotPenalty;
        } else {
          // Zero-shot builder blot in outer board (safe builder!)
          if (dist >= 7 && dist <= 12) {
            homeBuilders += 1;
          }
          score -= 1.2;
        }
      } else {
        // Completely safe checker past all opponent contact
        if (dist >= 7 && dist <= 12) homeBuilders += 0.6;
      }
    }
  }

  // Multiple exposed blots simultaneously create compounding vulnerability (double hits / gammons)
  if (exposedBlotsCount >= 2) {
    score -= (exposedBlotsCount - 1) * (6.5 + oppHomeMade * 2.2);
  }

  // 6) Prime bonuses (heavily scaled when trapping opponent checkers!)
  if (bestEffectivePrime >= 3) {
    // Count how many opponent checkers are trapped behind this prime
    oppTrappedCheckersCount = oppBar;
    for (let d = 1; d < primeEndDist - bestEffectivePrime + 1; d++) {
      oppTrappedCheckersCount += countAtPoint(pts, distToIdx(d, player), opp);
    }
    const trapMult = Math.min(2.0, 0.85 + oppTrappedCheckersCount * 0.45);
    if (bestEffectivePrime >= 6) score += 76 * trapMult;
    else if (bestEffectivePrime === 5) score += 44 * trapMult;
    else if (bestEffectivePrime === 4) score += 21 * trapMult;
    else if (bestEffectivePrime === 3) score += 7 * trapMult;
  } else if (bestRawPrime >= 4) {
    // Prime with nobody behind it is still decent structure, just less crushing
    score += bestRawPrime === 5 ? 11 : bestRawPrime >= 6 ? 16 : 6;
  }

  // 7) Home board closure & blitz power when opponent is on the bar or trapped deep
  if (myHomeMade >= 4) {
    const blitzBonus =
      myHomeMade === 6 ? 28 : myHomeMade === 5 ? 16 : 7;
    if (oppBar > 0) {
      score += blitzBonus * (1.4 + oppBar * 0.45);
    } else if (oppDeepestDistInMyCoords <= 6) {
      score += blitzBonus * 0.85;
    }
  }

  // 8) Builder synergy when still building home board
  if (myHomeMade < 5) {
    score += Math.min(6, homeBuilders) * 2.4;
  }

  // 9) Escaping back checkers vs holding anchor
  if (myBackCheckersInOppHome === 0) {
    // Fully escaped! Huge freedom bonus if ahead or even in race
    score += 11;
  } else if (myBackCheckersInOppHome >= 3 && !hasAdvancedAnchor) {
    // Too many unanchored checkers stuck deep in opponent's home board (gammon danger!)
    score -= (myBackCheckersInOppHome - 2) * (8 + oppHomeMade * 2.5);
  }

  return score;
}

/**
 * Fast approximate hitting-roll estimator (0..36) used inside inner 1-ply opponent reply search
 * so 21-roll Expectimax finishes in ~20-50ms even on mobile browsers.
 */
function quickEstimateHittingRolls(
  state: CoreBoardState,
  victim: PlayerColor,
  blotIdx: number
): number {
  const attacker = opponentOf(victim);
  const attackerBar = getBarCount(state, attacker);
  const pts = state.points;
  const victimDist = victim === 'white' ? blotIdx + 1 : 24 - blotIdx;

  if (attackerBar > 0) {
    if (victimDist <= 6) {
      // 11 direct rolls out of 36 hit from bar, plus ~2-3 indirect combos if bar == 1
      return attackerBar === 1 ? 13 : 11;
    }
    return attackerBar === 1 ? 4 : 0;
  }

  const dirFromBlot = victim === 'white' ? -1 : 1;
  let directCount = 0;
  let indirectCount = 0;
  for (let step = 1; step <= 12; step++) {
    const srcIdx = blotIdx + dirFromBlot * step;
    if (srcIdx < 0 || srcIdx > 23) break;
    const v = pts[srcIdx];
    const hasAttacker = attacker === 'white' ? v > 0 : v < 0;
    if (hasAttacker) {
      if (step <= 6) directCount++;
      else indirectCount++;
    }
  }

  if (directCount === 0 && indirectCount === 0) return 0;

  // Approximate union probability out of 36
  let est = 0;
  if (directCount === 1) est = 11;
  else if (directCount === 2) est = 20;
  else if (directCount === 3) est = 27;
  else if (directCount >= 4) est = 32;

  est += indirectCount * 2.5;
  return Math.min(35, est);
}

/**
 * Master symmetric board evaluation from `player`'s perspective (higher = better for `player`).
 */
export function evaluateBoard(
  state: CoreBoardState,
  player: PlayerColor,
  exactBlotHits: boolean = true
): number {
  const opp = opponentOf(player);
  if (getBorneOffCount(state, player) >= 15) return 100000;
  if (getBorneOffCount(state, opp) >= 15) return -100000;

  if (!isContactPosition(state)) {
    return evaluateRacePosition(state, player);
  }

  return (
    evaluateContactSide(state, player, exactBlotHits) -
    evaluateContactSide(state, opp, exactBlotHits)
  );
}

/**
 * Deduplicates legal move sequences that lead to the identical resulting board state,
 * preferring cleaner ordering (hits / higher-point moves first).
 */
function deduplicateSequences(sequences: MoveSequence[]): MoveSequence[] {
  const seen = new Map<string, MoveSequence>();
  for (const seq of sequences) {
    const key = boardResultKey(seq.resultingState);
    if (!seen.has(key)) {
      seen.set(key, seq);
    }
  }
  return Array.from(seen.values());
}

/**
 * Checks if a grandmaster opening book play applies to the current board & roll.
 */
function lookupOpeningBookMove(
  state: CoreBoardState,
  player: PlayerColor,
  remainingDice: number[],
  sequences: MoveSequence[]
): SingleMove[] | null {
  if (remainingDice.length !== 2 || remainingDice[0] === remainingDice[1]) {
    return null;
  }
  if (!isPureOpeningBoardForPlayer(state, player)) {
    return null;
  }

  const hi = Math.max(remainingDice[0], remainingDice[1]);
  const lo = Math.min(remainingDice[0], remainingDice[1]);
  const bookSteps = OPENING_BOOK[`${hi}-${lo}`];
  if (!bookSteps) return null;

  // Build expected target indices from the book steps and find matching legal sequence
  const expectedMoves = bookSteps.map(([fromDist, toDist]) => ({
    from: distToIdx(fromDist, player),
    to: distToIdx(toDist, player),
  }));

  for (const seq of sequences) {
    if (seq.moves.length !== expectedMoves.length) continue;
    // Match exact ordered OR swapped order (e.g., 8/5 6/5 vs 6/5 8/5)
    const exactMatch =
      seq.moves[0].from === expectedMoves[0].from &&
      seq.moves[0].to === expectedMoves[0].to &&
      seq.moves[1].from === expectedMoves[1].from &&
      seq.moves[1].to === expectedMoves[1].to;
    const swappedMatch =
      seq.moves[0].from === expectedMoves[1].from &&
      seq.moves[0].to === expectedMoves[1].to &&
      seq.moves[1].from === expectedMoves[0].from &&
      seq.moves[1].to === expectedMoves[0].to;

    if (exactMatch || swappedMatch) {
      // Only take opening book if it doesn't pass up a huge tactical opportunity (e.g. opponent left an easy blot to hit on their turn 1!)
      const anyHitAvailable = sequences.some((s) => s.moves.some((m) => m.isHit));
      if (!anyHitAvailable || seq.moves.some((m) => m.isHit)) {
        return seq.moves;
      }
    }
  }

  return null;
}

/**
 * Full 1-Ply 21-Roll Expectimax Search for Master ('hard') difficulty.
 * Evaluates top candidates against all 21 weighted opponent dice rolls so the AI sees
 * every exact hitting shot, dancing roll, priming lock, and bear-off efficiency!
 */
function chooseMasterMoveExpectimax(
  state: CoreBoardState,
  player: PlayerColor,
  remainingDice: number[],
  rawSequences: MoveSequence[],
  uniqueSequences: MoveSequence[]
): SingleMove[] {
  // 1) Check Championship Opening Book first (against raw sequences so move-order deduplication never hides a book line)
  const bookMove = lookupOpeningBookMove(state, player, remainingDice, rawSequences);
  if (bookMove) return bookMove;

  // 2) Pre-rank all unique resulting positions with exact 0-ply Master evaluation
  const preScored = uniqueSequences.map((seq) => ({
    seq,
    staticVal: evaluateBoard(seq.resultingState, player, true),
  }));
  preScored.sort((a, b) => b.staticVal - a.staticVal);

  // Instant win check
  if (preScored[0].staticVal >= 90000) {
    return preScored[0].seq.moves;
  }

  // Evaluate top 10 contact candidates (7 in pure race) across all 21 weighted opponent rolls
  const contact = isContactPosition(state);
  const candidateLimit = contact ? Math.min(10, preScored.length) : Math.min(7, preScored.length);
  const topCandidates = preScored.slice(0, candidateLimit);

  // If top candidate is overwhelmingly ahead of #2 by > 70 pts (forced hit / forced closeout), return immediately
  if (
    topCandidates.length >= 2 &&
    topCandidates[0].staticVal - topCandidates[1].staticVal > 70
  ) {
    return topCandidates[0].seq.moves;
  }

  const opp = opponentOf(player);
  const startMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const TIME_BUDGET_MS = 135;

  let bestSeq = topCandidates[0].seq;
  let bestExpectedVal = -Infinity;

  for (let cIdx = 0; cIdx < topCandidates.length; cIdx++) {
    const candidate = topCandidates[cIdx];

    // Time-budget guard so mobile devices never experience frame hitching
    const elapsed = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startMs;
    if (cIdx >= 3 && elapsed > TIME_BUDGET_MS) {
      break;
    }

    let weightedSum = 0;
    let totalWeight = 0;

    for (let rIdx = 0; rIdx < ALL_21_ROLLS.length; rIdx++) {
      const { dice, weight } = ALL_21_ROLLS[rIdx];
      const oppExpanded = expandDice(dice);
      const oppSeqs = computeAllLegalTurnSequences(candidate.seq.resultingState, opp, oppExpanded);

      let outcomeForMe: number;
      if (oppSeqs.length === 0) {
        // Opponent DANCES (no legal move)! Full tempo turn advantage for us!
        outcomeForMe = candidate.staticVal + 18;
      } else {
        // Deduplicate opponent replies and pick opponent's strongest response
        const oppUnique = deduplicateSequences(oppSeqs);
        let bestOppReplyVal = -Infinity;
        let bestOppReplyState = oppUnique[0].resultingState;

        for (let k = 0; k < oppUnique.length; k++) {
          const replyState = oppUnique[k].resultingState;
          const oppVal = evaluateBoard(replyState, opp, false);
          if (oppVal > bestOppReplyVal) {
            bestOppReplyVal = oppVal;
            bestOppReplyState = replyState;
          }
        }

        // Re-evaluate the opponent's chosen best reply with full precision from our perspective
        outcomeForMe = evaluateBoard(bestOppReplyState, player, true);
      }

      weightedSum += outcomeForMe * weight;
      totalWeight += weight;
    }

    const expectedVal = totalWeight > 0 ? weightedSum / totalWeight : candidate.staticVal;
    if (expectedVal > bestExpectedVal) {
      bestExpectedVal = expectedVal;
      bestSeq = candidate.seq;
    }
  }

  return bestSeq.moves;
}

/**
 * Selects the AI's move sequence for the current turn based on difficulty level.
 */
export function chooseAIMoveSequence(
  state: CoreBoardState,
  player: PlayerColor,
  remainingDice: number[],
  difficulty: AIDifficulty
): SingleMove[] {
  const rawSequences = computeAllLegalTurnSequences(state, player, remainingDice);
  if (rawSequences.length === 0) return [];

  const uniqueSequences = deduplicateSequences(rawSequences);
  if (uniqueSequences.length === 1) return uniqueSequences[0].moves;

  // Master ('hard'): Opening Book + Exact 36-roll Contact/Race Evaluator + Full 21-Roll Expectimax
  if (difficulty === 'hard') {
    return chooseMasterMoveExpectimax(state, player, remainingDice, rawSequences, uniqueSequences);
  }

  // Easy & Medium: 0-ply evaluation with calibrated noise
  const scored = uniqueSequences.map((seq) => {
    let val = evaluateBoard(seq.resultingState, player, difficulty === 'medium');
    if (difficulty === 'easy') {
      val += (Math.random() - 0.5) * 62;
    } else {
      // Medium: solid play with slight human-like imperfection
      val += (Math.random() - 0.5) * 14;
    }
    return { seq, val };
  });

  scored.sort((a, b) => b.val - a.val);

  if (difficulty === 'easy' && scored.length >= 3 && Math.random() < 0.35) {
    const pickIdx = Math.floor(Math.random() * Math.min(4, scored.length));
    return scored[pickIdx].seq.moves;
  }

  return scored[0].seq.moves;
}

/**
 * Computes Keith-adjusted effective pip count for pure racing cube decisions.
 */
function keithEffectivePips(state: CoreBoardState, player: PlayerColor): number {
  let pips = calculatePipCount(state, player);
  const c1 = countAtPoint(state.points, distToIdx(1, player), player);
  const c2 = countAtPoint(state.points, distToIdx(2, player), player);
  const c3 = countAtPoint(state.points, distToIdx(3, player), player);

  if (c1 > 1) pips += (c1 - 1) * 2;
  if (c2 > 1) pips += (c2 - 1);
  if (c3 > 3) pips += c3 - 3;

  for (let d = 4; d <= 6; d++) {
    if (countAtPoint(state.points, distToIdx(d, player), player) === 0) {
      pips += 1;
    }
  }
  return pips;
}

/**
 * Decide whether the AI should offer a double before rolling.
 */
export function shouldAIOfferDouble(
  state: MatchState,
  aiColor: PlayerColor,
  difficulty: AIDifficulty
): boolean {
  if (difficulty === 'easy') return false;

  const opp = opponentOf(aiColor);
  const myPips = calculatePipCount(state, aiColor);
  const oppPips = calculatePipCount(state, opp);

  // Don't double right at the opening before position develops
  if (myPips > 148 && oppPips > 148) return false;

  // Pure Race: Keith Count rule (on roll, add 1/7th penalty to leader: double if opp >= leader + leader/7 - 4)
  if (!isContactPosition(state)) {
    const myKeith = keithEffectivePips(state, aiColor);
    const oppKeith = keithEffectivePips(state, opp);
    const adjustedLeader = myKeith + Math.floor(myKeith / 7);
    if (difficulty === 'hard') {
      // Double window: strong edge without being too good (oppKeith >= adjustedLeader - 4 and not completely over)
      return oppKeith >= adjustedLeader - 4 && oppKeith <= adjustedLeader + 8;
    }
    return oppKeith >= adjustedLeader - 2 && Math.random() < 0.7;
  }

  // Contact Position
  const evalScore = evaluateBoard(state, aiColor, true);
  if (difficulty === 'hard') {
    // Don't double if "too good to double" (huge gammon advantage when opponent hasn't borne off)
    const oppOff = getBorneOffCount(state, opp);
    const tooGood = oppOff === 0 && evalScore > 115;
    if (tooGood) return false;
    return evalScore >= 34 && evalScore <= 115;
  }

  return evalScore >= 42 && Math.random() < 0.65;
}

/**
 * Decide whether the AI accepts ('take') or drops ('drop') a double offer from the human.
 */
export function shouldAIAcceptDouble(
  state: MatchState,
  aiColor: PlayerColor,
  difficulty: AIDifficulty
): boolean {
  const opp = opponentOf(aiColor);

  // If dropping immediately loses the match anyway (e.g. opponent is 1 point away with cube=1), ALWAYS take!
  const oppScore = opp === 'white' ? state.scoreWhite : state.scoreBlack;
  if (oppScore + state.cubeValue >= state.targetScore) {
    return true;
  }

  // Pure Race: Keith Count take point (take if oppAdjusted <= myKeith + 2)
  if (!isContactPosition(state)) {
    const oppKeith = keithEffectivePips(state, opp);
    const myKeith = keithEffectivePips(state, aiColor);
    const oppAdjusted = oppKeith + Math.floor(oppKeith / 7);
    if (difficulty === 'hard') {
      return myKeith <= oppAdjusted + 2;
    }
    if (difficulty === 'medium') {
      return myKeith <= oppAdjusted + 5;
    }
    return myKeith <= oppAdjusted + 10;
  }

  const evalScore = evaluateBoard(state, aiColor, true);
  if (difficulty === 'easy') {
    return evalScore > -68;
  }
  if (difficulty === 'medium') {
    return evalScore > -52;
  }
  // Master ('hard'): disciplined take/drop boundary (~25% win equity threshold)
  return evalScore > -42;
}
