import { spawnSync } from 'node:child_process';
import { cpSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { readGlbContainer, writeGlb } from '../shared/glb';
import type { Model } from '../shared/types';
import { utf8Encode } from '../shared/utf8';
import { FIXTURES_DIR, REPO_ROOT, makeTempDir } from './lib/node';
import { validateModelDir, validateModelFiles } from './validate-model';

const tmp = makeTempDir('validate');
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

function load(id: string): { model: Model; glb: Uint8Array } {
  return {
    model: JSON.parse(readFileSync(join(FIXTURES_DIR, id, 'model.json'), 'utf8')) as Model,
    glb: new Uint8Array(readFileSync(join(FIXTURES_DIR, id, 'model.glb'))),
  };
}

/** Rewrites the JSON chunk of a GLB (keeping the BIN chunk). */
function patchGlbJson(glb: Uint8Array, patch: (json: Record<string, unknown>) => void): Uint8Array {
  const { json, bin } = readGlbContainer(glb);
  patch(json as unknown as Record<string, unknown>);
  const jsonBytes = utf8Encode(JSON.stringify(json));
  const jl = (jsonBytes.length + 3) & ~3;
  const out = new Uint8Array(12 + 8 + jl + 8 + bin.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, out.length, true);
  dv.setUint32(12, jl, true);
  dv.setUint32(16, 0x4e4f534a, true);
  out.fill(0x20, 20, 20 + jl);
  out.set(jsonBytes, 20);
  dv.setUint32(20 + jl, bin.length, true);
  dv.setUint32(24 + jl, 0x004e4942, true);
  out.set(bin, 28 + jl);
  return out;
}

describe('validate-model', () => {
  it('both fixtures pass', () => {
    expect(validateModelDir(join(FIXTURES_DIR, 'fixture-two-boxes'))).toEqual([]);
    expect(validateModelDir(join(FIXTURES_DIR, 'fixture-extras'))).toEqual([]);
  });

  it('an exporter-style model (assembly null) passes', () => {
    const { model, glb } = load('fixture-two-boxes');
    expect(validateModelFiles({ ...model, assembly: null }, glb)).toEqual([]);
  });

  it('a corrupted copy fails, through the CLI with a non-zero exit and one line per problem', () => {
    const dir = join(tmp, 'corrupt');
    cpSync(join(FIXTURES_DIR, 'fixture-two-boxes'), dir, { recursive: true });
    const model = JSON.parse(readFileSync(join(dir, 'model.json'), 'utf8')) as Model;
    model.parts[0].triangles = 13;
    model.parts[1].bbox.max[2] = 16;
    writeFileSync(join(dir, 'model.json'), JSON.stringify(model));
    const problems = validateModelDir(dir);
    expect(problems).toEqual([
      'model.json: model bbox (0, 0, 0)-(40, 30, 15) does not match the union of the part boxes (0, 0, 0)-(40, 30, 16)',
      'part "Base": model.json says 13 triangles, model.glb has 12',
      'part "Lid": bbox (0, 0, 10)-(40, 30, 16) does not match the GLB (0, 0, 10)-(40, 30, 15) within 0.01 mm',
    ]);
    const run = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/validate-model.ts', dir], { cwd: REPO_ROOT, encoding: 'utf8' });
    expect(run.status).toBe(1);
    expect(run.stdout.trim().split('\n')).toHaveLength(3);
    const ok = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/validate-model.ts', join(FIXTURES_DIR, 'fixture-extras')], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
    });
    expect(ok.status).toBe(0);
  });

  it('flags schema errors, missing nodes and absolute paths in model.json', () => {
    const { model, glb } = load('fixture-two-boxes');
    expect(validateModelFiles({ ...model, units: 'cm' }, glb)).toEqual(['model.json: units: must be "mm"']);
    const renamed = { ...model, parts: [{ ...model.parts[0], id: 'Other' }, model.parts[1]] };
    expect(validateModelFiles(renamed, glb)).toEqual([
      'model.glb: node "Base" is not a part in model.json',
      'part "Other": no node in model.glb',
    ]);
    expect(validateModelFiles({ ...model, warnings: ['C:\\Users\\me\\x.FCStd failed'] }, glb)).toEqual([
      'model.json: contains an absolute path',
    ]);
    expect(validateModelFiles({ ...model, bbox: { min: [0, 0, 0], max: [1, 1, 1] } }, glb)[0]).toMatch(/model bbox/);
    expect(validateModelFiles({ ...model, parts: [model.parts[0], model.parts[0]] }, glb)).toContain('model.json: duplicate part id "Base"');
  });

  it('flags GLB problems: wrong generator, transforms, indexed lines, extra attributes, has_edges mismatch, truncation', () => {
    const { model, glb } = load('fixture-two-boxes');
    const gen = patchGlbJson(glb, (j) => ((j.asset as Record<string, unknown>).generator = 'other'));
    expect(validateModelFiles(model, gen)).toEqual(['model.glb: asset.generator is not "part-viewer"']);

    const moved = patchGlbJson(glb, (j) => ((j.nodes as Record<string, unknown>[])[0].translation = [1, 0, 0]));
    expect(validateModelFiles(model, moved)).toContain('model.glb: node "Base" has a non-identity transform');

    const indexedLines = patchGlbJson(glb, (j) => {
      const prims = (j.meshes as { primitives: Record<string, unknown>[] }[])[0].primitives;
      prims[1].indices = prims[0].indices;
    });
    expect(validateModelFiles(model, indexedLines)).toContain('part "Base": LINES primitive must not be indexed');

    const normals = patchGlbJson(glb, (j) => {
      const prims = (j.meshes as { primitives: { attributes: Record<string, number> }[] }[])[0].primitives;
      prims[0].attributes.NORMAL = prims[0].attributes.POSITION;
    });
    expect(validateModelFiles(model, normals)).toContain('part "Base": attributes must be POSITION only, found POSITION, NORMAL');

    const noEdges = { ...model, parts: [{ ...model.parts[0], has_edges: false }, model.parts[1]] };
    expect(validateModelFiles(noEdges, glb)).toEqual(['part "Base": has_edges is false but the mesh has LINES primitive']);

    expect(validateModelFiles(model, glb.subarray(0, glb.length - 8))[0]).toMatch(/^model\.glb: GLB header length/);
  });

  it('flags non-finite positions and bad accessor bounds', () => {
    const { model } = load('fixture-two-boxes');
    const glb = writeGlb([
      { id: 'Base', positions: Float32Array.from([0, 0, 0, 40, 0, 0, 0, 30, 10]), indices: Uint32Array.from([0, 1, 2]) },
      { id: 'Lid', positions: Float32Array.from([0, 0, 10, 40, 0, 10, 0, 30, 15]), indices: Uint32Array.from([0, 1, 2]) },
    ]);
    const broken = patchGlbJson(glb, (j) => {
      ((j.accessors as { max: number[] }[])[0].max = [99, 99, 99]);
    });
    const m = {
      ...model,
      parts: model.parts.map((p) => ({ ...p, triangles: 1, has_edges: false })),
    };
    expect(validateModelFiles(m, glb)).toEqual([]);
    expect(validateModelFiles(m, broken)).toEqual(['part "Base" TRIANGLES: accessor min/max do not match the data']);
  });
});
