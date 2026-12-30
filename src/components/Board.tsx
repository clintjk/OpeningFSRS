import { useEffect, useRef, useState } from 'react';
import type { Chess, Square } from 'chess.js';
import { PIECES } from '../data/pieces';
import type { MoveArrow, PromotionPiece, Side } from '../types';

interface BoardProps {
  game: Chess;
  orientation: Side;
  showCoords: boolean;
  selected: string | null;
  hintedSquare: string | null;
  arrows: MoveArrow[];
  legalTargets: string[];
  wrongPulse: number;
  disabled?: boolean;
  canPickPiece: (square: string) => boolean;
  onSquareTap: (square: string) => void;
  pendingPromotion: { from: string; to: string; color: Side } | null;
  onSelectPromotion: (piece: PromotionPiece) => void;
  onCancelPromotion: () => void;
}

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
const PROMO_PIECES: Array<{ code: PromotionPiece; label: string }> = [
  { code: 'q', label: 'Queen' },
  { code: 'r', label: 'Rook' },
  { code: 'b', label: 'Bishop' },
  { code: 'n', label: 'Knight' },
];

export function Board({
  game,
  orientation,
  showCoords,
  selected,
  hintedSquare,
  arrows,
  legalTargets,
  wrongPulse,
  disabled,
  canPickPiece,
  onSquareTap,
  pendingPromotion,
  onSelectPromotion,
  onCancelPromotion,
}: BoardProps) {
  const boardRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ from: string; piece: string } | null>(null);
  const [dragGhost, setDragGhost] = useState<{ piece: string; x: number; y: number } | null>(null);

  const isBlackView = orientation === 'b';
  const verboseHistory = game.history({ verbose: true });
  const lastMove = verboseHistory.length > 0 ? verboseHistory[verboseHistory.length - 1] : null;
  const targetSet = new Set(legalTargets);

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      if (!dragRef.current) return;
      setDragGhost({ piece: dragRef.current.piece, x: e.clientX, y: e.clientY });
    };
    const onUp = (e: PointerEvent) => {
      const drag = dragRef.current;
      dragRef.current = null;
      setDragGhost(null);
      if (!drag) return;
      const el = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-sq]') as HTMLElement | null;
      const targetSq = el?.dataset.sq;
      if (targetSq && targetSq !== drag.from) {
        onSquareTap(targetSq);
      }
    };
    const onCancel = () => {
      dragRef.current = null;
      setDragGhost(null);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
    };
  }, [onSquareTap]);

  const toCoords = (sq: string): [number, number] => {
    const f = sq.charCodeAt(0) - 97;
    const r = Number(sq[1]);
    return isBlackView ? [7.5 - f, r - 0.5] : [f + 0.5, 8.5 - r];
  };

  return (
    <div className="relative flex-1 min-w-0 select-none">
      <div
        ref={boardRef}
        key={wrongPulse}
        className={`grid grid-cols-8 grid-rows-8 aspect-square w-full overflow-hidden rounded-lg touch-none shadow-sm ${
          wrongPulse > 0 ? 'board-wrong' : ''
        }`}
        role="grid"
        aria-label="Chessboard"
      >
        {Array.from({ length: 64 }, (_, n) => {
          const x = n % 8;
          const y = n >> 3;
          const f = isBlackView ? 7 - x : x;
          const r = isBlackView ? y + 1 : 8 - y;
          const sq = `${FILES[f]}${r}` as Square;
          const piece = game.get(sq);
          const isDark = (f + r) % 2 === 1;
          const isSelected = sq === selected || sq === hintedSquare;
          const isLast = Boolean(lastMove && (lastMove.from === sq || lastMove.to === sq));
          const isTarget = targetSet.has(sq);
          const showRank = showCoords && x === 0;
          const showFile = showCoords && y === 7;
          const pieceCode = piece ? `${piece.color}${piece.type}` : null;

          return (
            <button
              key={sq}
              type="button"
              data-sq={sq}
              disabled={disabled && !piece}
              aria-label={piece ? `${sq} ${piece.color === 'w' ? 'white' : 'black'} ${piece.type}` : sq}
              onPointerDown={(e) => {
                if (e.button !== 0 || disabled) return;
                onSquareTap(sq);
                if (pieceCode && canPickPiece(sq)) {
                  dragRef.current = { from: sq, piece: pieceCode };
                }
              }}
              onClick={(e) => {
                // Support keyboard activation (Enter/Space) without double-firing after pointerdown.
                if (e.detail === 0 && !disabled) {
                  onSquareTap(sq);
                }
              }}
              style={{
                backgroundColor: isDark ? 'var(--board-dk)' : 'var(--board-lt)',
                backgroundImage: isSelected
                  ? 'linear-gradient(var(--sq-sel), var(--sq-sel))'
                  : isLast
                    ? 'linear-gradient(var(--sq-last), var(--sq-last))'
                    : undefined,
              }}
              className="relative flex min-h-0 min-w-0 items-center justify-center border-0 p-0 focus-visible:z-10 focus-visible:outline-offset-[-2px]"
            >
              {showRank && (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute top-0.5 left-1 text-[10px] font-bold leading-none font-mono-num"
                  style={{ color: isDark ? 'var(--board-lt)' : 'var(--board-dk)' }}
                >
                  {r}
                </span>
              )}
              {showFile && (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute right-1 bottom-0.5 text-[10px] font-bold leading-none font-mono-num"
                  style={{ color: isDark ? 'var(--board-lt)' : 'var(--board-dk)' }}
                >
                  {FILES[f]}
                </span>
              )}
              {isTarget && !piece && (
                <span
                  aria-hidden="true"
                  className="pointer-events-none h-[28%] w-[28%] rounded-full bg-slate-900/30"
                />
              )}
              {isTarget && piece && (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-[6%] rounded-full border-[3px] border-slate-900/35"
                />
              )}
              {pieceCode && (
                <img
                  src={PIECES[pieceCode]}
                  alt=""
                  draggable={false}
                  className={`pointer-events-none h-[90%] w-[90%] transition-opacity duration-100 ${
                    dragGhost && dragRef.current?.from === sq ? 'opacity-35' : 'opacity-100'
                  }`}
                />
              )}
            </button>
          );
        })}
      </div>

      {/* Move arrows overlay */}
      <svg
        viewBox="0 0 8 8"
        className="pointer-events-none absolute inset-0 h-full w-full"
        aria-hidden="true"
      >
        {arrows.map((m, idx) => {
          const [a, b] = toCoords(m.from);
          const [c, d] = toCoords(m.to);
          const angle = Math.atan2(d - b, c - a);
          const pt = (len: number, turn: number) =>
            `${c - len * Math.cos(angle + turn)},${d - len * Math.sin(angle + turn)}`;
          return (
            <g key={`${m.from}-${m.to}-${idx}`} opacity={idx === 0 ? 0.86 : 0.62}>
              <line
                x1={a}
                y1={b}
                x2={c - 0.3 * Math.cos(angle)}
                y2={d - 0.3 * Math.sin(angle)}
                stroke="var(--arrow)"
                strokeWidth="0.16"
                strokeLinecap="round"
              />
              <polygon
                points={`${c},${d} ${pt(0.42, 0.54)} ${pt(0.42, -0.54)}`}
                fill="var(--arrow)"
              />
            </g>
          );
        })}
      </svg>

      {/* Promotion picker */}
      {pendingPromotion && (
        <div
          className="absolute inset-0 z-20 flex items-center justify-center rounded-lg bg-slate-950/45 p-4"
          onClick={onCancelPromotion}
        >
          <div
            className="flex flex-col gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3 shadow-lg"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-label="Choose promotion piece"
          >
            <p className="text-center text-xs font-semibold text-[var(--ink-muted)]">
              Promote pawn to
            </p>
            <div className="flex items-center gap-2">
              {PROMO_PIECES.map(({ code, label }) => (
                <button
                  key={code}
                  type="button"
                  onClick={() => onSelectPromotion(code)}
                  aria-label={label}
                  className="flex h-12 w-12 items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--bg)] hover:border-[var(--accent)] hover:bg-[var(--accent-soft)] transition-colors"
                >
                  <img
                    src={PIECES[`${pendingPromotion.color}${code}`]}
                    alt={label}
                    className="h-9 w-9"
                  />
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Dragged piece ghost */}
      {dragGhost && (
        <img
          src={PIECES[dragGhost.piece]}
          alt=""
          className="pointer-events-none fixed z-50 h-14 w-14 -translate-x-1/2 -translate-y-1/2 drop-shadow-md"
          style={{ left: dragGhost.x, top: dragGhost.y }}
        />
      )}
    </div>
  );
}
