import { describe, expect, it } from 'vitest';
import type { Assembly } from '@shared/types';
import { fixtureModel } from '../../testing';
import {
  HISTORY_LIMIT,
  applyEdit,
  cleanAssembly,
  cloneAssembly,
  createHistory,
  moveItem,
  redo,
  reduceDraft,
  refuseStepPart,
  sameAssembly,
  undo,
  uniqueStateId,
} from './draft';
import type { DraftAction } from './draft';

const twoBoxes = (): Assembly => cloneAssembly(fixtureModel('fixture-two-boxes').assembly);

describe('reduceDraft', () => {
  it('replace copies the assembly', () => {
    const src = twoBoxes();
    const out = reduceDraft({ schema_version: 1 }, { type: 'replace', assembly: src });
    expect(out).toEqual(src);
    expect(out).not.toBe(src);
  });

  it('setFlag adds and removes a part, dropping the empty list', () => {
    let a: Assembly = { schema_version: 1 };
    a = reduceDraft(a, { type: 'setFlag', list: 'reference_parts', part: 'Lid', on: true });
    expect(a.reference_parts).toEqual(['Lid']);
    expect(reduceDraft(a, { type: 'setFlag', list: 'reference_parts', part: 'Lid', on: true })).toBe(a);
    a = reduceDraft(a, { type: 'setFlag', list: 'hidden_parts', part: 'Base', on: true });
    expect(a.hidden_parts).toEqual(['Base']);
    a = reduceDraft(a, { type: 'setFlag', list: 'reference_parts', part: 'Lid', on: false });
    expect('reference_parts' in a).toBe(false);
  });

  it('setPlacement and setExplode write and clear entries', () => {
    let a: Assembly = { schema_version: 1 };
    a = reduceDraft(a, { type: 'setPlacement', part: 'Lid', pose: { translate: [0, 0, 5] } });
    expect(a.placements).toEqual({ Lid: { translate: [0, 0, 5] } });
    a = reduceDraft(a, { type: 'setPlacement', part: 'Lid', pose: null });
    expect('placements' in a).toBe(false);
    expect(reduceDraft(a, { type: 'setPlacement', part: 'Lid', pose: null })).toBe(a);
    a = reduceDraft(a, { type: 'setExplode', part: 'Base', spec: { direction: [0, 0, -1], distance: 20 } });
    expect(a.explode).toEqual({ Base: { direction: [0, 0, -1], distance: 20 } });
    a = reduceDraft(a, { type: 'setExplode', part: 'Base', spec: null });
    expect('explode' in a).toBe(false);
  });

  it('states: add with a unique slug id, rename (id follows), pose, reset, delete', () => {
    let a = twoBoxes();
    a = reduceDraft(a, { type: 'addState', label: 'Tilted' });
    expect(a.states!.map((s) => s.id)).toEqual(['open', 'tilted']);
    expect(a.states![1]).toEqual({ id: 'tilted', label: 'Tilted', poses: {} });
    a = reduceDraft(a, { type: 'addState', label: 'Tilted' });
    expect(a.states![2].id).toBe('tilted-2');
    a = reduceDraft(a, { type: 'renameState', id: 'tilted-2', label: 'Lid half open' });
    expect(a.states![2]).toMatchObject({ id: 'lid-half-open', label: 'Lid half open' });
    a = reduceDraft(a, { type: 'setStatePose', id: 'tilted', part: 'Lid', pose: { matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] } });
    expect(Object.keys(a.states![1].poses)).toEqual(['Lid']);
    a = reduceDraft(a, { type: 'setStatePose', id: 'tilted', part: 'Lid', pose: null });
    expect(a.states![1].poses).toEqual({});
    a = reduceDraft(a, { type: 'deleteState', id: 'tilted' });
    a = reduceDraft(a, { type: 'deleteState', id: 'lid-half-open' });
    a = reduceDraft(a, { type: 'deleteState', id: 'open' });
    expect('states' in a).toBe(false);
  });

  it('steps: add, update, approach, parts, duplicate, move, delete', () => {
    let a = twoBoxes();
    a = reduceDraft(a, { type: 'addStep' });
    expect(a.steps![2]).toEqual({ title: 'Step 3', parts: [] });
    a = reduceDraft(a, { type: 'updateStep', index: 2, patch: { title: 'Check', note: 'Look' } });
    expect(a.steps![2]).toMatchObject({ title: 'Check', note: 'Look' });
    a = reduceDraft(a, { type: 'updateStep', index: 2, patch: { note: '' } });
    expect('note' in a.steps![2]).toBe(false);
    a = reduceDraft(a, { type: 'setApproach', index: 2, approach: { direction: [1, 0, 0], distance: 5 } });
    expect(a.steps![2].approach).toEqual({ direction: [1, 0, 0], distance: 5 });
    a = reduceDraft(a, { type: 'setApproach', index: 2, approach: null });
    expect('approach' in a.steps![2]).toBe(false);
    a = reduceDraft(a, { type: 'duplicateStep', index: 1 });
    expect(a.steps!.map((s) => s.title)).toEqual(['Place the base', 'Put the lid on', 'Put the lid on (copy)', 'Check']);
    expect(a.steps![2].parts).toEqual([]);
    expect(a.steps![2].approach).toEqual(a.steps![1].approach);
    a = reduceDraft(a, { type: 'moveStep', index: 3, by: -1 });
    expect(a.steps!.map((s) => s.title)).toEqual(['Place the base', 'Put the lid on', 'Check', 'Put the lid on (copy)']);
    expect(reduceDraft(a, { type: 'moveStep', index: 0, by: -1 })).toBe(a);
    expect(reduceDraft(a, { type: 'moveStep', index: 3, by: 1 })).toBe(a);
    a = reduceDraft(a, { type: 'removeStepPart', index: 1, part: 'Lid' });
    expect(a.steps![1].parts).toEqual([]);
    a = reduceDraft(a, { type: 'addStepPart', index: 2, part: 'Lid' });
    expect(a.steps![2].parts).toEqual(['Lid']);
    for (let i = 3; i >= 0; i--) a = reduceDraft(a, { type: 'deleteStep', index: i });
    expect('steps' in a).toBe(false);
  });

  it('refuses a part that is already in another step, naming that step', () => {
    let a = twoBoxes();
    a = reduceDraft(a, { type: 'addStep' });
    expect(refuseStepPart(a, 2, 'Base')).toBe('"Base" is already in step 1 "Place the base". Remove it there first.');
    expect(refuseStepPart(a, 0, 'Base')).toBeNull();
    expect(refuseStepPart(a, 2, 'Nothing')).toBeNull();
    expect(reduceDraft(a, { type: 'addStepPart', index: 2, part: 'Base' })).toBe(a);
  });

  it('never mutates its input', () => {
    const a = twoBoxes();
    const frozen = JSON.stringify(a);
    const actions: DraftAction[] = [
      { type: 'setFlag', list: 'reference_parts', part: 'Lid', on: true },
      { type: 'setPlacement', part: 'Lid', pose: { translate: [1, 2, 3] } },
      { type: 'setStatePose', id: 'open', part: 'Base', pose: { translate: [0, 0, 1] } },
      { type: 'renameState', id: 'open', label: 'Wide open' },
      { type: 'moveStep', index: 0, by: 1 },
      { type: 'removeStepPart', index: 0, part: 'Base' },
      { type: 'setExplode', part: 'Lid', spec: null },
    ];
    for (const action of actions) reduceDraft(a, action);
    expect(JSON.stringify(a)).toBe(frozen);
  });
});

describe('history', () => {
  it('undo and redo across mixed actions', () => {
    let h = createHistory(twoBoxes());
    const start = h.present;
    h = applyEdit(h, { type: 'setPlacement', part: 'Lid', pose: { translate: [0, 0, 5] } });
    h = applyEdit(h, { type: 'addState', label: 'Tilted' });
    h = applyEdit(h, { type: 'deleteStep', index: 0 });
    const end = h.present;
    expect(h.past.length).toBe(3);
    h = undo(h);
    expect(h.present.steps!.length).toBe(2);
    h = undo(h);
    expect(h.present.states!.length).toBe(1);
    h = undo(h);
    expect(h.present).toEqual(start);
    expect(undo(h)).toBe(h);
    h = redo(redo(redo(h)));
    expect(h.present).toEqual(end);
    expect(redo(h)).toBe(h);
  });

  it('a new edit clears the redo list; an edit that changes nothing is not recorded', () => {
    let h = createHistory({ schema_version: 1 });
    h = applyEdit(h, { type: 'setFlag', list: 'hidden_parts', part: 'Lid', on: true });
    h = undo(h);
    expect(h.future.length).toBe(1);
    h = applyEdit(h, { type: 'setFlag', list: 'reference_parts', part: 'Lid', on: true });
    expect(h.future.length).toBe(0);
    expect(applyEdit(h, { type: 'setFlag', list: 'reference_parts', part: 'Lid', on: true })).toBe(h);
    expect(applyEdit(h, { type: 'replace', assembly: h.present })).toBe(h);
  });

  it('keeps at least 100 entries and drops the oldest past the cap', () => {
    expect(HISTORY_LIMIT).toBeGreaterThanOrEqual(100);
    let h = createHistory({ schema_version: 1 });
    for (let i = 1; i <= HISTORY_LIMIT + 20; i++) h = applyEdit(h, { type: 'setPlacement', part: 'Lid', pose: { translate: [i, 0, 0] } });
    expect(h.past.length).toBe(HISTORY_LIMIT);
    while (h.past.length) h = undo(h);
    expect(h.present.placements!.Lid).toEqual({ translate: [20, 0, 0] });
  });
});

describe('helpers', () => {
  it('state ids are unique slugs of the label, never "assembled"', () => {
    expect(uniqueStateId('Lid open', [])).toBe('lid-open');
    expect(uniqueStateId('Lid open', ['lid-open'])).toBe('lid-open-2');
    expect(uniqueStateId('Lid open', ['lid-open', 'lid-open-2'])).toBe('lid-open-3');
    expect(uniqueStateId('Assembled', [])).toBe('assembled-2');
    expect(uniqueStateId('  ***  ', [])).toBe('state');
    expect(uniqueStateId('Öffnen ½', [])).toBe('ffnen');
  });

  it('moveItem reorders and ignores moves out of range', () => {
    expect(moveItem(['a', 'b', 'c'], 2, -1)).toEqual(['a', 'c', 'b']);
    expect(moveItem(['a', 'b', 'c'], 0, 1)).toEqual(['b', 'a', 'c']);
    expect(moveItem(['a', 'b', 'c'], 0, -1)).toEqual(['a', 'b', 'c']);
  });

  it('cleanAssembly drops empty collections; sameAssembly ignores them and key order', () => {
    const a: Assembly = { schema_version: 1, steps: [], placements: {}, reference_parts: [] };
    expect(cleanAssembly(a)).toEqual({ schema_version: 1 });
    expect(sameAssembly(a, null)).toBe(true);
    expect(sameAssembly({ schema_version: 1, hidden_parts: ['A'], reference_parts: ['B'] }, { reference_parts: ['B'], hidden_parts: ['A'], schema_version: 1 })).toBe(true);
    expect(sameAssembly({ schema_version: 1, hidden_parts: ['A'] }, { schema_version: 1 })).toBe(false);
  });
});
