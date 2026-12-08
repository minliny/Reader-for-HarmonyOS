import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { registerStrictHarmonyHooks } from '../helpers/strict-harmony-hooks.ts';
import { STATIC_HOST_TESTS, affectedHostDomains } from '../../scripts/test-host.mjs';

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

const LEGACY_SOURCE_SCAN_ALLOWLIST = new Set([
  'manga/manga-actions.test.ts',
]);

const LEGACY_BARRIER_STUB_ALLOWLIST = new Set([
  'settings-sync-rss/webdav-sync-orchestrator.test.ts',
]);

const ETS_SOURCE_REGEX_ASSERT_RE = /readFileSync\([^\n)]*entry\/src\/main\/ets\/[^\n)]*\.ets['"`][\s\S]{0,400}?assert\.(?:match|ok)/;
const NOOP_PREPARE_USER_CHANGE_RE = /prepareUserChange\s*\(\s*\)\s*\{\s*\}/;

test('behavioral L1 host tests do not mock internal recovery barriers as noops or scan .ets source strings instead of executing runtime code', () => {
  const sourceScanOffenders: string[] = [];
  const barrierStubOffenders: string[] = [];
  for (const file of collectTestFiles(TESTS_ROOT)) {
    const relFromTests = relative(TESTS_ROOT, file).replace(/\\/g, '/');
    const relFromRepo = `tests/${relFromTests}`;
    if (STATIC_HOST_TESTS.has(relFromRepo)) continue;
    const content = readFileSync(file, 'utf8');
    if (
      ETS_SOURCE_REGEX_ASSERT_RE.test(content) &&
      !content.includes('stripTypeScriptTypes') &&
      !LEGACY_SOURCE_SCAN_ALLOWLIST.has(relFromTests)
    ) {
      sourceScanOffenders.push(relFromTests);
    }
    if (NOOP_PREPARE_USER_CHANGE_RE.test(content) && !LEGACY_BARRIER_STUB_ALLOWLIST.has(relFromTests)) {
      barrierStubOffenders.push(relFromTests);
    }
  }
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
