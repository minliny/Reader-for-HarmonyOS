import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { registerStrictHarmonyHooks } from '../helpers/strict-harmony-hooks.ts';
import {
  CORE_CLI_HOST_TESTS,
  SDK_DEPENDENT_SCRIPTS_LIB_TESTS,
  STATIC_HOST_TESTS,
  affectedHostDomains,
  listScriptsLibTests,
} from '../../scripts/test-host.mjs';

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));

const TESTS_ROOT = fileURLToPath(new URL('../', import.meta.url));
const NOOP_PROXY_PATTERN = new RegExp('noop' + 'Proxy');
const INLINE_NOOP_PROXY_PATTERN = new RegExp('new\\s+Proxy\\s*\\(\\s*\\(\\)\\s*=>\\s*no' + 'op\\b');
const WILDCARD_EMPTY_KIT_FALLBACK_PATTERN = new RegExp(
  "startsWith\\(\\s*['\"]@(?:ohos|kit|hms)\\.['\"]\\s*\\)[\\s\\S]{0,160}?export\\s+default\\s+\\{\\s*\\}",
);

function collectTestFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'helpers') continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectTestFiles(full));
    } else if (entry.name.endsWith('.test.ts')) {
      results.push(full);
    }
  }
  return results.sort();
}

test('no HarmonyOS host test uses silent noop proxy or wildcard empty kit fallbacks', () => {
  const offenders: string[] = [];
  for (const file of collectTestFiles(TESTS_ROOT)) {
    const content = readFileSync(file, 'utf8');
    if (
      NOOP_PROXY_PATTERN.test(content) ||
      INLINE_NOOP_PROXY_PATTERN.test(content) ||
      WILDCARD_EMPTY_KIT_FALLBACK_PATTERN.test(content)
    ) {
      offenders.push(relative(TESTS_ROOT, file));
    }
  }
  assert.deepEqual(offenders, [], `Found forbidden silent kit fallback in: ${offenders.join(', ')}`);
});

test('registerStrictHarmonyHooks throws on property access or invocation of unstubbed HarmonyOS kits', async () => {
  const hooks = registerStrictHarmonyHooks();
  try {
    const mod = await import('@ohos.test_unstubbed_strict_probe');
    const kit = mod.default as Record<string, unknown> & (() => unknown);
    assert.throws(
      () => {
        void kit.unexpectedMethod;
      },
      /\[StrictHarmonyHooks\] Unstubbed HarmonyOS module access: @ohos\.test_unstubbed_strict_probe\.unexpectedMethod \(get\)/,
    );
    assert.throws(
      () => kit(),
      /\[StrictHarmonyHooks\] Unstubbed HarmonyOS module access: @ohos\.test_unstubbed_strict_probe \(call\)/,
    );
  } finally {
    hooks.deregister();
  }
});

test('STATIC_HOST_TESTS registry stays valid and tests/helpers changes fan out to all domains', () => {
  for (const relPath of STATIC_HOST_TESTS) {
    assert.equal(existsSync(join(REPO_ROOT, relPath)), true, `Missing static host test: ${relPath}`);
  }
  const helperAffected = affectedHostDomains(['tests/helpers/strict-harmony-hooks.ts']);
  assert.ok(helperAffected.includes('contracts') && helperAffected.includes('detail-reading'));
  assert.equal(helperAffected.includes('helpers'), false);
});

const ETS_SOURCE_REGEX_ASSERT_RE = /readFileSync\([^\n)]*entry\/src\/main\/ets\/[^\n)]*\.ets['"`][\s\S]{0,400}?assert\.(?:match|ok)/;
const NOOP_PREPARE_USER_CHANGE_RE = /prepareUserChange\s*\(\s*\)\s*\{\s*\}/;
const RAW_REGISTER_HOOKS_RE = new RegExp('\\bregister' + 'Hooks\\s*\\(');
const CAST_SUT_METHOD_OVERRIDE_RE =
  /(?:as\s+unknown\s+as\s+\{[^}]*\}\s*\)\s*\.\s*[A-Za-z0-9_]+\s*=\s*(?:async\s*)?\(|const\s+([A-Za-z0-9_]+)\s*=[^;\n]+as\s+unknown\s+as\s+\{[^}]*\}[\s\S]{0,400}?\b\1\.[A-Za-z0-9_]+\s*=\s*(?:async\s*)?\()/;

test('behavioral L1 host tests do not mock internal recovery barriers as noops, scan .ets source strings, call raw registerHooks, or cast-override SUT methods', () => {
  const sourceScanOffenders: string[] = [];
  const barrierStubOffenders: string[] = [];
  const rawRegisterHooksOffenders: string[] = [];
  const sutOverrideOffenders: string[] = [];
  for (const file of collectTestFiles(TESTS_ROOT)) {
    const relFromTests = relative(TESTS_ROOT, file).replace(/\\/g, '/');
    const relFromRepo = `tests/${relFromTests}`;
    const content = readFileSync(file, 'utf8');
    if (relFromTests !== 'contracts/strict-harmony-hooks-guardrail.test.ts' && RAW_REGISTER_HOOKS_RE.test(content)) {
      rawRegisterHooksOffenders.push(relFromTests);
    }
    if (STATIC_HOST_TESTS.has(relFromRepo)) continue;
    if (ETS_SOURCE_REGEX_ASSERT_RE.test(content) && !content.includes('stripTypeScriptTypes')) {
      sourceScanOffenders.push(relFromTests);
    }
    if (NOOP_PREPARE_USER_CHANGE_RE.test(content)) {
      barrierStubOffenders.push(relFromTests);
    }
    if (CAST_SUT_METHOD_OVERRIDE_RE.test(content)) {
      sutOverrideOffenders.push(relFromTests);
    }
  }
  assert.deepEqual(
    rawRegisterHooksOffenders,
    [],
    `Tests must use registerStrictHarmonyHooks instead of direct hook registration: ${rawRegisterHooksOffenders.join(', ')}`,
  );
  assert.deepEqual(
    sourceScanOffenders,
    [],
    `Behavioral tests must not substitute .ets regex assertions for execution (move to STATIC_HOST_TESTS or test real TS/presentation): ${sourceScanOffenders.join(', ')}`,
  );
  assert.deepEqual(
    barrierStubOffenders,
    [],
    `Behavioral tests must not stub ReaderThemeHost.prepareUserChange() as a noop: ${barrierStubOffenders.join(', ')}`,
  );
  assert.deepEqual(
    sutOverrideOffenders,
    [],
    `Behavioral tests must not cast-override SUT methods via unknown cast: ${sutOverrideOffenders.join(', ')}`,
  );
});

test('CORE_CLI_HOST_TESTS, scripts/lib tests, and HarmonyOS gates have zero orphaned entries', () => {
  const realCliConsumers: string[] = [];
  for (const file of collectTestFiles(TESTS_ROOT)) {
    const relFromRepo = `tests/${relative(TESTS_ROOT, file).replace(/\\/g, '/')}`;
    if (relFromRepo === 'tests/contracts/strict-harmony-hooks-guardrail.test.ts') continue;
    const content = readFileSync(file, 'utf8');
    if (content.includes('../helpers/real-core-cli-runtime')) {
      realCliConsumers.push(relFromRepo);
    }
  }
  assert.deepEqual(realCliConsumers.sort(), [...CORE_CLI_HOST_TESTS].sort());
  for (const relPath of CORE_CLI_HOST_TESTS) {
    assert.equal(existsSync(join(REPO_ROOT, relPath)), true, `Missing CORE_CLI_HOST_TESTS entry: ${relPath}`);
  }

  const libTests = listScriptsLibTests('all');
  const actualLibTests = readdirSync(join(REPO_ROOT, 'scripts/lib'))
    .filter(name => name.endsWith('.test.mjs'))
    .map(name => `scripts/lib/${name}`)
    .sort();
  assert.deepEqual([...libTests].sort(), actualLibTests);
  const t0SkipSdk = listScriptsLibTests('t0', { skipSdkGates: true });
  for (const sdkTest of SDK_DEPENDENT_SCRIPTS_LIB_TESTS) {
    assert.equal(existsSync(join(REPO_ROOT, sdkTest)), true, `Missing SDK_DEPENDENT_SCRIPTS_LIB_TESTS entry: ${sdkTest}`);
    assert.equal(t0SkipSdk.includes(sdkTest), false, `skipSdkGates must exclude ${sdkTest}`);
  }

  // Verify T0 scripts/lib tests have zero transitive imports into Reader-Core/.
  const collectSpecifiers = (filePath: string, seen = new Set<string>()): string[] => {
    const abs = resolve(filePath);
    if (seen.has(abs) || !existsSync(abs)) return [];
    seen.add(abs);
    const src = readFileSync(abs, 'utf8');
    const found: string[] = [];
    const importRe = /(?:from\s+|import\s+|import\s*\(\s*)['"]([^'"]+)['"]/g;
    let m: RegExpExecArray | null;
    while ((m = importRe.exec(src)) !== null) {
      const spec = m[1];
      if (!spec.startsWith('.')) continue;
      const resolved = resolve(dirname(abs), spec);
      found.push(resolved);
      found.push(...collectSpecifiers(resolved, seen));
    }
    return found;
  };
  for (const relLibTest of listScriptsLibTests('t0')) {
    const transitiveDeps = collectSpecifiers(join(REPO_ROOT, relLibTest));
    const coreLeak = transitiveDeps.find(dep => dep.includes('/Reader-Core/') || dep.includes('\\Reader-Core\\'));
    assert.equal(coreLeak, undefined, `T0 scripts/lib test ${relLibTest} must not import Reader-Core: ${coreLeak}`);
  }

  const testHostSource = readFileSync(join(REPO_ROOT, 'scripts/test-host.mjs'), 'utf8');
  const impactSource = readFileSync(join(REPO_ROOT, 'scripts/ci/run-impact-checks.mjs'), 'utf8');
  const devecoSource = readFileSync(join(REPO_ROOT, 'scripts/deveco-build.mjs'), 'utf8');
  const buildAndSignSource = readFileSync(join(REPO_ROOT, 'scripts/hap-pipeline/build-and-sign.mjs'), 'utf8');
  const hapBuildSh = readFileSync(join(REPO_ROOT, 'scripts/ci/build-unsigned-hap.sh'), 'utf8');

  assert.match(testHostSource, /listScriptsLibTests/);
  assert.match(impactSource, /--scripts-lib/);
  assert.match(impactSource, /check-architecture-ratchet/);
  assert.match(impactSource, /test-cpp-bookturn/);
  assert.doesNotMatch(devecoSource, /check-arkts-compiled-lowering\.mjs/);
  assert.doesNotMatch(devecoSource, /check-message-entrypoints\.mjs/);
  assert.match(buildAndSignSource, /check-arkts-compiled-lowering\.mjs/);
  assert.match(hapBuildSh, /check-message-entrypoints\.mjs/);
});

test('registerStrictHarmonyHooks strips ArkUI decorators and handles .ets imports with URL query parameters', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'strict-ets-query-'));
  let hooks;
  try {
    const etsPath = join(dir, 'SampleComponent.ets');
    writeFileSync(
      etsPath,
      [
        '@Observed',
        'export class SampleCounter {',
        '  @State',
        '  public count: number = 42;',
        '  @State inlineCount: number = 7;',
        '}',
        '',
      ].join('\n'),
    );
    hooks = registerStrictHarmonyHooks({ loadEts: true, stripEtsDecorators: true });
    const mod = await import(`${pathToFileURL(etsPath).href}?cacheBust=1#frag`);
    const counter = new mod.SampleCounter();
    assert.equal(counter.count, 42);
    assert.equal(counter.inlineCount, 7);
  } finally {
    hooks?.deregister();
    rmSync(dir, { recursive: true, force: true });
  }
});

const CORE_HARMONY_STUB_KEY_RE = /['"]@reader\/core-harmony['"]\s*[,:]/;
const CORE_HARMONY_RESOLVE_STUB_RE = /specifier\s*===\s*['"]@reader\/core-harmony['"][\s\S]{0,200}?(?:dataModule|data:text\/javascript)/;
const INLINE_PREFERENCES_STUB_RE = /['"]@ohos\.data\.preferences['"]\s*[,:](?!\s*STRICT_HARMONY_PREFERENCES_STUB\b)/;

test('no HarmonyOS host test stubs @reader/core-harmony or writes inline @ohos.data.preferences fakes', () => {
  const coreStubOffenders: string[] = [];
  const prefStubOffenders: string[] = [];
  for (const file of collectTestFiles(TESTS_ROOT)) {
    const relFromTests = relative(TESTS_ROOT, file).replace(/\\/g, '/');
    const content = readFileSync(file, 'utf8');
    if (CORE_HARMONY_STUB_KEY_RE.test(content) || CORE_HARMONY_RESOLVE_STUB_RE.test(content)) {
      coreStubOffenders.push(relFromTests);
    }
    if (INLINE_PREFERENCES_STUB_RE.test(content)) {
      prefStubOffenders.push(relFromTests);
    }
  }
  assert.deepEqual(coreStubOffenders, [], `Found forbidden @reader/core-harmony stub in: ${coreStubOffenders.join(', ')}`);
  assert.deepEqual(prefStubOffenders, [], `Use STRICT_HARMONY_PREFERENCES_STUB instead of inline @ohos.data.preferences stub in: ${prefStubOffenders.join(', ')}`);
});
