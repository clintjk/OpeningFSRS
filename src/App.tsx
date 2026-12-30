import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chess, type Square } from 'chess.js';
import {
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  RotateCcw,
  Settings as SettingsIcon,
  User as UserIcon,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { Board } from './components/Board';
import { EvalBar } from './components/EvalBar';
import { SettingsView } from './components/SettingsView';
import { BOARD_PALETTES, STARTER_OPENINGS } from './data/openings';
import { api } from './lib/api';
import { playTone } from './lib/audio';
import { stockfish } from './lib/engine';
import { createNewCard, createScheduler, isDue, rateCard } from './lib/fsrs';
import type { ParsedStudy } from './lib/lichess';
import {
  buildTranspositionIndex,
  cleanMoves,
  compileOpening,
  dueItems,
  fen4,
  findExploreMatch,
  formatMoveHistory,
  keyOf,
  learnedCount,
  pctOf,
  pickWeightedLine,
  tryMoveVerbose,
  validateSingleLine,
} from './lib/repertoire';
import { DEFAULT_SETTINGS, loadData, saveData, sanitizePersistedData } from './lib/storage';
import type {
  AppMode,
  CompiledLine,
  DueItem,
  EngineStatus,
  MoveArrow,
  Opening,
  OpeningLineDef,
  PersistedData,
  PromotionPiece,
  Settings,
  Side,
  UserProfile,
} from './types';

function progressColor(pct: number): string {
  if (pct < 34) return 'var(--bad)';
  if (pct < 67) return 'var(--warn)';
  if (pct < 100) return 'var(--accent)';
  return 'var(--ok)';
}

function replayMoves(moves: string[], count?: number): Chess {
  const g = new Chess();
  const limit = count === undefined ? moves.length : Math.max(0, Math.min(moves.length, count));
  for (let i = 0; i < limit; i++) {
    g.move(moves[i]);
  }
  return g;
}

export default function App() {
  const [data, setData] = useState<PersistedData>(() => loadData());
  const [serverOpenings, setServerOpenings] = useState<Opening[]>(() =>
    STARTER_OPENINGS.map((o) => ({ ...o, source: 'starter' as const, posNotes: {} })),
  );
  const [serverAvailable, setServerAvailable] = useState(true);
  const [setupRequired, setSetupRequired] = useState(false);
  const [allowSignup, setAllowSignup] = useState(true);
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [guestCardCount, setGuestCardCount] = useState(() => Object.keys(loadData().c).length);

  const [mode, setMode] = useState<AppMode>('learn');
  const [lastMode, setLastMode] = useState<Exclude<AppMode, 'settings'>>('learn');
  const [selectedOpeningId, setSelectedOpeningId] = useState<string | null>(null);
  const [managedOpeningId, setManagedOpeningId] = useState<string | null>(null);
  const [explore, setExplore] = useState(false);
  const [sessionRunning, setSessionRunning] = useState(false);

  // Move / game state
  const [history, setHistory] = useState<string[]>([]);
  const [viewPly, setViewPly] = useState<number | null>(null);
  const [selectedSq, setSelectedSq] = useState<string | null>(null);
  const [flipped, setFlipped] = useState(false);
  const [pendingPromotion, setPendingPromotion] = useState<{ from: string; to: string; color: Side } | null>(null);

  // Training session state
  const [activeLine, setActiveLine] = useState<CompiledLine | null>(null);
  const [ply, setPly] = useState(0);
  const [queue, setQueue] = useState<DueItem[]>([]);
  const [inReviewQueue, setInReviewQueue] = useState(false);
  const [hintedSq, setHintedSq] = useState<string | null>(null);
  const [arrowOn, setArrowOn] = useState(false);
  const [tries, setTries] = useState(0);
  const [taught, setTaught] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [wrongPulse, setWrongPulse] = useState(0);

  // Engine state (scores stored in White perspective with source FEN to prevent flipping during searches)
  const [engineStatus, setEngineStatus] = useState<EngineStatus>('idle');
  const [engineEval, setEngineEval] = useState<{ whiteCp: number; mate: number | null; fen: string } | null>(null);
  const [engineSearching, setEngineSearching] = useState(false);
  const [engineBestMove, setEngineBestMove] = useState<{
    from: string;
    to: string;
    san: string;
    promotion?: PromotionPiece;
    fen: string;
  } | null>(null);

  const timerRef = useRef<number | null>(null);
  const movesContainerRef = useRef<HTMLDivElement | null>(null);
  const skipNextSyncRef = useRef(false);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => clearTimer, [clearTimer]);

  // Bootstrap unified opening catalog and setup status from self-hosted server
  useEffect(() => {
    let cancelled = false;
    void api
      .bootstrap()
      .then((res) => {
        if (cancelled) return;
        setServerAvailable(true);
        setSetupRequired(res.setupRequired);
        setAllowSignup(res.allowSignup);
        setServerOpenings(res.openings);
        setManagedOpeningId((prev) =>
          prev && res.openings.some((o) => o.id === prev) ? prev : res.openings[0]?.id ?? null,
        );
      })
      .catch(() => {
        if (!cancelled) setServerAvailable(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Persist guest data in localStorage, or debounce-sync signed-in progress to the server
  useEffect(() => {
    if (!token || !user) {
      saveData(data);
      setGuestCardCount(Object.keys(data.c).length);
      return;
    }
    if (skipNextSyncRef.current) {
      skipNextSyncRef.current = false;
      return;
    }
    const handle = window.setTimeout(() => {
      void api
        .saveProgress(token, {
          c: data.c,
          settings: data.settings,
          off: data.off,
          offR: data.offR,
        })
        .catch(() => {
          // Transient sync error; state stays intact in memory.
        });
    }, 500);
    return () => window.clearTimeout(handle);
  }, [data, token, user]);

  // Live FSRS scheduler (updates immediately when retention setting changes, no reload needed)
  const scheduler = useMemo(() => createScheduler(data.settings.retention), [data.settings.retention]);

  // Apply light/dark/system theme and board palette CSS variables
  useEffect(() => {
    const root = document.documentElement;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const applyTheme = () => {
      const dark = data.settings.theme === 'dark' || (data.settings.theme === 'system' && mq.matches);
      root.classList.toggle('dark', dark);
    };
    applyTheme();
    const palette = BOARD_PALETTES[data.settings.board];
    root.style.setProperty('--board-lt', palette.light);
    root.style.setProperty('--board-dk', palette.dark);
    mq.addEventListener('change', applyTheme);
    return () => mq.removeEventListener('change', applyTheme);
  }, [data.settings.theme, data.settings.board]);

  // Subscribe to Stockfish controller status
  useEffect(() => {
    return stockfish.subscribe((status) => {
      setEngineStatus(status);
    });
  }, []);

  // Unified catalog: starter and imported studies are identical server records
  const openings = serverOpenings;

  // Compile all openings reactively from their unified line definitions
  const compiledMap = useMemo(() => {
    const map = new Map<string, ReturnType<typeof compileOpening>>();
    const emptyShell: PersistedData = {
      ...data,
      lines: {},
      hidden: {},
      names: {},
      lineNotes: {},
    };
    for (const o of openings) {
      map.set(o.id, compileOpening(o, emptyShell));
    }
    return map;
  }, [openings]);

  const allDecks = useMemo(
    () => openings.map((o) => compiledMap.get(o.id)!).filter(Boolean),
    [openings, compiledMap],
  );

  const totalDueCount = useMemo(() => dueItems(allDecks, data.c).length, [allDecks, data.c]);

  const activeOpening = useMemo(
    () => (selectedOpeningId ? openings.find((o) => o.id === selectedOpeningId) ?? null : null),
    [openings, selectedOpeningId],
  );

  const managedDeck = useMemo(
    () => (managedOpeningId ? compiledMap.get(managedOpeningId) ?? allDecks[0] ?? null : allDecks[0] ?? null),
    [compiledMap, managedOpeningId, allDecks],
  );

  const isMixMode = mode === 'mix' || mode === 'review';
  const sessionDecks = useMemo(() => {
    if (isMixMode) {
      const offList = mode === 'review' ? data.offR : data.off;
      return openings.filter((o) => !offList.includes(o.id)).map((o) => compiledMap.get(o.id)!).filter(Boolean);
    }
    return activeOpening ? [compiledMap.get(activeOpening.id)!].filter(Boolean) : [];
  }, [isMixMode, mode, data.off, data.offR, openings, activeOpening, compiledMap]);

  // Board games derived from history + viewPly
  const liveGame = useMemo(() => replayMoves(history), [history]);
  const displayGame = useMemo(
    () => replayMoves(history, viewPly === null ? undefined : viewPly),
    [history, viewPly],
  );
  const currentFen = displayGame.fen();

  const isExploreView = mode === 'learn' && activeOpening !== null && explore;
  const activeSide: Side = isExploreView
    ? activeOpening.side
    : activeLine?.opening.side ?? activeOpening?.side ?? 'w';
  const orientation: Side = flipped ? (activeSide === 'w' ? 'b' : 'w') : activeSide;

  // Explore transposition index & match
  const exploreIndex = useMemo(() => {
    if (!activeOpening) return null;
    const deck = compiledMap.get(activeOpening.id);
    return deck ? buildTranspositionIndex(deck) : null;
  }, [activeOpening, compiledMap]);

  const exploreMatch = useMemo(() => {
    if (!isExploreView || !activeOpening || !exploreIndex) return null;
    const deck = compiledMap.get(activeOpening.id);
    if (!deck) return null;
    const slice = viewPly === null ? history : history.slice(0, viewPly);
    return findExploreMatch(deck, exploreIndex, slice);
  }, [isExploreView, activeOpening, exploreIndex, compiledMap, history, viewPly]);

  // Evaluate position in Explore mode (only re-runs when FEN, Explore state, or eval toggle changes)
  useEffect(() => {
    if (!isExploreView || !data.settings.eval) {
      setEngineSearching(false);
      return;
    }

    let cancelled = false;
    setEngineSearching(true);
    const turnAtFen = (currentFen.split(' ')[1] as Side) || 'w';

    void stockfish.evaluate(currentFen).then((res) => {
      if (cancelled) return;
      setEngineSearching(false);
      if (!res) return;

      // Convert UCI side-to-move score to White perspective once, tied to this exact FEN.
      const whiteCp = turnAtFen === 'w' ? res.cp : -res.cp;
      setEngineEval({ whiteCp, mate: res.mate, fen: currentFen });

      if (res.best && res.best.length >= 4) {
        const promo = res.best[4] as PromotionPiece | undefined;
        try {
          const test = new Chess(currentFen);
          const m = test.move({
            from: res.best.slice(0, 2),
            to: res.best.slice(2, 4),
            promotion: promo,
          });
          if (m) {
            setEngineBestMove({ from: m.from, to: m.to, san: m.san, promotion: promo, fen: currentFen });
            return;
          }
        } catch {
          // Ignore illegal engine line if position changed.
        }
      }
      setEngineBestMove(null);
    });

    return () => {
      cancelled = true;
    };
  }, [isExploreView, data.settings.eval, currentFen]);

  // Keep current move scrolled into view inside the move bar
  useEffect(() => {
    const container = movesContainerRef.current;
    if (!container) return;
    const activeEl = container.querySelector('[data-active="true"]') as HTMLElement | null;
    if (activeEl) {
      container.scrollLeft = activeEl.offsetLeft - container.clientWidth / 2 + activeEl.clientWidth / 2;
    } else {
      container.scrollLeft = container.scrollWidth;
    }
  }, [history, viewPly]);

  // Expected move in training mode
  const isMyTurnInTraining = Boolean(
    activeLine &&
      !isExploreView &&
      ply < activeLine.moves.length &&
      (ply % 2 === 0) === (activeLine.opening.side === 'w'),
  );

  const expectedSan = useMemo(() => {
    if (!activeLine || isExploreView || !isMyTurnInTraining) return null;
    const deck = compiledMap.get(activeLine.opening.id);
    if (!deck) return null;
    return deck.answers[keyOf(activeLine.opening, liveGame)] ?? activeLine.moves[ply] ?? null;
  }, [activeLine, isExploreView, isMyTurnInTraining, compiledMap, liveGame, ply]);

  // Run one step of training progression when opponent moves or line finishes
  const advanceTraining = useCallback(
    (
      nextLine: CompiledLine,
      nextPly: number,
      nextHistory: string[],
      nextTaught: boolean,
      cardsSnapshot: PersistedData['c'],
      reviewMode: boolean,
      reviewRemaining: number,
    ) => {
      clearTimer();
      setHintedSq(null);
      setViewPly(null);
      setSelectedSq(null);
      setTries(0);

      const label = `${nextLine.opening.name}, ${nextLine.name}`;
      if (nextPly >= nextLine.moves.length) {
        setBusy(false);
        setArrowOn(false);
        setMessage(
          nextTaught
            ? `${label}: now play it again without arrows.`
            : `Line complete: ${label}.`,
        );
        return;
      }

      const myTurnNow = (nextPly % 2 === 0) === (nextLine.opening.side === 'w');
      if (!myTurnNow) {
        setBusy(true);
        setArrowOn(false);
        timerRef.current = window.setTimeout(() => {
          const mv = nextLine.moves[nextPly];
          const updatedHistory = [...nextHistory, mv];
          const updatedPly = nextPly + 1;
          setHistory(updatedHistory);
          setPly(updatedPly);
          advanceTraining(
            nextLine,
            updatedPly,
            updatedHistory,
            nextTaught,
            cardsSnapshot,
            reviewMode,
            reviewRemaining,
          );
        }, 180);
        return;
      }

      setBusy(false);
      const posGame = replayMoves(nextHistory);
      const card = cardsSnapshot[keyOf(nextLine.opening, posGame)];
      const want = compiledMap.get(nextLine.opening.id)?.answers[keyOf(nextLine.opening, posGame)] ?? nextLine.moves[nextPly];
      const shouldTeach = !card && !reviewMode;
      setArrowOn(shouldTeach);
      if (shouldTeach) setTaught(true);

      const lastOpp = nextHistory[nextHistory.length - 1];
      if (reviewMode) {
        setMessage(`Review (${reviewRemaining} left) · ${label}. ${lastOpp ? `They played ${lastOpp}. ` : ''}Your move.`);
      } else if (shouldTeach) {
        setMessage(`${label}. ${lastOpp ? `They played ${lastOpp}. ` : ''}New move: follow the arrow (${want}).`);
      } else if (card && card.state !== 2) {
        setMessage(`${label}. ${lastOpp ? `They played ${lastOpp}. ` : ''}Your move. Use Show a hint if stuck.`);
      } else {
        setMessage(`${label}. ${lastOpp ? `They played ${lastOpp}. ` : ''}Your move.`);
      }
    },
    [clearTimer, compiledMap],
  );

  const startTrainingLine = useCallback(
    (linePick?: CompiledLine | null, overrideDecks?: ReturnType<typeof compileOpening>[]) => {
      clearTimer();
      setPendingPromotion(null);
      const decksToUse = overrideDecks ?? sessionDecks;
      const chosen = linePick ?? pickWeightedLine(decksToUse, data.c);
      if (!chosen) {
        setMessage('No lines to practise here. Add or restore one in Settings.');
        setActiveLine(null);
        return;
      }
      setInReviewQueue(false);
      setQueue([]);
      setActiveLine(chosen);
      setHistory([]);
      setPly(0);
      setViewPly(null);
      setSelectedSq(null);
      setTaught(false);
      setHintedSq(null);
      setArrowOn(false);
      setTries(0);
      advanceTraining(chosen, 0, [], false, data.c, false, 0);
    },
    [clearTimer, sessionDecks, data.c, advanceTraining],
  );

  const startReviewItem = useCallback(
    (items: DueItem[], cardsSnapshot: PersistedData['c']) => {
      clearTimer();
      setPendingPromotion(null);
      if (!items.length) {
        setInReviewQueue(false);
        setQueue([]);
        setBusy(true);
        setArrowOn(false);
        setHintedSq(null);
        setMessage('Review finished. Nothing else is due right now.');
        return;
      }
      const current = items[0];
      const prefixMoves = current.line.moves.slice(0, current.ply);
      setInReviewQueue(true);
      setQueue(items);
      setActiveLine(current.line);
      setHistory(prefixMoves);
      setPly(current.ply);
      setViewPly(null);
      setSelectedSq(null);
      setTaught(false);
      setHintedSq(null);
      setArrowOn(false);
      setTries(0);
      advanceTraining(current.line, current.ply, prefixMoves, false, cardsSnapshot, true, items.length);
    },
    [clearTimer, advanceTraining],
  );

  const resetExplore = useCallback(() => {
    clearTimer();
    setPendingPromotion(null);
    setHistory([]);
    setViewPly(null);
    setSelectedSq(null);
    setHintedSq(null);
    setArrowOn(false);
    setFlipped(false);
    setBusy(false);
    setMessage('');
  }, [clearTimer]);

  const switchMode = (nextMode: AppMode) => {
    clearTimer();
    setPendingPromotion(null);
    setSelectedSq(null);
    setHintedSq(null);
    setArrowOn(false);
    setBusy(false);

    if (nextMode === 'settings') {
      if (mode !== 'settings') {
        setLastMode(mode);
        if (selectedOpeningId) setManagedOpeningId(selectedOpeningId);
      }
      setMode('settings');
      return;
    }

    setMode(nextMode);
    setSessionRunning(false);
    setInReviewQueue(false);
    setQueue([]);
    setMessage('');

    if (nextMode === 'learn') {
      if (selectedOpeningId) {
        const deck = compiledMap.get(selectedOpeningId);
        setExplore(false);
        startTrainingLine(null, deck ? [deck] : []);
      }
    } else {
      setExplore(false);
    }
  };

  const openOpeningFromChooser = (openingId: string) => {
    const deck = compiledMap.get(openingId);
    setSelectedOpeningId(openingId);
    setManagedOpeningId(openingId);
    setMode('learn');
    setExplore(false);
    setFlipped(false);
    startTrainingLine(null, deck ? [deck] : []);
  };

  const handleToggleSubMode = (wantExplore: boolean) => {
    setPendingPromotion(null);
    setExplore(wantExplore);
    if (wantExplore) {
      resetExplore();
    } else if (activeOpening) {
      const deck = compiledMap.get(activeOpening.id);
      startTrainingLine(null, deck ? [deck] : []);
    }
  };

  const registerMiss = useCallback(
    (prefix = '') => {
      if (!activeLine || !expectedSan) return;
      const posKey = keyOf(activeLine.opening, liveGame);
      const nextTries = tries + 1;
      setTries(nextTries);

      if (nextTries === 1) {
        setData((prev) => ({
          ...prev,
          c: {
            ...prev.c,
            [posKey]: prev.c[posKey]
              ? rateCard(scheduler, prev.c[posKey], false)
              : createNewCard(),
          },
        }));
      }

      if (nextTries > 1) {
        setArrowOn(true);
        setHintedSq(null);
        setMessage(`${prefix}Follow the arrow: ${expectedSan}.`);
      } else {
        const moveInfo = tryMoveVerbose(liveGame.fen(), expectedSan);
        setHintedSq(moveInfo?.from ?? null);
        setMessage(`${prefix}Hint: move the highlighted piece.`);
      }
    },
    [activeLine, expectedSan, liveGame, tries, scheduler],
  );

  const commitMove = useCallback(
    (from: string, to: string, promotion?: PromotionPiece) => {
      if (isExploreView) {
        const base = viewPly === null ? liveGame : replayMoves(history, viewPly);
        const baseHistory = viewPly === null ? history : history.slice(0, viewPly);
        try {
          const moved = base.move({ from, to, promotion });
          if (moved) {
            setHistory([...baseHistory, moved.san]);
            setViewPly(null);
            setSelectedSq(null);
            playTone(520, data.settings.sound);
          }
        } catch {
          setSelectedSq(null);
        }
        return;
      }

      if (busy || viewPly !== null || !isMyTurnInTraining || !activeLine || !expectedSan) return;
      const posKey = keyOf(activeLine.opening, liveGame);
      const attemptGame = new Chess(liveGame.fen());
      let moved;
      try {
        moved = attemptGame.move({ from, to, promotion });
      } catch {
        setSelectedSq(null);
        return;
      }
      setSelectedSq(null);
      if (!moved) return;

      if (moved.san !== expectedSan) {
        playTone(150, data.settings.sound, 0.22);
        setWrongPulse((n) => n + 1);
        registerMiss(`Not ${moved.san}. `);
        return;
      }

      // First encounter taught via arrow is not rated as a recalled test.
      let updatedCards = data.c;
      const existing = data.c[posKey];
      if (!existing) {
        updatedCards = { ...data.c, [posKey]: createNewCard() };
      } else if (!arrowOn && tries === 0 && isDue(existing)) {
        updatedCards = { ...data.c, [posKey]: rateCard(scheduler, existing, true) };
      }
      if (updatedCards !== data.c) {
        setData((prev) => ({ ...prev, c: updatedCards }));
      }

      const nextHistory = [...history, moved.san];
      const nextPly = ply + 1;
      setHistory(nextHistory);
      setPly(nextPly);
      playTone(520, data.settings.sound);

      if (inReviewQueue) {
        const nextQueue = tries > 0 ? [...queue.slice(1), queue[0]] : queue.slice(1);
        setBusy(true);
        setMessage('Correct.');
        clearTimer();
        timerRef.current = window.setTimeout(() => {
          startReviewItem(nextQueue, updatedCards);
        }, 550);
        return;
      }

      advanceTraining(activeLine, nextPly, nextHistory, taught, updatedCards, false, 0);
    },
    [
      isExploreView,
      viewPly,
      liveGame,
      history,
      data,
      busy,
      isMyTurnInTraining,
      activeLine,
      expectedSan,
      registerMiss,
      arrowOn,
      tries,
      scheduler,
      ply,
      inReviewQueue,
      queue,
      clearTimer,
      startReviewItem,
      advanceTraining,
      taught,
    ],
  );

  const handleSquareTap = useCallback(
    (square: string) => {
      if (pendingPromotion) return;

      if (isExploreView) {
        const boardToUse = viewPly === null ? liveGame : displayGame;
        const piece = boardToUse.get(square as Square);
        if (piece && piece.color === boardToUse.turn()) {
          setSelectedSq(square);
          return;
        }
        if (!selectedSq) return;

        // Check if this move requires pawn promotion
        const moving = boardToUse.get(selectedSq as Square);
        const isPromoRank = square[1] === '8' || square[1] === '1';
        if (moving && moving.type === 'p' && isPromoRank) {
          const legal = boardToUse.moves({ square: selectedSq as Square, verbose: true });
          if (legal.some((m) => m.to === square && m.promotion)) {
            setPendingPromotion({ from: selectedSq, to: square, color: moving.color as Side });
            return;
          }
        }
        commitMove(selectedSq, square);
        return;
      }

      if (busy || viewPly !== null || !isMyTurnInTraining || !activeLine) return;
      const piece = liveGame.get(square as Square);
      if (piece && piece.color === activeLine.opening.side) {
        setSelectedSq(square);
        return;
      }
      if (!selectedSq) return;

      const moving = liveGame.get(selectedSq as Square);
      const isPromoRank = square[1] === '8' || square[1] === '1';
      if (moving && moving.type === 'p' && isPromoRank) {
        const legal = liveGame.moves({ square: selectedSq as Square, verbose: true });
        if (legal.some((m) => m.to === square && m.promotion)) {
          setPendingPromotion({ from: selectedSq, to: square, color: moving.color as Side });
          return;
        }
      }
      commitMove(selectedSq, square);
    },
    [
      pendingPromotion,
      isExploreView,
      viewPly,
      liveGame,
      displayGame,
      selectedSq,
      commitMove,
      busy,
      isMyTurnInTraining,
      activeLine,
    ],
  );

  // Legal move dots for selected piece
  const legalTargets = useMemo(() => {
    if (!selectedSq) return [];
    const board = isExploreView ? displayGame : liveGame;
    try {
      return board.moves({ square: selectedSq as Square, verbose: true }).map((m) => m.to);
    } catch {
      return [];
    }
  }, [selectedSq, isExploreView, displayGame, liveGame]);

  // Move arrows for Board
  const arrows = useMemo<MoveArrow[]>(() => {
    if (isExploreView) {
      if (exploreMatch?.isCurrent && exploreMatch.isYourTurn && exploreMatch.nextMoves.length > 0) {
        return exploreMatch.nextMoves
          .map((san) => tryMoveVerbose(currentFen, san))
          .filter((m): m is { from: string; to: string; san: string } => Boolean(m))
          .map((m) => ({ from: m.from, to: m.to }));
      }
      const viewedLen = viewPly === null ? history.length : viewPly;
      if (viewedLen > 0 && engineBestMove && engineBestMove.fen === currentFen) {
        return [{ from: engineBestMove.from, to: engineBestMove.to }];
      }
      return [];
    }
    if (arrowOn && viewPly === null && isMyTurnInTraining && expectedSan) {
      const m = tryMoveVerbose(liveGame.fen(), expectedSan);
      return m ? [{ from: m.from, to: m.to }] : [];
    }
    return [];
  }, [isExploreView, exploreMatch, currentFen, viewPly, history.length, engineBestMove, arrowOn, isMyTurnInTraining, expectedSan, liveGame]);

  // Step / jump navigation (single state update — no looping click hacks)
  const browseTo = useCallback(
    (targetPly: number) => {
      const clamped = Math.max(0, Math.min(history.length, targetPly));
      setViewPly(clamped === history.length ? null : clamped);
      setSelectedSq(null);
    },
    [history.length],
  );

  const showingBoard =
    mode !== 'settings' &&
    ((mode === 'learn' && activeOpening !== null) || (isMixMode && sessionRunning));

  // Keyboard shortcuts: Left/Right step, Up/Down jump straight to start/end
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!showingBoard || e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target && target.matches('input, textarea, select')) return;

      const at = viewPly === null ? history.length : viewPly;
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        browseTo(at - 1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        browseTo(at + 1);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        browseTo(0);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        browseTo(history.length);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showingBoard, viewPly, history.length, browseTo]);


  // Account auth handlers
  const handleAuthSuccess = (
    nextToken: string,
    nextUser: UserProfile,
    serverProgress: { c: Record<string, unknown>; settings: unknown; off: string[]; offR: string[] },
  ) => {
    const localBefore = loadData();
    setGuestCardCount(Object.keys(localBefore.c).length);
    const sanitized = sanitizePersistedData({
      c: serverProgress.c,
      settings: serverProgress.settings ?? DEFAULT_SETTINGS,
      off: serverProgress.off ?? [],
      offR: serverProgress.offR ?? [],
      lines: {},
      custom: [],
      hidden: {},
      names: {},
    });
    skipNextSyncRef.current = true;
    setToken(nextToken);
    setUser(nextUser);
    setSetupRequired(false);
    if (sanitized) setData(sanitized);
  };

  const handleLogout = () => {
    if (token) {
      void api.logout(token).catch(() => {});
    }
    setToken(null);
    setUser(null);
    skipNextSyncRef.current = true;
    const localData = loadData();
    setData(localData);
    setGuestCardCount(Object.keys(localData.c).length);
  };

  const handleImportGuestProgress = async () => {
    if (!token) return;
    const localData = loadData();
    const res = await api.importProgress(token, {
      c: localData.c,
      settings: localData.settings,
      off: localData.off,
      offR: localData.offR,
    });
    skipNextSyncRef.current = true;
    setData((prev) => ({
      ...prev,
      c: res.progress.c,
      settings: res.progress.settings,
      off: res.progress.off,
      offR: res.progress.offR,
    }));
  };

  // Unified admin-only catalog mutations (starter and imported openings behave identically)
  const updateOpeningMeta = async (openingId: string, name: string, side: Side) => {
    if (!token || user?.role !== 'admin') {
      return { ok: false as const, reason: 'Admin sign-in required.' };
    }
    try {
      const res = await api.updateOpening(token, openingId, { name, side });
      setServerOpenings((prev) => prev.map((o) => (o.id === openingId ? res.opening : o)));
      return { ok: true as const, message: 'Opening updated.' };
    } catch (err) {
      return { ok: false as const, reason: err instanceof Error ? err.message : 'Update failed.' };
    }
  };

  const addLineToOpening = async (openingId: string, name: string, rawMoves: string, note: string) => {
    if (!token || user?.role !== 'admin') {
      return { ok: false as const, reason: 'Admin sign-in required.' };
    }
    const opening = openings.find((o) => o.id === openingId);
    const deck = compiledMap.get(openingId);
    if (!opening || !deck) return { ok: false as const, reason: 'Opening not found.' };
    const cleaned = cleanMoves(rawMoves);
    const check = validateSingleLine(opening, cleaned, deck.answers);
    if (!check.ok) return { ok: false as const, reason: check.reason };
    const lineDef: OpeningLineDef = {
      name: name.trim() || `Line ${opening.lines.length + 1}`,
      weight: 5,
      moves: check.moves.join(' '),
      ...(note.trim() ? { note: note.trim() } : {}),
    };
    try {
      const res = await api.updateOpening(token, openingId, {
        lines: [...opening.lines, lineDef],
      });
      setServerOpenings((prev) => prev.map((o) => (o.id === openingId ? res.opening : o)));
      return { ok: true as const, message: 'Line added.' };
    } catch (err) {
      return { ok: false as const, reason: err instanceof Error ? err.message : 'Could not add line.' };
    }
  };

  const editLineInOpening = async (openingId: string, lineIndex: number, next: OpeningLineDef) => {
    if (!token || user?.role !== 'admin') {
      return { ok: false as const, reason: 'Admin sign-in required.' };
    }
    const opening = openings.find((o) => o.id === openingId);
    if (!opening) return { ok: false as const, reason: 'Opening not found.' };
    const cleaned = cleanMoves(next.moves);
    if (!cleaned) return { ok: false as const, reason: 'Line moves cannot be empty.' };

    const remaining = opening.lines.filter((_, i) => i !== lineIndex);
    const draftOpening: Opening = { ...opening, lines: remaining };
    const draftDeck = compileOpening(draftOpening, {
      ...data,
      lines: {},
      hidden: {},
      names: {},
      lineNotes: {},
    });
    const check = validateSingleLine(opening, cleaned, draftDeck.answers);
    if (!check.ok) return { ok: false as const, reason: check.reason };

    const updatedLines = opening.lines.map((l, i) =>
      i === lineIndex
        ? {
            name: next.name.trim() || l.name,
            weight: next.weight || l.weight,
            moves: check.moves.join(' '),
            ...(next.note?.trim() ? { note: next.note.trim() } : {}),
          }
        : l,
    );
    try {
      const res = await api.updateOpening(token, openingId, { lines: updatedLines });
      setServerOpenings((prev) => prev.map((o) => (o.id === openingId ? res.opening : o)));
      return { ok: true as const, message: 'Line saved.' };
    } catch (err) {
      return { ok: false as const, reason: err instanceof Error ? err.message : 'Could not save line.' };
    }
  };

  const deleteLineInOpening = async (openingId: string, lineIndex: number) => {
    if (!token || user?.role !== 'admin') {
      return { ok: false as const, reason: 'Admin sign-in required.' };
    }
    const opening = openings.find((o) => o.id === openingId);
    if (!opening) return { ok: false as const, reason: 'Opening not found.' };
    const updatedLines = opening.lines.filter((_, i) => i !== lineIndex);
    try {
      const res = await api.updateOpening(token, openingId, { lines: updatedLines });
      setServerOpenings((prev) => prev.map((o) => (o.id === openingId ? res.opening : o)));
      return { ok: true as const, message: 'Line deleted.' };
    } catch (err) {
      return { ok: false as const, reason: err instanceof Error ? err.message : 'Could not delete line.' };
    }
  };

  const addCustomOpening = async (name: string, side: Side, rawRows: string) => {
    if (!token || user?.role !== 'admin') {
      return { ok: false as const, reason: 'Admin sign-in required.' };
    }
    const trimmed = name.trim();
    const rows = rawRows.split('\n').map(cleanMoves).filter(Boolean);
    if (!trimmed || !rows.length) {
      return { ok: false as const, reason: 'Give the opening a name and at least one line.' };
    }
    const draftOp: Opening = { id: 'draft', name: trimmed, side, lines: [] };
    const answers: Record<string, string> = {};
    const validLines: OpeningLineDef[] = [];
    const errors: string[] = [];
    for (let i = 0; i < rows.length; i++) {
      const res = validateSingleLine(draftOp, rows[i], answers);
      if (res.ok) {
        Object.assign(answers, res.found);
        validLines.push({
          name: `Line ${validLines.length + 1}`,
          weight: 5,
          moves: res.moves.join(' '),
        });
      } else {
        errors.push(res.reason);
      }
    }
    if (!validLines.length) {
      return { ok: false as const, reason: errors[0] || 'No lines could be read.' };
    }
    try {
      const created = await api.createOpening(token, {
        name: trimmed,
        side,
        lines: validLines,
        source: 'custom',
      });
      setServerOpenings((prev) => [...prev, created.opening]);
      return {
        ok: true as const,
        id: created.opening.id,
        message: errors.length
          ? `Added ${trimmed} (${errors.length} line(s) skipped: ${errors[0]})`
          : `Added ${trimmed}.`,
      };
    } catch (err) {
      return { ok: false as const, reason: err instanceof Error ? err.message : 'Could not add opening.' };
    }
  };

  const importStudy = async (study: ParsedStudy) => {
    if (!token || user?.role !== 'admin') {
      return { ok: false as const, reason: 'Admin sign-in required.' };
    }
    const trimmed = study.title.trim() || 'Imported Study';
    const draftOp: Opening = { id: 'draft', name: trimmed, side: study.side, lines: [] };
    const answers: Record<string, string> = {};
    const validLines: OpeningLineDef[] = [];
    const seenMoves = new Set<string>();
    const posNotes: Record<string, string> = {};
    let conflictCount = 0;
    let firstConflict = '';
    let notesCount = 0;

    for (const line of study.lines) {
      if (!line.moves.length) continue;
      const res = validateSingleLine(draftOp, line.movesText, answers);
      if (!res.ok) {
        conflictCount++;
        if (!firstConflict) firstConflict = res.reason;
        continue;
      }
      const canonicalText = res.moves.join(' ');
      if (!canonicalText || seenMoves.has(canonicalText)) continue;
      seenMoves.add(canonicalText);

      Object.assign(answers, res.found);
      validLines.push({
        name: line.name || `Chapter ${validLines.length + 1}`,
        weight: 5,
        moves: canonicalText,
        ...(line.introNote ? { note: line.introNote } : {}),
      });
      if (line.introNote) notesCount++;

      // Send bare fen4 keys so the server namespaces them under the created opening ID.
      for (const [posFen4, noteText] of Object.entries(line.positionNotes)) {
        if (!posNotes[posFen4]) {
          posNotes[posFen4] = noteText;
          notesCount++;
        } else if (!posNotes[posFen4].includes(noteText)) {
          posNotes[posFen4] = `${posNotes[posFen4]} ${noteText}`;
        }
      }
    }

    if (!validLines.length) {
      return {
        ok: false as const,
        reason: firstConflict || 'No valid lines found in that study.',
      };
    }

    try {
      const created = await api.createOpening(token, {
        name: trimmed,
        side: study.side,
        lines: validLines,
        posNotes,
        source: 'lichess',
      });
      setServerOpenings((prev) => [...prev, created.opening]);

      const parts = [
        `Imported “${trimmed}” (${validLines.length} line${validLines.length === 1 ? '' : 's'}`,
      ];
      if (notesCount > 0) parts[0] += `, ${notesCount} note${notesCount === 1 ? '' : 's'}`;
      parts[0] += ').';
      if (conflictCount > 0) {
        parts.push(`${conflictCount} conflicting sideline${conflictCount === 1 ? '' : 's'} skipped.`);
      }
      if (study.skippedChapters.length > 0) {
        parts.push(`${study.skippedChapters.length} chapter${study.skippedChapters.length === 1 ? '' : 's'} skipped.`);
      }
      return { ok: true as const, id: created.opening.id, message: parts.join(' ') };
    } catch (err) {
      return { ok: false as const, reason: err instanceof Error ? err.message : 'Could not save study.' };
    }
  };

  const resetOpeningProgress = (openingId: string) => {
    setData((prev) => {
      const nextCards = { ...prev.c };
      for (const k of Object.keys(nextCards)) {
        if (k.startsWith(`${openingId}|`)) delete nextCards[k];
      }
      return { ...prev, c: nextCards };
    });
  };

  const deleteOpening = async (openingId: string) => {
    if (!token || user?.role !== 'admin') {
      return { ok: false as const, reason: 'Admin sign-in required.' };
    }
    const target = openings.find((o) => o.id === openingId);
    try {
      await api.deleteOpening(token, openingId);
      const remaining = openings.filter((o) => o.id !== openingId);
      setServerOpenings(remaining);
      setData((prev) => {
        const nextCards = { ...prev.c };
        for (const k of Object.keys(nextCards)) {
          if (k.startsWith(`${openingId}|`)) delete nextCards[k];
        }
        return {
          ...prev,
          c: nextCards,
          off: prev.off.filter((id) => id !== openingId),
          offR: prev.offR.filter((id) => id !== openingId),
        };
      });
      if (selectedOpeningId === openingId) setSelectedOpeningId(null);
      if (activeLine?.opening.id === openingId) setActiveLine(null);
      setManagedOpeningId(remaining[0]?.id ?? null);
      return {
        ok: true as const,
        message: `Deleted ${target?.name ?? 'opening'}.`,
      };
    } catch (err) {
      return { ok: false as const, reason: err instanceof Error ? err.message : 'Could not delete opening.' };
    }
  };

  const restoreDefaultOpenings = async () => {
    if (!token || user?.role !== 'admin') {
      return { ok: false as const, reason: 'Admin sign-in required.' };
    }
    try {
      const res = await api.restoreDefaultOpenings(token);
      setServerOpenings(res.openings);
      if (!managedOpeningId && res.openings.length > 0) {
        setManagedOpeningId(res.openings[0].id);
      }
      return {
        ok: true as const,
        message:
          res.added > 0
            ? `Restored ${res.added} starter opening${res.added === 1 ? '' : 's'}.`
            : 'All starter openings are already present.',
      };
    } catch (err) {
      return { ok: false as const, reason: err instanceof Error ? err.message : 'Could not restore starters.' };
    }
  };

  // Session progress summary
  const allSessionCardKeys = useMemo(
    () => sessionDecks.flatMap((d) => Object.keys(d.answers)),
    [sessionDecks],
  );
  const sessionLearned = learnedCount(allSessionCardKeys, data.c);
  const sessionPct = pctOf(allSessionCardKeys, data.c);

  const movePairs = useMemo(() => formatMoveHistory(history), [history]);
  const currentViewedPly = viewPly === null ? history.length : viewPly;
  const currentPosNote = useMemo(() => {
    const targetOp = isExploreView ? activeOpening : activeLine?.opening;
    if (!targetOp?.posNotes) return undefined;
    return targetOp.posNotes[`${targetOp.id}|${fen4(displayGame)}`];
  }, [isExploreView, activeOpening, activeLine, displayGame]);

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--ink)]">
      {/* Clean 3-zone top bar */}
      <header className="border-b border-[var(--border)] bg-[var(--surface)]">
        <div className="mx-auto flex h-16 max-w-[1040px] items-center justify-between gap-4 px-4 sm:px-6">
          <button
            type="button"
            onClick={() => {
              setSelectedOpeningId(null);
              switchMode('learn');
            }}
            className="whitespace-nowrap shrink-0 text-lg font-extrabold tracking-tight text-[var(--ink)]"
          >
            OpeningFSRS
          </button>

          {mode !== 'settings' && (
            <nav
              aria-label="Training modes"
              className="flex items-center gap-1 rounded-lg bg-[var(--surface-muted)] p-1"
            >
              {(
                [
                  { id: 'learn', label: 'Learn' },
                  { id: 'mix', label: 'Train' },
                  { id: 'review', label: totalDueCount > 0 ? `Review (${totalDueCount})` : 'Review' },
                ] as const
              ).map((tab) => {
                const active = mode === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    aria-current={active ? 'page' : undefined}
                    onClick={() => switchMode(tab.id)}
                    className={`min-h-[34px] whitespace-nowrap shrink-0 rounded-md px-3.5 text-sm font-semibold transition-colors ${
                      active
                        ? 'bg-[var(--surface)] text-[var(--ink)] shadow-sm'
                        : 'text-[var(--ink-muted)] hover:text-[var(--ink)]'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </nav>
          )}

          <div className="flex items-center gap-2 shrink-0">
            {mode !== 'settings' && (
              <button
                type="button"
                aria-label={user ? `Account (${user.name})` : 'Sign in'}
                title={user ? `${user.name} (${user.role === 'admin' ? 'Admin' : 'Member'})` : setupRequired ? 'Create admin account' : 'Sign in'}
                onClick={() => switchMode('settings')}
                className="inline-flex h-10 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 text-xs font-semibold text-[var(--ink)] transition-colors hover:bg-[var(--surface-muted)]"
              >
                <UserIcon className="h-4 w-4" />
                <span className="hidden sm:inline">
                  {user ? user.name : setupRequired ? 'Setup' : 'Sign in'}
                </span>
              </button>
            )}
            <button
              type="button"
              aria-label={mode === 'settings' ? 'Close settings' : 'Settings'}
              onClick={() => switchMode(mode === 'settings' ? lastMode : 'settings')}
              className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--surface)] text-[var(--ink)] transition-colors hover:bg-[var(--surface-muted)]"
            >
              {mode === 'settings' ? <X className="h-5 w-5" /> : <SettingsIcon className="h-5 w-5" />}
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1040px] px-4 py-6 sm:px-6">
        {/* Settings view */}
        {mode === 'settings' && (
          <SettingsView
            openings={openings}
            data={data}
            managedOpeningId={managedOpeningId}
            onSelectManagedOpening={setManagedOpeningId}
            managedDeck={managedDeck}
            onUpdateSettings={(patch: Partial<Settings>) =>
              setData((prev) => ({ ...prev, settings: { ...prev.settings, ...patch } }))
            }
            serverAvailable={serverAvailable}
            setupRequired={setupRequired}
            allowSignup={allowSignup}
            token={token}
            user={user}
            guestCardCount={guestCardCount}
            onAuthSuccess={handleAuthSuccess}
            onLogout={handleLogout}
            onImportGuestProgress={handleImportGuestProgress}
            onUpdateOpeningMeta={updateOpeningMeta}
            onAddLine={addLineToOpening}
            onEditLine={editLineInOpening}
            onDeleteLine={deleteLineInOpening}
            onAddOpening={addCustomOpening}
            onImportStudy={importStudy}
            onDeleteOpening={deleteOpening}
            onRestoreDefaults={restoreDefaultOpenings}
            onResetOpeningProgress={resetOpeningProgress}
            onImportBackup={(next) => {
              setData((prev) => ({
                ...prev,
                c: next.c,
                settings: next.settings,
                off: next.off,
                offR: next.offR,
              }));
            }}
          />
        )}

        {/* Opening chooser (Learn home) */}
        {mode === 'learn' && !activeOpening && (
          <section className="mx-auto max-w-[820px]">
            <div className="mb-5">
              <h1 className="text-2xl font-extrabold tracking-tight" style={{ textWrap: 'balance' }}>
                Choose an opening
              </h1>
              <p className="mt-1 text-sm text-[var(--ink-muted)]">
                Pick a repertoire to explore positions or drill moves with spaced repetition.
              </p>
            </div>
            {openings.length === 0 ? (
              <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-6 text-sm text-[var(--ink-muted)]">
                No openings are available yet. Open Settings to restore the starter openings or import a Lichess study.
              </div>
            ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {openings.map((o) => {
                const deck = compiledMap.get(o.id);
                const keys = deck ? Object.keys(deck.answers) : [];
                const pct = pctOf(keys, data.c);
                const due = deck ? dueItems([deck], data.c).length : 0;
                return (
                  <button
                    key={o.id}
                    type="button"
                    onClick={() => openOpeningFromChooser(o.id)}
                    className="flex flex-col items-start rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5 text-left transition-colors hover:border-[var(--accent)]"
                  >
                    <span className="text-base font-bold text-[var(--ink)]">{o.name}</span>
                    <span className="mt-1 text-xs text-[var(--ink-muted)]">
                      {o.side === 'w' ? 'White' : 'Black'}
                      {' · '}
                      {deck?.lines.length ?? 0} lines
                      {due > 0 ? ` · ${due} due` : ''}
                    </span>
                    <div className="mt-4 w-full">
                      <div className="mb-1.5 flex items-baseline justify-between text-xs text-[var(--ink-muted)]">
                        <span>Learned</span>
                        <span className="font-mono-num font-semibold text-[var(--ink)]">{pct}%</span>
                      </div>
                      <progress
                        className="trainer-bar"
                        max={100}
                        value={pct}
                        style={{ '--bar-color': progressColor(pct) } as React.CSSProperties}
                      />
                    </div>
                  </button>
                );
              })}
            </div>
            )}
          </section>
        )}

        {/* Train / Review setup */}
        {isMixMode && !sessionRunning && (
          <section className="mx-auto max-w-[600px] rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
            <h1 className="text-xl font-extrabold tracking-tight">
              {mode === 'review' ? 'Spaced Review' : 'Train'}
            </h1>
            <p className="mt-1 text-sm text-[var(--ink-muted)]">
              {mode === 'review'
                ? 'Choose which openings to include in your due queue.'
                : 'Choose which openings to train together.'}
            </p>
            <div className="mt-4 divide-y divide-[var(--border)]">
              {openings.map((o) => {
                const deck = compiledMap.get(o.id);
                const offKey = mode === 'review' ? 'offR' : 'off';
                const checked = !data[offKey].includes(o.id);
                const due = deck ? dueItems([deck], data.c).length : 0;
                const pct = deck ? pctOf(Object.keys(deck.answers), data.c) : 0;
                return (
                  <label key={o.id} className="flex cursor-pointer flex-col gap-1.5 py-3">
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            const nextOff = e.target.checked
                              ? data[offKey].filter((id) => id !== o.id)
                              : [...new Set([...data[offKey], o.id])];
                            setData((prev) => ({ ...prev, [offKey]: nextOff }));
                          }}
                          className="h-4 w-4 accent-[var(--accent)]"
                        />
                        <span className="text-sm font-semibold">{o.name}</span>
                      </div>
                      <span className="text-xs text-[var(--ink-muted)] font-mono-num">
                        {mode === 'review' ? `${due} due` : `${pct}%`}
                      </span>
                    </div>
                    <progress
                      className="trainer-bar"
                      max={100}
                      value={pct}
                      style={{ '--bar-color': progressColor(pct) } as React.CSSProperties}
                    />
                  </label>
                );
              })}
            </div>
            {(() => {
              const offKey = mode === 'review' ? 'offR' : 'off';
              const total = openings
                .filter((o) => !data[offKey].includes(o.id))
                .reduce((acc, o) => {
                  const deck = compiledMap.get(o.id);
                  if (!deck) return acc;
                  return acc + (mode === 'review' ? dueItems([deck], data.c).length : deck.lines.length);
                }, 0);
              return (
                <button
                  type="button"
                  disabled={total === 0}
                  onClick={() => {
                    const decks = openings
                      .filter((o) => !data[offKey].includes(o.id))
                      .map((o) => compiledMap.get(o.id)!)
                      .filter(Boolean);
                    setSessionRunning(true);
                    if (mode === 'review') {
                      startReviewItem(dueItems(decks, data.c), data.c);
                    } else {
                      startTrainingLine(null, decks);
                    }
                  }}
                  className="mt-5 min-h-[44px] w-full rounded-lg bg-[var(--ok)] px-5 py-2.5 text-sm font-semibold text-white transition-opacity hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  {mode === 'review' ? `Start review (${total})` : 'Start training'}
                </button>
              );
            })()}
          </section>
        )}

        {/* Active Board Workspace (Learn Explore / Learn Practise / Mix / Review) */}
        {showingBoard && (
          <div className="flex flex-col gap-4">
            {/* Compact workspace toolbar in Learn mode */}
            {mode === 'learn' && activeOpening && (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <select
                  aria-label="Opening"
                  value={activeOpening.id}
                  onChange={(e) => openOpeningFromChooser(e.target.value)}
                  className="min-h-[40px] rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 text-sm font-semibold"
                >
                  {openings.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name} ({o.side === 'w' ? 'White' : 'Black'})
                    </option>
                  ))}
                </select>

                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => handleToggleSubMode(false)}
                    className={`whitespace-nowrap text-sm transition-colors ${
                      !explore
                        ? 'font-semibold text-[var(--ink)]'
                        : 'font-medium text-[var(--ink-muted)] hover:text-[var(--ink)]'
                    }`}
                  >
                    Practise
                  </button>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={explore}
                    aria-label="Toggle between Practise and Explore"
                    onClick={() => handleToggleSubMode(!explore)}
                    className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full border border-[var(--border)] p-0.5 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] ${
                      explore ? 'bg-[var(--accent)]' : 'bg-[var(--surface-muted)]'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`h-5 w-5 rounded-full bg-white shadow-sm transition-transform duration-150 ${
                        explore ? 'translate-x-5' : 'translate-x-0.5'
                      }`}
                    />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleToggleSubMode(true)}
                    className={`whitespace-nowrap text-sm transition-colors ${
                      explore
                        ? 'font-semibold text-[var(--ink)]'
                        : 'font-medium text-[var(--ink-muted)] hover:text-[var(--ink)]'
                    }`}
                  >
                    Explore
                  </button>
                </div>
              </div>
            )}

            {/* Main 2-column responsive layout */}
            <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,540px)_1fr]">
              {/* Left column: Board + controls */}
              <section className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
                <div className="flex items-stretch gap-2.5">
                  <EvalBar
                    visible={isExploreView && data.settings.eval}
                    orientation={orientation}
                    whiteCp={engineEval ? engineEval.whiteCp : null}
                    mate={engineEval ? engineEval.mate : null}
                    status={engineStatus}
                  />
                  <Board
                    game={displayGame}
                    orientation={orientation}
                    showCoords={data.settings.coords}
                    selected={selectedSq}
                    hintedSquare={hintedSq}
                    arrows={arrows}
                    legalTargets={legalTargets}
                    wrongPulse={wrongPulse}
                    disabled={!isExploreView && (busy || viewPly !== null || !isMyTurnInTraining)}
                    canPickPiece={(sq) => {
                      if (isExploreView) {
                        const p = displayGame.get(sq as Square);
                        return Boolean(p && p.color === displayGame.turn());
                      }
                      if (busy || viewPly !== null || !isMyTurnInTraining || !activeLine) return false;
                      const p = liveGame.get(sq as Square);
                      return Boolean(p && p.color === activeLine.opening.side);
                    }}
                    onSquareTap={handleSquareTap}
                    pendingPromotion={pendingPromotion}
                    onSelectPromotion={(piece) => {
                      if (!pendingPromotion) return;
                      const { from, to } = pendingPromotion;
                      setPendingPromotion(null);
                      commitMove(from, to, piece);
                    }}
                    onCancelPromotion={() => setPendingPromotion(null)}
                  />
                </div>

                {/* Move navigation strip */}
                <div className="mt-3 flex flex-wrap items-center gap-1 sm:flex-nowrap">
                  {isExploreView && data.settings.eval && engineStatus !== 'missing-wasm' && engineStatus !== 'error' && (
                    <button
                      type="button"
                      disabled={engineSearching || !engineBestMove || engineBestMove.fen !== currentFen}
                      onClick={() => {
                        if (engineBestMove && engineBestMove.fen === currentFen) {
                          commitMove(engineBestMove.from, engineBestMove.to, engineBestMove.promotion);
                        }
                      }}
                      title={
                        engineBestMove
                          ? `Play Stockfish best move: ${engineBestMove.san}`
                          : 'Evaluating position'
                      }
                      className="inline-flex h-10 w-[92px] shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-[var(--ok-soft)] px-2.5 text-xs font-semibold text-[var(--ok)] transition-opacity duration-150 hover:opacity-85 disabled:cursor-default disabled:opacity-55"
                    >
                      <span>Best</span>
                      <span className="font-mono-num">
                        {engineBestMove && !engineSearching ? engineBestMove.san : '…'}
                      </span>
                    </button>
                  )}

                  <button
                    type="button"
                    aria-label="Previous move"
                    onClick={() => browseTo(currentViewedPly - 1)}
                    disabled={currentViewedPly === 0}
                    className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-[var(--ink-muted)] transition-colors hover:bg-[var(--surface-muted)] hover:text-[var(--ink)] disabled:opacity-35"
                  >
                    <ChevronLeft className="h-5 w-5" />
                  </button>

                  <div
                    ref={movesContainerRef}
                    className="moves-scroll flex h-10 flex-1 items-center gap-1 overflow-x-auto whitespace-nowrap px-1 text-sm font-mono-num"
                  >
                    {movePairs.map((pair) => (
                      <span key={pair.moveNumber} className="inline-flex items-center gap-0.5">
                        <span className="text-[var(--ink-muted)]">{pair.moveNumber}.</span>
                        <button
                          type="button"
                          data-active={currentViewedPly - 1 === pair.wIdx}
                          onClick={() => browseTo(pair.wIdx + 1)}
                          className={`rounded px-1 py-0.5 transition-colors ${
                            currentViewedPly - 1 === pair.wIdx
                              ? 'bg-[var(--accent-soft)] font-semibold text-[var(--accent)]'
                              : 'hover:bg-[var(--surface-muted)]'
                          }`}
                        >
                          {pair.white}
                        </button>
                        {pair.black && pair.bIdx !== undefined && (
                          <button
                            type="button"
                            data-active={currentViewedPly - 1 === pair.bIdx}
                            onClick={() => browseTo(pair.bIdx! + 1)}
                            className={`rounded px-1 py-0.5 transition-colors ${
                              currentViewedPly - 1 === pair.bIdx
                                ? 'bg-[var(--accent-soft)] font-semibold text-[var(--accent)]'
                                : 'hover:bg-[var(--surface-muted)]'
                            }`}
                          >
                            {pair.black}
                          </button>
                        )}
                      </span>
                    ))}
                  </div>

                  <button
                    type="button"
                    aria-label="Next move"
                    onClick={() => browseTo(currentViewedPly + 1)}
                    disabled={currentViewedPly >= history.length}
                    className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-[var(--ink-muted)] transition-colors hover:bg-[var(--surface-muted)] hover:text-[var(--ink)] disabled:opacity-35"
                  >
                    <ChevronRight className="h-5 w-5" />
                  </button>

                  {!inReviewQueue && mode !== 'review' && (
                    <button
                      type="button"
                      aria-label="Start over"
                      title="Start over"
                      onClick={() => (isExploreView ? resetExplore() : startTrainingLine(activeLine))}
                      className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-[var(--ink-muted)] transition-colors hover:bg-[var(--surface-muted)] hover:text-[var(--ink)]"
                    >
                      <RotateCcw className="h-4 w-4" />
                    </button>
                  )}

                  <button
                    type="button"
                    aria-label="Flip board"
                    title="Flip board"
                    onClick={() => setFlipped((f) => !f)}
                    className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-[var(--ink-muted)] transition-colors hover:bg-[var(--surface-muted)] hover:text-[var(--ink)]"
                  >
                    <ArrowUpDown className="h-4 w-4" />
                  </button>

                  <button
                    type="button"
                    aria-label={data.settings.sound ? 'Mute sound' : 'Unmute sound'}
                    title={data.settings.sound ? 'Mute sound' : 'Unmute sound'}
                    onClick={() =>
                      setData((prev) => ({
                        ...prev,
                        settings: { ...prev.settings, sound: !prev.settings.sound },
                      }))
                    }
                    className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-[var(--ink-muted)] transition-colors hover:bg-[var(--surface-muted)] hover:text-[var(--ink)]"
                  >
                    {data.settings.sound ? (
                      <Volume2 className="h-4 w-4" />
                    ) : (
                      <VolumeX className="h-4 w-4" />
                    )}
                  </button>
                </div>

                {/* Trainer prompt & actions */}
                {!isExploreView && (
                  <div className="mt-3 flex flex-col gap-3">
                    {message && (
                      <p
                        aria-live="polite"
                        className="rounded-lg bg-[var(--bg)] px-3.5 py-2.5 text-center text-sm"
                      >
                        {message}
                      </p>
                    )}
                    <div className="flex flex-wrap items-center justify-center gap-2">
                      <button
                        type="button"
                        disabled={busy || !isMyTurnInTraining || viewPly !== null}
                        onClick={() => registerMiss()}
                        className="min-h-[40px] whitespace-nowrap rounded-lg bg-[var(--warn-soft)] px-4 py-2 text-sm font-semibold text-[var(--warn)] transition-colors hover:opacity-90 disabled:opacity-45"
                      >
                        Show a hint
                      </button>
                      {mode !== 'review' && (
                        <button
                          type="button"
                          onClick={() => {
                            const repeatSame =
                              activeLine && taught && ply >= activeLine.moves.length;
                            startTrainingLine(repeatSame ? activeLine : null);
                          }}
                          className="min-h-[40px] whitespace-nowrap rounded-lg border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm font-semibold transition-colors hover:bg-[var(--surface-muted)]"
                        >
                          {activeLine && taught && ply >= activeLine.moves.length
                            ? 'Try from memory'
                            : 'Next line'}
                        </button>
                      )}
                      {isMixMode && (
                        <button
                          type="button"
                          onClick={() => switchMode(mode)}
                          className="min-h-[40px] whitespace-nowrap rounded-lg border border-[var(--bad)] px-4 py-2 text-sm font-semibold text-[var(--bad)] transition-colors hover:bg-[var(--bad-soft)]"
                        >
                          End session
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </section>

              {/* Right column: Explore details OR Practice progress map */}
              <aside className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
                {isExploreView && activeOpening ? (
                  <div className="flex flex-col gap-4">
                    <div>
                      <h2 className="text-base font-bold">
                        {activeOpening.name}
                      </h2>
                      <p className="mt-1 text-sm text-[var(--ink-muted)]">
                        Play any moves on the board to see which prepared lines match (including transpositions).
                      </p>
                    </div>

                    {currentViewedPly === 0 ? (
                      <p className="rounded-lg bg-[var(--bg)] p-3.5 text-sm text-[var(--ink-muted)]">
                        Make a first move on the board to begin matching your lines.
                      </p>
                    ) : !exploreMatch ? (
                      <p className="rounded-lg bg-[var(--bg)] p-3.5 text-sm text-[var(--ink-muted)]">
                        That move isn’t in this opening’s prepared lines.
                      </p>
                    ) : (
                      <div className="flex flex-col gap-2 rounded-lg bg-[var(--bg)] p-4">
                        {!exploreMatch.isCurrent && (
                          <p className="text-xs font-semibold text-[var(--warn)]">
                            Left your lines. Last match: {exploreMatch.lastMatchedMoves.join(' ')}
                          </p>
                        )}
                        <p className="text-sm font-semibold">
                          {exploreMatch.names.length > 3
                            ? `${exploreMatch.names.length} variations still possible`
                            : exploreMatch.names.join(' / ')}
                        </p>
                        <p className="text-sm text-[var(--ink-muted)]">
                          {exploreMatch.isEndOfLine
                            ? 'End of your prepared line.'
                            : !exploreMatch.isCurrent
                              ? `At that point, your lines ${exploreMatch.isYourTurn ? 'played' : 'expected'} ${exploreMatch.nextMoves.join(' or ')}.`
                              : exploreMatch.isYourTurn
                                ? `Play ${exploreMatch.nextMoves.join(' or ')}.`
                                : `Waiting for opponent. Prepared for ${exploreMatch.nextMoves.join(', ')}.`}
                        </p>
                      </div>
                    )}

                    {currentPosNote && (
                      <div className="rounded-lg bg-[var(--accent-soft)] p-3.5 text-sm text-[var(--ink)]">
                        <p className="text-xs font-semibold text-[var(--accent)]">Study note</p>
                        <p className="mt-1">{currentPosNote}</p>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="flex flex-col gap-3">
                    <div>
                      <div className="flex items-baseline justify-between gap-2">
                        <h2 className="text-base font-bold">Progress</h2>
                        <span className="text-sm font-semibold font-mono-num">{sessionPct}%</span>
                      </div>
                      <p className="mt-0.5 text-xs text-[var(--ink-muted)]">
                        {sessionLearned} of {allSessionCardKeys.length} positions learned
                      </p>
                      <progress
                        className="trainer-bar mt-2.5"
                        max={100}
                        value={sessionPct}
                        style={{ '--bar-color': progressColor(sessionPct) } as React.CSSProperties}
                      />
                    </div>

                    {activeLine?.note && (
                      <p className="rounded-lg bg-[var(--accent-soft)] px-3 py-2 text-xs text-[var(--ink)]">
                        {activeLine.note}
                      </p>
                    )}

                    {currentPosNote && currentPosNote !== activeLine?.note && (
                      <div className="rounded-lg bg-[var(--accent-soft)] px-3 py-2 text-xs text-[var(--ink)]">
                        <p className="font-semibold text-[var(--accent)]">Move note</p>
                        <p className="mt-0.5">{currentPosNote}</p>
                      </div>
                    )}

                    <div className="divide-y divide-[var(--border)]">
                      {sessionDecks.map((deck) => {
                        const commonKeys =
                          deck.lines.length > 2
                            ? Object.keys(deck.answers).filter(
                                (k) =>
                                  deck.lines.filter((l) => l.cards.some((c) => c.key === k)).length >
                                  deck.lines.length / 2,
                              )
                            : [];

                        return (
                          <div key={deck.opening.id} className="py-2 first:pt-0 last:pb-0">
                            {isMixMode && (
                              <h3 className="mb-1 pt-2 text-xs font-bold text-[var(--ink-muted)]">
                                {deck.opening.name}
                              </h3>
                            )}
                            {commonKeys.length > 0 && (
                              <div className="py-2">
                                <div className="mb-1 flex items-baseline justify-between gap-2 text-sm">
                                  <span>Shared opening moves</span>
                                  <span className="text-xs text-[var(--ink-muted)] font-mono-num">
                                    {pctOf(commonKeys, data.c)}%
                                  </span>
                                </div>
                                <progress
                                  className="trainer-bar"
                                  max={100}
                                  value={pctOf(commonKeys, data.c)}
                                  style={
                                    {
                                      '--bar-color': progressColor(pctOf(commonKeys, data.c)),
                                    } as React.CSSProperties
                                  }
                                />
                              </div>
                            )}
                            {deck.lines.map((line) => {
                              const uniqueKeys = line.cards
                                .map((c) => c.key)
                                .filter(
                                  (k) =>
                                    deck.lines.length < 3 ||
                                    deck.lines.filter((l) => l.cards.some((c) => c.key === k))
                                      .length <=
                                      deck.lines.length / 2,
                                );
                              const pct = pctOf(
                                uniqueKeys.length ? uniqueKeys : line.cards.map((c) => c.key),
                                data.c,
                              );
                              const lineKey = line.moves.join(' ');
                              const isCurrent =
                                activeLine?.opening.id === deck.opening.id &&
                                activeLine.moves.join(' ') === lineKey;
                              return (
                                <button
                                  key={`${deck.opening.id}:${lineKey}`}
                                  type="button"
                                  disabled={inReviewQueue || mode === 'review'}
                                  onClick={() => startTrainingLine(line)}
                                  className={`block w-full rounded-lg px-2 py-2 text-left transition-colors ${
                                    isCurrent ? 'bg-[var(--accent-soft)]' : 'hover:bg-[var(--bg)]'
                                  } disabled:cursor-default`}
                                >
                                  <div className="mb-1 flex items-baseline justify-between gap-2 text-sm">
                                    <span className={isCurrent ? 'font-semibold' : ''}>
                                      {line.name}
                                    </span>
                                    <span className="text-xs text-[var(--ink-muted)] font-mono-num">
                                      {pct}%
                                    </span>
                                  </div>
                                  <progress
                                    className="trainer-bar"
                                    max={100}
                                    value={pct}
                                    style={{ '--bar-color': progressColor(pct) } as React.CSSProperties}
                                  />
                                </button>
                              );
                            })}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </aside>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
