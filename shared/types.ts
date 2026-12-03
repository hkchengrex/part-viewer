// Hand-written to match schema/model.schema.json and schema/assembly.schema.json
// (contracts sections 6 and 8). scripts/schemas.test.ts checks the fixtures against both.

/** A point or direction in millimetres, model coordinates, Z up. */
export type Vec3 = [number, number, number];

/** A 4x4 matrix as 16 numbers in column-major order (the layout `THREE.Matrix4.fromArray` reads). */
export type Mat4 = number[];

export interface BBox {
  min: Vec3;
  max: Vec3;
}

export type ModelKind = 'cad' | 'mesh';

export interface Part {
  /** FreeCAD object Name (CAD) or unique slug (mesh). Unique within the model. */
  id: string;
  /** FreeCAD Label or file name. Any Unicode text; render as text, never as HTML. */
  label: string;
  /** Bounding box of the stored geometry. */
  bbox: BBox;
  triangles: number;
  /** True when the GLB mesh carries a LINES primitive with the CAD edges. */
  has_edges: boolean;
}

export interface Model {
  schema_version: 1;
  id: string;
  title: string;
  kind: ModelKind;
  units: 'mm';
  glb: 'model.glb';
  /** SHA-256 hex. */
  fingerprint: string;
  /** 0 for mesh models. */
  exporter_version: number;
  bbox: BBox;
  /** Order is the source order and determines colours. */
  parts: Part[];
  /** null when written by the exporter or sent to the server; the validated assembly when served. */
  assembly: Assembly | null;
  warnings: string[];
}

export interface RotateSpec {
  axis: Vec3;
  origin: Vec3;
  angle_deg: number;
}

export interface TranslatePose {
  translate: Vec3;
}
export interface RotatePose {
  /** Rotate first, then translate. */
  rotate: RotateSpec;
  translate?: Vec3;
}
export interface MatrixPose {
  matrix: Mat4;
}
/** `{translate}`, `{rotate, translate?}` (rotate, then translate) or `{matrix}`. */
export type PoseSpec = TranslatePose | RotatePose | MatrixPose;

export interface ExplodeSpec {
  direction: Vec3;
  distance: number;
}

export interface Approach {
  direction: Vec3;
  distance: number;
  rotate?: RotateSpec;
}

export interface Step {
  title: string;
  note?: string;
  parts: string[];
  approach?: Approach;
}

export interface StateDef {
  id: string;
  label?: string;
  poses: Record<string, PoseSpec>;
}

export interface Assembly {
  schema_version: 1;
  /** Allowed and ignored. */
  $schema?: string;
  /** Allowed and ignored. */
  description?: string;
  reference_parts?: string[];
  hidden_parts?: string[];
  placements?: Record<string, PoseSpec>;
  explode?: Record<string, ExplodeSpec>;
  steps?: Step[];
  states?: StateDef[];
}

/** The implicit state every model has; it has no poses. */
export const ASSEMBLED_STATE = 'assembled';

/** Largest explode factor. At 1 a part is offset by its declared distance; the slider goes past it
 * so that a view can be spread further without editing the assembly. */
export const EXPLODE_MAX = 3;

export interface ViewState {
  /** 'assembled' or a declared state id. */
  stateId: string;
  /** 0..EXPLODE_MAX; 1 is the declared distance. */
  explode: number;
  step: { index: number; progress: number } | null;
  /** Animating between states: the pose goes from state `from` (t = 0) to `stateId` (t = 1). */
  stateBlend?: { from: string; t: number };
}

export const DEFAULT_VIEW_STATE: Readonly<ViewState> = Object.freeze({
  stateId: ASSEMBLED_STATE,
  explode: 0,
  step: null,
});

export interface ResolvedPart {
  /** Column-major 4x4 applied to the part's stored geometry. */
  matrix: number[];
  visible: boolean;
}

/** How a model came into the registry. */
export type RegistryOrigin = 'link' | 'upload' | 'mesh';

/** One entry of data/registry.json. Server-side only: `cad` is an absolute path and never leaves the server. */
export interface RegistryEntry {
  id: string;
  title: string;
  kind: ModelKind;
  origin: RegistryOrigin;
  /** ISO 8601 date-time. */
  opened_at: string;
  /** Absolute CAD path, linked models only. */
  cad?: string;
}

/** One entry of `GET /api/models` and of a static `index.json`. */
export interface ModelListEntry {
  id: string;
  title: string;
  kind: ModelKind;
  origin: RegistryOrigin | 'fixture';
  /** ISO 8601 date-time; null for fixtures. */
  opened_at: string | null;
}

/** `GET /api/models/:id/status`. */
export interface ModelStatus {
  state: 'ready' | 'exporting' | 'error';
  message?: string;
}

/** The job file passed to the exporter with `--job` (contracts section 5). */
export interface ExportJob {
  id: string;
  title: string;
  /** Absolute path of the CAD file. */
  cad: string;
  fingerprint: string;
  /** Absolute output folder, data/<id>. */
  out: string;
}

/** The last stdout line of the exporter. */
export type ExportResult =
  | { status: 'ok'; id: string; parts: number; triangles: number; seconds: number; warnings: string[] }
  | { status: 'error'; message: string };
