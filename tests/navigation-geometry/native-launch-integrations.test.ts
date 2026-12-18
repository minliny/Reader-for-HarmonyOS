import assert from 'node:assert/strict';
import { test } from 'node:test';
import { extractSystemFileOpenUris } from '../../entry/src/main/ets/app/composition/system-open/SystemFileOpenUriParser.ts';
import {
  ReaderAppShortcutHost,
  parseReaderShortcutAction,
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
  ReaderAppShortcutHost.receive({
    parameters: { readerShortcutAction: 'continueReading' },
  } as unknown as Parameters<typeof ReaderAppShortcutHost.receive>[0]);
}

function launchPort(
  overrides: Partial<NativeLaunchDispatchPort>,
): NativeLaunchDispatchPort {
  return {
    canDispatch: () => true,
    shelfReady: () => true,
    shelfBooks: () => [],
    continueReadingBook: () => undefined,
    openSearch: () => {},
    openImport: () => {},
    openShelfBook: () => {},
    openRemoteContinuation: () => {},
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
    openShelfBook: (book: ShelfBook): void => { opened.push(book); },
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
    openShelfBook: (book: ShelfBook): void => { opened.push(book); },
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
    openShelfBook: (book: ShelfBook): void => { opened.push(book); },
  });
  receiveContinueReadingShortcut();
  new ReaderNativeLaunchBridge().dispatchPending(port);
  assert.equal(ReaderAppShortcutHost.peek(), undefined);
  assert.deepEqual(opened, []);
  resetNativeLaunchState();
});
