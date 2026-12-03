// Feature discovery (contracts section 10): every web/src/features/<name>/index.ts default-exports a
// Feature. Nobody edits a registry. Features are listed by folder name; the order inside a slot is
// decided by each entry's `order`, then the feature id (./slots.ts).

import type { Feature, FeatureModule } from '../contract/feature';

const modules = import.meta.glob<FeatureModule>('../features/*/index.ts', { eager: true });

function isFeature(value: unknown): value is Feature {
  return typeof value === 'object' && value !== null && typeof (value as Feature).id === 'string';
}

/** The discovered features, sorted by folder. A module without a valid default export is reported and skipped. */
export function discoverFeatures(): Feature[] {
  return Object.keys(modules)
    .sort()
    .flatMap((path) => {
      const feature = modules[path]?.default;
      if (isFeature(feature)) return [feature];
      console.error(`${path} does not default-export a Feature; it is skipped.`);
      return [];
    });
}

/**
 * True when the page URL asks for the kit's test feature: `?testFeature=1` adds it to the discovered
 * features, `?testFeature=only` shows it alone.
 */
export function wantsTestFeature(search: string): boolean {
  const value = new URLSearchParams(search).get('testFeature');
  return value === '1' || value === 'only';
}

/** True for `?testFeature=only`: the discovered features are left out, so slot tests see only the test controls. */
export function wantsOnlyTestFeature(search: string): boolean {
  return new URLSearchParams(search).get('testFeature') === 'only';
}
