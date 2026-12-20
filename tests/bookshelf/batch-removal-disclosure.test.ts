import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BookshelfState, ShelfBook } from '../../entry/src/main/ets/app/ReaderCoreGatewayTypes.ts';
import type { BookshelfOperationSnapshot } from '../../entry/src/main/ets/features/bookshelf/application/BookshelfFlowGateway';
import type { BookshelfMutationScope } from '../../entry/src/main/ets/features/bookshelf/presentation/BookshelfPresentations.ets';
import { ATOMIC_FILE_FS_STUB } from '../helpers/atomic-file-fs-stub.ts';
import {
  READING_COMMON_SPECIFIERS,
  STRICT_OHOS_UTIL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  loadEts: true,
  stripEtsDecorators: true,
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    '@ohos.file.fs': ATOMIC_FILE_FS_STUB,
    '@ohos.util': STRICT_OHOS_UTIL_STUB,
  },
  suffixes: {
    '/ReaderHeaderMetrics': 'export const APP_FLOATING_HEADER_BAR_HEIGHT = 56; export const APP_FLOATING_HEADER_TOP_GAP = 8;',
    '/ReaderRuntimeOwner': 'export class ReaderRuntimeOwner { static isCurrent(owner) { return owner?.__current === true; } }',
    '/SourceGateway': 'export class SourceGateway {}',
    '/BookshelfViewModePreferences': 'export class BookshelfViewModePreferences { static instance = {}; }',
    '/ReaderThemeHost': 'export class ReaderThemeHost {}',
    '/LocalBookImportGateway': 'export class LocalBookImportGateway {}',
    '/BundledBookSourceSupply': 'export async function sha256Hex(value) { return value; }',
  },
});

const { BookRemovalDialogPresentation, BookshelfMutationPresentation } =
  await import('../../entry/src/main/ets/features/bookshelf/presentation/BookshelfPresentations.ets');
const { EMPTY_BOOKSHELF_OPERATION_SNAPSHOT } =
  await import('../../entry/src/main/ets/features/bookshelf/application/BookshelfFlowGateway');
hooks.deregister();

const LOCAL_ONE: ShelfBook = { sourceId: 'local', bookId: 'local-1', title: '本地小说一', author: '甲', addedAt: 1 };
const LOCAL_TWO: ShelfBook = { sourceId: 'local', bookId: 'local-2', title: '本地小说二', author: '乙', addedAt: 2 };
const ONLINE_ONE: ShelfBook = { sourceId: 'src-a', bookId: 'online-1', title: '在线小说一', author: '丙', addedAt: 3 };
const ONLINE_TWO: ShelfBook = { sourceId: 'src-b', bookId: 'online-2', title: '在线小说二', author: '丁', addedAt: 4 };
const LOCAL_UNTITLED: ShelfBook = { sourceId: 'local', bookId: 'local-empty', title: '   ', author: '', addedAt: 5 };
const ONLINE_UNTITLED: ShelfBook = { sourceId: 'src-c', bookId: 'online-empty', title: '', author: '', addedAt: 6 };

function bookKey(book: ShelfBook): string {
  return `${book.sourceId}\u0000${book.bookId}`;
}

function assertLocalClearedFacts(message: string, label: string): void {
  for (const term of ['解析内容', '阅读进度', '历史', '缓存章节', '离线任务', '正文编辑', '恢复位置档案']) {
    assert.ok(message.includes(term), `${label}: must disclose clearing "${term}", got: ${message}`);
  }
  assert.match(message, /系统原始文件.*保留/, `${label}: must disclose system original file retention, got: ${message}`);
}

function assertOnlineRetainedFacts(message: string, label: string): void {
  for (const term of ['书源', '阅读进度', '缓存']) {
    assert.ok(message.includes(term), `${label}: must disclose retaining "${term}", got: ${message}`);
  }
}

async function flushMicrotasks(): Promise<void> {
  for (let i = 0; i < 8; i += 1) await Promise.resolve();
}

function makeHarness(books: ShelfBook[], route: 'bookshelfMultiSelect' | 'bookshelf' | 'detail' = 'bookshelfMultiSelect') {
  let activeRoute = route;
  let detailBook: ShelfBook = books[0];
  let selectionMatchCalls = 0;
  let finishSelectionCalls = 0;
  let applyCalls = 0;
  const removedCalls: Array<{ targets: Array<{ sourceId: string; bookId: string }>; batch: boolean }> = [];
  const feedbacks: string[] = [];
  const owner = { __current: true, currentLibraryActivationChecker: () => () => true };
  const dialog = new BookRemovalDialogPresentation();
  let shelfBooks = books.slice();
  const shelfState = (): BookshelfState => ({
    books: shelfBooks,
    total: shelfBooks.length,
    offset: 0,
    unfilteredTotal: shelfBooks.length,
    projectionRevision: `rev-${shelfBooks.length}`,
  });
  const initialShelf = shelfState();
  let currentSnapshot: BookshelfOperationSnapshot = { ...EMPTY_BOOKSHELF_OPERATION_SNAPSHOT };
  const fakeOperation = {
    observe() { return () => {}; },
    current: () => currentSnapshot,
    isObservedBy: () => true,
    remove: async (targets: Array<{ sourceId: string; bookId: string }>, batch: boolean) => {
      removedCalls.push({ targets: targets.map(t => ({ ...t })), batch });
      const removed = new Set(targets.map(t => `${t.sourceId}\u0000${t.bookId}`));
      shelfBooks = shelfBooks.filter(b => !removed.has(bookKey(b)));
      const next = shelfState();
      return {
        shelf: { kind: next.books.length === 0 ? 'empty' : 'populated', shelf: next, continueReading: undefined },
        receipt: {
          facts: { generation: 1 },
          receipt: { confirmation: 'confirmed', readback: 'succeeded' },
        },
      };
    },
  };
  const scope: Partial<BookshelfMutationScope> = {
    host: () => ({ operations: () => fakeOperation }) as never,
    instance: () => 1,
    mounting: () => 1,
    owner: () => owner as never,
    isCurrentOwner: candidate => candidate === (owner as never),
    retired: () => false,
    route: () => activeRoute,
    generation: () => 1,
    filter: () => ({ readingState: 'all', sourceKind: 'all' }),
    pickerInputAllowed: () => true,
    detailBook: () => detailBook as never,
    detailBlocked: () => false,
    detailRemovalSwitchPending: () => false,
    inBookshelf: () => true,
    showFailure: (_title, message) => { feedbacks.push(message); },
    invalidate: () => {},
    refreshShelf: () => {},
    apply: () => { applyCalls += 1; },
    feedback: (message: string) => { feedbacks.push(message); },
    readSelection: async () => initialShelf,
    shelfProjection: () => ({
      value: { shelf: initialShelf },
      filter: { readingState: 'all', sourceKind: 'all' },
      generation: 1,
      revision: initialShelf.projectionRevision ?? '',
      books: initialShelf.books,
    }) as never,
    readingActive: () => false,
    selectionMatches: async () => {
      selectionMatchCalls += 1;
      return true;
    },
    confirmRemoval: (message: string, action: () => void) => {
      dialog.open(message, () => true, action);
    },
    leaveSelection: () => {},
    finishSelection: () => { finishSelectionCalls += 1; },
    setMembership: () => {},
    refreshSearchMembership: () => {},
    writeRetainedImport: () => {},
    readRetainedImport: () => '',
  };

  const presentation = new BookshelfMutationPresentation(scope as BookshelfMutationScope, () => {});
  presentation.mount(owner as never);

  return {
    presentation,
    dialog,
    setRoute(next: 'bookshelfMultiSelect' | 'bookshelf' | 'detail') { activeRoute = next; },
    setDetailBook(book: ShelfBook) { detailBook = book; },
    get selectionMatchCalls() { return selectionMatchCalls; },
    get finishSelectionCalls() { return finishSelectionCalls; },
    get applyCalls() { return applyCalls; },
    get removedCalls() { return removedCalls; },
    get shelfBooks() { return shelfBooks; },
    get feedbacks() { return feedbacks; },
  };
}

test('pure online batch removal discloses retention without claiming local file/data deletion and preserves state on cancel', async () => {
  const h = makeHarness([ONLINE_ONE, ONLINE_TWO]);
  h.presentation.openSelection(ONLINE_ONE, [ONLINE_ONE, ONLINE_TWO]);
  await flushMicrotasks();
  const id = h.presentation.selection.identity;

  h.presentation.requestSelectionRemoval(id, [bookKey(ONLINE_ONE), bookKey(ONLINE_TWO)]);
  assert.equal(h.dialog.isOpen(), true);
  const opening = h.dialog.opening!;
  assert.match(opening.message, /2\s*本.*在线/);
  assertOnlineRetainedFacts(opening.message, 'pure online batch');
  assert.doesNotMatch(opening.message, /系统原始文件/, 'pure online batch must not mention system original files');
  assert.doesNotMatch(opening.message, /正文编辑|恢复位置档案|应用内解析内容|离线任务/,
    'pure online batch must not claim local facts are cleared');

  // Cancel must perform zero verification, zero Core writes, and leave selection open.
  assert.equal(h.dialog.dismiss(opening.id), true);
  await flushMicrotasks();
  assert.equal(h.selectionMatchCalls, 0);
  assert.equal(h.removedCalls.length, 0);
  assert.equal(h.applyCalls, 0);
  assert.equal(h.finishSelectionCalls, 0);
  assert.equal(h.shelfBooks.length, 2);

  // Confirm dispatches exact batch targets and settles cleanly.
  h.presentation.requestSelectionRemoval(id, [bookKey(ONLINE_ONE), bookKey(ONLINE_TWO)]);
  h.dialog.confirm(h.dialog.opening!.id);
  await flushMicrotasks();
  assert.equal(h.selectionMatchCalls, 1);
  assert.deepEqual(h.removedCalls, [{
    batch: true,
    targets: [
      { sourceId: ONLINE_ONE.sourceId, bookId: ONLINE_ONE.bookId },
      { sourceId: ONLINE_TWO.sourceId, bookId: ONLINE_TWO.bookId },
    ],
  }]);
  assert.equal(h.applyCalls, 1);
  assert.equal(h.finishSelectionCalls, 1);
  assert.equal(h.shelfBooks.length, 0);
});

test('pure local batch removal discloses all cleared in-app facts plus original-file retention and preserves state on cancel', async () => {
  const h = makeHarness([LOCAL_ONE, LOCAL_TWO]);
  h.presentation.openSelection(LOCAL_ONE, [LOCAL_ONE, LOCAL_TWO]);
  await flushMicrotasks();
  const id = h.presentation.selection.identity;

  h.presentation.requestSelectionRemoval(id, [bookKey(LOCAL_ONE), bookKey(LOCAL_TWO)]);
  assert.equal(h.dialog.isOpen(), true);
  const opening = h.dialog.opening!;
  assert.match(opening.message, /2\s*本.*本地/);
  assertLocalClearedFacts(opening.message, 'pure local batch');
  assert.doesNotMatch(opening.message, /书源|搜索加入/, 'pure local batch must not claim online source retention');

  // Cancel must perform zero verification, zero Core writes, and leave local books untouched.
  assert.equal(h.dialog.dismiss(opening.id), true);
  await flushMicrotasks();
  assert.equal(h.selectionMatchCalls, 0);
  assert.equal(h.removedCalls.length, 0);
  assert.equal(h.applyCalls, 0);
  assert.equal(h.finishSelectionCalls, 0);
  assert.equal(h.shelfBooks.length, 2);

  // Confirm dispatches exact local batch targets.
  h.presentation.requestSelectionRemoval(id, [bookKey(LOCAL_ONE), bookKey(LOCAL_TWO)]);
  h.dialog.confirm(h.dialog.opening!.id);
  await flushMicrotasks();
  assert.equal(h.selectionMatchCalls, 1);
  assert.deepEqual(h.removedCalls, [{
    batch: true,
    targets: [
      { sourceId: LOCAL_ONE.sourceId, bookId: LOCAL_ONE.bookId },
      { sourceId: LOCAL_TWO.sourceId, bookId: LOCAL_TWO.bookId },
    ],
  }]);
  assert.equal(h.applyCalls, 1);
  assert.equal(h.finishSelectionCalls, 1);
  assert.equal(h.shelfBooks.length, 0);
});

test('mixed batch removal separates local deletion scope from online retention scope and preserves state on cancel', async () => {
  const h = makeHarness([LOCAL_ONE, ONLINE_ONE, ONLINE_TWO]);
  h.presentation.openSelection(LOCAL_ONE, [LOCAL_ONE, ONLINE_ONE, ONLINE_TWO]);
  await flushMicrotasks();
  const id = h.presentation.selection.identity;

  h.presentation.requestSelectionRemoval(id, [bookKey(LOCAL_ONE), bookKey(ONLINE_ONE), bookKey(ONLINE_TWO)]);
  assert.equal(h.dialog.isOpen(), true);
  const opening = h.dialog.opening!;
  assert.match(opening.message, /3\s*本/);
  assert.match(opening.message, /本地\s*1\s*本/);
  assert.match(opening.message, /在线\s*2\s*本/);

  const lines = opening.message.split('\n');
  const localLine = lines.find(line => line.includes('1 本本地书')) ?? '';
  const onlineLine = lines.find(line => line.includes('2 本在线书')) ?? '';
  assert.ok(localLine.length > 0, `mixed batch must have a dedicated local scope line, got: ${opening.message}`);
  assert.ok(onlineLine.length > 0, `mixed batch must have a dedicated online scope line, got: ${opening.message}`);
  assertLocalClearedFacts(localLine, 'mixed batch local section');
  assertOnlineRetainedFacts(onlineLine, 'mixed batch online section');
  assert.doesNotMatch(onlineLine, /系统原始文件|正文编辑|恢复位置档案|离线任务/,
    'mixed online section must not conflate local deletion semantics');

  // Cancel performs zero writes.
  assert.equal(h.dialog.dismiss(opening.id), true);
  await flushMicrotasks();
  assert.equal(h.selectionMatchCalls, 0);
  assert.equal(h.removedCalls.length, 0);
  assert.equal(h.applyCalls, 0);
  assert.equal(h.finishSelectionCalls, 0);
  assert.equal(h.shelfBooks.length, 3);

  // Confirm dispatches all 3 targets in one batch removal call.
  h.presentation.requestSelectionRemoval(id, [bookKey(LOCAL_ONE), bookKey(ONLINE_ONE), bookKey(ONLINE_TWO)]);
  h.dialog.confirm(h.dialog.opening!.id);
  await flushMicrotasks();
  assert.equal(h.selectionMatchCalls, 1);
  assert.deepEqual(h.removedCalls, [{
    batch: true,
    targets: [
      { sourceId: LOCAL_ONE.sourceId, bookId: LOCAL_ONE.bookId },
      { sourceId: ONLINE_ONE.sourceId, bookId: ONLINE_ONE.bookId },
      { sourceId: ONLINE_TWO.sourceId, bookId: ONLINE_TWO.bookId },
    ],
  }]);
  assert.equal(h.applyCalls, 1);
  assert.equal(h.finishSelectionCalls, 1);
  assert.equal(h.shelfBooks.length, 0);
});

test('single shelf removal, detail removal, and 1-item multi-select share identical authoritative disclosure', async () => {
  for (const book of [LOCAL_ONE, ONLINE_ONE]) {
    const h = makeHarness([book], 'bookshelf');
    h.presentation.requestSingleRemoval(book);
    const shelfMsg = h.dialog.opening!.message;
    h.dialog.dismiss();

    h.setRoute('detail');
    h.setDetailBook(book);
    h.presentation.request(h.presentation.identity());
    const detailMsg = h.dialog.opening!.message;
    h.dialog.dismiss();

    h.setRoute('bookshelfMultiSelect');
    h.presentation.openSelection(book, [book]);
    await flushMicrotasks();
    h.presentation.requestSelectionRemoval(h.presentation.selection.identity, [bookKey(book)]);
    const selectOneMsg = h.dialog.opening!.message;
    h.dialog.dismiss();

    assert.equal(detailMsg, shelfMsg, `detail and shelf removal messages must match for ${book.sourceId}`);
    assert.equal(selectOneMsg, shelfMsg, `1-item multi-select and shelf removal messages must match for ${book.sourceId}`);
    if (book.sourceId === 'local') {
      assertLocalClearedFacts(shelfMsg, 'single local parity');
    } else {
      assertOnlineRetainedFacts(shelfMsg, 'single online parity');
      assert.doesNotMatch(shelfMsg, /系统原始文件|正文编辑|恢复位置档案|离线任务/);
    }
  }
});

test('single untitled book falls back cleanly without empty quotation marks', async () => {
  for (const book of [LOCAL_UNTITLED, ONLINE_UNTITLED]) {
    const h = makeHarness([book], 'bookshelf');
    h.presentation.requestSingleRemoval(book);
    const msg = h.dialog.opening!.message;
    h.dialog.dismiss();
    assert.doesNotMatch(msg, /“\s*”/, `untitled ${book.sourceId} must not render empty quotes: ${msg}`);
    if (book.sourceId === 'local') {
      assertLocalClearedFacts(msg, 'untitled local');
    } else {
      assertOnlineRetainedFacts(msg, 'untitled online');
      assert.doesNotMatch(msg, /系统原始文件/);
    }
  }
});
