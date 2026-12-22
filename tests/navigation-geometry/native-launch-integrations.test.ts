import assert from 'node:assert/strict';
import { test } from 'node:test';
import { extractSystemFileOpenUris } from '../../entry/src/main/ets/app/composition/system-open/SystemFileOpenUriParser.ts';
import {
  ReaderAppShortcutHost,
  parseReaderShortcutAction,
  type ReaderShortcutAction,
} from '../../entry/src/main/ets/app/composition/ReaderAppShortcutHost.ts';
import {
  ReaderContinuationState,
  parseReaderContinuationPayload,
  serializeReaderContinuationPayload,
} from '../../entry/src/main/ets/app/ReaderContinuationState.ts';
import type { ShelfBook } from '../../entry/src/main/ets/app/ReaderCoreGatewayTypes.ts';
import type { NativeLaunchDispatchPort } from '../../entry/src/main/ets/app/composition/ReaderNativeLaunchBridge.ts';
import { registerStrictHarmonyHooks } from '../helpers/strict-harmony-hooks.ts';

const nativeLaunchHooks = registerStrictHarmonyHooks({
  suffixes: {
    '/ReaderKnockShareHost': `export class ReaderKnockShareHost {
      static setPayload() {}
      static clear() {}
      static setForeground() {}
    }`,
  },
});
const { ReaderNativeLaunchBridge } = await import(
  '../../entry/src/main/ets/app/composition/ReaderNativeLaunchBridge.ts'
);
nativeLaunchHooks.deregister();

function shelfBook(bookId: string, title: string): ShelfBook {
  return {
    sourceId: 'local',
    bookId,
    title,
    author: '作者',
    addedAt: 1,
  };
}

function receiveContinueReadingShortcut(): void {
  receiveShortcut('continueReading');
}

function receiveShortcut(action: ReaderShortcutAction): void {
  ReaderAppShortcutHost.receive({
    parameters: { readerShortcutAction: action },
  } as unknown as Parameters<typeof ReaderAppShortcutHost.receive>[0]);
}

function launchPort(
  overrides: Partial<NativeLaunchDispatchPort>,
): NativeLaunchDispatchPort {
  return {
    canDispatch: () => true,
    shelfReady: () => true,
    shelfBooks: () => [],
    loadShelfBook: async () => undefined,
    continueReadingBook: () => undefined,
    openSearch: () => true,
    openImport: () => true,
    openShelfBook: () => true,
    openRemoteContinuation: () => true,
    ...overrides,
  };
}

function resetNativeLaunchState(): void {
  ReaderAppShortcutHost.clear();
  ReaderContinuationState.clear();
}

test('extractSystemFileOpenUris collects single and multi-file URIs with dedupe and cap', () => {
  const uris = extractSystemFileOpenUris('file:///books/a.epub', {
    'ability.params.stream': ['file:///books/a.epub', 'file:///books/b.txt', '  '],
    'ohos.aafwk.param.uriList': ['file:///books/c.epub', 42 as unknown as Object],
  }, 10);
  assert.deepEqual(uris, [
    'file:///books/a.epub',
    'file:///books/b.txt',
    'file:///books/c.epub',
  ]);
  assert.deepEqual(extractSystemFileOpenUris(undefined, {
    'ability.params.stream': ['1', '2', '3', '4'],
  }, 2), ['1', '2']);
});

test('parseReaderShortcutAction admits only documented shortcut actions', () => {
  assert.equal(parseReaderShortcutAction({ readerShortcutAction: 'continueReading' as unknown as Object }), 'continueReading');
  assert.equal(parseReaderShortcutAction({ readerShortcutAction: 'search' as unknown as Object }), 'search');
  assert.equal(parseReaderShortcutAction({ readerShortcutAction: 'importLocal' as unknown as Object }), 'importLocal');
  assert.equal(parseReaderShortcutAction({ readerShortcutAction: 'unknown' as unknown as Object }), undefined);
  assert.equal(parseReaderShortcutAction(undefined), undefined);
});

test('ReaderContinuationState round-trips valid continuation payloads and rejects invalid data', () => {
  ReaderContinuationState.clear();
  const emptyParam: Record<string, Object> = {};
  assert.equal(ReaderContinuationState.writeToWantParam(emptyParam), false);

  ReaderContinuationState.setActive({
    version: 1,
    sourceId: 'local',
    bookId: 'book-42',
    chapterIndex: 7,
    bookTitle: '百年孤独',
    bookAuthor: '马尔克斯',
  });
  const wantParam: Record<string, Object> = {};
  assert.equal(ReaderContinuationState.writeToWantParam(wantParam), true);

  assert.equal(ReaderContinuationState.stageFromWant(wantParam), true);
  assert.deepEqual(ReaderContinuationState.consumeIncoming(), {
    version: 1,
    sourceId: 'local',
    bookId: 'book-42',
    chapterIndex: 7,
    bookTitle: '百年孤独',
    bookAuthor: '马尔克斯',
  });
  assert.equal(ReaderContinuationState.peekIncoming(), undefined);

  assert.equal(parseReaderContinuationPayload('not-json'), undefined);
  assert.equal(parseReaderContinuationPayload(serializeReaderContinuationPayload({
    version: 1,
    sourceId: '',
    bookId: 'b',
    bookTitle: 't',
  })), undefined);
  ReaderContinuationState.clear();
});

test('desktop continueReading shortcut opens authoritative continueReading book instead of first shelf window book', () => {
  resetNativeLaunchState();
  const firstWindowBook = shelfBook('book-a', '未读新书');
  const authoritativeContinue = shelfBook('book-b', '续读书籍');
  const opened: ShelfBook[] = [];
  const port = launchPort({
    shelfBooks: () => [firstWindowBook],
    continueReadingBook: () => authoritativeContinue,
    openShelfBook: (book: ShelfBook): boolean => { opened.push(book); return true; },
  });
  receiveContinueReadingShortcut();
  new ReaderNativeLaunchBridge().dispatchPending(port);
  assert.deepEqual(opened.map((book: ShelfBook): string => book.bookId), ['book-b']);
  assert.equal(ReaderAppShortcutHost.peek(), undefined);
  resetNativeLaunchState();
});

test('desktop continueReading shortcut stays pending while shelf is not ready and opens authoritative book once ready', () => {
  resetNativeLaunchState();
  let ready = false;
  const firstWindowBook = shelfBook('book-a', '未读新书');
  const authoritativeContinue = shelfBook('book-b', '续读书籍');
  const opened: ShelfBook[] = [];
  const port = launchPort({
    shelfReady: () => ready,
    shelfBooks: () => [firstWindowBook],
    continueReadingBook: () => authoritativeContinue,
    openShelfBook: (book: ShelfBook): boolean => { opened.push(book); return true; },
  });
  const bridge = new ReaderNativeLaunchBridge();
  receiveContinueReadingShortcut();
  bridge.dispatchPending(port);
  assert.equal(ReaderAppShortcutHost.peek(), 'continueReading');
  assert.deepEqual(opened, []);
  ready = true;
  bridge.dispatchPending(port);
  assert.equal(ReaderAppShortcutHost.peek(), undefined);
  assert.deepEqual(opened.map((book: ShelfBook): string => book.bookId), ['book-b']);
  resetNativeLaunchState();
});

test('desktop continueReading shortcut consumes intent without opening unrelated book when authoritative continueReading is absent', () => {
  resetNativeLaunchState();
  const unreadBook = shelfBook('book-a', '未读新书');
  const opened: ShelfBook[] = [];
  const port = launchPort({
    shelfBooks: () => [unreadBook],
    continueReadingBook: () => undefined,
    openShelfBook: (book: ShelfBook): boolean => { opened.push(book); return true; },
  });
  receiveContinueReadingShortcut();
  new ReaderNativeLaunchBridge().dispatchPending(port);
  assert.equal(ReaderAppShortcutHost.peek(), undefined);
  assert.deepEqual(opened, []);
  resetNativeLaunchState();
});

test('N05 resolves the continuation from a book outside the first shelf page before consuming it', { timeout: 1500 }, async (t) => {
  resetNativeLaunchState();
  const bridge = new ReaderNativeLaunchBridge();
  t.after(() => { bridge.dispose(); resetNativeLaunchState(); });
  const target = shelfBook('page-2-book', '深页书籍');
  const load = Promise.withResolvers<ShelfBook>();
  const opened = Promise.withResolvers<{ book: ShelfBook; chapterIndex?: number }>();
  const misses: string[] = [];
  const readKeys: string[][] = [];
  const port = launchPort({
    shelfBooks: () => [shelfBook('first-page-book', '首页书籍')],
    loadShelfBook: (sourceId: string, bookId: string) => {
      readKeys.push([sourceId, bookId]);
      return load.promise;
    },
    openShelfBook: (book, chapterIndex) => { opened.resolve({ book, chapterIndex }); return true; },
    notifyContinuationUnavailable: (payload) => { misses.push(payload.bookId); },
  });
  assert.equal(ReaderContinuationState.stageFromWant({ readerContinuationPayload: serializeReaderContinuationPayload({
    version: 1, sourceId: target.sourceId, bookId: target.bookId, bookTitle: target.title, chapterIndex: 12,
  }) }), true);
  bridge.mount(port);
  bridge.dispatchPending(port);
  assert.deepEqual(readKeys, [['local', 'page-2-book']]);
  assert.equal(ReaderContinuationState.peekIncoming()?.bookId, 'page-2-book');
  assert.deepEqual(misses, []);

  load.resolve(target);
  assert.deepEqual(await opened.promise, { book: target, chapterIndex: 12 });
  assert.equal(ReaderContinuationState.peekIncoming(), undefined);
});

test('N05 retains continuation across a retired lookup and ignores its late result after remount', async (t) => {
  resetNativeLaunchState();
  const bridge = new ReaderNativeLaunchBridge();
  t.after(() => { bridge.dispose(); resetNativeLaunchState(); });
  const target = shelfBook('page-2-book', '深页书籍');
  const old = Promise.withResolvers<ShelfBook>();
  const active = Promise.withResolvers<ShelfBook>();
  const opened: number[] = [];
  const checks: Array<() => boolean> = [];
  const port = launchPort({
    loadShelfBook: (_sourceId, _bookId, current) => {
      checks.push(current);
      return checks.length === 1 ? old.promise : active.promise;
    },
    openShelfBook: (_book, chapterIndex) => { opened.push(chapterIndex ?? -1); return true; },
  });
  assert.equal(ReaderContinuationState.stageFromWant({ readerContinuationPayload: serializeReaderContinuationPayload({
    version: 1, sourceId: target.sourceId, bookId: target.bookId, bookTitle: target.title, chapterIndex: 9,
  }) }), true);
  bridge.mount(port);
  bridge.dispose();
  assert.equal(checks[0](), false);
  bridge.mount(port);
  assert.equal(checks[0](), false);
  assert.equal(checks[1](), true);

  old.resolve(target);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(opened, []);
  assert.equal(ReaderContinuationState.peekIncoming()?.bookId, target.bookId);

  active.resolve(target);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(opened, [9]);
  assert.equal(ReaderContinuationState.peekIncoming(), undefined);
});

test('N05 a new search or import shortcut supersedes an unresolved continuation', async (t) => {
  resetNativeLaunchState();
  const bridge = new ReaderNativeLaunchBridge();
  t.after(() => { bridge.dispose(); resetNativeLaunchState(); });
  const target = shelfBook('page-2-book', '深页书籍');
  const lookup = Promise.withResolvers<ShelfBook>();
  const opened: string[] = [];
  const port = launchPort({
    loadShelfBook: () => lookup.promise,
    openShelfBook: () => { opened.push('book'); return true; },
    openSearch: () => { opened.push('search'); return true; },
    openImport: () => { opened.push('import'); return true; },
  });
  bridge.mount(port);
  ReaderContinuationState.stageFromWant({ readerContinuationPayload: serializeReaderContinuationPayload({
    version: 1, sourceId: target.sourceId, bookId: target.bookId, bookTitle: target.title,
  }) });

  receiveShortcut('search');
  receiveShortcut('importLocal');
  lookup.resolve(target);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(opened, ['search', 'import']);
  assert.equal(ReaderContinuationState.peekIncoming(), undefined);
});

test('N05 reports read and opening failures, retains the intent, and retries the same chapter', async (t) => {
  resetNativeLaunchState();
  const bridge = new ReaderNativeLaunchBridge();
  t.after(() => { bridge.dispose(); resetNativeLaunchState(); });
  const target = shelfBook('page-2-book', '深页书籍');
  const opened: number[] = [];
  const failures: string[] = [];
  let reads = 0;
  let opens = 0;
  const port = launchPort({
    loadShelfBook: async () => {
      if (++reads === 1) throw new Error('read failed');
      return target;
    },
    openShelfBook: (_book, chapterIndex) => {
      if (++opens === 1) throw new Error('open failed');
      opened.push(chapterIndex ?? -1);
      return true;
    },
    notifyContinuationUnavailable: (_payload, reason) => {
      failures.push(reason);
    },
  });
  bridge.mount(port);
  ReaderContinuationState.stageFromWant({ readerContinuationPayload: serializeReaderContinuationPayload({
    version: 1, sourceId: target.sourceId, bookId: target.bookId, bookTitle: target.title, chapterIndex: 15,
  }) });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(failures, ['retryableFailure']);
  assert.equal(ReaderContinuationState.peekIncoming()?.chapterIndex, 15);
  bridge.dispatchPending(port);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(failures, ['retryableFailure', 'retryableFailure']);
  assert.equal(ReaderContinuationState.peekIncoming()?.chapterIndex, 15);

  bridge.dispatchPending(port);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(opened, [15]);
  assert.equal(ReaderContinuationState.peekIncoming(), undefined);
});

test('N05 an empty or rejected desktop continue-reading shortcut does not discard a separate handoff', async (t) => {
  for (const currentBook of [undefined, shelfBook('this-device', '本机当前书')]) {
    await t.test(currentBook?.bookId ?? 'no current book', async (t) => {
      resetNativeLaunchState();
      const bridge = new ReaderNativeLaunchBridge();
      t.after(() => { bridge.dispose(); resetNativeLaunchState(); });
      const target = shelfBook('incoming', '接续书');
      const lookup = Promise.withResolvers<ShelfBook>();
      const opened: number[] = [];
      const port = launchPort({
        loadShelfBook: () => lookup.promise,
        continueReadingBook: () => currentBook,
        openShelfBook: (book, chapterIndex) => {
          if (book.bookId !== target.bookId) return false;
          opened.push(chapterIndex ?? -1);
          return true;
        },
      });
      bridge.mount(port);
      ReaderContinuationState.stageFromWant({ readerContinuationPayload: serializeReaderContinuationPayload({
        version: 1, sourceId: target.sourceId, bookId: target.bookId, bookTitle: target.title, chapterIndex: 21,
      }) });
      receiveContinueReadingShortcut();
      assert.equal(ReaderAppShortcutHost.peek(), currentBook === undefined ? undefined : 'continueReading');
      assert.equal(ReaderContinuationState.peekIncoming()?.bookId, target.bookId);
      lookup.resolve(target);
      await new Promise(resolve => setImmediate(resolve));
      assert.deepEqual(opened, [21]);
      assert.equal(ReaderContinuationState.peekIncoming(), undefined);
    });
  }
});

test('N05 the latest handoff supersedes a pending lookup for the same source and book', async (t) => {
  resetNativeLaunchState();
  const bridge = new ReaderNativeLaunchBridge();
  t.after(() => { bridge.dispose(); resetNativeLaunchState(); });
  const target = shelfBook('same-book', '接续书');
  const older = Promise.withResolvers<ShelfBook>();
  const newer = Promise.withResolvers<ShelfBook>();
  const opened: number[] = [];
  let reads = 0;
  bridge.mount(launchPort({
    loadShelfBook: () => ++reads === 1 ? older.promise : newer.promise,
    openShelfBook: (_book, chapterIndex) => { opened.push(chapterIndex ?? -1); return true; },
  }));
  for (const chapterIndex of [3, 7]) {
    ReaderContinuationState.stageFromWant({ readerContinuationPayload: serializeReaderContinuationPayload({
      version: 1, sourceId: target.sourceId, bookId: target.bookId, bookTitle: target.title, chapterIndex,
    }) });
  }
  newer.resolve(target);
  older.resolve(target);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(opened, [7]);
  assert.equal(ReaderContinuationState.peekIncoming(), undefined);
});
