import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { Vec3 } from '@shared/types';
import { placeReference, referenceGap, referenceReach } from './layout';
import { REFERENCE_KINDS, REFERENCE_SPECS, ROUND_SEGMENTS, buildReference } from './objects';
import type { ReferenceKind } from './objects';

const colors = { body: new THREE.Color('#b9bfc8'), edge: new THREE.Color('#5a6270'), ticks: new THREE.Color('#1d2128') };

function size(kind: ReferenceKind): number[] {
  const built = buildReference(kind, colors);
  const box = new THREE.Box3().setFromObject(built.root);
  return box.getSize(new THREE.Vector3()).toArray();
}

function expectSize(actual: number[], expected: number[]) {
  expected.forEach((v, i) => expect(actual[i]).toBeCloseTo(v, 4));
}

describe('reference objects', () => {
  it('have their real sizes', () => {
    expectSize(size('card'), [85.6, 53.98, 0.76]);
    expectSize(size('battery'), [14.5, 14.5, 50.5]);
    expectSize(size('coin'), [24.26, 24.26, 1.75]);
    expectSize(size('ruler'), [150, 25, 1]);
  });

  it('stand on the ground, centred on their origin', () => {
    for (const kind of REFERENCE_KINDS) {
      const box = new THREE.Box3().setFromObject(buildReference(kind, colors).root);
      expect(box.min.z).toBeCloseTo(0, 6);
      expect((box.min.x + box.max.x) / 2).toBeCloseTo(0, 6);
      expect((box.min.y + box.max.y) / 2).toBeCloseTo(0, 6);
    }
  });

  it('the card has 3 mm corner radii', () => {
    const body = buildReference('card', colors).body;
    const pos = body.geometry.getAttribute('position');
    // No vertex lies in the corner square cut away by the radius.
    const { w, h } = { w: 85.6, h: 53.98 };
    for (let i = 0; i < pos.count; i++) {
      const dx = Math.abs(pos.getX(i)) - (w / 2 - 3);
      const dy = Math.abs(pos.getY(i)) - (h / 2 - 3);
      if (dx > 0 && dy > 0) expect(Math.hypot(dx, dy)).toBeLessThanOrEqual(3 + 1e-4);
    }
    const box = new THREE.Box3().setFromBufferAttribute(pos as THREE.BufferAttribute);
    expect(box.max.x - box.min.x).toBeCloseTo(w, 4);
  });

  it('round objects have every rim vertex on the true circle', () => {
    const pos = buildReference('coin', colors).body.geometry.getAttribute('position');
    let rim = 0;
    for (let i = 0; i < pos.count; i++) {
      const r = Math.hypot(pos.getX(i), pos.getY(i));
      if (r > 1e-6) {
        expect(r).toBeCloseTo(24.26 / 2, 5);
        rim++;
      }
    }
    expect(rim).toBeGreaterThanOrEqual(ROUND_SEGMENTS * 2);
  });

  it('the ruler has 1 mm ticks and numbers every 10 mm', () => {
    const built = buildReference('ruler', colors);
    const ticks = built.root.getObjectByName('ticks') as THREE.LineSegments;
    expect(ticks.geometry.getAttribute('position').count).toBe(151 * 2);
    expect(built.numbers.map((n) => n.value)).toEqual([0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120, 130, 140, 150]);
    expect(built.numbers[0].local.x).toBeCloseTo(-75, 6);
    expect(built.numbers[15].local.x).toBeCloseTo(75, 6);
    // Ticks lie on the top face, inside the ruler.
    const box = new THREE.Box3().setFromBufferAttribute(ticks.geometry.getAttribute('position') as THREE.BufferAttribute);
    expect(box.max.z).toBeCloseTo(1, 6);
    expect(box.max.y).toBeLessThanOrEqual(12.5 + 1e-6);
  });

  it('have menu descriptions with their size', () => {
    expect(REFERENCE_SPECS.card.description).toBe('85.6 x 54 x 0.8 mm');
    expect(REFERENCE_SPECS.battery.description).toBe('14.5 mm diameter x 50.5 mm');
    expect(REFERENCE_SPECS.ruler.description).toBe('150 x 25 x 1 mm');
  });
});

describe('placeReference', () => {
  const model = { min: [0, 0, 2] as Vec3, max: [40, 30, 15] as Vec3 };

  const box = (x0: number, y0: number, x1: number, y1: number) => ({ min: [x0, y0, 2] as Vec3, max: [x1, y1, 3] as Vec3 });
  const sizes: Record<string, Vec3> = { card: [85.6, 53.98, 0.76], battery: [14.5, 14.5, 50.5], coin: [24.26, 24.26, 1.75], ruler: [150, 25, 1] };
  const footprint = (c: Vec3, s: Vec3) => box(c[0] - s[0] / 2, c[1] - s[1] / 2, c[0] + s[0] / 2, c[1] + s[1] / 2);

  it('puts the first object in front of the model (-Y) with a 10 mm gap, on the lowest point, centred on it', () => {
    expect(placeReference(model, [], sizes.card)).toEqual([20, -10 - 26.99, 2]);
  });

  it('puts the next object beside the first in the same row when it fits', () => {
    const card = box(-22.8, -63.98, 62.8, -10);
    expect(placeReference(model, [card], sizes.battery)).toEqual([62.8 + 10 + 7.25, -10 - 7.25, 2]);
  });

  it('starts a new row in front when the first row has no room within reach', () => {
    const card = box(-22.8, -63.98, 62.8, -10);
    expect(placeReference(model, [card], sizes.ruler)).toEqual([20, -63.98 - 10 - 12.5, 2]);
  });

  it('keeps all four objects within reach of the model and at least a gap apart', () => {
    const placed: { min: Vec3; max: Vec3 }[] = [];
    for (const k of ['card', 'battery', 'coin', 'ruler']) placed.push(footprint(placeReference(model, placed, sizes[k]), sizes[k]));
    const reach = referenceReach(model);
    for (const b of placed) {
      expect(b.min[0]).toBeGreaterThanOrEqual(model.min[0] - reach);
      expect(b.max[0]).toBeLessThanOrEqual(model.max[0] + reach);
      expect(b.min[1]).toBeGreaterThanOrEqual(model.min[1] - reach);
      expect(b.max[1]).toBeLessThanOrEqual(model.min[1] - 10 + 1e-9);
    }
    for (let i = 0; i < placed.length; i++)
      for (let j = i + 1; j < placed.length; j++) {
        const a = placed[i];
        const b = placed[j];
        const apart = a.max[0] + 10 <= b.min[0] + 1e-9 || b.max[0] + 10 <= a.min[0] + 1e-9 || a.max[1] + 10 <= b.min[1] + 1e-9 || b.max[1] + 10 <= a.min[1] + 1e-9;
        expect(apart, `objects ${i} and ${j} crowd each other`).toBe(true);
      }
  });

  it('spaces objects by a tenth of a large model and lets them reach as far as its size', () => {
    const big = { min: [0, 0, 0] as Vec3, max: [220, 100, 50] as Vec3 };
    expect(referenceGap(big)).toBe(22);
    expect(referenceReach(big)).toBe(220);
    expect(placeReference(big, [], sizes.battery)).toEqual([110, -22 - 7.25, 0]);
  });

  it('places in front of the origin without a model', () => {
    expect(placeReference(null, [], sizes.coin)).toEqual([0, -10 - 12.13, 0]);
  });
});
