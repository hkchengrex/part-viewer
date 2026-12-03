// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ApiClient } from '../../contract/api';
import type { Assembly } from '@shared/types';
import { FakeViewport, createTestStore } from '../../testing';
import type { TestStore } from '../../testing';
import { attachAuthoring, GIZMO_NAME } from './attach';
import { commitScreenPose, screenPose } from './edit';
import { fromAxisAngle, DEG } from '@shared/math';
import {
  answerDiscard,
  canSave,
  checkDraft,
  dispatch,
  downloadName,
  draftFileText,
  enter,
  exit,
  isDirty,
  redo,
  requestLeave,
  revert,
  save,
  selectState,
  setTarget,
  undo,
} from './session';
import { authoringStore, initialAuthoringState } from './store';
import { clearLeaveGuards, confirmLeave } from '../../contract/leave';

function fakeApi(canWrite = true): ApiClient & { puts: [string, Assembly][]; deletes: string[] } {
  const puts: [string, Assembly][] = [];
  const deletes: string[] = [];
  const no = () => Promise.reject(new Error('not used'));
  return {
    canWrite,
    puts,
    deletes,
    listModels: no,
    openPath: no,
    upload: no,
    saveMesh: no,
    getModel: no,
    getStatus: no,
    glbUrl: () => '',
    putAssembly: async (id, assembly) => {
      puts.push([id, assembly]);
      return { assembly, warnings: ['a warning'] };
    },
    deleteAssembly: async (id) => {
      deletes.push(id);
      return { assembly: null, warnings: [] };
    },
    deleteModel: no,
  };
}

let core: TestStore;
let viewport: FakeViewport;
let dispose: () => void;

beforeEach(() => {
  authoringStore.setState(initialAuthoringState(), true);
  core = createTestStore();
  viewport = new FakeViewport({ store: core });
  dispose = attachAuthoring({ viewport, store: core });
});

afterEach(() => {
  dispose();
  viewport.dispose();
  clearLeaveGuards();
});

const gizmo = () => viewport.overlay.getObjectByName(GIZMO_NAME);

describe('edit session', () => {
  it('entering copies the effective assembly into the override; leaving clean clears it', () => {
    const loaded = core.getState().effectiveAssembly();
    enter(core);
    expect(authoringStore.getState().editing).toBe(true);
    expect(core.getState().assemblyOverride).toEqual(loaded);
    expect(core.getState().assemblyOverride).not.toBe(loaded);
    expect(isDirty()).toBe(false);
    requestLeave(core);
    expect(authoringStore.getState().editing).toBe(false);
    expect(core.getState().assemblyOverride).toBeNull();
  });

  it('every change updates the override; undo and redo follow; leaving dirty asks first', () => {
    enter(core);
    dispatch(core, { type: 'setFlag', list: 'reference_parts', part: 'Lid', on: true });
    expect(core.getState().effectiveAssembly()?.reference_parts).toEqual(['Lid']);
    expect(isDirty()).toBe(true);
    undo(core);
    expect(core.getState().effectiveAssembly()?.reference_parts).toBeUndefined();
    redo(core);
    expect(core.getState().effectiveAssembly()?.reference_parts).toEqual(['Lid']);
    requestLeave(core);
    expect(authoringStore.getState().confirm).toEqual({ kind: 'leave' });
    expect(authoringStore.getState().editing).toBe(true);
    exit(core);
    expect(core.getState().assemblyOverride).toBeNull();
  });

  it('revert goes back to the assembly as loaded, as one undoable entry', () => {
    enter(core);
    dispatch(core, { type: 'deleteStep', index: 0 });
    revert(core);
    expect(isDirty()).toBe(false);
    expect(core.getState().effectiveAssembly()?.steps?.length).toBe(2);
    undo(core);
    expect(core.getState().effectiveAssembly()?.steps?.length).toBe(1);
  });

  it('an override set by someone else while editing becomes one undoable entry', () => {
    enter(core);
    core.getState().setAssemblyOverride({ schema_version: 1, hidden_parts: ['Base'] });
    expect(authoringStore.getState().history.present).toEqual({ schema_version: 1, hidden_parts: ['Base'] });
    undo(core);
    expect(core.getState().effectiveAssembly()?.steps?.length).toBe(2);
  });

  it('a reload of the same model with a new assembly (an applied file) restarts a clean session from it', async () => {
    enter(core);
    setTarget(core, 'steps');
    const applied: Assembly = { schema_version: 1, reference_parts: ['Base'] };
    const model = { ...core.getState().model!, assembly: applied };
    await core.getState().openLocalModel(model, new ArrayBuffer(0));
    expect(core.getState().effectiveAssembly()).toEqual(applied);
    expect(authoringStore.getState().editing).toBe(true);
    expect(authoringStore.getState().target).toBe('steps');
    expect(authoringStore.getState().history.present).toEqual(applied);
    expect(authoringStore.getState().history.past).toEqual([]);
    expect(isDirty()).toBe(false);
    // Leaving puts back no stale override: the applied assembly stays.
    exit(core);
    expect(core.getState().effectiveAssembly()).toEqual(applied);
  });

  it('a reload of the same model keeps unsaved changes', async () => {
    enter(core);
    dispatch(core, { type: 'setFlag', list: 'hidden_parts', part: 'Lid', on: true });
    await core.getState().reloadModel();
    expect(isDirty()).toBe(true);
    expect(core.getState().effectiveAssembly()?.hidden_parts).toEqual(['Lid']);
  });

  it('opening another model ends the session', async () => {
    enter(core);
    dispatch(core, { type: 'setFlag', list: 'hidden_parts', part: 'Lid', on: true });
    await core.getState().openModel('fixture-extras');
    expect(authoringStore.getState().editing).toBe(false);
    expect(core.getState().assemblyOverride).toBeNull();
  });
});

describe('tool and gizmo', () => {
  it('placements take the tool; the gizmo shows for the selected part; losing the tool hides it', () => {
    enter(core);
    expect(core.getState().tool).toBeNull();
    setTarget(core, 'placements');
    expect(core.getState().tool).toBe('authoring');
    expect(gizmo()).toBeUndefined();
    core.getState().setSelected('Lid');
    expect(gizmo()?.parent).toBe(viewport.overlay);
    core.getState().setTool('measure');
    expect(authoringStore.getState().lostTool).toBe(true);
    expect(gizmo()).toBeUndefined();
    setTarget(core, 'parts');
    expect(authoringStore.getState().lostTool).toBe(false);
    expect(core.getState().tool).toBe('measure');
    exit(core);
    expect(gizmo()).toBeUndefined();
  });

  it('a placement edit puts the part where asked and forces the assembled view', () => {
    enter(core);
    core.getState().setViewState({ explode: 1, stateId: 'open' });
    setTarget(core, 'placements');
    expect(core.getState().view).toMatchObject({ stateId: 'assembled', explode: 0, step: null });
    const target = fromAxisAngle([0, 0, 1], 90 * DEG, [20, 15, 12.5]);
    commitScreenPose(core, 'Lid', target);
    const placed = core.getState().effectiveAssembly()!.placements!.Lid;
    expect('matrix' in placed).toBe(true);
    const onScreen = screenPose(core, 'Lid')!;
    for (let i = 0; i < 16; i++) expect(onScreen[i]).toBeCloseTo(target[i], 4);
  });

  it('a state edit writes the state pose so that statePose * placement is the pose on screen', () => {
    enter(core);
    dispatch(core, { type: 'setPlacement', part: 'Lid', pose: { translate: [5, 0, 0] } });
    dispatch(core, { type: 'addState', label: 'Tilted' });
    setTarget(core, 'states');
    selectState(core, 'tilted');
    expect(core.getState().view.stateId).toBe('tilted');
    const target = fromAxisAngle([1, 0, 0], 30 * DEG, [25, 15, 12.5]);
    commitScreenPose(core, 'Lid', target);
    const onScreen = screenPose(core, 'Lid')!;
    for (let i = 0; i < 16; i++) expect(onScreen[i]).toBeCloseTo(target[i], 4);
    // The placement is unchanged.
    expect(core.getState().effectiveAssembly()!.placements!.Lid).toEqual({ translate: [5, 0, 0] });
  });
});

describe('save, download, validation', () => {
  it('save sends the draft, reloads, keeps editing with a clean state and shows the warnings', async () => {
    const client = fakeApi();
    enter(core);
    dispatch(core, { type: 'setFlag', list: 'reference_parts', part: 'Lid', on: true });
    const draft = authoringStore.getState().history.present;
    expect(await save(core, client)).toBe(true);
    expect(client.puts).toEqual([['fixture-two-boxes', draft]]);
    expect(core.callsTo('reloadModel').length).toBe(1);
    expect(authoringStore.getState().editing).toBe(true);
    expect(authoringStore.getState().message).toMatchObject({ kind: 'warning', items: ['a warning'] });
    expect(authoringStore.getState().busy).toBe(false);
  });

  it('save needs a server model and a writable API', () => {
    expect(canSave(core, fakeApi(false))).toBe(false);
    expect(canSave(core, fakeApi(true))).toBe(true);
    const localStore = createTestStore({ local: true });
    expect(canSave(localStore, fakeApi(true))).toBe(false);
  });

  it('download file name and text', () => {
    expect(downloadName({ title: 'Desk vise' })).toBe('desk-vise.assembly.json');
    expect(downloadName({ title: '***' })).toBe('model.assembly.json');
    expect(JSON.parse(draftFileText({ schema_version: 1, steps: [] }))).toEqual({ schema_version: 1 });
  });

  it('checkDraft separates schema errors from warnings', () => {
    const model = core.getState().model!;
    expect(checkDraft({ schema_version: 1 }, model)).toEqual({ errors: [], warnings: [] });
    const bad = checkDraft({ schema_version: 1, explode: { Lid: { direction: [] as unknown as [number, number, number], distance: 1 } } }, model);
    expect(bad.errors.length).toBeGreaterThan(0);
    const warn = checkDraft({ schema_version: 1, explode: { Lid: { direction: [0, 0, 0], distance: 1 } }, reference_parts: ['Nope'] }, model);
    expect(warn.errors).toEqual([]);
    expect(warn.warnings.length).toBe(2);
  });
});

describe('leave guard', () => {
  const flush = () => new Promise((r) => setTimeout(r, 0));
  const dirtySession = () => {
    enter(core);
    dispatch(core, { type: 'setFlag', list: 'reference_parts', part: 'Lid', on: true });
  };

  it('resolves true at once, without a dialog, when nothing is unsaved', async () => {
    expect(await confirmLeave()).toBe(true);
    enter(core);
    expect(await confirmLeave()).toBe(true);
    expect(authoringStore.getState().confirm).toBeNull();
    expect(authoringStore.getState().editing).toBe(true);
  });

  it('with unsaved changes asks; Discard resolves true and ends the session', async () => {
    dirtySession();
    const answer = confirmLeave();
    await flush();
    expect(authoringStore.getState().confirm?.kind).toBe('guard');
    answerDiscard(core, true);
    expect(await answer).toBe(true);
    expect(authoringStore.getState().editing).toBe(false);
    expect(authoringStore.getState().confirm).toBeNull();
    expect(core.getState().assemblyOverride).toBeNull();
    // The same leave is not asked about again.
    expect(await confirmLeave()).toBe(true);
    expect(authoringStore.getState().confirm).toBeNull();
  });

  it('Stay resolves false and keeps the draft', async () => {
    dirtySession();
    const answer = confirmLeave();
    await flush();
    answerDiscard(core, false);
    expect(await answer).toBe(false);
    expect(authoringStore.getState().editing).toBe(true);
    expect(authoringStore.getState().confirm).toBeNull();
    expect(core.getState().effectiveAssembly()?.reference_parts).toEqual(['Lid']);
  });

  it('the disposer removes the guard', async () => {
    dirtySession();
    dispose();
    dispose = () => {};
    expect(await confirmLeave()).toBe(true);
  });
});

describe('navigate interception', () => {
  // jsdom has no Navigation API: a stand-in event target with the fields the handler reads.
  const nav = new EventTarget();
  const navigate = (hash: string) => {
    const e = Object.assign(new Event('navigate', { cancelable: true }), { hashChange: true, destination: { url: `http://localhost/${hash}` } });
    nav.dispatchEvent(e);
    return e.defaultPrevented;
  };

  beforeEach(() => {
    dispose();
    (window as unknown as { navigation?: EventTarget }).navigation = nav;
    dispose = attachAuthoring({ viewport, store: core });
  });
  afterEach(() => {
    delete (window as unknown as { navigation?: EventTarget }).navigation;
  });

  it('stops a hash change while dirty, and does not ask again after the guard let the user leave', async () => {
    enter(core);
    expect(navigate('#/m/fixture-extras')).toBe(false);
    dispatch(core, { type: 'setFlag', list: 'hidden_parts', part: 'Lid', on: true });
    expect(navigate('#/m/fixture-extras')).toBe(true);
    expect(authoringStore.getState().confirm).toEqual({ kind: 'navigate', hash: '#/m/fixture-extras' });
    answerDiscard(core, false);

    const answer = confirmLeave();
    await new Promise((r) => setTimeout(r, 0));
    answerDiscard(core, true);
    expect(await answer).toBe(true);
    // The caller now changes the hash: no second question.
    expect(navigate('#/m/fixture-extras')).toBe(false);
    expect(authoringStore.getState().confirm).toBeNull();
  });

  it('with unsaved changes and another authoring question open, a hash change is still stopped and the question stays', async () => {
    enter(core);
    dispatch(core, { type: 'setFlag', list: 'hidden_parts', part: 'Lid', on: true });
    authoringStore.setState({ confirm: { kind: 'reset' } });
    expect(navigate('#/')).toBe(true);
    expect(authoringStore.getState().confirm).toEqual({ kind: 'reset' });
    authoringStore.setState({ confirm: null });

    let answered: boolean | null = null;
    void confirmLeave().then((v) => (answered = v));
    await new Promise((r) => setTimeout(r, 0));
    expect(navigate('#/')).toBe(true);
    await new Promise((r) => setTimeout(r, 0));
    expect(answered).toBeNull();
    expect(authoringStore.getState().confirm?.kind).toBe('guard');
    expect(authoringStore.getState().editing).toBe(true);
    answerDiscard(core, false);
    await new Promise((r) => setTimeout(r, 0));
    expect(answered).toBe(false);
  });
});
