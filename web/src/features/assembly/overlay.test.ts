import { describe, expect, it } from 'vitest';
import { FakeViewport, createTestStore, fixtureModel } from '../../testing';
import { activeStepParts, approachSegments, attachApproachOverlay, showsApproachCue } from './overlay';

describe('approach segments', () => {
  const model = fixtureModel('fixture-two-boxes');
  const assembly = model.assembly;

  it('run from the start of the step to the seated part, through the resolver', () => {
    const view = { stateId: 'assembled', explode: 0, step: { index: 1, progress: 0.3 } };
    expect(approachSegments(model, assembly, view)).toEqual([{ partId: 'Lid', start: [20, 15, 42.5], end: [20, 15, 12.5] }]);
    expect(activeStepParts(model, assembly, view)).toEqual(['Lid']);
  });

  it('are empty outside step mode or past the last step', () => {
    expect(approachSegments(model, assembly, { stateId: 'assembled', explode: 0, step: null })).toEqual([]);
    expect(approachSegments(model, assembly, { stateId: 'assembled', explode: 0, step: { index: 2, progress: 0 } })).toEqual([]);
  });

  it('are shown only while the step is under way and nothing is exploded', () => {
    const at = (progress: number, explode = 0) => ({ stateId: 'assembled', explode, step: { index: 1, progress } });
    expect(showsApproachCue(assembly, at(0))).toBe(true);
    expect(showsApproachCue(assembly, at(0.99))).toBe(true);
    expect(showsApproachCue(assembly, at(1))).toBe(false);
    expect(showsApproachCue(assembly, at(0.5, 0.01))).toBe(false);
    expect(approachSegments(model, assembly, at(1))).toEqual([]);
    expect(approachSegments(model, assembly, at(0.5, 1))).toEqual([]);
    expect(showsApproachCue(assembly, { stateId: 'assembled', explode: 0, step: null })).toBe(false);
  });

  it('follow the current state', () => {
    const view = { stateId: 'open', explode: 0, step: { index: 1, progress: 0 } };
    expect(approachSegments(model, assembly, view)[0]).toEqual({ partId: 'Lid', start: [20, 55, 42.5], end: [20, 55, 12.5] });
  });
});

describe('approach overlay', () => {
  it('highlights the active step and draws one line and head per moving part; cleans up on dispose', () => {
    const store = createTestStore();
    const viewport = new FakeViewport({ store });
    const dispose = attachApproachOverlay({ viewport, store });
    const names = () => {
      const out: string[] = [];
      viewport.overlay.traverse((o) => {
        if (o.name.startsWith('approach')) out.push(o.name);
      });
      return out.sort();
    };
    expect(names()).toEqual([]);
    store.getState().setViewState({ step: { index: 0, progress: 0.2 } });
    expect(viewport.highlights.get('assembly')).toEqual(['Base']);
    expect(names()).toEqual(['approach-head:Base', 'approach:Base']);
    const calls = viewport.callsTo('setHighlight').length;
    store.getState().setViewState({ step: { index: 0, progress: 0.6 } });
    expect(viewport.callsTo('setHighlight').length).toBe(calls);
    store.getState().setViewState({ step: { index: 0, progress: 1 } });
    expect(names()).toEqual([]);
    expect(viewport.highlights.get('assembly')).toEqual(['Base']);
    store.getState().setViewState({ step: { index: 0, progress: 0.5 }, explode: 1 });
    expect(names()).toEqual([]);
    store.getState().setViewState({ explode: 0 });
    expect(names()).toEqual(['approach-head:Base', 'approach:Base']);
    store.getState().setViewState({ step: null });
    expect(viewport.highlights.has('assembly')).toBe(false);
    expect(names()).toEqual([]);
    store.getState().setViewState({ step: { index: 1, progress: 0 } });
    dispose();
    expect(names()).toEqual([]);
    expect(viewport.overlay.children).toHaveLength(0);
    expect(viewport.highlights.has('assembly')).toBe(false);
    viewport.dispose();
  });
});
