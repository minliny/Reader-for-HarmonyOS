import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  resolveCompiledCacheRoot,
  runCompiledArkTsLoweringCheck,
  scanCompiledArkTsLowering,
} from '../check-arkts-compiled-lowering.mjs';

const SCRIPT_PATH = fileURLToPath(new URL('../check-arkts-compiled-lowering.mjs', import.meta.url));

function withTempWorkspace(run) {
  const dir = mkdtempSync(join(tmpdir(), 'arkts-lowering-test-'));
  try {
    return run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('fails loudly when compiled cache has zero matching compiled files', () => {
  withTempWorkspace((dir) => {
    const etsDir = join(dir, 'entry/src/main/ets/pages');
    const cacheRoot = resolveCompiledCacheRoot(dir, 'debug');
    mkdirSync(etsDir, { recursive: true });
    mkdirSync(cacheRoot, { recursive: true });
    writeFileSync(join(etsDir, 'Index.ets'), '@Component struct Index { build() {} }\n');

    const scanned = scanCompiledArkTsLowering({ rootDir: dir, buildMode: 'debug' });
    assert.equal(scanned.scannedFiles, 0);
    assert.throws(() => runCompiledArkTsLoweringCheck({ rootDir: dir, buildMode: 'debug' }), /scanned 0 matching files/);

    const cli = spawnSync(process.execPath, [SCRIPT_PATH, '--root', dir, '--build-mode', 'debug'], { encoding: 'utf8' });
    assert.equal(cli.status, 1);
    assert.match(cli.stderr, /scanned 0 compiled ArkTS files/);
  });
});

test('catches unlowered call sharing a line with .create() and struct call on same line', () => {
  withTempWorkspace((dir) => {
    const etsDir = join(dir, 'entry/src/main/ets/pages');
    const cacheDir = join(resolveCompiledCacheRoot(dir, 'debug'), 'pages');
    mkdirSync(etsDir, { recursive: true });
    mkdirSync(cacheDir, { recursive: true });
    writeFileSync(join(etsDir, 'Index.ets'), '@Component export struct MyCard { build() {} }\n@Component struct Index { build() {} }\n');
    writeFileSync(
      join(cacheDir, 'Index.ts'),
      "Text.create('ok'); Column({ space: 4 }); MyCard({ title: 'bad' });\n",
    );

    const report = scanCompiledArkTsLowering({ rootDir: dir, buildMode: 'debug' });
    assert.equal(report.scannedFiles, 1);
    assert.deepEqual(
      report.findings.map(item => item.kind),
      ['unlowered-builtin', 'unlowered-struct'],
    );
  });
});

test('passes on lowered release cache when at least one live file is scanned', () => {
  withTempWorkspace((dir) => {
    const etsDir = join(dir, 'entry/src/main/ets/pages');
    const cacheDir = join(resolveCompiledCacheRoot(dir, 'release'), 'pages');
    mkdirSync(etsDir, { recursive: true });
    mkdirSync(cacheDir, { recursive: true });
    writeFileSync(join(etsDir, 'Index.ets'), '@Component struct MyCard { build() {} }\n');
    writeFileSync(
      join(cacheDir, 'Index.ts'),
      "Text.create('ok');\nText.pop();\nnew MyCard(this, {});\n",
    );

    const stdout = execFileSync(process.execPath, [SCRIPT_PATH, '--root', dir, '--build-mode', 'release'], { encoding: 'utf8' });
    const parsed = JSON.parse(stdout);
    assert.equal(parsed.status, 'PASS');
    assert.equal(parsed.scannedFiles, 1);
    assert.equal(parsed.unloweredCount, 0);
  });
});

test('rejects a residual HDS destination call alongside a lowered destination', () => {
  withTempWorkspace((dir) => {
    const etsDir = join(dir, 'entry/src/main/ets/pages');
    const cacheDir = join(resolveCompiledCacheRoot(dir, 'debug'), 'pages');
    mkdirSync(etsDir, { recursive: true });
    mkdirSync(cacheDir, { recursive: true });
    writeFileSync(join(etsDir, 'Index.ets'), '@Component struct Index { build() {} }\n');
    writeFileSync(
      join(cacheDir, 'Index.ts'),
      'HdsNavDestination.create(() => {}); HdsNavDestination.pop();\nHdsNavDestination(() => {});\n',
    );

    const cli = spawnSync(process.execPath, [SCRIPT_PATH, '--root', dir], { encoding: 'utf8' });
    assert.equal(cli.status, 1);
    assert.match(cli.stderr, /Index\.ts:2 .*HdsNavDestination/);
  });
});

test('flags unlowered container call inside single/multiline ternaries while exempting real TS method signatures', () => {
  withTempWorkspace((dir) => {
    const etsDir = join(dir, 'entry/src/main/ets/pages');
    const cacheDir = join(resolveCompiledCacheRoot(dir, 'debug'), 'pages');
    mkdirSync(etsDir, { recursive: true });
    mkdirSync(cacheDir, { recursive: true });
    writeFileSync(join(etsDir, 'Index.ets'), '@Component struct Index { build() {} }\n');
    writeFileSync(
      join(cacheDir, 'Index.ts'),
      [
        'class Demo {',
        '  public Text(value: string): void {',
        '    void value;',
        '  }',
        '  Column(',
        '    cb: () => void,',
        '    opts?: { pad: number },',
        '  ): void',
        '  {',
        '    void cb;',
        '    void opts;',
        '  }',
        '  Row(cb: () => void): { ok: boolean } {',
        '    void cb;',
        '    return { ok: true };',
        '  }',
        '  render(flag: boolean): unknown {',
        "    const a = flag ? Text('a') : 'b';",
        '    const b = flag ?',
        "      Text('a') : fallback();",
        '    const c = flag ?',
        '      Text() : { a: 1 };',
        '    const d = flag ?',
        "      Text('x') : { a: 1 };",
        '    return [a, b, c, d];',
        '  }',
        '}',
        '',
      ].join('\n'),
    );

    const report = scanCompiledArkTsLowering({ rootDir: dir, buildMode: 'debug' });
    assert.equal(report.scannedFiles, 1);
    assert.deepEqual(
      report.findings.map(item => ({ kind: item.kind, line: item.line })),
      [
        { kind: 'unlowered-builtin', line: 18 },
        { kind: 'unlowered-builtin', line: 20 },
        { kind: 'unlowered-builtin', line: 22 },
        { kind: 'unlowered-builtin', line: 24 },
      ],
    );
  });
});

test('preserves lines after regex literals containing unmatched quotes', () => {
  withTempWorkspace((dir) => {
    const etsDir = join(dir, 'entry/src/main/ets/pages');
    const cacheDir = join(resolveCompiledCacheRoot(dir, 'debug'), 'pages');
    mkdirSync(etsDir, { recursive: true });
    mkdirSync(cacheDir, { recursive: true });
    writeFileSync(join(etsDir, 'Index.ets'), '@Component struct Index { build() {} }\n');
    writeFileSync(
      join(cacheDir, 'Index.ts'),
      "const tokenRe = /^[!#$%&'*+.^_`|~A-Za-z0-9-]+$/;\nColumn({ space: 4 });\n",
    );

    const report = scanCompiledArkTsLowering({ rootDir: dir, buildMode: 'debug' });
    assert.equal(report.scannedFiles, 1);
    assert.deepEqual(
      report.findings.map(item => ({ kind: item.kind, line: item.line })),
      [{ kind: 'unlowered-builtin', line: 2 }],
    );
  });
});
