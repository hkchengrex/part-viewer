// Slot contents (contracts section 10): within a slot, entries are sorted by `order` (default 0), then
// by feature id; entries of one feature with the same order keep the order of its own array.

import type { FC } from 'react';
import type { Feature, PanelSlot, ToolbarSlot } from '../contract/feature';

export interface SlotEntry {
  featureId: string;
  Component: FC;
  order: number;
}

function sortEntries(entries: SlotEntry[]): SlotEntry[] {
  // Array.prototype.sort is stable: equal keys keep the feature's own array order.
  return entries.sort((a, b) => a.order - b.order || (a.featureId < b.featureId ? -1 : a.featureId > b.featureId ? 1 : 0));
}

function orderOf(order: number | undefined): number {
  return typeof order === 'number' && Number.isFinite(order) ? order : 0;
}

/** The toolbar entries of one slot, in display order. */
export function toolbarEntries(features: readonly Feature[], slot: ToolbarSlot): SlotEntry[] {
  return sortEntries(
    features.flatMap((f) => (f.toolbar ?? []).filter((t) => t.slot === slot).map((t) => ({ featureId: f.id, Component: t.Component, order: orderOf(t.order) }))),
  );
}

/** The panel entries of one slot, in display order. */
export function panelEntries(features: readonly Feature[], slot: PanelSlot): SlotEntry[] {
  return sortEntries(
    features.flatMap((f) => (f.panels ?? []).filter((p) => p.slot === slot).map((p) => ({ featureId: f.id, Component: p.Component, order: orderOf(p.order) }))),
  );
}
