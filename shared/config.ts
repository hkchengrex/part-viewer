// Configuration (contracts section 2). Pure: the caller reads part_viewer.config.json and passes
// its text and the environment, so this module works without Node APIs.

export const CONFIG_FILE_NAME = 'part_viewer.config.json';

/** The keys of part_viewer.config.json, all optional. */
export interface ConfigFile {
  freecadPython?: string;
  port?: number;
  overridesDir?: string;
}

export const CONFIG_DEFAULTS = Object.freeze({
  freecadPython: 'C:/Program Files/FreeCAD 1.1/bin/python.exe',
  port: 5180,
  overridesDir: 'overrides',
  dataDir: 'data',
  vitePort: 5173,
});

export interface PartViewerConfig {
  /** The repository root, with `/` separators. */
  root: string;
  freecadPython: string;
  /** Server port: `PORT`, else the file's `port`, else 5180. */
  port: number;
  /** Vite dev server port: `VITE_PORT`, else 5173. */
  vitePort: number;
  /** Absolute: `PART_VIEWER_DATA_DIR`, else `<root>/data`. */
  dataDir: string;
  /** Absolute: `PART_VIEWER_OVERRIDES_DIR`, else the file's `overridesDir` resolved against the root. */
  overridesDir: string;
  /**
   * The exporter command line without its `--job <file>` arguments, as an argument array (never run
   * through a shell). `PART_VIEWER_EXPORTER`, split on whitespace with double quotes grouping, else
   * `[freecadPython, <root>/exporter/export_model.py]`. The caller appends `--job <job.json>`.
   */
  exporterCommand: string[];
  /**
   * True when the exporter command is the default one, which understands `--wait`: the server then
   * keeps one exporter process started ahead of the next export. False with `PART_VIEWER_EXPORTER`.
   */
  exporterWarm: boolean;
}

export type Env = Record<string, string | undefined>;

function toSlashes(p: string): string {
  return p.replace(/\\/g, '/');
}

export function isAbsolutePath(p: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(p) || p.startsWith('/') || p.startsWith('\\\\');
}

/** Resolves `p` against `base` unless it is absolute; result uses `/`, without a trailing slash. */
export function resolveAgainst(base: string, p: string): string {
  const joined = isAbsolutePath(p) ? toSlashes(p) : `${toSlashes(base).replace(/\/+$/, '')}/${toSlashes(p)}`;
  const parts: string[] = [];
  const segments = joined.split('/');
  const lead = joined.startsWith('//') ? '//' : joined.startsWith('/') ? '/' : '';
  for (const seg of segments) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      if (parts.length > 1 || (parts.length === 1 && !/^[A-Za-z]:$/.test(parts[0]))) parts.pop();
      continue;
    }
    parts.push(seg);
  }
  return lead + parts.join('/');
}

/** Splits a command line into arguments: whitespace separates, double quotes group. */
export function splitCommandLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  let has = false;
  for (const ch of line) {
    if (ch === '"') {
      quoted = !quoted;
      has = true;
    } else if (!quoted && /\s/.test(ch)) {
      if (has) out.push(cur);
      cur = '';
      has = false;
    } else {
      cur += ch;
      has = true;
    }
  }
  if (has) out.push(cur);
  return out;
}

function parsePort(value: string | undefined, name: string): number | undefined {
  if (value === undefined || value.trim() === '') return undefined;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 65535) throw new Error(`${name} must be a port number between 1 and 65535.`);
  return n;
}

/** Parses the text of part_viewer.config.json (BOM tolerated). Empty or missing text gives `{}`. */
export function parseConfigFile(text: string | null | undefined): ConfigFile {
  if (!text || !text.trim()) return {};
  const data = JSON.parse(text.replace(/^\uFEFF/, '')) as unknown;
  if (typeof data !== 'object' || data === null || Array.isArray(data)) throw new Error(`${CONFIG_FILE_NAME} must hold a JSON object.`);
  const obj = data as Record<string, unknown>;
  const out: ConfigFile = {};
  if (obj.freecadPython !== undefined) {
    if (typeof obj.freecadPython !== 'string') throw new Error('freecadPython must be a string.');
    out.freecadPython = obj.freecadPython;
  }
  if (obj.port !== undefined) {
    if (typeof obj.port !== 'number' || !Number.isInteger(obj.port)) throw new Error('port must be an integer.');
    out.port = obj.port;
  }
  if (obj.overridesDir !== undefined) {
    if (typeof obj.overridesDir !== 'string') throw new Error('overridesDir must be a string.');
    out.overridesDir = obj.overridesDir;
  }
  return out;
}

/** Combines defaults, the config file and the environment overrides of contracts section 2. */
export function resolveConfig(input: { root: string; fileText?: string | null; env?: Env }): PartViewerConfig {
  const root = resolveAgainst(input.root, '.');
  const env = input.env ?? {};
  const file = parseConfigFile(input.fileText);
  const freecadPython = file.freecadPython ?? CONFIG_DEFAULTS.freecadPython;
  const nonEmpty = (v: string | undefined) => (v !== undefined && v.trim() !== '' ? v.trim() : undefined);
  const exporterEnv = nonEmpty(env.PART_VIEWER_EXPORTER);
  return {
    root,
    freecadPython,
    port: parsePort(env.PORT, 'PORT') ?? file.port ?? CONFIG_DEFAULTS.port,
    vitePort: parsePort(env.VITE_PORT, 'VITE_PORT') ?? CONFIG_DEFAULTS.vitePort,
    dataDir: resolveAgainst(root, nonEmpty(env.PART_VIEWER_DATA_DIR) ?? CONFIG_DEFAULTS.dataDir),
    overridesDir: resolveAgainst(root, nonEmpty(env.PART_VIEWER_OVERRIDES_DIR) ?? file.overridesDir ?? CONFIG_DEFAULTS.overridesDir),
    exporterCommand: exporterEnv ? splitCommandLine(exporterEnv) : [freecadPython, `${root}/exporter/export_model.py`],
    exporterWarm: !exporterEnv,
  };
}
