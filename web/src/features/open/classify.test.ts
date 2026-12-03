import { describe, expect, it } from 'vitest';
import {
  REFUSE_ASSEMBLY_WITHOUT_MODEL,
  REFUSE_CAD_WITH_MESH,
  REFUSE_MULTIPLE_ASSEMBLY,
  REFUSE_MULTIPLE_CAD,
  REFUSE_NO_USABLE_FILE,
  REFUSE_UNSUPPORTED,
} from '@shared/inputSet';
import { STATIC_CAD_MESSAGE, planDrop } from './classify';
import type { DroppedFile } from './classify';

const f = (name: string, text?: string): DroppedFile<null> => (text === undefined ? { name, file: null } : { name, text, file: null });
const names = (list: { name: string }[]) => list.map((x) => x.name);
const api = { modelOpen: false, canWrite: true };

describe('planDrop', () => {
  it('opens a mesh set in the browser, with its assembly file, naming ignored files', () => {
    const plan = planDrop([f('a.stl'), f('b.OBJ'), f('c.glb'), f('a.assembly.json', '{}'), f('notes.json', '{"x":1}'), f('readme.txt')], api);
    expect(plan.action).toBe('mesh');
    if (plan.action !== 'mesh') return;
    expect(names(plan.meshes)).toEqual(['a.stl', 'b.OBJ', 'c.glb']);
    expect(plan.assembly?.name).toBe('a.assembly.json');
    expect(names(plan.ignored)).toEqual(['notes.json', 'readme.txt']);
  });

  it('detects an assembly file by its content', () => {
    const plan = planDrop([f('a.stl'), f('layout.json', '﻿{"schema_version": 1, "steps": []}')], api);
    expect(plan.action === 'mesh' && plan.assembly?.name).toBe('layout.json');
  });

  it('uploads a CAD set, or refuses it without a server', () => {
    const plan = planDrop([f('x.FCStd'), f('x.assembly.json', '{}')], api);
    expect(plan.action).toBe('cad');
    expect(plan.action === 'cad' && plan.assembly?.name).toBe('x.assembly.json');
    expect(planDrop([f('x.step')], { modelOpen: false, canWrite: false })).toEqual({ action: 'refuse', message: STATIC_CAD_MESSAGE, ignored: [] });
  });

  it('applies an assembly file alone only to an open model', () => {
    expect(planDrop([f('empty.assembly.json', '{"schema_version":1}')], { modelOpen: true, canWrite: false }).action).toBe('assembly');
    expect(planDrop([f('empty.assembly.json')], api)).toMatchObject({ action: 'refuse', message: REFUSE_ASSEMBLY_WITHOUT_MODEL });
  });

  it('refuses invalid sets with the shared messages', () => {
    expect(planDrop([f('model.3mf'), f('a.stl')], api)).toMatchObject({ action: 'refuse', message: REFUSE_UNSUPPORTED });
    expect(planDrop([f('a.stl'), f('b.FCStd')], api)).toMatchObject({ action: 'refuse', message: REFUSE_CAD_WITH_MESH });
    expect(planDrop([f('a.FCStd'), f('b.FCStd')], api)).toMatchObject({ action: 'refuse', message: REFUSE_MULTIPLE_CAD });
    expect(planDrop([f('a.stl'), f('a.assembly.json'), f('b.assembly.json')], api)).toMatchObject({ action: 'refuse', message: REFUSE_MULTIPLE_ASSEMBLY });
    const none = planDrop([f('notes.json', '[]'), f('photo.png')], api);
    expect(none).toMatchObject({ action: 'refuse', message: REFUSE_NO_USABLE_FILE });
    expect(names(none.ignored)).toEqual(['notes.json', 'photo.png']);
  });
});
