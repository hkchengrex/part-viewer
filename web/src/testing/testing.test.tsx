// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { useCore, useViewport } from '../contract/hooks';
import { FakeViewport, createTestStore, fixtureModel, renderWithFeatureContext } from './index';

afterEach(() => {
  document.body.innerHTML = '';
});

describe('createTestStore', () => {
  it('starts with fixture-two-boxes open and records actions', async () => {
    const store = createTestStore();
    expect(store.getState().status).toBe('ready');
    expect(store.getState().model?.id).toBe('fixture-two-boxes');
    store.getState().setSelected('Lid');
    expect(store.callsTo('setSelected')).toEqual([['Lid']]);
    await store.getState().openModel('missing');
    expect(store.getState().status).toBe('error');
  });

  it('takes a fixture, a starting state, local source and extra models', async () => {
    const store = createTestStore({ fixture: 'fixture-extras', local: true, state: { selected: 'Pad' }, models: { other: fixtureModel('fixture-two-boxes') } });
    expect(store.getState().source).toBe('local');
    expect(store.getState().selected).toBe('Pad');
    expect(store.getState().hidden.size).toBeGreaterThan(0);
    await store.getState().openModel('other');
    expect(store.getState().model?.id).toBe('fixture-two-boxes');
    expect(createTestStore({ fixture: null }).getState().status).toBe('empty');
  });
});

describe('FakeViewport', () => {
  it('poses parts from the store and follows hidden and isolated', () => {
    const store = createTestStore();
    const vp = new FakeViewport({ store });
    const lidZ = () => vp.getPartBox('Lid').min.z;
    expect(lidZ()).toBeCloseTo(10);
    store.getState().setViewState({ explode: 1 });
    expect(lidZ()).toBeCloseTo(35);
    store.getState().setViewState({ explode: 0, stateId: 'open' });
    expect(vp.getPartBox('Lid').min.y).toBeCloseTo(40);
    store.getState().setHidden('Lid', true);
    expect(vp.isDrawn('Lid')).toBe(false);
    store.getState().setHidden('Lid', false);
    store.getState().setIsolated('Base');
    expect(vp.isDrawn('Lid')).toBe(false);
    expect(vp.isDrawn('Base')).toBe(true);
    expect(vp.getVisibleBox().max.z).toBeCloseTo(10);
  });

  it('drives animations from the test, with abort', async () => {
    const vp = new FakeViewport();
    const values: number[] = [];
    const ctrl = new AbortController();
    const p = vp.animate(200, (t) => values.push(t));
    const q = vp.animate(200, () => {}, { signal: ctrl.signal });
    vp.advance(100);
    ctrl.abort();
    vp.advance(100);
    await p;
    await expect(q).rejects.toMatchObject({ name: 'AbortError' });
    expect(values).toEqual([0.5, 1]);
    expect(vp.animations[1].aborted).toBe(true);
    expect(vp.runningAnimations).toBe(0);
    expect(vp.framesRendered).toBe(2);
  });

  it('opening another model aborts running animations', async () => {
    const store = createTestStore();
    const vp = new FakeViewport({ store });
    const p = vp.animate(100, () => {});
    await store.getState().openModel('fixture-extras');
    await expect(p).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('records calls, highlights, labels and scripted picks', () => {
    const vp = new FakeViewport({ model: fixtureModel('fixture-two-boxes') });
    vp.setHighlight('feature:a', ['Lid']);
    vp.setHighlight('feature:a', []);
    expect(vp.highlights.has('feature:a')).toBe(false);
    const label = vp.createLabel('12.0 mm');
    label.setText('13.0 mm');
    expect(vp.labels[0].text).toBe('13.0 mm');
    label.dispose();
    expect(vp.labels[0].disposed).toBe(true);
    expect(vp.pick(1, 2)).toBeNull();
    vp.setPickResult((x) => ({ partId: x > 500 ? 'Lid' : 'Base', point: new THREE.Vector3(), normal: new THREE.Vector3(0, 0, 1), face: [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()] }));
    expect(vp.pick(600, 0)?.partId).toBe('Lid');
    expect(vp.callsTo('pick')).toEqual([[1, 2], [600, 0]]);
    vp.setProjection('orthographic');
    expect(vp.mmPerPixel()).toBeGreaterThan(0);
    const removed = vp.onBeforeRender(() => {});
    removed();
    vp.setView('top');
    expect(vp.lastView).toBe('top');
  });
});

describe('renderWithFeatureContext', () => {
  function Selected() {
    const selected = useCore((s) => s.selected);
    const vp = useViewport();
    return <button onClick={() => vp.requestRender()}>{selected ?? 'none'}</button>;
  }

  it('renders inside the FeatureContext and re-renders on store changes', async () => {
    const r = renderWithFeatureContext(<Selected />);
    expect(r.container.textContent).toBe('none');
    await r.act(() => r.store.getState().setSelected('Lid'));
    expect(r.container.textContent).toBe('Lid');
    await r.act(() => r.container.querySelector('button')!.click());
    expect((r.viewport as FakeViewport).renderRequests).toBe(1);
    r.unmount();
    expect(document.body.contains(r.container)).toBe(false);
  });
});
