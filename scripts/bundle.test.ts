import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { sha256Hex } from '../shared/hash';
import type { Model } from '../shared/types';
import { STATIC_DATA_SCRIPT, checkOutputFolder, prepareIndexHtml, sanitiseModel, scanForLeaks, scanText, scrubPaths } from './bundle';
import { FIXTURES_DIR, makeTempDir } from './lib/node';
import { normalisePrefix, startStaticServer } from './serve-static';

const NAME = 'jdoe';

describe('leak scan', () => {
  it('detects drive-letter paths in every spelling', () => {
    expect(scanText('see C:\\work\\part.FCStd', [])).toEqual([{ line: 1, kind: 'drive path' }]);
    expect(scanText('"cad":"D:/models/x.step"', [])).toEqual([{ line: 1, kind: 'drive path' }]);
    expect(scanText('url file:///C:/models/x.step', [])).toEqual([{ line: 1, kind: 'drive path' }]);
    expect(scanText('a\nb\n(e:\\x)', [])).toEqual([{ line: 3, kind: 'drive path' }]);
  });

  it('detects a Users path segment', () => {
    expect(scanText('/Users/someone/models', [])).toEqual([{ line: 1, kind: 'Users folder' }]);
    expect(scanText('..\\Users\\someone', [])).toEqual([{ line: 1, kind: 'Users folder' }]);
  });

  it('detects the given user name as a whole word, in any case', () => {
    expect(scanText(`made by ${NAME}.`, [NAME])).toEqual([{ line: 1, kind: 'user name' }]);
    expect(scanText(`JDOE`, [NAME])).toEqual([{ line: 1, kind: 'user name' }]);
    expect(scanText(`jdoes and xjdoe and jdoe_2`, [NAME])).toEqual([]);
  });

  it('passes URLs and plain text', () => {
    const clean = [
      'see https://example.org/a/b and http://www.w3.org/2000/svg',
      'file://server/share and ftp://x',
      'a:b ratio 3:4, case x: y',
      'const users = [];',
    ].join('\n');
    expect(scanText(clean, [NAME])).toEqual([]);
  });

  it('scans a tree: clean passes, a planted path is reported by file and line, binaries are skipped', () => {
    const dir = makeTempDir('leakscan');
    mkdirSync(join(dir, 'assets'), { recursive: true });
    writeFileSync(join(dir, 'index.html'), '<a href="https://example.org">x</a>\n<svg xmlns="http://www.w3.org/2000/svg"></svg>\n');
    writeFileSync(join(dir, 'assets', 'app.js'), 'console.log("ok");\n');
    writeFileSync(join(dir, 'model.glb'), Buffer.concat([Buffer.from([0x67, 0x6c, 0x54, 0x46, 0]), Buffer.from('C:/Users/x')]));
    expect(scanForLeaks(dir, [NAME])).toEqual([]);

    writeFileSync(join(dir, 'assets', 'app.js'), 'console.log("ok");\nconst p = "C:/Users/jdoe/x";\n');
    const found = scanForLeaks(dir, [NAME]);
    expect(found).toEqual([
      { file: 'assets/app.js', line: 2, kind: 'drive path' },
      { file: 'assets/app.js', line: 2, kind: 'Users folder' },
      { file: 'assets/app.js', line: 2, kind: 'user name' },
    ]);
  });
});

describe('sanitising', () => {
  it('empties warnings and sets the fingerprint to the SHA-256 of the GLB', () => {
    const model = JSON.parse(readFileSync(join(FIXTURES_DIR, 'fixture-two-boxes', 'model.json'), 'utf8')) as Model;
    const glb = new Uint8Array(readFileSync(join(FIXTURES_DIR, 'fixture-two-boxes', 'model.glb')));
    const served: Model = { ...model, fingerprint: 'abc', warnings: ['Source file not found: x.FCStd.'] };
    const out = sanitiseModel(served, glb);
    expect(out.warnings).toEqual([]);
    expect(out.fingerprint).toBe(sha256Hex(glb));
    expect(out.assembly).toEqual(model.assembly);
    expect(out.parts).toEqual(model.parts);
    expect(served.warnings).toHaveLength(1);
  });

  it('removes absolute paths from messages', () => {
    expect(scrubPaths("ENOENT: no such file, open 'C:\\a\\b\\index.html'")).toBe("ENOENT: no such file, open '…index.html'");
    expect(scrubPaths('at file:///C:/x/y/server.ts:3:1')).toBe('at …server.ts:3:1');
    expect(scrubPaths('in /Users/someone/x.json')).toBe('in …x.json');
    expect(scrubPaths('see https://example.org/a')).toBe('see https://example.org/a');
  });
});

describe('index.html', () => {
  const html = '<!doctype html>\n<html>\n  <head>\n    <title>Part viewer</title>\n    <script type="module" crossorigin src="./assets/index-abc.js"></script>\n  </head>\n</html>\n';

  it('puts the static data script before the app script', () => {
    const out = prepareIndexHtml(html);
    expect(out.indexOf(STATIC_DATA_SCRIPT)).toBeGreaterThan(0);
    expect(out.indexOf(STATIC_DATA_SCRIPT)).toBeLessThan(out.indexOf('<script type="module"'));
    expect(out).toContain('<title>Part viewer</title>');
  });

  it('sets an escaped title', () => {
    expect(prepareIndexHtml(html, 'Box & <lid>')).toContain('<title>Box &amp; &lt;lid&gt;</title>');
  });

  it('refuses a page without a script', () => {
    expect(() => prepareIndexHtml('<html></html>')).toThrow(/no script tag/);
  });
});

describe('output folder', () => {
  it('accepts a missing or empty folder and refuses a non-empty one', () => {
    const dir = makeTempDir('bundleout');
    expect(() => checkOutputFolder(join(dir, 'new'))).not.toThrow();
    expect(() => checkOutputFolder(dir)).not.toThrow();
    writeFileSync(join(dir, 'x.txt'), 'x');
    expect(() => checkOutputFolder(dir)).toThrow(/is not empty/);
    expect(() => checkOutputFolder(join(dir, 'x.txt'))).toThrow(/is a file/);
  });
});

describe('serve-static', () => {
  it('normalises prefixes', () => {
    expect(normalisePrefix(undefined)).toBe('/');
    expect(normalisePrefix('sub')).toBe('/sub/');
    expect(normalisePrefix('/a/b')).toBe('/a/b/');
  });

  it('serves a folder under a prefix and nothing outside it', async () => {
    const dir = makeTempDir('servestatic');
    writeFileSync(join(dir, 'index.html'), '<p>hi</p>');
    mkdirSync(join(dir, 'data'));
    writeFileSync(join(dir, 'data', 'index.json'), '[]');
    const s = await startStaticServer(dir, { prefix: '/sub/' });
    try {
      const base = `http://127.0.0.1:${s.port}`;
      expect(s.url).toBe(`${base}/sub/`);
      const index = await fetch(`${base}/sub/`);
      expect(index.headers.get('content-type')).toMatch(/text\/html/);
      expect(await index.text()).toBe('<p>hi</p>');
      expect((await fetch(`${base}/sub/data/index.json?v=1`)).status).toBe(200);
      expect((await fetch(`${base}/sub`, { redirect: 'manual' })).status).toBe(301);
      expect((await fetch(`${base}/index.html`)).status).toBe(404);
      expect((await fetch(`${base}/sub/../index.html`)).status).toBe(404);
      expect((await fetch(`${base}/sub/%2e%2e/%2e%2e/package.json`)).status).toBe(404);
    } finally {
      await s.close();
    }
  });
});
