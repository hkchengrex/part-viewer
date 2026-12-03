import { describe, expect, it } from 'vitest';
import twoBoxesJson from '../fixtures/fixture-two-boxes/model.json';
import extrasJson from '../fixtures/fixture-extras/model.json';
import { DEG, fromAxisAngle, fromTranslation, multiply, transformPoint } from './math';
import { explodeEntry, hasExplode, hasStates, hasSteps, partsInSteps, resolvePoses } from './poses';
import type { Assembly, Mat4, Model, ViewState } from './types';

const twoBoxes = twoBoxesJson as unknown as Model;
const extras = extrasJson as unknown as Model;

function view(patch: Partial<ViewState> = {}): ViewState {
  return { stateId: 'assembled', explode: 0, step: null, ...patch };
}

function expectMatrix(actual: Mat4 | undefined, expected: Mat4) {
  expect(actual).toBeDefined();
  for (let i = 0; i < 16; i++) expect(actual![i]).toBeCloseTo(expected[i], 9);
}

/** Pure translation by t (rotation part identity). */
function expectTranslation(actual: Mat4 | undefined, t: [number, number, number]) {
  expectMatrix(actual, fromTranslation(t));
}

function pose(model: Model, v: ViewState, assembly: Assembly | null = model.assembly) {
  return resolvePoses(model, assembly, v);
}

describe('resolvePoses on fixture-two-boxes (exact contract values)', () => {
  it('explode = 0.5: Lid (0, 0, 12.5); Base uses its step approach: (0, 0, -10)', () => {
    const r = pose(twoBoxes, view({ explode: 0.5 }));
    expectTranslation(r.get('Lid')?.matrix, [0, 0, 12.5]);
    expectTranslation(r.get('Base')?.matrix, [0, 0, -10]);
    expect(r.get('Lid')?.visible).toBe(true);
    expect(r.get('Base')?.visible).toBe(true);
  });

  it('explode = 1: Lid (0, 0, 25); Base (0, 0, -20)', () => {
    const r = pose(twoBoxes, view({ explode: 1 }));
    expectTranslation(r.get('Lid')?.matrix, [0, 0, 25]);
    expectTranslation(r.get('Base')?.matrix, [0, 0, -20]);
  });

  it("stateId = 'open': Lid (0, 40, 0), Base identity", () => {
    const r = pose(twoBoxes, view({ stateId: 'open' }));
    expectTranslation(r.get('Lid')?.matrix, [0, 40, 0]);
    expectTranslation(r.get('Base')?.matrix, [0, 0, 0]);
  });

  it("stateId = 'open' with explode = 0.5: Lid (0, 40, 12.5), Base (0, 0, -10)", () => {
    const r = pose(twoBoxes, view({ stateId: 'open', explode: 0.5 }));
    expectTranslation(r.get('Lid')?.matrix, [0, 40, 12.5]);
    expectTranslation(r.get('Base')?.matrix, [0, 0, -10]);
  });

  it('step {index 0, progress 0}: Base (0, 0, -20); Lid not visible', () => {
    const r = pose(twoBoxes, view({ step: { index: 0, progress: 0 } }));
    expectTranslation(r.get('Base')?.matrix, [0, 0, -20]);
    expect(r.get('Base')?.visible).toBe(true);
    expect(r.get('Lid')?.visible).toBe(false);
  });

  it('step {index 1, progress 0.5}: Base identity; Lid (0, 0, 15)', () => {
    const r = pose(twoBoxes, view({ step: { index: 1, progress: 0.5 } }));
    expectTranslation(r.get('Base')?.matrix, [0, 0, 0]);
    expectTranslation(r.get('Lid')?.matrix, [0, 0, 15]);
    expect(r.get('Base')?.visible).toBe(true);
    expect(r.get('Lid')?.visible).toBe(true);
  });

  it('step {index 1, progress 1}: both identity and visible', () => {
    const r = pose(twoBoxes, view({ step: { index: 1, progress: 1 } }));
    for (const id of ['Base', 'Lid']) {
      expectTranslation(r.get(id)?.matrix, [0, 0, 0]);
      expect(r.get(id)?.visible).toBe(true);
    }
  });

  it("stateBlend from 'assembled' to 'open': t = 0.5 gives (0, 20, 0), t = 0 identity, t = 1 (0, 40, 0)", () => {
    const at = (t: number) => pose(twoBoxes, view({ stateId: 'open', stateBlend: { from: 'assembled', t } })).get('Lid')?.matrix;
    expectTranslation(at(0.5), [0, 20, 0]);
    expectTranslation(at(0), [0, 0, 0]);
    expectTranslation(at(1), [0, 40, 0]);
  });

  it('with no view changes every part is identity and visible', () => {
    const r = pose(twoBoxes, view());
    expect([...r.keys()]).toEqual(['Base', 'Lid']);
    for (const p of r.values()) {
      expectTranslation(p.matrix, [0, 0, 0]);
      expect(p.visible).toBe(true);
    }
  });
});

describe('resolvePoses on fixture-extras', () => {
  const views: ViewState[] = [
    view(),
    view({ explode: 1 }),
    view({ explode: 0.3, stateId: 'open' }),
    view({ step: { index: 0, progress: 0 } }),
    view({ stateId: 'assembled', stateBlend: { from: 'nothing', t: 0.4 } }),
  ];

  it('Peg is translated by (30, 0, 0) in every view state', () => {
    for (const v of views) expectTranslation(pose(extras, v).get('Peg')?.matrix, [30, 0, 0]);
  });

  it('Pad and Coupon resolve as visible identity (hiding and translucency are the core’s job)', () => {
    for (const v of views) {
      const r = pose(extras, v);
      for (const id of ['Pad', 'Coupon', 'Body']) {
        expectTranslation(r.get(id)?.matrix, [0, 0, 0]);
        expect(r.get(id)?.visible).toBe(true);
      }
    }
  });
});

function inlineModel(ids: string[], assembly: Assembly | null): Model {
  return {
    schema_version: 1,
    id: 'inline-00000000',
    title: 'inline',
    kind: 'cad',
    units: 'mm',
    glb: 'model.glb',
    fingerprint: '0'.repeat(64),
    exporter_version: 1,
    bbox: { min: [0, 0, 0], max: [1, 1, 1] },
    parts: ids.map((id) => ({ id, label: id, bbox: { min: [0, 0, 0], max: [1, 1, 1] }, triangles: 12, has_edges: false })),
    assembly,
    warnings: [],
  };
}

describe('resolvePoses on inline models', () => {
  it('a rotating state pose blends to half the angle at t = 0.5', () => {
    const asm: Assembly = {
      schema_version: 1,
      states: [{ id: 'turn', poses: { Arm: { rotate: { axis: [0, 0, 1], origin: [10, 0, 0], angle_deg: 90 } } } }],
    };
    const m = inlineModel(['Arm'], asm);
    const half = resolvePoses(m, asm, view({ stateId: 'turn', stateBlend: { from: 'assembled', t: 0.5 } })).get('Arm')?.matrix;
    const full = resolvePoses(m, asm, view({ stateId: 'turn' })).get('Arm')?.matrix;
    expectMatrix(full, fromAxisAngle([0, 0, 1], 90 * DEG, [10, 0, 0]));
    // Rotation by quaternion slerp: half the angle. Position: linear between the two translations.
    const r45 = fromAxisAngle([0, 0, 1], 45 * DEG);
    for (const i of [0, 1, 2, 4, 5, 6, 8, 9, 10]) expect(half![i]).toBeCloseTo(r45[i], 9);
    expect(half![12]).toBeCloseTo(full![12] / 2, 9);
    expect(half![13]).toBeCloseTo(full![13] / 2, 9);
  });

  it('a step with rotate has the full angle at progress 0 and is seated at 1', () => {
    const asm: Assembly = {
      schema_version: 1,
      steps: [
        {
          title: 'Twist on',
          parts: ['Lid'],
          approach: { direction: [0, 0, 2], distance: 20, rotate: { axis: [0, 0, 1], origin: [5, 5, 0], angle_deg: 90 } },
        },
      ],
    };
    const m = inlineModel(['Lid'], asm);
    const start = resolvePoses(m, asm, view({ step: { index: 0, progress: 0 } })).get('Lid')!;
    expectMatrix(start.matrix, multiply(fromTranslation([0, 0, 20]), fromAxisAngle([0, 0, 1], 90 * DEG, [5, 5, 0])));
    // The point (6, 5, 0) turns 90 degrees about (5, 5) to (5, 6) and rises by 20.
    const p = transformPoint(start.matrix, [6, 5, 0]);
    expect(p[0]).toBeCloseTo(5, 9);
    expect(p[1]).toBeCloseTo(6, 9);
    expect(p[2]).toBeCloseTo(20, 9);
    const mid = resolvePoses(m, asm, view({ step: { index: 0, progress: 0.5 } })).get('Lid')!;
    expectMatrix(mid.matrix, multiply(fromTranslation([0, 0, 10]), fromAxisAngle([0, 0, 1], 45 * DEG, [5, 5, 0])));
    const end = resolvePoses(m, asm, view({ step: { index: 0, progress: 1 } })).get('Lid')!;
    expectTranslation(end.matrix, [0, 0, 0]);
    expect(end.visible).toBe(true);
  });

  it('a part in both explode and a step uses the explode entry', () => {
    const asm: Assembly = {
      schema_version: 1,
      explode: { A: { direction: [1, 0, 0], distance: 10 } },
      steps: [{ title: 's', parts: ['A'], approach: { direction: [0, 0, 1], distance: 50 } }],
    };
    const m = inlineModel(['A'], asm);
    expectTranslation(resolvePoses(m, asm, view({ explode: 1 })).get('A')?.matrix, [10, 0, 0]);
    expect(explodeEntry(asm, 'A')).toEqual({ source: 'explicit', direction: [1, 0, 0], distance: 10 });
  });

  it('the explode fallback of a step with rotate translates only', () => {
    const asm: Assembly = {
      schema_version: 1,
      steps: [
        {
          title: 's',
          parts: ['A'],
          approach: { direction: [0, 3, 0], distance: 10, rotate: { axis: [0, 0, 1], origin: [0, 0, 0], angle_deg: 90 } },
        },
      ],
    };
    const m = inlineModel(['A'], asm);
    expectTranslation(resolvePoses(m, asm, view({ explode: 1 })).get('A')?.matrix, [0, 10, 0]);
    expectTranslation(resolvePoses(m, asm, view({ explode: 0.5 })).get('A')?.matrix, [0, 5, 0]);
    expect(explodeEntry(asm, 'A')).toEqual({ source: 'step', stepIndex: 0, direction: [0, 3, 0], distance: 10 });
  });

  it('a part in neither explode nor a step never moves; in step mode it is visible and seated', () => {
    const asm: Assembly = {
      schema_version: 1,
      explode: { A: { direction: [1, 0, 0], distance: 10 } },
      steps: [{ title: 's', parts: ['A'], approach: { direction: [0, 0, 1], distance: 50 } }],
      states: [{ id: 'x', poses: { A: { translate: [1, 1, 1] } } }],
    };
    const m = inlineModel(['A', 'Still'], asm);
    for (const v of [
      view({ explode: 1 }),
      view({ step: { index: 0, progress: 0 } }),
      view({ stateId: 'x', explode: 0.5 }),
      view({ stateId: 'x', stateBlend: { from: 'assembled', t: 0.5 } }),
    ]) {
      const r = resolvePoses(m, asm, v).get('Still')!;
      expectTranslation(r.matrix, [0, 0, 0]);
      expect(r.visible).toBe(true);
    }
    expect(explodeEntry(asm, 'Still')).toEqual({ source: 'none' });
  });

  it('assembly = null yields identity and visible for every part', () => {
    const r = resolvePoses(twoBoxes, null, view({ explode: 1, stateId: 'open', step: { index: 0, progress: 0 } }));
    expect(r.size).toBe(2);
    for (const p of r.values()) {
      expectTranslation(p.matrix, [0, 0, 0]);
      expect(p.visible).toBe(true);
    }
  });

  it('composes stateOffset * explodeOffset * stepOffset * placement', () => {
    const asm: Assembly = {
      schema_version: 1,
      placements: { A: { rotate: { axis: [0, 0, 1], origin: [0, 0, 0], angle_deg: 90 }, translate: [100, 0, 0] } },
      explode: { A: { direction: [0, 0, 1], distance: 10 } },
      steps: [{ title: 's', parts: ['A'], approach: { direction: [0, 1, 0], distance: 4 } }],
      states: [{ id: 'up', poses: { A: { translate: [0, 0, 1000] } } }],
    };
    const m = inlineModel(['A'], asm);
    const r = resolvePoses(m, asm, view({ stateId: 'up', explode: 1, step: { index: 0, progress: 0.5 } })).get('A')!;
    const placement = multiply(fromTranslation([100, 0, 0]), fromAxisAngle([0, 0, 1], 90 * DEG));
    const expected = multiply(fromTranslation([0, 0, 1000]), multiply(fromTranslation([0, 0, 10]), multiply(fromTranslation([0, 2, 0]), placement)));
    expectMatrix(r.matrix, expected);
    // (1, 0, 0) -> rotated to (0, 1, 0) -> placed at (100, 1, 0) -> step +2 y -> explode +10 z -> state +1000 z
    const p = transformPoint(r.matrix, [1, 0, 0]);
    expect(p[0]).toBeCloseTo(100, 9);
    expect(p[1]).toBeCloseTo(3, 9);
    expect(p[2]).toBeCloseTo(1010, 9);
  });

  it('a matrix pose spec is applied as given (column-major)', () => {
    const matrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 7, 8, 9, 1];
    const asm: Assembly = { schema_version: 1, placements: { A: { matrix } } };
    const m = inlineModel(['A'], asm);
    expectTranslation(resolvePoses(m, asm, view()).get('A')?.matrix, [7, 8, 9]);
  });

  it('parts of later steps get their start pose and are not visible; an index past the end seats everything', () => {
    const asm: Assembly = {
      schema_version: 1,
      steps: [
        { title: 'a', parts: ['A'], approach: { direction: [0, 0, 1], distance: 5 } },
        { title: 'b', parts: ['B'], approach: { direction: [1, 0, 0], distance: 7 } },
      ],
    };
    const m = inlineModel(['A', 'B'], asm);
    const r = resolvePoses(m, asm, view({ step: { index: 0, progress: 1 } }));
    expect(r.get('B')?.visible).toBe(false);
    expectTranslation(r.get('B')?.matrix, [7, 0, 0]);
    const past = resolvePoses(m, asm, view({ step: { index: 5, progress: 0 } }));
    for (const id of ['A', 'B']) {
      expect(past.get(id)?.visible).toBe(true);
      expectTranslation(past.get(id)?.matrix, [0, 0, 0]);
    }
  });

  it('zero-length directions and unknown state ids do not move anything; inputs are clamped', () => {
    const asm: Assembly = {
      schema_version: 1,
      explode: { A: { direction: [0, 0, 0], distance: 10 } },
      states: [{ id: 's', poses: { A: { translate: [0, 10, 0] } } }],
    };
    const m = inlineModel(['A'], asm);
    expectTranslation(resolvePoses(m, asm, view({ explode: 1 })).get('A')?.matrix, [0, 0, 0]);
    expectTranslation(resolvePoses(m, asm, view({ stateId: 'missing' })).get('A')?.matrix, [0, 0, 0]);
    const asm2: Assembly = { schema_version: 1, explode: { A: { direction: [0, 0, 1], distance: 10 } } };
    // Past 1 the part goes further than its declared distance, up to EXPLODE_MAX times it.
    expectTranslation(resolvePoses(m, asm2, view({ explode: 2 })).get('A')?.matrix, [0, 0, 20]);
    expectTranslation(resolvePoses(m, asm2, view({ explode: 9 })).get('A')?.matrix, [0, 0, 30]);
    expectTranslation(resolvePoses(m, asm2, view({ explode: Number.NaN })).get('A')?.matrix, [0, 0, 0]);
    expectTranslation(resolvePoses(m, asm2, view({ explode: -1 })).get('A')?.matrix, [0, 0, 0]);
  });
});

describe('assembly helpers', () => {
  it('partsInSteps maps parts to their (first) step', () => {
    expect([...partsInSteps(twoBoxes.assembly)]).toEqual([
      ['Base', 0],
      ['Lid', 1],
    ]);
    expect(partsInSteps(null).size).toBe(0);
  });

  it('explodeEntry reports explicit, step fallback or none', () => {
    expect(explodeEntry(twoBoxes.assembly, 'Lid')).toEqual({ source: 'explicit', direction: [0, 0, 1], distance: 25 });
    expect(explodeEntry(twoBoxes.assembly, 'Base')).toEqual({ source: 'step', stepIndex: 0, direction: [0, 0, -1], distance: 20 });
    expect(explodeEntry(extras.assembly, 'Peg')).toEqual({ source: 'none' });
    expect(explodeEntry(null, 'Peg')).toEqual({ source: 'none' });
  });

  it('hasSteps, hasStates, hasExplode', () => {
    expect([hasSteps(twoBoxes.assembly), hasStates(twoBoxes.assembly), hasExplode(twoBoxes.assembly)]).toEqual([true, true, true]);
    expect([hasSteps(extras.assembly), hasStates(extras.assembly), hasExplode(extras.assembly)]).toEqual([false, false, false]);
    expect([hasSteps(null), hasStates(null), hasExplode(null)]).toEqual([false, false, false]);
    expect(hasExplode({ schema_version: 1, steps: [{ title: 's', parts: ['A'], approach: { direction: [0, 0, 1], distance: 1 } }] })).toBe(true);
    expect(hasExplode({ schema_version: 1, steps: [{ title: 's', parts: ['A'] }] })).toBe(false);
  });
});
