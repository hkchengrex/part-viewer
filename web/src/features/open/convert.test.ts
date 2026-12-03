import { describe, expect, it } from 'vitest';
import { parseGlb } from '@shared/glb';
import { meshModelId } from '@shared/identity';
import { sha256Hex } from '@shared/hash';
import { validateModelFiles } from '../../../../scripts/validate-model';
import {
  DEFAULT_IMPORT_SETTINGS,
  UNIT_FACTORS,
  buildMeshModel,
  commonDefaults,
  convertBox,
  convertPoint,
  convertPositions,
  declaresPlacements,
  defaultsFor,
  fileConversion,
  partIds,
  previewBox,
  sideBySidePlacements,
} from './convert';
import type { SourceFile, SourcePart } from './convert';

function boxPart(idText: string, min: [number, number, number], max: [number, number, number]): SourcePart {
  const [x0, y0, z0] = min;
  const [x1, y1, z1] = max;
  return {
    idText,
    label: `${idText}.stl`,
    positions: new Float32Array([x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y1, z0, x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1]),
    indices: new Uint32Array([0, 3, 2, 0, 2, 1, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 2, 3, 7, 2, 7, 6, 1, 2, 6, 1, 6, 5, 3, 0, 4, 3, 4, 7]),
  };
}

function stlFile(name: string, min: [number, number, number], max: [number, number, number]): SourceFile {
  return { name, format: 'stl', ownGlb: false, parts: [boxPart(name.replace(/\.stl$/, ''), min, max)] };
}

describe('units and axes', () => {
  it('has the unit factors to millimetres', () => {
    expect(UNIT_FACTORS).toEqual({ mm: 1, cm: 10, m: 1000, inch: 25.4 });
  });

  it('rotates Y up to Z up: (1, 2, 3) becomes (1, -3, 2)', () => {
    expect(convertPoint([1, 2, 3], 1, 'y')).toEqual([1, -3, 2]);
    expect(Array.from(convertPositions(new Float32Array([1, 2, 3]), 1, 'y'))).toEqual([1, -3, 2]);
    expect(convertPoint([1, 2, 3], 1, 'z')).toEqual([1, 2, 3]);
  });

  it('scales and rotates boxes exactly', () => {
    const b = convertBox({ min: [0, 0, 0], max: [0.02, 0.05, 0.01] }, 1000, 'y');
    [...b.min, ...b.max].forEach((v, i) => expect(v).toBeCloseTo([0, -10, 0, 20, 0, 50][i], 9));
    expect(convertBox({ min: [0, 0, 0], max: [20, 10, 5] }, 25.4, 'z')).toEqual({ min: [0, 0, 0], max: [508, 254, 127] });
  });

  it('applies the defaults table', () => {
    expect(defaultsFor({ format: 'stl', ownGlb: false })).toEqual({ units: 'mm', up: 'z' });
    expect(defaultsFor({ format: 'obj', ownGlb: false })).toEqual({ units: 'mm', up: 'z' });
    expect(defaultsFor({ format: 'glb', ownGlb: true })).toEqual({ units: 'mm', up: 'z' });
    expect(defaultsFor({ format: 'glb', ownGlb: false })).toEqual({ units: 'm', up: 'y' });
  });

  it('settings override the per-file defaults; null keeps them', () => {
    const glb = { format: 'glb' as const, ownGlb: false };
    expect(fileConversion(glb, DEFAULT_IMPORT_SETTINGS)).toEqual({ scale: 1000, up: 'y' });
    expect(fileConversion(glb, { units: 'mm', up: 'z', arrange: true })).toEqual({ scale: 1, up: 'z' });
    expect(commonDefaults([{ format: 'stl', ownGlb: false }, glb])).toEqual({ units: null, up: null });
    expect(commonDefaults([{ format: 'stl', ownGlb: false }, { format: 'glb', ownGlb: true }])).toEqual({ units: 'mm', up: 'z' });
  });
});

describe('part ids', () => {
  it('slugifies file stems and makes them unique', () => {
    const files = [
      { parts: [{ idText: 'Front Cover' }, { idText: 'front-cover' }] },
      { parts: [{ idText: '___' }, { idText: '' }] },
      { parts: [{ idText: 'x', fixedId: 'Pin_A' }, { idText: 'y', fixedId: 'Pin_A' }] },
    ] as unknown as SourceFile[];
    expect(partIds(files)).toEqual(['front-cover', 'front-cover-2', 'part', 'part-2', 'Pin_A', 'Pin_A-2']);
  });
});

describe('side by side', () => {
  it('places parts in a row along +X, 10 mm apart, resting on z = 0', () => {
    const p = sideBySidePlacements([
      { id: 'a', bbox: { min: [0, 0, 0], max: [20, 10, 5] } },
      { id: 'b', bbox: { min: [-5, -5, -5], max: [5, 5, 5] } },
      { id: 'c', bbox: { min: [100, 3, 7], max: [101, 4, 8] } },
    ]);
    expect(p).toEqual({
      a: { translate: [0, 0, 0] },
      b: { translate: [35, 5, 5] },
      c: { translate: [-50, -3, -7] },
    });
  });

  it('adds placements to a multi-part set without placements, never moving vertices', () => {
    const files = [stlFile('box.stl', [0, 0, 0], [20, 10, 5]), stlFile('cube.stl', [-5, -5, -5], [5, 5, 5])];
    const built = buildMeshModel(files, null, DEFAULT_IMPORT_SETTINGS);
    expect(Object.keys(built.model.assembly!.placements!)).toEqual(['box', 'cube']);
    expect(built.model.parts[1].bbox).toEqual({ min: [-5, -5, -5], max: [5, 5, 5] });
    expect(previewBox(files, null, DEFAULT_IMPORT_SETTINGS)).toEqual({ min: [0, 0, 0], max: [40, 10, 10] });
    // An assembly file without placements keeps its content and gets the layout too.
    const withSteps = buildMeshModel(files, { name: 'a.assembly.json', data: { schema_version: 1, steps: [{ title: 'S', parts: ['cube'] }] } }, DEFAULT_IMPORT_SETTINGS);
    expect(withSteps.assembly!.steps).toHaveLength(1);
    expect(Object.keys(withSteps.assembly!.placements!)).toHaveLength(2);
  });

  it('adds none when the assembly file declares placements, or for one part, or when switched off', () => {
    const files = [stlFile('box.stl', [0, 0, 0], [20, 10, 5]), stlFile('cube.stl', [-5, -5, -5], [5, 5, 5])];
    const data = { schema_version: 1, placements: { cube: { translate: [30, 0, 5] } } };
    expect(declaresPlacements(data)).toBe(true);
    expect(declaresPlacements({ schema_version: 1, placements: {} })).toBe(false);
    const built = buildMeshModel(files, { name: 'x.assembly.json', data }, DEFAULT_IMPORT_SETTINGS);
    expect(built.assembly!.placements).toEqual({ cube: { translate: [30, 0, 5] } });
    expect(buildMeshModel([files[0]], null, DEFAULT_IMPORT_SETTINGS).assembly).toBeNull();
    expect(buildMeshModel(files, null, { ...DEFAULT_IMPORT_SETTINGS, arrange: false }).assembly).toBeNull();
  });
});

describe('buildMeshModel', () => {
  it('writes a model and GLB that pass the model checks, with the identity rules', () => {
    const files = [stlFile('box.stl', [0, 0, 0], [20, 10, 5]), stlFile('cube.stl', [-5, -5, -5], [5, 5, 5])];
    const { model, glb } = buildMeshModel(files, null, { units: 'inch', up: null, arrange: true });
    expect(validateModelFiles({ ...model, assembly: null }, glb)).toEqual([]);
    expect(model.kind).toBe('mesh');
    expect(model.exporter_version).toBe(0);
    expect(model.title).toBe('box +1');
    expect(model.fingerprint).toBe(sha256Hex(glb));
    expect(model.id).toBe(meshModelId('box +1', glb));
    expect(model.parts[0].bbox.max).toEqual([508, 254, 127]);
    expect(parseGlb(glb).parts.map((p) => p.id)).toEqual(['box', 'cube']);
  });

  it('reports assembly warnings with the prefix and ignores a file with schema errors', () => {
    const files = [stlFile('box.stl', [0, 0, 0], [20, 10, 5])];
    const unknownPart = buildMeshModel(files, { name: 'a.assembly.json', data: { schema_version: 1, hidden_parts: ['nope'] } }, DEFAULT_IMPORT_SETTINGS);
    expect(unknownPart.model.warnings).toEqual(['assembly: Unknown part "nope" in hidden_parts; ignored.']);
    const broken = buildMeshModel(files, { name: 'b.assembly.json', data: { schema_version: 1, steps: 'x' } }, DEFAULT_IMPORT_SETTINGS);
    expect(broken.assembly).toBeNull();
    expect(broken.model.warnings[0]).toMatch(/^assembly: The assembly file b\.assembly\.json was ignored/);
  });
});
