// data/registry.json (contracts section 4): one entry per opened model, written atomically.
// The `cad` path of a linked model stays here; listEntries() leaves it out.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isValidModelId } from '../shared/identity';
import type { ModelListEntry, RegistryEntry } from '../shared/types';
import { stripBom } from '../shared/utf8';
import { writeFileAtomic } from '../scripts/lib/node';

function isEntry(v: unknown): v is RegistryEntry {
  if (typeof v !== 'object' || v === null) return false;
  const e = v as Record<string, unknown>;
  return (
    typeof e.id === 'string' &&
    isValidModelId(e.id) &&
    typeof e.title === 'string' &&
    (e.kind === 'cad' || e.kind === 'mesh') &&
    (e.origin === 'link' || e.origin === 'upload' || e.origin === 'mesh') &&
    typeof e.opened_at === 'string' &&
    (e.cad === undefined || typeof e.cad === 'string')
  );
}

export class Registry {
  readonly file: string;
  private readonly entries = new Map<string, RegistryEntry>();
  private lastTime = 0;

  constructor(dataDir: string) {
    this.file = join(dataDir, 'registry.json');
    this.load();
  }

  private load(): void {
    if (!existsSync(this.file)) return;
    let data: unknown;
    try {
      data = JSON.parse(stripBom(readFileSync(this.file, 'utf8')));
    } catch {
      return;
    }
    if (!Array.isArray(data)) return;
    for (const e of data) {
      if (!isEntry(e)) continue;
      this.entries.set(e.id, { ...e });
      const t = Date.parse(e.opened_at);
      if (Number.isFinite(t)) this.lastTime = Math.max(this.lastTime, t);
    }
  }

  private save(): void {
    const list = [...this.entries.values()];
    writeFileAtomic(this.file, `${JSON.stringify(list, null, 2)}\n`);
  }

  /** A strictly increasing ISO 8601 UTC time, so that "newest first" is well defined. */
  now(): string {
    const t = Math.max(Date.now(), this.lastTime + 1);
    this.lastTime = t;
    return new Date(t).toISOString();
  }

  get(id: string): RegistryEntry | undefined {
    const e = this.entries.get(id);
    return e ? { ...e } : undefined;
  }

  has(id: string): boolean {
    return this.entries.has(id);
  }

  /** Adds or replaces an entry, stamping `opened_at` with the current time. */
  put(entry: Omit<RegistryEntry, 'opened_at'>): RegistryEntry {
    const full: RegistryEntry = { ...entry, opened_at: this.now() };
    if (full.cad === undefined) delete full.cad;
    this.entries.set(full.id, full);
    this.save();
    return { ...full };
  }

  touch(id: string): void {
    const e = this.entries.get(id);
    if (!e) return;
    e.opened_at = this.now();
    this.save();
  }

  remove(id: string): boolean {
    const had = this.entries.delete(id);
    if (had) this.save();
    return had;
  }

  /** The `GET /api/models` list: newest first, without server-only fields. */
  listEntries(): ModelListEntry[] {
    return [...this.entries.values()]
      .sort((a, b) => (a.opened_at < b.opened_at ? 1 : a.opened_at > b.opened_at ? -1 : 0))
      .map((e) => ({ id: e.id, title: e.title, kind: e.kind, origin: e.origin, opened_at: e.opened_at }));
  }
}
