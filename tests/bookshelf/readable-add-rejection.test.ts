import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ATOMIC_FILE_FS_STUB } from '../helpers/atomic-file-fs-stub.ts';
import {
  READING_COMMON_SPECIFIERS,
  STRICT_ARKUI_WINDOW_METRICS_STUB,
  STRICT_OHOS_UTIL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  loadEts: true,
  stripEtsDecorators: true,
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '@kit.ArkUI': STRICT_ARKUI_WINDOW_METRICS_STUB,
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    '@ohos.file.fs': ATOMIC_FILE_FS_STUB,
    '@ohos.util': STRICT_OHOS_UTIL_STUB,
  },
  suffixes: {
    '/ReaderRuntimeOwner': 'export class ReaderRuntimeOwner { static isCurrent() { return true; } }',
    '/LocalBookImportGateway': 'export class LocalBookImportGateway {}',
    '/SourceGateway': 'export class SourceGateway {}',
    '/BookshelfViewModePreferences': 'export class BookshelfViewModePreferences { static instance = {}; }',
    '/ReaderThemeHost': 'export class ReaderThemeHost {}',
    '/BundledBookSourceSupply': 'export async function sha256Hex() { return "0".repeat(64); }',
  },
});

const { ReaderCoreRequestError } = await import('@reader/core-harmony');
const { isPreDispatchReadableAddFailure } =
  await import('../../entry/src/main/ets/common/BookRequestTypes.ts');
const { RemoteReadingGatewayError } =
  await import('../../entry/src/main/ets/common/reading/RemoteReadingContract.ts');
const { BookAcquisitionCoordinator } =
  await import('../../entry/src/main/ets/features/reading/application/BookAcquisitionCoordinator.ts');
const { BookshelfOperationOwner } =
  await import('../../entry/src/main/ets/features/bookshelf/application/BookshelfFlowGateway.ts');
hooks.deregister();

function createReadableCoordinator(handlers: {
  onChapter?: (url: string) => void;
  onBookshelfAdd?: () => Record<string, unknown>;
}) {
  let tocLoaded = false;
  return new BookAcquisitionCoordinator(async (method, params) => {
    if (method === 'reading.preparation') {
      const action = params['action'];
      if (action === 'list') return { data: { intents: [] } };
      if (action === 'begin') {
        return {
          data: {
            intents: [{
              schemaVersion: 1,
              sourceId: 'src-vol',
              bookId: 'book-vol',
              sourceVersion: 'v1',
              updatedAt: 100,
              reason: 'add',
              state: 'active',
              revision: 1,
              pendingAdd: params['pendingAdd'],
            }],
          },
        };
      }
      return { data: {} };
    }
    if (method === 'source.list') {
      return { data: { sources: [{ sourceId: 'src-vol', enabled: true, bookSourceType: 0, sourceVersion: 'v1' }] } };
    }
    if (method === 'book.detail') {
      return {
        data: {
          sourceId: 'src-vol',
          bookId: 'book-vol',
          sourceVersion: 'v1',
          contentKind: 'text',
          tocUrl: 'https://ex.test/toc',
          book: { bookId: 'book-vol', title: 'Vol Book', author: 'Author' },
        },
      };
    }
    if (method === 'book.toc') {
      tocLoaded = true;
      return {
        data: {
          sourceId: 'src-vol',
          bookId: 'book-vol',
          sourceVersion: 'v1',
          contentKind: 'text',
          readableChapterIndexes: [1],
          toc: [
            { index: 0, title: 'Volume 1', url: 'https://ex.test/vol-1', isVolume: true, navigable: false },
            { index: 1, title: 'Chapter 1', url: 'https://ex.test/ch-1', navigable: true },
          ],
        },
      };
    }
    if (method === 'cache.book.status') {
      return {
        data: {
          sourceId: 'src-vol',
          bookId: 'book-vol',
          tocAvailable: tocLoaded,
          chapterCount: tocLoaded ? 2 : 0,
          chapters: tocLoaded ? [
            { chapterIndex: 0, title: 'Volume 1', url: 'https://ex.test/vol-1', navigable: false, state: 'missing', cachedBytes: 0, attempts: 0, maxAttempts: 3 },
            { chapterIndex: 1, title: 'Chapter 1', url: 'https://ex.test/ch-1', navigable: true, state: 'missing', cachedBytes: 0, attempts: 0, maxAttempts: 3 },
          ] : [],
        },
      };
    }
    if (method === 'chapter.content') {
      const url = String(params['chapterUrl'] ?? '');
      handlers.onChapter?.(url);
      if (url.endsWith('/vol-1')) throw new RemoteReadingGatewayError('chapterNotFound', 'not a chapter');
      const body = 'Real chapter body';
      return {
        data: {
          sourceId: 'src-vol',
          bookId: 'book-vol',
          chapterTitle: 'Chapter 1',
          content: body,
          blocks: [{ kind: 'text', startScalar: 0, endScalar: body.length, text: body }],
          via: 'rule',
        },
      };
    }
    if (method === 'reading.entry.prepare') {
      return { data: { sourceId: 'src-vol', bookId: 'book-vol', chapterIndex: params['chapterIndex'], kind: 'ready' } };
    }
    if (method === 'bookshelf.add') {
      return { data: handlers.onBookshelfAdd ? handlers.onBookshelfAdd() : { sourceId: 'src-vol', bookId: 'book-vol', created: true, addedAt: 100 } };
    }
    return { data: {} };
  });
}

test('BookAcquisitionCoordinator.addReadableBook skips leading navigable=false volume headers and marks pre-dispatch failures as retryable', async () => {
  const requestedChapters: string[] = [];
  const coordinator = createReadableCoordinator({
    onChapter: (url) => requestedChapters.push(url),
  });
  const receipt = await coordinator.addReadableBook({
    sourceId: 'src-vol',
    bookId: 'book-vol',
    title: 'Vol Book',
    author: 'Author',
  });
  assert.equal(receipt.data['created'], true);
  assert.deepEqual(requestedChapters, ['https://ex.test/ch-1']);
  coordinator.close();

  let addDispatched = false;
  const failingCoordinator = createReadableCoordinator({
    onChapter: () => { throw new RemoteReadingGatewayError('chapterNotFound', 'chapter body missing', 'chapter.content'); },
    onBookshelfAdd: () => {
      addDispatched = true;
      return { sourceId: 'src-vol', bookId: 'book-vol', created: true, addedAt: 101 };
    },
  });
  let caught: unknown;
  try {
    await failingCoordinator.addReadableBook({
      sourceId: 'src-vol',
      bookId: 'book-vol',
      title: 'Vol Book',
      author: 'Author',
    });
    assert.fail('expected pre-dispatch rejection');
  } catch (error) {
    caught = error;
  } finally {
    failingCoordinator.close();
  }
  assert.equal(addDispatched, false);
  assert.equal(isPreDispatchReadableAddFailure(caught), true);
});

test('BookshelfOperationOwner.addReadable distinguishes real pre-dispatch rejection from post-dispatch unknown', async () => {
  let chapterAttempt = 0;
  let shelfAddAttempt = 0;
  let postDispatchUncertain = false;
  const coordinator = createReadableCoordinator({
    onChapter: () => {
      chapterAttempt += 1;
      if (chapterAttempt === 1) {
        throw new ReaderCoreRequestError({
          type: 'error',
          requestId: 101,
          error: { code: 'CHAPTER_NOT_FOUND', message: '章节不存在' },
        } as never);
      }
    },
    onBookshelfAdd: () => {
      shelfAddAttempt += 1;
      if (postDispatchUncertain) {
        throw new Error('CONNECTION_LOST_AFTER_ADD_DISPATCH');
      }
      return { sourceId: 'src-vol', bookId: 'book-vol', created: true, addedAt: shelfAddAttempt };
    },
  });
  const fakeRuntime = {
    supportsCoreCapability: () => false,
    currentLibraryActivationChecker: () => () => true,
    request: async () => ({ data: {} }),
    bookAcquisitions: () => coordinator,
  };
  const owner = new BookshelfOperationOwner(fakeRuntime as never);
  const snapshots: Array<Array<{ confirmation: string; membership?: boolean }>> = [];
  owner.observe(1, (_op, readable) => {
    if (readable) snapshots.push(readable.map((item) => ({ confirmation: item.confirmation, membership: item.membership })));
  });

  const book = { sourceId: 'src-vol', bookId: 'book-vol', title: 'Vol Book', author: 'Author' };
  await owner.addReadable(book, () => true, () => {});
  assert.equal(chapterAttempt, 1);
  assert.equal(shelfAddAttempt, 0);
  assert.equal(snapshots.at(-1)?.[0]?.confirmation, 'rejected');

  await owner.addReadable(book, () => true, () => {});
  assert.equal(chapterAttempt, 2);
  assert.equal(shelfAddAttempt, 1);
  assert.equal(snapshots.at(-1)?.[0]?.confirmation, 'confirmed');
  assert.equal(snapshots.at(-1)?.[0]?.membership, true);

  postDispatchUncertain = true;
  chapterAttempt = 2;
  await owner.addReadable(book, () => true, () => {});
  assert.equal(shelfAddAttempt, 2);
  assert.equal(snapshots.at(-1)?.[0]?.confirmation, 'unknown');

  await owner.addReadable(book, () => true, () => {});
  assert.equal(shelfAddAttempt, 2);
  coordinator.close();
});
