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

test('ratchet rejects new UI -> platform/Gateway imports and cross-feature growth', () => {
  const baselineDir = makeSyntheticRepo({
    'features/manga/ui/MangaPage.ets': "import { helper } from '../data/Helper';\n",
    'features/manga/data/Helper.ts': 'export const helper = 1;\n',
    'platform/network/Client.ts': 'export const client = 1;\n',
    'features/reading/data/Session.ts': 'export const session = 1;\n',
  });
  try {
    const baseline = scanArchitectureMetrics(baselineDir);
    writeFileSync(
      join(baselineDir, 'entry/src/main/ets/features/manga/ui/MangaPage.ets'),
      "import { client } from '../../../platform/network/Client';\n" +
      "import { session } from '../../reading/data/Session';\n" +
      'export const used = [client, session];\n',
    );
    const result = checkArchitectureRatchet(baselineDir, baseline);
    assert.equal(result.ok, false);
    assert.ok(result.violations.some(v => v.includes('UI -> platform/* | *Gateway')));
    assert.ok(result.violations.some(v => v.includes('cross-feature')));
  } finally {
    rmSync(baselineDir, { recursive: true, force: true });
  }
});

test('ratchet rejects bare empty catches, allows explained catches, and rewards reductions', () => {
  const dir = makeSyntheticRepo({
    'app/Sample.ts': 'export function a() { try { return 1; } catch (_) {} }\n',
  });
  try {
    const baseline = scanArchitectureMetrics(dir);
    assert.equal(baseline.bareEmptyCatches.total, 1);

    // Adding a second bare catch fails
    writeFileSync(
      join(dir, 'entry/src/main/ets/app/Sample.ts'),
      'export function a() { try { return 1; } catch (_) {} }\n' +
      'export function b() { try { return 2; } catch {} }\n',
    );
    const regressed = checkArchitectureRatchet(dir, baseline);
    assert.equal(regressed.ok, false);
    assert.ok(regressed.violations.some(v => v.includes('Bare empty catch count increased in app/Sample.ts: 2 > 1')));

    // Replacing the bare catch with a rationale comment passes and leaves headroom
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

test('ratchet enforces runtime value cycles, layer back-edges, BuildProfile facade, and 1500-line limit', () => {
  const dir = makeSyntheticRepo({
    'common/BuildProfileFacade.ets': "import BuildProfile from '../../../../build/default/generated/profile/default/BuildProfile';\nexport const p = BuildProfile;\n",
    'app/Host.ts': "import { helper } from './Helper';\nexport const host = helper;\n",
    'app/Helper.ts': "import type { HostType } from './Host';\nexport const helper: HostType | number = 1;\nexport type HostType = number;\n",
    'platform/Net.ts': "export const net = 1;\n",
    'ui/View.ets': "export const view = 1;\n",
  });
  try {
    const baseline = scanArchitectureMetrics(dir);
    assert.equal(baseline.invariants.runtimeValueCycles.count, 0);
    assert.equal(baseline.invariants.directBuildProfileImports.count, 0);

    // Runtime value cycle (Helper -> Host value import) fails
    writeFileSync(
      join(dir, 'entry/src/main/ets/app/Helper.ts'),
      "import { host } from './Host';\nexport const helper = host;\n",
    );
    // Forbidden back-edges, direct BuildProfile import, and >1500 line file fail
    writeFileSync(
      join(dir, 'entry/src/main/ets/platform/Net.ts'),
      "import { host } from '../app/Host';\nimport BuildProfile from '../../../../build/default/generated/profile/default/BuildProfile';\nexport const net = [host, BuildProfile];\n",
    );
    writeFileSync(
      join(dir, 'entry/src/main/ets/ui/View.ets'),
      "import { host } from '../app/Host';\nimport { net } from '../platform/Net';\nexport const view = [host, net];\n" +
      `${'// filler\n'.repeat(1500)}`,
    );

    const regressed = checkArchitectureRatchet(dir, baseline);
    assert.equal(regressed.ok, false);
    assert.ok(regressed.violations.some(v => v.includes('runtimeValueCycles')));
    assert.ok(regressed.violations.some(v => v.includes('platformToApp')));
    assert.ok(regressed.violations.some(v => v.includes('uiToApp')));
    assert.ok(regressed.violations.some(v => v.includes('uiToPlatform')));
    assert.ok(regressed.violations.some(v => v.includes('directBuildProfileImports')));
    assert.ok(regressed.violations.some(v => v.includes('line limit (1500L) exceeded')));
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

test('ratchet rejects files exceeding the maxImportsPerFile ceiling', () => {
  const dir = makeSyntheticRepo({
    'app/FanOut.ts': "import { x0 } from './Mod0';\nexport const out = x0;\n",
    'app/Mod0.ts': 'export const x0 = 1;\n',
  });
  try {
    const baseline = scanArchitectureMetrics(dir);
    assert.equal(baseline.invariants.maxImportsPerFile.observedMax, 1);

    const extraImports = Array.from({ length: 74 }, (_, i) => `import { m${i} } from './M${i}';`).join('\n');
    const modFiles = {};
    for (let i = 0; i < 74; i++) {
      modFiles[`entry/src/main/ets/app/M${i}.ts`] = `export const m${i} = ${i};\n`;
    }
    for (const [p, content] of Object.entries(modFiles)) {
      writeFileSync(join(dir, p), content, 'utf8');
    }
    writeFileSync(
      join(dir, 'entry/src/main/ets/app/FanOut.ts'),
      `${extraImports}\nexport const out = m0;\n`,
    );
    const regressed = checkArchitectureRatchet(dir, baseline);
    assert.equal(regressed.ok, false);
    assert.ok(regressed.violations.some(v => v.includes('File import limit (73) exceeded')));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
