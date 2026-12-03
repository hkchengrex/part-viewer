import { describe, expect, it } from 'vitest';
import { CONFIG_DEFAULTS, isAbsolutePath, parseConfigFile, resolveAgainst, resolveConfig, splitCommandLine } from './config';

const root = 'C:\\work\\part_viewer';

describe('resolveConfig', () => {
  it('uses the defaults of contracts section 2', () => {
    const c = resolveConfig({ root, env: {} });
    expect(c).toEqual({
      root: 'C:/work/part_viewer',
      freecadPython: 'C:/Program Files/FreeCAD 1.1/bin/python.exe',
      port: 5180,
      vitePort: 5173,
      dataDir: 'C:/work/part_viewer/data',
      overridesDir: 'C:/work/part_viewer/overrides',
      exporterCommand: ['C:/Program Files/FreeCAD 1.1/bin/python.exe', 'C:/work/part_viewer/exporter/export_model.py'],
      exporterWarm: true,
    });
    expect(CONFIG_DEFAULTS.port).toBe(5180);
  });

  it('reads the config file', () => {
    const c = resolveConfig({
      root,
      fileText: '\uFEFF{"freecadPython": "D:/FC/python.exe", "port": 6000, "overridesDir": "my/overrides"}',
      env: {},
    });
    expect(c.freecadPython).toBe('D:/FC/python.exe');
    expect(c.port).toBe(6000);
    expect(c.overridesDir).toBe('C:/work/part_viewer/my/overrides');
    expect(c.exporterCommand[0]).toBe('D:/FC/python.exe');
  });

  it('applies every environment override', () => {
    const c = resolveConfig({
      root,
      fileText: '{"port": 6000, "overridesDir": "o"}',
      env: {
        PORT: '5181',
        VITE_PORT: '5191',
        PART_VIEWER_DATA_DIR: 'test-results/server/data',
        PART_VIEWER_OVERRIDES_DIR: 'D:\\tmp\\ov',
        PART_VIEWER_EXPORTER: '"C:/Program Files/nodejs/node.exe" --import tsx scripts/fake-exporter.ts',
      },
    });
    expect(c.port).toBe(5181);
    expect(c.vitePort).toBe(5191);
    expect(c.dataDir).toBe('C:/work/part_viewer/test-results/server/data');
    expect(c.overridesDir).toBe('D:/tmp/ov');
    expect(c.exporterCommand).toEqual(['C:/Program Files/nodejs/node.exe', '--import', 'tsx', 'scripts/fake-exporter.ts']);
    expect(c.exporterWarm).toBe(false);
  });

  it('ignores empty environment values and rejects bad ports', () => {
    expect(resolveConfig({ root, env: { PORT: '', PART_VIEWER_DATA_DIR: ' ' } }).port).toBe(5180);
    expect(() => resolveConfig({ root, env: { PORT: 'abc' } })).toThrow(/PORT/);
    expect(() => parseConfigFile('{"port": "x"}')).toThrow(/port/);
    expect(() => parseConfigFile('[]')).toThrow();
    expect(parseConfigFile('')).toEqual({});
  });
});

describe('path helpers', () => {
  it('resolveAgainst and isAbsolutePath', () => {
    expect(isAbsolutePath('C:/x')).toBe(true);
    expect(isAbsolutePath('c:\\x')).toBe(true);
    expect(isAbsolutePath('/x')).toBe(true);
    expect(isAbsolutePath('x/y')).toBe(false);
    expect(resolveAgainst('C:/a/b', '../c')).toBe('C:/a/c');
    expect(resolveAgainst('C:/a', '../../..')).toBe('C:');
    expect(resolveAgainst('C:/a/b/', './c/')).toBe('C:/a/b/c');
    expect(resolveAgainst('/srv/app', 'data')).toBe('/srv/app/data');
  });

  it('splitCommandLine groups double-quoted arguments', () => {
    expect(splitCommandLine('a b  "c d" e""')).toEqual(['a', 'b', 'c d', 'e']);
    expect(splitCommandLine('"x" ""')).toEqual(['x', '']);
    expect(splitCommandLine('   ')).toEqual([]);
  });
});
