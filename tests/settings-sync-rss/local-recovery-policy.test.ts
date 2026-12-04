import assert from 'node:assert/strict';
import test from 'node:test';
import {
  classifyRecoveryFileHeader,
  isLocalRecoveryDialogReady,
  LOCAL_RECOVERY_ENCRYPTED_MAGIC,
  LOCAL_RECOVERY_PLAIN_CORE_PASSPHRASE,
  LOCAL_RECOVERY_PLAIN_MAGIC,
  resolveCoreRecoveryPassphrase,
} from '../../entry/src/main/ets/platform/backup/LocalRecoveryFormat.ts';

test('classifyRecoveryFileHeader distinguishes encrypted, plain, and invalid headers without overlap', () => {
  assert.equal(classifyRecoveryFileHeader(`${LOCAL_RECOVERY_ENCRYPTED_MAGIC}payload`), 'encrypted');
  assert.equal(classifyRecoveryFileHeader(`${LOCAL_RECOVERY_PLAIN_MAGIC}payload`), 'plain');
  assert.equal(classifyRecoveryFileHeader(LOCAL_RECOVERY_ENCRYPTED_MAGIC.slice(0, -1)), 'invalid');
  assert.equal(classifyRecoveryFileHeader(LOCAL_RECOVERY_PLAIN_MAGIC.slice(0, -1)), 'invalid');
  assert.equal(classifyRecoveryFileHeader(''), 'invalid');
  assert.equal(classifyRecoveryFileHeader('ReaderLocalRecovery/2\n'), 'invalid');
});

test('resolveCoreRecoveryPassphrase maps blank user passphrase to internal sentinel and keeps non-empty verbatim', () => {
  assert.equal(resolveCoreRecoveryPassphrase(''), LOCAL_RECOVERY_PLAIN_CORE_PASSPHRASE);
  assert.ok(LOCAL_RECOVERY_PLAIN_CORE_PASSPHRASE.length > 0);
  assert.equal(resolveCoreRecoveryPassphrase('  secret 123  '), '  secret 123  ');
  assert.equal(resolveCoreRecoveryPassphrase('a'), 'a');
});

test('isLocalRecoveryDialogReady enforces optional export, mandatory unlock, and pending-aware rollback', () => {
  assert.equal(isLocalRecoveryDialogReady('export', '', '', true), true);
  assert.equal(isLocalRecoveryDialogReady('export', 'abc', '', true), false);
  assert.equal(isLocalRecoveryDialogReady('export', 'abc', 'abd', true), false);
  assert.equal(isLocalRecoveryDialogReady('export', 'abc', 'abc', true), true);

  assert.equal(isLocalRecoveryDialogReady('unlock', '', '', true), false);
  assert.equal(isLocalRecoveryDialogReady('unlock', 'abc', '', true), true);

  assert.equal(isLocalRecoveryDialogReady('apply', '', '', true), true);
  assert.equal(isLocalRecoveryDialogReady('apply', 'abc', '', true), true);

  assert.equal(isLocalRecoveryDialogReady('rollback', '', '', false), true);
  assert.equal(isLocalRecoveryDialogReady('rollback', '', '', true), false);
  assert.equal(isLocalRecoveryDialogReady('rollback', 'abc', '', true), true);
});
