import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { auditModuleMutableState } from './module-mutable-state-audit.mjs';

const REPO_ROOT = resolve(fileURLToPath(new URL('../../', import.meta.url)));

test('module-mutable-state-audit detects alias mutations and stateful singletons while preserving immutable negative examples', () => {
  const dir = mkdtempSync(join(tmpdir(), 'module-mutable-audit-'));
  try {
    mkdirSync(join(dir, 'entry/src/main/ets/common'), { recursive: true });
    mkdirSync(join(dir, 'entry/src/main/ets/app'), { recursive: true });

    // Stateful class mutated outside constructor.
    writeFileSync(
      join(dir, 'entry/src/main/ets/common/Lane.ts'),
      'export class SerialLane { private tail: number = 0; enqueue(): number { this.tail += 1; return this.tail; } }\n',
    );
    // Immutable value class (fields only assigned in constructor) -> MUST NOT flag.
    writeFileSync(
      join(dir, 'entry/src/main/ets/common/StyleValue.ts'),
      'export class StyleValue { color: string; constructor(color: string) { this.color = color; } }\n',
    );
    // File mixing positive mutable cases + negative immutable cases.
    writeFileSync(
      join(dir, 'entry/src/main/ets/app/MixedModule.ts'),
      [
        "import { SerialLane } from '../common/Lane';",
        "import { StyleValue } from '../common/StyleValue';",
        'export const IMMUTABLE_SET = new Set<string>(["a", "b"]);',
        'export const IMMUTABLE_STYLE = new StyleValue("#000000");',
        'export const FROZEN_LIST = Object.freeze(["x", "y"]);',
        'const aliasedCache: Map<string, number> = new Map<string, number>();',
        'export function writeCache(k: string, v: number): void { const ref = aliasedCache; ref.set(k, v); }',
        'const laneSingleton = new SerialLane();',
        'export function nextLane(): number { return laneSingleton.enqueue(); }',
        'let counter = 0;',
        'export function bump(): number { counter += 1; return counter; }',
      ].join('\n'),
    );

    const ast = auditModuleMutableState(dir);
    const names = ast.findings.map(f => f.name).sort();
    assert.deepEqual(names, ['aliasedCache', 'counter', 'laneSingleton']);
    assert.equal(names.includes('IMMUTABLE_SET'), false);
    assert.equal(names.includes('IMMUTABLE_STYLE'), false);
    assert.equal(names.includes('FROZEN_LIST'), false);
    assert.equal(ast.byFile['app/MixedModule.ts'], 3);
    const extra = join(dir, 'entry/src/main/ets/app/NewLane.ts');
    writeFileSync(extra, "import { SerialLane } from '../common/Lane';\nconst newLane = new SerialLane();\n");
    const changed = auditModuleMutableState(dir, ast.byFile);
    assert.deepEqual(changed.violations, [{ file: 'app/NewLane.ts', count: 1, limit: 0 }]);
    writeFileSync(extra, 'export const EMPTY = 0;\n');
    assert.deepEqual(auditModuleMutableState(dir, changed.byFile).violations, []);
    const doubled = join(dir, 'entry/src/main/ets/app/MixedModule.ts');
    writeFileSync(doubled, 'const secondLane = new SerialLane();\n', { flag: 'a' });
    assert.deepEqual(auditModuleMutableState(dir, ast.byFile).violations,
      [{ file: 'app/MixedModule.ts', count: 4, limit: 3 }]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('SDK AST sees both serial lanes, ArkTS measurements, a driver lease and same-file slice mutations', () => {
  const dir = mkdtempSync(join(tmpdir(), 'module-mutable-arkts-'));
  try {
    const src = join(dir, 'entry/src/main/ets/app');
    mkdirSync(src, { recursive: true });
    writeFileSync(join(src, 'Lane.ts'), [
      'export class Lane { private pending = 0; run(): void { this.pending += 1; } }',
      'export class Driver {}',
      'export class Lease { private active = false; constructor(driver: Driver) {} take(): void { this.active = true; } }',
    ].join('\n'));
    writeFileSync(join(src, 'Drain.ts'), [
      "import { Lane } from './Lane';",
      'const bookmarks = new Lane();',
      'const clears = new Lane();',
    ].join('\n'));
    writeFileSync(join(src, 'Geometry.ets'), [
      'const measurements: Map<string, number> = new Map<string, number>();',
      'export function record(key: string, size: number): void { measurements.set(key, size); }',
    ].join('\n'));
    writeFileSync(join(src, 'Audio.ts'), [
      "import { Driver, Lease } from './Lane';",
      'export const lease = new Lease(new Driver());',
    ].join('\n'));
    writeFileSync(join(src, 'Slice.ts'), [
      'class Audit {',
      '  private readonly slices = new Map<string, number>();',
      '  record(id: string): void { this.slices.set(id, 1); }',
      '  release(id: string): void { this.slices.delete(id); }',
      '}',
      'export const audit = new Audit();',
    ].join('\n'));
    const actual = auditModuleMutableState(dir).findings.map(f => f.file + '#' + f.name).sort();
    assert.deepEqual(actual, [
      'app/Audio.ts#lease', 'app/Drain.ts#bookmarks', 'app/Drain.ts#clears',
      'app/Geometry.ets#measurements', 'app/Slice.ts#audit',
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('SDK AST ratchet rejects new module state per file but permits removing any existing state', () => {
  // Keep the no-SDK scanner's independent limits unchanged. The AST also
  // follows imported stateful classes and aliased collections.
  const limits = JSON.parse(readFileSync(join(REPO_ROOT, 'scripts/architecture-sdk-module-state.json'), 'utf8'));
  const astAudit = auditModuleMutableState(REPO_ROOT, limits);
  assert.deepEqual(astAudit.violations, []);

  // Legitimate immutable lookup tables and value specs must remain unflagged.
  const flaggedSymbols = new Set(astAudit.findings.map(f => `${f.file}#${f.name}`));
  for (const legitimateImmutable of [
    'app/MangaOfflineNetworkProbe.ts#MANGA_PROBE_REQUEST_METHODS',
    'app/ReaderWindowCoordinator.ts#APP_CHROME_STYLE',
    'common/LocalRecoveryFormat.ts#RECOVERY_OUTCOME_MESSAGES',
    'platform/network/CookieSecurityPolicy.ts#PUBLIC_SECOND_LEVEL_SUFFIXES',
    'ui/foundation/ReaderTypography.ets#TYPE_READER_TIMER_WHEEL_NEIGHBOUR',
  ]) {
    assert.equal(flaggedSymbols.has(legitimateImmutable), false, `False positive on immutable ${legitimateImmutable}`);
  }
});
