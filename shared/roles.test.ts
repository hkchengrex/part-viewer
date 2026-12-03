import { describe, expect, it } from 'vitest';
import {
  REFUSE_ASSEMBLY_WITHOUT_MODEL,
  REFUSE_CAD_WITH_MESH,
  REFUSE_MULTIPLE_ASSEMBLY,
  REFUSE_MULTIPLE_CAD,
  REFUSE_NO_USABLE_FILE,
  REFUSE_UNSUPPORTED,
  classifyInputSet,
} from './inputSet';
import { extensionOf, fileRole, fileStem, isAssemblyJson, needsTextForRole } from './roles';

describe('fileRole', () => {
  it('detects CAD and mesh files by extension, case-insensitively', () => {
    for (const n of ['a.FCStd', 'a.fcstd', 'b.step', 'b.STEP', 'c.stp', 'C:/x/y/d.StP']) expect(fileRole({ name: n })).toBe('cad');
    for (const n of ['a.stl', 'a.STL', 'b.obj', 'c.GLB']) expect(fileRole({ name: n })).toBe('mesh');
  });

  it('refuses 3MF and ignores everything else', () => {
    expect(fileRole({ name: 'plate.3mf' })).toBe('unsupported');
    expect(fileRole({ name: 'plate.3MF' })).toBe('unsupported');
    for (const n of ['notes.txt', 'part.gltf', 'README', 'x.FCStd1', 'x.FCBak']) expect(fileRole({ name: n })).toBe('ignored');
  });

  it('a file named x.assembly.json holding {"schema_version": 1} is an assembly file', () => {
    expect(fileRole({ name: 'x.assembly.json', text: '{"schema_version": 1}' })).toBe('assembly');
    // By name alone, whatever the content.
    expect(fileRole({ name: 'X.Assembly.JSON' })).toBe('assembly');
  });

  it('an unnamed {"schema_version": 1} is an assembly file', () => {
    expect(fileRole({ name: 'steps.json', text: '{"schema_version": 1}' })).toBe('assembly');
    expect(fileRole({ name: 'steps.json', text: '\uFEFF{"schema_version": 1, "$schema": "x", "description": "d"}' })).toBe('assembly');
    expect(fileRole({ name: 'steps.json', text: '{"schema_version": 1, "steps": [], "other": 1}' })).toBe('assembly');
  });

  it('a model.json is not an assembly file', () => {
    const modelJson = JSON.stringify({ schema_version: 1, id: 'x-12345678', title: 'x', kind: 'cad', parts: [], assembly: null });
    expect(fileRole({ name: 'model.json', text: modelJson })).toBe('ignored');
  });

  it('unrelated JSON is ignored', () => {
    expect(fileRole({ name: 'package.json', text: '{"name": "x", "version": "1.0.0"}' })).toBe('ignored');
    expect(fileRole({ name: 'list.json', text: '[1, 2]' })).toBe('ignored');
    expect(fileRole({ name: 'v2.json', text: '{"schema_version": 2}' })).toBe('ignored');
    expect(fileRole({ name: 'bad.json', text: '{not json' })).toBe('ignored');
    expect(fileRole({ name: 'notext.json' })).toBe('ignored');
  });

  it('isAssemblyJson and helpers', () => {
    expect(isAssemblyJson({ schema_version: 1, hidden_parts: [], id: 'x' })).toBe(true);
    expect(isAssemblyJson({ schema_version: '1' })).toBe(false);
    expect(isAssemblyJson(null)).toBe(false);
    expect(extensionOf('a.b.STL')).toBe('.stl');
    expect(extensionOf('.hidden')).toBe('');
    expect(fileStem('C:\\a\\desk_vise.FCStd')).toBe('desk_vise');
    expect(needsTextForRole('a.json')).toBe(true);
    expect(needsTextForRole('a.assembly.json')).toBe(false);
    expect(needsTextForRole('a.stl')).toBe(false);
  });
});

describe('classifyInputSet', () => {
  const open = { modelOpen: true };
  const closed = { modelOpen: false };
  const asm = { name: 'x.assembly.json' };

  it('CAD set: one CAD file and at most one assembly file; other files ignored', () => {
    const r = classifyInputSet([{ name: 'a.FCStd' }, asm, { name: 'notes.txt' }], closed);
    expect(r).toEqual({ ok: true, kind: 'cad', cad: { name: 'a.FCStd' }, assembly: asm, ignored: [{ name: 'notes.txt' }] });
  });

  it('mesh set: one or more mesh files and at most one assembly file', () => {
    const r = classifyInputSet([{ name: 'a.stl' }, { name: 'b.obj' }], closed);
    expect(r).toEqual({ ok: true, kind: 'mesh', meshes: [{ name: 'a.stl' }, { name: 'b.obj' }], assembly: null, ignored: [] });
  });

  it('an assembly file alone is valid only when a model is open', () => {
    expect(classifyInputSet([asm], open)).toEqual({ ok: true, kind: 'assembly', assembly: asm, ignored: [] });
    expect(classifyInputSet([asm], closed)).toEqual({ ok: false, message: REFUSE_ASSEMBLY_WITHOUT_MODEL });
  });

  it('refusals, each with its own message', () => {
    expect(classifyInputSet([{ name: 'a.FCStd' }, { name: 'b.stl' }], open)).toEqual({ ok: false, message: REFUSE_CAD_WITH_MESH });
    expect(classifyInputSet([{ name: 'a.FCStd' }, { name: 'b.step' }], open)).toEqual({ ok: false, message: REFUSE_MULTIPLE_CAD });
    expect(classifyInputSet([{ name: 'a.stl' }, asm, { name: 'y.assembly.json' }], open)).toEqual({ ok: false, message: REFUSE_MULTIPLE_ASSEMBLY });
    expect(classifyInputSet([{ name: 'a.txt' }], open)).toEqual({ ok: false, message: REFUSE_NO_USABLE_FILE });
    expect(classifyInputSet([], open)).toEqual({ ok: false, message: REFUSE_NO_USABLE_FILE });
    expect(classifyInputSet([{ name: 'plate.3mf' }], open)).toEqual({ ok: false, message: REFUSE_UNSUPPORTED });
    expect(classifyInputSet([{ name: 'a.FCStd' }, { name: 'plate.3mf' }], open)).toEqual({ ok: false, message: REFUSE_UNSUPPORTED });
  });

  it('the 3MF message names the supported formats', () => {
    for (const f of ['FCStd', 'STEP', 'STL', 'OBJ', 'GLB']) expect(REFUSE_UNSUPPORTED).toContain(f);
    const messages = new Set([REFUSE_UNSUPPORTED, REFUSE_CAD_WITH_MESH, REFUSE_MULTIPLE_CAD, REFUSE_MULTIPLE_ASSEMBLY, REFUSE_ASSEMBLY_WITHOUT_MODEL, REFUSE_NO_USABLE_FILE]);
    expect(messages.size).toBe(6);
  });

  it('JSON detected by content counts as the assembly file', () => {
    const r = classifyInputSet([{ name: 'a.stl' }, { name: 'steps.json', text: '{"schema_version": 1, "steps": []}' }], closed);
    expect(r.ok && r.kind === 'mesh' && r.assembly?.name).toBe('steps.json');
  });
});
