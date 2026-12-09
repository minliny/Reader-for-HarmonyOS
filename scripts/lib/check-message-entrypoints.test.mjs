import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { inventoryMessageEntrypoints } from '../../tools/check-message-entrypoints.mjs';

test('ownedAlertCallback requires an arrow or function expression rather than an eager sibling argument', () => {
  const dir = mkdtempSync(join(tmpdir(), 'msg-entrypoint-test-'));
  try {
    const etsDir = join(dir, 'entry/src/main/ets/sample');
    mkdirSync(etsDir, { recursive: true });
    writeFileSync(
      join(etsDir, 'AlertCases.ts'),
      [
        'class SampleOwner {',
        '  eagerMisuse() {',
        '    const owner = new ReaderNativeAlertOwner();',
        '    owner.present(AlertDialog.show({}));',
        '  }',
        '  validCallback() {',
        '    const owner = new ReaderNativeAlertOwner();',
        '    owner.present(() => { AlertDialog.show({}); });',
        '  }',
        '}',
        '',
      ].join('\n'),
    );

    const inventory = inventoryMessageEntrypoints({
      rootDir: dir,
      files: ['entry/src/main/ets/sample/AlertCases.ts'],
    });
    const eagerEntry = inventory.entries.find(e => e.member === 'eagerMisuse' && e.family === 'native.alert');
    const validEntry = inventory.entries.find(e => e.member === 'validCallback' && e.family === 'native.alert');
    assert.ok(eagerEntry, 'expected eagerMisuse native.alert entry');
    assert.equal(eagerEntry.nativeOwnerCallback, false);
    assert.ok(validEntry, 'expected validCallback native.alert entry');
    assert.equal(validEntry.nativeOwnerCallback, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
