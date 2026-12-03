# Part viewer: interfaces and contracts

All build agents work at the same time. This file is what lets them: it fixes every format, interface, path and allocation that two agents could otherwise disagree on. It is the single source of truth. Build agents never edit it. An agent that finds it wrong or incomplete reports the problem; the orchestrator fixes this file and the kit on `main` and tells the affected agents to merge `main` into their branch.

The contract also exists as code, the **contract kit** (section 13), which is in the repository before any build agent starts. Agents import their interfaces from it, so a mismatch is a compile error.

## 1. Repository layout and ownership

Each path has exactly one owner. No agent edits a path it does not own. Because ownership is disjoint, the agents' branches merge without conflicts.

```
part_viewer/
  package.json, lockfile, tsconfig files, vite and test config  kit
  part_viewer.config.json                                      kit
  docs/                                                        orchestrator
  schema/        model.schema.json, assembly.schema.json       kit
  shared/        types, math, poses, validation, roles, GLB    kit
  fixtures/      committed test models                         kit
  scripts/       validate-model, make-fixtures, fake-exporter  kit
  scripts/open.ts, scripts/open.test.ts                        B server
  scripts/bundle.ts, scripts/serve-static.ts, scripts/bundle.test.ts   H recent and publishing
  exporter/                                                    A exporter (the kit creates version.json and tests/run_tests.py, then hands them over)
  server/                                                      B server (the kit creates a stub, then hands it over)
  web/src/contract/   interfaces, hooks, API client            kit
  web/src/ui/         UI primitives and design tokens          kit
  web/src/app/        app shell: routes, layout, slots         kit (frozen; nobody replaces it)
  web/src/testing/    FakeViewport, test store, test feature   kit
  web/e2e/support/, web/e2e/conformance.spec.ts                kit
  web/src/core/       core store and viewport implementation   C viewer core (starts from the kit skeleton)
  web/src/features/parts/, dimensions/                         C viewer core (parts starts from a kit placeholder)
  web/src/features/assembly/                                   D assembly playback
  web/src/features/open/                                       E opening files
  web/src/features/measure/, references/, section/, views/     F measurement and inspection
  web/src/features/authoring/                                  G assembly authoring
  web/src/features/recent/                                     H recent and publishing
  web/e2e/<owner area>.spec.ts, web/e2e/assets/                the agent whose feature it tests
  examples/<sample>/                                           D assembly playback
  data/, overrides/, test-results/, .worktrees/                generated, gitignored
```

There is no shared file that several agents append to. Features are discovered automatically (section 10).

## 2. Configuration and ports

`part_viewer.config.json`, all keys optional, defaults shown:

```json
{
  "freecadPython": "C:/Program Files/FreeCAD 1.1/bin/python.exe",
  "port": 5180,
  "overridesDir": "overrides"
}
```

The app has no projects folder and scans nothing. A model exists only because someone opened it (section 4).

Environment overrides: `PORT` (server), `VITE_PORT` (dev server), `PART_VIEWER_DATA_DIR`, `PART_VIEWER_OVERRIDES_DIR`, `PART_VIEWER_EXPORTER` (the exporter command without its `--job <file>` arguments, which the server appends; split on whitespace, double quotes group an argument).
Each build agent works in its own git worktree at `.worktrees/<agent>/` on branch `agent/<agent>`, created by the orchestrator from the committed kit. `.worktrees/` is gitignored and excluded from every TypeScript, Vite, Vitest and Playwright glob, so the main checkout never picks up a worktree's files. Agents share one machine, so each uses its own ports and its own temporary data directories:

| Agent | Worktree and branch name | `PORT` | `VITE_PORT` |
|---|---|---|---|
| A exporter | `exporter` | none | none |
| B server | `server` | 5181 | 5191 |
| C viewer core | `core` | 5182 | 5192 |
| D assembly playback | `assembly` | 5183 | 5193 |
| E opening files | `open` | 5184 | 5194 |
| F measurement | `measure` | 5185 | 5195 |
| G authoring | `authoring` | 5186 | 5196 |
| H recent and publishing | `recent` | 5187 | 5197 |
| Kit agents and verifiers, main checkout | none | 5180 | 5173 |

One dev server per agent is enough: the data mode is chosen at run time (section 10), not at build time.

## 3. Coordinates, units, matrices

- Millimetres. Right-handed world with **Z up**, as in FreeCAD. The viewer sets the camera up vector to +Z. Nothing is converted to Y-up.
- `model.glb` stores positions in millimetres, Z up. This deviates from the glTF convention on purpose; the file is consumed only by this viewer.
- A matrix is 16 numbers in **column-major** order, the layout `THREE.Matrix4.fromArray` reads.
- Part geometry is stored in the pose it has in the source file. Every pose is a matrix applied to that stored geometry.

## 4. Input sets, opening, identity

A model is created from an **input set**: the files someone opened together. No gallery, no folder scan, no project directory.

### File roles

| Role | Detection |
|---|---|
| CAD file | extension `.FCStd`, `.step`, `.stp` (case-insensitive) |
| Mesh file | extension `.stl`, `.obj`, `.glb` (case-insensitive) |
| Assembly file | a JSON file whose name ends in `.assembly.json`; or JSON whose root is an object with `schema_version === 1` and either at least one of `steps`, `states`, `explode`, `placements`, `reference_parts`, `hidden_parts`, or no other key besides `$schema` and `description` |
| Ignored | any other file, including other JSON |

JSON is read with a BOM-tolerant UTF-8 decoder. `.3mf` is refused with a message naming the supported formats; a set that contains a `.3mf` file is refused whole. Role detection and set validation are in `shared/roles.ts` and `shared/inputSet.ts` and are used by both the browser and the server.

### Valid input sets

- **CAD set**: exactly one CAD file and at most one assembly file. Model kind `cad`.
- **Mesh set**: one or more mesh files and at most one assembly file. Model kind `mesh`. Converted in the browser.
- **Assembly file alone**: valid only when a model is open; it is applied to that model.

Refused, each with its own message: CAD mixed with mesh files, more than one CAD file, more than one assembly file, an assembly file alone with no model open, no usable file.

### Ways to open

1. **Drop or pick files in the browser.** A mesh set opens immediately, without the server, at `#/local`, and can be saved to the viewer. A CAD set is uploaded, exported once, and the uploaded CAD file is then deleted: the viewer keeps only the exported model. A dropped model is a snapshot; to refresh it, drop the file again.
2. **Open by path**: `npm run open -- <path>` or `POST /api/open`. `<path>` is a CAD file, or a folder that directly contains exactly one CAD file (otherwise an error listing the candidates). The server links to the file in place, reads it only, and re-exports when it changes. The assembly file is `<CAD file stem>.assembly.json` in the same folder, when present.
3. **Open recent**: a menu of models opened before.

### Identity and registry

- **Title**: the CAD file stem, or for a mesh set the first file's stem plus ` +N` when there are N more. `_` and `-` become spaces.
- **Slug** (`slugify` in `shared/identity.ts`): lower-case the text; replace every run of characters outside `[a-z0-9]` with one `-`; trim `-` from both ends; if the result is empty use the fallback (`model` for a model, `part` for a part).
- **Id**: `<slug of title>-<hash8>`, where `hash8` is the first 8 hex digits of a SHA-256 of: the lower-cased absolute CAD path with `/` separators (linked); the CAD file's bytes (upload); the GLB's bytes (mesh). Opening the same thing again yields the same id.
- Hashing uses `sha256Hex` from `shared/hash.ts`, a pure implementation that works in Node and in a browser page served over plain HTTP.
- Fixture ids start with `fixture-`.
- `data/registry.json` holds one entry per opened model: `{id, title, kind, origin: "link" | "upload" | "mesh", opened_at, cad?}`. `opened_at` is an ISO 8601 UTC string. `cad` is the absolute path and exists only for linked models. Absolute paths stay on the server; no API response and no page shows them.

### Storage

Everything the viewer stores for a model is in `data/<id>/`:

| File | Linked | Upload | Mesh |
|---|---|---|---|
| `model.json`, `model.glb` | export cache, rebuilt when the source changes | the only copy | the only copy |
| `input.assembly.json` | not used (read in place beside the CAD file) | the assembly file that came with the upload | the assembly sent with the save |

The uploaded CAD file is written to a temporary folder inside `data/`, exported, and deleted whether the export succeeds or fails. Job files and exporter logs live in `data/_jobs/` and `data/_logs/`, never in a served folder. Removing a model deletes its registry entry, its `data/<id>/` folder and its override. Linked source files are never deleted or modified.

## 5. Exporter CLI

Runs under FreeCAD's interpreter. Standard library, FreeCAD modules and NumPy only. No GUI is started.

```
"<freecadPython>" exporter/export_model.py --job <job.json>
"<freecadPython>" exporter/export_model.py --wait
```

`--wait` loads FreeCAD, then reads the path of one job file (UTF-8, one line) from standard input and exports it exactly as `--job` does; it ends with exit code 0 and no output when the input closes without a job. The server keeps one such process started ahead of the next export (it starts one when it begins to listen and after each export), so an export does not pay for the start-up. Each process handles one job. `PART_VIEWER_EXPORTER` commands are never started with `--wait`.

Job file (UTF-8):

```json
{
  "id": "desk-vise-9f8e7d6c",
  "title": "desk vise",
  "cad": "C:/abs/path/desk_vise.FCStd",
  "fingerprint": "<sha256 hex>",
  "out": "C:/abs/part_viewer/data/<id>"
}
```

Behaviour:

- Open the CAD file read-only. Never `recompute`, never save, never write next to the source.
- Write `model.glb` and `model.json` into `out` through temporary files and an atomic rename. Nothing else is written.
- Every file is read and written as UTF-8. The last stdout line is one JSON object, ASCII-only (`ensure_ascii`): `{"status":"ok","id":...,"parts":N,"triangles":N,"seconds":S,"warnings":[...]}` or `{"status":"error","message":"..."}`. Exit code 0 or 1. Everything else goes to stderr.
- One meshing rule for every model, no flag, no per-model setting: no surface is further than `ACCURACY_MM = 0.005` from the CAD shape (FreeCAD's linear deflection), so a curve gets as many segments as its radius needs; `MAX_TURN_RAD = 0.4` (FreeCAD's angular deflection) is the floor for features so small that fewer segments would do, about 32 per turn. A part larger than 250 mm uses 1/50 000 of its size instead of 0.005 mm. Meshing goes through `MeshPart.meshFromShape`.
- Edge lines are the borders between the shape's faces, taken from the mesh itself (mesh edges whose two triangles come from different faces, or that have one triangle only). Seams are left out. The lines lie exactly on the mesh.
- A plain FreeCAD file is read straight from its archive (`exporter/fcstd.py`): `Document.xml` gives the objects, their containers, visibility, placement and label, and each selected object's finished shape is read from its own BRep file. The selection and placement rules are the ones below. A file with anything this short way does not know (a link, a container or object type outside bodies, Part features, `App::Part` and groups, a missing property) is opened as a FreeCAD document instead; so is every STEP file. Both ways must give the same parts: `npm run compare-readers -- <root>` checks that on real files.
- The exporter is geometry-only. It reads no assembly file, no colours and no print settings, and writes `"assembly": null`.
- `exporter/version.json` holds `{"exporter_version": 2}`. The exporter writes that number into `model.json`; the server reads the same file to build fingerprints. Agent A raises it whenever exported output changes.

Part selection:

- **FCStd**: every object that has a shape with at least one face and that is shown. An object is shown when its own `Visibility` property (the App property, readable without the GUI) is true and the same holds for every container above it (`App::Part`, groups, bodies). The exporter does not read `GuiDocument.xml`.
- For a PartDesign body, take the body; never its individual features, whatever their own visibility.
- A link (`App::Link`) is one part; its shape comes from `Part.getShape(obj)`.
- **STEP**: import into a new in-memory document; take every leaf object whose shape has faces.
- **World position**: take a copy of the object's shape and *set* its placement to `obj.getGlobalPlacement()`. `obj.Shape` already includes the object's own placement, so multiplying the global placement onto it moves the part twice.
- An object with an unusable shape is skipped and named in `warnings`. It never aborts the export. No part at all is an error.

## 6. `model.json`

Formal schema: `schema/model.schema.json`.

```json
{
  "schema_version": 1,
  "id": "desk-vise-9f8e7d6c",
  "title": "desk vise",
  "kind": "cad",
  "units": "mm",
  "glb": "model.glb",
  "fingerprint": "<sha256 hex>",
  "exporter_version": 1,
  "bbox": {"min": [0, 0, 0], "max": [10, 10, 10]},
  "parts": [
    {
      "id": "Pinion",
      "label": "Pinion",
      "bbox": {"min": [0, 0, 0], "max": [1, 1, 1]},
      "triangles": 1234,
      "has_edges": true
    }
  ],
  "assembly": null,
  "warnings": []
}
```

- `kind`: `cad` or `mesh`.
- `parts[].id`: the FreeCAD object `Name` for CAD sources; for mesh sources the slug of the file stem or mesh node name, made unique with a `-2`, `-3` suffix. Unique within the model. Part order is the order in the source file and determines colours.
- `parts[].label`: the FreeCAD `Label`, or the file name. May contain any Unicode text.
- `bbox`: of the stored geometry. The model `bbox` covers all parts.
- `fingerprint`, `exporter_version`: for CAD models as in sections 5 and 9. For mesh models `fingerprint` is the SHA-256 of the GLB bytes and `exporter_version` is 0.
- `assembly`: `null` in everything written by the exporter or sent to the server. The server, the bundle script and the fixtures fill it with the validated assembly data when the model is served.
- `warnings`: human-readable strings; assembly validation warnings carry the prefix `assembly: `.
- No absolute paths anywhere in the file.

## 7. `model.glb`

- glTF 2.0 binary, one scene, `asset.generator` equal to `part-viewer`. One node per part, node `name` equal to the part id, identity transform.
- Each part mesh has one `TRIANGLES` primitive: `POSITION` float32 and uint32 indices. No normals, materials or UVs.
- When CAD edges are available the mesh has a second primitive, mode `LINES`, with the discretised B-rep edges: its own `POSITION` float32 accessor, **no indices**, vertices in pairs (one pair per segment). `has_edges` is then true. Otherwise the viewer derives edges at a 30 degree crease angle.
- All positions finite. Every `POSITION` accessor carries `min` and `max`.

`shared/glb.ts` writes and parses this format in both Node and the browser.

## 8. Assembly file

Formal schema: `schema/assembly.schema.json`. Optional, and declared by the model's author. The viewer derives nothing from geometry: a part with no declared motion does not move.

A model's assembly comes from one of two places, and the second replaces the first **whole**:

1. The input set's assembly file: `<stem>.assembly.json` beside a linked CAD file (read in place), or `data/<id>/input.assembly.json` for an upload or a saved mesh model.
2. The override `<overridesDir>/<model-id>.json`: saved from the viewer, or applied by dropping an assembly file onto the open model. While an override exists, the input set's file is not used.

The server validates the chosen file each time it serves a model. An assembly change never triggers a CAD export.

```json
{
  "schema_version": 1,
  "reference_parts": ["RefBearingLower", "RefMotor"],
  "hidden_parts": ["FitCoupon"],
  "placements": {
    "spacer": {"translate": [0, 0, 12]}
  },
  "explode": {
    "Platform": {"direction": [0, 0, 1], "distance": 60}
  },
  "steps": [
    {
      "title": "Seat the lower bearing",
      "note": "Press until flush.",
      "parts": ["RefBearingLower"],
      "approach": {"direction": [0, 0, 1], "distance": 40}
    },
    {
      "title": "Twist the lid on",
      "parts": ["Lid"],
      "approach": {
        "direction": [0, 0, 1], "distance": 20,
        "rotate": {"axis": [0, 0, 1], "origin": [0, 0, 0], "angle_deg": 45}
      }
    }
  ],
  "states": [
    {"id": "open", "label": "Lid open", "poses": {"Lid": {"translate": [0, 80, 0]}}}
  ]
}
```

Every top-level key except `schema_version` is optional; `{"schema_version": 1}` is a valid, empty assembly. Inside an entry: `rotate` needs `axis`, `origin` and `angle_deg`; a step needs `title` and `parts` (`note` and `approach` are optional; a step without `approach` shows its parts in place); a state needs `id` and `poses` (`label` is optional and defaults to the id); `explode` entries and `approach` need `direction` and `distance`. The top-level keys `$schema` and `description` are allowed and ignored. Any other unknown top-level key is a schema error.

Semantics:

- Every key refers to parts by part id.
- A **pose spec** is `{"translate": [x,y,z]}`, `{"rotate": {"axis", "origin", "angle_deg"}, "translate"?}` (rotate, then translate) or `{"matrix": [16 numbers]}`.
- `reference_parts`: parts that are not printed (bought hardware, electronics). Drawn translucent and tagged in the parts list.
- `hidden_parts`: parts that are not part of the product (coupons, test pieces). Hidden when the model opens; the user can show them.
- `placements`: where a part belongs in the assembled product, applied to its stored geometry. Default identity. CAD sources rarely need it; mesh sets use it to bring loose files together.
- `states[].poses`: a part's pose in that state, applied on top of its assembled pose. The implicit state `assembled` has none.
- `steps`: ordered; a part appears in at most one step. At progress `u` (0 start, 1 seated) a step part is offset by `direction` (normalised) times `distance * (1 - u)`, and rotated by `angle_deg * (1 - u)` about `axis` through `origin` when `rotate` is given.
- `explode`: at factor `f` (0 to `EXPLODE_MAX` = 3) a part is offset by `direction` (normalised) times `distance * f`. At 1 the part is at its declared distance; the slider runs to 300 % so a view can be spread further without editing the assembly. A part without an entry uses its step's approach direction and distance (translation only). A part in neither does not move.
- Moving between two states is animated by interpolating each part's state pose: position linearly, rotation by quaternion slerp.
- Pose of a part: `stateOffset * explodeOffset * stepOffset * placement`, each factor the identity when it does not apply. In step mode, parts of later steps are not visible; parts in no step are visible and seated.
- Distances in millimetres, directions in the model's coordinates. A zero-length direction moves nothing and is reported as a warning.
- Edge cases: `explode` is clamped to 0..`EXPLODE_MAX`; step `progress` and `stateBlend.t` are clamped to 0..1. An unknown `stateId` acts as `assembled`. A step index past the last step seats every part. A declared state with the id `assembled` is dropped with a warning.

Validation (`shared/validateAssembly.ts`): schema, then every referenced part must exist. An unknown part produces a warning naming it and that entry is dropped; the rest still applies. A file that is not valid JSON or fails the schema is ignored whole, with a warning.

`shared/poses.ts` is the executable form of these semantics: `resolvePoses(model, assembly, view)`.

## 9. Server API

JSON over HTTP, bound to `127.0.0.1`. Every error is `{"error": "<message>"}` with the status shown below. Messages never contain a path. Typed client: `web/src/contract/api.ts`.

Only the viewer's own page may change anything. A POST, PUT, DELETE or PATCH on `/api/*` is refused with 403 when it carries an `Origin` that is not the server's or the dev server's own (`http://127.0.0.1:<port>` or `http://localhost:<port>`), or `Sec-Fetch-Site: cross-site`; when a browser header is present, `Host` must also be `127.0.0.1:<port>` or `localhost:<port>` for `/api/*` and `/data/*`. Requests with no browser header (the command line, `npm run open`) pass. A JSON body over 10 MB is refused with 400 and a message naming the limit.

| Method and path | Request | Success | Errors |
|---|---|---|---|
| `GET /api/health` | | 200 `{"ok": true}` | |
| `GET /api/models` | | 200 `[{id, title, kind, origin, opened_at}]`, newest first. With `?fixtures=1` the fixtures are appended, with origin `"fixture"` and `opened_at` null. | |
| `POST /api/open` | `{"path": "<absolute path>"}` | 200 `{"id"}`. Resolves per section 4 and registers a linked model. Does not export. | 400 |
| `POST /api/upload` | Multipart field `files`: one CAD file and an optional assembly file | 200 `{"id"}`, sent **after** the export has finished and the uploaded CAD file has been deleted. Uploading the same file again (same name and bytes) returns the same id without exporting. | 400 invalid set (the shared refusal message); 413 over 200 MB; 500 export failed (nothing is registered) |
| `POST /api/meshes` | Multipart: `model` (JSON text, `assembly` null), `glb` (file), optional `assembly` (JSON text) | 200 `{"id"}`. Stores a browser-converted mesh model. Idempotent. | 400 invalid model, GLB or id |
| `GET /api/models/:id` | | 200 the model, with `assembly` filled and validated. Updates `opened_at`. Or **202 `{"state": "exporting"}`** when the model is stale: the server starts the export if none is running and returns at once. | 404 unknown id; 500 the export failed, or the source file is gone, and no earlier export exists |
| `GET /api/models/:id/status` | | 200 `{"state": "ready" \| "exporting" \| "error", "message"?}`: `exporting` while an export runs, `error` while the current fingerprint's failure is remembered, otherwise `ready`. Never starts an export. | 404 |
| `GET /data/:id/model.glb` | | 200 the GLB; clients add `?v=<fingerprint>`. This route serves that one file name only. | 404 |
| `PUT /api/models/:id/assembly` | An assembly object | 200 `{"assembly": Assembly, "warnings": string[]}`: the validated result that the next `GET` will carry. The warnings here are the validator's, without the `assembly: ` prefix. Writes the override. No export. | 400 schema errors, as readable text; 400 for a linked model that has never been exported (there are no parts to check against yet); 404 |
| `DELETE /api/models/:id/assembly` | | 200 `{"assembly": Assembly \| null, "warnings": string[]}`: what applies now that the override is gone. | 404 |
| `DELETE /api/models/:id` | | 204, no body. Removes the model per section 4. | 400 for a fixture; 404 |

Loading protocol, the same in the real server, the API mock and the client:

- The client calls `GET /api/models/:id`. On 202 it polls `/status` every 100 ms until the state is `ready` or `error`, then calls `GET /api/models/:id` again.
- Concurrent requests for a stale model share one export.
- When an export fails and an earlier export exists, `GET` returns 200 with the earlier model plus the warning `Export failed: <message>. Showing the last good export.` With no earlier export it returns 500 with the exporter's message.
- A failure is remembered for the fingerprint it failed on. The server does not retry until the source file changes or the server restarts, so a client never loops.
- A linked model whose CAD file is gone: 200 with the last export plus the warning `Source file not found: <file name>.`, or 500 with that message when there is no export.
- An uploaded model made by an older exporter version cannot be re-exported (its CAD file was deleted). It is served as it is, with the warning `Exported by an older version of the viewer. Drop the file again to refresh it.`
- Fixtures are always served by id, whether or not they are listed.

Fingerprint: for a linked model, SHA-256 over the exporter version and the CAD file's absolute path, size and modification time in nanoseconds; for an upload, SHA-256 over the exporter version and the SHA-256 of the CAD bytes. A linked model is stale when its cached `model.json` is missing or carries a different fingerprint. Mesh models need no export. Client file names are sanitised and never used as paths.

The exporter is invoked exactly as section 5 says. For tests, `scripts/fake-exporter.ts` (kit) honours the same CLI and writes a fixture model.

## 10. Viewer contracts

React 18, zustand, Three.js used imperatively. Interfaces live in `web/src/contract/` (kit) and are imported from there by everyone.

### Pose resolver (`shared/poses.ts`, kit, pure)

```ts
interface ViewState {
  stateId: string;                           // 'assembled' or a declared state id
  explode: number;                           // 0..EXPLODE_MAX (3); 1 is the declared distance
  step: { index: number; progress: number } | null;
  stateBlend?: { from: string; t: number };  // animating between states: pose goes from state `from` (t = 0) to `stateId` (t = 1)
}
interface ResolvedPart { matrix: number[]; visible: boolean; }
function resolvePoses(model: Model, assembly: Assembly | null, view: ViewState): Map<string, ResolvedPart>;
```

### Core store (`web/src/contract/store.ts`; implemented by C)

One shared zustand store. Features keep their private state in their own stores inside their folders.

```ts
interface CoreState {
  status: 'empty' | 'loading' | 'exporting' | 'ready' | 'error';   // 'ready' only once the parts are in the scene and posed
  error: string | null;
  model: Model | null;
  source: 'server' | 'local' | null;         // 'server': loaded by id through the API client; 'local': built in the browser
  hidden: ReadonlySet<string>;               // part ids; initialised from the assembly's hidden_parts
  isolated: string | null;
  hovered: string | null;
  selected: string | null;
  view: ViewState;
  assemblyOverride: Assembly | null;         // when set, used instead of model.assembly (authoring draft)
  tool: null | 'measure' | 'authoring';      // the one feature that currently owns canvas pointer input
  effectiveAssembly(): Assembly | null;      // assemblyOverride ?? model.assembly
  openModel(id: string): Promise<void>;
  openLocalModel(model: Model, glb: ArrayBuffer): Promise<void>;
  reloadModel(): Promise<void>;
  closeModel(): void;
  setHidden(partId: string, hidden: boolean): void;
  setIsolated(partId: string | null): void;
  setHovered(partId: string | null): void;
  setSelected(partId: string | null): void;
  setViewState(patch: Partial<ViewState>): void;
  setAssemblyOverride(a: Assembly | null): void;
  setTool(tool: CoreState['tool']): void;
}
```

The core recomputes `resolvePoses(model, effectiveAssembly(), view)` whenever any input changes and applies the result. Opening, reloading or closing a model resets `view`, `hidden`, `isolated`, `hovered`, `selected`, `assemblyOverride` and `tool`, and aborts every running animation.

### Viewport (`web/src/contract/viewport.ts`; implemented by C)

```ts
interface Viewport {
  readonly domElement: HTMLElement;          // receives pointer events
  readonly scene: THREE.Scene;
  readonly camera: THREE.Camera;             // a getter: the current camera. It is a different object after setProjection; never cache it.
  readonly overlay: THREE.Group;             // features add helper objects here; never to scene directly
  getPart(partId: string): { group: THREE.Group; mesh: THREE.Mesh } | undefined;
  getPartBox(partId: string): THREE.Box3;    // in the current pose
  getVisibleBox(): THREE.Box3;               // visible parts, current poses
  pick(clientX: number, clientY: number): { partId: string; point: THREE.Vector3; normal: THREE.Vector3; face: [THREE.Vector3, THREE.Vector3, THREE.Vector3] } | null;
  project(world: THREE.Vector3): { x: number; y: number };   // client coordinates
  setHighlight(source: string, partIds: string[]): void;      // one highlight set per source; empty clears
  createLabel(text: string): { position: THREE.Vector3; setText(t: string): void; setVisible(v: boolean): void; dispose(): void };
  fit(box?: THREE.Box3): void;
  setView(view: 'iso' | 'front' | 'back' | 'left' | 'right' | 'top' | 'bottom'): void;
  setProjection(p: 'perspective' | 'orthographic'): void;
  getProjection(): 'perspective' | 'orthographic';
  mmPerPixel(): number | null;               // orthographic only
  setClipping(planes: THREE.Plane[]): void;
  setOrbitEnabled(enabled: boolean): void;
  animate(durationMs: number, onUpdate: (t: number) => void, opts?: { signal?: AbortSignal }): Promise<void>;
  requestRender(): void;                     // rendering is on demand; nothing renders while idle
  onBeforeRender(cb: () => void): () => void;
}
```

Rules every feature follows:

- Call `requestRender()` after changing anything visible. Use `animate` for every timed change. Never start a free-running loop.
- **`animate`**: calls `onUpdate` with an eased `t` from 0 to 1, renders each frame, and resolves after the call with `t = 1`. Animations are independent and run concurrently; starting one never cancels another. When `signal` aborts, no further `onUpdate` call is made and the promise rejects with a `DOMException` named `AbortError`. Opening, reloading or closing a model aborts every running animation the same way. A feature that replaces its own animation (a new step while one is playing) aborts the old one through its own signal.
- Add scene helpers only under `overlay` and remove them on dispose. Text in the scene only through `createLabel`.
- Only overlay objects that are drawn (visible through their whole ancestor chain, with a material that draws) count toward the near and far planes, and only within max(largest part size, 100 mm) of the parts. Objects further out may be clipped. Never place an overlay object at a depth taken from the camera's near or far plane (for example by unprojecting at a fixed NDC depth); place it relative to the parts or the camera target.
- **Pointer ownership**: the core handles hover and click selection while `tool` is `null`. A feature that needs canvas clicks sets `tool` to its value, listens on `domElement` while it holds the tool, and releases it with `setTool(null)`. Setting a tool ends the previous one; every tool feature watches `tool` and cleans up when it loses it. `Escape` releases the current tool.
- **Orbit, pan and zoom always stay with the core**, also while a tool is held, so the user can turn the model while measuring or editing. A tool therefore treats a press as a click only when the pointer moved less than 4 px between down and up (the kit's `isClick` helper); a drag is the camera's.
- The section plane is a display mode, not a tool: it never sets `tool`.
- Dragging something in the scene: `setOrbitEnabled(false)` during the drag, restored on release.
- A feature may claim a `pointerdown` in the capture phase when it lands on one of its own overlay objects (for example a draggable reference object), and must stop its propagation so the core does not also select or orbit.
- Overlay objects are never returned by `pick` and never counted in `getPartBox` or `getVisibleBox`.
- While clipping planes are set, the viewport itself draws parts double-sided with darkened back faces and clips edge lines with the same planes. Overlay objects and the grid are not clipped. Clearing the planes restores the normal appearance exactly.

### Features (`web/src/contract/feature.ts`, `web/src/contract/hooks.ts`)

```ts
interface Feature {
  id: string;
  init?(ctx: { viewport: Viewport; store: StoreApi<CoreState> }): () => void;   // returns a disposer
  toolbar?: { slot: ToolbarSlot; Component: React.FC; order?: number }[];
  panels?: { slot: PanelSlot; Component: React.FC; order?: number }[];
  bottomBar?: React.FC;
}

// Inside any feature component:
function useCore<T>(selector: (state: CoreState) => T): T;   // subscribes to the core store
function useViewport(): Viewport;
function useCoreStore(): StoreApi<CoreState>;                // for calls outside render
```

Each feature folder default-exports a `Feature` from `web/src/features/<name>/index.ts`. The app shell collects them with `import.meta.glob('../features/*/index.ts', { eager: true })`, calls each `init` once the viewport exists, and renders every component inside a provider that the hooks read. Nobody edits a registry. Feature components reach the store and the viewport only through these hooks or through the `ctx` passed to `init`; no feature keeps its own module-level reference.

**The app shell is part of the kit and is frozen.** It owns the routes, the layout, slot rendering, feature discovery, the loading, exporting and error displays (with a retry button), the drop hint on the empty start page, the `Escape` shortcut and the test hook. It obtains the store and the viewport from two factories that `web/src/core/index.ts` exports and whose types are in `web/src/contract/core.ts`:

```ts
function createCoreStore(deps: { api: ApiClient }): StoreApi<CoreState>;
function createViewport(container: HTMLElement, store: StoreApi<CoreState>): Viewport & { dispose(): void };
```

Agent C replaces what is behind those two factories and nothing else of the shell.

**Toolbar slots**, left to right, with their owners. The toolbar is one row that never wraps and has no overflow menu, so each slot holds exactly the controls listed. Apart from "Open files", toolbar controls are icon buttons with a tooltip (`IconButton`, `ToggleButton` or a `Menu` trigger). Icons come from `lucide-react`.

| Slot | Controls | Owner |
|---|---|---|
| `open` | Open files (icon and text) | E |
| `recent` | Open recent (menu), Close model | H |
| `view` | Fit, Views (menu), Projection (toggle) | F |
| `display` | Grid (toggle), Dimensions (toggle) | C |
| `tools` | Measure (toggle, order 1), Section (toggle, order 2), Reference objects (menu, order 3) | F |
| `assembly` | Edit assembly (toggle) | G |
| `end` | Import settings, Save model (both only for a local model) | E |

Within a slot, entries are sorted by `order` (default 0) and then by feature id. Only the `tools` slot, which three of agent F's features share, needs explicit orders.

**Left panel slots**, top to bottom: `info` (C), `measurements` (F), `authoring` (G), `parts` (C), `steps` (D). The two tool slots render nothing until their tool is in use, and sit above the long lists so that their controls are in view when it is. The panel is 300 px wide, scrolls as a whole, and is shown only when a model is open.

**Bottom bar**: assembly playback (D). G puts its controls in its panel, not in the bottom bar.

**Keyboard**, registered through `useShortcut(key, handler, {when?})` from `web/src/ui/` (kit):

| Key | Action | Owner |
|---|---|---|
| `f` | Fit | F |
| `0` `1` `3` `7` | Iso, front, right, top | F |
| `5` | Toggle projection | F |
| `g` / `d` | Grid / dimensions | C |
| `h` / `i` | Hide / isolate selected part | C |
| `Escape` | Release tool, else clear isolation, else clear selection | kit (app shell) |
| `m` | Measure tool | F |
| `x` | Section | F |
| `ArrowLeft` / `ArrowRight` | Previous / next step | D |
| `Space` | Play or pause steps | D |
| `w` / `e` | Gizmo translate / rotate, edit mode only | G |
| `Ctrl+z`, `Ctrl+y`, `Ctrl+Shift+z` | Undo, redo, edit mode only | G |

`useShortcut` rules:

- Key strings are written exactly as in the table: a `KeyboardEvent.key` value, with a single letter in lower case and the space bar as `Space`, optionally prefixed by `Ctrl+` and then `Shift+`. Letters match in either case.
- A shortcut without `Ctrl` does not fire while Ctrl, Alt or Meta is held.
- Registering the same key twice throws in development.
- No shortcut fires while focus is in a text field, a select or a content-editable element, or while a `Dialog` or `Menu` is open. Those primitives handle `Escape` themselves.
- `Space` and the arrow keys also do not fire while a button, slider, checkbox or other interactive control has focus; the control keeps its native behaviour.

### Shared UI (`web/src/ui/`, kit)

Every control is built from these primitives so that parts written by different agents look and behave alike: `Button`, `IconButton`, `ToggleButton`, `Menu`, `Select`, `Slider`, `NumberField`, `TextField`, `Checkbox`, `Dialog`, `ConfirmDialog`, `Tooltip`, `PanelSection`, `Notice` (info, warning, error), `EmptyState`, `Progress`. Design tokens (spacing, colours, type sizes, radii) are CSS variables in `web/src/ui/tokens.css`. Features do not define their own colours, fonts or control styles. Every interactive control has a visible label or a tooltip, and is reachable by keyboard.

Text conventions (`shared/format.ts`):

- Sentence case.
- `formatMm(value, decimals = 1)`: rounds to `decimals` places and drops trailing zeros: `40 mm`, `12.5 mm`, `24.26 mm` (with `decimals = 2`).
- `formatDeg(value)`: one decimal, trailing zero dropped: `90°`, `22.5°`.
- `formatSize(box)`: `40 x 30 x 15 mm`.
- Everything shows one decimal, except the measurement panel, which uses two.

### Appearance

- One colour mode. Part `i` in `model.parts` takes entry `i` of the fixed 12-colour palette in `shared/palette.ts`; beyond 12, hues continue by the golden angle at fixed saturation and lightness.
- Reference parts use their palette colour at 35 % opacity and carry a "reference" tag in the parts list.
- Dark edge lines on every part. Light neutral background.

### Data access (`web/src/contract/api.ts`)

One client object `api` of type `ApiClient`:

```ts
interface ApiClient {
  readonly canWrite: boolean;
  listModels(): Promise<ModelListEntry[]>;
  openPath(path: string): Promise<{ id: string }>;
  upload(files: File[]): Promise<{ id: string }>;                 // resolves when the export has finished
  saveMesh(model: Model, glb: ArrayBuffer, assembly?: Assembly): Promise<{ id: string }>;
  getModel(id: string): Promise<{ state: 'ready'; model: Model } | { state: 'exporting' }>;
  getStatus(id: string): Promise<{ state: 'ready' | 'exporting' | 'error'; message?: string }>;
  glbUrl(id: string, fingerprint: string): string;
  putAssembly(id: string, assembly: Assembly): Promise<{ assembly: Assembly; warnings: string[] }>;
  deleteAssembly(id: string): Promise<{ assembly: Assembly | null; warnings: string[] }>;
  deleteModel(id: string): Promise<void>;
}
class ApiError extends Error { status: number; }   // thrown for every non-2xx answer, with the server's message
```

Two backends behind it, chosen **at run time**, in this order:

1. `window.__PV_DATA__ = { mode: 'static', base: '<url>' }`, set by a script tag in `index.html` (the static bundle does this).
2. The page URL's query string: `?data=static` with an optional `&base=<url>` (default `/fixtures/`). Used by tests.
3. Otherwise `api` mode: the endpoints in section 9.

`static` mode reads files under the base URL: `index.json` (the `GET /api/models` list), `<id>/model.json` (assembly filled), `<id>/model.glb`. `api.canWrite` is false and the writing members throw; features that need the server hide themselves or fall back to a file download. Opening mesh files locally still works. The app is built once, with a relative base path, and the same build serves both modes.

### Routes and layout

`#/` an empty model space (toolbar and a hint to drop files); `#/m/<id>` a served model; `#/local` a model built in the browser. Full-window viewport, 300 px left panel when a model is open, top toolbar, bottom bar when a feature provides one. The layout is designed for 1280 x 720 and larger.

**Leave guards** (`web/src/contract/leave.ts`, kit). A feature that holds unsaved work registers a guard with `registerLeaveGuard(guard)`; the guard returns (or resolves to) `true` when the open model may be left and `false` to stay, and may show its own dialog first. Any feature that is about to close the open model or replace it with another (`closeModel`, `openLocalModel`, an upload that then navigates, setting `location.hash` to another route) first awaits `confirmLeave()` and does nothing when it resolves `false`. With no model open, or no guard registered, `confirmLeave()` resolves `true` at once. A feature reloading its own model (after a save) does not ask. A guard that let the user leave must not ask again for the same leave (for example when the caller then changes the hash).

### Test hook

`window.__pv = { store, viewport, whenReady }`. `whenReady()` returns a promise that resolves once the model that is loading (or, when nothing is loading, the current model) has its parts in the scene, posed, and has drawn its first frame, and rejects if that load fails. Call it again after each load. End-to-end tests assert through the hook and through screenshots.

A kit-owned test feature in `web/src/testing/testFeature/` is added to the discovered features only when the URL carries `?testFeature=1`. With `?testFeature=only` it is shown alone, without the discovered features; the conformance suite's slot tests use that, and a separate conformance test checks that the real features fit on one toolbar row.

## 11. Commands

| Command | Meaning |
|---|---|
| `npm run dev` | Server and Vite together (honours `PORT`, `VITE_PORT`) |
| `npm run build` / `npm start` | Production build into `web/dist`; server serving it |
| `npm run open -- <path> [--no-browser]` | Open a CAD file or folder by path: builds the app if it was never built, starts the server if needed, registers the model, prints its URL. A relative path is resolved against the folder the command was run from (`INIT_CWD`). |
| `npm run stop` | Stops the server that `npm start` or `npm run open` started on the configured port. The server writes its process id to `<dataDir>/_server.pid` when it starts listening. |
| `npm run typecheck` | `tsc --noEmit` on every project |
| `npm test` | Vitest unit tests |
| `npm run e2e` | Playwright projects `static` (page opened with `?data=static` on the fixtures, read-only) and `mock` (api mode with every `/api` and `/data` request answered by the kit's API mock; tests tagged `@mock`) |
| `npm run e2e:server` | Playwright against the built app on the real server: tests tagged `@server`, plus the conformance suite's tests that do not need the mock |
| `npm run test:exporter` | Exporter tests under FreeCAD's interpreter |
| `npm run validate-model -- <dir>` | Check `model.json` against the schema and `model.glb` against section 7 |
| `npm run corpus -- <root> [--limit N]` | Test tool: run the exporter over every CAD file under `<root>` and print a table. Not used by the app. |
| `npm run bundle -- --models <id,id> --out <dir>` | Static read-only bundle, built from a running server over the API |
| `npm run verify` | All of the above checks in sequence |

Playwright uses the installed Chrome (`channel: 'chrome'`), headless, with `--use-angle=swiftshader --enable-unsafe-swiftshader --ignore-gpu-blocklist`. Rendering is in software there, so automated tests never assert frame times.

## 12. Test data

**Fixtures** (kit, committed, no FreeCAD needed). All boxes are axis-aligned; "at (x, y, z)" gives the minimum corner of the stored geometry.

- `fixtures/fixture-two-boxes/`: `Base` 40 x 30 x 10 mm at (0, 0, 0); `Lid` 40 x 30 x 5 mm at (0, 0, 10). Assembly: step 1 `Base`, approach `[0,0,-1]`, 20 mm; step 2 `Lid`, approach `[0,0,1]`, 30 mm; `explode` for `Lid` `[0,0,1]`, 25 mm (so `Base` uses its step fallback); state `open` translating `Lid` by `[0,40,0]`.
- `fixtures/fixture-extras/`: `Body` 30 x 30 x 10 mm at (0, 0, 0); `Peg` a 10 mm cube at (0, 40, 0) with a placement translating it by `[30,0,0]`; `Pad` a 20 x 20 x 2 mm slab at (45, 0, 0), listed in `reference_parts`; `Coupon` a 20 x 20 x 2 mm slab at (45, 30, 0), listed in `hidden_parts`. No steps, states or explode. No two parts overlap.
- `fixtures/index.json` in the shape of `GET /api/models`.
- Metadata: titles `fixture two boxes` and `fixture extras`; kind `cad`; `exporter_version` 1; `fingerprint` the SHA-256 of the GLB. In `fixture-two-boxes` the steps are titled `Place the base` and `Put the lid on`, and the state's label is `Lid open`.

These exact numbers are used in tests across agents.

**Built documents.** Tests that need a CAD file build it themselves; no test depends on a model kept outside the test.

- Exporter tests (`exporter/tests/`) create each document with FreeCAD inside the test and save it under `test-results/exporter/<test>/`.
- The `@server` browser tests open the files written by `web/e2e/support/build_test_model.py` into `test-results/e2e-built/`: `test_bracket.FCStd` (a moved PartDesign body, plain shapes, a hidden object, one part label longer than 40 characters), six STL files whose solids all sit at the origin, and `manifest.json` naming them. The Playwright project `server-setup` builds them before the `server` project runs; `web/e2e/support/built.ts` reads the manifest.

**Samples.** Each folder under `examples/` holds a CAD file, its assembly file and the script that builds the CAD file. Tests check only what must hold for any sample: the assembly file passes the schema, it applies to the exported model without warnings, and every step plays. Nothing about a sample's shape is asserted.

## 13. The contract kit

Everything in this section exists, builds and passes its tests before the agents that depend on it start. It is the contract in executable form plus a walking skeleton, so that every agent has a running app from its first minute and codes against real interfaces. Two agents build it, one after the other.

**Kit 1, foundation** (`agents/kit-1-foundation.md`). Agents A and B need only this and start as soon as it is committed.

- **Tooling**: `package.json` with every dependency the plan needs already declared and a committed lockfile, TypeScript strict configuration, Vite, Vitest, Playwright configuration, all commands of section 11.
- **Schemas and types**: `schema/*.json`, `shared/types.ts`.
- **Shared logic with tests**: `shared/math.ts`, `shared/poses.ts` (complete, with the exact fixture values as tests), `shared/validateAssembly.ts`, `shared/roles.ts`, `shared/inputSet.ts`, `shared/identity.ts`, `shared/hash.ts`, `shared/glb.ts`, `shared/palette.ts`, `shared/format.ts`, `shared/config.ts`.
- **Fixtures**, `npm run validate-model`, `scripts/fake-exporter.ts`, `exporter/version.json`.
- **Interfaces**: `web/src/contract/` (store, viewport, feature, hooks, core factories, API client with both backends).
- **API mock** for Playwright route interception, and a **server stub** answering `GET /api/health` and serving fixtures, replaced by agent B.

**Kit 2, viewer** (`agents/kit-2-viewer.md`). Agents C to H start when it is committed.

- **UI kit**: `web/src/ui/` primitives, tokens, `useShortcut`.
- **App shell** (`web/src/app/`), final and frozen.
- **Walking skeleton** (`web/src/core/`): a minimal but working implementation of the core store and the `Viewport` interface, enough to load a fixture, draw its parts in palette colours, orbit, pick and apply poses. Agent C replaces it behind the two factories; nobody else edits it. A plain placeholder parts list in `web/src/features/parts/`, also replaced by C.
- **Conformance tests**: an end-to-end suite that exercises every `Viewport` and core store member, and how feature components render in every slot, on the fixtures. It passes on the skeleton and must still pass on agent C's implementation. It compares images only within one run and stores no baseline pictures.
- **Test doubles**: `FakeViewport`, an in-memory core store, the test feature.

Dependencies are fixed by the kit. An agent that needs another package reports it instead of installing it, so that lockfiles never conflict.
