import assert from 'node:assert/strict';
import test from 'node:test';
import {
  formatWebDavBackupDisplayTime,
  normalizeWebDavAutoBackupFrequency,
  selectWebDavAutoBackupPruneTargets,
  shouldRunWebDavAutoBackup,
  WEBDAV_AUTO_BACKUP_DAILY_MS,
  WEBDAV_AUTO_BACKUP_DEBOUNCE_MS,
  webDavAutoBackupLabel,
} from '../../entry/src/main/ets/features/sync/application/WebDavAutoBackupPolicy.ts';

test('WebDAV backup display time parses verbatim from filename without timezone shift', () => {
  assert.equal(formatWebDavBackupDisplayTime('reader-backup-2026-11-29_01-35-57.zip'), '2026-11-29 01:35:57');
  assert.equal(formatWebDavBackupDisplayTime('reader-backup-2026-11-29_01-35-57_123.zip'), '2026-11-29 01:35:57');
  assert.equal(formatWebDavBackupDisplayTime('reader-backup-2026-11-29_01-35-57Z.zip'), '2026-11-29 01:35:57');
  assert.equal(formatWebDavBackupDisplayTime('reader-backup-2026-11-29_01-35-57_123Z.zip'), '2026-11-29 01:35:57');
  assert.equal(formatWebDavBackupDisplayTime('invalid.zip'), 'invalid.zip');
});

test('WebDAV auto-backup frequency normalizes safely and formats user labels', () => {
  assert.equal(normalizeWebDavAutoBackupFrequency('daily'), 'daily');
  assert.equal(normalizeWebDavAutoBackupFrequency('onBackground'), 'onBackground');
  assert.equal(normalizeWebDavAutoBackupFrequency('unknown'), 'off');
  assert.equal(webDavAutoBackupLabel('off'), '关闭');
  assert.equal(webDavAutoBackupLabel('daily'), '每天');
  assert.equal(webDavAutoBackupLabel('onBackground'), '切后台时');
});

test('WebDAV auto-backup trigger obeys off, daily, onBackground, and debounce rules', () => {
  const now = 1_764_350_000_000;
  assert.equal(shouldRunWebDavAutoBackup('background', {
    frequency: 'off', lastAttemptAt: 0, lastSuccessAt: 0, lastPackageSha256: '',
  }, now), false);

  assert.equal(shouldRunWebDavAutoBackup('foreground', {
    frequency: 'onBackground', lastAttemptAt: 0, lastSuccessAt: 0, lastPackageSha256: '',
  }, now), false);

  assert.equal(shouldRunWebDavAutoBackup('background', {
    frequency: 'onBackground', lastAttemptAt: 0, lastSuccessAt: 0, lastPackageSha256: '',
  }, now), true);

  assert.equal(shouldRunWebDavAutoBackup('background', {
    frequency: 'onBackground', lastAttemptAt: now - (WEBDAV_AUTO_BACKUP_DEBOUNCE_MS - 1000),
    lastSuccessAt: 0, lastPackageSha256: '',
  }, now), false);

  assert.equal(shouldRunWebDavAutoBackup('foreground', {
    frequency: 'daily', lastAttemptAt: 0, lastSuccessAt: now - (WEBDAV_AUTO_BACKUP_DAILY_MS - 60_000),
    lastPackageSha256: '',
  }, now), false);

  assert.equal(shouldRunWebDavAutoBackup('foreground', {
    frequency: 'daily', lastAttemptAt: 0, lastSuccessAt: now - WEBDAV_AUTO_BACKUP_DAILY_MS,
    lastPackageSha256: '',
  }, now), true);
});

test('WebDAV auto-backup retention selects archives beyond latest 10 newest-first', () => {
  const names = Array.from({ length: 12 }, (_, idx) =>
    `reader-backup-2026-11-29_01-${String(20 - idx).padStart(2, '0')}-00.zip`);
  const pruned = selectWebDavAutoBackupPruneTargets(names, 10);
  assert.deepEqual(pruned, names.slice(10));
  assert.deepEqual(selectWebDavAutoBackupPruneTargets(names.slice(0, 10), 10), []);
});
