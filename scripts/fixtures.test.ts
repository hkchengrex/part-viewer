// The committed fixtures match the generator, the schemas, the types and contracts section 12.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseGlb } from '../shared/glb';
import { sha256Hex } from '../shared/hash';
import { checkAssemblySchema, checkModelSchema } from '../shared/schemas';
import type { Assembly, Model, ModelListEntry } from '../shared/types';
import { validateAssembly } from '../shared/validateAssembly';
import { FIXTURES, buildFixture, fixtureIndex, stableJson } from './make-fixtures';
import { FIXTURES_DIR } from './lib/node';

function readModel(id: string): Model {
  // Assigning parsed JSON to the hand-written type is the compile-time half of the check;
  // the schema check below is the run-time half.
  const model: Model = JSON.parse(readFileSync(join(FIXTURES_DIR, id, 'model.json'), 'utf8')) as Model;
  return model;
}

describe('fixtures', () => {
  it('committed files are byte-identical to the generator output (npm run make-fixtures)', () => {
    for (const spec of FIXTURES) {
      const { model, glb } = buildFixture(spec);
      expect(readFileSync(join(FIXTURES_DIR, spec.id, 'model.json'), 'utf8')).toBe(stableJson(model));
      expect(new Uint8Array(readFileSync(join(FIXTURES_DIR, spec.id, 'model.glb')))).toEqual(glb);
    }
    expect(readFileSync(join(FIXTURES_DIR, 'index.json'), 'utf8')).toBe(stableJson(fixtureIndex()));
  });

  it('validate against model.schema.json and their assemblies against assembly.schema.json', () => {
    for (const spec of FIXTURES) {
      const model = readModel(spec.id);
      expect(checkModelSchema(model)).toEqual([]);
      expect(checkAssemblySchema(model.assembly)).toEqual([]);
      const v = validateAssembly(model.assembly, model);
      expect(v).toEqual({ assembly: model.assembly, warnings: [] });
    }
  });

  it('index.json has the shape of GET /api/models with origin fixture', () => {
    const index = JSON.parse(readFileSync(join(FIXTURES_DIR, 'index.json'), 'utf8')) as ModelListEntry[];
    expect(index).toEqual([
      { id: 'fixture-two-boxes', title: 'fixture two boxes', kind: 'cad', origin: 'fixture', opened_at: null },
      { id: 'fixture-extras', title: 'fixture extras', kind: 'cad', origin: 'fixture', opened_at: null },
    ]);
  });

  it('fixture-two-boxes matches contracts section 12', () => {
    const m = readModel('fixture-two-boxes');
    expect(m.parts.map((p) => [p.id, p.bbox])).toEqual([
      ['Base', { min: [0, 0, 0], max: [40, 30, 10] }],
      ['Lid', { min: [0, 0, 10], max: [40, 30, 15] }],
    ]);
    expect(m.bbox).toEqual({ min: [0, 0, 0], max: [40, 30, 15] });
    const a = m.assembly as Assembly;
    expect(a.steps?.map((s) => [s.parts, s.approach?.direction, s.approach?.distance])).toEqual([
      [['Base'], [0, 0, -1], 20],
      [['Lid'], [0, 0, 1], 30],
    ]);
    expect(a.explode).toEqual({ Lid: { direction: [0, 0, 1], distance: 25 } });
    expect(a.states?.map((s) => [s.id, s.poses])).toEqual([['open', { Lid: { translate: [0, 40, 0] } }]]);
    expect(a.placements).toBeUndefined();
  });

  it('fixture-extras matches contracts section 12', () => {
    const m = readModel('fixture-extras');
    expect(m.parts.map((p) => [p.id, p.bbox])).toEqual([
      ['Body', { min: [0, 0, 0], max: [30, 30, 10] }],
      ['Peg', { min: [0, 40, 0], max: [10, 50, 10] }],
      ['Pad', { min: [45, 0, 0], max: [65, 20, 2] }],
      ['Coupon', { min: [45, 30, 0], max: [65, 50, 2] }],
    ]);
    expect(m.assembly).toEqual({
      schema_version: 1,
      reference_parts: ['Pad'],
      hidden_parts: ['Coupon'],
      placements: { Peg: { translate: [30, 0, 0] } },
    });
  });

  it('no two parts of fixture-extras overlap once placed', () => {
    const m = readModel('fixture-extras');
    const boxes = m.parts.map((p) => {
      const t = m.assembly?.placements?.[p.id];
      const d = t && 'translate' in t && t.translate ? t.translate : [0, 0, 0];
      return { min: p.bbox.min.map((v, k) => v + d[k]), max: p.bbox.max.map((v, k) => v + d[k]) };
    });
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const overlap = [0, 1, 2].every((k) => boxes[i].min[k] < boxes[j].max[k] && boxes[j].min[k] < boxes[i].max[k]);
        expect(overlap, `${m.parts[i].id} and ${m.parts[j].id}`).toBe(false);
      }
    }
  });

  it('GLBs carry the part geometry with edges, and the fingerprint is the GLB hash', () => {
    for (const spec of FIXTURES) {
      const bytes = new Uint8Array(readFileSync(join(FIXTURES_DIR, spec.id, 'model.glb')));
      const model = readModel(spec.id);
      expect(model.fingerprint).toBe(sha256Hex(bytes));
      const parsed = parseGlb(bytes);
      expect(parsed.generator).toBe('part-viewer');
      expect(parsed.parts.map((p) => p.id)).toEqual(model.parts.map((p) => p.id));
      for (const p of parsed.parts) {
        expect(p.indices.length).toBe(36);
        expect(p.edges?.length).toBe(24 * 3);
      }
    }
  });
});
