// Deterministic generator of the committed fixtures (contracts section 12):
//   fixtures/fixture-two-boxes/, fixtures/fixture-extras/, fixtures/index.json
// Run with `npm run make-fixtures`. All boxes are axis-aligned; "at (x, y, z)" is the minimum corner.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { writeGlb } from '../shared/glb';
import type { GlbPart } from '../shared/glb';
import { sha256Hex } from '../shared/hash';
import type { Assembly, BBox, Model, ModelListEntry, Vec3 } from '../shared/types';
import { FIXTURES_DIR, isMainModule } from './lib/node';

export interface BoxSpec {
  id: string;
  label: string;
  at: Vec3;
  size: Vec3;
}

export interface FixtureSpec {
  id: string;
  title: string;
  boxes: BoxSpec[];
  assembly: Assembly;
}

export const FIXTURE_EXPORTER_VERSION = 1;

export const TWO_BOXES: FixtureSpec = {
  id: 'fixture-two-boxes',
  title: 'fixture two boxes',
  boxes: [
    { id: 'Base', label: 'Base', at: [0, 0, 0], size: [40, 30, 10] },
    { id: 'Lid', label: 'Lid', at: [0, 0, 10], size: [40, 30, 5] },
  ],
  assembly: {
    schema_version: 1,
    explode: {
      Lid: { direction: [0, 0, 1], distance: 25 },
    },
    steps: [
      {
        title: 'Place the base',
        note: 'The base rises into place from below.',
        parts: ['Base'],
        approach: { direction: [0, 0, -1], distance: 20 },
      },
      {
        title: 'Put the lid on',
        parts: ['Lid'],
        approach: { direction: [0, 0, 1], distance: 30 },
      },
    ],
    states: [{ id: 'open', label: 'Lid open', poses: { Lid: { translate: [0, 40, 0] } } }],
  },
};

export const EXTRAS: FixtureSpec = {
  id: 'fixture-extras',
  title: 'fixture extras',
  boxes: [
    { id: 'Body', label: 'Body', at: [0, 0, 0], size: [30, 30, 10] },
    { id: 'Peg', label: 'Peg', at: [0, 40, 0], size: [10, 10, 10] },
    { id: 'Pad', label: 'Pad', at: [45, 0, 0], size: [20, 20, 2] },
    { id: 'Coupon', label: 'Coupon', at: [45, 30, 0], size: [20, 20, 2] },
  ],
  assembly: {
    schema_version: 1,
    reference_parts: ['Pad'],
    hidden_parts: ['Coupon'],
    placements: {
      Peg: { translate: [30, 0, 0] },
    },
  },
};

export const FIXTURES: readonly FixtureSpec[] = [TWO_BOXES, EXTRAS];

/** An axis-aligned box: 8 vertices, 12 outward-facing triangles, 12 edge segments. */
export function boxGeometry(at: Vec3, size: Vec3): GlbPart & { edges: Float32Array } {
  const positions = new Float32Array(24);
  for (let k = 0; k < 2; k++) {
    for (let j = 0; j < 2; j++) {
      for (let i = 0; i < 2; i++) {
        const v = i + 2 * j + 4 * k;
        positions[v * 3] = at[0] + i * size[0];
        positions[v * 3 + 1] = at[1] + j * size[1];
        positions[v * 3 + 2] = at[2] + k * size[2];
      }
    }
  }
  // Counter-clockwise seen from outside.
  const indices = Uint32Array.from([
    0, 2, 3, 0, 3, 1, // z min
    4, 5, 7, 4, 7, 6, // z max
    0, 1, 5, 0, 5, 4, // y min
    2, 6, 7, 2, 7, 3, // y max
    0, 4, 6, 0, 6, 2, // x min
    1, 3, 7, 1, 7, 5, // x max
  ]);
  const pairs = [0, 1, 2, 3, 4, 5, 6, 7, 0, 2, 1, 3, 4, 6, 5, 7, 0, 4, 1, 5, 2, 6, 3, 7];
  const edges = new Float32Array(pairs.length * 3);
  pairs.forEach((v, n) => edges.set(positions.subarray(v * 3, v * 3 + 3), n * 3));
  return { id: '', positions, indices, edges };
}

function boxBBox(b: BoxSpec): BBox {
  return { min: [...b.at] as Vec3, max: [b.at[0] + b.size[0], b.at[1] + b.size[1], b.at[2] + b.size[2]] };
}

/** Builds the model.json document and GLB bytes of a fixture. */
export function buildFixture(spec: FixtureSpec): { model: Model; glb: Uint8Array } {
  const glb = writeGlb(spec.boxes.map((b) => ({ ...boxGeometry(b.at, b.size), id: b.id })));
  const boxes = spec.boxes.map(boxBBox);
  const model: Model = {
    schema_version: 1,
    id: spec.id,
    title: spec.title,
    kind: 'cad',
    units: 'mm',
    glb: 'model.glb',
    fingerprint: sha256Hex(glb),
    exporter_version: FIXTURE_EXPORTER_VERSION,
    bbox: {
      min: [0, 1, 2].map((k) => Math.min(...boxes.map((b) => b.min[k]))) as Vec3,
      max: [0, 1, 2].map((k) => Math.max(...boxes.map((b) => b.max[k]))) as Vec3,
    },
    parts: spec.boxes.map((b, i) => ({ id: b.id, label: b.label, bbox: boxes[i], triangles: 12, has_edges: true })),
    assembly: spec.assembly,
    warnings: [],
  };
  return { model, glb };
}

export function fixtureIndex(): ModelListEntry[] {
  return FIXTURES.map((f) => ({ id: f.id, title: f.title, kind: 'cad', origin: 'fixture', opened_at: null }));
}

/** Serialises JSON the way every committed fixture file is written. */
export function stableJson(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

export function writeFixtures(outDir: string = FIXTURES_DIR): string[] {
  const written: string[] = [];
  for (const spec of FIXTURES) {
    const { model, glb } = buildFixture(spec);
    const dir = join(outDir, spec.id);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'model.json'), stableJson(model));
    writeFileSync(join(dir, 'model.glb'), glb);
    written.push(`${spec.id}/model.json`, `${spec.id}/model.glb`);
  }
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, 'index.json'), stableJson(fixtureIndex()));
  written.push('index.json');
  return written;
}

if (isMainModule(import.meta.url)) {
  for (const f of writeFixtures()) console.log(`wrote fixtures/${f}`);
}
