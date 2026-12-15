import assert from 'node:assert/strict';
import test from 'node:test';
import {
  classifyRecoveryFileHeader,
  classifyRecoveryFileHeaderBytes,
  formatLocalRecoveryOutcomeMessage,
  isLocalRecoveryDialogReady,
  LOCAL_RECOVERY_ENCRYPTED_MAGIC,
  LOCAL_RECOVERY_PLAIN_CORE_PASSPHRASE,
  LOCAL_RECOVERY_PLAIN_MAGIC,
  localRecoveryConfirmationText,
  resolveCoreRecoveryPassphrase,
} from '../../entry/src/main/ets/common/LocalRecoveryFormat.ts';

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

  assert.equal(isLocalRecoveryDialogReady('confirmDiscardRollback', '', '', true), true);
  assert.equal(isLocalRecoveryDialogReady('rollbackDecision', '', '', true), true);
});

test('localRecoveryConfirmationText and formatLocalRecoveryOutcomeMessage cover S-02/S-03 confirmation and outcome copy', () => {
  const stale = localRecoveryConfirmationText('confirmDiscardRollback');
  assert.equal(stale.action, '确认回退');
  assert.match(stale.message, /备份之后的更改将被丢弃/);

  const notCommitted = localRecoveryConfirmationText('rollbackDecision', 'notCommitted');
  assert.equal(notCommitted.action, '重新回滚');
  assert.match(notCommitted.message, /保留当前书库/);

  const unknown = localRecoveryConfirmationText('rollbackDecision', 'unknown');
  assert.equal(unknown.action, '重新回滚');
  assert.match(unknown.message, /保留当前书库/);

  assert.equal(
    formatLocalRecoveryOutcomeMessage({ state: 'rolledBack', rollbackSuperseded: true }),
    '已回退到恢复前的阅读库，书库已被之后的恢复操作替换。',
  );
  assert.equal(
    formatLocalRecoveryOutcomeMessage({ state: 'cancelled', rollbackKeptCurrent: true }),
    '已保留当前阅读库。',
  );
  assert.equal(
    formatLocalRecoveryOutcomeMessage({ state: 'restored', included: 2, missing: 1 }),
    '阅读库已恢复。包含原书 2 本，缺少原书 1 本。',
  );
  assert.equal(formatLocalRecoveryOutcomeMessage({ state: 'restoredHistorical' }),
    '这次恢复已被后续操作替代。');
  const interruptedMessage = formatLocalRecoveryOutcomeMessage({ state: 'interrupted' });
  assert.equal(typeof interruptedMessage, 'string');
  assert.ok((interruptedMessage ?? '').length > 0, 'interrupted outcome must surface explicit user feedback');
});

function asciiBytes(text: string): Uint8Array {
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i += 1) {
    bytes[i] = text.charCodeAt(i);
  }
  return bytes;
}

test('classifyRecoveryFileHeaderBytes classifies encrypted and plain magics even with non-UTF-8 trailing bytes', () => {
  const encMagic = asciiBytes(LOCAL_RECOVERY_ENCRYPTED_MAGIC);
  const encWithInvalidUtf8Salt = new Uint8Array([...encMagic, 0x48, 0xcc, 0x41, 0xce, 0x00, 0xd9]);
  assert.equal(classifyRecoveryFileHeaderBytes(encWithInvalidUtf8Salt), 'encrypted');

  const encWithBomAndHighBytes = new Uint8Array([...encMagic, 0xff, 0xfe, 0x80]);
  assert.equal(classifyRecoveryFileHeaderBytes(encWithBomAndHighBytes), 'encrypted');

  const plainMagic = asciiBytes(LOCAL_RECOVERY_PLAIN_MAGIC);
  const plainWithBinaryTail = new Uint8Array([...plainMagic, 0xff, 0xfe, 0x80]);
  assert.equal(classifyRecoveryFileHeaderBytes(plainWithBinaryTail), 'plain');

  assert.equal(classifyRecoveryFileHeaderBytes(encMagic.slice(0, -1)), 'invalid');
  assert.equal(classifyRecoveryFileHeaderBytes(plainMagic.slice(0, -1)), 'invalid');
  assert.equal(classifyRecoveryFileHeaderBytes(new Uint8Array([0xff, 0xfe, 0x80])), 'invalid');
  assert.equal(classifyRecoveryFileHeaderBytes(new Uint8Array(0)), 'invalid');
});

test('LocalRecoveryFile.recoveryUtf8 guards empty strings against ArkTS TextEncoder.encodeInto undefined return', async () => {
  const { readFileSync } = await import('node:fs');
  const source = readFileSync(
    new URL('../../entry/src/main/ets/platform/backup/LocalRecoveryFile.ts', import.meta.url),
    'utf8',
  );
  assert.match(
    source,
    /export\s+function\s+recoveryUtf8\s*\(\s*text:\s*string\s*\)\s*:\s*Uint8Array\s*\{\s*if\s*\(\s*text\.length\s*===\s*0\s*\)\s*return\s+new\s+Uint8Array\(0\);\s*return\s+new\s+util\.TextEncoder\('utf-8'\)\.encodeInto\(text\)\s*\?\?\s*new\s+Uint8Array\(0\);/,
  );
});
