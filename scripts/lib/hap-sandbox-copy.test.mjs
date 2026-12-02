import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, utimesSync,
  writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { copySourceSandbox, isCleanArkTsCompileFailure, sourceSnapshot } from '../hap-pipeline.mjs';
import { LEAN_OMITTED_FONT_FILES, leanReaderFontsSource, publishVerifiedHapRun,
  requiredHapResources } from './hap-delivery-evidence.mjs';

const asset = 'entry/src/main/resources/base/media/font.bin';
const profile = 'build-profile.json5';
const otherAbi = join('entry', 'libs', 'x86_64');

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'reader-hap-copy-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const source = join(root, 'source');
  const cache = join(root, 'cache');
  const destination = join(cache, 'project');
  const put = (repo, path, bytes) => {
    const target = join(repo, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, bytes);
  };
  put(source, asset, 'original payload');
  put(source, profile, '{"source": true}');
  put(source, join(otherAbi, 'libreader_core_napi.so'), 'unused ABI');
  put(source, 'foundation-contracts/build/generated.txt', 'generated output');
  return { source, destination, cache, put };
}

test('warm sandbox verification matches a full snapshot and retains deletions and overrides', t => {
  const { source, destination, cache, put } = fixture(t);
  const cold = copySourceSandbox(source, destination, cache);
  assert.deepEqual(cold, sourceSnapshot(destination));
  put(destination, 'entry/src/obsolete.txt', 'stale source');
  put(destination, 'entry/build/generated.txt', 'excluded output');
  const overrides = new Map([[profile, { mode: 0o600, bytes: Buffer.from('{"effective": true}') }]]);
  const warm = copySourceSandbox(source, destination, cache, { incremental: true, overrides, omitted: [otherAbi] });
  assert.deepEqual(warm, sourceSnapshot(destination));
  assert.equal(existsSync(join(destination, 'entry/src/obsolete.txt')), false);
  assert.equal(existsSync(join(destination, otherAbi)), false);
  assert.equal(existsSync(join(destination, 'foundation-contracts/build')), false);
  assert.equal(readFileSync(join(destination, 'entry/build/generated.txt'), 'utf8'), 'excluded output');
  assert.equal(readFileSync(join(destination, profile), 'utf8'), '{"effective": true}');
});

test('post-comparison same-size replacement cannot reuse the earlier digest', t => {
  const { source, destination, cache } = fixture(t);
  copySourceSandbox(source, destination, cache);
  const target = join(destination, asset);
  const timestamp = new Date('2020-01-01T00:00:00Z');
  utimesSync(target, timestamp, timestamp);
  const original = lstatSync(target, { bigint: true });
  const overrides = new Map();
  // The override iterable runs after differential copy and before final
  // validation. Replace the previously matched leaf without changing mtime.
  overrides[Symbol.iterator] = function* () {
    const replacement = `${target}.next`;
    writeFileSync(replacement, 'modified payload', { mode: Number(original.mode & 0o777n) });
    utimesSync(replacement, timestamp, timestamp);
    renameSync(replacement, target);
    const replaced = lstatSync(target, { bigint: true });
    assert.equal(replaced.size, original.size);
    assert.equal(replaced.mtimeNs, original.mtimeNs);
    assert.notEqual(replaced.ino, original.ino);
  };
  assert.throws(() => copySourceSandbox(source, destination, cache, { incremental: true, overrides }),
    /copied sandbox inputs changed/);
});

test('an incremental copy rejects a linked destination ancestor', { skip: process.platform === 'win32' }, t => {
  const { source, destination, cache } = fixture(t);
  mkdirSync(cache, { recursive: true });
  symlinkSync(source, destination, 'dir');
  assert.throws(() => copySourceSandbox(source, join(destination, 'file'), cache, { incremental: true }),
    /sandbox destination must contain real directories/);
});

test('incremental recovery remains required until a verified run has been published', t => {
  const { cache, put } = fixture(t);
  const staging = join(cache, 'staging');
  const published = join(cache, 'published');
  const marker = join(cache, 'build-in-progress');
  put(staging, 'manifest.json', '{}');
  put(cache, 'build-in-progress', 'unfinished');
  assert.throws(() => publishVerifiedHapRun(staging, published, () => {
    throw new Error('a sealed input changed');
  }, marker), /a sealed input changed/);
  assert.equal(existsSync(marker), true);
  assert.equal(existsSync(staging), true);
  assert.equal(existsSync(published), false);

  put(published, 'previous.json', '{}');
  assert.throws(() => publishVerifiedHapRun(staging, published, () => {}, marker));
  assert.equal(existsSync(marker), true);
  rmSync(published, { recursive: true });

  publishVerifiedHapRun(staging, published, () => {}, marker);
  assert.equal(existsSync(staging), false);
  assert.equal(existsSync(marker), false);
  assert.equal(readFileSync(join(published, 'manifest.json'), 'utf8'), '{}');
});

test('a recovery marker cleanup failure leaves publication committed and requires cache recovery', t => {
  const { cache, put } = fixture(t);
  const staging = join(cache, 'staging');
  const published = join(cache, 'published');
  const marker = join(cache, 'build-in-progress');
  put(staging, 'manifest.json', '{}');
  put(marker, 'unexpected-content', 'retain for recovery');

  const cleanupError = publishVerifiedHapRun(staging, published, () => {}, marker);

  assert.ok(cleanupError instanceof Error);
  assert.equal(existsSync(staging), false);
  assert.equal(readFileSync(join(published, 'manifest.json'), 'utf8'), '{}');
  assert.equal(readFileSync(join(marker, 'unexpected-content'), 'utf8'), 'retain for recovery');
});

test('isCleanArkTsCompileFailure admits ArkTS compiler errors and rejects daemon or native/packaging failures', () => {
  assert.equal(isCleanArkTsCompileFailure({
    status: 255,
    signal: null,
    stdout: '> hvigor ERROR: Failed :entry:default@CompileArkTS...\nCOMPILE RESULT:FAIL {ERROR:2 WARN:462}\n> hvigor ERROR: BUILD FAILED in 19 s 761 ms',
    stderr: '',
  }), true);
  assert.equal(isCleanArkTsCompileFailure({
    status: 255,
    signal: null,
    stdout: '> hvigor \x1b[91mERROR: Failed :entry:default@CompileArkTS... \x1b[39m\n\x1b[31mCOMPILE RESULT:FAIL {ERROR:2 WARN:458}\x1b[39m\n',
    stderr: '',
  }), true);
  assert.equal(isCleanArkTsCompileFailure({
    status: 0,
    signal: null,
    stdout: '> hvigor ERROR: Failed :entry:default@CompileArkTS...\nCOMPILE RESULT:FAIL {ERROR:1 WARN:0}',
    stderr: '',
  }), false);
  assert.equal(isCleanArkTsCompileFailure({
    status: null,
    signal: 'SIGKILL',
    stdout: '> hvigor ERROR: Failed :entry:default@CompileArkTS...\nCOMPILE RESULT:FAIL {ERROR:1 WARN:0}',
    stderr: '',
  }), false);
  assert.equal(isCleanArkTsCompileFailure({
    status: 255,
    signal: null,
    error: new Error('ETIMEDOUT'),
    stdout: '> hvigor ERROR: Failed :entry:default@CompileArkTS...\nCOMPILE RESULT:FAIL {ERROR:1 WARN:0}',
    stderr: '',
  }), false);
  assert.equal(isCleanArkTsCompileFailure({
    status: 255,
    signal: null,
    stdout: '> hvigor ERROR: Failed :entry:default@CompileArkTS...\nCOMPILE RESULT:FAIL {ERROR:1 WARN:0}\nServer has disconnected',
    stderr: '',
  }), false);
  assert.equal(isCleanArkTsCompileFailure({
    status: 255,
    signal: null,
    stdout: '> hvigor ERROR: Failed :entry:default@CompileArkTS...\nCOMPILE RESULT:FAIL {ERROR:1 WARN:0}\nABORT_WORK sent to workers.',
    stderr: '',
  }), false);
  assert.equal(isCleanArkTsCompileFailure({
    status: 255,
    signal: null,
    stdout: '> hvigor ERROR: Failed :entry:default@PackageHap...\nCOMPILE RESULT:FAIL {ERROR:1 WARN:0}',
    stderr: '',
  }), false);
});

test('copySourceSandbox omits docs, tests, and CI metadata directories outside BUILD_INPUTS', t => {
  const { source, destination, cache, put } = fixture(t);
  put(source, 'docs/guide.md', 'documentation');
  put(source, 'tests/sample.test.ts', 'unit test');
  put(source, '.github/workflows/ci.yml', 'workflow');
  put(source, '.pytest_cache/README.md', 'pytest');
  put(source, '.worktrees/wt/file.txt', 'worktree');
  put(source, 'evidence/e.json', '{}');
  put(source, 'entry/src/main/cpp/tests/unit.cpp', 'int test_main() { return 0; }\n');
  put(source, 'fonts-pack/SampleFont.ttf', 'font-bytes\n');
  const snapshot = copySourceSandbox(source, destination, cache, { incremental: false });
  assert.deepEqual(snapshot, sourceSnapshot(destination));
  assert.equal(existsSync(join(destination, 'entry/src/main/cpp/tests/unit.cpp')), true);
  for (const omitted of ['docs', 'tests', 'fonts-pack', '.github', '.pytest_cache', '.worktrees', 'evidence']) {
    assert.equal(existsSync(join(destination, omitted)), false, `${omitted} should not be copied into Hvigor sandbox`);
  }
});

test('copySourceSandbox incremental sync purges pre-existing excluded root dirs and omitted paths while preserving build caches', t => {
  const { source, destination, cache, put } = fixture(t);
  put(source, 'docs/guide.md', 'documentation');
  put(source, 'tests/sample.test.ts', 'unit test');
  put(source, 'tools/helper.mjs', 'export {};');
  put(destination, 'docs/stale.md', 'legacy copied doc');
  put(destination, 'tests/stale.test.ts', 'legacy copied test');
  put(destination, 'tools/stale.mjs', 'legacy copied tool');
  put(destination, 'entry/build/generated.txt', 'excluded output');
  put(destination, '.hvigor/cache.json', '{}');
  const snapshot = copySourceSandbox(source, destination, cache, { incremental: true, omitted: [otherAbi] });
  assert.deepEqual(snapshot, sourceSnapshot(destination));
  for (const purged of ['docs', 'tests', 'tools', otherAbi]) {
    assert.equal(existsSync(join(destination, purged)), false, `${purged} should be purged on incremental sync`);
  }
  assert.equal(readFileSync(join(destination, 'entry/build/generated.txt'), 'utf8'), 'excluded output');
  assert.equal(readFileSync(join(destination, '.hvigor/cache.json'), 'utf8'), '{}');
});

test('requiredHapResources keeps only lightweight bundled assets and excludes externalized fonts-pack CJK fonts', t => {
  const root = mkdtempSync(join(tmpdir(), 'reader-hap-required-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const required = JSON.parse(readFileSync(join(import.meta.dirname, 'hap-required-resources.json'), 'utf8'));
  const putRaw = (rel, text = `asset:${rel}\n`) => {
    const target = join(root, 'entry/src/main/resources/rawfile', rel);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, text);
  };
  for (const rel of required.paths) {
    putRaw(rel, rel === 'reader-core-storage-identity.v1.json' ? '{"schemaVersion":1}\n' : `asset:${rel}\n`);
  }
  const bundled = requiredHapResources(root);
  const bundledPaths = new Set(bundled.map(entry => entry.path));
  for (const externalized of [
    'resources/rawfile/SarasaMonoSC-Regular.ttf',
    'resources/rawfile/NotoSansSC-VF.otf',
    'resources/rawfile/NotoSerifSC-Regular.ttf',
    'resources/rawfile/LXGWWenKaiLite-Regular.ttf',
    'resources/rawfile/ZhuqueFangsong-Regular.ttf',
  ]) {
    assert.equal(bundledPaths.has(externalized), false, `${externalized} must live in fonts-pack/`);
  }
  for (const kept of [
    'resources/rawfile/reader-core-storage-identity.v1.json',
    'resources/rawfile/InterVariable.ttf',
    'resources/rawfile/ReaderMangaSans900.otf',
    'resources/rawfile/licenses/oss-reuse-NOTICE.txt',
  ]) {
    assert.equal(bundledPaths.has(kept), true, `${kept} must stay required in main HAP`);
  }
});

test('ReaderFonts.ets supports sandbox file:// loading for externalized fonts without $rawfile dependencies', async () => {
  const { readFileSync } = await import('node:fs');
  const fontSourcePath = join(import.meta.dirname, '..', '..', 'entry', 'src', 'main', 'ets', 'ui', 'foundation', 'ReaderFonts.ets');
  const source = readFileSync(fontSourcePath, 'utf8');
  assert.equal(source.includes('configureReaderFontsRoot'), true);
  assert.equal(source.includes('file://'), true);
  assert.equal(source.includes("$rawfile('InterVariable.ttf')"), true);
  assert.equal(source.includes("$rawfile('ReaderMangaSans900.otf')"), true);
  assert.equal(source.includes("$rawfile('NotoSerifSC-Regular.ttf')"), false);
  assert.equal(source.includes("$rawfile('SarasaMonoSC-Regular.ttf')"), false);
  assert.equal(leanReaderFontsSource(source), source);
});
