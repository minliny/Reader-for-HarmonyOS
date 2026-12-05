import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BookRequestNotDispatchedError } from '../../entry/src/main/ets/app/BookRequestScheduler.ts';
import { CoreReadingAnchor } from '../../entry/src/main/ets/features/reading/application/ReadingMeasurementFacts.ts';
import { ReadingPositionGateway } from '../../entry/src/main/ets/features/reading/application/ReadingPositionGateway.ts';
import type { ReadingSessionChapter } from '../../entry/src/main/ets/features/reading/application/ReadingChapterWindow.ts';
import type { ReadingGatewayRuntime } from '../../entry/src/main/ets/features/reading/application/ReadingGatewayRuntime.ts';

for (const sourceId of ['local', 'source']) {
  test(`${sourceId} preflight rejection is recognized as an unsent position write`, async () => {
    const runtime = { request: () => assert.fail('invalid position must not be sent') } as unknown as ReadingGatewayRuntime;
    const gateway = new ReadingPositionGateway(runtime);
    const anchor = new CoreReadingAnchor(2, 15, 0.375, 'presentation-only-hash');
    await assert.rejects(gateway.write({ sourceId, bookId: 'book' }, anchor, undefined, {
      anchor, layout: { viewportWidth: 360, viewportHeight: 640, fontScale: 1, lineHeight: 1.5 },
    }), BookRequestNotDispatchedError);
  });
}

test('cross-chapter canonical dispatch projects the Core body pair and directory authority', async () => {
  const sourceId = 'source';
  const bookId = 'book';
  const directoryTargetProof = {
    sourceId, bookId, catalogRevision: 'catalog-2', structureRevision: 'structure-3',
    nodeId: 'node-4', chapterIndex: 2, url: 'https://example.invalid/chapter-2',
  };
  const chapter: ReadingSessionChapter = {
    sourceId, bookId, chapterIndex: 2, chapterTitle: '第二章', chapterUrl: directoryTargetProof.url,
    content: '阅读正文', images: [], contentVersion: 'layout-cache', bodyVersion: 'core-body',
    processingVersion: 'core-rules', directoryTargetProof, extractionVia: 'rule',
  };
  const anchor = CoreReadingAnchor.fromChapter(chapter, 2, 0.5);
  let dispatched: Record<string, unknown> | undefined;
  const runtime = { request: async (method: string, params: Record<string, unknown>) => {
    assert.equal(method, 'reading.progress.update');
    dispatched = params;
    // Stop at the dispatch boundary without manufacturing a Core result.
    throw new Error('dispatch observed');
  } } as unknown as ReadingGatewayRuntime;
  const gateway = new ReadingPositionGateway(runtime);
  await assert.rejects(gateway.write({ sourceId, bookId },
    { chapterIndex: 2, chapterOffset: 2, chapterProgress: 0.5 }, undefined,
    { anchor, layout: { viewportWidth: 360, viewportHeight: 640, fontScale: 1 } }), /dispatch observed/);
  assert.equal(dispatched?.['expectedBodyVersion'], 'core-body');
  assert.equal(dispatched?.['expectedProcessingVersion'], 'core-rules');
  assert.deepEqual(dispatched?.['directoryTargetProof'], directoryTargetProof);
});
