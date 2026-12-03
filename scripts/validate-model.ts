// `npm run validate-model -- <dir>`: checks model.json against the schema and model.glb against
// contracts section 7. Prints one line per problem and exits non-zero on any.
// The checks are exported so the server can reuse them on uploaded mesh models.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  GLB_GENERATOR,
  GL_FLOAT,
  GL_UNSIGNED_INT,
  GlbError,
  MODE_LINES,
  MODE_TRIANGLES,
  readAccessor,
  readGlbContainer,
} from '../shared/glb';
import type { GlbContainer } from '../shared/glb';
import { checkModelSchema } from '../shared/schemas';
import type { BBox, Model } from '../shared/types';
import { isMainModule } from './lib/node';

/** Tolerance for bounding boxes, in millimetres. */
export const BBOX_TOLERANCE_MM = 0.01;

/** Matches a Windows drive path or a UNC path. */
const ABSOLUTE_PATH = /(?<![A-Za-z0-9])[A-Za-z]:[\\/](?![\\/])|\\\\[A-Za-z0-9]/;

/** Schema check of a parsed model.json, plus rules the schema cannot express. */
export function checkModelJson(model: unknown): string[] {
  const problems = checkModelSchema(model).map((e) => `model.json: ${e}`);
  if (problems.length > 0) return problems;
  const m = model as Model;
  const ids = new Set<string>();
  for (const p of m.parts) {
    if (ids.has(p.id)) problems.push(`model.json: duplicate part id "${p.id}"`);
    ids.add(p.id);
  }
  const text = JSON.stringify(model);
  if (ABSOLUTE_PATH.test(text)) problems.push('model.json: contains an absolute path');
  const union = unionBox(m.parts.map((p) => p.bbox));
  if (union && !boxesClose(union, m.bbox)) {
    problems.push(`model.json: model bbox ${fmtBox(m.bbox)} does not match the union of the part boxes ${fmtBox(union)}`);
  }
  return problems;
}

function unionBox(boxes: BBox[]): BBox | null {
  if (boxes.length === 0) return null;
  return {
    min: [0, 1, 2].map((k) => Math.min(...boxes.map((b) => b.min[k]))) as BBox['min'],
    max: [0, 1, 2].map((k) => Math.max(...boxes.map((b) => b.max[k]))) as BBox['max'],
  };
}

function boxesClose(a: BBox, b: BBox, tol = BBOX_TOLERANCE_MM): boolean {
  for (let k = 0; k < 3; k++) {
    if (!(Math.abs(a.min[k] - b.min[k]) <= tol) || !(Math.abs(a.max[k] - b.max[k]) <= tol)) return false;
  }
  return true;
}

function fmtBox(b: BBox): string {
  const f = (v: number[]) => `(${v.map((x) => Math.round(x * 1000) / 1000).join(', ')})`;
  return `${f(b.min)}-${f(b.max)}`;
}

function checkPositionAccessor(c: GlbContainer, index: number, where: string, problems: string[]): Float32Array | null {
  const acc = c.json.accessors?.[index];
  if (!acc) {
    problems.push(`${where}: missing POSITION accessor ${index}`);
    return null;
  }
  if (acc.componentType !== GL_FLOAT || acc.type !== 'VEC3') problems.push(`${where}: POSITION must be float32 VEC3`);
  if (!Array.isArray(acc.min) || !Array.isArray(acc.max) || acc.min.length !== 3 || acc.max.length !== 3) {
    problems.push(`${where}: POSITION accessor has no min/max`);
  }
  let data: Float32Array | Uint32Array;
  try {
    data = readAccessor(c, index);
  } catch (e) {
    problems.push(`${where}: ${(e as Error).message}`);
    return null;
  }
  if (!(data instanceof Float32Array)) return null;
  let finite = true;
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < data.length; i++) {
    const v = data[i];
    if (!Number.isFinite(v)) finite = false;
    const k = i % 3;
    if (v < min[k]) min[k] = v;
    if (v > max[k]) max[k] = v;
  }
  if (!finite) problems.push(`${where}: non-finite position`);
  if (Array.isArray(acc.min) && Array.isArray(acc.max) && acc.min.length === 3 && acc.max.length === 3) {
    if (![...acc.min, ...acc.max].every(Number.isFinite)) problems.push(`${where}: non-finite accessor bounds`);
    for (let k = 0; k < 3; k++) {
      if (Math.abs(acc.min[k] - min[k]) > 1e-4 * Math.max(1, Math.abs(min[k])) || Math.abs(acc.max[k] - max[k]) > 1e-4 * Math.max(1, Math.abs(max[k]))) {
        problems.push(`${where}: accessor min/max do not match the data`);
        break;
      }
    }
  }
  return data;
}

/**
 * Checks a model.json document and its GLB bytes against contracts sections 6 and 7.
 * Returns one human-readable line per problem; empty when everything is valid.
 */
export function validateModelFiles(model: unknown, glbBytes: Uint8Array): string[] {
  const schemaOk = checkModelSchema(model).length === 0;
  const problems = checkModelJson(model);
  const m = schemaOk ? (model as Model) : null;

  let c: GlbContainer;
  try {
    c = readGlbContainer(glbBytes);
  } catch (e) {
    problems.push(`model.glb: ${e instanceof GlbError ? e.message : String(e)}`);
    return problems;
  }
  const { json } = c;
  if (json.asset.version !== '2.0') problems.push(`model.glb: asset.version is ${String(json.asset.version)}, expected 2.0`);
  if (json.asset.generator !== GLB_GENERATOR) problems.push(`model.glb: asset.generator is not "${GLB_GENERATOR}"`);
  if (!json.scenes || json.scenes.length !== 1) problems.push('model.glb: must have exactly one scene');
  if ((json.buffers?.length ?? 0) !== 1 || json.buffers?.[0]?.uri !== undefined) problems.push('model.glb: must have one buffer, stored in the BIN chunk');
  if (ABSOLUTE_PATH.test(JSON.stringify(json))) problems.push('model.glb: JSON contains an absolute path');
  for (const [i, view] of (json.bufferViews ?? []).entries()) {
    if ((view.byteOffset ?? 0) % 4 !== 0) problems.push(`model.glb: bufferView ${i} is not 4-byte aligned`);
  }

  const sceneNodes = json.scenes?.[json.scene ?? 0]?.nodes ?? [];
  const nodesByName = new Map<string, number>();
  for (const ni of sceneNodes) {
    const node = json.nodes?.[ni];
    if (!node) {
      problems.push(`model.glb: scene refers to missing node ${ni}`);
      continue;
    }
    if (typeof node.name !== 'string') {
      problems.push(`model.glb: node ${ni} has no name`);
      continue;
    }
    if (nodesByName.has(node.name)) problems.push(`model.glb: two nodes are named "${node.name}"`);
    nodesByName.set(node.name, ni);
    if (node.children && node.children.length > 0) problems.push(`model.glb: node "${node.name}" has children`);
    const identityMatrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    if (
      (node.matrix && node.matrix.some((v, k) => v !== identityMatrix[k])) ||
      (node.translation && node.translation.some((v) => v !== 0)) ||
      (node.rotation && (node.rotation[0] !== 0 || node.rotation[1] !== 0 || node.rotation[2] !== 0 || node.rotation[3] !== 1)) ||
      (node.scale && node.scale.some((v) => v !== 1))
    ) {
      problems.push(`model.glb: node "${node.name}" has a non-identity transform`);
    }
  }
  if ((json.nodes?.length ?? 0) !== sceneNodes.length) problems.push('model.glb: has nodes outside the scene');

  if (!m) return problems;
  if (sceneNodes.length !== m.parts.length) {
    problems.push(`model.glb: ${sceneNodes.length} nodes for ${m.parts.length} parts`);
  }
  for (const name of nodesByName.keys()) {
    if (!m.parts.some((p) => p.id === name)) problems.push(`model.glb: node "${name}" is not a part in model.json`);
  }

  for (const part of m.parts) {
    const where = `part "${part.id}"`;
    const ni = nodesByName.get(part.id);
    if (ni === undefined) {
      problems.push(`${where}: no node in model.glb`);
      continue;
    }
    const node = json.nodes![ni];
    const mesh = node.mesh === undefined ? undefined : json.meshes?.[node.mesh];
    if (!mesh) {
      problems.push(`${where}: node has no mesh`);
      continue;
    }
    const tris = mesh.primitives.filter((p) => (p.mode ?? MODE_TRIANGLES) === MODE_TRIANGLES);
    const lines = mesh.primitives.filter((p) => p.mode === MODE_LINES);
    if (tris.length !== 1) problems.push(`${where}: needs exactly one TRIANGLES primitive, has ${tris.length}`);
    if (lines.length > 1) problems.push(`${where}: more than one LINES primitive`);
    if (tris.length + lines.length !== mesh.primitives.length) problems.push(`${where}: primitive with an unsupported mode`);
    for (const prim of mesh.primitives) {
      const keys = Object.keys(prim.attributes);
      if (keys.length !== 1 || keys[0] !== 'POSITION') problems.push(`${where}: attributes must be POSITION only, found ${keys.join(', ')}`);
      if (prim.material !== undefined) problems.push(`${where}: primitive has a material`);
    }
    if (part.has_edges !== (lines.length === 1)) {
      problems.push(`${where}: has_edges is ${part.has_edges} but the mesh ${lines.length ? 'has' : 'has no'} LINES primitive`);
    }

    const tri = tris[0];
    if (tri) {
      const pos = tri.attributes.POSITION === undefined ? null : checkPositionAccessor(c, tri.attributes.POSITION, `${where} TRIANGLES`, problems);
      if (tri.indices === undefined) {
        problems.push(`${where}: TRIANGLES primitive has no indices`);
      } else {
        const acc = json.accessors?.[tri.indices];
        if (!acc || acc.componentType !== GL_UNSIGNED_INT || acc.type !== 'SCALAR') {
          problems.push(`${where}: indices must be uint32 SCALAR`);
        } else {
          let idx: Uint32Array | Float32Array | null = null;
          try {
            idx = readAccessor(c, tri.indices);
          } catch (e) {
            problems.push(`${where}: ${(e as Error).message}`);
          }
          if (idx) {
            if (idx.length % 3 !== 0) problems.push(`${where}: index count ${idx.length} is not a multiple of 3`);
            const count = Math.floor(idx.length / 3);
            if (count !== part.triangles) problems.push(`${where}: model.json says ${part.triangles} triangles, model.glb has ${count}`);
            if (pos) {
              const vertices = pos.length / 3;
              if (idx.some((v) => v >= vertices)) problems.push(`${where}: index out of range`);
              const min = [Infinity, Infinity, Infinity];
              const max = [-Infinity, -Infinity, -Infinity];
              for (let i = 0; i < pos.length; i++) {
                const k = i % 3;
                min[k] = Math.min(min[k], pos[i]);
                max[k] = Math.max(max[k], pos[i]);
              }
              const glbBox = { min, max } as unknown as BBox;
              if (!boxesClose(glbBox, part.bbox)) {
                problems.push(`${where}: bbox ${fmtBox(part.bbox)} does not match the GLB ${fmtBox(glbBox)} within ${BBOX_TOLERANCE_MM} mm`);
              }
            }
          }
        }
      }
    }
    const line = lines[0];
    if (line) {
      if (line.indices !== undefined) problems.push(`${where}: LINES primitive must not be indexed`);
      const pos = line.attributes.POSITION === undefined ? null : checkPositionAccessor(c, line.attributes.POSITION, `${where} LINES`, problems);
      if (pos && (pos.length / 3) % 2 !== 0) problems.push(`${where}: LINES vertex count is odd`);
    }
  }
  return problems;
}

/** Validates `<dir>/model.json` and `<dir>/model.glb`. */
export function validateModelDir(dir: string): string[] {
  const jsonPath = join(dir, 'model.json');
  const glbPath = join(dir, 'model.glb');
  const problems: string[] = [];
  if (!existsSync(jsonPath)) problems.push('model.json: missing');
  if (!existsSync(glbPath)) problems.push('model.glb: missing');
  if (problems.length) return problems;
  let model: unknown;
  try {
    model = JSON.parse(readFileSync(jsonPath, 'utf8').replace(/^﻿/, ''));
  } catch (e) {
    return [`model.json: not valid JSON (${(e as Error).message})`];
  }
  return validateModelFiles(model, new Uint8Array(readFileSync(glbPath)));
}

if (isMainModule(import.meta.url)) {
  const dirs = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  if (dirs.length === 0) {
    console.error('Usage: npm run validate-model -- <dir> [<dir> ...]');
    process.exit(2);
  }
  let failed = false;
  for (const dir of dirs) {
    const problems = validateModelDir(dir);
    if (problems.length) {
      failed = true;
      for (const p of problems) console.log(`${dir}: ${p}`);
    } else {
      const model = JSON.parse(readFileSync(join(dir, 'model.json'), 'utf8').replace(/^﻿/, '')) as Model;
      const tris = model.parts.reduce((s, p) => s + p.triangles, 0);
      console.log(`${dir}: OK (${model.parts.length} parts, ${tris} triangles)`);
    }
  }
  process.exit(failed ? 1 : 0);
}
