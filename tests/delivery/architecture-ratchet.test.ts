import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkArchitectureRatchet, DEFAULT_BASELINE_RELATIVE, scanArchitectureMetrics } from '../../scripts/check-architecture-ratchet.mjs';

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));

function makeSyntheticRepo(files) {
  const dir = mkdtempSync(join(tmpdir(), 'reader-ratchet-'));
  const etsRoot = join(dir, 'entry/src/main/ets');
  for (const [relPath, content] of Object.entries(files)) {
    const full = join(etsRoot, relPath);
    mkdirSync(join(full, '..'), { recursive: true });
    writeFileSync(full, content, 'utf8');
  }
  return dir;
}

test('HarmonyOS repository passes its committed architecture ratchet baseline', () => {
  const baseline = JSON.parse(readFileSync(join(REPO_ROOT, DEFAULT_BASELINE_RELATIVE), 'utf8'));
  const result = checkArchitectureRatchet(REPO_ROOT, baseline);
  assert.equal(result.ok, true, result.violations.join('\n'));
});

test('ratchet rejects new UI -> platform/* imports and cross-feature value growth while permitting Gateway/type-only', () => {
  const baselineDir = makeSyntheticRepo({
    'features/manga/ui/MangaPage.ets': "import { helper } from '../data/Helper';\nimport type { SessionType } from '../../reading/data/Session';\nexport const x = helper;\n",
    'features/manga/data/Helper.ts': 'export const helper = 1;\n',
    'features/manga/application/MangaGateway.ts': 'export const gw = 1;\n',
    'platform/network/Client.ts': 'export const client = 1;\n',
    'features/reading/data/Session.ts': 'export type SessionType = number;\nexport const session = 1;\n',
  });
  try {
    const baseline = scanArchitectureMetrics(baselineDir);
    assert.equal(Object.keys(baseline.crossFeatureEdges).length, 0);

    // Direct import of *Gateway within same feature is allowed
    writeFileSync(
      join(baselineDir, 'entry/src/main/ets/features/manga/ui/MangaPage.ets'),
      "import { gw } from '../application/MangaGateway';\nexport const used = gw;\n",
    );
    assert.equal(checkArchitectureRatchet(baselineDir, baseline).ok, true);

    // `import lazy` must also be enforced by UI -> platform/* and cross-feature dependency edges.
    writeFileSync(
      join(baselineDir, 'entry/src/main/ets/features/manga/ui/MangaPage.ets'),
      "import lazy { client } from '../../../platform/network/Client';\nexport const used = client;\n",
    );
    const lazyResult = checkArchitectureRatchet(baselineDir, baseline);
    assert.equal(lazyResult.ok, false);
    assert.ok(lazyResult.violations.some(v => v.includes('UI -> platform/*')));

    // UI -> platform/* and cross-feature value import still fail
    writeFileSync(
      join(baselineDir, 'entry/src/main/ets/features/manga/ui/MangaPage.ets'),
      "import { client } from '../../../platform/network/Client';\n" +
      "import { session } from '../../reading/data/Session';\n" +
      'export const used = [client, session];\n',
    );
    const result = checkArchitectureRatchet(baselineDir, baseline);
    assert.equal(result.ok, false);
    assert.ok(result.violations.some(v => v.includes('UI -> platform/*')));
    assert.ok(result.violations.some(v => v.includes('cross-feature value')));
  } finally {
    rmSync(baselineDir, { recursive: true, force: true });
  }
});

test('ratchet rejects bare empty catches, allows explained catches, and tracks subtractive metrics monotonically', () => {
  const dir = makeSyntheticRepo({
    'app/Sample.ts': 'export function a() { try { return 1; } catch (_) {} }\n',
    'features/reading/ui/NoComp.ets': 'export const helper = 1;\n',
  });
  try {
    const baseline = scanArchitectureMetrics(dir);
    assert.equal(baseline.bareEmptyCatches.total, 1);
    assert.equal(baseline.subtractiveMetrics.nonComponentUiFiles.count, 1);

    writeFileSync(
      join(dir, 'entry/src/main/ets/app/Sample.ts'),
      'export function a() { try { return 1; } catch (_) {} }\n' +
      'export function b() { try { return 2; } catch {} }\n',
    );
    mkdirSync(join(dir, 'entry/src/main/ets/features/reading/application'), { recursive: true });
    writeFileSync(
      join(dir, 'entry/src/main/ets/features/reading/application/BadIntentStore.ts'),
      'export class BadIntentStore {\n  static cache = new Map();\n}\n',
    );
    const regressed = checkArchitectureRatchet(dir, baseline);
    assert.equal(regressed.ok, false);
    assert.ok(regressed.violations.some(v => v.includes('Bare empty catch count increased in app/Sample.ts: 2 > 1')));
    assert.ok(regressed.violations.some(v => v.includes('bypassStoreFiles increased')));
    assert.ok(regressed.violations.some(v => v.includes('mutableStaticFiles increased')));

    rmSync(join(dir, 'entry/src/main/ets/features/reading/application/BadIntentStore.ts'));
    writeFileSync(
      join(dir, 'entry/src/main/ets/app/Sample.ts'),
      'export function a() { try { return 1; } catch (_) { /* best-effort teardown */ } }\n',
    );
    const improved = checkArchitectureRatchet(dir, baseline);
    assert.equal(improved.ok, true);
    assert.equal(improved.headroom.bareEmptyCatches, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('ratchet enforces runtime value cycles, layer back-edges, and BuildProfile facade without mechanical line caps', () => {
  const dir = makeSyntheticRepo({
    'common/BuildProfileFacade.ets': "import BuildProfile from '../../../../build/default/generated/profile/default/BuildProfile';\nexport const p = BuildProfile;\n",
    'app/Host.ts': "import { helper } from './Helper';\nexport const host = helper;\n",
    'app/Helper.ts': "import type { HostType } from './Host';\nexport const helper: HostType | number = 1;\nexport type HostType = number;\n",
    'platform/Net.ts': "export const net = 1;\n",
    'ui/View.ets': "@Component struct V { build() {} }\n",
  });
  try {
    const baseline = scanArchitectureMetrics(dir);
    assert.equal(baseline.invariants.runtimeValueCycles.count, 0);
    assert.equal(baseline.invariants.directBuildProfileImports.count, 0);

    // Consolidating >1500 lines in a UI component is allowed
    writeFileSync(
      join(dir, 'entry/src/main/ets/ui/View.ets'),
      "@Component struct V { build() {} }\n" + `${'// filler\n'.repeat(1600)}`,
    );
    assert.equal(checkArchitectureRatchet(dir, baseline).ok, true);

    writeFileSync(
      join(dir, 'entry/src/main/ets/app/Helper.ts'),
      "import { host } from './Host';\nexport const helper = host;\n",
    );
    writeFileSync(
      join(dir, 'entry/src/main/ets/platform/Net.ts'),
      "import { host } from '../app/Host';\nimport BuildProfile from '../../../../build/default/generated/profile/default/BuildProfile';\nexport const net = [host, BuildProfile];\n",
    );
    writeFileSync(
      join(dir, 'entry/src/main/ets/ui/View.ets'),
      "@Component struct V { build() {} }\nimport { host } from '../app/Host';\nimport { net } from '../platform/Net';\nexport const view = [host, net];\n",
    );

    const regressed = checkArchitectureRatchet(dir, baseline);
    assert.equal(regressed.ok, false);
    assert.ok(regressed.violations.some(v => v.includes('runtimeValueCycles')));
    assert.ok(regressed.violations.some(v => v.includes('platformToApp')));
    assert.ok(regressed.violations.some(v => v.includes('uiToApp')));
    assert.ok(regressed.violations.some(v => v.includes('uiToPlatform')));
    assert.ok(regressed.violations.some(v => v.includes('directBuildProfileImports')));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('ratchet rejects common -> features imports and duplicate module imports', () => {
  const dir = makeSyntheticRepo({
    'common/Shared.ts': 'export const shared = 1;\n',
    'features/reading/application/Feature.ts': 'export const a = 1; export const b = 2;\n',
  });
  try {
    const baseline = scanArchitectureMetrics(dir);
    assert.equal(baseline.invariants.commonToFeatures.count, 0);
    assert.equal(baseline.invariants.duplicateImports.count, 0);

    writeFileSync(
      join(dir, 'entry/src/main/ets/common/Shared.ts'),
      "import type { a } from '../features/reading/application/Feature';\n" +
      "import { b } from '../features/reading/application/Feature';\n" +
      "import { a as a2 } from '../features/reading/application/Feature';\n" +
      'export const shared = [b, a2];\n',
    );
    const regressed = checkArchitectureRatchet(dir, baseline);
    assert.equal(regressed.ok, false);
    assert.ok(regressed.violations.some(v => v.includes('commonToFeatures')));
    assert.ok(regressed.violations.some(v => v.includes('duplicateImports')));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('ratchet enforces monotonic reduction on features/reading/ui this.ctx.controllers.* calls', () => {
  const dir = makeSyntheticRepo({
    'features/reading/ui/ControllerA.ets': 'export class A { run() { this.ctx.controllers.b(); this.ctx.controllers.c(); } }\n',
  });
  try {
    const baseline = scanArchitectureMetrics(dir);
    assert.equal(baseline.subtractiveMetrics.readingCtxControllersCalls.total, 2);
    assert.equal(baseline.subtractiveMetrics.readingCtxControllersCalls.fileCount, 1);

    writeFileSync(
      join(dir, 'entry/src/main/ets/features/reading/ui/ControllerA.ets'),
      'export class A { run() { this.ctx.controllers.b(); this.ctx.controllers.c(); this.ctx.controllers.d(); } }\n',
    );
    const regressed = checkArchitectureRatchet(dir, baseline);
    assert.equal(regressed.ok, false);
    assert.ok(regressed.violations.some(v => v.includes('this.ctx.controllers.* call count increased')));

    writeFileSync(
      join(dir, 'entry/src/main/ets/features/reading/ui/ControllerA.ets'),
      'export class A { run() { this.ctx.controllers.b(); } }\n',
    );
    const improved = checkArchitectureRatchet(dir, baseline);
    assert.equal(improved.ok, true);
    assert.equal(improved.headroom.readingCtxControllersCalls, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('ratchet detects runtime value cycles introduced via multiline import/export statements', () => {
  const dir = makeSyntheticRepo({
    'features/manga/application/Alpha.ts': 'export const alphaValue = 1;\n',
    'features/manga/application/Beta.ts': [
      'import {',
      '  alphaValue,',
      "} from './Alpha';",
      'export const betaValue = alphaValue + 1;',
      '',
    ].join('\n'),
  });
  try {
    const baseline = scanArchitectureMetrics(dir);
    assert.equal(baseline.invariants.runtimeValueCycles.count, 0);

    writeFileSync(
      join(dir, 'entry/src/main/ets/features/manga/application/Alpha.ts'),
      [
        'import {',
        '  betaValue,',
        '}',
        "from './Beta';",
        'export const alphaValue = betaValue;',
        '',
      ].join('\n'),
    );

    const regressed = checkArchitectureRatchet(dir, baseline);
    assert.equal(regressed.ok, false);
    assert.ok(regressed.violations.some(v => v.includes('runtimeValueCycles')));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('ratchet detects multiline barrel re-exports in crossFeatureEdges', () => {
  const dir = makeSyntheticRepo({
    'features/reading/data/Other.ts': 'export const val = 1;\n',
    'features/manga/application/Clean.ts': 'export const ok = true;\n',
    'features/bookshelf/application/Consumer.ts': 'export const c = 1;\n',
  });
  try {
    const baseline = scanArchitectureMetrics(dir);
    assert.deepEqual(baseline.crossFeatureEdges, {});

    writeFileSync(
      join(dir, 'entry/src/main/ets/features/manga/application/Clean.ts'),
      [
        'export {',
        '  val,',
        "} from '../../reading/data/Other';",
        '',
      ].join('\n'),
    );
    writeFileSync(
      join(dir, 'entry/src/main/ets/features/bookshelf/application/Consumer.ts'),
      "import { val } from '../../manga/application/Clean';\nexport const c = val;\n",
    );

    const scanned = scanArchitectureMetrics(dir);
    assert.equal(scanned.crossFeatureEdges['bookshelf->reading'], 1);
    const regressed = checkArchitectureRatchet(dir, baseline);
    assert.equal(regressed.ok, false);
    assert.ok(regressed.violations.some(v => v.includes('cross-feature value') && v.includes('bookshelf->reading')));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('ratchet does not swallow across export enum boundaries into barrel or runtime value edges', () => {
  const dir = makeSyntheticRepo({
    'features/reading/data/Other.ts': 'export type OtherType = number;\nexport const val = 1;\n',
    'features/manga/application/NotABarrel.ts': [
      'export enum Mode {',
      '  A,',
      '  B,',
      '}',
      "import type { OtherType } from '../../reading/data/Other';",
      "export { val } from '../../reading/data/Other';",
      'export type { OtherType };',
      '',
    ].join('\n'),
    'features/bookshelf/application/Consumer.ts': [
      "import { Mode } from '../../manga/application/NotABarrel';",
      'export const m = Mode.A;',
      '',
    ].join('\n'),
  });
  try {
    const scanned = scanArchitectureMetrics(dir);
    // NotABarrel defines `enum Mode`, so Consumer -> NotABarrel stays bookshelf->manga (not expanded to reading),
    // and `import type { OtherType }` inside NotABarrel is not counted as a second value edge.
    assert.equal(scanned.crossFeatureEdges['bookshelf->manga'], 1);
    assert.equal(scanned.crossFeatureEdges['bookshelf->reading'], undefined);
    assert.equal(scanned.crossFeatureEdges['manga->reading'], 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('ratchet does not misclassify import type preceded by export enum as a runtime value cycle', () => {
  const dir = makeSyntheticRepo({
    'features/manga/application/Alpha.ts': [
      'export enum AlphaMode {',
      '  First,',
      '  Second,',
      '}',
      "import type { BetaItem } from './Beta';",
      'export type AlphaAlias = BetaItem;',
      '',
    ].join('\n'),
    'features/manga/application/Beta.ts': [
      "import { AlphaMode } from './Alpha';",
      'export interface BetaItem { mode: AlphaMode; }',
      '',
    ].join('\n'),
  });
  try {
    const scanned = scanArchitectureMetrics(dir);
    assert.equal(scanned.invariants.runtimeValueCycles.count, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('ratchet does not swallow side-effect platform import between export const and from clause', () => {
  const dir = makeSyntheticRepo({
    'platform/SecretSideEffect.ts': 'export const side = 1;\n',
    'ui/Local.ts': 'export const Local = 1;\n',
    'ui/DemoWidget.ets': 'export const helper = 1;\n',
    'features/demo/ui/DemoPage.ets': 'export const helper = 1;\n',
  });
  try {
    const baseline = scanArchitectureMetrics(dir);
    assert.equal(baseline.invariants.uiToPlatform.count, 0);
    assert.equal(baseline.featureUiToPlatform.count, 0);

    writeFileSync(
      join(dir, 'entry/src/main/ets/ui/DemoWidget.ets'),
      [
        'export const ok = 1;',
        "import '../platform/SecretSideEffect';",
        "import { Local } from './Local';",
        'export const v = ok + Local;',
        '',
      ].join('\n'),
    );
    writeFileSync(
      join(dir, 'entry/src/main/ets/features/demo/ui/DemoPage.ets'),
      [
        'export const ok = 1;',
        "import '../../../platform/SecretSideEffect';",
        "import { Local } from './Local';",
        'export const v = ok + Local;',
        '',
      ].join('\n'),
    );

    const regressed = checkArchitectureRatchet(dir, baseline);
    assert.equal(regressed.ok, false);
    assert.ok(regressed.violations.some(v => v.includes('uiToPlatform')));
    assert.ok(regressed.violations.some(v => v.includes('UI -> platform/*')));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('ratchet counts literal dynamic imports as value edges while keeping type positions and enum type-only imports clean', () => {
  const dir = makeSyntheticRepo({
    'features/search/presentation/Results.ts': 'export type Row = number;\nexport const key = 1;\n',
    'features/search/application/Clean.ts': 'export const ok = 1;\n',
  });
  try {
    const baseline = scanArchitectureMetrics(dir);
    assert.equal(checkArchitectureRatchet(dir, baseline).ok, true);
    writeFileSync(
      join(dir, 'entry/src/main/ets/features/search/application/Runtime.ts'),
      "export const load = () => import('../presentation/Results');\n",
    );
    writeFileSync(
      join(dir, 'entry/src/main/ets/features/search/application/TypeOnly.ts'),
      "export type Picked = import('../presentation/Results').Row;\n",
    );
    writeFileSync(
      join(dir, 'entry/src/main/ets/features/search/application/EnumTypeOnly.ts'),
      'export enum Mode { A }\n' +
      "export type Picked = import('../presentation/Results').Row;\n" +
      'export const used = Mode.A;\n',
    );
    const metrics = scanArchitectureMetrics(dir);
    assert.deepEqual(metrics.invariants.featureApplicationToPresentation.edges, [
      'features/search/application/Runtime.ts -> features/search/presentation/Results.ts',
    ]);
    const regressed = checkArchitectureRatchet(dir, baseline);
    assert.equal(regressed.ok, false);
    assert.ok(regressed.violations.some(v => v.includes('featureApplicationToPresentation') &&
      v.includes('features/search/application/Runtime.ts -> features/search/presentation/Results.ts')));
    assert.ok(!regressed.violations.some(v => v.includes('TypeOnly')));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('ratchet catches newly disconnected test-only production exports when production caller is removed', () => {
  const dir = makeSyntheticRepo({
    'features/reading/ui/Guard.ts': [
      'export class GuardedHelper {',
      '  check(): boolean { return true; }',
      '}',
      '',
    ].join('\n'),
    'features/reading/ui/Host.ts': [
      "import { GuardedHelper } from './Guard';",
      'export function runHost(): boolean {',
      '  return new GuardedHelper().check();',
      '}',
      '',
    ].join('\n'),
  });
  try {
    mkdirSync(join(dir, 'tests/reading'), { recursive: true });
    writeFileSync(
      join(dir, 'tests/reading/guard.test.ts'),
      [
        "import assert from 'node:assert/strict';",
        "import { GuardedHelper } from '../../entry/src/main/ets/features/reading/ui/Guard.ts';",
        'assert.equal(new GuardedHelper().check(), true);',
        '',
      ].join('\n'),
    );

    const baseline = scanArchitectureMetrics(dir);
    assert.equal(baseline.subtractiveMetrics.testOnlyProductionExports.count, 0);
    assert.deepEqual(baseline.subtractiveMetrics.testOnlyProductionExports.entries, []);
    assert.equal(checkArchitectureRatchet(dir, baseline).ok, true);

    writeFileSync(
      join(dir, 'entry/src/main/ets/features/reading/ui/Host.ts'),
      'export function runHost(): boolean {\n  return true;\n}\n',
    );

    const regressed = checkArchitectureRatchet(dir, baseline);
    assert.equal(regressed.ok, false);
    assert.ok(
      regressed.violations.some(
        v => v.includes('test-only production export') && v.includes('GuardedHelper'),
      ),
      `Expected violation naming GuardedHelper, got: ${JSON.stringify(regressed.violations)}`,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
