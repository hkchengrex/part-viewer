// Reads mesh files (STL, OBJ, GLB) into SourceFile records: one part per file, per OBJ group or per
// GLB mesh node, node transforms baked in, duplicate vertices merged. Coordinates stay the file's own;
// convert.ts applies units and the up axis.

import * as THREE from 'three';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { GLB_GENERATOR, parseGlb, readGlbContainer } from '@shared/glb';
import { extensionOf, fileStem } from '@shared/roles';
import { utf8Decode } from '@shared/utf8';
import type { MeshFormat, SourceFile, SourcePart } from './convert';

/** Largest file that is opened (contracts section 9 uses the same limit for uploads). */
export const MAX_FILE_BYTES = 200 * 1024 * 1024;
/** Most triangles a mesh set may hold. */
export const MAX_TRIANGLES = 5_000_000;

/** A failure to read a file, with a message for the user. */
export class MeshReadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MeshReadError';
  }
}

export function formatOf(name: string): MeshFormat | null {
  const ext = extensionOf(name);
  return ext === '.stl' ? 'stl' : ext === '.obj' ? 'obj' : ext === '.glb' ? 'glb' : null;
}

function formatMillions(n: number): string {
  const m = n / 1_000_000;
  return `${Math.round(m * 10) / 10} million`;
}

/** The refusal for files over the size limit, or null. */
export function checkFileSizes(files: readonly { name: string; size: number }[]): string | null {
  const big = files.find((f) => f.size > MAX_FILE_BYTES);
  return big ? `${big.name} is larger than 200 MB. Files up to 200 MB can be opened; reduce the mesh and try again.` : null;
}

/** The refusal for a set over the triangle limit, or null. */
export function checkTriangleCount(triangles: number): string | null {
  return triangles > MAX_TRIANGLES
    ? `The mesh files hold ${formatMillions(triangles)} triangles. At most 5 million can be opened; simplify the mesh and try again.`
    : null;
}

export function triangleCount(files: readonly SourceFile[]): number {
  return files.reduce((s, f) => s + f.parts.reduce((t, p) => t + p.indices.length / 3, 0), 0);
}

/**
 * Merges identical vertices of a triangle soup (9 floats per triangle), so that edges and normals
 * are computed across shared corners. Exact comparison of the float bits (+0 and -0 are the same).
 */
export function mergeVertices(soup: Float32Array): { positions: Float32Array; indices: Uint32Array } {
  const count = Math.floor(soup.length / 3);
  const bits = new Uint32Array(soup.buffer, soup.byteOffset, count * 3);
  let cap = 16;
  while (cap < count * 2) cap *= 2;
  const mask = cap - 1;
  const table = new Int32Array(cap).fill(-1);
  const keys = new Uint32Array(count * 3);
  const indices = new Uint32Array(count);
  let unique = 0;
  for (let i = 0; i < count; i++) {
    let a = bits[i * 3];
    let b = bits[i * 3 + 1];
    let c = bits[i * 3 + 2];
    if (a === 0x80000000) a = 0;
    if (b === 0x80000000) b = 0;
    if (c === 0x80000000) c = 0;
    let h = (Math.imul(a, 0x9e3779b1) ^ Math.imul(b, 0x85ebca77) ^ Math.imul(c, 0xc2b2ae3d)) >>> 0;
    h = (h ^ (h >>> 15)) & mask;
    for (;;) {
      const j = table[h];
      if (j === -1) {
        table[h] = unique;
        keys[unique * 3] = a;
        keys[unique * 3 + 1] = b;
        keys[unique * 3 + 2] = c;
        indices[i] = unique++;
        break;
      }
      if (keys[j * 3] === a && keys[j * 3 + 1] === b && keys[j * 3 + 2] === c) {
        indices[i] = j;
        break;
      }
      h = (h + 1) & mask;
    }
  }
  const positions = new Float32Array(keys.buffer.slice(0, unique * 12));
  return { positions, indices };
}

const IDENTITY = new THREE.Matrix4();

/** Triangle soup of a geometry's positions, with `matrix` applied when given. */
function soupOf(geometry: THREE.BufferGeometry, matrix?: THREE.Matrix4): Float32Array {
  let g = geometry.index ? geometry.toNonIndexed() : geometry;
  if (matrix && !matrix.equals(IDENTITY)) {
    if (g === geometry) g = geometry.clone();
    g.applyMatrix4(matrix);
  }
  const pos = g.getAttribute('position');
  const n = pos ? pos.count - (pos.count % 3) : 0;
  const out = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    out[i * 3] = pos.getX(i);
    out[i * 3 + 1] = pos.getY(i);
    out[i * 3 + 2] = pos.getZ(i);
  }
  if (g !== geometry) g.dispose();
  return out;
}

function concat(soups: Float32Array[]): Float32Array {
  const out = new Float32Array(soups.reduce((s, a) => s + a.length, 0));
  let p = 0;
  for (const s of soups) {
    out.set(s, p);
    p += s.length;
  }
  return out;
}

function allFinite(a: Float32Array): boolean {
  for (let i = 0; i < a.length; i++) if (!Number.isFinite(a[i])) return false;
  return true;
}

function partFromSoup(name: string, idText: string, label: string, soup: Float32Array): SourcePart {
  if (!allFinite(soup)) throw new MeshReadError(`${name} contains coordinates that are not numbers. The file may be damaged.`);
  const { positions, indices } = mergeVertices(soup);
  return { idText, label, positions, indices };
}

const FORMAT_NAMES: Record<MeshFormat, string> = { stl: 'STL', obj: 'OBJ', glb: 'GLB' };

function unreadable(name: string, format: MeshFormat): MeshReadError {
  return new MeshReadError(`${name} could not be read as an ${FORMAT_NAMES[format]} file. It may be damaged or in another format.`);
}

function readStl(name: string, bytes: Uint8Array): SourcePart[] {
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const looksAscii = /^\s*solid/i.test(utf8Decode(bytes.subarray(0, 80)).replace(/\0/g, ''));
  // A binary STL whose header promises more triangles than the file holds is damaged; the loader
  // would read past the end.
  if (bytes.length < 84) {
    // Too short for a binary STL with a triangle, and for one ASCII facet.
    if (looksAscii) return [];
    throw unreadable(name, 'stl');
  }
  if (!looksAscii && 84 + new DataView(buffer).getUint32(80, true) * 50 > bytes.length) throw unreadable(name, 'stl');
  let geometry: THREE.BufferGeometry;
  try {
    geometry = new STLLoader().parse(buffer);
  } catch {
    throw unreadable(name, 'stl');
  }
  const soup = soupOf(geometry);
  geometry.dispose();
  return soup.length ? [partFromSoup(name, fileStem(name), name, soup)] : [];
}

function readObj(name: string, bytes: Uint8Array): SourcePart[] {
  let group: THREE.Group;
  try {
    group = new OBJLoader().parse(utf8Decode(bytes));
  } catch {
    throw unreadable(name, 'obj');
  }
  const meshes: THREE.Mesh[] = [];
  group.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh);
  });
  group.updateMatrixWorld(true);
  const raw: { groupName: string; soup: Float32Array }[] = [];
  for (const m of meshes) {
    const soup = soupOf(m.geometry, m.matrixWorld);
    m.geometry.dispose();
    if (soup.length) raw.push({ groupName: m.name, soup });
  }
  if (raw.length === 1) return [partFromSoup(name, fileStem(name), name, raw[0].soup)];
  return raw.map((r) => {
    const groupName = r.groupName.trim() || fileStem(name);
    return partFromSoup(name, groupName, groupName, r.soup);
  });
}

function parseGltf(buffer: ArrayBuffer): Promise<{ scene: THREE.Group; parser: { associations: Map<object, { nodes?: number }> } }> {
  return new Promise((resolve, reject) => {
    new GLTFLoader().parse(buffer, '', (gltf) => resolve(gltf as unknown as { scene: THREE.Group; parser: { associations: Map<object, { nodes?: number }> } }), reject);
  });
}

async function readForeignGlb(name: string, bytes: Uint8Array): Promise<SourcePart[]> {
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  let gltf: Awaited<ReturnType<typeof parseGltf>>;
  try {
    gltf = await parseGltf(buffer);
  } catch {
    throw unreadable(name, 'glb');
  }
  gltf.scene.updateMatrixWorld(true);
  // One part per glTF node: a node whose mesh has several primitives becomes a group of meshes.
  const byNode = new Map<object, { label: string; soups: Float32Array[] }>();
  gltf.scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const own = gltf.parser.associations.get(mesh);
    const owner: THREE.Object3D = own?.nodes === undefined && mesh.parent ? mesh.parent : mesh;
    const soup = soupOf(mesh.geometry, mesh.matrixWorld);
    mesh.geometry.dispose();
    if (!soup.length) return;
    let entry = byNode.get(owner);
    if (!entry) byNode.set(owner, (entry = { label: owner.name, soups: [] }));
    entry.soups.push(soup);
  });
  const entries = [...byNode.values()];
  if (entries.length === 1) return [partFromSoup(name, fileStem(name), name, concat(entries[0].soups))];
  return entries.map((e) => {
    const label = e.label.trim() || fileStem(name);
    return partFromSoup(name, label, label, concat(e.soups));
  });
}

function readOwnGlb(name: string, bytes: Uint8Array): SourcePart[] {
  try {
    return parseGlb(bytes).parts.map((p) => ({
      fixedId: p.id,
      idText: p.id,
      label: p.id,
      positions: p.positions,
      indices: p.indices,
      ...(p.edges ? { edges: p.edges } : {}),
    }));
  } catch {
    throw unreadable(name, 'glb');
  }
}

/** True when the bytes are a GLB written by this viewer (asset.generator `part-viewer`). */
export function isOwnGlb(bytes: Uint8Array): boolean {
  try {
    return readGlbContainer(bytes).json.asset.generator === GLB_GENERATOR;
  } catch {
    return false;
  }
}

/** Reads one mesh file. Throws MeshReadError with a message for the user. */
export async function readMeshFile(name: string, bytes: Uint8Array): Promise<SourceFile> {
  const format = formatOf(name);
  if (!format) throw new MeshReadError(`${name} is not a mesh file.`);
  if (bytes.length === 0) throw new MeshReadError(`${name} is empty. Choose the file again or export it again.`);
  let parts: SourcePart[];
  let ownGlb = false;
  if (format === 'stl') parts = readStl(name, bytes);
  else if (format === 'obj') parts = readObj(name, bytes);
  else if (isOwnGlb(bytes)) {
    ownGlb = true;
    parts = readOwnGlb(name, bytes);
  } else parts = await readForeignGlb(name, bytes);
  parts = parts.filter((p) => p.indices.length >= 3);
  if (parts.length === 0) throw new MeshReadError(`${name} contains no triangles.`);
  return { name, format, ownGlb, parts };
}
