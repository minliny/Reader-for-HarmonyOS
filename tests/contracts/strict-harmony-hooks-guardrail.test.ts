import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  ATOMIC_FILE_FS_STUB,
  STRICT_HARMONY_FS_STUB,
  createStrictHarmonyFsStub,
} from '../helpers/atomic-file-fs-stub.ts';
import {
  STRICT_ARKTS_UTIL_STUB,
  STRICT_OHOS_HTTP_STUB,
  STRICT_OHOS_URL_STUB,
  createStrictOhosHttpStub,
  createStrictOhosUtilStub,
  createStrictPerformanceKitStub,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';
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
function inlineKitRule(pkg: string, pattern: RegExp, replacement: string, allowlist: ReadonlySet<string> = new Set()) {
  return { name: `@${pkg}`, pattern, replacement, allowlist };
}

const INLINE_KIT_STUB_RULES = [
  inlineKitRule('ohos.data.preferences', /['"]@ohos\.data\.preferences['"]\s*[,:](?!\s*STRICT_HARMONY_PREFERENCES_STUB\b)/, 'STRICT_HARMONY_PREFERENCES_STUB'),
  inlineKitRule('ohos.file.fs', /['"]@ohos\.file\.fs['"]\s*[,:](?!\s*(?:ATOMIC_FILE_FS_STUB\b|STRICT_HARMONY_FS_STUB\b|createStrictHarmonyFsStub\s*\())/, 'STRICT_HARMONY_FS_STUB / createStrictHarmonyFsStub(...)', new Set(['settings-sync-rss/local-recovery-unlink.test.ts'])),
  inlineKitRule('ohos.hilog', /['"]@ohos\.hilog['"]\s*[,:](?!\s*STRICT_HILOG_STUB\b)/, 'STRICT_HILOG_STUB'),
  inlineKitRule('ohos.util', /['"]@ohos\.util['"]\s*[,:](?!\s*(?:STRICT_OHOS_UTIL_STUB\b|createStrictOhosUtilStub\s*\())/, 'STRICT_OHOS_UTIL_STUB / createStrictOhosUtilStub(...)'),
  inlineKitRule('ohos.url', /['"]@ohos\.url['"]\s*[,:](?!\s*STRICT_OHOS_URL_STUB\b)/, 'STRICT_OHOS_URL_STUB'),
  inlineKitRule('ohos.net.http', /['"]@ohos\.net\.http['"]\s*[,:](?!\s*(?:STRICT_OHOS_HTTP_STUB\b|createStrictOhosHttpStub\s*\())/, 'STRICT_OHOS_HTTP_STUB / createStrictOhosHttpStub(...)'),
  inlineKitRule('kit.ArkData', /['"]@kit\.ArkData['"]\s*[,:](?!\s*STRICT_ARKDATA_STUB\b)/, 'STRICT_ARKDATA_STUB'),
  inlineKitRule('kit.PerformanceAnalysisKit', /['"]@kit\.PerformanceAnalysisKit['"]\s*[,:](?!\s*(?:STRICT_PERFORMANCE_KIT_STUB\b|createStrictPerformanceKitStub\s*\())/, 'STRICT_PERFORMANCE_KIT_STUB / createStrictPerformanceKitStub(...)'),
  inlineKitRule('kit.ArkTS', /['"]@kit\.ArkTS['"]\s*[,:](?!\s*STRICT_ARKTS_UTIL_STUB\b)/, 'STRICT_ARKTS_UTIL_STUB'),
  inlineKitRule('kit.AbilityKit', /['"]@kit\.AbilityKit['"]\s*[,:](?!\s*STRICT_ABILITY_KIT_STUB\b)/, 'STRICT_ABILITY_KIT_STUB'),
  inlineKitRule(
    'empty @kit.ImageKit',
    /['"]@kit\.ImageKit['"]\s*[,:]\s*[`'"][\s\S]{0,120}?(?:export\s+default\s*\{\s*\}|export\s+const\s+image\s*=\s*\{\s*\})/,
    'STRICT_IMAGEKIT_STUB',
  ),
  inlineKitRule(
    'empty @kit.RemoteCommunicationKit',
    /['"]@kit\.RemoteCommunicationKit['"]\s*[,:]\s*[`'"][\s\S]{0,120}?(?:export\s+default\s*\{\s*\}|export\s+const\s+rcp\s*=\s*\{\s*\})/,
    'STRICT_EMPTY_RCP_STUB',
  ),
];

test('no HarmonyOS host test stubs @reader/core-harmony or writes inline shared HarmonyOS kit fakes', () => {
  const coreStubOffenders: string[] = [];
  const kitStubOffenders: string[] = [];
  for (const file of collectTestFiles(TESTS_ROOT)) {
    const relFromTests = relative(TESTS_ROOT, file).replace(/\\/g, '/');
    const content = readFileSync(file, 'utf8');
    if (CORE_HARMONY_STUB_KEY_RE.test(content) || CORE_HARMONY_RESOLVE_STUB_RE.test(content)) {
      coreStubOffenders.push(relFromTests);
    }
    for (const rule of INLINE_KIT_STUB_RULES) {
      if (!rule.allowlist.has(relFromTests) && rule.pattern.test(content)) {
        kitStubOffenders.push(`${relFromTests} (${rule.name} -> use ${rule.replacement})`);
      }
    }
  }
  assert.deepEqual(coreStubOffenders, [], `Found forbidden @reader/core-harmony stub in: ${coreStubOffenders.join(', ')}`);
  assert.deepEqual(kitStubOffenders, [], `Found inline shared kit stub(s): ${kitStubOffenders.join('; ')}`);

  const matchRule = (sample: string) =>
    INLINE_KIT_STUB_RULES.some(rule => rule.pattern.test(sample));
  assert.equal(matchRule(`'${'@kit.'}RemoteCommunicationKit': 'export const rcp = {};'`), true);
  assert.equal(matchRule(`'${'@kit.'}ImageKit': 'export const image = {};'`), true);
  assert.equal(matchRule(`'${'@ohos.'}util': 'export default {};'`), true);
  assert.equal(matchRule(`'${'@ohos.'}net.http': 'export default {};'`), true);
  assert.equal(matchRule(`'${'@ohos.'}net.http': STRICT_OHOS_HTTP_STUB`), false);
  assert.equal(matchRule(`'${'@ohos.'}file.fs': 'export default {};'`), true);
  assert.equal(matchRule(`'${'@ohos.'}file.fs': STRICT_HARMONY_FS_STUB`), false);
  assert.equal(matchRule(`'${'@ohos.'}file.fs': ATOMIC_FILE_FS_STUB`), false);
  assert.equal(matchRule(`'${'@ohos.'}file.fs': createStrictHarmonyFsStub()`), false);
});

test('shared HarmonyOS url, util, and hilog stubs preserve expected runtime semantics', async () => {
  const importStub = async (source: string) =>
    (await import(`data:text/javascript,${encodeURIComponent(source)}`)).default;

  const urlMod = await importStub(STRICT_OHOS_URL_STUB);
  const resolved = urlMod.URL.parseURL('../chapter?id=2#top', 'https://example.com/book/intro');
  assert.equal(resolved.href, 'https://example.com/chapter?id=2#top');
  assert.equal(resolved.searchParams.get('id'), '2');

  const seqUtil = await importStub(
    createStrictOhosUtilStub({
      uuidMode: 'sequence',
      uuidPrefix: '99999999-1234-4234-8123-',
      defaultFatalDecode: true,
      emptyEncodeReturnsUndefined: true,
    }),
  );
  assert.equal(seqUtil.generateRandomUUID(), '99999999-1234-4234-8123-000000000001');
  assert.equal(seqUtil.generateRandomUUID(), '99999999-1234-4234-8123-000000000002');
  assert.equal(new seqUtil.TextEncoder().encodeInto(''), undefined);

  const lru = new seqUtil.LRUCache(2);
  lru.put('a', 1);
  lru.put('b', 2);
  assert.equal(lru.get('a'), 1);
  lru.put('c', 3);
  assert.equal(lru.get('b'), undefined);
  assert.equal(lru.get('a'), 1);
  lru.remove('a');
  assert.equal(lru.get('a'), undefined);

  const b64 = new seqUtil.Base64Helper();
  const encoded = b64.encodeToStringSync(new Uint8Array([104, 105]));
  assert.deepEqual(Array.from(b64.decodeSync(encoded)), [104, 105]);

  const arkts = (await import(`data:text/javascript,${encodeURIComponent(STRICT_ARKTS_UTIL_STUB)}`));
  const arktsLru = new arkts.util.LRUCache(1);
  arktsLru.put('x', 9);
  assert.equal(arktsLru.get('x'), 9);

  const decoder = seqUtil.TextDecoder.create('utf-8');
  assert.throws(() => decoder.decodeToString(new Uint8Array([0xff])));

  const randUtil = await importStub(createStrictOhosUtilStub({ uuidMode: 'random' }));
  assert.notEqual(randUtil.generateRandomUUID(), randUtil.generateRandomUUID());

  const spyKey = '__guardrailHilogWarnSpy';
  (globalThis as Record<string, unknown>)[spyKey] = [];
  try {
    const perfKit = await import(
      `data:text/javascript,${encodeURIComponent(createStrictPerformanceKitStub({ warnSpyGlobal: spyKey }))}`
    );
    perfKit.hilog.warn(0x0, 'Tag', 'msg %{public}s', 'ok');
    assert.deepEqual((globalThis as Record<string, unknown>)[spyKey], ['msg %{public}s:ok']);
  } finally {
    delete (globalThis as Record<string, unknown>)[spyKey];
  }

  const defaultHttp = await importStub(STRICT_OHOS_HTTP_STUB);
  assert.equal(defaultHttp.RequestMethod.GET, 'GET');
  assert.equal(defaultHttp.HttpDataType.ARRAY_BUFFER, 2);
  await assert.rejects(
    () => defaultHttp.createHttp().request('https://example.test/ping', {}),
    /Unexpected @ohos\.net\.http createHttp\(\)\.request/,
  );

  const httpStateKey = '__guardrailHttpState';
  const httpState = {
    httpRequestCalls: 0,
    httpRequestImpl: async (url: string) => ({ responseCode: 200, url }),
  };
  try {
    const boundHttp = await importStub(createStrictOhosHttpStub({ stateGlobal: httpStateKey }));
    // Assign global state after import to verify lazy lookup.
    (globalThis as Record<string, unknown>)[httpStateKey] = httpState;
    const resp = await boundHttp.createHttp().request('https://example.test/ok', {});
    assert.equal(resp.responseCode, 200);
    assert.equal(httpState.httpRequestCalls, 1);
  } finally {
    delete (globalThis as Record<string, unknown>)[httpStateKey];
  }
});

test('shared STRICT_HARMONY_FS_STUB and createStrictHarmonyFsStub support recursion, ctimeNs, rmdir, and hooks', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'strict-fs-guardrail-'));
  const fsHookKey = '__guardrailFsHooks';
  const hookEvents: string[] = [];
  (globalThis as Record<string, unknown>)[fsHookKey] = {
    beforeStat(target: unknown) {
      hookEvents.push(`stat:${String(target)}`);
    },
    beforeListFile(target: unknown) {
      hookEvents.push(`list:${String(target)}`);
    },
  };
  try {
    assert.equal(STRICT_HARMONY_FS_STUB, ATOMIC_FILE_FS_STUB);
    const fsMod = (await import(
      `data:text/javascript,${encodeURIComponent(createStrictHarmonyFsStub({
        hooksGlobal: fsHookKey,
        forbidAtomicReadFully: true,
        rejectEmptyAtomicWrite: true,
      }))}`
    )).default;

    const nestedDir = join(dir, 'nested', 'inner');
    await fsMod.mkdir(nestedDir, true);
    const filePath = join(nestedDir, 'payload.txt');
    const atomic = new fsMod.AtomicFile(filePath);
    assert.throws(() => atomic.readFully(), /SYNCHRONOUS_ATOMIC_READ/);
    assert.throws(() => atomic.startWrite().end('', 'utf-8', () => {}), /EMPTY_CHUNK_FORBIDDEN/);
    await new Promise<void>((onDone, reject) => {
      const stream = atomic.startWrite();
      stream.on('error', reject);
      stream.end('hello', onDone);
    });
    atomic.finishWrite();

    const st = await fsMod.stat(filePath);
    assert.equal(st.size, 5);
    assert.equal(typeof st.mtimeNs, 'bigint');
    assert.equal(typeof st.ctimeNs, 'bigint');
    assert.deepEqual((await fsMod.listFile(dir, { recursion: true })).sort(), ['/nested/inner/payload.txt']);
    assert.deepEqual((await fsMod.listFile(`${dir}/`, { recursion: true })).sort(), ['/nested/inner/payload.txt']);
    assert.equal(hookEvents.includes(`stat:${filePath}`), true);
    assert.equal(hookEvents.includes(`list:${dir}`), true);

    await fsMod.rmdir(join(dir, 'nested'));
    assert.equal(await fsMod.access(join(dir, 'nested')), false);

    // M15/M16: OpenMode.CREATE without TRUNC preserves existing bytes; TRUNC without CREATE fails ENOENT on missing;
    // WRITE_ONLY | APPEND without CREATE appends to existing file and fails ENOENT on missing.
    const existingPath = join(dir, 'mode-existing.txt');
    const openedCreate = await fsMod.open(existingPath, fsMod.OpenMode.READ_WRITE | fsMod.OpenMode.CREATE);
    await fsMod.write(openedCreate.fd, 'HELLO');
    await fsMod.close(openedCreate.fd);

    const reopenCreateNoTrunc = await fsMod.open(existingPath, fsMod.OpenMode.WRITE_ONLY | fsMod.OpenMode.CREATE);
    await fsMod.close(reopenCreateNoTrunc.fd);
    assert.equal(await fsMod.readText(existingPath), 'HELLO');

    const appendNoCreate = await fsMod.open(existingPath, fsMod.OpenMode.WRITE_ONLY | fsMod.OpenMode.APPEND);
    await fsMod.write(appendNoCreate.fd, '-WORLD');
    await fsMod.close(appendNoCreate.fd);
    assert.equal(await fsMod.readText(existingPath), 'HELLO-WORLD');

    await assert.rejects(
      fsMod.open(join(dir, 'mode-missing-trunc.txt'), fsMod.OpenMode.WRITE_ONLY | fsMod.OpenMode.TRUNC),
      (err: { code?: number }) => err?.code === 13900002,
    );
    await assert.rejects(
      fsMod.open(join(dir, 'mode-missing-append.txt'), fsMod.OpenMode.WRITE_ONLY | fsMod.OpenMode.APPEND),
      (err: { code?: number }) => err?.code === 13900002,
    );
  } finally {
    delete (globalThis as Record<string, unknown>)[fsHookKey];
    rmSync(dir, { recursive: true, force: true });
  }
});

test('registerStrictHarmonyHooks stubs gitignored BuildProfile deterministically without entry/build artifacts', async () => {
  const hooks = registerStrictHarmonyHooks({ loadEts: true });
  try {
    const facadeUrl = pathToFileURL(join(REPO_ROOT, 'entry/src/main/ets/common/BuildProfileFacade.ets')).href;
    const facade = await import(`${facadeUrl}?guardrail_build_profile=1`);
    assert.equal(facade.DEBUG, false);
    assert.equal(facade.BUILD_MODE_NAME, 'release');
    assert.equal(facade.READER_BUILD_DEBUG, false);
    assert.equal(facade.READER_BUILD_MODE_NAME, 'release');
    assert.equal(facade.isReaderDebugBuild(), false);
  } finally {
    hooks.deregister();
  }
});
