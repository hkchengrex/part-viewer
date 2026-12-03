// Timed changes for Viewport.animate (contracts section 10): eased t from 0 to 1, concurrent
// animations, abort through a signal (AbortError, no further calls), and abort of everything when a
// model is opened, reloaded or closed. Driven by the viewport's frame loop; never runs on its own.

export function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
}

function abortError(): DOMException {
  return new DOMException('The animation was aborted.', 'AbortError');
}

interface Running {
  durationMs: number;
  start: number | null;
  onUpdate: (t: number) => void;
  resolve: () => void;
  reject: (e: unknown) => void;
  cleanup: () => void;
}

export class Animations {
  private readonly running = new Set<Running>();

  constructor(private readonly wake: () => void) {}

  get active(): boolean {
    return this.running.size > 0;
  }

  start(durationMs: number, onUpdate: (t: number) => void, signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) return Promise.reject(abortError());
    return new Promise<void>((resolve, reject) => {
      const anim: Running = {
        durationMs: Number.isFinite(durationMs) ? Math.max(0, durationMs) : 0,
        start: null,
        onUpdate,
        resolve,
        reject,
        cleanup: () => {},
      };
      if (signal) {
        const onAbort = () => this.abort(anim);
        signal.addEventListener('abort', onAbort, { once: true });
        anim.cleanup = () => signal.removeEventListener('abort', onAbort);
      }
      this.running.add(anim);
      this.wake();
    });
  }

  /** Advances every animation to `now` (ms); called once per frame before rendering. */
  step(now: number): void {
    for (const anim of [...this.running]) {
      if (!this.running.has(anim)) continue;
      if (anim.start === null) anim.start = now;
      const raw = anim.durationMs === 0 ? 1 : Math.min(1, Math.max(0, (now - anim.start) / anim.durationMs));
      const t = raw >= 1 ? 1 : easeInOutCubic(raw);
      try {
        anim.onUpdate(t);
      } catch (e) {
        this.finish(anim);
        anim.reject(e);
        continue;
      }
      if (raw >= 1 && this.running.has(anim)) {
        this.finish(anim);
        anim.resolve();
      }
    }
  }

  /** Aborts every running animation (open, reload, close). */
  abortAll(): void {
    for (const anim of [...this.running]) this.abort(anim);
  }

  private abort(anim: Running): void {
    if (!this.running.has(anim)) return;
    this.finish(anim);
    anim.reject(abortError());
  }

  private finish(anim: Running): void {
    this.running.delete(anim);
    anim.cleanup();
  }
}
