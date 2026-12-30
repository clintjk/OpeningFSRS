import { Chess } from 'chess.js';
import type { EngineEval, EngineStatus } from '../types';

const ENGINE_JS_URL = '/stockfish-19-lite-single.js';
const HOSTED_WASM_URL = '/stockfish-19-lite-single.wasm';

type StatusListener = (status: EngineStatus, message?: string) => void;

class StockfishController {
  private worker: Worker | null = null;
  private bootPromise: Promise<void> | null = null;
  private cache = new Map<string, EngineEval>();
  private status: EngineStatus = 'idle';
  private lastMessage: string | undefined;
  private listeners = new Set<StatusListener>();
  private activeReqId = 0;
  private pendingResolve: ((res: EngineEval | null) => void) | null = null;
  private pendingStart: { fen: string; reqId: number } | null = null;
  private isSearching = false;
  private _startSearch: ((fen: string, reqId: number) => void) | null = null;

  subscribe(fn: StatusListener): () => void {
    this.listeners.add(fn);
    fn(this.status, this.lastMessage);
    return () => {
      this.listeners.delete(fn);
    };
  }

  private emit(status: EngineStatus, message?: string): void {
    this.status = status;
    this.lastMessage = message;
    for (const fn of this.listeners) {
      fn(status, message);
    }
  }

  private async hasHostedWasm(): Promise<boolean> {
    try {
      const resp = await fetch(HOSTED_WASM_URL, { method: 'HEAD', cache: 'default' });
      const contentType = resp.headers.get('content-type') || '';
      if (!resp.ok || contentType.includes('text/html')) return false;
      return true;
    } catch {
      return false;
    }
  }

  async ensureStarted(): Promise<boolean> {
    if (this.worker && this.status === 'ready') return true;
    if (this.bootPromise) {
      await this.bootPromise;
      return this.status === 'ready';
    }

    this.emit('loading');
    this.bootPromise = (async () => {
      const available = await this.hasHostedWasm();
      if (!available) {
        this.emit('missing-wasm', 'Place stockfish-19-lite-single.wasm in public/ to enable evaluation.');
        return;
      }

      await new Promise<void>((resolve, reject) => {
        const worker = new Worker(ENGINE_JS_URL);
        const timer = window.setTimeout(() => {
          worker.terminate();
          reject(new Error('Stockfish timed out while starting.'));
        }, 25000);

        const fail = (err: unknown) => {
          window.clearTimeout(timer);
          try {
            worker.terminate();
          } catch {
            // Ignore terminate errors.
          }
          reject(err instanceof Error ? err : new Error('Failed to start Stockfish worker.'));
        };

        worker.onerror = (ev) => fail(new Error(ev.message || 'Worker error loading Stockfish.'));
        worker.onmessage = (ev) => {
          if (ev.data === 'uciok') {
            window.clearTimeout(timer);
            this.worker = worker;
            this.bindSearchHandler(worker);
            resolve();
          }
        };
        worker.postMessage('uci');
      });

      this.emit('ready');
    })().catch((err: unknown) => {
      this.worker = null;
      this.bootPromise = null;
      this.isSearching = false;
      this.pendingStart = null;
      this._startSearch = null;
      const msg = err instanceof Error ? err.message : 'Unable to start Stockfish.';
      this.emit('error', msg);
    });

    await this.bootPromise;
    return this.status === 'ready';
  }

  private bindSearchHandler(worker: Worker): void {
    let cp = 0;
    let mate: number | null = null;
    let currentFen = '';
    let currentReqId = 0;

    worker.onmessage = (ev) => {
      const line = String(ev.data);
      if (line.startsWith('info ')) {
        if (line.includes('bound')) return;
        const mateMatch = line.match(/score mate (-?\d+)/);
        const cpMatch = line.match(/score cp (-?\d+)/);
        if (mateMatch) {
          const dist = Number(mateMatch[1]);
          mate = dist;
          cp = dist >= 0 ? 10000 : -10000;
        } else if (cpMatch) {
          mate = null;
          cp = Number(cpMatch[1]);
        }
        return;
      }

      if (line.startsWith('bestmove')) {
        this.isSearching = false;
        const bestToken = line.split(' ')[1];
        const best = bestToken && bestToken !== '(none)' ? bestToken : undefined;
        const result: EngineEval = { cp, mate, best };

        if (currentFen && currentReqId === this.activeReqId) {
          this.cache.set(currentFen, result);
          if (this.pendingResolve) {
            const done = this.pendingResolve;
            this.pendingResolve = null;
            done(result);
          }
        }

        if (this.pendingStart) {
          const next = this.pendingStart;
          this.pendingStart = null;
          this._startSearch?.(next.fen, next.reqId);
        }
      }
    };

    this._startSearch = (fen: string, reqId: number) => {
      cp = 0;
      mate = null;
      currentFen = fen;
      currentReqId = reqId;
      this.isSearching = true;
      worker.postMessage(`position fen ${fen}`);
      worker.postMessage('go depth 18 movetime 500');
    };
  }

  async evaluate(fen: string): Promise<EngineEval | null> {
    const cached = this.cache.get(fen);
    if (cached) return cached;

    const g = new Chess(fen);
    if (g.isGameOver()) {
      const res: EngineEval = g.isCheckmate()
        ? { cp: -10000, mate: 0 }
        : { cp: 0, mate: null };
      this.cache.set(fen, res);
      return res;
    }

    const ready = await this.ensureStarted();
    if (!ready || !this.worker || !this._startSearch) return null;

    const reqId = ++this.activeReqId;
    if (this.pendingResolve) {
      this.pendingResolve(null);
      this.pendingResolve = null;
    }

    return new Promise<EngineEval | null>((resolve) => {
      this.pendingResolve = resolve;
      if (this.isSearching && this.worker) {
        this.pendingStart = { fen, reqId };
        this.worker.postMessage('stop');
      } else {
        this._startSearch?.(fen, reqId);
      }
    });
  }
}

export const stockfish = new StockfishController();

/** Convert centipawn score (White perspective) into win probability [0, 1]. */
export function winChance(cp: number): number {
  return 1 / (1 + Math.exp(-0.00368208 * cp));
}
