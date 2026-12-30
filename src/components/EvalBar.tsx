import { winChance } from '../lib/engine';
import type { EngineStatus, Side } from '../types';

interface EvalBarProps {
  visible: boolean;
  orientation: Side;
  whiteCp: number | null;
  mate: number | null;
  status: EngineStatus;
}

export function EvalBar({
  visible,
  orientation,
  whiteCp,
  mate,
  status,
}: EvalBarProps) {
  if (!visible) return null;

  const isFlipped = orientation === 'b';
  let whitePercent = 50;
  let scoreText = '–';
  let whiteAhead = true;

  if (whiteCp !== null) {
    whiteAhead = whiteCp >= 0;
    if (mate !== null) {
      const dist = Math.abs(mate);
      scoreText = dist === 0 ? (whiteCp > 0 ? '1-0' : '0-1') : `M${dist}`;
      whitePercent = whiteAhead ? 100 : 0;
    } else {
      whitePercent = Math.max(2, Math.min(98, 100 * winChance(whiteCp)));
      scoreText = Math.abs(whiteCp / 100).toFixed(1);
    }
  } else if (status === 'loading') {
    scoreText = '...';
  }

  const labelAtBottom = whiteAhead !== isFlipped;

  return (
    <div
      className={`relative flex w-7 shrink-0 flex-col overflow-hidden rounded-md border border-[var(--border)] bg-[#2a303c] ${
        isFlipped ? 'justify-start' : 'justify-end'
      }`}
      aria-label={`Position evaluation ${scoreText}`}
      title={
        status === 'missing-wasm'
          ? 'Place stockfish-19-lite-single.wasm in public/ to enable evaluation'
          : `Evaluation: ${scoreText}`
      }
    >
      <div
        className="w-full bg-[#f4f6fa] transition-all duration-300 ease-out"
        style={{ height: `${whitePercent}%` }}
      />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-1/2 h-[2px] -translate-y-1/2 bg-[#d9534f]/80"
      />
      <span
        className={`pointer-events-none absolute inset-x-0 text-center text-[10px] font-semibold leading-none font-mono-num ${
          labelAtBottom ? 'bottom-1.5' : 'top-1.5'
        } ${whiteAhead ? 'text-[#1c2330]' : 'text-[#eef1f7]'}`}
      >
        {scoreText}
      </span>
    </div>
  );
}
