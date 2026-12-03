// Test doubles of the kit (contracts section 13): FakeViewport, the in-memory core store, rendering a
// feature component inside the FeatureContext, and the fixtures as values. For unit tests only; the
// app never imports this folder (the test feature is loaded on demand with ?testFeature=1).

export { FakeViewport } from './fakeViewport';
export type { FakeAnimation, FakeLabel, FakeViewportOptions, RecordedViewportCall } from './fakeViewport';
export { createTestStore } from './testStore';
export type { RecordedCall, TestStore, TestStoreOptions } from './testStore';
export { renderWithFeatureContext } from './render';
export type { RenderOptions, Rendered } from './render';
export { FIXTURE_IDS, fixtureModel, isFixtureId } from './fixtures';
export type { FixtureId } from './fixtures';
