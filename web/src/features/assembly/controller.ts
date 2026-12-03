// Assembly playback: the step player, state changes and the explode factor, driven only through the
// core store's view (contracts section 10) and viewport.animate. Poses come from the resolver; nothing
// here derives motion from geometry.
//
// One AbortController for the step playback and one for the state change: starting a new one of a
// kind aborts the old one, and the resulting AbortError is expected. The core aborts everything when
// the model is opened, reloaded or closed.

import { createStore } from 'zustand/vanilla';
import type { StoreApi } from 'zustand';
import { ASSEMBLED_STATE, EXPLODE_MAX } from '@shared/types';
import type { Assembly, ViewState } from '@shared/types';
import type { CoreState } from '../../contract/store';
import type { Viewport } from '../../contract/viewport';
import { STATE_MS, STEP_MS, STEP_PAUSE_MS, reconcileView, stateExists, stepAtPosition, stepCount } from './logic';

export interface PlayerState {
  /** Steps are playing one after another. */
  playing: boolean;
}

function isAbort(e: unknown): boolean {
  return e instanceof Error ? e.name === 'AbortError' : (e as { name?: unknown } | null)?.name === 'AbortError';
}

export class AssemblyController {
  readonly player: StoreApi<PlayerState> = createStore<PlayerState>()(() => ({ playing: false }));
  private playback: AbortController | null = null;
  private stateChange: AbortController | null = null;
  private readonly unsubscribe: () => void;
  private reconcileQueued = false;
  private disposed = false;

  constructor(
    private readonly store: StoreApi<CoreState>,
    private readonly viewport: Viewport,
  ) {
    let model = store.getState().model;
    let assembly = store.getState().effectiveAssembly();
    this.unsubscribe = store.subscribe((s) => {
      if (s.model !== model) {
        // A new model or none: the core has reset the view and aborted every animation.
        model = s.model;
        assembly = s.effectiveAssembly();
        this.stopPlayback();
        this.abortStateChange();
        return;
      }
      const next = s.effectiveAssembly();
      if (next !== assembly) {
        assembly = next;
        this.queueReconcile();
      }
    });
  }

  dispose(): void {
    this.disposed = true;
    this.unsubscribe();
    this.stopPlayback();
    this.abortStateChange();
  }

  // --- Reading ------------------------------------------------------------------------------

  private get view(): ViewState {
    return this.store.getState().view;
  }

  private get assembly(): Assembly | null {
    return this.store.getState().effectiveAssembly();
  }

  get stepCount(): number {
    return stepCount(this.assembly);
  }

  get inStepMode(): boolean {
    return this.view.step !== null && this.stepCount > 0;
  }

  /** The current step index, or null outside step mode. */
  get currentStep(): number | null {
    const step = this.view.step;
    if (!step || this.stepCount === 0) return null;
    return Math.min(step.index, this.stepCount - 1);
  }

  /** The last step is seated. */
  get atEnd(): boolean {
    const step = this.view.step;
    const count = this.stepCount;
    return step !== null && count > 0 && (step.index >= count || (step.index === count - 1 && step.progress >= 1));
  }

  // --- Steps --------------------------------------------------------------------------------

  /** Step mode at `index` and `progress`; entering it sets explode to 0 and the state to assembled. */
  private setStep(index: number, progress: number): void {
    const patch: Partial<ViewState> = { step: { index, progress } };
    if (this.view.step === null) {
      this.abortStateChange();
      patch.explode = 0;
      patch.stateId = ASSEMBLED_STATE;
      patch.stateBlend = undefined;
    }
    this.store.getState().setViewState(patch);
  }

  /** "Show all": leaves step mode. */
  leaveSteps(): void {
    this.stopPlayback();
    if (this.view.step !== null) this.store.getState().setViewState({ step: null });
  }

  play(): void {
    const count = this.stepCount;
    if (count === 0) return;
    const step = this.view.step;
    let index = 0;
    let progress = 0;
    if (step && !this.atEnd) {
      index = Math.min(step.index, count - 1);
      progress = step.progress;
    }
    this.run(index, progress, true);
  }

  pause(): void {
    this.stopPlayback();
  }

  togglePlay(): void {
    if (this.player.getState().playing) this.pause();
    else this.play();
  }

  /** Next step, animated; while playing, playback continues from there. On the last step it seats it. */
  next(): void {
    const count = this.stepCount;
    if (count === 0) return;
    const current = this.currentStep;
    const playing = this.player.getState().playing;
    if (current === null) {
      this.run(0, 0, playing);
      return;
    }
    if (current >= count - 1) {
      this.stopPlayback();
      this.setStep(count - 1, 1);
      return;
    }
    this.run(current + 1, 0, playing);
  }

  /** Previous step, animated from its start. */
  previous(): void {
    const count = this.stepCount;
    const current = this.currentStep;
    if (count === 0 || current === null) return;
    this.run(Math.max(0, current - 1), 0, this.player.getState().playing);
  }

  /** Jumps to a step and shows its approach once. */
  goToStep(index: number): void {
    const count = this.stepCount;
    if (count === 0) return;
    this.run(Math.min(count - 1, Math.max(0, Math.floor(index))), 0, false);
  }

  /** Scrubber: a position from 0 to the step count. Pauses playback. */
  scrub(position: number): void {
    const count = this.stepCount;
    if (count === 0) return;
    this.stopPlayback();
    const { index, progress } = stepAtPosition(position, count);
    this.setStep(index, progress);
  }

  private stopPlayback(): void {
    this.playback?.abort();
    this.playback = null;
    if (this.player.getState().playing) this.player.setState({ playing: false });
  }

  /** Animates step `index` from `progress` to seated; with `continueAll`, plays the following steps too. */
  private run(index: number, progress: number, continueAll: boolean): void {
    this.playback?.abort();
    const controller = new AbortController();
    this.playback = controller;
    this.player.setState({ playing: continueAll });
    this.setStep(index, progress);
    void this.runSteps(index, progress, continueAll, controller).catch((e: unknown) => {
      if (!isAbort(e)) throw e;
    });
  }

  private async runSteps(first: number, startProgress: number, continueAll: boolean, controller: AbortController): Promise<void> {
    const { signal } = controller;
    let index = first;
    let p0 = startProgress;
    for (;;) {
      const i = index;
      const from = p0;
      await this.viewport.animate(STEP_MS * (1 - from), (t) => this.setStep(i, from + (1 - from) * t), { signal });
      if (!continueAll || index >= this.stepCount - 1) break;
      // The pause is a timed wait of the playback, so that pausing or a new step cancels it too.
      await this.viewport.animate(STEP_PAUSE_MS, () => {}, { signal });
      index += 1;
      p0 = 0;
      this.setStep(index, 0);
    }
    if (this.playback === controller) {
      this.playback = null;
      this.player.setState({ playing: false });
    }
  }

  // --- States and explode -------------------------------------------------------------------

  /** Animates to a state over 400 ms; the resolver interpolates from the previous state. */
  setState(stateId: string): void {
    if (!stateExists(this.assembly, stateId)) return;
    const from = this.view.stateId;
    if (from === stateId) return;
    this.abortStateChange();
    const controller = new AbortController();
    this.stateChange = controller;
    const setView = (patch: Partial<ViewState>) => this.store.getState().setViewState(patch);
    setView({ stateId, stateBlend: { from, t: 0 } });
    this.viewport
      .animate(STATE_MS, (t) => setView({ stateBlend: { from, t } }), { signal: controller.signal })
      .then(() => {
        if (this.stateChange !== controller) return;
        this.stateChange = null;
        setView({ stateBlend: undefined });
      })
      .catch((e: unknown) => {
        if (!isAbort(e)) throw e;
      });
  }

  private abortStateChange(): void {
    this.stateChange?.abort();
    this.stateChange = null;
  }

  /** Explode factor, 0 to EXPLODE_MAX (1 is the declared distance). */
  setExplode(factor: number): void {
    const f = Math.min(EXPLODE_MAX, Math.max(0, Number.isFinite(factor) ? factor : 0));
    if (f !== this.view.explode) this.store.getState().setViewState({ explode: f });
  }

  // --- Following assembly changes (task 5) --------------------------------------------------

  private queueReconcile(): void {
    if (this.reconcileQueued) return;
    this.reconcileQueued = true;
    // Outside the store's notification loop, so every subscriber sees the changes in order.
    queueMicrotask(() => {
      this.reconcileQueued = false;
      if (!this.disposed) this.reconcile();
    });
  }

  /** Keeps the current position when still valid, otherwise falls back to the nearest valid one. */
  reconcile(): void {
    const view = this.view;
    const patch = reconcileView(view, this.assembly);
    if (!patch) {
      // A step that is still playing may now be the last one, or later steps may have gone: the
      // playback loop reads the count on each step, so it needs nothing else.
      return;
    }
    if ('step' in patch) this.stopPlayback();
    if ('stateId' in patch) this.abortStateChange();
    this.store.getState().setViewState(patch);
  }
}

const controllers = new WeakMap<StoreApi<CoreState>, AssemblyController>();

/**
 * The controller for one store and viewport, created on first use. The feature's init creates it and
 * disposes it; the components look it up through the store they get from useCoreStore.
 */
export function controllerFor(store: StoreApi<CoreState>, viewport: Viewport): AssemblyController {
  let c = controllers.get(store);
  if (!c) {
    c = new AssemblyController(store, viewport);
    controllers.set(store, c);
  }
  return c;
}

export function releaseController(store: StoreApi<CoreState>): void {
  const c = controllers.get(store);
  if (!c) return;
  controllers.delete(store);
  c.dispose();
}
