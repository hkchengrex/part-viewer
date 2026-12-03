import { describe, expect, it } from 'vitest';
import type { Assembly, ViewState } from '@shared/types';
import { fixtureModel } from '../../testing';
import { assemblyWarnings, formatPartCount, formatPercent, formatStepCount, formatStepLabel, hasPlaybackData, reconcileView, scrubPosition, stepAtPosition } from './logic';

const twoBoxes = () => fixtureModel('fixture-two-boxes').assembly!;
const view = (patch: Partial<ViewState> = {}): ViewState => ({ stateId: 'assembled', explode: 0, step: null, ...patch });

describe('labels', () => {
  it('formats step labels, part counts and percentages', () => {
    expect(formatStepLabel(0, 2)).toBe('Step 1 of 2');
    expect(formatStepLabel(4, 5)).toBe('Step 5 of 5');
    expect(formatStepCount(1)).toBe('1 step');
    expect(formatStepCount(2)).toBe('2 steps');
    expect(formatStepCount(0)).toBe('0 steps');
    expect(formatPartCount(1)).toBe('1 part');
    expect(formatPartCount(0)).toBe('0 parts');
    expect(formatPartCount(3)).toBe('3 parts');
    expect(formatPercent(0.5)).toBe('50 %');
    expect(formatPercent(0.004)).toBe('0 %');
  });
});

describe('scrubber', () => {
  it('maps step positions to scrubber values and back', () => {
    expect(scrubPosition(null, 2)).toBe(0);
    expect(scrubPosition({ index: 1, progress: 0.5 }, 2)).toBe(1.5);
    expect(scrubPosition({ index: 5, progress: 0 }, 2)).toBe(2);
    expect(stepAtPosition(0, 2)).toEqual({ index: 0, progress: 0 });
    expect(stepAtPosition(1.25, 2)).toEqual({ index: 1, progress: 0.25 });
    expect(stepAtPosition(2, 2)).toEqual({ index: 1, progress: 1 });
    expect(stepAtPosition(9, 2)).toEqual({ index: 1, progress: 1 });
    expect(stepAtPosition(-1, 2)).toEqual({ index: 0, progress: 0 });
    expect(stepAtPosition(Number.NaN, 2)).toEqual({ index: 0, progress: 0 });
  });
});

describe('playback data and warnings', () => {
  it('knows when there is something to play', () => {
    expect(hasPlaybackData(null)).toBe(false);
    expect(hasPlaybackData({ schema_version: 1 })).toBe(false);
    expect(hasPlaybackData(fixtureModel('fixture-extras').assembly)).toBe(false);
    expect(hasPlaybackData(twoBoxes())).toBe(true);
    expect(hasPlaybackData({ schema_version: 1, states: [{ id: 'open', poses: {} }] })).toBe(true);
  });

  it('keeps only assembly warnings, without their prefix', () => {
    const model = { ...fixtureModel('fixture-two-boxes'), warnings: ['Source file not found: x.FCStd.', 'assembly: Unknown part "Gone" in steps[0]; ignored.'] };
    expect(assemblyWarnings(model)).toEqual(['Unknown part "Gone" in steps[0]; ignored.']);
    expect(assemblyWarnings(null)).toEqual([]);
  });
});

describe('following assembly changes', () => {
  it('keeps a position that is still valid', () => {
    expect(reconcileView(view({ stateId: 'open', explode: 0.3, step: { index: 1, progress: 0.4 } }), twoBoxes())).toBeNull();
  });

  it('falls back to assembled when the current state is deleted', () => {
    const a: Assembly = { ...twoBoxes(), states: [] };
    expect(reconcileView(view({ stateId: 'open', stateBlend: { from: 'assembled', t: 0.5 } }), a)).toEqual({ stateId: 'assembled', stateBlend: undefined });
  });

  it('clamps a step index past the end to the last step, seated', () => {
    const a: Assembly = { ...twoBoxes(), steps: twoBoxes().steps!.slice(0, 1) };
    expect(reconcileView(view({ step: { index: 1, progress: 0.3 } }), a)).toEqual({ step: { index: 0, progress: 1 } });
  });

  it('leaves step mode when no steps remain and resets explode when nothing explodes', () => {
    expect(reconcileView(view({ explode: 0.5, step: { index: 0, progress: 1 } }), { schema_version: 1 })).toEqual({ step: null, explode: 0 });
    expect(reconcileView(view({ stateId: 'open' }), null)).toEqual({ stateId: 'assembled', stateBlend: undefined });
  });

  it('never accepts a declared state called assembled as a separate state', () => {
    const a: Assembly = { schema_version: 1, states: [{ id: 'assembled', poses: {} }] };
    expect(reconcileView(view(), a)).toBeNull();
  });
});
