import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { coreModuleUrl } from './workspace-repositories.mjs';
const { acquireBuildLease } = await import(coreModuleUrl('scripts/lib/build-resource-lock.mjs'));
import { prepareDuringNativePreflight } from '../hap-pipeline.mjs';
import { rebuildIdeCoreNative, resolveBookturnCxxSccacheLauncher } from '../hap-pipeline/native-inputs.mjs';
import { beginBuildTracking, endBuildTracking, finishBuildAttempt } from '../hap-pipeline/pipeline-runtime.mjs';
import { hapStageReceipt } from './hap-stage-receipt.mjs';

test('sync-native rejects an invalid backup budget before looking up Native inputs', t => {
  const root = mkdtempSync(join(tmpdir(), 'reader-native-sync-budget-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const pipeline = fileURLToPath(new URL('../hap-pipeline.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [pipeline, 'sync-native'], { encoding: 'utf8', env: {
    ...process.env, CARGO_TARGET_DIR: root, READER_LOCK_DIR: root, READER_BUILD_LEASE_TOKEN: '',
    READER_NATIVE_SYNC_KEEP_RUNS: '0',
  } });
  assert.ifError(result.error);
  assert.match(result.stderr, /READER_NATIVE_SYNC_KEEP_RUNS must be a positive integer/);
  assert.equal(result.status, 2);
});

test('a busy build lease keeps the failure diagnostic and a later prune protects its live owner', t => {
  const root = mkdtempSync(join(tmpdir(), 'reader-attempt-build-lease-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const attempts = join(root, 'hap-attempts');
  const env = { READER_LOCK_DIR: root };
  const history = Array.from({ length: 5 }, (_, index) => {
    const receipt = hapStageReceipt(attempts, {});
    // Historical receipt times ahead of the current wall clock make sorting
    // by completion time alone unsafe for the still-publishing process.
    const endedAt = new Date(Date.now() + 86400000 + index * 1000).toISOString();
    writeFileSync(receipt.file, JSON.stringify({ ...receipt.report, status: 'PASS', endedAt }));
    return receipt.file;
  });

  const failure = hapStageReceipt(attempts, {});
  const held = acquireBuildLease(env);
  try {
    beginBuildTracking(failure);
    finishBuildAttempt(new Error('build lease was occupied'), env);
    for (const file of history) assert.equal(existsSync(file), true, 'pruned without holding the build lease');
    const report = JSON.parse(readFileSync(failure.file, 'utf8'));
    assert.equal(report.status, 'FAIL');
    assert.equal(report.failure, 'build lease was occupied');
  } finally { endBuildTracking(); held.release(); }

  const pipelineRuntimeUrl = new URL('../hap-pipeline/pipeline-runtime.mjs', import.meta.url).href;
  const stageReceiptUrl = new URL('./hap-stage-receipt.mjs', import.meta.url).href;
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', [
    'const { beginBuildTracking, finishBuildAttempt } = await import(process.argv[1]);',
    'const { hapStageReceipt } = await import(process.argv[2]);',
    'beginBuildTracking(hapStageReceipt(process.argv[3], {}));',
    'finishBuildAttempt(undefined, { READER_LOCK_DIR: process.argv[4] });',
  ].join('\n'), pipelineRuntimeUrl, stageReceiptUrl, attempts, root], { encoding: 'utf8' });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  const current = JSON.parse(result.stdout);
  assert.notEqual(JSON.parse(readFileSync(current.receipt, 'utf8')).ownerPid, process.pid);
  for (const file of [current.receipt, failure.file, ...history.slice(2)]) assert.equal(existsSync(file), true);
  for (const file of history.slice(0, 2)) assert.equal(existsSync(file), false);
});

function childFixture(t, exitCode = 0) {
  const root = mkdtempSync(join(tmpdir(), 'reader-native-preparation-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const child = join(root, 'preflight.mjs');
  const preparationStarted = join(root, 'preparation-started');
  const childStarted = join(root, 'child-started');
  const childFinished = join(root, 'child-finished');
  // The actual child waits for the independent main-thread preparation.
  // Both the old serialized order and early rejection strand this fixture.
  writeFileSync(child, [
    "import { existsSync, writeFileSync } from 'node:fs';",
    "import { setTimeout } from 'node:timers/promises';",
    'const [preparation, started, finished, code] = process.argv.slice(2);',
    "writeFileSync(started, 'running');",
    'const deadline = Date.now() + 5000;',
    'while (!existsSync(preparation) && Date.now() < deadline) await setTimeout(10);',
    "if (!existsSync(preparation)) throw new Error('preparation was never started');",
    'await setTimeout(20);',
    "writeFileSync(finished, 'settled');",
    "if (Number(code) !== 0) console.error('Native admission fixture refused inputs');",
    'process.exitCode = Number(code);',
  ].join('\n'));
  return {
    args: [child, preparationStarted, childStarted, childFinished, String(exitCode)],
    async waitForChild() {
      const deadline = Date.now() + 5000;
      while (!existsSync(childStarted) && Date.now() < deadline) await setTimeout(10);
      assert.equal(existsSync(childStarted), true, 'preflight child never started');
    },
    notePreparation() { writeFileSync(preparationStarted, 'started'); },
    childFinished() { return existsSync(childFinished); },
  };
}

test('overlaps the child and read-only preparation and waits for the child to finish', async t => {
  const fixture = childFixture(t);
  let timing;
  const prepared = await prepareDuringNativePreflight(fixture.args, async () => {
    await fixture.waitForChild();
    assert.equal(fixture.childFinished(), false);
    fixture.notePreparation();
    return { admitted: 'identity and tools' };
  }, value => { timing = value; });
  assert.deepEqual(prepared, { admitted: 'identity and tools' });
  assert.equal(fixture.childFinished(), true);
  assert.ok(Number.isFinite(timing) && timing > 0);
});

test('preserves native failure precedence and drains the child when preparation also fails', async t => {
  const fixture = childFixture(t, 17);
  let timing;
  await assert.rejects(prepareDuringNativePreflight(fixture.args, () => {
    fixture.notePreparation();
    throw new Error('toolchain preparation failure');
  }, value => { timing = value; }), error =>
    error.exitCode === 1 && /\(17\): Native admission fixture refused inputs/.test(error.message));
  assert.equal(fixture.childFinished(), true);
  assert.ok(Number.isFinite(timing) && timing > 0);
});

test('returns the original preparation error after a successful native command has drained', async t => {
  const fixture = childFixture(t);
  const failure = new Error('invalid app identity');
  await assert.rejects(prepareDuringNativePreflight(fixture.args, () => {
    fixture.notePreparation();
    throw failure;
  }), error => error === failure);
  assert.equal(fixture.childFinished(), true);
});

test('resolveBookturnCxxSccacheLauncher probes launcher and falls back cleanly on disable or failure', t => {
  if (process.platform === 'win32') return;
  const root = mkdtempSync(join(tmpdir(), 'reader-bookturn-sccache-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const sdkHome = join(root, 'sdk');
  const llvmBin = join(sdkHome, 'native/llvm/bin');
  mkdirSync(llvmBin, { recursive: true });
  const fakeClang = join(llvmBin, 'clang++');
  writeFileSync(fakeClang, '#!/bin/sh\nexit 0\n', 'utf8');
  chmodSync(fakeClang, 0o755);

  const okLauncher = join(root, 'sccache-ok');
  const cacheSizeReceipt = join(root, 'cache-size');
  writeFileSync(okLauncher, '#!/bin/sh\nprintf "%s" "$SCCACHE_CACHE_SIZE" > "$CACHE_SIZE_RECEIPT"\n', 'utf8');
  chmodSync(okLauncher, 0o755);

  const failLauncher = join(root, 'sccache-fail');
  writeFileSync(failLauncher, '#!/bin/sh\nexit 1\n', 'utf8');
  chmodSync(failLauncher, 0o755);

  const env = { READER_SCCACHE_BIN: okLauncher, CACHE_SIZE_RECEIPT: cacheSizeReceipt };
  for (const [settings, expected] of [[{}, '3G'], [{ CI: 'true' }, '10G'], [{ SCCACHE_CACHE_SIZE: '1G' }, '1G']]) {
    assert.equal(resolveBookturnCxxSccacheLauncher(sdkHome, root, 'arm64-v8a', { ...env, ...settings }), okLauncher);
    assert.equal(readFileSync(cacheSizeReceipt, 'utf8'), expected);
  }
  assert.equal(
    resolveBookturnCxxSccacheLauncher(sdkHome, root, 'arm64-v8a', {
      READER_DISABLE_SCCACHE: '1',
      READER_SCCACHE_BIN: okLauncher,
    }),
    '',
  );
  assert.equal(
    resolveBookturnCxxSccacheLauncher(sdkHome, root, 'arm64-v8a', { READER_SCCACHE_BIN: failLauncher }),
    '',
  );
});

test('IDE Native rebuild prunes under the same lease even when the Core build fails', { skip: process.platform === 'win32' }, t => {
  const root = mkdtempSync(join(tmpdir(), 'reader-ide-native-prune-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const scripts = join(root, 'scripts');
  mkdirSync(scripts);
  const receipt = join(root, 'prune.json');
  writeFileSync(join(scripts, 'build-harmony-napi.sh'), 'test "$READER_NATIVE_BUILD_LOCKED" = 1 || exit 5\nexit 7\n');
  writeFileSync(join(scripts, 'prune-cargo-incremental.mjs'), [
    'import { writeFileSync } from "node:fs";',
    'const { READER_BUILD_LEASE_TOKEN, CARGO_TARGET_DIR } = process.env;',
    `writeFileSync(${JSON.stringify(receipt)}, JSON.stringify({ READER_BUILD_LEASE_TOKEN, CARGO_TARGET_DIR, args: process.argv.slice(2) }));`,
  ].join('\n'));
  const env = { ...process.env, READER_BUILD_LEASE_TOKEN: 'fixture-lease', CARGO_TARGET_DIR: join(root, 'target'), READER_SKIP_INCREMENTAL_PRUNE: '' };
  assert.throws(() => rebuildIdeCoreNative(root, 'arm64-v8a', 'smoke', env), /bash failed \(7\)/);
  assert.deepEqual(JSON.parse(readFileSync(receipt, 'utf8')), {
    READER_BUILD_LEASE_TOKEN: env.READER_BUILD_LEASE_TOKEN, CARGO_TARGET_DIR: env.CARGO_TARGET_DIR, args: ['--keep-per-crate', '2'],
  });
});
