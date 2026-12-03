import { describe, expect, it } from 'vitest';
import type { ModelListEntry } from '../../contract/api';
import { filterEntries, kindLabel, originLabel, relativeTime, sortNewestFirst, visibleEntries } from './list';

const entry = (id: string, opened_at: string | null, extra: Partial<ModelListEntry> = {}): ModelListEntry => ({
  id,
  title: id.replace(/-/g, ' '),
  kind: 'cad',
  origin: 'link',
  opened_at,
  ...extra,
});

describe('ordering', () => {
  it('puts the newest first and entries without a time last, in their given order', () => {
    const list = [
      entry('fixture-a', null, { origin: 'fixture' }),
      entry('old', '2026-01-01T00:00:00.000Z'),
      entry('new', '2026-11-30T10:00:00.000Z'),
      entry('fixture-b', null, { origin: 'fixture' }),
      entry('mid', '2026-06-01T00:00:00.000Z'),
    ];
    expect(sortNewestFirst(list).map((e) => e.id)).toEqual(['new', 'mid', 'old', 'fixture-a', 'fixture-b']);
  });

  it('does not change its input', () => {
    const list = [entry('a', '2026-01-01T00:00:00Z'), entry('b', '2026-02-01T00:00:00Z')];
    sortNewestFirst(list);
    expect(list.map((e) => e.id)).toEqual(['a', 'b']);
  });
});

describe('filtering', () => {
  const list = [entry('desk-vise', null), entry('lidded-box', null), entry('cable-clip', null)];

  it('matches every word anywhere in the title, ignoring case', () => {
    expect(filterEntries(list, 'VIS').map((e) => e.id)).toEqual(['desk-vise']);
    expect(filterEntries(list, 'lid box').map((e) => e.id)).toEqual(['lidded-box']);
    expect(filterEntries(list, 'box clip')).toEqual([]);
  });

  it('keeps everything for an empty query', () => {
    expect(filterEntries(list, '  ')).toHaveLength(3);
  });
});

describe('visible entries', () => {
  const many = Array.from({ length: 25 }, (_, i) => entry(`model-${i}`, new Date(Date.UTC(2026, 0, 1 + i)).toISOString()));

  it('shows at most 20 until "Show all"', () => {
    const cut = visibleEntries(many);
    expect(cut.shown).toHaveLength(20);
    expect(cut.hidden).toBe(5);
    expect(cut.shown[0].id).toBe('model-24');
    const all = visibleEntries(many, { showAll: true });
    expect(all.shown).toHaveLength(25);
    expect(all.hidden).toBe(0);
  });

  it('filters before cutting', () => {
    const r = visibleEntries(many, { query: 'model 1' });
    expect(r.shown.map((e) => e.id)).toEqual(['model-21', 'model-19', 'model-18', 'model-17', 'model-16', 'model-15', 'model-14', 'model-13', 'model-12', 'model-11', 'model-10', 'model-1']);
    expect(r.hidden).toBe(0);
  });
});

describe('labels', () => {
  it('names kinds and origins', () => {
    expect(kindLabel('cad')).toBe('CAD');
    expect(kindLabel('mesh')).toBe('mesh');
    expect(originLabel('link')).toBe('linked');
    expect(originLabel('upload')).toBe('dropped');
    expect(originLabel('mesh')).toBe('saved');
    expect(originLabel('fixture')).toBe('example');
  });
});

describe('relative time', () => {
  const now = Date.parse('2026-12-02T12:00:00.000Z');
  const ago = (ms: number) => new Date(now - ms).toISOString();
  const MIN = 60_000;
  const HOUR = 60 * MIN;
  const DAY = 24 * HOUR;

  it('words recent and distant times', () => {
    expect(relativeTime(ago(10_000), now)).toBe('just now');
    expect(relativeTime(ago(MIN), now)).toBe('1 minute ago');
    expect(relativeTime(ago(5 * MIN + 10_000), now)).toBe('5 minutes ago');
    expect(relativeTime(ago(HOUR), now)).toBe('1 hour ago');
    expect(relativeTime(ago(23 * HOUR), now)).toBe('23 hours ago');
    expect(relativeTime(ago(DAY + HOUR), now)).toBe('yesterday');
    expect(relativeTime(ago(3 * DAY), now)).toBe('3 days ago');
    expect(relativeTime(ago(7 * DAY), now)).toBe('1 week ago');
    expect(relativeTime(ago(20 * DAY), now)).toBe('2 weeks ago');
    expect(relativeTime(ago(45 * DAY), now)).toBe('1 month ago');
    expect(relativeTime(ago(400 * DAY), now)).toBe('1 year ago');
    expect(relativeTime(ago(800 * DAY), now)).toBe('2 years ago');
  });

  it('treats a future time as just now and has no text without a time', () => {
    expect(relativeTime(new Date(now + HOUR).toISOString(), now)).toBe('just now');
    expect(relativeTime(null, now)).toBeNull();
    expect(relativeTime('not a date', now)).toBeNull();
  });
});
