// model.glb (contracts section 7): write and parse, in Node and in the browser.
//
// glTF 2.0 binary, one scene, asset.generator "part-viewer". One node per part, named with the part
// id, identity transform. Each mesh has a TRIANGLES primitive (POSITION float32, uint32 indices) and
// optionally a LINES primitive with the CAD edges (its own POSITION accessor, no indices, vertex pairs).
// No normals, materials or UVs. Every POSITION accessor has min and max. Millimetres, Z up.

import type { BBox, Vec3 } from './types';
import { utf8Decode, utf8Encode } from './utf8';

export const GLB_GENERATOR = 'part-viewer';
export const GLB_MAGIC = 0x46546c67; // "glTF"
export const GLB_CHUNK_JSON = 0x4e4f534a; // "JSON"
export const GLB_CHUNK_BIN = 0x004e4942; // "BIN\0"
export const GL_FLOAT = 5126;
export const GL_UNSIGNED_INT = 5125;
export const MODE_LINES = 1;
export const MODE_TRIANGLES = 4;

/** Geometry of one part, in stored (source) coordinates. */
export interface GlbPart {
  id: string;
  /** x, y, z per vertex. */
  positions: Float32Array;
  /** Three vertex indices per triangle. */
  indices: Uint32Array;
  /** Edge segments as vertex pairs: x, y, z, x, y, z per segment. Omitted when the source has no edges. */
  edges?: Float32Array;
}

/** The parts of glTF JSON this format uses. */
export interface GltfJson {
  asset: { version: string; generator?: string; [k: string]: unknown };
  scene?: number;
  scenes?: { nodes?: number[]; [k: string]: unknown }[];
  nodes?: {
    name?: string;
    mesh?: number;
    children?: number[];
    matrix?: number[];
    translation?: number[];
    rotation?: number[];
    scale?: number[];
    [k: string]: unknown;
  }[];
  meshes?: {
    name?: string;
    primitives: {
      attributes: Record<string, number>;
      indices?: number;
      mode?: number;
      material?: number;
      [k: string]: unknown;
    }[];
    [k: string]: unknown;
  }[];
  accessors?: {
    bufferView?: number;
    byteOffset?: number;
    componentType: number;
    count: number;
    type: string;
    min?: number[];
    max?: number[];
    normalized?: boolean;
    [k: string]: unknown;
  }[];
  bufferViews?: { buffer: number; byteOffset?: number; byteLength: number; byteStride?: number; target?: number; [k: string]: unknown }[];
  buffers?: { byteLength: number; uri?: string; [k: string]: unknown }[];
  [k: string]: unknown;
}

export interface GlbContainer {
  json: GltfJson;
  /** The BIN chunk, or an empty array when there is none. */
  bin: Uint8Array;
}

export class GlbError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GlbError';
  }
}

function toBytes(data: ArrayBuffer | Uint8Array): Uint8Array {
  return data instanceof Uint8Array ? data : new Uint8Array(data);
}

/** Bounds of a flat xyz array; `null` when it is empty. */
export function positionBounds(positions: Float32Array): BBox | null {
  if (positions.length < 3) return null;
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i + 2 < positions.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const v = positions[i + k];
      if (v < min[k]) min[k] = v;
      if (v > max[k]) max[k] = v;
    }
  }
  return { min, max };
}

/** Writes parts as a GLB. Throws GlbError for empty or inconsistent input. */
export function writeGlb(parts: readonly GlbPart[]): Uint8Array {
  if (parts.length === 0) throw new GlbError('A GLB needs at least one part.');
  const views: { offset: number; length: number; target: number }[] = [];
  const accessors: NonNullable<GltfJson['accessors']> = [];
  const meshes: NonNullable<GltfJson['meshes']> = [];
  const nodes: NonNullable<GltfJson['nodes']> = [];
  const chunks: Uint8Array[] = [];
  let binLength = 0;

  const addView = (data: Float32Array | Uint32Array, target: number): number => {
    const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    views.push({ offset: binLength, length: bytes.length, target });
    chunks.push(bytes);
    binLength += bytes.length; // 4-byte elements keep every view 4-aligned
    return views.length - 1;
  };
  const addPositions = (positions: Float32Array): number => {
    const bounds = positionBounds(positions);
    if (!bounds) throw new GlbError('Empty positions.');
    for (let i = 0; i < positions.length; i++) {
      if (!Number.isFinite(positions[i])) throw new GlbError('Non-finite position.');
    }
    accessors.push({
      bufferView: addView(positions, 34962),
      componentType: GL_FLOAT,
      count: positions.length / 3,
      type: 'VEC3',
      min: bounds.min,
      max: bounds.max,
    });
    return accessors.length - 1;
  };

  for (const part of parts) {
    if (part.positions.length % 3 !== 0) throw new GlbError(`Part ${part.id}: positions length is not a multiple of 3.`);
    if (part.indices.length === 0 || part.indices.length % 3 !== 0) {
      throw new GlbError(`Part ${part.id}: indices must hold whole triangles.`);
    }
    const vertexCount = part.positions.length / 3;
    for (let i = 0; i < part.indices.length; i++) {
      if (part.indices[i] >= vertexCount) throw new GlbError(`Part ${part.id}: index out of range.`);
    }
    const position = addPositions(part.positions);
    accessors.push({
      bufferView: addView(part.indices, 34963),
      componentType: GL_UNSIGNED_INT,
      count: part.indices.length,
      type: 'SCALAR',
    });
    const indices = accessors.length - 1;
    const primitives: NonNullable<GltfJson['meshes']>[number]['primitives'] = [
      { attributes: { POSITION: position }, indices, mode: MODE_TRIANGLES },
    ];
    if (part.edges && part.edges.length > 0) {
      if (part.edges.length % 6 !== 0) throw new GlbError(`Part ${part.id}: edges must be vertex pairs.`);
      primitives.push({ attributes: { POSITION: addPositions(part.edges) }, mode: MODE_LINES });
    }
    meshes.push({ name: part.id, primitives });
    nodes.push({ name: part.id, mesh: meshes.length - 1 });
  }

  const json: GltfJson = {
    asset: { version: '2.0', generator: GLB_GENERATOR },
    scene: 0,
    scenes: [{ nodes: nodes.map((_, i) => i) }],
    nodes,
    meshes,
    accessors,
    bufferViews: views.map((v) => ({ buffer: 0, byteOffset: v.offset, byteLength: v.length, target: v.target })),
    buffers: [{ byteLength: binLength }],
  };

  const jsonBytes = utf8Encode(JSON.stringify(json));
  const jsonPadded = (jsonBytes.length + 3) & ~3;
  const binPadded = (binLength + 3) & ~3;
  const total = 12 + 8 + jsonPadded + 8 + binPadded;
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, GLB_MAGIC, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, jsonPadded, true);
  dv.setUint32(16, GLB_CHUNK_JSON, true);
  out.set(jsonBytes, 20);
  out.fill(0x20, 20 + jsonBytes.length, 20 + jsonPadded);
  let p = 20 + jsonPadded;
  dv.setUint32(p, binPadded, true);
  dv.setUint32(p + 4, GLB_CHUNK_BIN, true);
  p += 8;
  for (const c of chunks) {
    out.set(c, p);
    p += c.length;
  }
  return out;
}

/** Reads the GLB container: header, JSON chunk and BIN chunk. Throws GlbError on a malformed file. */
export function readGlbContainer(data: ArrayBuffer | Uint8Array): GlbContainer {
  const bytes = toBytes(data);
  if (bytes.length < 20) throw new GlbError('File too short to be a GLB.');
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(0, true) !== GLB_MAGIC) throw new GlbError('Not a GLB file (bad magic).');
  const version = dv.getUint32(4, true);
  if (version !== 2) throw new GlbError(`Unsupported GLB version ${version}.`);
  const length = dv.getUint32(8, true);
  if (length !== bytes.length) throw new GlbError(`GLB header length ${length} does not match the file size ${bytes.length}.`);
  const jsonLength = dv.getUint32(12, true);
  if (dv.getUint32(16, true) !== GLB_CHUNK_JSON) throw new GlbError('The first GLB chunk is not JSON.');
  if (20 + jsonLength > bytes.length) throw new GlbError('The JSON chunk runs past the end of the file.');
  if (jsonLength % 4 !== 0) throw new GlbError('The JSON chunk length is not a multiple of 4.');
  let json: GltfJson;
  try {
    json = JSON.parse(utf8Decode(bytes.subarray(20, 20 + jsonLength))) as GltfJson;
  } catch {
    throw new GlbError('The JSON chunk is not valid JSON.');
  }
  let bin: Uint8Array = new Uint8Array(0);
  let p = 20 + jsonLength;
  if (p < bytes.length) {
    if (p + 8 > bytes.length) throw new GlbError('Truncated chunk header.');
    const binLength = dv.getUint32(p, true);
    const type = dv.getUint32(p + 4, true);
    if (type !== GLB_CHUNK_BIN) throw new GlbError('The second GLB chunk is not BIN.');
    if (p + 8 + binLength > bytes.length) throw new GlbError('The BIN chunk runs past the end of the file.');
    if (binLength % 4 !== 0) throw new GlbError('The BIN chunk length is not a multiple of 4.');
    bin = bytes.subarray(p + 8, p + 8 + binLength);
    p += 8 + binLength;
  }
  if (p !== bytes.length) throw new GlbError('Unexpected data after the GLB chunks.');
  if (!json || typeof json !== 'object' || !json.asset) throw new GlbError('The glTF JSON has no asset.');
  return { json, bin };
}

/** Copies an accessor's data out of the BIN chunk (tightly packed). Throws GlbError when it does not fit. */
export function readAccessor(container: GlbContainer, index: number): Float32Array | Uint32Array {
  const { json, bin } = container;
  const acc = json.accessors?.[index];
  if (!acc) throw new GlbError(`Missing accessor ${index}.`);
  if (acc.bufferView === undefined) throw new GlbError(`Accessor ${index} has no bufferView.`);
  const view = json.bufferViews?.[acc.bufferView];
  if (!view) throw new GlbError(`Accessor ${index} refers to a missing bufferView.`);
  if (view.buffer !== 0) throw new GlbError(`bufferView ${acc.bufferView} does not use the GLB buffer.`);
  const comps = acc.type === 'VEC3' ? 3 : acc.type === 'SCALAR' ? 1 : 0;
  if (!comps) throw new GlbError(`Accessor ${index} has unsupported type ${acc.type}.`);
  if (acc.componentType !== GL_FLOAT && acc.componentType !== GL_UNSIGNED_INT) {
    throw new GlbError(`Accessor ${index} has unsupported component type ${acc.componentType}.`);
  }
  if (view.byteStride !== undefined && view.byteStride !== comps * 4) {
    throw new GlbError(`bufferView ${acc.bufferView} is interleaved.`);
  }
  const start = (view.byteOffset ?? 0) + (acc.byteOffset ?? 0);
  const byteLength = acc.count * comps * 4;
  if (!Number.isInteger(acc.count) || acc.count < 1) throw new GlbError(`Accessor ${index} has an invalid count.`);
  if ((acc.byteOffset ?? 0) + byteLength > view.byteLength || (view.byteOffset ?? 0) + view.byteLength > bin.length) {
    throw new GlbError(`Accessor ${index} runs past its buffer.`);
  }
  // A real copy at offset 0: `slice` on a Node Buffer returns a view into its pool, not a copy.
  const copy = new Uint8Array(byteLength);
  copy.set(bin.subarray(start, start + byteLength));
  return acc.componentType === GL_FLOAT
    ? new Float32Array(copy.buffer, 0, acc.count * comps)
    : new Uint32Array(copy.buffer, 0, acc.count * comps);
}

export interface ParsedGlb {
  generator: string | undefined;
  /** In node (scene) order. */
  parts: GlbPart[];
}

/**
 * Parses a GLB in this viewer's format (contracts section 7) into per-part typed arrays.
 * Throws GlbError when the file is not in that format (node transforms, missing indices,
 * other attribute layouts). Files from other tools need a general glTF loader.
 */
export function parseGlb(data: ArrayBuffer | Uint8Array): ParsedGlb {
  const container = readGlbContainer(data);
  const { json } = container;
  const nodeIndices = json.scenes?.[json.scene ?? 0]?.nodes ?? [];
  const parts: GlbPart[] = [];
  for (const ni of nodeIndices) {
    const node = json.nodes?.[ni];
    if (!node) throw new GlbError(`Scene refers to missing node ${ni}.`);
    if (node.name === undefined) throw new GlbError(`Node ${ni} has no name.`);
    if (node.mesh === undefined) throw new GlbError(`Node ${node.name} has no mesh.`);
    if (node.matrix || node.translation || node.rotation || node.scale) {
      throw new GlbError(`Node ${node.name} has a transform; part nodes must use the identity.`);
    }
    const mesh = json.meshes?.[node.mesh];
    if (!mesh) throw new GlbError(`Node ${node.name} refers to a missing mesh.`);
    let positions: Float32Array | undefined;
    let indices: Uint32Array | undefined;
    let edges: Float32Array | undefined;
    for (const prim of mesh.primitives) {
      const mode = prim.mode ?? MODE_TRIANGLES;
      const pos = prim.attributes.POSITION;
      if (pos === undefined) throw new GlbError(`Part ${node.name}: a primitive has no POSITION.`);
      const posData = readAccessor(container, pos);
      if (!(posData instanceof Float32Array)) throw new GlbError(`Part ${node.name}: POSITION is not float32.`);
      if (mode === MODE_TRIANGLES) {
        if (positions) throw new GlbError(`Part ${node.name}: more than one TRIANGLES primitive.`);
        if (prim.indices === undefined) throw new GlbError(`Part ${node.name}: TRIANGLES primitive without indices.`);
        const idx = readAccessor(container, prim.indices);
        if (!(idx instanceof Uint32Array)) throw new GlbError(`Part ${node.name}: indices are not uint32.`);
        positions = posData;
        indices = idx;
      } else if (mode === MODE_LINES) {
        if (edges) throw new GlbError(`Part ${node.name}: more than one LINES primitive.`);
        if (prim.indices !== undefined) throw new GlbError(`Part ${node.name}: LINES primitive must not be indexed.`);
        edges = posData;
      } else {
        throw new GlbError(`Part ${node.name}: unsupported primitive mode ${mode}.`);
      }
    }
    if (!positions || !indices) throw new GlbError(`Part ${node.name}: no TRIANGLES primitive.`);
    parts.push(edges ? { id: node.name, positions, indices, edges } : { id: node.name, positions, indices });
  }
  return { generator: json.asset.generator, parts };
}
