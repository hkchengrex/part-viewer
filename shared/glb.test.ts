import { describe, expect, it } from 'vitest';
import { GLB_GENERATOR, GlbError, parseGlb, positionBounds, readGlbContainer, writeGlb } from './glb';
import type { GlbPart } from './glb';

function triangle(id: string, z = 0, withEdges = true): GlbPart {
  const positions = Float32Array.from([0, 0, z, 10, 0, z, 0, 5, z]);
  const part: GlbPart = { id, positions, indices: Uint32Array.from([0, 1, 2]) };
  if (withEdges) part.edges = Float32Array.from([0, 0, z, 10, 0, z, 10, 0, z, 0, 5, z]);
  return part;
}

describe('GLB', () => {
  it('writes the contract layout: generator, one node per part, TRIANGLES + non-indexed LINES', () => {
    const bytes = writeGlb([triangle('A'), triangle('B', 3, false)]);
    expect(bytes.length % 4).toBe(0);
    const { json, bin } = readGlbContainer(bytes);
    expect(json.asset).toEqual({ version: '2.0', generator: GLB_GENERATOR });
    expect(json.scenes).toEqual([{ nodes: [0, 1] }]);
    expect(json.nodes).toEqual([
      { name: 'A', mesh: 0 },
      { name: 'B', mesh: 1 },
    ]);
    const a = json.meshes![0].primitives;
    expect(a).toHaveLength(2);
    expect(a[0].mode).toBe(4);
    expect(Object.keys(a[0].attributes)).toEqual(['POSITION']);
    expect(a[0].indices).toBeDefined();
    expect(a[1].mode).toBe(1);
    expect(a[1].indices).toBeUndefined();
    expect(json.meshes![1].primitives).toHaveLength(1);
    const posAcc = json.accessors![a[0].attributes.POSITION];
    expect(posAcc).toMatchObject({ componentType: 5126, type: 'VEC3', count: 3, min: [0, 0, 0], max: [10, 5, 0] });
    expect(json.accessors![a[0].indices!]).toMatchObject({ componentType: 5125, type: 'SCALAR', count: 3 });
    expect(bin.length).toBeGreaterThan(0);
  });

  it('round-trips typed arrays through parseGlb', () => {
    const parts = [triangle('Lid'), triangle('Base', 7, false)];
    const parsed = parseGlb(writeGlb(parts));
    expect(parsed.generator).toBe('part-viewer');
    expect(parsed.parts.map((p) => p.id)).toEqual(['Lid', 'Base']);
    expect([...parsed.parts[0].positions]).toEqual([...parts[0].positions]);
    expect([...parsed.parts[0].indices]).toEqual([0, 1, 2]);
    expect([...parsed.parts[0].edges!]).toEqual([...parts[0].edges!]);
    expect(parsed.parts[1].edges).toBeUndefined();
    expect([...parsed.parts[1].positions]).toEqual([...parts[1].positions]);
  });

  it('accepts an ArrayBuffer and is deterministic', () => {
    const a = writeGlb([triangle('A')]);
    const b = writeGlb([triangle('A')]);
    expect(a).toEqual(b);
    const copy = a.slice().buffer;
    expect(parseGlb(copy).parts[0].id).toBe('A');
  });

  it('reads a Node Buffer that is a view at a byte offset', () => {
    const bytes = writeGlb([triangle('A', 2)]);
    const padded = Buffer.concat([Buffer.from([1, 2, 3, 4, 5, 6, 7]), Buffer.from(bytes)]);
    const view = padded.subarray(7); // Buffer.slice/subarray share memory: byteOffset is 7
    expect(view.byteOffset % 4).not.toBe(0);
    const parsed = parseGlb(view);
    expect([...parsed.parts[0].positions]).toEqual([0, 0, 2, 10, 0, 2, 0, 5, 2]);
    expect([...parsed.parts[0].indices]).toEqual([0, 1, 2]);
  });

  it('refuses bad input when writing', () => {
    expect(() => writeGlb([])).toThrow(GlbError);
    expect(() => writeGlb([{ id: 'x', positions: Float32Array.from([0, 0, 0]), indices: Uint32Array.from([0, 0, 1]) }])).toThrow(/out of range/);
    expect(() => writeGlb([{ id: 'x', positions: Float32Array.from([NaN, 0, 0, 1, 0, 0, 0, 1, 0]), indices: Uint32Array.from([0, 1, 2]) }])).toThrow(/Non-finite/);
    expect(() => writeGlb([{ ...triangle('x'), edges: Float32Array.from([0, 0, 0]) }])).toThrow(/pairs/);
  });

  it('refuses malformed files when reading', () => {
    const good = writeGlb([triangle('A')]);
    expect(() => readGlbContainer(new Uint8Array(4))).toThrow(GlbError);
    const badMagic = good.slice();
    badMagic[0] = 0;
    expect(() => readGlbContainer(badMagic)).toThrow(/magic/);
    expect(() => readGlbContainer(good.subarray(0, good.length - 4))).toThrow(/length/);
  });

  it('positionBounds', () => {
    expect(positionBounds(Float32Array.from([1, 2, 3, -1, 5, 0]))).toEqual({ min: [-1, 2, 0], max: [1, 5, 3] });
    expect(positionBounds(new Float32Array(0))).toBeNull();
  });
});
