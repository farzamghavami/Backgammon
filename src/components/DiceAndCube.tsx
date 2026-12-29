import React from 'react';
import { toPersianDigits } from '../game/engine';

interface DieFaceProps {
  value: number;
  used?: boolean;
  rolling?: boolean;
  staggerMs?: number;
  ownerColor: 'white' | 'black';
  size?: 'xs' | 'sm' | 'md';
}

const PIP_MAP: Record<number, number[]> = {
  1: [4],
  2: [0, 8],
  3: [0, 4, 8],
  4: [0, 2, 6, 8],
  5: [0, 2, 4, 6, 8],
  6: [0, 2, 3, 5, 6, 8],
};

export const DieFace: React.FC<DieFaceProps> = React.memo(({
  value,
  used = false,
  rolling = false,
  staggerMs = 0,
  ownerColor,
  size = 'md',
}) => {
  const pips = PIP_MAP[value] || [];
  const isWhite = ownerColor === 'white';
  const dimClass =
    size === 'xs'
      ? 'w-7 h-7 sm:w-8 sm:h-8 p-1 sm:p-1.5 rounded-md sm:rounded-lg'
      : size === 'sm'
      ? 'w-8 h-8 sm:w-9 sm:h-9 p-1.5 rounded-lg'
      : 'w-12 h-12 p-2 rounded-xl';
  const pipSize =
    size === 'xs'
      ? 'w-1 h-1 sm:w-1.5 sm:h-1.5'
      : size === 'sm'
      ? 'w-1.5 h-1.5'
      : 'w-2 h-2';

  return (
    <div
      aria-label={`تاس ${toPersianDigits(value)}`}
      style={rolling && staggerMs > 0 ? { animationDelay: `${staggerMs}ms` } : undefined}
      className={`${dimClass} shrink-0 relative grid grid-cols-3 grid-rows-3 place-items-center select-none transition-[transform,opacity] duration-150 ease-out ${
        rolling ? 'animate-dice-tumble' : ''
      } ${
        used
          ? 'opacity-35 scale-90 grayscale'
          : 'opacity-100 scale-100 shadow-[0_6px_14px_rgba(0,0,0,0.55),inset_0_1px_2px_rgba(255,255,255,0.45)]'
      } ${
        isWhite
          ? 'bg-gradient-to-br from-[#FAF3E4] via-[#EFE1C6] to-[#D9C49F] border border-[#B99860]'
          : 'bg-gradient-to-br from-[#3B2A22] via-[#261A14] to-[#140D0A] border border-[#C99A49]/70'
      }`}
    >
      {Array.from({ length: 9 }).map((_, idx) => {
        const active = pips.includes(idx);
        return (
          <span
            key={idx}
            className={`${pipSize} rounded-full transition-opacity duration-100 ${
              active
                ? isWhite
                  ? 'bg-[#26160E] shadow-[inset_0_1px_1px_rgba(0,0,0,0.6)]'
                  : 'bg-[#EED59C] shadow-[0_0_2px_rgba(201,154,73,0.45)]'
                : 'opacity-0'
            }`}
          />
        );
      })}
    </div>
  );
});

interface DoublingCubeProps {
  value: number;
  owner: 'center' | 'white' | 'black';
  enabled: boolean;
  isCrawford: boolean;
  canOffer: boolean;
  onOfferDouble: () => void;
}

export const DoublingCube: React.FC<DoublingCubeProps> = React.memo(({
  value,
  owner,
  enabled,
  isCrawford,
  canOffer,
  onOfferDouble,
}) => {
  if (!enabled) return null;

  const displayNum = value === 1 ? 64 : value;
  const ownerText =
    owner === 'center'
      ? 'آزاد'
      : owner === 'white'
      ? 'نزد سفید'
      : 'نزد سیاه';

  return (
    <div className="flex flex-col items-center gap-1.5">
      <button
        type="button"
        disabled={!canOffer}
        onClick={onOfferDouble}
        title={
          isCrawford
            ? 'دست کرافورد: دابل غیرفعال است'
            : canOffer
            ? 'پیشنهاد دابل (داو)'
            : `مکعب دابل (${ownerText})`
        }
        className={`w-11 h-11 rounded-xl flex items-center justify-center font-display text-lg tabular-nums-fa border transition-[transform,opacity] duration-150 ${
          canOffer
            ? 'bg-gradient-to-br from-[#E6C78A] via-[#C99A49] to-[#8F6521] text-[#1A110B] border-[#FAF0D7] shadow-[0_4px_14px_rgba(201,154,73,0.45)] hover:scale-105 active:scale-95 cursor-pointer'
            : 'bg-gradient-to-br from-[#35241B] to-[#1E140F] text-[#D7B068] border-[#C99A49]/40 opacity-85 cursor-default'
        }`}
      >
        {toPersianDigits(displayNum)}
      </button>
      <span className="text-[11px] text-[#C8B9A4] whitespace-nowrap">
        {isCrawford ? 'کرافورد' : ownerText}
      </span>
    </div>
  );
});
