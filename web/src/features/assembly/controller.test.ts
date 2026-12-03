import { afterEach, describe, expect, it } from 'vitest';
import { FakeViewport, createTestStore } from '../../testing';
import type { TestStore } from '../../testing';
import { AssemblyController } from './controller';
import { STATE_MS, STEP_MS, STEP_PAUSE_MS } from './logic';

/** Lets promise continuations of finished or aborted animations run. */
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

let store: TestStore;
let viewport: FakeViewport;
let player: AssemblyController;

function setup() {
  store = createTestStore();
  viewport = new FakeViewport({ store });
  player = new AssemblyController(store, viewport);
}

afterEach(() => {
  player.dispose();
  viewport.dispose();
});

const step = () => store.getState().view.step;
const playing = () => player.player.getState().playing;

/** Advances the fake clock in small slices, letting the playback loop continue between them. */
async function advance(ms: number, slice = 100) {
  for (let t = 0; t < ms; t += slice) {
    viewport.advance(Math.min(slice, ms - t));
    await flush();
  }
}

describe('step player', () => {
  it('entering step mode sets explode to 0 and the state to assembled', () => {
    setup();
    store.getState().setViewState({ explode: 0.6, stateId: 'open' });
    player.next();
    expect(store.getState().view).toMatchObject({ explode: 0, stateId: 'assembled', step: { index: 0, progress: 0 } });
  });

  it('play runs every step with a pause between them and stops at the end', async () => {
    setup();
    player.play();
    expect(playing()).toBe(true);
    expect(step()).toEqual({ index: 0, progress: 0 });
    await advance(STEP_MS / 2);
    expect(step()!.index).toBe(0);
    expect(step()!.progress).toBeCloseTo(0.5);
    await advance(STEP_MS / 2);
    expect(step()).toEqual({ index: 0, progress: 1 });
    await advance(STEP_PAUSE_MS);
    expect(step()).toEqual({ index: 1, progress: 0 });
    await advance(STEP_MS);
    expect(step()).toEqual({ index: 1, progress: 1 });
    expect(playing()).toBe(false);
    expect(viewport.runningAnimations).toBe(0);
    expect(viewport.callsTo('animate').map((a) => a[0])).toEqual([STEP_MS, STEP_PAUSE_MS, STEP_MS]);
  });

  it('pause keeps the position; play resumes from it over the remaining time', async () => {
    setup();
    player.play();
    await advance(STEP_MS / 4);
    player.pause();
    await flush();
    expect(playing()).toBe(false);
    expect(viewport.animations[0].aborted).toBe(true);
    const at = step()!;
    expect(at.progress).toBeCloseTo(0.25);
    await advance(1000);
    expect(step()).toEqual(at);
    player.togglePlay();
    expect(playing()).toBe(true);
    expect(viewport.animations[1].durationMs).toBeCloseTo(STEP_MS * 0.75);
    await advance(STEP_MS * 0.75);
    expect(step()).toEqual({ index: 0, progress: 1 });
  });

  it('play at the end starts again from step 1', async () => {
    setup();
    player.scrub(2);
    expect(player.atEnd).toBe(true);
    player.play();
    expect(step()).toEqual({ index: 0, progress: 0 });
  });

  it('next and previous move between steps; next on the last step seats it', async () => {
    setup();
    player.next();
    expect(step()).toEqual({ index: 0, progress: 0 });
    player.next();
    expect(step()).toEqual({ index: 1, progress: 0 });
    expect(viewport.animations[0].aborted).toBe(true);
    player.previous();
    expect(step()).toEqual({ index: 0, progress: 0 });
    player.next();
    player.next();
    await flush();
    expect(step()).toEqual({ index: 1, progress: 1 });
    expect(viewport.runningAnimations).toBe(0);
    expect(playing()).toBe(false);
  });

  it('next while playing keeps playing from the next step', async () => {
    setup();
    player.play();
    await advance(200);
    player.next();
    await flush();
    expect(playing()).toBe(true);
    expect(step()).toEqual({ index: 1, progress: 0 });
    await advance(STEP_MS);
    expect(playing()).toBe(false);
    expect(step()).toEqual({ index: 1, progress: 1 });
  });

  it('scrubbing pauses and sets the position directly', async () => {
    setup();
    player.play();
    await advance(200);
    player.scrub(1.5);
    await flush();
    expect(playing()).toBe(false);
    expect(step()).toEqual({ index: 1, progress: 0.5 });
    expect(viewport.runningAnimations).toBe(0);
  });

  it('goToStep animates that step once, "Show all" leaves step mode', async () => {
    setup();
    player.goToStep(1);
    expect(playing()).toBe(false);
    await advance(STEP_MS);
    expect(step()).toEqual({ index: 1, progress: 1 });
    player.leaveSteps();
    expect(step()).toBeNull();
    expect(player.inStepMode).toBe(false);
  });

  it('closing the model stops playback without errors', async () => {
    setup();
    player.play();
    await advance(200);
    store.getState().closeModel();
    viewport.abortAll();
    await flush();
    expect(playing()).toBe(false);
  });
});

describe('states and explode', () => {
  it('animates a state change through stateBlend and clears it at the end', async () => {
    setup();
    player.setState('open');
    expect(store.getState().view).toMatchObject({ stateId: 'open', stateBlend: { from: 'assembled', t: 0 } });
    viewport.advance(STATE_MS / 2);
    expect(store.getState().view.stateBlend).toEqual({ from: 'assembled', t: 0.5 });
    viewport.advance(STATE_MS / 2);
    await flush();
    expect(store.getState().view.stateBlend).toBeUndefined();
    expect(store.getState().view.stateId).toBe('open');
  });

  it('a new state change aborts the running one; unknown states are ignored', async () => {
    setup();
    player.setState('open');
    viewport.advance(100);
    player.setState('assembled');
    await flush();
    expect(viewport.animations[0].aborted).toBe(true);
    expect(store.getState().view).toMatchObject({ stateId: 'assembled', stateBlend: { from: 'open', t: 0 } });
    player.setState('nope');
    expect(store.getState().view.stateId).toBe('assembled');
  });

  it('clamps the explode factor', () => {
    setup();
    player.setExplode(1.7);
    expect(store.getState().view.explode).toBe(1.7);
    player.setExplode(9);
    expect(store.getState().view.explode).toBe(3);
    player.setExplode(-1);
    expect(store.getState().view.explode).toBe(0);
  });
});

describe('following assembly changes', () => {
  it('clamps to the last step when steps are removed, and stops playback', async () => {
    setup();
    player.goToStep(1);
    player.play();
    const a = structuredClone(store.getState().model!.assembly!);
    a.steps = a.steps!.slice(0, 1);
    store.getState().setAssemblyOverride(a);
    await flush();
    expect(step()).toEqual({ index: 0, progress: 1 });
    expect(playing()).toBe(false);
    expect(viewport.runningAnimations).toBe(0);
  });

  it('falls back to assembled when the current state is deleted, and leaves step mode without steps', async () => {
    setup();
    store.getState().setViewState({ stateId: 'open' });
    store.getState().setAssemblyOverride({ ...structuredClone(store.getState().model!.assembly!), states: [] });
    await flush();
    expect(store.getState().view.stateId).toBe('assembled');
    player.next();
    store.getState().setAssemblyOverride({ schema_version: 1 });
    await flush();
    expect(step()).toBeNull();
  });

  it('keeps a position that is still valid', async () => {
    setup();
    player.scrub(1.5);
    store.getState().setAssemblyOverride(structuredClone(store.getState().model!.assembly!));
    await flush();
    expect(step()).toEqual({ index: 1, progress: 0.5 });
  });
});
