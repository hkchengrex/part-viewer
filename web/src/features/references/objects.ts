// Real-size reference objects, built procedurally. Each object's local origin is the centre of its
// footprint on the ground, so placing it is setting its position; +Z is up, sizes are in mm.

import * as THREE from 'three';
import { formatNumber } from '@shared/format';
import type { Vec3 } from '@shared/types';

export type ReferenceKind = 'card' | 'battery' | 'coin' | 'ruler';

export interface ReferenceSpec {
  kind: ReferenceKind;
  name: string;
  /** Extents along X, Y and Z of the object as it lies on the ground. */
  size: Vec3;
  /** Name and size, as shown on the scene label and in the menu. */
  description: string;
}

const CARD = { w: 85.6, h: 53.98, t: 0.76, r: 3 };
const BATTERY = { d: 14.5, h: 50.5 };
const COIN = { d: 24.26, t: 1.75 };
const RULER = { l: 150, w: 25, t: 1 };

const n = (v: number) => formatNumber(v, 1);

export const REFERENCE_SPECS: Record<ReferenceKind, ReferenceSpec> = {
  card: { kind: 'card', name: 'Credit card', size: [CARD.w, CARD.h, CARD.t], description: `${n(CARD.w)} x ${n(CARD.h)} x ${n(CARD.t)} mm` },
  battery: { kind: 'battery', name: 'AA battery', size: [BATTERY.d, BATTERY.d, BATTERY.h], description: `${n(BATTERY.d)} mm diameter x ${n(BATTERY.h)} mm` },
  coin: { kind: 'coin', name: 'Coin', size: [COIN.d, COIN.d, COIN.t], description: `${n(COIN.d)} mm diameter x ${n(COIN.t)} mm` },
  ruler: { kind: 'ruler', name: 'Ruler', size: [RULER.l, RULER.w, RULER.t], description: `${n(RULER.l)} x ${n(RULER.w)} x ${n(RULER.t)} mm` },
};

export const REFERENCE_KINDS: readonly ReferenceKind[] = ['card', 'battery', 'coin', 'ruler'];

/** Radial segments of round objects: enough that rim vertices are well under a millimetre apart. */
export const ROUND_SEGMENTS = 96;

export interface ReferenceColors {
  body: THREE.Color;
  edge: THREE.Color;
  ticks: THREE.Color;
}

export interface BuiltReference {
  root: THREE.Group;
  /** The solid body, for picking and dragging. */
  body: THREE.Mesh;
  /** Ruler numbers: the value and its local position on the ruler's top face. */
  numbers: { value: number; local: THREE.Vector3 }[];
}

function standingCylinder(radius: number, height: number): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(radius, radius, height, ROUND_SEGMENTS, 1, false);
  g.rotateX(Math.PI / 2);
  g.translate(0, 0, height / 2);
  return g;
}

function roundedCard(): THREE.BufferGeometry {
  const { w, h, t, r } = CARD;
  const x0 = -w / 2;
  const y0 = -h / 2;
  const shape = new THREE.Shape();
  shape.moveTo(x0 + r, y0);
  shape.lineTo(x0 + w - r, y0);
  shape.absarc(x0 + w - r, y0 + r, r, -Math.PI / 2, 0, false);
  shape.lineTo(x0 + w, y0 + h - r);
  shape.absarc(x0 + w - r, y0 + h - r, r, 0, Math.PI / 2, false);
  shape.lineTo(x0 + r, y0 + h);
  shape.absarc(x0 + r, y0 + h - r, r, Math.PI / 2, Math.PI, false);
  shape.lineTo(x0, y0 + r);
  shape.absarc(x0 + r, y0 + r, r, Math.PI, (3 * Math.PI) / 2, false);
  return new THREE.ExtrudeGeometry(shape, { depth: t, bevelEnabled: false, curveSegments: 8 });
}

function rulerTicks(): { positions: number[]; numbers: { value: number; local: THREE.Vector3 }[] } {
  const { l, w, t } = RULER;
  const positions: number[] = [];
  const numbers: { value: number; local: THREE.Vector3 }[] = [];
  // Ticks start at the ruler's +Y edge; the scale runs from 0 at -X to 150 at +X.
  const edge = w / 2;
  for (let mm = 0; mm <= l; mm++) {
    const x = -l / 2 + mm;
    const len = mm % 10 === 0 ? 8 : mm % 5 === 0 ? 5.5 : 3.5;
    positions.push(x, edge, t, x, edge - len, t);
    if (mm % 10 === 0) numbers.push({ value: mm, local: new THREE.Vector3(x, edge - 13, t) });
  }
  return { positions, numbers };
}

/** Builds a reference object: body, outline edges and (for the ruler) tick marks. */
export function buildReference(kind: ReferenceKind, colors: ReferenceColors): BuiltReference {
  let geometry: THREE.BufferGeometry;
  switch (kind) {
    case 'card':
      geometry = roundedCard();
      break;
    case 'battery':
      geometry = standingCylinder(BATTERY.d / 2, BATTERY.h);
      break;
    case 'coin':
      geometry = standingCylinder(COIN.d / 2, COIN.t);
      break;
    case 'ruler':
      geometry = new THREE.BoxGeometry(RULER.l, RULER.w, RULER.t);
      geometry.translate(0, 0, RULER.t / 2);
      break;
  }
  geometry.computeBoundingBox();
  const root = new THREE.Group();
  root.name = `pv-reference-${kind}`;
  const body = new THREE.Mesh(
    geometry,
    // Pushed back a little in depth so that tick marks and edges on its faces always draw on top.
    new THREE.MeshLambertMaterial({ color: colors.body, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }),
  );
  body.name = 'body';
  root.add(body);
  const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geometry, 30), new THREE.LineBasicMaterial({ color: colors.edge }));
  edges.name = 'edges';
  root.add(edges);
  let numbers: BuiltReference['numbers'] = [];
  if (kind === 'ruler') {
    const ticks = rulerTicks();
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(ticks.positions, 3));
    const lines = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: colors.ticks }));
    lines.name = 'ticks';
    root.add(lines);
    numbers = ticks.numbers;
  }
  return { root, body, numbers };
}
