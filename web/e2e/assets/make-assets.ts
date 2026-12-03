// Generates the test assets of the opening-files feature (agent E). Run from the repository root:
//   npx tsx web/e2e/assets/make-assets.ts
// Everything is written next to this script. Nothing is downloaded.

import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeGlb } from '../../../shared/glb';
import type { GlbPart } from '../../../shared/glb';

const here = dirname(fileURLToPath(import.meta.url));
type V3 = [number, number, number];

/** The 12 triangles of an axis-aligned box, outward winding, as corner triples. */
function boxTriangles(min: V3, max: V3): [V3, V3, V3][] {
  const [x0, y0, z0] = min;
  const [x1, y1, z1] = max;
  const c: V3[] = [
    [x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0],
    [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1],
  ];
  const quads = [
    [0, 3, 2, 1], // bottom
    [4, 5, 6, 7], // top
    [0, 1, 5, 4], // front
    [2, 3, 7, 6], // back
    [1, 2, 6, 5], // right
    [3, 0, 4, 7], // left
  ];
  const tris: [V3, V3, V3][] = [];
  for (const [a, b, cc, d] of quads) {
    tris.push([c[a], c[b], c[cc]]);
    tris.push([c[a], c[cc], c[d]]);
  }
  return tris;
}

function normalOf([a, b, c]: [V3, V3, V3]): V3 {
  const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const n: V3 = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const l = Math.hypot(...n) || 1;
  return [n[0] / l, n[1] / l, n[2] / l];
}

function binaryStl(tris: [V3, V3, V3][], claimedCount = tris.length): Buffer {
  const buf = Buffer.alloc(84 + tris.length * 50);
  buf.write('binary STL written by make-assets.ts', 0, 'ascii');
  buf.writeUInt32LE(claimedCount, 80);
  let p = 84;
  for (const t of tris) {
    for (const v of [normalOf(t), ...t]) {
      for (const k of v) {
        buf.writeFloatLE(k, p);
        p += 4;
      }
    }
    buf.writeUInt16LE(0, p);
    p += 2;
  }
  return buf;
}

function asciiStl(name: string, tris: [V3, V3, V3][]): string {
  const lines = [`solid ${name}`];
  for (const t of tris) {
    lines.push(`  facet normal ${normalOf(t).join(' ')}`, '    outer loop');
    for (const v of t) lines.push(`      vertex ${v.join(' ')}`);
    lines.push('    endloop', '  endfacet');
  }
  lines.push(`endsolid ${name}`, '');
  return lines.join('\n');
}

function objGroups(groups: { name: string; min: V3; max: V3 }[]): string {
  const lines = ['# OBJ with two groups, written by make-assets.ts'];
  let base = 1;
  for (const g of groups) {
    const [x0, y0, z0] = g.min;
    const [x1, y1, z1] = g.max;
    lines.push(`g ${g.name}`);
    for (const v of [
      [x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0],
      [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1],
    ]) lines.push(`v ${v.join(' ')}`);
    for (const f of [[1, 4, 3, 2], [5, 6, 7, 8], [1, 2, 6, 5], [3, 4, 8, 7], [2, 3, 7, 6], [4, 1, 5, 8]]) {
      lines.push(`f ${f.map((i) => i + base - 1).join(' ')}`);
    }
    base += 8;
  }
  return lines.join('\n') + '\n';
}

/** Indexed box geometry (8 corners, 12 triangles). */
function indexedBox(min: V3, max: V3): { positions: Float32Array; indices: Uint32Array } {
  const [x0, y0, z0] = min;
  const [x1, y1, z1] = max;
  const positions = new Float32Array([
    x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y1, z0,
    x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1,
  ]);
  const indices = new Uint32Array([
    0, 3, 2, 0, 2, 1, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 2, 3, 7, 2, 7, 6, 1, 2, 6, 1, 6, 5, 3, 0, 4, 3, 4, 7,
  ]);
  return { positions, indices };
}

/**
 * A GLB as other tools write it: Y up, metres, generator not `part-viewer`, one mesh node with a
 * translation (so the importer has to bake the node transform in).
 */
function foreignGlb(): Buffer {
  const { positions, indices } = indexedBox([0, 0, 0], [0.02, 0.05, 0.01]);
  const posBytes = Buffer.from(positions.buffer);
  const idxBytes = Buffer.from(indices.buffer);
  const json = {
    asset: { version: '2.0', generator: 'make-assets.ts test writer' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ name: 'Tall box', mesh: 0, translation: [0.01, 0, 0] }],
    meshes: [{ name: 'Tall box', primitives: [{ attributes: { POSITION: 0 }, indices: 1, mode: 4 }] }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 8, type: 'VEC3', min: [0, 0, 0], max: [0.02, 0.05, 0.01] },
      { bufferView: 1, componentType: 5125, count: indices.length, type: 'SCALAR' },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: posBytes.length, target: 34962 },
      { buffer: 0, byteOffset: posBytes.length, byteLength: idxBytes.length, target: 34963 },
    ],
    buffers: [{ byteLength: posBytes.length + idxBytes.length }],
  };
  let jsonBytes = Buffer.from(JSON.stringify(json), 'utf8');
  if (jsonBytes.length % 4) jsonBytes = Buffer.concat([jsonBytes, Buffer.alloc(4 - (jsonBytes.length % 4), 0x20)]);
  const bin = Buffer.concat([posBytes, idxBytes]);
  const header = Buffer.alloc(12);
  const total = 12 + 8 + jsonBytes.length + 8 + bin.length;
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(total, 8);
  const jh = Buffer.alloc(8);
  jh.writeUInt32LE(jsonBytes.length, 0);
  jh.writeUInt32LE(0x4e4f534a, 4);
  const bh = Buffer.alloc(8);
  bh.writeUInt32LE(bin.length, 0);
  bh.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([header, jh, jsonBytes, bh, bin]);
}

/** A GLB written by this viewer (shared/glb.ts): part ids that are not slugs, a LINES primitive on one part. */
function ownGlb(): Buffer {
  const bracket = indexedBox([0, 0, 0], [30, 8, 12]);
  const pin = indexedBox([5, 2, 12], [9, 6, 32]);
  const edges = new Float32Array([0, 0, 0, 30, 0, 0, 30, 0, 0, 30, 8, 0]);
  const parts: GlbPart[] = [
    { id: 'Bracket', ...bracket, edges },
    { id: 'Pin_A', ...pin },
  ];
  return Buffer.from(writeGlb(parts));
}

const json = (v: unknown) => JSON.stringify(v, null, 2) + '\n';

const files: Record<string, string | Buffer> = {
  // A binary STL of a 20 x 10 x 5 box, at the origin.
  'box.stl': binaryStl(boxTriangles([0, 0, 0], [20, 10, 5])),
  // An ASCII STL of a 10 mm cube centred on the origin (so a placement visibly moves it).
  'cube.stl': asciiStl('cube', boxTriangles([-5, -5, -5], [5, 5, 5])),
  // An OBJ with two groups.
  'two-groups.obj': objGroups([
    { name: 'base plate', min: [0, 0, 0], max: [30, 20, 4] },
    { name: 'post', min: [12, 7, 4], max: [18, 13, 24] },
  ]),
  'y-up-metres.glb': foreignGlb(),
  'own-part-viewer.glb': ownGlb(),
  // Matches the part ids of box.stl and cube.stl: one step and one placement.
  'boxes.assembly.json': json({
    schema_version: 1,
    placements: { cube: { translate: [30, 0, 5] } },
    steps: [{ title: 'Put the cube on', parts: ['cube'], approach: { direction: [0, 0, 1], distance: 20 } }],
  }),
  'empty.assembly.json': json({ schema_version: 1 }),
  // For applying to the fixture fixture-two-boxes on the API mock.
  'two-boxes-alt.assembly.json': json({
    schema_version: 1,
    reference_parts: ['Base'],
    steps: [{ title: 'Lid only', parts: ['Lid'], approach: { direction: [0, 1, 0], distance: 15 } }],
  }),
  // A schema error: steps must be an array.
  'broken.assembly.json': json({ schema_version: 1, steps: 'not a list' }),
  'unrelated.json': json({ name: 'not an assembly', version: 3, items: [1, 2, 3] }),
  'empty.stl': Buffer.alloc(0),
  // A binary STL whose header claims 100 triangles while the file holds 2.
  'corrupt.stl': binaryStl(boxTriangles([0, 0, 0], [1, 1, 1]).slice(0, 2), 100),
  'model.3mf': Buffer.from('PK\u0003\u0004 not a real 3MF archive; only its name matters\n', 'latin1'),
  // Stand-ins for CAD files: the browser never reads them, the API mock only hashes them.
  'part.FCStd': Buffer.from('PK\u0003\u0004 stand-in FCStd for tests: part\n', 'latin1'),
  'other.FCStd': Buffer.from('PK\u0003\u0004 stand-in FCStd for tests: other\n', 'latin1'),
};

for (const [name, data] of Object.entries(files)) writeFileSync(join(here, name), data);
console.log(`Wrote ${Object.keys(files).length} files to web/e2e/assets/`);
