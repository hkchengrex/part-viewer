// The committed fixtures (contracts section 12) as values, for unit tests. Each call returns a fresh copy.

import extrasJson from '../../../fixtures/fixture-extras/model.json' with { type: 'json' };
import twoBoxesJson from '../../../fixtures/fixture-two-boxes/model.json' with { type: 'json' };
import type { Model } from '@shared/types';

export type FixtureId = 'fixture-two-boxes' | 'fixture-extras';

export const FIXTURE_IDS: readonly FixtureId[] = ['fixture-two-boxes', 'fixture-extras'];

const FIXTURES: Record<FixtureId, unknown> = {
  'fixture-two-boxes': twoBoxesJson,
  'fixture-extras': extrasJson,
};

/** A fresh copy of a fixture's model.json (assembly filled, as served). */
export function fixtureModel(id: FixtureId): Model {
  return structuredClone(FIXTURES[id]) as Model;
}

export function isFixtureId(id: string): id is FixtureId {
  return id in FIXTURES;
}
