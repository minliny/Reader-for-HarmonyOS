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
