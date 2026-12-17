import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { test } from 'node:test';
import { STRICT_OHOS_UTIL_STUB, registerStrictHarmonyHooks } from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({ specifiers: { '@ohos.util': STRICT_OHOS_UTIL_STUB } });
const { BookAcquisitionCoordinator } =
  await import('../../entry/src/main/ets/features/reading/application/BookAcquisitionCoordinator.ts');
hooks.deregister();

test('N13 change.bookSource preserves skippedSources verbatim in the coordinator change feed', async () => {
  const coordinator = new BookAcquisitionCoordinator(async (method) => ({
    protocolVersion: 1, requestId: 1, type: 'result',
    data: method === 'change.bookSource'
      ? {
        candidates: [{ sourceId: 's2', bookUrl: 'https://s2.test/book', bookName: 'Book' }],
        skippedSources: [
          { sourceId: 's3', reason: 'httpStatus', category: 'SOURCE_HTTP_FAILED' },
          { sourceId: 's4', reason: 'ruleError' },
        ],
      }
      : {},
  }));
  try {
    type Change = Parameters<Parameters<typeof coordinator.subscribe>[0]>[0];
    const published = Promise.withResolvers<Change>();
    coordinator.subscribe(published.resolve);
    await coordinator.request('change.bookSource', { sourceId: 's1', bookId: 'b1', sourceIds: ['s2', 's3', 's4'] });
    const change = await published.promise;
    assert.deepEqual(change.skippedSources, [
      { sourceId: 's3', reason: 'httpStatus', category: 'SOURCE_HTTP_FAILED' },
      { sourceId: 's4', reason: 'ruleError' },
    ]);
    assert.deepEqual(change.identities, [{ sourceId: 's2', bookId: 'https://s2.test/book' }]);
  } finally {
    coordinator.close();
  }
});

test('N13 change.bookSource publishes an all-skipped result with no candidate identities', async () => {
  const coordinator = new BookAcquisitionCoordinator(async () => ({
    protocolVersion: 1, requestId: 1, type: 'result',
    data: { candidates: [], skippedSources: [{ sourceId: 's2', reason: 'httpStatus', category: 'SOURCE_HTTP_FAILED' }] },
  }));
  try {
    type Change = Parameters<Parameters<typeof coordinator.subscribe>[0]>[0];
    const published = Promise.withResolvers<Change>();
    coordinator.subscribe(published.resolve);
    await coordinator.request('change.bookSource', { sourceId: 's1', bookId: 'b1', sourceIds: ['s2'] });
    assert.deepEqual(await published.promise, {
      reset: false, identities: [],
      skippedSources: [{ sourceId: 's2', reason: 'httpStatus', category: 'SOURCE_HTTP_FAILED' }],
    });
  } finally {
    coordinator.close();
  }
});

test('N13 change.bookSource keeps old responses compatible when skippedSources is absent or empty', async () => {
  for (const response of [
    { candidates: [{ sourceId: 's2', bookUrl: 'https://s2.test/book', bookName: 'Book' }] },
    { candidates: [{ sourceId: 's2', bookUrl: 'https://s2.test/book', bookName: 'Book' }], skippedSources: [] },
  ]) {
    const coordinator = new BookAcquisitionCoordinator(async () => ({
      protocolVersion: 1, requestId: 1, type: 'result', data: response,
    }));
    try {
      type Change = Parameters<Parameters<typeof coordinator.subscribe>[0]>[0];
      const published = Promise.withResolvers<Change>();
      coordinator.subscribe(published.resolve);
      await coordinator.request('change.bookSource', { sourceId: 's1', bookId: 'b1', sourceIds: ['s2'] });
      const change = await published.promise;
      assert.equal(Object.prototype.hasOwnProperty.call(change, 'skippedSources'), false);
      assert.deepEqual(change, {
        reset: false, identities: [{ sourceId: 's2', bookId: 'https://s2.test/book' }],
      });
      await setImmediate();
    } finally {
      coordinator.close();
    }
  }
});
