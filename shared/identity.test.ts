import { describe, expect, it } from 'vitest';
import { sha256Hex } from './hash';
import {
  isFixtureId,
  isValidModelId,
  linkedModelId,
  meshModelId,
  meshSetTitle,
  modelId,
  normalizeLinkedPath,
  slugify,
  titleFromStem,
  uniqueIds,
  uploadModelId,
} from './identity';
import { utf8Encode } from './utf8';

describe('titleFromStem', () => {
  it('turns _ and - into spaces', () => {
    expect(titleFromStem('desk_vise')).toBe('desk vise');
    expect(titleFromStem('side_retention-holder_revised')).toBe('side retention holder revised');
    expect(titleFromStem('a__b')).toBe('a  b');
  });

  it('mesh set title: first stem plus +N', () => {
    expect(meshSetTitle(['gear_small.stl'])).toBe('gear small');
    expect(meshSetTitle(['gear_small.stl', 'b.stl', 'c.obj'])).toBe('gear small +2');
  });
});

describe('slugify', () => {
  it('lower-cases and replaces runs outside [a-z0-9] with one -', () => {
    expect(slugify('Desk Vise', 'model')).toBe('desk-vise');
    expect(slugify('a  b__c--d', 'model')).toBe('a-b-c-d');
    expect(slugify('Lid (v2) #3', 'part')).toBe('lid-v2-3');
  });

  it('trims - from both ends', () => {
    expect(slugify('--  Hello world!  --', 'model')).toBe('hello-world');
    expect(slugify('_x_', 'model')).toBe('x');
  });

  it('falls back when nothing is left, including titles made only of non-ASCII characters', () => {
    expect(slugify('Ünïcødé', 'model')).toBe('n-c-d');
    expect(slugify('磁性盒', 'model')).toBe('model');
    expect(slugify('—', 'part')).toBe('part');
    expect(slugify('', 'model')).toBe('model');
  });

  it('non-ASCII letters are separators, not transliterated', () => {
    expect(slugify('Lidded box – Deckel ö', 'model')).toBe('lidded-box-deckel');
  });
});

describe('ids', () => {
  it('modelId is <slug>-<first 8 hex digits>', () => {
    expect(modelId('desk vise', '9F8E7D6C1234')).toBe('desk-vise-9f8e7d6c');
    expect(modelId('磁性盒', 'abcdef0123')).toBe('model-abcdef01');
  });

  it('linked ids hash the lower-cased absolute path with / separators', () => {
    expect(normalizeLinkedPath('C:\\Work\\A_B.FCStd')).toBe('c:/work/a_b.fcstd');
    const a = linkedModelId('C:\\Work\\A_B.FCStd');
    const b = linkedModelId('c:/work/a_b.fcstd');
    expect(a.id).toBe(b.id);
    expect(a.title).toBe('A B');
    expect(a.id).toBe(`a-b-${sha256Hex(utf8Encode('c:/work/a_b.fcstd')).slice(0, 8)}`);
  });

  it('upload and mesh ids hash bytes', () => {
    const bytes = utf8Encode('abc');
    expect(uploadModelId('my_box.FCStd', bytes)).toEqual({ id: 'my-box-ba7816bf', title: 'my box' });
    expect(meshModelId('gear +1', bytes)).toBe('gear-1-ba7816bf');
  });

  it('fixtures and id format', () => {
    expect(isFixtureId('fixture-two-boxes')).toBe(true);
    expect(isFixtureId('two-boxes')).toBe(false);
    expect(isValidModelId('desk-vise-9f8e7d6c')).toBe(true);
    for (const bad of ['', '-a', 'a-', 'A', 'a--b', '../x', 'a/b', 'a b']) expect(isValidModelId(bad)).toBe(false);
  });

  it('uniqueIds suffixes repeats with -2, -3', () => {
    expect(uniqueIds(['gear', 'gear', 'lid', 'gear'])).toEqual(['gear', 'gear-2', 'lid', 'gear-3']);
    expect(uniqueIds(['a', 'a-2', 'a'])).toEqual(['a', 'a-2', 'a-3']);
  });
});
