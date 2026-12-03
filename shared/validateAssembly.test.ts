import { describe, expect, it } from 'vitest';
import twoBoxesJson from '../fixtures/fixture-two-boxes/model.json';
import type { Model } from './types';
import { checkAssemblySchema, checkModelSchema } from './schemas';
import { parseAssemblyText, validateAssembly, validateAssemblyText } from './validateAssembly';

const twoBoxes = twoBoxesJson as unknown as Model;
const parts = ['Base', 'Lid', 'Spacer'];

describe('schema', () => {
  it('accepts the empty assembly and $schema/description', () => {
    expect(checkAssemblySchema({ schema_version: 1 })).toEqual([]);
    expect(checkAssemblySchema({ schema_version: 1, $schema: 'x', description: 'y' })).toEqual([]);
  });

  it('accepts the example of contracts section 8', () => {
    const example = {
      schema_version: 1,
      reference_parts: ['RefBearingLower', 'RefMotor'],
      hidden_parts: ['FitCoupon'],
      placements: { spacer: { translate: [0, 0, 12] } },
      explode: { Platform: { direction: [0, 0, 1], distance: 60 } },
      steps: [
        { title: 'Seat the lower bearing', note: 'Press until flush.', parts: ['RefBearingLower'], approach: { direction: [0, 0, 1], distance: 40 } },
        {
          title: 'Twist the lid on',
          parts: ['Lid'],
          approach: { direction: [0, 0, 1], distance: 20, rotate: { axis: [0, 0, 1], origin: [0, 0, 0], angle_deg: 45 } },
        },
      ],
      states: [{ id: 'open', label: 'Lid open', poses: { Lid: { translate: [0, 80, 0] } } }],
    };
    expect(checkAssemblySchema(example)).toEqual([]);
  });

  it('rejects unknown top-level keys, wrong versions and malformed vectors with readable messages', () => {
    expect(checkAssemblySchema({ schema_version: 1, colours: {} })).toEqual(['assembly: unknown key "colours"']);
    expect(checkAssemblySchema({ schema_version: 2 })).toEqual(['schema_version: must be 1']);
    expect(checkAssemblySchema({})).toEqual(['assembly: missing "schema_version"']);
    expect(checkAssemblySchema({ schema_version: 1, explode: { A: { direction: [0, 1], distance: 1 } } })).toEqual([
      'explode.A.direction: must have exactly 3 numbers',
    ]);
    expect(checkAssemblySchema({ schema_version: 1, placements: { A: { matrix: [1, 2, 3] } } })).toEqual([
      expect.stringContaining('placements.A: must be {"translate"'),
    ]);
    expect(checkAssemblySchema({ schema_version: 1, placements: { A: { translate: [0, 0, 0], matrix: [] } } })).toHaveLength(1);
    expect(checkAssemblySchema({ schema_version: 1, steps: [{ parts: ['A'] }] })).toEqual(['steps[0]: missing "title"']);
    expect(checkAssemblySchema([])).toEqual(['assembly: must be an object']);
  });

  it('matrices must have exactly 16 numbers', () => {
    expect(checkAssemblySchema({ schema_version: 1, placements: { A: { matrix: new Array(16).fill(0) } } })).toEqual([]);
    expect(checkAssemblySchema({ schema_version: 1, placements: { A: { matrix: new Array(15).fill(0) } } })).toHaveLength(1);
  });

  it('model schema accepts the fixture and rejects a model without parts', () => {
    expect(checkModelSchema(twoBoxes)).toEqual([]);
    expect(checkModelSchema({ ...twoBoxes, assembly: null })).toEqual([]);
    expect(checkModelSchema({ ...twoBoxes, parts: [] })).toEqual(['parts: must not be empty']);
    expect(checkModelSchema({ ...twoBoxes, assembly: { schema_version: 1, bogus: 1 } })).toEqual(['assembly: unknown key "bogus"']);
    expect(checkModelSchema({ ...twoBoxes, id: 'Bad Id' })).toEqual(['id: has an invalid format']);
  });
});

describe('validateAssembly', () => {
  it('returns the assembly unchanged when everything resolves', () => {
    const r = validateAssembly(twoBoxes.assembly, twoBoxes);
    expect(r).toEqual({ assembly: twoBoxes.assembly, warnings: [] });
  });

  it('accepts {"schema_version": 1}', () => {
    expect(validateAssembly({ schema_version: 1 }, parts)).toEqual({ assembly: { schema_version: 1 }, warnings: [] });
  });

  it('drops unknown parts everywhere with a warning naming each, and keeps the rest', () => {
    const r = validateAssembly(
      {
        schema_version: 1,
        reference_parts: ['Base', 'Ghost'],
        hidden_parts: ['Ghost2'],
        placements: { Spacer: { translate: [0, 0, 1] }, Ghost3: { translate: [0, 0, 1] } },
        explode: { Lid: { direction: [0, 0, 1], distance: 5 }, Ghost4: { direction: [0, 0, 1], distance: 5 } },
        steps: [{ title: 'one', parts: ['Base', 'Ghost5'] }],
        states: [{ id: 'open', poses: { Lid: { translate: [0, 1, 0] }, Ghost6: { translate: [0, 1, 0] } } }],
      },
      parts,
    );
    expect('warnings' in r && r.warnings).toEqual([
      'Unknown part "Ghost" in reference_parts; ignored.',
      'Unknown part "Ghost2" in hidden_parts; ignored.',
      'Unknown part "Ghost3" in placements; ignored.',
      'Unknown part "Ghost4" in explode; ignored.',
      'Unknown part "Ghost5" in steps[0] ("one"); ignored.',
      'Unknown part "Ghost6" in state "open"; ignored.',
    ]);
    expect(r.assembly).toEqual({
      schema_version: 1,
      reference_parts: ['Base'],
      hidden_parts: [],
      placements: { Spacer: { translate: [0, 0, 1] } },
      explode: { Lid: { direction: [0, 0, 1], distance: 5 } },
      steps: [{ title: 'one', parts: ['Base'] }],
      states: [{ id: 'open', poses: { Lid: { translate: [0, 1, 0] } } }],
    });
  });

  it('warns about a part in two steps, duplicate and reserved state ids, zero-length directions', () => {
    const r = validateAssembly(
      {
        schema_version: 1,
        explode: { Lid: { direction: [0, 0, 0], distance: 5 } },
        steps: [
          { title: 'a', parts: ['Base'], approach: { direction: [0, 0, 0], distance: 1 } },
          { title: 'b', parts: ['Base', 'Lid'], approach: { direction: [0, 0, 1], distance: 1, rotate: { axis: [0, 0, 0], origin: [0, 0, 0], angle_deg: 9 } } },
        ],
        states: [
          { id: 'open', poses: {} },
          { id: 'open', poses: {} },
          { id: 'assembled', poses: {} },
        ],
      },
      parts,
    );
    if (!('warnings' in r)) throw new Error('expected success');
    expect(r.warnings).toEqual([
      'Zero-length direction in explode.Lid; the part does not move.',
      'Zero-length direction in steps[0].approach.',
      'Part "Base" is in more than one step (steps[0] and steps[1]); it stays in steps[0].',
      'Zero-length rotation axis in steps[1].approach.rotate; it does not rotate.',
      'Duplicate state id "open"; the later one is ignored.',
      'State id "assembled" is reserved for the assembled product; that state is ignored.',
    ]);
    expect(r.assembly.steps?.[1].parts).toEqual(['Lid']);
    expect(r.assembly.states).toEqual([{ id: 'open', poses: {} }]);
  });

  it('returns errors and no assembly when the schema fails', () => {
    const r = validateAssembly({ schema_version: 1, steps: 'nope' }, parts);
    expect(r).toEqual({ assembly: null, errors: ['steps: must be an array'] });
  });

  it('does not modify its input', () => {
    const input = { schema_version: 1, reference_parts: ['Ghost'] };
    validateAssembly(input, parts);
    expect(input.reference_parts).toEqual(['Ghost']);
  });

  it('parses text with a BOM and reports invalid JSON as an error', () => {
    expect(parseAssemblyText('﻿{"schema_version": 1}')).toEqual({ data: { schema_version: 1 } });
    const bad = validateAssemblyText('{"schema_version": 1,', parts);
    expect(bad.assembly).toBeNull();
    expect('errors' in bad && bad.errors[0]).toMatch(/^The assembly file is not valid JSON/);
    expect(validateAssemblyText('﻿{"schema_version": 1}', parts)).toEqual({ assembly: { schema_version: 1 }, warnings: [] });
  });
});
