// Every assembly file under examples/ is valid JSON, passes the schema and puts no part into two
// steps. That its part ids match its CAD file is checked on the real server (assembly.spec.ts),
// where the file is opened and exported.

import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkAssemblySchema } from '@shared/schemas';
import { parseAssemblyText } from '@shared/validateAssembly';

const EXAMPLES = fileURLToPath(new URL('../../../../examples/', import.meta.url));

const FILES = readdirSync(EXAMPLES, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .flatMap((d) => readdirSync(join(EXAMPLES, d.name)).filter((f) => f.endsWith('.assembly.json')).map((f) => join(d.name, f)));

describe('example assembly files', () => {
  it('exist', () => {
    expect(FILES.length).toBeGreaterThan(0);
  });

  for (const file of FILES) {
    describe(file, () => {
      const parsed = parseAssemblyText(readFileSync(join(EXAMPLES, file), 'utf8'));
      const data = 'data' in parsed ? parsed.data : null;

      it('is valid JSON and passes the schema', () => {
        expect('errors' in parsed ? parsed.errors : []).toEqual([]);
        expect(checkAssemblySchema(data)).toEqual([]);
      });

      it('has steps, and no part is in two of them', () => {
        const inSteps = (data as { steps?: { parts: string[] }[] }).steps?.flatMap((s) => s.parts) ?? [];
        expect(inSteps.length).toBeGreaterThan(0);
        expect(new Set(inSteps).size).toBe(inSteps.length);
      });

      it('has a CAD file of the same name beside it', () => {
        const stem = file.slice(0, -'.assembly.json'.length);
        expect(readdirSync(join(EXAMPLES, stem, '..')).some((f) => join(stem, '..', f).toLowerCase() === `${stem}.fcstd`.toLowerCase())).toBe(true);
      });
    });
  }
});
