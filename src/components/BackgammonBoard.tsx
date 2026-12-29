import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Check, Dices, Undo2 } from 'lucide-react';
import { LegalTargetOption, toPersianDigits } from '../game/engine';
import { BoardLocation, diffBoardCheckerMoves } from '../game/moveAnimation';
import { MatchState, MoveDest, MoveOrigin, PlayerColor } from '../game/types';
import { DieFace } from './DiceAndCube';
import persianKhatamImg from '../assets/images/persian_khatam_frame_clean.jpg';

interface ActiveFlight {
  id: number;
  color: PlayerColor;
  from: BoardLocation;
  to: BoardLocation;
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  arcLift: number;
  size: number;
  durationMs: number;
  delayMs: number;
  isOpponent: boolean;
  isHitToBar: boolean;
  isHitImpact: boolean;
}

interface ActiveLanding {
  id: number;
  from: BoardLocation;
  to: BoardLocation;
  endX: number;
  endY: number;
  size: number;
  durationMs: number;
  landingDelayMs: number;
  isOpponent: boolean;
  isHit: boolean;
}

interface CachedDropTarget {
  opt: LegalTargetOption;
  left: number;
  right: number;
  top: number;
  bottom: number;
  cx: number;
  cy: number;
  padX: number;
  padY: number;
  isOff: boolean;
}

interface DragState {
  origin: MoveOrigin;
  color: PlayerColor;
  initialX: number;
  initialY: number;
  size: number;
  hoveredDest: MoveDest | null;
  hoveredOption: LegalTargetOption | null;
}

interface BackgammonBoardProps {
  state: MatchState;
  flipped?: boolean;
  myColor?: PlayerColor | null;
  canInteract: boolean;
  canRoll?: boolean;
  onRollDice?: () => void;
  canCommit?: boolean;
  onCommitTurn?: () => void;
  canOfferDouble?: boolean;
  onOfferDouble?: () => void;
  canUndo?: boolean;
  onUndo?: () => void;
  canRespondDouble?: boolean;
  respondDoubleDisabled?: boolean;
  onRespondDouble?: (accept: boolean) => void;
  selectedOrigin: MoveOrigin | null;
  validOrigins: Set<MoveOrigin>;
  legalTargetsForSelected: LegalTargetOption[];
  legalTargetsByOrigin?: Map<MoveOrigin, LegalTargetOption[]>;
  isRollingAnim: boolean;
  showPointNumbers: boolean;
  onSelectOrigin: (origin: MoveOrigin | null) => void;
  onExecuteOption: (option: LegalTargetOption) => void;
  onQuickMoveFromOrigin: (origin: MoveOrigin) => void;
}

const CheckerPiece: React.FC<{
  color: PlayerColor;
  isTop?: boolean;
  countBadge?: number;
  highlighted?: boolean;
  selected?: boolean;
  compactBar?: boolean;
  fixedSizePx?: number;
  flyingGlow?: 'none' | 'gold' | 'hit' | 'valid';
}> = React.memo(({
  color,
  isTop = false,
  countBadge,
  highlighted = false,
  selected = false,
  compactBar = false,
  fixedSizePx,
  flyingGlow = 'none',
}) => {
  const isWhite = color === 'white';
  return (
    <div
      data-checker-sample={!compactBar && !fixedSizePx ? '1' : undefined}
      className={`relative shrink-0 ${
        fixedSizePx
          ? ''
          : compactBar
          ? 'w-[22px] h-[22px] mobile-landscape:w-[24px] mobile-landscape:h-[24px] sm:w-9 sm:h-9'
          : 'board-checker-size'
      } rounded-full transition-transform duration-120 ease-out select-none ${
        flyingGlow === 'hit'
          ? 'ring-2 ring-[#F59E0B] shadow-[0_14px_26px_rgba(0,0,0,0.68),0_0_18px_rgba(245,158,11,0.85)]'
          : flyingGlow === 'valid'
          ? 'ring-2 ring-[#34D399] shadow-[0_14px_26px_rgba(0,0,0,0.65),0_0_18px_rgba(52,211,153,0.85)]'
          : flyingGlow === 'gold'
          ? 'ring-2 ring-[#E6C78A] shadow-[0_14px_26px_rgba(0,0,0,0.65),0_0_16px_rgba(230,199,138,0.75)]'
          : selected
          ? 'scale-110 -translate-y-0.5 ring-2 ring-[#E6C78A] shadow-[0_0_16px_rgba(230,199,138,0.85)]'
          : highlighted && isTop
          ? 'ring-2 ring-[#E6C78A]/90 shadow-[0_0_10px_rgba(201,154,73,0.6)]'
          : ''
      }`}
      style={{
        width: fixedSizePx ? `${fixedSizePx}px` : undefined,
        height: fixedSizePx ? `${fixedSizePx}px` : undefined,
        background: isWhite
          ? 'radial-gradient(circle at 34% 28%, #FFFFFF 0%, #FAF2E3 54%, #E3CCA3 88%, #C6A775 100%)'
          : 'radial-gradient(circle at 34% 28%, #47362D 0%, #1E1511 46%, #0D0907 82%, #050302 100%)',
        boxShadow:
          flyingGlow !== 'none'
            ? isWhite
              ? '0 12px 24px rgba(0,0,0,0.62), 0 0 0 1.5px #4A2D14, inset 0 1.5px 2px rgba(255,255,255,0.98), inset 0 -2px 3px rgba(112,76,34,0.45)'
              : '0 12px 24px rgba(0,0,0,0.82), 0 0 0 1.5px rgba(235,204,142,0.82), inset 0 1.5px 2px rgba(242,216,162,0.45), inset 0 -2px 3px rgba(0,0,0,0.92)'
            : isWhite
            ? '0 3px 7px rgba(18,8,2,0.68), 0 0 0 1.5px #4A2D14, inset 0 1.5px 2px rgba(255,255,255,0.96), inset 0 -2px 3px rgba(112,76,34,0.45)'
            : '0 3px 7px rgba(0,0,0,0.82), 0 0 0 1.5px rgba(235,204,142,0.75), inset 0 1.5px 2px rgba(242,216,162,0.38), inset 0 -2px 3px rgba(0,0,0,0.9)',
      }}
    >
      {/* Clean turned-wood concentric ring */}
      <div
        className={`absolute inset-[15%] rounded-full border ${
          isWhite ? 'border-[#A7824A]/65' : 'border-[#E6C78A]/55'
        }`}
      />
      <div
        className={`hidden sm:block absolute inset-[35%] rounded-full border ${
          isWhite ? 'border-[#C5A46D]/50' : 'border-[#C99A49]/32'
        }`}
      />
      {countBadge && countBadge > 5 && isTop && (
        <span
          className={`absolute inset-0 flex items-center justify-center text-[10px] sm:text-xs font-extrabold tabular-nums-fa ${
            isWhite ? 'text-[#241309]' : 'text-[#FAF0DA]'
          }`}
        >
          {toPersianDigits(countBadge)}
        </span>
      )}
    </div>
  );
});

const PointTriangleSvg: React.FC<{
  idx: number;
  isTop: boolean;
  isDarkWoodPoint: boolean;
}> = React.memo(({ idx, isTop, isDarkWoodPoint }) => {
  const gradId = `pt-grad-${idx}`;
  return (
    <svg
      viewBox="0 0 100 240"
      preserveAspectRatio="none"
      className="absolute inset-0 w-full h-full pointer-events-none"
    >
      <defs>
        <linearGradient
          id={gradId}
          x1="0"
          y1={isTop ? '0' : '1'}
          x2="0"
          y2={isTop ? '1' : '0'}
        >
          {isDarkWoodPoint ? (
            <>
              <stop offset="0%" stopColor="#84281E" />
              <stop offset="100%" stopColor="#651B14" />
            </>
          ) : (
            <>
              <stop offset="0%" stopColor="#A6794B" />
              <stop offset="100%" stopColor="#895F36" />
            </>
          )}
        </linearGradient>
      </defs>

      {/* Clean inlaid wooden triangle with subtle antique brass marquetry outline */}
      <polygon
        points={isTop ? '4,0 96,0 50,224' : '4,240 96,240 50,16'}
        fill={`url(#${gradId})`}
        stroke={isDarkWoodPoint ? '#D6AF69' : '#57361B'}
        strokeWidth="1.6"
        strokeOpacity={isDarkWoodPoint ? '0.62' : '0.65'}
      />

      {/* Subtle single inner marquetry spear hairline */}
      <polygon
        points={isTop ? '15,0 85,0 50,192' : '15,240 85,240 50,48'}
        fill="none"
        stroke="#F3DFB8"
        strokeWidth="0.9"
        strokeOpacity={isDarkWoodPoint ? '0.24' : '0.28'}
      />
    </svg>
  );
});

export const BackgammonBoard: React.FC<BackgammonBoardProps> = ({
  state,
  flipped = false,
  myColor = null,
  canInteract,
  canRoll = false,
  onRollDice,
  canCommit = false,
  onCommitTurn,
  canOfferDouble = false,
  onOfferDouble,
  canUndo = false,
  onUndo,
  canRespondDouble = false,
  respondDoubleDisabled = false,
  onRespondDouble,
  selectedOrigin,
  validOrigins,
  legalTargetsForSelected,
  legalTargetsByOrigin,
  isRollingAnim,
  showPointNumbers,
  onSelectOrigin,
  onExecuteOption,
  onQuickMoveFromOrigin,
}) => {
  const boardAreaRef = useRef<HTMLDivElement | null>(null);
  const dragGhostRef = useRef<HTMLDivElement | null>(null);
  const dragRafRef = useRef<number | null>(null);
  const dragCoordsRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const prevStateRef = useRef<MatchState>(state);
  const flightIdRef = useRef<number>(1);
  const animTimersRef = useRef<number[]>([]);

  const [activeFlights, setActiveFlights] = useState<ActiveFlight[]>([]);
  const [activeLandings, setActiveLandings] = useState<ActiveLanding[]>([]);
  const [dragState, setDragState] = useState<DragState | null>(null);

  const suppressNextClickRef = useRef<boolean>(false);
  const skipNextFlightRef = useRef<{
    origin: MoveOrigin;
    to: MoveDest;
    color: PlayerColor;
    ts: number;
  } | null>(null);
  const dragSessionRef = useRef<{
    pointerId: number;
    origin: MoveOrigin;
    color: PlayerColor;
    startClientX: number;
    startClientY: number;
    size: number;
    isTouch: boolean;
    active: boolean;
    hoveredOption: LegalTargetOption | null;
    wrapRect: DOMRect | null;
    cachedTargets: CachedDropTarget[];
    offOption: LegalTargetOption | null;
  } | null>(null);

  const latestCallbacksRef = useRef({
    onSelectOrigin,
    onExecuteOption,
    legalTargetsByOrigin,
    legalTargetsForSelected,
    turn: state.turn,
    flipped,
  });
  latestCallbacksRef.current = {
    onSelectOrigin,
    onExecuteOption,
    legalTargetsByOrigin,
    legalTargetsForSelected,
    turn: state.turn,
    flipped,
  };

  // Clear pending animation timers & drag rAF on unmount
  React.useEffect(() => {
    return () => {
      for (const t of animTimersRef.current) {
        window.clearTimeout(t);
      }
      animTimersRef.current = [];
      if (dragRafRef.current !== null) {
        cancelAnimationFrame(dragRafRef.current);
        dragRafRef.current = null;
      }
    };
  }, []);

  // Cancel any active drag if interaction is disabled or turn/phase changes
  React.useEffect(() => {
    if (!canInteract || state.phase !== 'moving') {
      dragSessionRef.current = null;
      if (dragRafRef.current !== null) {
        cancelAnimationFrame(dragRafRef.current);
        dragRafRef.current = null;
      }
      setDragState(null);
    }
  }, [canInteract, state.phase, state.turn]);

  // Global pointer tracking for 60-120fps zero-rerender touch & mouse checker drag-and-drop
  React.useEffect(() => {
    const buildTargetCache = (
      container: HTMLDivElement,
      origin: MoveOrigin
    ): { targets: CachedDropTarget[]; offOption: LegalTargetOption | null } => {
      const {
        legalTargetsByOrigin: byOriginMap,
        legalTargetsForSelected: fallbackOpts,
        turn,
      } = latestCallbacksRef.current;

      const options = byOriginMap?.get(origin) ?? fallbackOpts;
      const targets: CachedDropTarget[] = [];
      let offOption: LegalTargetOption | null = null;
      if (!options || options.length === 0) return { targets, offOption };

      for (const opt of options) {
        if (typeof opt.to === 'number') {
          const el = container.querySelector<HTMLElement>(`[data-point-col="${opt.to}"]`);
          if (!el) continue;
          const r = el.getBoundingClientRect();
          if (r.width <= 0 || r.height <= 0) continue;
          targets.push({
            opt,
            left: r.left,
            right: r.right,
            top: r.top,
            bottom: r.bottom,
            cx: r.left + r.width / 2,
            cy: r.top + r.height / 2,
            padX: 6,
            padY: 16,
            isOff: false,
          });
        } else if (opt.to === 'off') {
          offOption = opt;
          const offSlots = document.querySelectorAll<HTMLElement>(`[data-off-slot="${turn}"]`);
          for (const el of Array.from(offSlots)) {
            const r = el.getBoundingClientRect();
            if (r.width <= 0 || r.height <= 0) continue;
            targets.push({
              opt,
              left: r.left,
              right: r.right,
              top: r.top,
              bottom: r.bottom,
              cx: r.left + r.width / 2,
              cy: r.top + r.height / 2,
              padX: 16,
              padY: 16,
              isOff: true,
            });
          }
        }
      }
      return { targets, offOption };
    };

    const resolveCachedDropOption = (
      clientX: number,
      clientY: number,
      targets: CachedDropTarget[],
      offOption: LegalTargetOption | null,
      wrapRect: DOMRect,
      checkerSize: number
    ): LegalTargetOption | null => {
      // 1) Direct cached bounding-box hit test (zero DOM reads!)
      for (const t of targets) {
        if (
          clientX >= t.left - t.padX &&
          clientX <= t.right + t.padX &&
          clientY >= t.top - t.padY &&
          clientY <= t.bottom + t.padY
        ) {
          return t.opt;
        }
      }

      // Portrait phone right-edge swipe off-board fallback
      if (
        offOption &&
        clientX > wrapRect.right - 8 &&
        clientY >= wrapRect.top - 24 &&
        clientY <= wrapRect.bottom + 24
      ) {
        return offOption;
      }

      // 2) Magnetic snap to nearest cached legal target center
      const snapRadius = Math.max(46, checkerSize * 1.45);
      let bestOpt: LegalTargetOption | null = null;
      let bestDist = snapRadius;

      for (const t of targets) {
        const d = Math.hypot(clientX - t.cx, clientY - t.cy);
        if (d < bestDist) {
          bestDist = d;
          bestOpt = t.opt;
        }
      }
      return bestOpt;
    };

    const flushGhostTransform = () => {
      dragRafRef.current = null;
      const ghost = dragGhostRef.current;
      if (!ghost) return;
      const { x, y } = dragCoordsRef.current;
      ghost.style.transform = `translate3d(${x}px, ${y}px, 0) translate(-50%, -50%) scale(1.16)`;
    };

    const handlePointerMove = (e: PointerEvent) => {
      const session = dragSessionRef.current;
      if (!session || e.pointerId !== session.pointerId) return;

      const container = boardAreaRef.current;
      if (!container) return;

      const touchLiftY = session.isTouch ? -24 : 0;
      const hitClientY = e.clientY + (session.isTouch ? -10 : 0);

      if (!session.active) {
        const dist = Math.hypot(
          e.clientX - session.startClientX,
          e.clientY - session.startClientY
        );
        if (dist < 6) return;
        session.active = true;
        suppressNextClickRef.current = true;
        latestCallbacksRef.current.onSelectOrigin(session.origin);

        // Cache layout rects ONCE per drag gesture -> zero forced reflows on move!
        const wrapRect = container.getBoundingClientRect();
        const { targets, offOption } = buildTargetCache(container, session.origin);
        session.wrapRect = wrapRect;
        session.cachedTargets = targets;
        session.offOption = offOption;

        // If portrait bear-off button mounts after selection, register its rect on next frame
        if (offOption && !targets.some((t) => t.isOff)) {
          requestAnimationFrame(() => {
            const activeSession = dragSessionRef.current;
            if (!activeSession || activeSession !== session || !activeSession.offOption) return;
            const offSlots = document.querySelectorAll<HTMLElement>(
              `[data-off-slot="${activeSession.color}"]`
            );
            for (const el of Array.from(offSlots)) {
              const r = el.getBoundingClientRect();
              if (r.width <= 0 || r.height <= 0) continue;
              activeSession.cachedTargets.push({
                opt: activeSession.offOption,
                left: r.left,
                right: r.right,
                top: r.top,
                bottom: r.bottom,
                cx: r.left + r.width / 2,
                cy: r.top + r.height / 2,
                padX: 16,
                padY: 16,
                isOff: true,
              });
            }
          });
        }

        const gx = e.clientX - wrapRect.left;
        const gy = e.clientY - wrapRect.top + touchLiftY;
        dragCoordsRef.current = { x: gx, y: gy };

        const hoveredOpt = resolveCachedDropOption(
          e.clientX,
          hitClientY,
          targets,
          offOption,
          wrapRect,
          session.size
        );
        session.hoveredOption = hoveredOpt;

        setDragState({
          origin: session.origin,
          color: session.color,
          initialX: gx,
          initialY: gy,
          size: session.size,
          hoveredDest: hoveredOpt ? hoveredOpt.to : null,
          hoveredOption: hoveredOpt,
        });
        return;
      }

      const wrapRect = session.wrapRect;
      if (!wrapRect) return;

      // Update floating checker position directly on GPU compositor without React re-render
      const gx = e.clientX - wrapRect.left;
      const gy = e.clientY - wrapRect.top + touchLiftY;
      dragCoordsRef.current = { x: gx, y: gy };
      if (dragRafRef.current === null) {
        dragRafRef.current = requestAnimationFrame(flushGhostTransform);
      }

      const hoveredOpt = resolveCachedDropOption(
        e.clientX,
        hitClientY,
        session.cachedTargets,
        session.offOption,
        wrapRect,
        session.size
      );
      const prevDest = session.hoveredOption?.to ?? null;
      const nextDest = hoveredOpt?.to ?? null;

      if (nextDest !== prevDest) {
        session.hoveredOption = hoveredOpt;
        setDragState((cur) =>
          cur
            ? {
                ...cur,
                initialX: gx,
                initialY: gy,
                hoveredDest: nextDest,
                hoveredOption: hoveredOpt,
              }
            : null
        );
      }
    };

    const finishDrag = (e: PointerEvent, cancelled: boolean) => {
      const session = dragSessionRef.current;
      if (!session || e.pointerId !== session.pointerId) return;

      const wasActive = session.active;
      const dropOption = cancelled ? null : session.hoveredOption;
      const origin = session.origin;
      const color = session.color;

      dragSessionRef.current = null;
      if (dragRafRef.current !== null) {
        cancelAnimationFrame(dragRafRef.current);
        dragRafRef.current = null;
      }
      setDragState(null);

      if (wasActive) {
        window.setTimeout(() => {
          suppressNextClickRef.current = false;
        }, 80);

        if (dropOption) {
          skipNextFlightRef.current = {
            origin,
            to: dropOption.to,
            color,
            ts: Date.now(),
          };
          latestCallbacksRef.current.onExecuteOption(dropOption);
        }
      }
    };

    const onPointerUp = (e: PointerEvent) => finishDrag(e, false);
    const onPointerCancel = (e: PointerEvent) => finishDrag(e, true);

    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerCancel);

    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerCancel);
    };
  }, []);

  // Measure exact checker coordinates & launch smooth parabolic flight before paint
  useLayoutEffect(() => {
    const prev = prevStateRef.current;
    prevStateRef.current = state;

    if (prev === state) return;
    if (
      prev.roundNumber !== state.roundNumber ||
      prev.borneOffWhite > state.borneOffWhite + 1 ||
      prev.borneOffBlack > state.borneOffBlack + 1
    ) {
      setActiveFlights([]);
      setActiveLandings([]);
      return;
    }

    const moves = diffBoardCheckerMoves(prev, state);
    if (moves.length === 0) return;

    const container = boardAreaRef.current;
    if (!container) return;

    const wrapRect = container.getBoundingClientRect();
    if (wrapRect.width <= 0 || wrapRect.height <= 0) return;

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    const sampleChecker = container.querySelector<HTMLElement>('[data-checker-sample="1"]');
    const sampleRect = sampleChecker?.getBoundingClientRect();
    const firstCol = container.querySelector<HTMLElement>('[data-point-col]');
    const firstColRect = firstCol?.getBoundingClientRect();
    const colWidth = firstColRect?.width || 32;
    const colHeight = firstColRect?.height || 180;
    const checkerSize = Math.max(
      18,
      Math.min(
        44,
        sampleRect && sampleRect.width > 12
          ? sampleRect.width
          : Math.min(colWidth * 0.9, colHeight * 0.192)
      )
    );
    const stackStep = checkerSize;

    const resolveCoord = (
      loc: BoardLocation,
      color: PlayerColor,
      stackIdx: number
    ): { x: number; y: number } | null => {
      if (typeof loc === 'number') {
        const colEl = container.querySelector<HTMLElement>(`[data-point-col="${loc}"]`);
        if (!colEl) return null;
        const r = colEl.getBoundingClientRect();
        const isTop = colEl.dataset.pointTop === '1';
        const x = r.left - wrapRect.left + r.width / 2;
        const clampedStack = Math.max(0, Math.min(4, stackIdx));
        const edgePad = r.height > 180 ? 4 : 2;
        const y = isTop
          ? r.top - wrapRect.top + edgePad + checkerSize / 2 + clampedStack * stackStep
          : r.bottom - wrapRect.top - edgePad - checkerSize / 2 - clampedStack * stackStep;
        return { x, y };
      }

      if (loc === 'bar') {
        const pieceEl = container.querySelector<HTMLElement>(`[data-bar-piece="${color}"]`);
        if (pieceEl) {
          const r = pieceEl.getBoundingClientRect();
          if (r.width > 0 && r.height > 0) {
            return {
              x: r.left - wrapRect.left + r.width / 2,
              y: r.top - wrapRect.top + r.height / 2,
            };
          }
        }
        const barEl = container.querySelector<HTMLElement>('[data-bar-container="1"]');
        if (barEl) {
          const r = barEl.getBoundingClientRect();
          return {
            x: r.left - wrapRect.left + r.width / 2,
            y:
              r.top -
              wrapRect.top +
              r.height * (color === 'white' ? 0.38 : 0.62),
          };
        }
        return { x: wrapRect.width / 2, y: wrapRect.height / 2 };
      }

      // Bear-off tray ('off')
      const offEl = container.querySelector<HTMLElement>(`[data-off-slot="${color}"]`);
      if (offEl) {
        const r = offEl.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          return {
            x: r.left - wrapRect.left + r.width / 2,
            y: r.top - wrapRect.top + r.height / 2,
          };
        }
      }
      // Portrait phone fallback (side tray hidden) -> right edge of home board
      const isColorTop = (flipped && color === 'white') || (!flipped && color === 'black');
      return {
        x: wrapRect.width - 14,
        y: isColorTop ? wrapRect.height * 0.22 : wrapRect.height * 0.78,
      };
    };

    const newFlights: ActiveFlight[] = [];
    const newLandings: ActiveLanding[] = [];

    // Primary moves first, hit-to-bar moves slightly delayed so impact looks physical
    const orderedMoves = [...moves].sort((a, b) => Number(a.isHitToBar) - Number(b.isHitToBar));
    let primarySeqIdx = 0;

    for (const mv of orderedMoves) {
      const start = resolveCoord(mv.from, mv.color, mv.fromStackIdx);
      const end = resolveCoord(mv.to, mv.color, mv.toStackIdx);
      if (!start || !end) continue;

      const isOpponent = myColor === null ? true : mv.color !== myColor;
      const dist = Math.hypot(end.x - start.x, end.y - start.y);
      const arcLift = Math.min(26, Math.max(10, dist * 0.1));

      const baseDuration = mv.isHitToBar
        ? isOpponent
          ? 280
          : 240
        : isOpponent
        ? 300
        : 205;

      const staggerDelay = mv.isHitToBar
        ? isOpponent
          ? 100
          : 75
        : primarySeqIdx * (isOpponent ? 65 : 35);

      if (!mv.isHitToBar) primarySeqIdx += 1;

      const id = flightIdRef.current++;
      const landingGlowDuration = isOpponent ? 600 : 290;

      // If this exact move was physically dropped via drag-and-drop, skip re-flying it from origin
      const skipDrop = skipNextFlightRef.current;
      const isJustDroppedPiece =
        Boolean(skipDrop) &&
        Date.now() - (skipDrop?.ts || 0) < 450 &&
        skipDrop?.color === mv.color &&
        skipDrop?.origin === mv.from &&
        skipDrop?.to === mv.to;

      if (isJustDroppedPiece) {
        skipNextFlightRef.current = null;
      }

      if (!reducedMotion && !isJustDroppedPiece) {
        newFlights.push({
          id,
          color: mv.color,
          from: mv.from,
          to: mv.to,
          startX: start.x,
          startY: start.y,
          endX: end.x,
          endY: end.y,
          arcLift,
          size: checkerSize,
          durationMs: baseDuration,
          delayMs: staggerDelay,
          isOpponent,
          isHitToBar: mv.isHitToBar,
          isHitImpact: mv.isHitImpact,
        });

        // Safety fallback cleanup in case tab was backgrounded during animation
        const flightClearTimer = window.setTimeout(() => {
          setActiveFlights((cur) => cur.filter((f) => f.id !== id));
        }, staggerDelay + baseDuration + 90);
        animTimersRef.current.push(flightClearTimer);
      }

      if (!isJustDroppedPiece) {
        newLandings.push({
          id,
          from: mv.from,
          to: mv.to,
          endX: end.x,
          endY: end.y,
          size: checkerSize,
          durationMs: landingGlowDuration,
          landingDelayMs: reducedMotion ? 0 : staggerDelay + Math.round(baseDuration * 0.84),
          isOpponent,
          isHit: mv.isHitToBar || mv.isHitImpact,
        });

        const landingClearTimer = window.setTimeout(() => {
          setActiveLandings((cur) => cur.filter((ln) => ln.id !== id));
        }, staggerDelay + landingGlowDuration + 60);
        animTimersRef.current.push(landingClearTimer);
      }
    }

    if (newFlights.length > 0) {
      setActiveFlights((prevFlights) => [...prevFlights, ...newFlights]);
    }
    if (newLandings.length > 0) {
      setActiveLandings((prevLandings) => [...prevLandings.slice(-4), ...newLandings]);
    }
  }, [state, flipped, myColor]);

  // Count how many checkers are currently mid-flight to each point/color so destination doesn't duplicate early
  const hiddenDestByPoint = useMemo(() => {
    const map = new Map<string, number>();
    for (const f of activeFlights) {
      if (typeof f.to === 'number') {
        const key = `${f.to}:${f.color}`;
        map.set(key, (map.get(key) || 0) + 1);
      }
    }
    return map;
  }, [activeFlights]);

  const activeOriginPoints = useMemo(() => {
    const set = new Set<number>();
    for (const ln of activeLandings) {
      if (ln.isOpponent && typeof ln.from === 'number') {
        set.add(ln.from);
      }
    }
    return set;
  }, [activeLandings]);

  const activeDestPoints = useMemo(() => {
    const map = new Map<number, { isHit: boolean; isOpponent: boolean }>();
    for (const ln of activeLandings) {
      if (typeof ln.to === 'number') {
        map.set(ln.to, { isHit: ln.isHit, isOpponent: ln.isOpponent });
      }
    }
    return map;
  }, [activeLandings]);

  const targetByDest = useMemo(() => {
    const map = new Map<MoveDest, LegalTargetOption>();
    for (const opt of legalTargetsForSelected) {
      map.set(opt.to, opt);
    }
    return map;
  }, [legalTargetsForSelected]);

  const topLeftIndices = flipped ? [11, 10, 9, 8, 7, 6] : [12, 13, 14, 15, 16, 17];
  const topRightIndices = flipped ? [5, 4, 3, 2, 1, 0] : [18, 19, 20, 21, 22, 23];
  const bottomLeftIndices = flipped ? [12, 13, 14, 15, 16, 17] : [11, 10, 9, 8, 7, 6];
  const bottomRightIndices = flipped ? [18, 19, 20, 21, 22, 23] : [5, 4, 3, 2, 1, 0];

  const renderedDice = useMemo(() => {
    if (state.dice.length === 0) return [];
    const pool = [...state.remainingDice];
    if (state.dice.length === 2 && state.dice[0] === state.dice[1]) {
      const vals = [state.dice[0], state.dice[0], state.dice[0], state.dice[0]];
      return vals.map((v, i) => {
        const idx = pool.indexOf(v);
        if (idx !== -1) {
          pool.splice(idx, 1);
          return { key: `${i}-${v}`, value: v, used: false };
        }
        return { key: `${i}-${v}`, value: v, used: true };
      });
    }
    return state.dice.map((v, i) => {
      const idx = pool.indexOf(v);
      if (idx !== -1) {
        pool.splice(idx, 1);
        return { key: `${i}-${v}`, value: v, used: false };
      }
      return { key: `${i}-${v}`, value: v, used: true };
    });
  }, [state.dice, state.remainingDice]);

  const startDragCandidate = (origin: MoveOrigin, e: React.PointerEvent) => {
    if (!canInteract || state.phase !== 'moving') return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (!validOrigins.has(origin)) return;

    const container = boardAreaRef.current;
    const sampleChecker = container?.querySelector<HTMLElement>('[data-checker-sample="1"]');
    const sampleRect = sampleChecker?.getBoundingClientRect();
    const checkerSize = Math.max(
      22,
      Math.min(44, sampleRect && sampleRect.width > 12 ? sampleRect.width : 34)
    );

    dragSessionRef.current = {
      pointerId: e.pointerId,
      origin,
      color: state.turn,
      startClientX: e.clientX,
      startClientY: e.clientY,
      size: checkerSize,
      isTouch: e.pointerType === 'touch',
      active: false,
      hoveredOption: null,
      wrapRect: null,
      cachedTargets: [],
      offOption: null,
    };
  };

  const handlePointClick = (idx: number) => {
    if (suppressNextClickRef.current) return;
    if (!canInteract || state.phase !== 'moving') return;

    const destOption = targetByDest.get(idx);
    if (destOption) {
      onExecuteOption(destOption);
      return;
    }

    if (validOrigins.has(idx)) {
      if (selectedOrigin === idx) {
        onSelectOrigin(null);
      } else {
        onSelectOrigin(idx);
      }
      return;
    }

    if (selectedOrigin !== null) {
      onSelectOrigin(null);
    }
  };

  const handlePointDoubleClick = (idx: number) => {
    if (suppressNextClickRef.current) return;
    if (!canInteract || state.phase !== 'moving') return;
    if (validOrigins.has(idx)) {
      onQuickMoveFromOrigin(idx);
    }
  };

  const renderPointColumn = (idx: number, isTop: boolean) => {
    const rawVal = state.points[idx];
    const count = Math.abs(rawVal);
    const owner: PlayerColor | null = rawVal > 0 ? 'white' : rawVal < 0 ? 'black' : null;
    const isDarkWoodPoint = idx % 2 === 0;

    const isOrigin = canInteract && state.phase === 'moving' && validOrigins.has(idx);
    const isSelected = selectedOrigin === idx;
    const destOption =
      canInteract && state.phase === 'moving' ? targetByDest.get(idx) : undefined;
    const isLastDest = state.lastMoveHighlight?.to === idx;

    const animOrigin = activeOriginPoints.has(idx);
    const animDest = activeDestPoints.get(idx);

    const hiddenIncoming = owner ? hiddenDestByPoint.get(`${idx}:${owner}`) || 0 : 0;
    const isBeingDraggedFromHere =
      dragState !== null && dragState.origin === idx && dragState.color === owner;
    const isDragHoveredDest =
      dragState !== null && dragState.hoveredDest === idx && Boolean(destOption);

    const effectiveCount = Math.max(
      0,
      count - hiddenIncoming - (isBeingDraggedFromHere ? 1 : 0)
    );
    const visibleCount = Math.min(effectiveCount, 5);
    const displayPointNum = flipped ? 24 - idx : idx + 1;

    const beaconOffsetClass =
      visibleCount === 0
        ? isTop
          ? 'top-[14%]'
          : 'bottom-[14%]'
        : visibleCount === 1
        ? isTop
          ? 'top-[26%]'
          : 'bottom-[26%]'
        : visibleCount === 2
        ? isTop
          ? 'top-[44%]'
          : 'bottom-[44%]'
        : visibleCount === 3
        ? isTop
          ? 'top-[62%]'
          : 'bottom-[62%]'
        : visibleCount === 4
        ? isTop
          ? 'top-[76%]'
          : 'bottom-[76%]'
        : isTop
        ? 'bottom-1'
        : 'top-1';

    return (
      <div
        key={idx}
        data-point-col={idx}
        data-point-top={isTop ? '1' : '0'}
        role="button"
        tabIndex={isOrigin || destOption ? 0 : -1}
        aria-label={`خانه ${toPersianDigits(displayPointNum)}`}
        onPointerDown={(e) => startDragCandidate(idx, e)}
        onClick={() => handlePointClick(idx)}
        onDoubleClick={() => handlePointDoubleClick(idx)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            handlePointClick(idx);
          }
        }}
        className={`relative min-w-0 min-h-0 w-full h-full flex ${
          isTop ? 'flex-col justify-start pt-0.5 sm:pt-1' : 'flex-col-reverse justify-start pb-0.5 sm:pb-1'
        } items-center select-none group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E6C78A] ${
          isOrigin
            ? dragState
              ? 'cursor-grabbing touch-none'
              : 'cursor-grab touch-none'
            : destOption
            ? 'cursor-pointer'
            : 'cursor-default'
        }`}
      >
        {/* Clean Authentic Iranian Inlaid Wood Point (Memoized SVG) */}
        <PointTriangleSvg idx={idx} isTop={isTop} isDarkWoodPoint={isDarkWoodPoint} />

        {/* Opponent / Active move origin subtle brass highlight */}
        {animOrigin && !destOption && (
          <div
            className={`absolute inset-x-0.5 ${
              isTop ? 'top-0 bottom-3' : 'bottom-0 top-3'
            } rounded-md bg-[#E6C78A]/18 ring-1 ring-[#E6C78A]/55 pointer-events-none transition-opacity duration-200`}
          />
        )}

        {/* Opponent / Active move destination glow */}
        {animDest && animDest.isOpponent && !destOption && (
          <div
            className={`absolute inset-x-0.5 ${
              isTop ? 'top-0 bottom-3' : 'bottom-0 top-3'
            } rounded-md pointer-events-none transition-opacity duration-200 ${
              animDest.isHit
                ? 'bg-[#F59E0B]/24 ring-2 ring-[#F59E0B]/80'
                : 'bg-[#E6C78A]/24 ring-2 ring-[#E6C78A]/75'
            }`}
          />
        )}

        {/* Destination highlight overlay */}
        {destOption && (
          <div
            className={`absolute inset-x-0 sm:inset-x-0.5 ${
              isTop ? 'top-0 bottom-2 sm:bottom-4' : 'bottom-0 top-2 sm:top-4'
            } rounded-md pointer-events-none transition-opacity duration-100 ${
              isDragHoveredDest
                ? destOption.hasHit
                  ? 'bg-[#F59E0B]/48 ring-2 ring-[#FDE68A] shadow-[0_0_14px_rgba(245,158,11,0.5)]'
                  : 'bg-[#34D399]/42 ring-2 ring-[#A7F3D0] shadow-[0_0_14px_rgba(52,211,153,0.5)]'
                : destOption.hasHit
                ? 'bg-[#D97706]/30 ring-2 ring-[#F59E0B]'
                : 'bg-[#2E8B57]/30 ring-2 ring-[#34D399]'
            }`}
          />
        )}

        {/* Last move indicator */}
        {isLastDest && !destOption && (
          <div
            className={`absolute inset-x-0.5 sm:inset-x-1 ${
              isTop ? 'top-0 h-1.5' : 'bottom-0 h-1.5'
            } bg-[#E6C78A]/90 rounded-full pointer-events-none`}
          />
        )}

        {/* Point number label seated clearly on the dark walnut rail */}
        {showPointNumbers && (
          <span
            className={`absolute z-20 ${
              isTop
                ? '-top-3.5 mobile-landscape:-top-3 sm:-top-5'
                : '-bottom-3.5 mobile-landscape:-bottom-3 sm:-bottom-5'
            } text-[8.5px] mobile-landscape:text-[8.5px] sm:text-[10.5px] font-bold text-[#F3DFB8]/95 drop-shadow-[0_1px_2px_rgba(0,0,0,0.95)] tabular-nums-fa pointer-events-none leading-none`}
          >
            {toPersianDigits(displayPointNum)}
          </span>
        )}

        {/* Checkers stack (size-contained so 1..15 checkers NEVER overflow or alter board geometry) */}
        <div
          className={`point-stack-zone relative z-10 w-full flex-1 min-h-0 flex ${
            isTop ? 'flex-col justify-start' : 'flex-col-reverse justify-start'
          } items-center`}
        >
          {owner &&
            Array.from({ length: visibleCount }).map((_, cIdx) => {
              const isTopChecker = cIdx === visibleCount - 1;
              return (
                <div key={cIdx} className="w-full flex justify-center shrink-0">
                  <CheckerPiece
                    color={owner}
                    isTop={isTopChecker}
                    countBadge={effectiveCount}
                    highlighted={isOrigin}
                    selected={isSelected && isTopChecker}
                  />
                </div>
              );
            })}
        </div>

        {/* Legal Destination Beacon (absolute overlay so showing/hiding NEVER shifts layout) */}
        {destOption && (
          <div
            className={`absolute left-1/2 -translate-x-1/2 ${beaconOffsetClass} z-20 flex flex-col items-center pointer-events-none transition-transform duration-100 ${
              isDragHoveredDest ? 'scale-125' : 'animate-subtle-pop'
            }`}
          >
            <div
              className={`w-6 h-6 sm:w-7 sm:h-7 rounded-full flex items-center justify-center text-[10px] font-bold shadow-[0_2px_8px_rgba(0,0,0,0.75)] border ${
                destOption.hasHit
                  ? 'bg-[#B45309] border-[#FDE68A] text-[#FFFBEB]'
                  : 'bg-[#1F6F47] border-[#A7F3D0] text-[#ECFDF5]'
              }`}
            >
              {destOption.hasHit
                ? '×'
                : toPersianDigits(destOption.steps.reduce((acc, s) => acc + s.die, 0))}
            </div>
            {(destOption.hasHit || destOption.isCombined) && (
              <span className="hidden sm:inline mt-0.5 px-1 rounded bg-[#18110C]/90 text-[9px] text-[#F5EFE6] whitespace-nowrap shadow-sm">
                {destOption.hasHit ? 'زدن' : 'ترکیبی'}
              </span>
            )}
          </div>
        )}
      </div>
    );
  };

  const bearOffOption =
    canInteract && state.phase === 'moving' ? targetByDest.get('off') : undefined;
  const topTrayColor: PlayerColor = flipped ? 'white' : 'black';
  const bottomTrayColor: PlayerColor = flipped ? 'black' : 'white';
  const topTrayCount =
    topTrayColor === 'white' ? state.borneOffWhite : state.borneOffBlack;
  const bottomTrayCount =
    bottomTrayColor === 'white' ? state.borneOffWhite : state.borneOffBlack;
  const isBearOffTop = bearOffOption && state.turn === topTrayColor;
  const isBearOffBottom = bearOffOption && state.turn === bottomTrayColor;

  const barOriginAvailable =
    canInteract && state.phase === 'moving' && validOrigins.has('bar');

  return (
    <div dir="ltr" className="w-full mobile-landscape:h-full select-none flex flex-col">
      {/* Outer Authentic Iranian Shiraz Khatamkari & Carved Walnut Cabinet Frame */}
      <div
        className="relative board-contain khatam-border-pattern p-1.5 mobile-landscape:p-1.5 sm:p-3 rounded-xl sm:rounded-2xl shadow-[0_20px_50px_rgba(0,0,0,0.82)] border border-[#D7B068]/55 mobile-landscape:flex-1 mobile-landscape:min-h-0"
        style={{
          backgroundImage: `linear-gradient(135deg, rgba(24,12,6,0.52), rgba(20,10,5,0.4), rgba(24,12,6,0.54)), url(${persianKhatamImg})`,
          backgroundSize: 'cover',
          backgroundPosition: 'center',
        }}
      >
        {/* Subtle antique brass corner ornaments on outer Khatamkari frame */}
        <span aria-hidden="true" className="hidden sm:block pointer-events-none absolute top-1.5 left-1.5 w-3.5 h-3.5 border-t-2 border-l-2 border-[#E6C78A]/70 rounded-tl-md" />
        <span aria-hidden="true" className="hidden sm:block pointer-events-none absolute top-1.5 right-1.5 w-3.5 h-3.5 border-t-2 border-r-2 border-[#E6C78A]/70 rounded-tr-md" />
        <span aria-hidden="true" className="hidden sm:block pointer-events-none absolute bottom-1.5 left-1.5 w-3.5 h-3.5 border-b-2 border-l-2 border-[#E6C78A]/70 rounded-bl-md" />
        <span aria-hidden="true" className="hidden sm:block pointer-events-none absolute bottom-1.5 right-1.5 w-3.5 h-3.5 border-b-2 border-r-2 border-[#E6C78A]/70 rounded-br-md" />

        {/* Inner Carved Walnut Cabinet Lip */}
        <div className="bg-gradient-to-b from-[#2A170D] via-[#1E1008] to-[#28150C] p-1 mobile-landscape:p-1 sm:p-2 rounded-lg sm:rounded-xl border border-[#D7B068]/40 shadow-[inset_0_3px_14px_rgba(0,0,0,0.85)] mobile-landscape:h-full">
          {/* Main Board Surface + Side Bear-Off Tray */}
          <div
            ref={boardAreaRef}
            className="relative flex gap-1.5 sm:gap-2.5 items-stretch mobile-landscape:h-full"
          >
            {/* Playing Surface: Clean Two-Panel Lacquered Iranian Wood Bed */}
            <div className="relative flex-1 min-w-0 board-surface-height rounded-md sm:rounded-lg overflow-hidden border border-[#A87D3A]/60 grid grid-cols-[minmax(0,1fr)_34px_minmax(0,1fr)] mobile-landscape:grid-cols-[minmax(0,1fr)_38px_minmax(0,1fr)] sm:grid-cols-[minmax(0,1fr)_54px_minmax(0,1fr)] bg-[#D6B689] shadow-[inset_0_0_20px_rgba(24,10,4,0.5)]">
              {/* Middle-Top Undo Button (centered cleanly over the top of the center spine) */}
              {canUndo && onUndo && (
                <button
                  type="button"
                  dir="rtl"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    onUndo();
                  }}
                  className="absolute top-1 sm:top-1.5 left-1/2 -translate-x-1/2 z-40 inline-flex items-center gap-1 px-2.5 py-1 sm:px-3.5 sm:py-1.5 rounded-full bg-gradient-to-b from-[#3A261B] to-[#1D120C] border border-[#E6C78A]/75 text-[#FAF5EC] font-bold text-[10.5px] sm:text-xs shadow-[0_4px_14px_rgba(0,0,0,0.65)] hover:brightness-110 active:scale-95 transition-transform duration-120 cursor-pointer whitespace-nowrap animate-subtle-pop"
                >
                  <Undo2 className="w-3.5 h-3.5 text-[#E6C78A] shrink-0" />
                  <span>بازگشت</span>
                </button>
              )}
              {/* Left Half — Clean Polished Iranian Maple/Walnut Wood Bed */}
              <div className="relative h-full min-w-0 min-h-0 grid grid-rows-[minmax(0,44fr)_minmax(0,12fr)_minmax(0,44fr)] py-4 mobile-landscape:py-3.5 sm:py-6 px-[2px] sm:px-1.5 persian-wood-bed overflow-hidden">
                {/* Top & bottom carved walnut rail glaze for crisp point numbers */}
                <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-4 mobile-landscape:h-3.5 sm:h-6 bg-gradient-to-b from-[#26140A]/85 via-[#2E180C]/60 to-transparent border-b border-[#D7B068]/25" />
                <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 h-4 mobile-landscape:h-3.5 sm:h-6 bg-gradient-to-t from-[#26140A]/85 via-[#2E180C]/60 to-transparent border-t border-[#D7B068]/25" />

                <div className="relative z-10 grid grid-cols-6 h-full min-w-0 min-h-0 gap-[1px] sm:gap-1">
                  {topLeftIndices.map((idx) => renderPointColumn(idx, true))}
                </div>

                {/* Center Dice / Direct Roll, Double Response & Confirm Zone (Left Half) */}
                <div className="relative z-30 h-full min-w-0 min-h-0 flex items-center justify-center px-0.5 sm:px-1">
                  {canRespondDouble &&
                  onRespondDouble &&
                  state.phase === 'double_offered' ? (
                    <div
                      dir="rtl"
                      className="z-30 flex items-center justify-center gap-1 sm:gap-2 max-w-full animate-subtle-pop"
                    >
                      <button
                        type="button"
                        disabled={respondDoubleDisabled}
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation();
                          onRespondDouble(true);
                        }}
                        className="inline-flex items-center justify-center px-2 py-1 sm:px-4 sm:py-2 rounded-full bg-gradient-to-b from-[#34A869] to-[#237A4B] text-[#FAF5EC] font-extrabold text-[10px] sm:text-xs shadow-[0_6px_16px_rgba(0,0,0,0.55)] border border-[#A7F3D0]/70 hover:brightness-105 active:scale-95 transition-transform duration-120 cursor-pointer whitespace-nowrap disabled:opacity-60"
                      >
                        قبول ×{toPersianDigits(state.cubeValue * 2)}
                      </button>
                      <button
                        type="button"
                        disabled={respondDoubleDisabled}
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation();
                          onRespondDouble(false);
                        }}
                        className="inline-flex items-center justify-center px-2 py-1 sm:px-4 sm:py-2 rounded-full bg-gradient-to-b from-[#9B2C24] to-[#741D17] text-[#FAF5EC] font-extrabold text-[10px] sm:text-xs shadow-[0_6px_16px_rgba(0,0,0,0.55)] border border-[#FCA5A5]/50 hover:brightness-105 active:scale-95 transition-transform duration-120 cursor-pointer whitespace-nowrap disabled:opacity-60"
                      >
                        انصراف
                      </button>
                    </div>
                  ) : canRoll &&
                  onRollDice &&
                  state.phase === 'rolling' &&
                  state.turn === (flipped ? 'white' : 'black') ? (
                    <button
                      type="button"
                      dir="rtl"
                      onClick={(e) => {
                        e.stopPropagation();
                        onRollDice();
                      }}
                      className="z-30 inline-flex items-center gap-1.5 px-3 py-1 sm:px-5 sm:py-2 rounded-full bg-gradient-to-b from-[#E6C78A] to-[#B98632] text-[#18110C] font-extrabold text-[11px] sm:text-sm shadow-[0_6px_18px_rgba(0,0,0,0.5)] border border-[#FFF5DC]/75 hover:brightness-105 active:scale-95 transition-transform duration-120 cursor-pointer whitespace-nowrap animate-subtle-pop"
                    >
                      <Dices className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
                      <span>ریختن تاس</span>
                    </button>
                  ) : canCommit &&
                    onCommitTurn &&
                    state.phase === 'moving' &&
                    state.turn === (flipped ? 'white' : 'black') ? (
                    <button
                      type="button"
                      dir="rtl"
                      onClick={(e) => {
                        e.stopPropagation();
                        onCommitTurn();
                      }}
                      className="z-30 inline-flex items-center gap-1.5 px-3 py-1 sm:px-5 sm:py-2 rounded-full bg-gradient-to-b from-[#34A869] to-[#237A4B] text-[#FAF5EC] font-extrabold text-[11px] sm:text-sm shadow-[0_6px_18px_rgba(0,0,0,0.5)] border border-[#A7F3D0]/70 hover:brightness-105 active:scale-95 transition-transform duration-120 cursor-pointer whitespace-nowrap animate-subtle-pop"
                    >
                      <Check className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
                      <span>تأیید نوبت</span>
                    </button>
                  ) : state.dice.length > 0 &&
                    state.turn === (flipped ? 'white' : 'black') ? (
                    <div
                      className={`flex items-center justify-center max-w-full z-30 pointer-events-none ${
                        renderedDice.length > 2 ? 'gap-1 sm:gap-2' : 'gap-2 sm:gap-3'
                      }`}
                    >
                      {renderedDice.map((d, dIdx) => (
                        <DieFace
                          key={d.key}
                          value={d.value}
                          used={d.used}
                          rolling={isRollingAnim}
                          staggerMs={dIdx * 40}
                          ownerColor={state.turn}
                          size={renderedDice.length > 2 ? 'xs' : 'sm'}
                        />
                      ))}
                    </div>
                  ) : null}
                </div>

                <div className="relative z-10 grid grid-cols-6 h-full min-w-0 min-h-0 gap-[1px] sm:gap-1">
                  {bottomLeftIndices.map((idx) => renderPointColumn(idx, false))}
                </div>
              </div>

              {/* Center Carved Walnut Spine with Inlaid Shiraz Khatamkari Strip & Antique Brass Hinges */}
              <div
                onPointerDown={(e) => {
                  if (barOriginAvailable) {
                    startDragCandidate('bar', e);
                  }
                }}
                onClick={() => {
                  if (suppressNextClickRef.current) return;
                  if (barOriginAvailable) {
                    onSelectOrigin(selectedOrigin === 'bar' ? null : 'bar');
                  }
                }}
                className={`relative h-full min-w-0 min-h-0 overflow-hidden flex flex-col items-center justify-between py-2 sm:py-3 bg-gradient-to-r from-[#23130A] via-[#372013] to-[#211109] border-x border-[#D7B068]/60 shadow-[inset_0_0_14px_rgba(0,0,0,0.82)] ${
                  barOriginAvailable
                    ? dragState
                      ? 'cursor-grabbing touch-none'
                      : 'cursor-grab touch-none'
                    : ''
                }`}
              >
                {/* Subtle vertical inlaid Khatamkari mosaic ribbon down the center spine */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-y-0 left-1/2 -translate-x-1/2 w-[48%] opacity-25 border-x border-[#D7B068]/35"
                  style={{
                    backgroundImage: `url(${persianKhatamImg})`,
                    backgroundSize: '120px auto',
                    backgroundRepeat: 'repeat-y',
                    backgroundPosition: 'center',
                  }}
                />
                {/* Vertical center folding crease shadow */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-y-0 left-1/2 -translate-x-1/2 w-[1.5px] bg-black/70 shadow-[1px_0_0_rgba(230,199,138,0.25)]"
                />

                {/* Top Antique Persian Brass Butterfly Hinge */}
                <div className="relative z-10 w-5 sm:w-9 h-3 sm:h-4 rounded-[3px] bg-gradient-to-b from-[#F0D69A] via-[#C3903C] to-[#7A5319] border border-[#FFF3D1]/55 shadow-[0_2px_6px_rgba(0,0,0,0.75)] flex items-center justify-between px-1 sm:px-1.5">
                  <span className="w-1 h-1 rounded-full bg-[#4B2E0D] shadow-[inset_0_0.5px_1px_rgba(255,245,215,0.6)]" />
                  <span className="w-[2px] h-full bg-[#5D3B12]/70" />
                  <span className="w-1 h-1 rounded-full bg-[#4B2E0D] shadow-[inset_0_0.5px_1px_rgba(255,245,215,0.6)]" />
                </div>

                <div
                  data-bar-container="1"
                  className="relative z-10 flex-1 min-h-0 flex flex-col items-center justify-between gap-1 w-full px-0.5 py-1"
                >
                  {/* Upper bar slot: White hit checkers */}
                  <div className="flex-1 min-h-0 w-full flex flex-col items-center justify-end pb-1">
                    {state.barWhite -
                      (dragState?.origin === 'bar' && dragState.color === 'white' ? 1 : 0) >
                      0 && (
                      <div
                        data-bar-piece="white"
                        className={`w-full flex flex-col items-center gap-0.5 p-0.5 sm:p-1 rounded-md sm:rounded-lg transition-colors ${
                          barOriginAvailable && state.turn === 'white'
                            ? selectedOrigin === 'bar'
                              ? 'bg-[#C99A49]/40 ring-2 ring-[#E6C78A]'
                              : 'bg-[#C99A49]/20'
                            : ''
                        }`}
                      >
                        <CheckerPiece
                          color="white"
                          isTop
                          compactBar
                          highlighted={barOriginAvailable && state.turn === 'white'}
                          selected={selectedOrigin === 'bar' && state.turn === 'white'}
                        />
                        <span className="text-[10px] font-bold text-[#F5EFE6] drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)] tabular-nums-fa">
                          {toPersianDigits(
                            state.barWhite -
                              (dragState?.origin === 'bar' && dragState.color === 'white' ? 1 : 0)
                          )}
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Center Spine Doubling Cube (داو) */}
                  {state.useDoublingCube && (
                    <div className="shrink-0 flex flex-col items-center justify-center my-0.5">
                      <button
                        type="button"
                        dir="rtl"
                        disabled={!canOfferDouble || !onOfferDouble}
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (canOfferDouble && onOfferDouble) {
                            onOfferDouble();
                          }
                        }}
                        title={
                          state.isCrawfordGame
                            ? 'دست کرافورد: داو غیرفعال است'
                            : canOfferDouble
                            ? `پیشنهاد داو ×${toPersianDigits(state.cubeValue * 2)}`
                            : `مکعب داو (×${toPersianDigits(state.cubeValue)})`
                        }
                        className={`w-[30px] h-[34px] mobile-landscape:w-[32px] mobile-landscape:h-[34px] sm:w-[42px] sm:h-[44px] rounded-md sm:rounded-lg flex flex-col items-center justify-center leading-none border transition-[transform,opacity] duration-150 select-none ${
                          canOfferDouble && onOfferDouble
                            ? 'bg-gradient-to-b from-[#F2D591] via-[#C99A49] to-[#8F6521] text-[#1A110B] border-[#FFF5DC]/85 shadow-[0_4px_12px_rgba(201,154,73,0.55)] ring-1 ring-[#E6C78A]/80 hover:scale-105 active:scale-95 cursor-pointer'
                            : 'bg-gradient-to-b from-[#342218] to-[#1D120C] text-[#E6C78A] border-[#C99A49]/45 shadow-[0_2px_6px_rgba(0,0,0,0.65)] opacity-90 cursor-default'
                        }`}
                      >
                        <span className="text-[8.5px] sm:text-[10px] font-extrabold tracking-tight">
                          داو
                        </span>
                        <span className="text-[10px] sm:text-xs font-display font-bold tabular-nums-fa mt-0.5">
                          {canOfferDouble && onOfferDouble
                            ? `×${toPersianDigits(state.cubeValue * 2)}`
                            : toPersianDigits(state.cubeValue === 1 ? 64 : state.cubeValue)}
                        </span>
                      </button>
                    </div>
                  )}

                  {/* Lower bar slot: Black hit checkers */}
                  <div className="flex-1 min-h-0 w-full flex flex-col items-center justify-start pt-1">
                    {state.barBlack -
                      (dragState?.origin === 'bar' && dragState.color === 'black' ? 1 : 0) >
                      0 && (
                      <div
                        data-bar-piece="black"
                        className={`w-full flex flex-col items-center gap-0.5 p-0.5 sm:p-1 rounded-md sm:rounded-lg transition-colors ${
                          barOriginAvailable && state.turn === 'black'
                            ? selectedOrigin === 'bar'
                              ? 'bg-[#C99A49]/40 ring-2 ring-[#E6C78A]'
                              : 'bg-[#C99A49]/20'
                            : ''
                        }`}
                      >
                        <CheckerPiece
                          color="black"
                          isTop
                          compactBar
                          highlighted={barOriginAvailable && state.turn === 'black'}
                          selected={selectedOrigin === 'bar' && state.turn === 'black'}
                        />
                        <span className="text-[10px] font-bold text-[#E6C78A] drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)] tabular-nums-fa">
                          {toPersianDigits(
                            state.barBlack -
                              (dragState?.origin === 'bar' && dragState.color === 'black' ? 1 : 0)
                          )}
                        </span>
                      </div>
                    )}
                  </div>
                </div>

                {/* Bottom Antique Persian Brass Butterfly Hinge */}
                <div className="relative z-10 w-5 sm:w-9 h-3 sm:h-4 rounded-[3px] bg-gradient-to-b from-[#F0D69A] via-[#C3903C] to-[#7A5319] border border-[#FFF3D1]/55 shadow-[0_2px_6px_rgba(0,0,0,0.75)] flex items-center justify-between px-1 sm:px-1.5">
                  <span className="w-1 h-1 rounded-full bg-[#4B2E0D] shadow-[inset_0_0.5px_1px_rgba(255,245,215,0.6)]" />
                  <span className="w-[2px] h-full bg-[#5D3B12]/70" />
                  <span className="w-1 h-1 rounded-full bg-[#4B2E0D] shadow-[inset_0_0.5px_1px_rgba(255,245,215,0.6)]" />
                </div>
              </div>

              {/* Right Half (Home Boards) — Clean Polished Iranian Maple/Walnut Wood Bed */}
              <div className="relative h-full min-w-0 min-h-0 grid grid-rows-[minmax(0,44fr)_minmax(0,12fr)_minmax(0,44fr)] py-4 mobile-landscape:py-3.5 sm:py-6 px-[2px] sm:px-1.5 persian-wood-bed overflow-hidden">
                {/* Top & bottom carved walnut rail glaze for crisp point numbers */}
                <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-4 mobile-landscape:h-3.5 sm:h-6 bg-gradient-to-b from-[#26140A]/85 via-[#2E180C]/60 to-transparent border-b border-[#D7B068]/25" />
                <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 h-4 mobile-landscape:h-3.5 sm:h-6 bg-gradient-to-t from-[#26140A]/85 via-[#2E180C]/60 to-transparent border-t border-[#D7B068]/25" />

                <div className="relative z-10 grid grid-cols-6 h-full min-w-0 min-h-0 gap-[1px] sm:gap-1">
                  {topRightIndices.map((idx) => renderPointColumn(idx, true))}
                </div>

                {/* Center Dice / Direct Roll & Confirm Zone (Right Half) */}
                <div className="relative z-30 h-full min-w-0 min-h-0 flex items-center justify-center px-0.5 sm:px-1">
                  {canRoll &&
                  onRollDice &&
                  state.phase === 'rolling' &&
                  state.turn === (flipped ? 'black' : 'white') ? (
                    <button
                      type="button"
                      dir="rtl"
                      onClick={(e) => {
                        e.stopPropagation();
                        onRollDice();
                      }}
                      className="z-30 inline-flex items-center gap-1.5 px-3 py-1 sm:px-5 sm:py-2 rounded-full bg-gradient-to-b from-[#E6C78A] to-[#B98632] text-[#18110C] font-extrabold text-[11px] sm:text-sm shadow-[0_6px_18px_rgba(0,0,0,0.5)] border border-[#FFF5DC]/75 hover:brightness-105 active:scale-95 transition-transform cursor-pointer whitespace-nowrap animate-subtle-pop"
                    >
                      <Dices className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
                      <span>ریختن تاس</span>
                    </button>
                  ) : canCommit &&
                    onCommitTurn &&
                    state.phase === 'moving' &&
                    state.turn === (flipped ? 'black' : 'white') ? (
                    <button
                      type="button"
                      dir="rtl"
                      onClick={(e) => {
                        e.stopPropagation();
                        onCommitTurn();
                      }}
                      className="z-30 inline-flex items-center gap-1.5 px-3 py-1 sm:px-5 sm:py-2 rounded-full bg-gradient-to-b from-[#34A869] to-[#237A4B] text-[#FAF5EC] font-extrabold text-[11px] sm:text-sm shadow-[0_6px_18px_rgba(0,0,0,0.5)] border border-[#A7F3D0]/70 hover:brightness-105 active:scale-95 transition-transform cursor-pointer whitespace-nowrap animate-subtle-pop"
                    >
                      <Check className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
                      <span>تأیید نوبت</span>
                    </button>
                  ) : state.dice.length > 0 &&
                    state.turn === (flipped ? 'black' : 'white') ? (
                    <div
                      className={`flex items-center justify-center max-w-full z-30 pointer-events-none ${
                        renderedDice.length > 2 ? 'gap-1 sm:gap-2' : 'gap-2 sm:gap-3'
                      }`}
                    >
                      {renderedDice.map((d, dIdx) => (
                        <DieFace
                          key={d.key}
                          value={d.value}
                          used={d.used}
                          rolling={isRollingAnim}
                          staggerMs={dIdx * 40}
                          ownerColor={state.turn}
                          size={renderedDice.length > 2 ? 'xs' : 'sm'}
                        />
                      ))}
                    </div>
                  ) : null}
                </div>

                <div className="relative z-10 grid grid-cols-6 h-full min-w-0 min-h-0 gap-[1px] sm:gap-1">
                  {bottomRightIndices.map((idx) => renderPointColumn(idx, false))}
                </div>
              </div>
            </div>

            {/* Side Bear-Off Tray: Carved Walnut Pocket with Brass Trim */}
            <div className="hidden mobile-landscape:flex sm:flex w-10 sm:w-14 shrink-0 min-h-0 overflow-hidden flex-col justify-between gap-1.5 sm:gap-2 bg-gradient-to-b from-[#1F120A] via-[#170D07] to-[#1F120A] rounded-lg p-1 sm:p-1.5 border border-[#D7B068]/50 shadow-[inset_0_2px_12px_rgba(0,0,0,0.88)]">
              <button
                type="button"
                data-off-slot={topTrayColor}
                disabled={!isBearOffTop}
                onClick={() => {
                  if (isBearOffTop && bearOffOption) onExecuteOption(bearOffOption);
                }}
                className={`relative flex-1 min-h-0 overflow-hidden rounded-md p-1 flex flex-col justify-start items-center gap-[2px] border transition-colors ${
                  isBearOffTop && dragState?.hoveredDest === 'off'
                    ? 'bg-[#34D399]/45 border-[#A7F3D0] ring-2 ring-[#A7F3D0] shadow-[0_0_18px_rgba(52,211,153,0.6)] cursor-pointer'
                    : isBearOffTop
                    ? 'bg-[#2E8B57]/30 border-[#34D399] ring-2 ring-[#34D399]/70 cursor-pointer hover:bg-[#2E8B57]/45'
                    : 'bg-[#241610] border-[#C99A49]/20 cursor-default'
                }`}
                title="جایگاه خروج مهره‌ها"
              >
                <span className="text-[10px] font-bold text-[#D7B068] tabular-nums-fa shrink-0 leading-none mb-0.5">
                  {toPersianDigits(topTrayCount)}
                </span>
                <div className="w-full flex-1 min-h-0 flex flex-col gap-[1.5px] sm:gap-[2px] overflow-hidden">
                  {Array.from({ length: topTrayCount }).map((_, i) => (
                    <div
                      key={i}
                      className={`h-[5px] sm:h-[7px] shrink-0 w-full rounded-[2px] border ${
                        topTrayColor === 'white'
                          ? 'bg-gradient-to-r from-[#DFCAA4] via-[#FAF3E4] to-[#C8AE82] border-[#9C7D4C]'
                          : 'bg-gradient-to-r from-[#18100C] via-[#412D23] to-[#140C08] border-[#C99A49]/50'
                      }`}
                    />
                  ))}
                </div>
                {isBearOffTop && (
                  <span className="absolute bottom-1 inset-x-0 text-center text-[9.5px] font-bold text-[#A7F3D0] drop-shadow-[0_1px_3px_rgba(0,0,0,0.9)] pointer-events-none">
                    خروج
                  </span>
                )}
              </button>

              <div className="h-[1px] bg-[#C99A49]/30 w-full shrink-0" />

              <button
                type="button"
                data-off-slot={bottomTrayColor}
                disabled={!isBearOffBottom}
                onClick={() => {
                  if (isBearOffBottom && bearOffOption) onExecuteOption(bearOffOption);
                }}
                className={`relative flex-1 min-h-0 overflow-hidden rounded-md p-1 flex flex-col-reverse justify-start items-center gap-[2px] border transition-colors ${
                  isBearOffBottom && dragState?.hoveredDest === 'off'
                    ? 'bg-[#34D399]/45 border-[#A7F3D0] ring-2 ring-[#A7F3D0] shadow-[0_0_18px_rgba(52,211,153,0.6)] cursor-pointer'
                    : isBearOffBottom
                    ? 'bg-[#2E8B57]/30 border-[#34D399] ring-2 ring-[#34D399]/70 cursor-pointer hover:bg-[#2E8B57]/45'
                    : 'bg-[#241610] border-[#C99A49]/20 cursor-default'
                }`}
                title="جایگاه خروج مهره‌ها"
              >
                <span className="text-[10px] font-bold text-[#D7B068] tabular-nums-fa shrink-0 leading-none mt-0.5">
                  {toPersianDigits(bottomTrayCount)}
                </span>
                <div className="w-full flex-1 min-h-0 flex flex-col-reverse gap-[1.5px] sm:gap-[2px] overflow-hidden">
                  {Array.from({ length: bottomTrayCount }).map((_, i) => (
                    <div
                      key={i}
                      className={`h-[5px] sm:h-[7px] shrink-0 w-full rounded-[2px] border ${
                        bottomTrayColor === 'white'
                          ? 'bg-gradient-to-r from-[#DFCAA4] via-[#FAF3E4] to-[#C8AE82] border-[#9C7D4C]'
                          : 'bg-gradient-to-r from-[#18100C] via-[#412D23] to-[#140C08] border-[#C99A49]/50'
                      }`}
                    />
                  ))}
                </div>
                {isBearOffBottom && (
                  <span className="absolute top-1 inset-x-0 text-center text-[9.5px] font-bold text-[#A7F3D0] drop-shadow-[0_1px_3px_rgba(0,0,0,0.9)] pointer-events-none">
                    خروج
                  </span>
                )}
              </button>
            </div>

            {/* Live Checker Flight & Landing Pulse Overlay (no lines, silky 2-layer GPU motion) */}
            {(activeFlights.length > 0 || activeLandings.length > 0) && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 z-40 overflow-visible"
              >
                {/* Soft landing settle ring */}
                {activeLandings.map((ln) => (
                  <div
                    key={`ring-${ln.id}`}
                    className={`absolute rounded-full border-2 animate-landing-ring ${
                      ln.isHit
                        ? 'border-[#F59E0B] bg-[#F59E0B]/15'
                        : 'border-[#E6C78A]/85 bg-[#E6C78A]/10'
                    }`}
                      style={{
                        left: `${ln.endX}px`,
                        top: `${ln.endY}px`,
                        width: `${ln.size}px`,
                        height: `${ln.size}px`,
                        animationDuration: ln.isOpponent ? '340ms' : '220ms',
                        animationDelay: `${ln.landingDelayMs}ms`,
                      }}
                  />
                ))}

                {/* Physically gliding checker pieces (single-curve slide + smooth parabolic lift) */}
                {activeFlights.map((f) => {
                  const slideStyle = {
                    '--start-x': `${f.startX}px`,
                    '--start-y': `${f.startY}px`,
                    '--end-x': `${f.endX}px`,
                    '--end-y': `${f.endY}px`,
                    animationDuration: `${f.durationMs}ms`,
                    animationDelay: `${f.delayMs}ms`,
                  } as React.CSSProperties;

                  const arcStyle = {
                    '--arc-lift': `${-f.arcLift}px`,
                    animationDuration: `${f.durationMs}ms`,
                    animationDelay: `${f.delayMs}ms`,
                  } as React.CSSProperties;

                  return (
                    <div
                      key={`flight-${f.id}`}
                      className="absolute top-0 left-0 animate-checker-slide"
                      style={slideStyle}
                      onAnimationEnd={(e) => {
                        if (e.target === e.currentTarget) {
                          setActiveFlights((cur) => cur.filter((item) => item.id !== f.id));
                        }
                      }}
                    >
                      <div className="animate-checker-arc" style={arcStyle}>
                        <CheckerPiece
                          color={f.color}
                          fixedSizePx={f.size}
                          flyingGlow={
                            f.isHitToBar || f.isHitImpact
                              ? 'hit'
                              : f.isOpponent
                              ? 'gold'
                              : 'none'
                          }
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Floating Picked-Up Checker During Touch / Mouse Drag-and-Drop (direct GPU transform via ref) */}
            {dragState && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 z-50 overflow-visible"
              >
                <div
                  ref={dragGhostRef}
                  className="absolute top-0 left-0 will-change-transform"
                  style={{
                    transform: `translate3d(${dragState.initialX}px, ${dragState.initialY}px, 0) translate(-50%, -50%) scale(1.16)`,
                  }}
                >
                  <CheckerPiece
                    color={dragState.color}
                    fixedSizePx={dragState.size}
                    flyingGlow={
                      dragState.hoveredOption
                        ? dragState.hoveredOption.hasHit
                          ? 'hit'
                          : 'valid'
                        : 'gold'
                    }
                  />
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Portrait-only Bear-Off Action Button placed BELOW the board so appearing never shifts board geometry */}
      {bearOffOption && (
        <div dir="rtl" className="sm:hidden mobile-landscape:hidden mt-2">
          <button
            type="button"
            data-off-slot={state.turn}
            onClick={() => onExecuteOption(bearOffOption)}
            className={`w-full min-h-[44px] py-2.5 px-4 rounded-xl border-2 text-[#ECFDF5] font-bold text-sm shadow-lg active:scale-[0.98] transition-all cursor-pointer ${
              dragState?.hoveredDest === 'off'
                ? 'bg-[#34A869] border-[#A7F3D0] scale-[1.02] shadow-[0_0_20px_rgba(52,211,153,0.65)]'
                : 'bg-[#2E8B57] border-[#6EE7B7]'
            }`}
          >
            خروج مهره انتخاب‌شده از تخته (برداشتن مهره)
          </button>
        </div>
      )}
    </div>
  );
};
