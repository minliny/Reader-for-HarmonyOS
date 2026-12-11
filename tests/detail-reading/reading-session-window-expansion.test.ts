import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ReadingGatewayRuntime } from '../../entry/src/main/ets/features/reading/application/ReadingGatewayRuntime.ts';
import type { ReadingSessionChapter } from '../../entry/src/main/ets/features/reading/application/ReadingChapterWindow.ts';
import { STRICT_HARMONY_FS_STUB } from '../helpers/atomic-file-fs-stub.ts';
import {
  READING_COMMON_SPECIFIERS,
  READING_COMMON_SUFFIXES,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '@ohos.file.fs': STRICT_HARMONY_FS_STUB,
  },
  suffixes: READING_COMMON_SUFFIXES,
});
const { ReadingSessionGateway } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingSessionGateway.ts');
hooks.deregister();

test('completeEntryChapter calls readingEntryPreparations with its runtime owner receiver', async () => {
  let preparationReceiver: unknown;
  let requestCalls = 0;
  const preparations = {
    captureContentValidity: () => () => true,
  };
  const runtime = {
    readingEntryPreparations() {
      preparationReceiver = this;
      return preparations;
    },
    supportsCoreCapability(capability: string): boolean {
      return capability === 'reading.entry.snapshot.v1';
    },
    request(): never {
      requestCalls += 1;
      throw new Error('projection request reached');
    },
  } as unknown as ReadingGatewayRuntime;
  const gateway = new ReadingSessionGateway('source', 'book', { kind: 'remote' }, runtime);
  const chapter: ReadingSessionChapter = {
    sourceId: 'source',
    bookId: 'book',
    chapterIndex: 2,
    chapterTitle: 'Chapter',
    chapterUrl: 'https://example.test/chapter',
    content: 'partial',
    documentRange: { startScalar: 0, endScalar: 7, totalScalars: 20 },
    bodyVersion: 'body-v1',
    processingVersion: 'processing-v1',
    contentVersion: 'content-v1',
    extractionVia: 'rule',
    images: [],
  };

  await assert.rejects(gateway.completeEntryChapter(chapter, () => true), /projection request reached/);
  assert.equal(preparationReceiver, runtime);
  assert.equal(requestCalls, 1);
});

test('completeEntryChapter omits a runtime without a preparation owner from the bounded projection', async () => {
  let requestCalls = 0;
  const runtime = {
    supportsCoreCapability(capability: string): boolean {
      return capability === 'reading.entry.snapshot.v1';
    },
    request(): never {
      requestCalls += 1;
      throw new Error('projection request reached');
    },
  } as unknown as ReadingGatewayRuntime;
  const gateway = new ReadingSessionGateway('source', 'book', { kind: 'remote' }, runtime);
  const chapter: ReadingSessionChapter = {
    sourceId: 'source',
    bookId: 'book',
    chapterIndex: 2,
    chapterTitle: 'Chapter',
    chapterUrl: 'https://example.test/chapter',
    content: 'partial',
    documentRange: { startScalar: 0, endScalar: 7, totalScalars: 20 },
    bodyVersion: 'body-v1',
    processingVersion: 'processing-v1',
    contentVersion: 'content-v1',
    extractionVia: 'rule',
    images: [],
  };

  await assert.rejects(gateway.completeEntryChapter(chapter, () => true), /projection request reached/);
  assert.equal(requestCalls, 1);
});
