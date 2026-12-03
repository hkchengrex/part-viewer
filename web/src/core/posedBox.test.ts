import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { resolvePoses } from '@shared/poses';
import type { Assembly, Model } from '@shared/types';
import { DEFAULT_VIEW_STATE } from '@shared/types';
import { PartSet } from './parts';
import { PosedBox, isTranslationOnly } from './posedBox';

/** A disc of diameter 20 mm and height 5 mm, its axis on Z, centred at (cx, 0), as GLB arrays. */
function disc(cx = 0, segments = 256): { positions: Float32Array; indices: Uint32Array } {
  const g = new THREE.CylinderGeometry(10, 10, 5, segments).rotateX(Math.PI / 2).translate(cx, 0, 2.5);
  return { positions: Float32Array.from(g.getAttribute('position').array), indices: Uint32Array.from(g.getIndex()!.array) };
}

function size(b: THREE.Box3): number[] {
  return b.getSize(new THREE.Vector3()).toArray();
}

describe('exact box in the current pose', () => {
  it('a 20 mm disc rotated 45 degrees about Z stays 20 x 20 x 5 mm (corners of the stored box would give 28.28)', () => {
    const { positions } = disc();
    const pb = new PosedBox(positions, new THREE.Box3().setFromArray(positions));
    const m = new THREE.Matrix4().makeRotationZ(Math.PI / 4);
    const [x, y, z] = size(pb.get(m, new THREE.Box3()));
    expect(x).toBeCloseTo(20, 1);
    expect(y).toBeCloseTo(20, 1);
    expect(z).toBeCloseTo(5, 6);
    expect(new THREE.Box3().setFromArray(positions).applyMatrix4(m).getSize(new THREE.Vector3()).x).toBeCloseTo(28.28, 1);
  });

  it('translation only: the stored box moved; the result is cached per pose', () => {
    const { positions } = disc();
    const pb = new PosedBox(positions, new THREE.Box3().setFromArray(positions));
    const t = new THREE.Matrix4().makeTranslation(5, 0, 1);
    expect(isTranslationOnly(t.elements)).toBe(true);
    expect(isTranslationOnly(new THREE.Matrix4().makeRotationZ(0.1).elements)).toBe(false);
    const b = pb.get(t, new THREE.Box3());
    expect(b.min.x).toBeCloseTo(-5, 5);
    expect(b.min.y).toBeCloseTo(-10, 5);
    expect(b.min.z).toBeCloseTo(1, 5);
    // A second call with the same pose returns the same values without recomputing.
    const r = new THREE.Matrix4().makeRotationZ(Math.PI / 4);
    const first = pb.get(r, new THREE.Box3());
    const again = pb.get(r.clone(), new THREE.Box3());
    expect(again.equals(first)).toBe(true);
  });

  it('PartSet: a round part rotated by an assembly state reports its exact posed box', () => {
    const geo = disc(30);
    const model: Model = {
      schema_version: 1,
      id: 'disc',
      title: 'disc',
      kind: 'mesh',
      units: 'mm',
      glb: 'model.glb',
      fingerprint: 'x',
      exporter_version: 0,
      bbox: { min: [20, -10, 0], max: [40, 10, 5] },
      parts: [{ id: 'Disc', label: 'Disc', bbox: { min: [20, -10, 0], max: [40, 10, 5] }, triangles: geo.indices.length / 3, has_edges: false }],
      assembly: null,
      warnings: [],
    };
    const assembly: Assembly = { schema_version: 1, states: [{ id: 'turned', poses: { Disc: { rotate: { axis: [0, 0, 1], origin: [30, 0, 0], angle_deg: 45 } } } }] };
    const parts = new PartSet();
    parts.build(model, { generator: 'test', parts: [{ id: 'Disc', positions: geo.positions, indices: geo.indices }] });
    parts.applyPoses(resolvePoses(model, assembly, { ...DEFAULT_VIEW_STATE, stateId: 'turned' }), new Set(), null);
    const p = parts.get('Disc')!;
    p.group.updateMatrixWorld(true);
    const b = p.posedBox.get(p.mesh.matrixWorld, new THREE.Box3());
    const [x, y, z] = size(b);
    expect(x).toBeCloseTo(20, 1);
    expect(y).toBeCloseTo(20, 1);
    expect(z).toBeCloseTo(5, 6);
    expect(b.getCenter(new THREE.Vector3()).x).toBeCloseTo(30, 3);
    parts.dispose();
  });
});
