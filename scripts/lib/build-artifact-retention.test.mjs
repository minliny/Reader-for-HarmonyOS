import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync,
  utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { test } from 'node:test';
import { completeNativeSyncBackup, nativeSyncBackupLimit } from './build-artifact-retention.mjs';
import { hapStageReceipt } from './hap-stage-receipt.mjs';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'reader-artifact-retention-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

function nativeBackup(root, name, mtime) {
  const directory = join(root, name);
  mkdirSync(directory);
  writeFileSync(join(directory, 'sync-complete.json'), JSON.stringify({
    name: 'reader-native-sync-backup', abi: 'x86_64', completedAt: new Date().toISOString(),
  }));
  utimesSync(directory, mtime, mtime);
  return directory;
}

function legacyNativeBackup(root, name, mtime) {
  const directory = join(root, name);
  const sha = '1'.repeat(64);
  const abi = 'x86_64';
  mkdirSync(join(directory, 'previous-sdk'), { recursive: true });
  for (const file of ['previous-native.so', 'previous-storage-bootstrap.json', `previous-${abi}-storage-bootstrap.json`]) {
    writeFileSync(join(directory, file), 'previous input');
  }
  writeFileSync(join(directory, 'preflight.json'), JSON.stringify({
    schemaVersion: 1, name: 'reader-native-preflight', abi, coreInputFingerprint: sha, buildId: sha,
    nativeSo: { path: join(root, 'package', 'libs', abi, 'libreader_core_napi.so'), bytes: 16, sha256: sha },
    vendor: { root: join(root, 'native-sync', name, 'sdk'), sha256: sha },
    storageBuildContract: { format: 'reader.storage-build-contract', version: 1,
      coreInputFingerprint: sha, coreBuildId: sha, nativeBytes: 16, nativeSha256: sha },
  }));
  utimesSync(directory, mtime, mtime);
  return directory;
}

test('sync backup retention defaults to three and validates the environment override', () => {
  assert.equal(nativeSyncBackupLimit({}), 3);
  assert.equal(nativeSyncBackupLimit({ READER_NATIVE_SYNC_KEEP_RUNS: '1' }), 1);
  for (const invalid of ['', '0', '-2', '1.5', '1e3', ' 2', '9007199254740992']) {
    assert.throws(() => nativeSyncBackupLimit({ READER_NATIVE_SYNC_KEEP_RUNS: invalid }), error =>
      error.exitCode === 2 && /READER_NATIVE_SYNC_KEEP_RUNS must be a positive integer/.test(error.message));
  }
});

test('native sync keeps the current backup and then the newest completed backups by mtime', t => {
  const root = fixture(t);
  // A future mtime on a prior directory must never displace the current stage.
  const future = Date.now() / 1000 + 86400;
  const recent = nativeBackup(root, 'sync-b11111', future + 2);
  const second = nativeBackup(root, 'sync-c11111', future + 1);
  const expired = nativeBackup(root, 'sync-d11111', future);
  const active = join(root, 'sync-e11111');
  const unrecognized = join(root, 'sync-evidence-untracked');
  const current = join(root, 'sync-000000');
  for (const dir of [active, unrecognized, current]) mkdirSync(dir);

  completeNativeSyncBackup(current, 'x86_64', nativeSyncBackupLimit({}));
  for (const kept of [recent, second, current, active, unrecognized]) assert.equal(existsSync(kept), true);
  assert.equal(existsSync(expired), false);

  const following = join(root, 'sync-000001');
  mkdirSync(following);
  completeNativeSyncBackup(following, 'x86_64', nativeSyncBackupLimit({ READER_NATIVE_SYNC_KEEP_RUNS: '1' }));
  assert.equal(existsSync(following), true);
  for (const removed of [recent, second, current]) assert.equal(existsSync(removed), false);
});

test('retention ignores symlink directories and symlink completion receipts', { skip: process.platform === 'win32' }, t => {
  const root = fixture(t);
  const backups = join(root, 'native-sync');
  mkdirSync(backups);
  const outside = nativeBackup(root, 'outside', 100);
  const directoryLink = join(backups, 'sync-a11111');
  symlinkSync(outside, directoryLink, 'dir');
  const receiptLink = join(backups, 'sync-b11111');
  mkdirSync(receiptLink);
  symlinkSync(join(outside, 'sync-complete.json'), join(receiptLink, 'sync-complete.json'));
  const current = join(backups, 'sync-000000');
  mkdirSync(current);

  completeNativeSyncBackup(current, 'x86_64', 1);
  assert.equal(lstatSync(directoryLink).isSymbolicLink(), true);
  assert.equal(lstatSync(join(receiptLink, 'sync-complete.json')).isSymbolicLink(), true);
  assert.equal(existsSync(join(outside, 'sync-complete.json')), true);
});

test('native sync prunes a completed legacy backup and preserves indeterminate recovery stages', t => {
  const root = fixture(t);
  const finished = legacyNativeBackup(root, 'sync-a11111', 100);
  const interrupted = legacyNativeBackup(root, 'sync-b11111', 100);
  const unknownReceipt = legacyNativeBackup(root, 'sync-c11111', 100);
  const invalidBackup = legacyNativeBackup(root, 'sync-d11111', 100);
  const current = join(root, 'sync-000000');
  mkdirSync(current);
  writeFileSync(join(interrupted, 'reader-core-storage-identity.v1.json'), 'still staged');
  writeFileSync(join(unknownReceipt, 'preflight.json'), '{"name":"reader-native-preflight"}');
  rmSync(join(invalidBackup, 'previous-native.so'));
  mkdirSync(join(invalidBackup, 'previous-native.so'));

  completeNativeSyncBackup(current, 'x86_64', 1);
  assert.equal(existsSync(finished), false);
  for (const retained of [interrupted, unknownReceipt, invalidBackup, current]) assert.equal(existsSync(retained), true);
});

test('HAP stage receipts keep the current failed attempt and four other completed attempts', t => {
  const root = fixture(t);
  const attempts = join(root, 'hap-attempts');
  const rollback = join(root, 'hap');
  mkdirSync(rollback);
  writeFileSync(join(rollback, 'rollback.hap'), 'protected');
  const completed = Array.from({ length: 5 }, () => hapStageReceipt(attempts, {}));
  const future = Date.now() + 86400000;
  for (const [index, receipt] of completed.entries()) {
    receipt.finish();
    receipt.report.endedAt = new Date(future + index * 1000).toISOString();
    delete receipt.report.ownerPid; // Historical receipts predate owner tracking.
    writeFileSync(receipt.file, JSON.stringify(receipt.report));
  }
  const running = hapStageReceipt(attempts, {});
  const invalid = hapStageReceipt(attempts, {});
  writeFileSync(invalid.file, '{interrupted');
  const current = hapStageReceipt(attempts, {});
  const stage = current.begin('hvigorw', ['assembleHap']);
  current.end(stage, { status: 17, stderr: 'compile failed\npassword=private' }, 10);
  current.finish(new Error('compile failed'));
  current.prune();

  assert.equal(existsSync(dirname(completed[0].file)), false);
  for (const kept of [...completed.slice(1), running, invalid, current]) assert.equal(existsSync(kept.file), true);
  const report = JSON.parse(readFileSync(current.file, 'utf8'));
  assert.equal(report.id, basename(dirname(current.file)));
  assert.equal(report.status, 'FAIL');
  assert.equal(report.failure, 'compile failed');
  assert.equal(report.stages[0].exitCode, 17);
  assert.doesNotMatch(readFileSync(join(dirname(current.file), report.stages[0].log), 'utf8'), /password=private/);
  assert.equal(readFileSync(join(rollback, 'rollback.hap'), 'utf8'), 'protected');
});

test('a retention failure keeps the completed HAP diagnostic and reports the cleanup error',
  { skip: process.platform === 'win32' }, t => {
    const root = fixture(t);
    const attempts = join(root, 'attempts');
    mkdirSync(attempts);
    const link = join(root, 'linked-attempts');
    symlinkSync(attempts, link, 'dir');
    const stageReceiptUrl = new URL('./hap-stage-receipt.mjs', import.meta.url).href;
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', [
      'const { hapStageReceipt } = await import(process.argv[1]);',
      'const attempt = hapStageReceipt(process.argv[2], {});',
      'attempt.finish(new Error("original HAP error"));',
      'attempt.prune();',
    ].join('\n'), stageReceiptUrl, link], { encoding: 'utf8' });
    assert.ifError(result.error);
    assert.equal(result.status, 0);
    assert.match(result.stderr, /Reader HAP attempt retention failed: retention requires a real directory/);
    const outcome = JSON.parse(result.stdout);
    assert.equal(outcome.status, 'FAIL');
    assert.equal(JSON.parse(readFileSync(outcome.receipt, 'utf8')).failure, 'original HAP error');
  });
