// Builds a local mesh model (contracts sections 4, 6 and 7) from parsed mesh files: unit and up-axis
// conversion, part ids, the side-by-side layout, the GLB and the model description. Pure: no DOM.

import { positionBounds, writeGlb } from '@shared/glb';
import type { GlbPart } from '@shared/glb';
import { meshModelId, meshSetTitle, slugify, uniqueIds } from '@shared/identity';
import { poseSpecToMatrix, transformPoint } from '@shared/math';
import { sha256Hex } from '@shared/hash';
import type { Assembly, BBox, Model, PoseSpec, Vec3 } from '@shared/types';
import { validateAssembly } from '@shared/validateAssembly';

export type Units = 'mm' | 'cm' | 'm' | 'inch';
export type UpAxis = 'z' | 'y';

export const UNIT_FACTORS: Readonly<Record<Units, number>> = Object.freeze({ mm: 1, cm: 10, m: 1000, inch: 25.4 });
export const UNIT_LABELS: Readonly<Record<Units, string>> = Object.freeze({ mm: 'mm', cm: 'cm', m: 'm', inch: 'inch' });

/** Gap between parts in the side-by-side layout, in millimetres. */
export const SIDE_BY_SIDE_GAP_MM = 10;

export type MeshFormat = 'stl' | 'obj' | 'glb';

/** One part as read from a file, in the file's own coordinates and units. Vertices are shared. */
export interface SourcePart {
  /** Part id written by this viewer (own GLB); kept as it is. */
  fixedId?: string;
  /** Text the id is slugified from when there is no fixed id. */
  idText: string;
  label: string;
  positions: Float32Array;
  indices: Uint32Array;
  /** Edge segments from this viewer's own GLB. */
  edges?: Float32Array;
}

export interface SourceFile {
  name: string;
  format: MeshFormat;
  /** A GLB whose asset.generator is `part-viewer`. */
  ownGlb: boolean;
  parts: SourcePart[];
}

export interface FileDefaults {
  units: Units;
  up: UpAxis;
}

/** The defaults table: STL and OBJ are mm, Z up; this viewer's GLB too; any other GLB is m, Y up. */
export function defaultsFor(file: Pick<SourceFile, 'format' | 'ownGlb'>): FileDefaults {
  if (file.format === 'glb' && !file.ownGlb) return { units: 'm', up: 'y' };
  return { units: 'mm', up: 'z' };
}

/** Import settings of a local model. `null` units or up axis mean each file's default. */
export interface ImportSettings {
  units: Units | null;
  up: UpAxis | null;
  arrange: boolean;
}

export const DEFAULT_IMPORT_SETTINGS: Readonly<ImportSettings> = Object.freeze({ units: null, up: null, arrange: true });

/** The assembly file that came with the set: its name and parsed JSON (validated when the model is built). */
export interface AssemblyInput {
  name: string;
  data: unknown;
}

/** Maps a point in a file's coordinates to millimetres, Z up. Y up: (x, y, z) becomes (x, -z, y). */
export function convertPoint(p: Vec3, scale: number, up: UpAxis): Vec3 {
  return up === 'y' ? [p[0] * scale, p[2] === 0 ? 0 : -p[2] * scale, p[1] * scale] : [p[0] * scale, p[1] * scale, p[2] * scale];
}

export function convertPositions(src: Float32Array, scale: number, up: UpAxis): Float32Array {
  const out = new Float32Array(src.length);
  for (let i = 0; i + 2 < src.length; i += 3) {
    const x = src[i] * scale;
    const y = src[i + 1] * scale;
    const z = src[i + 2] * scale;
    if (up === 'y') {
      out[i] = x;
      out[i + 1] = z === 0 ? 0 : -z;
      out[i + 2] = y;
    } else {
      out[i] = x;
      out[i + 1] = y;
      out[i + 2] = z;
    }
  }
  return out;
}

function boxCorners(b: BBox): Vec3[] {
  const out: Vec3[] = [];
  for (const x of [b.min[0], b.max[0]]) for (const y of [b.min[1], b.max[1]]) for (const z of [b.min[2], b.max[2]]) out.push([x, y, z]);
  return out;
}

function boxOfPoints(points: Vec3[]): BBox {
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const p of points) {
    for (let k = 0; k < 3; k++) {
      if (p[k] < min[k]) min[k] = p[k];
      if (p[k] > max[k]) max[k] = p[k];
    }
  }
  return { min, max };
}

export function unionBoxes(boxes: readonly BBox[]): BBox {
  return boxOfPoints(boxes.flatMap((b) => [b.min, b.max]));
}

/** The box of a converted box: exact, because the conversion is a scale and a quarter turn. */
export function convertBox(b: BBox, scale: number, up: UpAxis): BBox {
  return boxOfPoints(boxCorners(b).map((p) => convertPoint(p, scale, up)));
}

/** Resolves the per-file unit factor and up axis under the settings. */
export function fileConversion(file: Pick<SourceFile, 'format' | 'ownGlb'>, settings: ImportSettings): { scale: number; up: UpAxis } {
  const d = defaultsFor(file);
  return { scale: UNIT_FACTORS[settings.units ?? d.units], up: settings.up ?? d.up };
}

/** The settings the files share by default, or null for a setting on which they differ. */
export function commonDefaults(files: readonly Pick<SourceFile, 'format' | 'ownGlb'>[]): { units: Units | null; up: UpAxis | null } {
  const all = files.map(defaultsFor);
  const units = all.every((d) => d.units === all[0]?.units) ? (all[0]?.units ?? 'mm') : null;
  const up = all.every((d) => d.up === all[0]?.up) ? (all[0]?.up ?? 'z') : null;
  return { units, up };
}

/**
 * Part ids in file order: a fixed id (own GLB) as it is, otherwise `slugify(text, 'part')`; then made
 * unique with `-2`, `-3`.
 */
export function partIds(files: readonly Pick<SourceFile, 'parts'>[]): string[] {
  return uniqueIds(files.flatMap((f) => f.parts.map((p) => p.fixedId ?? slugify(p.idText, 'part'))));
}

/** True when an assembly file declares at least one placement. */
export function declaresPlacements(data: unknown): boolean {
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return false;
  const p = (data as { placements?: unknown }).placements;
  return typeof p === 'object' && p !== null && !Array.isArray(p) && Object.keys(p).length > 0;
}

/**
 * The side-by-side layout: parts in a row along +X with 10 mm gaps, each resting on z = 0 (and starting
 * at y = 0). Expressed as translations applied to the stored geometry; the vertices are not moved.
 */
export function sideBySidePlacements(parts: readonly { id: string; bbox: BBox }[]): Record<string, PoseSpec> {
  const out: Record<string, PoseSpec> = {};
  let x = 0;
  for (const p of parts) {
    const t: Vec3 = [x - p.bbox.min[0], -p.bbox.min[1], -p.bbox.min[2]];
    out[p.id] = { translate: t.map((v) => (Object.is(v, -0) ? 0 : v)) as Vec3 };
    x += p.bbox.max[0] - p.bbox.min[0] + SIDE_BY_SIDE_GAP_MM;
  }
  return out;
}

/** Whether the side-by-side layout applies to a set. */
export function arrangeApplies(partCount: number, assembly: AssemblyInput | null, settings: ImportSettings): boolean {
  return settings.arrange && partCount > 1 && !(assembly && declaresPlacements(assembly.data));
}

interface ConvertedPart {
  id: string;
  label: string;
  bbox: BBox;
  glb: GlbPart;
}

function convertParts(files: readonly SourceFile[], settings: ImportSettings): ConvertedPart[] {
  const ids = partIds(files);
  const out: ConvertedPart[] = [];
  let i = 0;
  for (const f of files) {
    const { scale, up } = fileConversion(f, settings);
    for (const p of f.parts) {
      const id = ids[i++];
      const positions = convertPositions(p.positions, scale, up);
      const edges = p.edges ? convertPositions(p.edges, scale, up) : undefined;
      const bbox = positionBounds(positions)!;
      out.push({ id, label: p.label, bbox, glb: edges ? { id, positions, indices: p.indices, edges } : { id, positions, indices: p.indices } });
    }
  }
  return out;
}

/** Validates the set's assembly file against the parts and adds the layout. Warnings carry no prefix. */
function resolveAssembly(
  parts: readonly { id: string; bbox: BBox }[],
  input: AssemblyInput | null,
  settings: ImportSettings,
): { assembly: Assembly | null; warnings: string[] } {
  let assembly: Assembly | null = null;
  const warnings: string[] = [];
  if (input) {
    const v = validateAssembly(input.data, parts.map((p) => p.id));
    if (v.assembly === null) warnings.push(`The assembly file ${input.name} was ignored: ${v.errors.join('; ')}`);
    else {
      assembly = v.assembly;
      warnings.push(...v.warnings);
    }
  }
  if (arrangeApplies(parts.length, input, settings)) {
    const base: Assembly = assembly ?? { schema_version: 1 };
    assembly = { ...base, placements: sideBySidePlacements(parts) };
  }
  return { assembly, warnings };
}

/** The overall box of the parts in their assembled places (placements applied). */
export function assembledBox(parts: readonly { id: string; bbox: BBox }[], assembly: Assembly | null): BBox {
  const boxes = parts.map((p) => {
    const spec = assembly?.placements?.[p.id];
    if (!spec) return p.bbox;
    const m = poseSpecToMatrix(spec);
    return boxOfPoints(boxCorners(p.bbox).map((c) => transformPoint(m, c)));
  });
  return unionBoxes(boxes);
}

/** The overall size the settings would give, without building the GLB (for the live readout). */
export function previewBox(files: readonly SourceFile[], assembly: AssemblyInput | null, settings: ImportSettings): BBox {
  const ids = partIds(files);
  const parts: { id: string; bbox: BBox }[] = [];
  let i = 0;
  for (const f of files) {
    const { scale, up } = fileConversion(f, settings);
    for (const p of f.parts) parts.push({ id: ids[i++], bbox: convertBox(positionBounds(p.positions)!, scale, up) });
  }
  return assembledBox(parts, resolveAssembly(parts, assembly, settings).assembly);
}

export interface BuiltMeshModel {
  /** With `assembly` filled for local display. Send it with `assembly: null` when saving. */
  model: Model;
  glb: Uint8Array;
  /** The assembly as it applies (validated file plus layout), or null. */
  assembly: Assembly | null;
  /** Assembly validation warnings, without prefix. */
  assemblyWarnings: string[];
}

/** Converts the parsed files into a mesh model (kind `mesh`, exporter_version 0, id from the GLB bytes). */
export function buildMeshModel(files: readonly SourceFile[], assemblyInput: AssemblyInput | null, settings: ImportSettings): BuiltMeshModel {
  const parts = convertParts(files, settings);
  if (parts.length === 0) throw new Error('The files contain no parts.');
  const glb = writeGlb(parts.map((p) => p.glb));
  const title = meshSetTitle(files.map((f) => f.name));
  const { assembly, warnings } = resolveAssembly(parts, assemblyInput, settings);
  const model: Model = {
    schema_version: 1,
    id: meshModelId(title, glb),
    title,
    kind: 'mesh',
    units: 'mm',
    glb: 'model.glb',
    fingerprint: sha256Hex(glb),
    exporter_version: 0,
    bbox: unionBoxes(parts.map((p) => p.bbox)),
    parts: parts.map((p) => ({
      id: p.id,
      label: p.label,
      bbox: p.bbox,
      triangles: p.glb.indices.length / 3,
      has_edges: Boolean(p.glb.edges && p.glb.edges.length > 0),
    })),
    assembly,
    warnings: warnings.map((w) => `assembly: ${w}`),
  };
  return { model, glb, assembly, assemblyWarnings: warnings };
}
