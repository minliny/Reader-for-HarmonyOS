import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { SyncWriteObservation } from '../../entry/src/main/ets/features/sync/application/SyncOperationProjection.ts';

test('a new sync operation owns independent acknowledgement and readback facts', () => {
  const previous = new SyncWriteObservation();
  previous.write.dispatched();
  const current = new SyncWriteObservation();
  assert.equal(previous.write.confirmation(), 'unknown');
  assert.equal(current.write.confirmation(), 'undispatched');
  assert.ok(current.writeGeneration > previous.writeGeneration);
  assert.equal(current.uploadQualified, false);
  assert.equal(current.configReceiptQualified, false);
});

test('WebDAV config form stacks labels vertically above full-width fields with typography tokens, section heading, and placeholders', () => {
  const page = readFileSync(
    new URL('../../entry/src/main/ets/features/sync/ui/ReaderWebDavConfigPage.ets', import.meta.url),
    'utf8',
  );
  assert.match(page, /CategorySection\(\{ title: 'WebDAV 配置' \}\)/);
  assert.doesNotMatch(page, /contentMinWidth:\s*156/);
  assert.match(
    page,
    /struct WebDavConfigFieldRow[\s\S]*?Column\(\{ space: TOK_SPACE_SM \}\)[\s\S]*?Text\(this\.label\)[\s\S]*?TYPE_SYNC_ROW_LABEL[\s\S]*?ReaderFormField\(/,
  );
  assert.match(page, /showTopDivider:\s*false/);
  assert.match(page, /placeholder:\s*'https:\/\/dav\.example\.com'/);
});
