import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  LEGACY_MIXED_SOURCE_REGEX_TESTS,
  checkBehavioralTestGuardrail,
} from './behavioral-test-guardrail.mjs';
import { STATIC_HOST_TESTS } from '../test-host.mjs';

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));

test('current repository passes behavioral test guardrail without new source-regex violations', () => {
  const result = checkBehavioralTestGuardrail(REPO_ROOT, STATIC_HOST_TESTS);
  assert.deepEqual(result.violations, []);
  assert.equal(result.ok, true);
  assert.deepEqual(
    result.flagged.map(item => item.file).sort(),
    [...LEGACY_MIXED_SOURCE_REGEX_TESTS].sort(),
  );
});

test('falsifiable: new behavioral test reading .ets source text fails the guardrail', () => {
  const dir = mkdtempSync(join(tmpdir(), 'behavioral-guardrail-fail-'));
  try {
    mkdirSync(join(dir, 'tests', 'sample'), { recursive: true });
    writeFileSync(
      join(dir, 'tests', 'sample', 'bad-regex.test.ts'),
      [
        "import assert from 'node:assert/strict';",
        "import { readFileSync } from 'node:fs';",
        "import { test } from 'node:test';",
        "test('scans ets source', () => {",
        "  const src = readFileSync('entry/src/main/ets/features/reading/ui/Foo.ets', 'utf8');",
        '  assert.match(src, /foo/);',
        '});',
      ].join('\n'),
    );
    const result = checkBehavioralTestGuardrail(dir, new Set(), new Set());
    assert.equal(result.ok, false);
    assert.equal(result.flagged.length, 1);
    assert.match(result.violations[0], /tests\/sample\/bad-regex\.test\.ts/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('legitimate stripTypeScriptTypes hook loader reading .ets via fileURLToPath(parsed) passes', () => {
  const dir = mkdtempSync(join(tmpdir(), 'behavioral-guardrail-loader-'));
  try {
    mkdirSync(join(dir, 'tests', 'sample'), { recursive: true });
    writeFileSync(
      join(dir, 'tests', 'sample', 'good-loader.test.ts'),
      [
        "import { readFileSync } from 'node:fs';",
        "import { stripTypeScriptTypes } from 'node:module';",
        "import { fileURLToPath } from 'node:url';",
        "import { registerStrictHarmonyHooks } from '../helpers/strict-harmony-hooks.ts';",
        'registerStrictHarmonyHooks({',
        '  load(url) {',
        '    const parsed = new URL(url);',
        "    if (!parsed.pathname.endsWith('/Sample.ets')) return undefined;",
        "    const raw = readFileSync(fileURLToPath(parsed), 'utf8');",
        "    return { format: 'module', source: stripTypeScriptTypes(raw, { mode: 'strip' }), shortCircuit: true };",
        '  },',
        '});',
        "const mod = await import('../../entry/src/main/ets/Sample.ets');",
        'void mod;',
      ].join('\n'),
    );
    const result = checkBehavioralTestGuardrail(dir, new Set(), new Set());
    assert.equal(result.ok, true);
    assert.deepEqual(result.flagged, []);
    assert.deepEqual(result.violations, []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('static source-regex test explicitly registered in staticTestSet passes', () => {
  const dir = mkdtempSync(join(tmpdir(), 'behavioral-guardrail-static-'));
  try {
    mkdirSync(join(dir, 'tests', 'sample'), { recursive: true });
    writeFileSync(
      join(dir, 'tests', 'sample', 'static-check.test.ts'),
      [
        "import { readFileSync } from 'node:fs';",
        "const src = readFileSync('entry/src/main/ets/features/reading/ui/Foo.ets', 'utf8');",
        'void src;',
      ].join('\n'),
    );
    const result = checkBehavioralTestGuardrail(
      dir,
      new Set(['tests/sample/static-check.test.ts']),
      new Set(),
    );
    assert.equal(result.ok, true);
    assert.deepEqual(result.flagged, []);
    assert.deepEqual(result.violations, []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('regex literal with quote or // plus temp-file readFileSync and non-read URL ref does not desync or false-flag', () => {
  const dir = mkdtempSync(join(tmpdir(), 'behavioral-guardrail-regex-url-'));
  try {
    mkdirSync(join(dir, 'tests', 'sample'), { recursive: true });
    writeFileSync(
      join(dir, 'tests', 'sample', 'temp-read-and-url.test.ts'),
      [
        "import assert from 'node:assert/strict';",
        "import { readFileSync } from 'node:fs';",
        "import { test } from 'node:test';",
        "test('regex with quote and temp file read plus subprocess URL', () => {",
        "  const hasQuoteOrSlash = /'|https?:\\/\\//;",
        "  const prodUrl = new URL('../../entry/src/main/ets/app/Foo.ts', import.meta.url).href;",
        "  const json = readFileSync('/tmp/fixture-output.json', 'utf8');",
        '  assert.ok(hasQuoteOrSlash && prodUrl && json);',
        '});',
      ].join('\n'),
    );
    const result = checkBehavioralTestGuardrail(dir, new Set(), new Set());
    assert.equal(result.ok, true);
    assert.deepEqual(result.flagged, []);
    assert.deepEqual(result.violations, []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('regex literal containing // before actual readFileSync of .ets source still fails guardrail', () => {
  const dir = mkdtempSync(join(tmpdir(), 'behavioral-guardrail-regex-catch-'));
  try {
    mkdirSync(join(dir, 'tests', 'sample'), { recursive: true });
    writeFileSync(
      join(dir, 'tests', 'sample', 'regex-before-bad-read.test.ts'),
      [
        "import assert from 'node:assert/strict';",
        "import { readFileSync } from 'node:fs';",
        "import { test } from 'node:test';",
        "test('regex does not hide downstream ets readFileSync', () => {",
        "  const q = /'/*/; void q;",
        "  const src = readFileSync('entry/src/main/ets/features/reading/ui/Foo.ets', 'utf8');",
        '  assert.match(src, /foo/);',
        '});',
      ].join('\n'),
    );
    const result = checkBehavioralTestGuardrail(dir, new Set(), new Set());
    assert.equal(result.ok, false);
    assert.equal(result.flagged.length, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
