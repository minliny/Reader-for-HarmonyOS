import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { readPreparedReadingEntrySnapshot, readReadingEntrySnapshot } from '../../entry/src/main/ets/features/reading/application/ReadingEntrySnapshot.ts';
import type { ReadingGatewayRuntime } from '../../entry/src/main/ets/features/reading/application/ReadingGatewayRuntime.ts';
import { createDownloadRuntimePortFixture } from '../helpers/download-runtime-ports-fixture.ts';

test('an explicit remote target known missing omits the optional entry snapshot request', async () => {
  const runtime = {
    supportsCoreCapability: () => true,
    request: () => assert.fail('known-missing target dispatched the optional snapshot probe'),
  } as unknown as ReadingGatewayRuntime;
  assert.equal(await readReadingEntrySnapshot(runtime, 'source', 'book', 29,
    () => true, undefined, undefined, 'missing'), undefined);
});

test('prepared entry I/O uses the asynchronous Core read and ignores a retired content epoch', async () => {
  const native = Promise.withResolvers<Record<string, unknown>>();
  let current = true;
  const runtime = createDownloadRuntimePortFixture({
    supportsCoreCapability: (capability: string) => capability === 'reading.entry.firstFrame.v1',
    request: () => assert.fail('prepared entries do not use the command queue'),
    readPreparedEntryAsync: (params: Record<string, unknown>) => {
      assert.deepEqual(params, { sourceId: 'source', bookId: 'book', chapterIndex: 29, windowScalarLimit: 16384 });
      return native.promise;
    },
  }, { preparations: { captureContentValidity: () => () => current } });
  let resolved = false;
  const pending = readPreparedReadingEntrySnapshot(runtime, 'source', 'book', 29, () => true, 'lineSeparated')
    .then(result => {
      resolved = true;
      return result;
    });
  await setImmediate();
  assert.equal(resolved, false);
  current = false;
  native.resolve({});
  assert.equal(await pending, undefined);
});
