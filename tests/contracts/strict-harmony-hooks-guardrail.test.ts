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
