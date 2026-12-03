# Writing a feature

A guide for feature agents. The rules are in `docs/contracts.md` section 10; this page shows how to
follow them. Import types and hooks from `web/src/contract/`, controls from `web/src/ui/`, test doubles
from `web/src/testing/` and end-to-end helpers from `web/e2e/support/helpers.ts`.

## Where things go

- One folder per feature: `web/src/features/<name>/index.ts` default-exports a `Feature`. The shell
  finds it with `import.meta.glob`. There is no registry to edit.
- Within a slot, entries are sorted by their `order` (default 0), then by feature id. Give `order` only
  where the contract table asks for it (the `tools` slot: Measure 1, Section 2, Reference objects 3).
- Private state lives in a zustand store inside your folder. Never write your own fields into the core
  store. Never keep a module-level reference to the core store or the viewport: use the hooks, or the
  `ctx` passed to `init`.
- Controls come only from `web/src/ui/`, with icons from `lucide-react`. Colours, spacing and type
  sizes come from the `--pv-*` variables in `web/src/ui/tokens.css`. Do not style controls yourself.

## A complete feature

This example is a measuring tool. It has a toolbar toggle, a shortcut, a panel section, picking,
overlay objects, labels and an animation.

```tsx
// web/src/features/measure/store.ts: private state
import { createStore } from 'zustand/vanilla';
export interface MeasureState { points: [number, number, number][]; clear(): void }
export const createMeasureStore = () =>
  createStore<MeasureState>()((set) => ({ points: [], clear: () => set({ points: [] }) }));

// web/src/features/measure/index.ts
import type { Feature } from '../../contract/feature';
import { MeasureButton, MeasurePanel } from './components';
import { attachMeasure } from './attach';
const feature: Feature = {
  id: 'measure',
  init: (ctx) => attachMeasure(ctx),             // returns its disposer
  toolbar: [{ slot: 'tools', Component: MeasureButton, order: 1 }],   // order: contracts section 10 table
  panels: [{ slot: 'measurements', Component: MeasurePanel }],
};
export default feature;

// web/src/features/measure/components.tsx
import { Ruler, Trash2 } from 'lucide-react';
import { useStore } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import { useCore, useCoreStore } from '../../contract/hooks';
import { IconButton, PanelSection, Text, ToggleButton, useShortcut } from '../../ui';
import { formatMm } from '@shared/format';
import { measureStore } from './attach';

export function MeasureButton() {
  const store = useCoreStore();
  const active = useCore((s) => s.tool === 'measure');
  const ready = useCore((s) => s.status === 'ready');
  const toggle = () => store.getState().setTool(active ? null : 'measure');
  useShortcut('m', toggle, { when: () => store.getState().status === 'ready' });
  return <ToggleButton icon={Ruler} label="Measure" shortcut="m" pressed={active} onPressedChange={toggle} disabled={!ready} />;
}

export function MeasurePanel() {
  // A selector that builds a new array or object needs useShallow (zustand v5), or it re-renders forever.
  const [hidden, isolated] = useCore(useShallow((s) => [s.hidden.size, s.isolated]));
  const points = useStore(measureStore, (s) => s.points);
  if (points.length < 2) return null;            // render nothing when there is nothing to show
  return (
    <PanelSection title="Measurements" actions={<IconButton icon={Trash2} label="Clear" size="sm" onClick={() => measureStore.getState().clear()} />}>
      <Text>{formatMm(distance(points), 2)}</Text>
      {(hidden > 0 || isolated) && <Text variant="muted">Some parts are not shown.</Text>}
    </PanelSection>
  );
}
```

`measureStore` in `attach.ts` is created by the feature (`createMeasureStore()`); it holds the
feature's own data only.

```ts
// web/src/features/measure/attach.ts: viewport work, run from init
import * as THREE from 'three';
import type { FeatureInitContext } from '../../contract/feature';
import { isClick } from '../../contract/pointer';
export const measureStore = createMeasureStore();

export function attachMeasure({ viewport, store }: FeatureInitContext): () => void {
  const marker = new THREE.Mesh(new THREE.SphereGeometry(0.8), new THREE.MeshBasicMaterial({ color: 0x2563eb }));
  marker.visible = false;
  viewport.overlay.add(marker);                  // helpers only under overlay; never scene
  const label = viewport.createLabel('');        // text in the scene only through createLabel
  label.setVisible(false);
  let pulse: AbortController | null = null;

  // Pointer ownership: clicks are ours only while tool === 'measure'. Orbit, pan and zoom stay with
  // the core even then, so a press counts only when it is a click (moved < 4 px): isClick().
  let down: PointerEvent | null = null;
  const onPointerDown = (e: PointerEvent) => {
    if (e.button === 0) down = e;
  };
  const onPointerUp = (e: PointerEvent) => {
    const start = down;
    down = null;
    if (!start || !isClick(start, e)) return;       // a drag is the camera's, never a measurement
    const hit = viewport.pick(e.clientX, e.clientY);   // overlay objects are never picked
    if (!hit) return;
    marker.position.copy(hit.point);
    marker.visible = true;
    label.position.copy(hit.point);
    label.setText(`${hit.partId}`);
    label.setVisible(true);
    pulse?.abort();                               // replacing our own animation: abort the old one
    pulse = new AbortController();
    viewport
      .animate(250, (t) => marker.scale.setScalar(1 + (1 - t)), { signal: pulse.signal })
      .catch((err) => { if (err.name !== 'AbortError') throw err; });
    viewport.requestRender();                     // nothing renders until asked
  };
  const release = () => {
    viewport.domElement.removeEventListener('pointerdown', onPointerDown);
    viewport.domElement.removeEventListener('pointerup', onPointerUp);
    down = null;
    marker.visible = false;
    label.setVisible(false);
    pulse?.abort();
    measureStore.getState().clear();
    viewport.requestRender();
  };
  // Watch the tool: another tool, Escape or opening a model takes it away; clean up when it does.
  const unsubscribe = store.subscribe((s, prev) => {
    if (s.tool === prev.tool) return;
    if (s.tool === 'measure') {
      viewport.domElement.addEventListener('pointerdown', onPointerDown);
      viewport.domElement.addEventListener('pointerup', onPointerUp);
    } else if (prev.tool === 'measure') release();
  });
  return () => {
    unsubscribe();
    release();
    marker.removeFromParent();
    marker.geometry.dispose();
    label.dispose();
  };
}
```

More viewport rules:

- Highlights: `viewport.setHighlight('measure', ['Lid'])`. Each source has one set; pass `[]` to clear it.
- Dragging in the scene: call `setOrbitEnabled(false)` for the drag and `true` on release. To claim a
  `pointerdown` that lands on your own overlay object, listen in the capture phase on `domElement` and
  call `stopPropagation()`.
- Holding a tool suspends only the core's hover and click selection. Orbit, pan and zoom stay with the
  core, so treat a press as yours only when `isClick(down, up)` (from `web/src/contract/pointer.ts`)
  says the pointer moved less than 4 px. The section plane is a display mode and never sets `tool`.
- Release the tool yourself with `setTool(null)`. The shell's `Escape` also releases it.
- `status === 'ready'` means the model's parts are in the scene and posed: a store subscriber or
  component that sees 'ready' can call `getPart`, `getPartBox`, `pick` and `project` at once.
  `window.__pv.whenReady()` resolves after the first frame drawn in that state.
- Navigation: set `location.hash` (`'#/m/' + encodeURIComponent(id)` or `'#/'`). The shell opens or
  closes the model. Do not call `openModel` for a served model yourself.
- Leaving a model: before you close the open model or replace it with another (`closeModel`,
  `openLocalModel`, an upload that navigates, setting `location.hash` to another route), run
  `if (!(await confirmLeave())) return;` from `web/src/contract/leave.ts`. A feature with unsaved work
  registers `registerLeaveGuard(() => boolean | Promise<boolean>)` in `init` and removes it in its
  disposer; the guard may show its own dialog and resolves `true` to let the model go.
- `api.canWrite` is false in the static build. Hide writing controls or offer a download instead.

## Unit tests (Vitest, next to the code)

Start the file with `// @vitest-environment jsdom` when it renders. `createTestStore()` opens
fixture-two-boxes. `FakeViewport` records every call, takes its `pick` result from the test, and lets
the test drive animations.

```tsx
// @vitest-environment jsdom
import { FakeViewport, createTestStore, renderWithFeatureContext } from '../../testing';

it('measure follows the tool', async () => {
  const store = createTestStore({ state: { selected: 'Lid' } });
  const viewport = new FakeViewport({ store });  // parts follow the store's poses, hidden and isolated
  const dispose = attachMeasure({ viewport, store });
  store.getState().setTool('measure');
  viewport.setPickResult({ partId: 'Lid', point: new THREE.Vector3(1, 2, 15), normal: new THREE.Vector3(0, 0, 1), face: [a, b, c] });
  viewport.domElement.dispatchEvent(new MouseEvent('pointerdown', { clientX: 10, clientY: 10 }));
  viewport.domElement.dispatchEvent(new MouseEvent('pointerup', { clientX: 11, clientY: 10 }));   // a click: < 4 px
  viewport.advance(125);                         // t is linear in the fake: 0.5
  expect(viewport.animations[0].values).toEqual([0.5]);
  store.getState().setTool(null);
  expect(viewport.animations[0].aborted).toBe(true);
  dispose();
});

it('the button toggles the tool', async () => {
  const r = renderWithFeatureContext(<MeasureButton />);
  await r.act(() => r.container.querySelector('button')!.click());
  expect(r.store.getState().tool).toBe('measure');
  r.unmount();
});
```

Fixtures as values: `fixtureModel('fixture-extras')`. A test that imports JSON itself needs
`with { type: 'json' }`.

## End-to-end tests (Playwright, `web/e2e/<area>.spec.ts`)

Assert through `window.__pv` and screenshots. Never compare against stored baseline images.

```ts
import { expect, test } from '@playwright/test';
import { openModel, partTranslation, projectToScreen, screenshot, waitForIdle } from './support/helpers';

test('lid explodes', async ({ page }) => {
  await openModel(page, 'fixture-two-boxes');    // navigates and waits for whenReady()
  await page.evaluate(() => window.__pv!.store.getState().setViewState({ explode: 1 }));
  await waitForIdle(page);
  expect((await partTranslation(page, 'Lid'))![2]).toBeCloseTo(25);
  await page.keyboard.press('m');
  const p = await projectToScreen(page, [20, 15, 40]);
  await page.mouse.click(p.x, p.y);
  await screenshot(page, 'measure', 'lid-exploded');   // test-results/measure/lid-exploded.png: look at it
});
```

- In the `static` project the base URL carries `?data=static`. Navigate with the helpers or with a
  **relative** hash (`page.goto('#/m/fixture-two-boxes')`), never `page.goto('/')`.
- After each load, call `whenReady` again. It rejects when the load fails.
- Pixels: `capture`, `pixelsAt`, `diffPixels`, `colorDistance`. Frames: `countFrames`, `waitForIdle`.
  When page code needs a Three.js class, call `ensureThree(page)` and use `window.__pvThree`. On the
  built app (`server` project) open the page with `{ testFeature: true }` for that.
- Tests run in the `static` project unless tagged: `@mock` runs on the API mock, `@server` on the
  built app and the real server (`npm run e2e:server`), which also runs the conformance suite.
- `?testFeature=1` (`openApp(page, '#/', { testFeature: true })`) loads the kit's test feature, which
  fills every slot, next to the real features. `?testFeature=only` (`{ testFeature: 'only' }`) shows
  the test feature alone; the conformance suite's slot tests use that, so they do not count your
  controls. Do not use either in feature tests, except `{ testFeature: true }` for `ensureThree`.
