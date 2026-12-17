import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  checkArchitectureRatchet,
  DEFAULT_BASELINE_RELATIVE,
  scanArchitectureMetrics,
} from '../check-architecture-ratchet.mjs';

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));
const CLI_PATH = join(REPO_ROOT, 'scripts/check-architecture-ratchet.mjs');

function withSyntheticRepo(files, fn) {
  const dir = mkdtempSync(join(tmpdir(), 'hos-ratchet-unit-'));
  const etsRoot = join(dir, 'entry/src/main/ets');
  mkdirSync(etsRoot, { recursive: true });
  for (const [relPath, content] of Object.entries(files)) {
    const full = join(etsRoot, relPath);
    mkdirSync(join(full, '..'), { recursive: true });
    writeFileSync(full, content, 'utf8');
  }
  try {
    return fn(dir, etsRoot);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function writeSource(etsRoot, relPath, content) {
  const full = join(etsRoot, relPath);
  mkdirSync(join(full, '..'), { recursive: true });
  writeFileSync(full, content, 'utf8');
}

test('committed HarmonyOS baseline passes hardened ratchet without inflating observedMax telemetry', () => {
  const baseline = JSON.parse(readFileSync(join(REPO_ROOT, DEFAULT_BASELINE_RELATIVE), 'utf8'));
  assert.equal(baseline.invariants.observedMaxProdFileLines, 2473);
  assert.equal(baseline.invariants.observedMaxImportsPerFile, 67);
  const result = checkArchitectureRatchet(REPO_ROOT, baseline);
  assert.equal(result.ok, true, result.violations.join('\n'));
  assert.ok(result.summary.invariants.observedMaxProdFileLines >= 2473);
  assert.equal(result.summary.invariants.featureApplicationToPresentation, 0);
});

test('same-feature application cannot load presentation even after rewriting the baseline', () => {
  withSyntheticRepo({
    'features/search/application/Host.ts': "import { key } from '../presentation/Results';\nexport const id = key;\n",
    'features/search/presentation/Results.ts': 'export const key = 1;\n',
  }, (dir) => {
    const isolatedCli = join(dir, 'scripts/check-architecture-ratchet.mjs');
    mkdirSync(join(dir, 'scripts'), { recursive: true });
    copyFileSync(CLI_PATH, isolatedCli);
    const rewrite = spawnSync(process.execPath, [isolatedCli, '--write-baseline'], { cwd: dir, encoding: 'utf8' });
    assert.equal(rewrite.status, 0, rewrite.stderr);
    const check = spawnSync(process.execPath, [isolatedCli], { cwd: dir, encoding: 'utf8' });
    assert.equal(check.status, 1, check.stderr);
    const result = JSON.parse(check.stdout);
    assert.equal(result.status, 'FAIL');
    assert.equal(result.summary.invariants.featureApplicationToPresentation, 1);
    assert.ok(result.violations.some(v => v.includes('featureApplicationToPresentation') &&
      v.includes('features/search/application/Host.ts -> features/search/presentation/Results.ts')));
  });
});

test('application follows value re-exports through barrels and keeps type and cross-feature imports separate', () => {
  withSyntheticRepo({
    'features/search/presentation/Results.ets': 'export type Row = number;\nexport const key = 1;\n',
    'features/search/presentation/Index.ts': "export * from '../application/Model';\n",
    'features/search/application/Model.ts': 'export const model = 1;\n',
    'features/settings/presentation/Nav.ts': 'export const nav = 1;\n',
    'features/search/application/Legal.ts': [
      "import type { Row } from '../presentation/Results';",
      "import { type Row as Alias } from '../presentation/Results.ets';",
      "export type { Row as Other } from '../presentation/Results';",
      "import { model } from './Model';",
      "import { nav } from '../../settings/presentation/Nav';",
      'export const result: Row = model + nav;',
    ].join('\n'),
    'features/search/data/index.ts': "export * from './Bridge';\n",
    'features/search/data/Bridge.ts': [
      "export { type Row, key } from '../presentation/Results.ets';",
      "export * from '../presentation/Index';",
    ].join('\n'),
  }, (dir, etsRoot) => {
    const baseline = scanArchitectureMetrics(dir);
    assert.equal(checkArchitectureRatchet(dir, baseline).ok, true);
    assert.deepEqual(baseline.crossFeatureEdges, { 'search->settings': 1 });
    writeSource(etsRoot, 'features/search/application/Barrel.ts', "import { key } from '../data';\n");
    writeSource(etsRoot, 'features/search/application/Mixed.ts', "import { type Row, key } from '../presentation/Results.ets';\n");
    writeSource(etsRoot, 'features/search/application/Reexport.ts', "export { key } from '../presentation/Results';\n");
    writeSource(etsRoot, 'features/search/application/SideEffect.ets', "import '../presentation/Results';\n");
    const metrics = scanArchitectureMetrics(dir);
    assert.deepEqual(metrics.invariants.featureApplicationToPresentation.edges, [
      'features/search/application/Barrel.ts -> features/search/presentation/Index.ts',
      'features/search/application/Barrel.ts -> features/search/presentation/Results.ets',
      'features/search/application/Mixed.ts -> features/search/presentation/Results.ets',
      'features/search/application/Reexport.ts -> features/search/presentation/Results.ets',
      'features/search/application/SideEffect.ets -> features/search/presentation/Results.ets',
    ]);
    assert.deepEqual(metrics.crossFeatureEdges, baseline.crossFeatureEdges);
    assert.deepEqual(metrics.crossFeatureEdgesByFile, baseline.crossFeatureEdgesByFile);
    assert.equal(checkArchitectureRatchet(dir, baseline).ok, false);
  });
});

test('static imports ignore template, string and comment text and retain type-only clauses', () => {
  withSyntheticRepo({
    'features/search/presentation/Results.ts': 'export type Row = string;\n',
    'features/search/application/Host.ts': [
      "import type { Row } from '../presentation/Results';",
      "export{type Row as Alias}from'../presentation/Results';",
      "export type*as Types from'../presentation/Results';",
      "const message: Row = `sample",
      "import '../presentation/Results';",
      "export { key } from '../../settings/presentation/Results';",
      "`;",
      "const text = \"import '../presentation/Results';\";",
      "/* import '../presentation/Results'; */",
      "// import '../presentation/Results';",
    ].join('\n'),
  }, dir => {
    const metrics = scanArchitectureMetrics(dir);
    assert.deepEqual(metrics.invariants.featureApplicationToPresentation.edges, []);
    assert.deepEqual(metrics.crossFeatureEdges, {});
    assert.equal(metrics.invariants.observedMaxImportsPerFile, 1);
  });
});

test('static imports include compact, same-line and comment-separated value declarations', () => {
  withSyntheticRepo({
    'features/search/presentation/Results.ts': 'export const key = 1, type = 2;\n',
    'features/search/application/Model.ts': 'export const model = 2;\n',
    'features/search/application/Alias.ts': "import{type as key}from'../presentation/Results';",
    'features/search/application/Compact.ts': "import{key}from'../presentation/Results';",
    'features/search/application/Export.ts': "export*as results from'../presentation/Results';",
    'features/search/application/Inline.ts': "import { model } from './Model'; import { key } from '../presentation/Results';",
    'features/search/application/Namespace.ts': "import*as results from'../presentation/Results';",
    'features/search/application/Side.ets': "import './Model'; import'../presentation/Results';",
    'features/search/application/Split.ts': "import/* note */{ key }from/* note */'../presentation/Results';",
  }, dir => {
    const metrics = scanArchitectureMetrics(dir);
    assert.deepEqual(metrics.invariants.featureApplicationToPresentation.edges, [
      'features/search/application/Alias.ts -> features/search/presentation/Results.ts',
      'features/search/application/Compact.ts -> features/search/presentation/Results.ts',
      'features/search/application/Export.ts -> features/search/presentation/Results.ts',
      'features/search/application/Inline.ts -> features/search/presentation/Results.ts',
      'features/search/application/Namespace.ts -> features/search/presentation/Results.ts',
      'features/search/application/Side.ets -> features/search/presentation/Results.ts',
      'features/search/application/Split.ts -> features/search/presentation/Results.ts',
    ]);
    assert.equal(metrics.invariants.observedMaxImportsPerFile, 2);
  });
});

test('value re-exports cross mixed and semicolon-free modules without changing cross-feature ownership', () => {
  withSyntheticRepo({
    'features/search/application/Host.ts': "import { key } from '../data';",
    'features/search/application/Other.ts': "import { key } from '../exports';",
    'features/search/data/index.ts': "export { key } from '../presentation/Results'\nexport type Local = string",
    'features/search/exports.ts': "export { model } from './Model'\nexport { key } from './presentation/Results'",
    'features/search/Model.ts': 'export const model = 1;',
    'features/search/presentation/Results.ts': 'export const key = 2;',
    'features/settings/application/Consumer.ts': "import { key } from '../../search/data';",
  }, dir => {
    const metrics = scanArchitectureMetrics(dir);
    assert.deepEqual(metrics.invariants.featureApplicationToPresentation.edges, [
      'features/search/application/Host.ts -> features/search/presentation/Results.ts',
      'features/search/application/Other.ts -> features/search/presentation/Results.ts',
    ]);
    assert.deepEqual(metrics.crossFeatureEdges, { 'settings->search': 1 });
  });
});

test('mixed re-export cycles terminate and only value exports introduce presentation dependencies', () => {
  withSyntheticRepo({
    'features/search/application/Host.ts': "import { key } from '../data/A';",
    'features/search/data/A.ts': "export * from './B'; export const local = 1;",
    'features/search/data/B.ts': [
      "export * from './A';",
      "export{key}from'../presentation/Results';",
      "export { type Row } from '../presentation/Types';",
      "export { nav } from '../../settings/presentation/Nav';",
    ].join('\n'),
    'features/search/presentation/Results.ts': 'export const key = 1;',
    'features/search/presentation/Types.ts': 'export type Row = string;',
    'features/settings/presentation/Nav.ts': 'export const nav = 2;',
  }, dir => {
    const metrics = scanArchitectureMetrics(dir);
    assert.deepEqual(metrics.invariants.featureApplicationToPresentation.edges, [
      'features/search/application/Host.ts -> features/search/presentation/Results.ts',
    ]);
    assert.equal(metrics.invariants.runtimeValueCycles.count, 1);
    assert.deepEqual(metrics.crossFeatureEdges, { 'search->settings': 2 });
    assert.equal(metrics.crossFeatureEdgesByFile['features/search/application/Host.ts'], undefined);
  });
});

test('single-file regression swap loopholes (equal-sum, lower-max, and file-set swaps) fail deterministically', () => {
  withSyntheticRepo(
    {
      'features/reading/data/Api.ts': 'export const a = 1; export const b = 2;\n',
      'features/downloads/application/DownloaderA.ts': "import { a, b } from '../../reading/data/Api';\nexport const x = a + b;\n",
      'features/downloads/application/DownloaderB.ts': "import { a } from '../../reading/data/Api';\nexport const y = a;\n",
      'features/downloads/application/DownloaderC.ts': 'export const z = 1;\n',
      'app/StaticOwner.ts': 'export class StaticOwner { private static flag: boolean = false; }\n',
      'ui/NonCompA.ets': 'export const helperA = 1;\n',
      'app/ModStateA.ts': 'let seqA = 0;\nexport function nextA() { return ++seqA; }\n',
      'app/ModStateB.ts': 'let seqB = 0;\nexport function nextB() { return ++seqB; }\n',
      'common/Bridge.ts': "import { helper } from '../app/Helper';\nexport const v = helper;\n",
      'app/Helper.ts': 'export const helper = 1;\n',
      'app/Other.ts': 'export const other = 1;\n',
    },
    (dir, etsRoot) => {
      const baseline = scanArchitectureMetrics(dir);
      assert.equal(baseline.crossFeatureEdges['downloads->reading'], 2);
      assert.equal(baseline.crossFeatureEdgesByFile['features/downloads/application/DownloaderA.ts']['downloads->reading'], 1);
      assert.equal(baseline.crossFeatureEdgesByFile['features/downloads/application/DownloaderB.ts']['downloads->reading'], 1);

      // 1) Cross-feature equal-sum / lower-max swap:
      // Add a second cross-feature edge in DownloaderB while removing DownloaderA's edge.
      // Pair total stays 2 <= 2, yet DownloaderB regressed from 1 -> 2.
      writeSource(etsRoot, 'features/downloads/application/DownloaderA.ts', 'export const x = 1;\n');
      writeSource(
        etsRoot,
        'features/downloads/application/DownloaderB.ts',
        "import { a } from '../../reading/data/Api';\nimport { b } from '../../reading/data/Api';\nexport const y = a + b;\n",
      );
      // 2) New file in cross-feature while another shrinks (even if total drops).
      writeSource(
        etsRoot,
        'features/downloads/application/DownloaderC.ts',
        "import { a } from '../../reading/data/Api';\nexport const z = a;\n",
      );
      // 3) Subtractive file-set swaps (same count, different files).
      rmSync(join(etsRoot, 'app/StaticOwner.ts'));
      writeSource(etsRoot, 'app/NewStaticOwner.ts', 'export class NewStaticOwner { private static bad: number = 0; }\n');
      rmSync(join(etsRoot, 'ui/NonCompA.ets'));
      writeSource(etsRoot, 'ui/NonCompB.ets', 'export const helperB = 1;\n');
      // 4) Equal-sum swap in moduleMutableStateFiles (ModStateA 1 -> 0, ModStateC 0 -> 1).
      writeSource(etsRoot, 'app/ModStateA.ts', 'export function nextA() { return 1; }\n');
      writeSource(etsRoot, 'app/ModStateC.ts', 'let seqC = 0;\nexport function nextC() { return ++seqC; }\n');
      // 5) Exempted cross-domain edge swap (Bridge -> Helper swapped for Bridge -> Other).
      writeSource(etsRoot, 'common/Bridge.ts', "import { other } from '../app/Other';\nexport const v = other;\n");

      const result = checkArchitectureRatchet(dir, baseline);
      assert.equal(result.ok, false);
      assert.ok(result.violations.some(v => v.includes('DownloaderC.ts') && v.includes('downloads->reading')));
      assert.ok(result.violations.some(v => v.includes('mutableStaticFiles increased with new file app/NewStaticOwner.ts')));
      assert.ok(result.violations.some(v => v.includes('nonComponentUiFiles increased with new file ui/NonCompB.ets')));
      assert.ok(result.violations.some(v => v.includes('moduleMutableState introduced in app/ModStateC.ts')));
      assert.ok(result.violations.some(v => v.includes('commonToApp introduced new item(s): common/Bridge.ts -> app/Other')));
    },
  );
});

test('Guard 1 (static mutable state): catches UI/platform/feature mutable statics while excluding readonly constants and methods', () => {
  withSyntheticRepo(
    {
      'ui/platform/CleanAlert.ts': [
        'export class CleanAlert {',
        '  // static ignoredComment = 1;',
        "  static readonly literal = 'static fake = 1';",
        '  static readonly MAX_ITEMS = 8;',
        '  static helper(): number { return CleanAlert.MAX_ITEMS; }',
        '  static get label(): string { return "ok"; }',
        '}',
        '',
      ].join('\n'),
    },
    (dir, etsRoot) => {
      const baseline = scanArchitectureMetrics(dir);
      assert.equal(baseline.subtractiveMetrics.mutableStaticFiles.count, 0);
      assert.equal(checkArchitectureRatchet(dir, baseline).ok, true);

      // Positive: mutable static inside ui/ (previously skipped by !isAnyUi)
      writeSource(
        etsRoot,
        'ui/platform/CleanAlert.ts',
        'export class CleanAlert {\n  private static scope: object | undefined;\n}\n',
      );
      const regressed = checkArchitectureRatchet(dir, baseline);
      assert.equal(regressed.ok, false);
      assert.ok(regressed.violations.some(v => v.includes('mutableStaticFiles increased')));
    },
  );
});

test('Guard 2 (module-level mutable state): classifies by real runtime write, excluding readonly constants and module-init spec builders', () => {
  withSyntheticRepo(
    {
      'ui/controls/SpecLike.ts': [
        'export interface Spec { text: string; height: number; }',
        "export const DEFAULT_SPEC: Spec = { text: 'a', height: 44 };",
        "export const ITEMS: readonly string[] = ['x', 'y'];",
        "export const METHODS = new Set<string>(['GET', 'POST']);",
        'export const FROZEN = Object.freeze({ ok: true });',
        "const COMPACT: Spec = { text: 'a', height: 44 };",
        "COMPACT.text = 'compact';",
        'COMPACT.height = 30;',
        'export function getSpec(): Spec { return COMPACT; }',
        '',
      ].join('\n'),
      'app/CleanStore.ts': 'export const constantVal = 42;\n',
      'app/MutatedExport.ts': "export const SHARED_CACHE = new Map<string, number>();\n",
      'app/Consumer.ts': "import { SHARED_CACHE } from './MutatedExport';\nexport function readIt() { return SHARED_CACHE.get('k'); }\n",
    },
    (dir, etsRoot) => {
      const baseline = scanArchitectureMetrics(dir);
      assert.equal(baseline.subtractiveMetrics.moduleMutableStateFiles.total, 0);
      assert.equal(checkArchitectureRatchet(dir, baseline).ok, true);

      // Positive 1: top-level let counter incremented inside template interpolation
      writeSource(
        etsRoot,
        'app/CleanStore.ts',
        'let seq: number = 0;\nexport function nextId(): string { return `id-${++seq}`; }\n',
      );
      // Positive 2: exported const Map mutated by an importing module
      writeSource(
        etsRoot,
        'app/Consumer.ts',
        "import { SHARED_CACHE } from './MutatedExport';\nexport function writeIt() { SHARED_CACHE.set('k', 1); }\n",
      );
      const regressed = checkArchitectureRatchet(dir, baseline);
      assert.equal(regressed.ok, false);
      assert.ok(regressed.violations.some(v => v.includes('moduleMutableState introduced in app/CleanStore.ts')));
      assert.ok(regressed.violations.some(v => v.includes('moduleMutableState introduced in app/MutatedExport.ts')));
    },
  );
});

test('Guard 3 (readonly mutable objects/collections): catches static readonly state/collections and post-ctor mutated public readonly collections while excluding immutable constants and ctor-only lookups', () => {
  withSyntheticRepo(
    {
      'features/search/presentation/CtorLookup.ts': [
        'export default class SearchHistoryWindow {',
        '  readonly indices = new Map<string, number>();',
        '  readonly onSelect: (items: string[]) => void = () => {};',
        '  private readonly internalListeners = new Set<() => void>();',
        '  constructor(words: string[], onDone: () => void = () => {}) {',
        '    words.forEach((w, i) => this.indices.set(w, i));',
        '    void onDone;',
        '  }',
        '  on(fn: () => void) { this.internalListeners.add(fn); }',
        '}',
        '',
      ].join('\n'),
      'app/StaticImmutable.ts': [
        'export class StaticImmutable {',
        '  static readonly LIMIT = 64;',
        "  static readonly ALLOWED: ReadonlySet<string> = new Set(['a']);",
        "  static readonly LABELS: readonly string[] = Object.freeze(['x']);",
        '}',
        '',
      ].join('\n'),
      'features/reading/ui/RenderState.ts': [
        'export class RenderState {',
        '  readonly chapterKeys: Map<number, string> = new Map();',
        '}',
        '',
      ].join('\n'),
      'features/reading/ui/RenderHost.ts': [
        "import type { RenderState } from './RenderState';",
        'export function readKey(s: RenderState, idx: number) { return s.chapterKeys.get(idx); }',
        '',
      ].join('\n'),
    },
    (dir, etsRoot) => {
      const baseline = scanArchitectureMetrics(dir);
      assert.equal(baseline.subtractiveMetrics.readonlyMutableStateFiles.total, 0);
      assert.equal(checkArchitectureRatchet(dir, baseline).ok, true);

      // Positive 1: static readonly Map mutated (including single-char name `a` overlapping `private` modifier)
      writeSource(
        etsRoot,
        'app/StaticImmutable.ts',
        [
          'export class StaticImmutable {',
          '  private static readonly a = new Map<string, number>();',
          "  static put(k: string, v: number) { StaticImmutable.a.set(k, v); }",
          '}',
          '',
        ].join('\n'),
      );
      // Positive 2: public readonly collection mutated from another file via import type
      writeSource(
        etsRoot,
        'features/reading/ui/RenderHost.ts',
        [
          "import type { RenderState } from './RenderState';",
          "export function writeKey(s: RenderState, idx: number) { s.chapterKeys.set(idx, 'k'); }",
          '',
        ].join('\n'),
      );
      const regressed = checkArchitectureRatchet(dir, baseline);
      assert.equal(regressed.ok, false);
      assert.ok(regressed.violations.some(v => v.includes('readonlyMutableState introduced in app/StaticImmutable.ts')));
      assert.ok(regressed.violations.some(v => v.includes('readonlyMutableState introduced in features/reading/ui/RenderState.ts')));
    },
  );
});

test('Guard 4 (cross-domain & empty/silent catches): enforces layer boundaries and catches empty/void catches while excluding rationale comments, cancellation, and explicit fallbacks', () => {
  withSyntheticRepo(
    {
      'common/Utils.ts': [
        "import type { AppType } from '../app/AppTypes';",
        'export type LocalAlias = AppType;',
        'export function parseJson(raw: string): object | undefined {',
        '  try { return JSON.parse(raw) as object; } catch (_err) { return undefined; }',
        '}',
        'export function safeRun(items: string[], isCancelled: () => boolean) {',
        '  for (const item of items) {',
        '    try { JSON.parse(item); } catch (_bad) { continue; }',
        '  }',
        '  try { JSON.parse("{"); } catch (_) { /* explicit best-effort cleanup */ }',
        '  try { JSON.parse("{"); } catch (e) { if (isCancelled()) return; throw e; }',
        '}',
        '',
      ].join('\n'),
      'app/AppTypes.ts': 'export type AppType = { ok: boolean };\nexport const appVal = 1;\n',
      'platform/Net.ts': "import { parseJson } from '../common/Utils';\nexport const p = parseJson;\n",
      'ui/Widget.ets': "@Component struct W { build() {} }\nimport { parseJson } from '../common/Utils';\nexport const u = parseJson;\n",
      'backup/BackupMgr.ts': 'export const backupVal = 1;\n',
      'features/reading/presentation/Pres.ts': 'export const presVal = 1;\n',
    },
    (dir, etsRoot) => {
      const baseline = scanArchitectureMetrics(dir);
      assert.equal(baseline.bareEmptyCatches.total, 0);
      assert.equal(baseline.subtractiveMetrics.silentVoidCatches.total, 0);
      assert.equal(checkArchitectureRatchet(dir, baseline).ok, true);

      // Introduce cross-domain violations + bare empty / silent void catches
      writeSource(
        etsRoot,
        'common/Utils.ts',
        "import { appVal } from '../app/AppTypes';\nexport const v = appVal;\n",
      );
      writeSource(
        etsRoot,
        'platform/Net.ts',
        "import { presVal } from '../features/reading/presentation/Pres';\nexport const p = presVal;\n",
      );
      writeSource(
        etsRoot,
        'ui/Widget.ets',
        "@Component struct W { build() {} }\nimport { backupVal } from '../backup/BackupMgr';\nexport const u = backupVal;\n",
      );
      writeSource(
        etsRoot,
        'features/reading/presentation/Pres.ts',
        [
          "import { p } from '../../../platform/Net';",
          'export function badEmpty(e: unknown) {',
          '  try { return p; } catch (err) { void err; }',
          '}',
          'export function badSilentVoid() {',
          '  try { return p; } catch (_) { return; }',
          '}',
          '',
        ].join('\n'),
      );

      const regressed = checkArchitectureRatchet(dir, baseline);
      assert.equal(regressed.ok, false);
      assert.ok(regressed.violations.some(v => v.includes('commonToApp')));
      assert.ok(regressed.violations.some(v => v.includes('platformToUpperLayers')));
      assert.ok(regressed.violations.some(v => v.includes('uiToOtherLayers')));
      assert.ok(regressed.violations.some(v => v.includes('featurePresentationToPlatform')));
      assert.ok(regressed.violations.some(v => v.includes('Bare empty catch block(s) introduced in features/reading/presentation/Pres.ts')));
      assert.ok(regressed.violations.some(v => v.includes('silentVoidCatch introduced in features/reading/presentation/Pres.ts')));
    },
  );
});

test('CLI reports non-zero exit code and violation output when isolated fixture fails ratchet', () => {
  withSyntheticRepo(
    {
      'app/Clean.ts': 'export const ok = 1;\n',
    },
    (dir, etsRoot) => {
      const isolatedCli = join(dir, 'scripts/check-architecture-ratchet.mjs');
      mkdirSync(join(dir, 'scripts'), { recursive: true });
      copyFileSync(CLI_PATH, isolatedCli);
      const baseline = scanArchitectureMetrics(dir);
      writeFileSync(join(dir, DEFAULT_BASELINE_RELATIVE), `${JSON.stringify(baseline, null, 2)}\n`, 'utf8');

      writeSource(etsRoot, 'app/Clean.ts', 'export function bad() { try { return 1; } catch (_) {} }\n');
      const cliFail = spawnSync(process.execPath, [isolatedCli], { cwd: dir, encoding: 'utf8' });
      assert.equal(cliFail.status, 1, cliFail.stderr);
      const failParsed = JSON.parse(cliFail.stdout);
      assert.equal(failParsed.status, 'FAIL');
      assert.equal(failParsed.ok, false);
      assert.ok(failParsed.violations.some(v => v.includes('Bare empty catch block(s) introduced in app/Clean.ts')));

      // Verify actual CLI entrypoint exit status on repo baseline (PASS -> 0)
      const cliPass = spawnSync(process.execPath, [CLI_PATH], { cwd: REPO_ROOT, encoding: 'utf8' });
      assert.equal(cliPass.status, 0, cliPass.stderr);
      const parsed = JSON.parse(cliPass.stdout);
      assert.equal(parsed.status, 'PASS');
      assert.equal(parsed.ok, true);
    },
  );
});

test('literal dynamic imports create value dependency edges while import types, comments and strings do not', () => {
  withSyntheticRepo({
    'features/search/presentation/Results.ets': 'export const key = 1;\nexport type Row = number;\n',
    'features/settings/presentation/Nav.ts': 'export const nav = 1;\n',
    'platform/network/Client.ts': 'export const client = 1;\n',
    'features/search/application/Clean.ts': 'export const ok = 1;\n',
    'features/search/ui/Clean.ets': 'export const ok = 1;\n',
  }, (dir, etsRoot) => {
    const baseline = scanArchitectureMetrics(dir);
    assert.equal(checkArchitectureRatchet(dir, baseline).ok, true);

    writeSource(
      etsRoot,
      'features/search/application/DynamicPresentation.ts',
      "export const load = () => import('../presentation/Results');\n",
    );
    writeSource(
      etsRoot,
      'features/search/application/DynamicTemplate.ts',
      'export const load = () => import(`../presentation/Results`);\n',
    );
    writeSource(
      etsRoot,
      'features/search/ui/DynamicPlatform.ts',
      "export const load = async () => import(\n  /* lazy */ '../../../platform/network/Client'\n);\n",
    );
    writeSource(
      etsRoot,
      'features/search/ui/DynamicCross.ts',
      "export const load = () => import('../../settings/presentation/Nav');\n",
    );
    writeSource(
      etsRoot,
      'features/search/application/TypeOnlyImportType.ts',
      [
        "export type Picked = import('../presentation/Results').Row;",
        "export type ModuleShape = typeof import('../presentation/Results');",
        "export function pick(value: import('../presentation/Results').Row): import('../presentation/Results').Row { return value; }",
        "export const provider: () => import('../presentation/Results').Row = () => 1;",
        '',
      ].join('\n'),
    );
    writeSource(
      etsRoot,
      'features/search/ui/TypeOnlyPlatformType.ts',
      [
        "export type ClientShape = import('../../../platform/network/Client').Client;",
        "export type ClientModule = typeof import('../../../platform/network/Client');",
        "export function take(client: import('../../../platform/network/Client').Client): import('../../../platform/network/Client').Client { return client; }",
        "export const clientProvider: () => import('../../../platform/network/Client').Client | undefined = () => undefined;",
        '',
      ].join('\n'),
    );
    writeSource(
      etsRoot,
      'features/search/application/IgnoredText.ts',
      [
        "// import('../presentation/Results')",
        "/* import('../../settings/presentation/Nav') */",
        "export const text = \"import('../presentation/Results')\";",
        "export const template = `import('../../settings/presentation/Nav')`;",
        'export function dynamicName(name: string) { return import(`../presentation/${name}`); }',
        'export function dynamicVar(spec: string) { return import(spec); }',
        "export function dynamicConcat() { return import('../presentation/' + 'Results'); }",
        '',
      ].join('\n'),
    );

    const metrics = scanArchitectureMetrics(dir);
    assert.deepEqual(metrics.invariants.featureApplicationToPresentation.edges, [
      'features/search/application/DynamicPresentation.ts -> features/search/presentation/Results.ets',
      'features/search/application/DynamicTemplate.ts -> features/search/presentation/Results.ets',
    ]);
    assert.deepEqual(metrics.featureUiToPlatform.edges, [
      'features/search/ui/DynamicPlatform.ts -> platform/network/Client',
    ]);
    assert.deepEqual(metrics.crossFeatureEdges, { 'search->settings': 1 });
    assert.equal(metrics.invariants.runtimeValueCycles.count, 0);

    const regressed = checkArchitectureRatchet(dir, baseline);
    assert.equal(regressed.ok, false);
    assert.ok(regressed.violations.some(v => v.includes('featureApplicationToPresentation') &&
      v.includes('features/search/application/DynamicPresentation.ts -> features/search/presentation/Results.ets') &&
      v.includes('features/search/application/DynamicTemplate.ts -> features/search/presentation/Results.ets')));
    assert.ok(regressed.violations.some(v => v.includes('UI -> platform/*') &&
      v.includes('features/search/ui/DynamicPlatform.ts -> platform/network/Client')));
    assert.ok(regressed.violations.some(v => v.includes('cross-feature value') && v.includes('search->settings')));
  });
});

test('dynamic import classification separates runtime values from type aliases, interfaces and typeof queries', () => {
  withSyntheticRepo({
    'features/search/presentation/Results.ets': [
      'export type then = string;',
      'export type catch = string;',
      'export type finally = string;',
      'export const key = 1;',
      '',
    ].join('\n'),
    'features/search/application/Clean.ts': 'export const ok = 1;\n',
  }, (dir, etsRoot) => {
    const baseline = scanArchitectureMetrics(dir);
    assert.equal(checkArchitectureRatchet(dir, baseline).ok, true);

    writeSource(
      etsRoot,
      'features/search/application/RuntimeValues.ts',
      [
        "export const runtimeTypeof = typeof import('../presentation/Results');",
        "export const thenCall = import('../presentation/Results').then(module => module.key);",
        "export const catchCall = import('../presentation/Results').catch(() => 0);",
        "export const finallyCall = import('../presentation/Results').finally(() => {});",
        "export const bracketCall = import('../presentation/Results')['then'](module => module.key);",
        "export const lazyLoad = () => import('../presentation/Results');",
        'export const templateValue = `prefix ${import(\'../presentation/Results\')} suffix`;',
        'export function run(): void {',
        "  void import('../presentation/Results');",
        '}',
        'export const commented = import(',
        '  /* lazy */',
        '  // line',
        "  '../presentation/Results'",
        ');',
        "export const nested = { load: async () => (true ? import('../presentation/Results') : null) };",
        '',
      ].join('\n'),
    );
    writeSource(
      etsRoot,
      'features/search/application/TypePositions.ts',
      [
        'declare function identity<T>(value: T): T;',
        '',
        "export type ThenAlias = import('../presentation/Results').then;",
        "export type CatchAlias = import('../presentation/Results').catch;",
        "export type FinallyAlias = import('../presentation/Results').finally;",
        "export type TypeofQuery = typeof import('../presentation/Results');",
        "export type NestedAlias = Array<import('../presentation/Results').then>;",
        'export type ObjectAlias = {',
        "  value: import('../presentation/Results').then;",
        "  load: () => import('../presentation/Results').catch;",
        '};',
        'export interface Holder {',
        "  value: import('../presentation/Results').then;",
        "  load(): import('../presentation/Results').catch;",
        '}',
        'export type CommentedAlias = import(',
        '  /* type */ // line',
        "  '../presentation/Results'",
        ').then;',
        'export function pick(',
        "  value: import('../presentation/Results').then,",
        "): import('../presentation/Results').catch {",
        '  return value;',
        '}',
        "export const annotated: import('../presentation/Results').then = 'x';",
        "export const provider: () => import('../presentation/Results').then | undefined = () => undefined;",
        'export class HolderClass {',
        "  field: import('../presentation/Results').then = 'x';",
        "  method(arg: import('../presentation/Results').catch): import('../presentation/Results').finally {",
        '    return arg;',
        '  }',
        '}',
        "export const asserted = 'x' as import('../presentation/Results').then;",
        "export const satisfied = 'x' satisfies import('../presentation/Results').then;",
        "export const genericCall = identity<import('../presentation/Results').then>('x');",
        "export const constructed = new Map<string, import('../presentation/Results').then>();",
        "export const multipleTypeOnly = 'x' as import('../presentation/Results').then | import('../presentation/Results').catch;",
        '',
      ].join('\n'),
    );
    writeSource(
      etsRoot,
      'features/search/application/TypePositionsStruct.ets',
      [
        '@Component',
        'export struct HolderStruct {',
        "  @Prop entry: () => import('../presentation/Results').then | undefined = () => undefined;",
        "  run(arg: import('../presentation/Results').catch): void {",
        "    const local: import('../presentation/Results').then = arg;",
        '  }',
        '}',
        '',
      ].join('\n'),
    );

    const metrics = scanArchitectureMetrics(dir);
    assert.deepEqual(metrics.invariants.featureApplicationToPresentation.edges, [
      'features/search/application/RuntimeValues.ts -> features/search/presentation/Results.ets',
    ]);
    const regressed = checkArchitectureRatchet(dir, baseline);
    assert.equal(regressed.ok, false);
    assert.ok(regressed.violations.some(v => v.includes('featureApplicationToPresentation') &&
      v.includes('features/search/application/RuntimeValues.ts -> features/search/presentation/Results.ets')));
    assert.ok(!regressed.violations.some(v => v.includes('TypePositions')));
  });
});

test('isolated CLI treats type-only import types as clean and runtime dynamic imports as violations', () => {
  withSyntheticRepo({
    'features/search/presentation/Results.ts': 'export type then = string;\nexport const key = 1;\n',
    'features/search/application/Clean.ts': 'export const ok = 1;\n',
  }, (dir, etsRoot) => {
    const isolatedCli = join(dir, 'scripts/check-architecture-ratchet.mjs');
    mkdirSync(join(dir, 'scripts'), { recursive: true });
    copyFileSync(CLI_PATH, isolatedCli);
    const baseline = scanArchitectureMetrics(dir);
    writeFileSync(join(dir, DEFAULT_BASELINE_RELATIVE), `${JSON.stringify(baseline, null, 2)}\n`, 'utf8');

    writeSource(
      etsRoot,
      'features/search/application/TypeOnly.ts',
      [
        "export type Alias = import('../presentation/Results').then;",
        "export type Query = typeof import('../presentation/Results');",
        "export interface Field { value: import('../presentation/Results').then; }",
        '',
      ].join('\n'),
    );
    const typeOnly = spawnSync(process.execPath, [isolatedCli], { cwd: dir, encoding: 'utf8' });
    assert.equal(typeOnly.status, 0, typeOnly.stderr);
    const typeOnlyParsed = JSON.parse(typeOnly.stdout);
    assert.equal(typeOnlyParsed.status, 'PASS');
    assert.equal(typeOnlyParsed.ok, true);
    assert.equal(typeOnlyParsed.violations.length, 0);

    writeSource(
      etsRoot,
      'features/search/application/Runtime.ts',
      [
        "export const kind = typeof import('../presentation/Results');",
        "export const chained = import('../presentation/Results').then(module => module.key);",
        '',
      ].join('\n'),
    );
    const runtime = spawnSync(process.execPath, [isolatedCli], { cwd: dir, encoding: 'utf8' });
    assert.equal(runtime.status, 1, runtime.stderr);
    const runtimeParsed = JSON.parse(runtime.stdout);
    assert.equal(runtimeParsed.status, 'FAIL');
    assert.equal(runtimeParsed.ok, false);
    assert.ok(runtimeParsed.violations.some(v => v.includes('featureApplicationToPresentation') &&
      v.includes('features/search/application/Runtime.ts -> features/search/presentation/Results.ts')));
  });
});

test('static imports, re-exports and multiple dynamic expressions in one file stay independently classified', () => {
  withSyntheticRepo({
    'features/search/presentation/Results.ets': 'export type then = string;\nexport const key = 1;\n',
    'features/search/presentation/Other.ets': 'export const key = 1;\n',
    'features/search/presentation/OnlyType.ets': 'export type then = string;\n',
    'features/search/application/Clean.ts': 'export const ok = 1;\n',
  }, (dir, etsRoot) => {
    const baseline = scanArchitectureMetrics(dir);
    assert.equal(checkArchitectureRatchet(dir, baseline).ok, true);

    writeSource(
      etsRoot,
      'features/search/application/MixedExpressions.ts',
      [
        "import { key } from '../presentation/Results';",
        "export type Picked = import('../presentation/Results').then;",
        "export const load = () => import('../presentation/Results');",
        "export const other = import('../presentation/Other').then(module => module.key);",
        'export const used = key;',
        '',
      ].join('\n'),
    );
    writeSource(
      etsRoot,
      'features/search/application/Reexport.ts',
      "export { key } from '../presentation/Results';\n",
    );
    writeSource(
      etsRoot,
      'features/search/application/StaticTypeOnly.ts',
      [
        "import type { Row } from '../presentation/Results';",
        'export const row: Row | null = null;',
        '',
      ].join('\n'),
    );
    writeSource(
      etsRoot,
      'features/search/application/OnlyTypeExpressions.ts',
      [
        "export type Picked = import('../presentation/OnlyType').then;",
        'export interface Holder {',
        "  value: typeof import('../presentation/OnlyType');",
        '}',
        '',
      ].join('\n'),
    );

    const metrics = scanArchitectureMetrics(dir);
    assert.deepEqual(metrics.invariants.featureApplicationToPresentation.edges, [
      'features/search/application/MixedExpressions.ts -> features/search/presentation/Other.ets',
      'features/search/application/MixedExpressions.ts -> features/search/presentation/Results.ets',
      'features/search/application/Reexport.ts -> features/search/presentation/Results.ets',
    ]);
    assert.ok(!metrics.invariants.featureApplicationToPresentation.edges.some(edge => edge.includes('OnlyType')));
    const regressed = checkArchitectureRatchet(dir, baseline);
    assert.equal(regressed.ok, false);
    const invariantViolation = regressed.violations.find(v => v.includes('featureApplicationToPresentation'));
    assert.ok(invariantViolation);
    assert.ok(invariantViolation.includes('features/search/application/MixedExpressions.ts -> features/search/presentation/Other.ets'));
    assert.ok(invariantViolation.includes('features/search/application/MixedExpressions.ts -> features/search/presentation/Results.ets'));
    assert.ok(invariantViolation.includes('features/search/application/Reexport.ts -> features/search/presentation/Results.ets'));
  });
});

test('each literal dynamic import form has its own value edge and CLI detail while type positions stay clean', () => {
  const target = 'features/test/presentation/x.ts';
  withSyntheticRepo({
    [target]: 'export type then = string;\nexport const ok = 1;\n',
    'features/test/application/Clean.ts': 'export const clean = true;\n',
  }, (dir, etsRoot) => {
    const baseline = scanArchitectureMetrics(dir);
    const isolatedCli = join(dir, 'scripts/check-architecture-ratchet.mjs');
    mkdirSync(join(dir, 'scripts'), { recursive: true });
    copyFileSync(CLI_PATH, isolatedCli);
    writeFileSync(join(dir, DEFAULT_BASELINE_RELATIVE), `${JSON.stringify(baseline, null, 2)}\n`, 'utf8');

    const valueCases = {
      'features/test/application/runtime-typeof.ts': "export const kind = typeof import('../presentation/x');\n",
      'features/test/application/runtime-then.ts': "export const value = import('../presentation/x').then(m => m.ok);\n",
      'features/test/application/runtime-bracket.ts': "export const x = import('../presentation/x')['then'](m => m.ok);\n",
      'features/test/application/runtime-lazy.ts': "export const x = () => import('../presentation/x');\n",
      'features/test/application/runtime-void.ts': "export function run(){ void import('../presentation/x'); }\n",
      'features/test/application/runtime-object.ts': "export const a = { load: () => import('../presentation/x') };\n",
      'features/test/application/runtime-sideeffect.ts': "export function f(){ import('../presentation/x'); }\n",
      'features/test/application/runtime-eh.ts': "export const a = import('../presentation/x').catch(() => null);\n",
      'features/test/application/runtime-cleanup.ts': "export const a = import('../presentation/x').finally(() => null);\n",
      'features/test/application/runtime-template.ts': "const s = `s${import('../presentation/x')}`;\n",
      'features/test/application/runtime-comment.ts': "export const load = async () => import(\n  /* lazy */ // line\n  '../presentation/x'\n);\n",
      'features/test/application/runtime-trailing-comma.ts': "const a = import('../presentation/x',);\n",
      'features/test/application/runtime-spread.ts': "export const a = { ...import('../presentation/x') };\n",
      'features/test/application/newline-var.ts': "let v: unknown\nimport('../presentation/x');\n",
      'features/test/application/newline-as.ts': "const v = 0 as number\nimport('../presentation/x');\n",
      'features/test/application/newline-comment.ts': "let v: string // declaration ends here\nimport('../presentation/x');\n",
      'features/test/application/same-semicolon.ts': "let v: unknown; import('../presentation/x');\n",
      'features/test/application/newline-runtime-typeof.ts': "let v: unknown\ntypeof import('../presentation/x');\n",
      'features/test/application/runtime-ets.ets': "@Component struct A { build() {} foo(){ let value: string\nimport('../presentation/x'); } }\n",
      'features/test/application/static-only.ts': "import { ok } from '../presentation/x';\nexport const used = ok;\n",
      'features/test/application/reexport.ts': "export { ok } from '../presentation/x';\n",
    };
    const cleanCases = {
      'features/test/application/import-type-then.ts': "export type T = import('../presentation/x').then;\n",
      'features/test/application/import-type-typeof.ts': "export type T = typeof import('../presentation/x');\n",
      'features/test/application/type-field.ts': "export interface Holder { value: import('../presentation/x').then; }\n",
      'features/test/application/type-newline-then.ts': "export type T =\n import('../presentation/x').then;\n",
      'features/test/application/type-generic.ts': "export const a = new Map<string, import('../presentation/x').then>();\n",
      'features/test/application/type-param.ts': "export function f(x: import('../presentation/x').then) { return x; }\n",
      'features/test/application/type-satisfies.ts': "export const satisfied = 'x' satisfies import('../presentation/x').then;\n",
      'features/test/application/type-generic-call.ts': "declare function identity<T>(value: T): T;\nexport const genericCall = identity<import('../presentation/x').then>('x');\n",
      'features/test/application/type-commented.ts': "export type CommentedAlias = import(\n  /* type */ // line\n  '../presentation/x'\n).then;\n",
      'features/test/application/type-ets.ets': "@Component struct A { @Prop x: import('../presentation/x').then; build() {} }\n",
      'features/test/application/newline-continued-type.ts': "let v:\n import('../presentation/x').then;\n",
      'features/test/application/newline-typeof-query.ts': "let v: typeof\n import('../presentation/x');\n",
      'features/test/application/static-type-only.ts': "import type { then as Row } from '../presentation/x';\nexport const row: Row | null = null;\n",
      'features/test/application/ignored-text.ts': [
        "// import('../presentation/x')",
        "/* import('../presentation/x') */",
        "export const text = \"import('../presentation/x')\";",
        "export const template = `import('../presentation/x')`;",
        '',
      ].join('\n'),
      'features/test/application/nonliteral-dynamic.ts': [
        'export function dynamicName(name: string) { return import(`../presentation/${name}`); }',
        'export function dynamicVar(spec: string) { return import(spec); }',
        "export function dynamicConcat() { return import('../presentation/' + 'x'); }",
        '',
      ].join('\n'),
    };
    for (const [relPath, content] of [...Object.entries(valueCases), ...Object.entries(cleanCases)]) {
      writeSource(etsRoot, relPath, content);
    }

    const metrics = scanArchitectureMetrics(dir);
    const edges = metrics.invariants.featureApplicationToPresentation.edges;
    const expectedEdges = Object.keys(valueCases)
      .map(relPath => `${relPath} -> ${target}`)
      .sort((a, b) => a.localeCompare(b));
    assert.equal(metrics.invariants.featureApplicationToPresentation.count, expectedEdges.length);
    assert.deepEqual(edges, expectedEdges);
    for (const relPath of Object.keys(valueCases)) {
      assert.ok(edges.includes(`${relPath} -> ${target}`), `missing value edge: ${relPath}`);
    }
    for (const relPath of Object.keys(cleanCases)) {
      assert.ok(!edges.some(edge => edge.startsWith(`${relPath} -> `)), `unexpected value edge from ${relPath}`);
    }

    const cliRun = spawnSync(process.execPath, [isolatedCli], { cwd: dir, encoding: 'utf8' });
    assert.equal(cliRun.status, 1, cliRun.stderr);
    const parsed = JSON.parse(cliRun.stdout);
    assert.equal(parsed.status, 'FAIL');
    assert.equal(parsed.ok, false);
    assert.equal(parsed.violations.length, 1);
    const invariantViolation = parsed.violations[0];
    assert.ok(invariantViolation.startsWith('Architectural invariant featureApplicationToPresentation violated: '));
    for (const relPath of Object.keys(valueCases)) {
      assert.ok(invariantViolation.includes(`${relPath} -> ${target}`), `CLI missing violation detail: ${relPath}`);
    }
    for (const relPath of Object.keys(cleanCases)) {
      assert.ok(!invariantViolation.includes(relPath), `CLI lists clean file: ${relPath}`);
    }
  });
});

test('enum declarations are erased without losing runtime edges while non-erasable namespaces keep literal edges instead of skipping files', () => {
  const target = 'features/test/presentation/x.ts';
  withSyntheticRepo({
    [target]: 'export type then = string;\nexport const ok = 1;\n',
    'features/test/application/Clean.ts': 'export const clean = true;\n',
  }, (dir, etsRoot) => {
    const baseline = scanArchitectureMetrics(dir);
    const isolatedCli = join(dir, 'scripts/check-architecture-ratchet.mjs');
    mkdirSync(join(dir, 'scripts'), { recursive: true });
    copyFileSync(CLI_PATH, isolatedCli);
    writeFileSync(join(dir, DEFAULT_BASELINE_RELATIVE), `${JSON.stringify(baseline, null, 2)}\n`, 'utf8');

    const edgeFiles = {
      'features/test/application/NonErasableRuntime.ts': [
        'export enum Mode { A }',
        "export const load = () => import('../presentation/x');",
        'export const used = Mode.A;',
        '',
      ].join('\n'),
      'features/test/application/NonErasableStatic.ts': [
        "import { ok } from '../presentation/x';",
        'export enum Mode { A }',
        'export const used = ok + Mode.A;',
        '',
      ].join('\n'),
      'features/test/application/NonErasableEts.ets': [
        'export enum Mode { A }',
        '@Component struct A { build() {} foo(){ let value: string',
        "import('../presentation/x'); } }",
        '',
      ].join('\n'),
      'features/test/application/NonErasableNamespaceRuntime.ts': [
        'export namespace Mode { export const A = 1; }',
        "export const load = () => import('../presentation/x');",
        'export const used = Mode.A;',
        '',
      ].join('\n'),
    };
    const cleanFiles = {
      'features/test/application/NonErasableType.ts': [
        'export enum Mode { A }',
        "export type Picked = import('../presentation/x').then;",
        'export const used = Mode.A;',
        '',
      ].join('\n'),
      'features/test/application/ErasableTypeOnly.ts': "export type Picked = import('../presentation/x').then;\n",
      'features/test/application/ErasableStructTypeOnly.ets': "@Component struct A { @Prop x: import('../presentation/x').then; build() {} }\n",
    };
    for (const [relPath, content] of [...Object.entries(edgeFiles), ...Object.entries(cleanFiles)]) {
      writeSource(etsRoot, relPath, content);
    }

    const metrics = scanArchitectureMetrics(dir);
    const edges = metrics.invariants.featureApplicationToPresentation.edges;
    const expectedEdges = Object.keys(edgeFiles)
      .map(relPath => `${relPath} -> ${target}`)
      .sort((a, b) => a.localeCompare(b));
    assert.deepEqual(edges, expectedEdges);
    for (const relPath of Object.keys(edgeFiles)) {
      assert.ok(edges.includes(`${relPath} -> ${target}`), `missing fallback/static edge from ${relPath}`);
    }
    for (const relPath of Object.keys(cleanFiles)) {
      assert.ok(!edges.some(edge => edge.startsWith(`${relPath} -> `)), `unexpected edge from ${relPath}`);
    }

    const cliRun = spawnSync(process.execPath, [isolatedCli], { cwd: dir, encoding: 'utf8' });
    assert.equal(cliRun.status, 1, cliRun.stderr);
    const parsed = JSON.parse(cliRun.stdout);
    assert.equal(parsed.status, 'FAIL');
    assert.equal(parsed.ok, false);
    assert.equal(parsed.violations.length, 1);
    const invariantViolation = parsed.violations[0];
    for (const relPath of Object.keys(edgeFiles)) {
      assert.ok(invariantViolation.includes(`${relPath} -> ${target}`), `CLI missing detail from ${relPath}`);
    }
    for (const relPath of Object.keys(cleanFiles)) {
      assert.ok(!invariantViolation.includes(relPath), `CLI lists clean file: ${relPath}`);
    }
  });
});

test('enum, decorator and struct erasure keeps runtime dynamic offsets while comments and template interpolation stay classified', () => {
  withSyntheticRepo({
    'features/test/presentation/x.ts': 'export type then = string;\nexport const ok = 1;\n',
    'features/test/application/Clean.ts': 'export const clean = true;\n',
  }, (dir, etsRoot) => {
    const baseline = scanArchitectureMetrics(dir);
    writeSource(etsRoot, 'features/test/application/ErasableEnumRuntime.ts', [
      'export enum Mode { A }',
      "export const load = () => import /* lazy */ ('../presentation/x');",
      'export const used = Mode.A;',
      '',
    ].join('\n'));
    writeSource(etsRoot, 'features/test/application/ErasableEnumTypeOnly.ts', [
      'export enum Mode { A }',
      "export type Picked = import('../presentation/x').then;",
      'export const used = Mode.A;',
      '',
    ].join('\n'));
    writeSource(etsRoot, 'features/test/application/InterpolatedTemplate.ts', [
      'export function load(name: string) {',
      '  return import(`../presentation/${name}`);',
      '}',
      '',
    ].join('\n'));
    writeSource(etsRoot, 'features/test/application/DecoratedStructRuntime.ets', [
      '@Component',
      'export struct Holder {',
      "  @Prop value: import('../presentation/x').then;",
      "  load() { return import('../presentation/x'); }",
      '  build() {}',
      '}',
      '',
    ].join('\n'));

    const metrics = scanArchitectureMetrics(dir);
    assert.deepEqual(metrics.invariants.featureApplicationToPresentation.edges, [
      'features/test/application/DecoratedStructRuntime.ets -> features/test/presentation/x.ts',
      'features/test/application/ErasableEnumRuntime.ts -> features/test/presentation/x.ts',
    ]);
    assert.equal(checkArchitectureRatchet(dir, baseline).ok, false);
  });
});
