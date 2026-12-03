import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { positionBounds } from '@shared/glb';
import { DEFAULT_IMPORT_SETTINGS, buildMeshModel } from './convert';
import {
  MAX_FILE_BYTES,
  MAX_TRIANGLES,
  MeshReadError,
  checkFileSizes,
  checkTriangleCount,
  isOwnGlb,
  mergeVertices,
  readMeshFile,
} from './meshImport';

const assets = join(dirname(fileURLToPath(import.meta.url)), '../../../e2e/assets');
const asset = (name: string) => new Uint8Array(readFileSync(join(assets, name)));

describe('reading mesh files', () => {
  it('reads a binary STL as one part with merged vertices', async () => {
    const f = await readMeshFile('box.stl', asset('box.stl'));
    expect(f.format).toBe('stl');
    expect(f.parts).toHaveLength(1);
    expect(f.parts[0].idText).toBe('box');
    expect(f.parts[0].positions.length / 3).toBe(8);
    expect(f.parts[0].indices.length / 3).toBe(12);
    expect(positionBounds(f.parts[0].positions)).toEqual({ min: [0, 0, 0], max: [20, 10, 5] });
  });

  it('reads an ASCII STL', async () => {
    const f = await readMeshFile('cube.stl', asset('cube.stl'));
    expect(f.parts[0].positions.length / 3).toBe(8);
    expect(positionBounds(f.parts[0].positions)).toEqual({ min: [-5, -5, -5], max: [5, 5, 5] });
  });

  it('reads an OBJ with two groups as two parts', async () => {
    const f = await readMeshFile('two-groups.obj', asset('two-groups.obj'));
    expect(f.parts.map((p) => p.label)).toEqual(['base plate', 'post']);
    const built = buildMeshModel([f], null, DEFAULT_IMPORT_SETTINGS);
    expect(built.model.parts.map((p) => p.id)).toEqual(['base-plate', 'post']);
  });

  it('reads a GLB from another tool: node transform baked in, metres and Y up by default', async () => {
    const bytes = asset('y-up-metres.glb');
    expect(isOwnGlb(bytes)).toBe(false);
    const f = await readMeshFile('y-up-metres.glb', bytes);
    expect(f.ownGlb).toBe(false);
    const b = positionBounds(f.parts[0].positions)!;
    expect(b.min[0]).toBeCloseTo(0.01, 6);
    expect(b.max[0]).toBeCloseTo(0.03, 6);
    const { model } = buildMeshModel([f], null, DEFAULT_IMPORT_SETTINGS);
    const box = model.parts[0].bbox;
    expect(box.max[0] - box.min[0]).toBeCloseTo(20, 3);
    expect(box.max[1] - box.min[1]).toBeCloseTo(10, 3);
    expect(box.max[2] - box.min[2]).toBeCloseTo(50, 3);
  });

  it("recognises this viewer's own GLB and keeps its part ids and edges", async () => {
    const bytes = asset('own-part-viewer.glb');
    expect(isOwnGlb(bytes)).toBe(true);
    const f = await readMeshFile('own-part-viewer.glb', bytes);
    expect(f.ownGlb).toBe(true);
    const { model } = buildMeshModel([f], null, DEFAULT_IMPORT_SETTINGS);
    expect(model.parts.map((p) => p.id)).toEqual(['Bracket', 'Pin_A']);
    expect(model.parts.map((p) => p.has_edges)).toEqual([true, false]);
    expect(model.parts[1].bbox).toEqual({ min: [5, 2, 12], max: [9, 6, 32] });
  });

  it('refuses empty, damaged and unknown files with a message', async () => {
    await expect(readMeshFile('empty.stl', asset('empty.stl'))).rejects.toThrow(/empty\.stl is empty/);
    await expect(readMeshFile('corrupt.stl', asset('corrupt.stl'))).rejects.toThrow(/corrupt\.stl could not be read as an STL file/);
    await expect(readMeshFile('x.stl', new TextEncoder().encode('solid x\nendsolid x\n'))).rejects.toThrow(/contains no triangles/);
    await expect(readMeshFile('bad.glb', new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]))).rejects.toBeInstanceOf(MeshReadError);
  });
});

describe('merging vertices', () => {
  it('shares identical corners, treating -0 as 0', () => {
    const soup = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, -0, 0, 0, 0, 1, 0, 1, 1, 0]);
    const { positions, indices } = mergeVertices(soup);
    expect(positions.length / 3).toBe(4);
    expect(Array.from(indices)).toEqual([0, 1, 2, 0, 2, 3]);
  });
});

describe('limits', () => {
  it('refuses files over 200 MB', () => {
    expect(checkFileSizes([{ name: 'a.stl', size: MAX_FILE_BYTES }])).toBeNull();
    expect(checkFileSizes([{ name: 'a.stl', size: 1 }, { name: 'big.stl', size: MAX_FILE_BYTES + 1 }])).toMatch(/^big\.stl is larger than 200 MB/);
  });

  it('refuses meshes over 5 million triangles', () => {
    expect(checkTriangleCount(MAX_TRIANGLES)).toBeNull();
    expect(checkTriangleCount(6_200_000)).toMatch(/6\.2 million triangles\. At most 5 million/);
  });
});
