// Pure helpers for the "Open recent" menu: ordering, filtering, tags and relative times.

import type { ModelListEntry } from '../../contract/api';

/** At most this many entries are shown until the user asks for all. */
export const MENU_LIMIT = 20;
/** A filter field appears when the list holds more than this many entries. */
export const FILTER_THRESHOLD = 10;

/** Newest first. Entries without a time (fixtures) go last, in the order they came. */
export function sortNewestFirst(entries: readonly ModelListEntry[]): ModelListEntry[] {
  const time = (e: ModelListEntry) => {
    if (e.opened_at === null) return Number.NEGATIVE_INFINITY;
    const t = Date.parse(e.opened_at);
    return Number.isNaN(t) ? Number.NEGATIVE_INFINITY : t;
  };
  return entries
    .map((entry, index) => ({ entry, index, t: time(entry) }))
    .sort((a, b) => (a.t === b.t ? a.index - b.index : b.t > a.t ? 1 : -1))
    .map((x) => x.entry);
}

/** Entries whose title contains every word of the query, ignoring case. An empty query keeps all. */
export function filterEntries(entries: readonly ModelListEntry[], query: string): ModelListEntry[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...entries];
  return entries.filter((e) => {
    const title = e.title.toLowerCase();
    return words.every((w) => title.includes(w));
  });
}

/** What the menu shows: sorted, filtered, and cut to the limit unless `showAll`. */
export function visibleEntries(
  entries: readonly ModelListEntry[],
  opts: { query?: string; showAll?: boolean; limit?: number } = {},
): { shown: ModelListEntry[]; hidden: number } {
  const matching = filterEntries(sortNewestFirst(entries), opts.query ?? '');
  const limit = opts.limit ?? MENU_LIMIT;
  if (opts.showAll || matching.length <= limit) return { shown: matching, hidden: 0 };
  return { shown: matching.slice(0, limit), hidden: matching.length - limit };
}

export function kindLabel(kind: ModelListEntry['kind']): string {
  return kind === 'cad' ? 'CAD' : 'mesh';
}

export function originLabel(origin: ModelListEntry['origin']): string {
  switch (origin) {
    case 'link':
      return 'linked';
    case 'upload':
      return 'dropped';
    case 'mesh':
      return 'saved';
    default:
      return 'example';
  }
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

function plural(n: number, unit: string): string {
  return `${n} ${unit}${n === 1 ? '' : 's'} ago`;
}

/** "just now", "5 minutes ago", "yesterday", "3 weeks ago", ... ; null when there is no usable time. */
export function relativeTime(iso: string | null, now: number = Date.now()): string | null {
  if (iso === null) return null;
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return null;
  const diff = Math.max(0, now - t);
  if (diff < MINUTE) return 'just now';
  if (diff < HOUR) return plural(Math.floor(diff / MINUTE), 'minute');
  if (diff < DAY) return plural(Math.floor(diff / HOUR), 'hour');
  const days = Math.floor(diff / DAY);
  if (days === 1) return 'yesterday';
  if (days < 7) return plural(days, 'day');
  if (days < 30) return plural(Math.floor(days / 7), 'week');
  if (days < 365) return plural(Math.floor(days / 30), 'month');
  return plural(Math.floor(days / 365), 'year');
}
