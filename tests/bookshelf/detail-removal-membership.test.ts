import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { BookshelfState, ShelfBook } from '../../entry/src/main/ets/app/ReaderCoreGatewayTypes.ts';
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
    '/ReaderNavigation': 'export interface BookshelfDetailReturnFocus {}',
    '/ReaderRuntimeOwner': 'export class ReaderRuntimeOwner { static isCurrent(owner) { return owner.__current === true; } }',
    '/SourceGateway': 'export class SourceGateway {}',
    '/BookshelfViewModePreferences': 'export class BookshelfViewModePreferences { static instance = {}; }',
    '/ReaderThemeHost': 'export class ReaderThemeHost {}',
    '/LocalBookImportGateway': 'export class LocalBookImportGateway {}',
    '/BundledBookSourceSupply': `import { createHash } from 'node:crypto';
      export async function sha256Hex(value) { return createHash('sha256').update(value).digest('hex'); }`,
  },
});

const { BookshelfMutationPresentation, BookshelfReadPresentation } =
  await import('../../entry/src/main/ets/features/bookshelf/presentation/BookshelfPresentations.ets');
const { BookshelfProjectionSnapshot } =
  await import('../../entry/src/main/ets/features/bookshelf/application/BookshelfFlowGateway');
const { BookshelfHost } = await import('../../entry/src/main/ets/features/bookshelf/application/BookshelfHost.ets');
const { clearLibraryActivationCacheResets, flushRegisteredLibraryCaches, ReaderLibraryActivationScope } =
  await import('../../entry/src/main/ets/app/ReaderLibraryActivationRegistry.ts');
hooks.deregister();

test('retiring multi-select freezes its admitted rows and rejects actions and pending verification', async () => {
  const first: ShelfBook = { sourceId: 'fixture', bookId: 'book', title: '已选书籍', author: '', addedAt: 1 };
  const owner = { __current: true, currentLibraryActivationChecker: () => () => true };
  const host = new BookshelfHost();
  const read = Promise.withResolvers<BookshelfState>();
  const verification = Promise.withResolvers<boolean>();
  const key = 'fixture\u0000book';
  let navigation = 1;
  let confirmRemoval: (() => void) | undefined;
  let confirmCount = 0;
  const scope: Partial<BookshelfMutationScope> = {
    owner: () => owner as never, isCurrentOwner: candidate => candidate === (owner as never),
    host: () => host, instance: () => 1, mounting: () => 1, generation: () => navigation, retired: () => false,
    route: () => 'bookshelfMultiSelect', filter: () => ({ readingState: 'all', sourceKind: 'all' }),
    readSelection: () => read.promise, selectionMatches: () => verification.promise,
    confirmRemoval: (_message, action) => { confirmCount += 1; confirmRemoval = action; },
    finishSelection: () => assert.fail('a retired selection must not finish a pending removal'),
    apply: () => assert.fail('a retired selection must not apply a removal result'),
  };
  const presentation = new BookshelfMutationPresentation(scope as BookshelfMutationScope, () => {});
  presentation.mount(owner as never);
  presentation.openSelection(first, []);
  read.resolve({ books: [first], total: 1, offset: 0, unfilteredTotal: 1 } as BookshelfState);
  await read.promise;
  assert.equal(presentation.selection.ready, true);
  const snapshot = presentation.selection;
  assert.deepEqual(snapshot.books, [first]);

  presentation.requestSelectionRemoval(snapshot.identity, [key]);
  assert.equal(confirmCount, 1);
  assert.equal(presentation.isSelectionCurrent(snapshot.identity), true);
  assert.ok(confirmRemoval);
  confirmRemoval();
  assert.equal(presentation.selectionVerifying, true);

  presentation.retireSelection();
  assert.equal(presentation.isSelectionCurrent(snapshot.identity), false);
  assert.equal(presentation.selectionVerifying, false);
  presentation.requestSelectionRemoval(snapshot.identity, [key]);
  verification.resolve(true);
  await verification.promise;
  assert.equal(confirmCount, 1);
  assert.strictEqual(presentation.selection, snapshot);

  navigation += 1;
  presentation.openSelection(undefined, [first]);
  const nextIdentity = presentation.selection.identity;
  assert.notEqual(nextIdentity, snapshot.identity);
  assert.notEqual(presentation.selection.navigation, snapshot.navigation);
  assert.equal(presentation.isSelectionCurrent(nextIdentity), true);
  assert.equal(presentation.isSelectionCurrent(snapshot.identity), false);
  presentation.detach();
});

test('bookshelf book rows follow the title, continue card, admitted toolbar, optional filters and recovery', () => {
  const read = new BookshelfReadPresentation({} as never);
  const filter = { readingState: 'all', sourceKind: 'all' };
  read.snapshot = new BookshelfProjectionSnapshot(0, filter, false);
  assert.equal(read.preambleCount(false, true), 1);
  assert.equal(read.preambleCount(true, true), 2);

  read.snapshot = new BookshelfProjectionSnapshot(0, filter, false, {
    kind: 'populated',
    shelf: { books: [], total: 1, offset: 0, unfilteredTotal: 1 } as never,
    continueReading: { sourceId: 'local', bookId: 'continue' } as never,
  });
  assert.equal(read.preambleCount(false, false), 3);
  assert.equal(read.preambleCount(true, false), 4);
  assert.equal(read.preambleCount(false, true), 4);
  assert.equal(read.preambleCount(true, true), 5);
});

test('both bookshelf return-to-top entry points clear the anchor, scrolled header and fade and use the native top edge', () => {
  const read = new BookshelfReadPresentation({} as never);
  read.anchorKey = '["local","continue"]';
  read.headerScrolled = true;
  read.resetScrollPosition();
  assert.equal(read.anchorKey, '');
  assert.equal(read.headerScrolled, false);

  const source = readFileSync(new URL(
    '../../entry/src/main/ets/features/bookshelf/ui/BookshelfScene.ets', import.meta.url), 'utf8');
  assert.match(source, /this\.appliedScrollTop !== this\.read\.scrollTopToken[\s\S]*?this\.resetScrollTop\(navigation\)/);
  assert.match(source, /onCurrentTabTap:[\s\S]*?this\.resetScrollTop\(currentNavigation\)/);
  assert.match(source, /private resetScrollTop\([^\n]*\n\s*this\.alignTopAfterLayout\(navigation\);[\s\S]*?this\.topFadeProgress = 0;\s*this\.read\.resetScrollPosition\(\)/);
  assert.match(source, /private alignTopAfterLayout\([^\n]*\n[\s\S]*?this\.scroller\.scrollEdge\(Edge\.Top\)/);
  assert.match(source, /private preambleCount\([^\n]*\n\s*return this\.read\.preambleCount\(this\.immersiveTop\(\), this\.filtersOpen\(\)\)/);
  assert.match(source, /scrollToIndex\(this\.preambleCount\(\) \+ Math\.floor\(index \/ this\.gridColumnsCount\(\)\)\)/);
  assert.match(source, /const preamble = this\.preambleCount\(\);[\s\S]*?if \(first >= preamble && book !== undefined\) this\.read\.anchorKey = bookIdentity\(book\)/);
});

test('M14: continueDetailRemoval and reconcileDetail clear detail membership and refresh search only on confirmed removal', async () => {
  const detailBook = {
    sourceId: 'src-1',
    bookId: 'book-1',
    title: 'Book One',
    author: 'Author',
    coverUrl: '',
    intro: '',
    kind: 'novel',
    lastChapter: '',
  };
  let outcome: { receipt: { confirmation: 'confirmed' | 'unknown' | 'undispatched' }; value?: { books: unknown[] } } = {
    receipt: { confirmation: 'confirmed' },
    value: { books: [] },
  };

  let inBookshelf = true;
  let applyCalls = 0;
  let invalidateCalls = 0;
  let refreshShelfCalls = 0;
  let refreshSearchCalls = 0;

  const ownerToken = { __current: true };
  const fakeOperation = {
    observe: (_inst: number, listener: (snap: unknown) => void) => {
      listener({
        generation: 7,
        importIdentity: 0,
        busy: false,
        removalKey: '',
        action: 'remove',
        removalMutation: {
          method: 'bookshelf.remove',
          sourceId: 'src-1',
          bookId: 'book-1',
          canContinueOriginal: true,
          blocked: false,
        },
        receipt: { receipt: { confirmation: 'unknown' } },
        reconcileBusy: false,
      });
      return () => {};
    },
    current: () => ({
      generation: 7,
      importIdentity: 0,
      busy: false,
      removalKey: '',
      action: 'remove',
      removalMutation: {
        method: 'bookshelf.remove',
        sourceId: 'src-1',
        bookId: 'book-1',
        canContinueOriginal: true,
        blocked: false,
      },
      receipt: { receipt: { confirmation: 'unknown' } },
      reconcileBusy: false,
    }),
    isObservedBy: () => true,
    continueRemoval: async () => outcome,
    reconcile: async () => outcome,
  };

  const scope = {
    host: () => ({ operations: () => fakeOperation }),
    instance: () => 1,
    owner: () => ownerToken,
    isCurrentOwner: (o: unknown) => o === ownerToken,
    retired: () => false,
    route: () => 'detail',
    generation: () => 1,
    mounting: () => 1,
    filter: () => ({ readingState: 'all', sourceKind: 'all' }),
    pickerInputAllowed: () => true,
    invalidate: () => { invalidateCalls += 1; },
    refreshShelf: () => { refreshShelfCalls += 1; },
    apply: () => { applyCalls += 1; },
    readSelection: async () => undefined,
    shelfProjection: () => ({}),
    readingActive: () => false,
    selectionMatches: async () => undefined,
    confirmRemoval: () => {},
    leaveSelection: () => {},
    finishSelection: () => {},
    detailBook: () => detailBook,
    detailSession: () => undefined,
    inBookshelf: () => inBookshelf,
    detailBlocked: () => false,
    setMembership: (val: boolean) => { inBookshelf = val; },
    refreshSearchMembership: () => { refreshSearchCalls += 1; },
    showFailure: () => {},
  };

  const presentation = new BookshelfMutationPresentation(scope as never, () => {});
  presentation.mount(ownerToken as never);
  invalidateCalls = 0;
  const id = presentation.identity();

  // 1. Confirmed via continueDetailRemoval -> revokes detail membership + invalidates + applies + refreshes search.
  await presentation.continueDetailRemoval(7, id);
  assert.equal(inBookshelf, false);
  assert.equal(invalidateCalls, 1);
  assert.equal(applyCalls, 1);
  assert.equal(refreshSearchCalls, 1);

  // 2. Confirmed via reconcileDetail (even with value=undefined) -> revokes detail membership + refreshes shelf + search.
  inBookshelf = true;
  outcome = { receipt: { confirmation: 'confirmed' }, value: undefined };
  await presentation.reconcileDetail(7, id);
  assert.equal(inBookshelf, false);
  assert.equal(refreshShelfCalls, 1);
  assert.equal(refreshSearchCalls, 2);

  // 3. Unknown / undispatched -> applies shelf if present, does NOT clear membership or refresh search.
  inBookshelf = true;
  outcome = { receipt: { confirmation: 'unknown' }, value: { books: [] } };
  await presentation.continueDetailRemoval(7, id);
  assert.equal(inBookshelf, true);
  assert.equal(applyCalls, 2);
  assert.equal(refreshSearchCalls, 2);
});

test('detail keeps removal actionable while reporting an exact pending source-switch conflict', async () => {
  const owner = { __current: true };
  const book = { sourceId: 'target-source', bookId: 'target-book', title: '待结算书籍' };
  const messages: string[] = [];
  let removeCalls = 0;
  let conflict = true;
  let confirm: (() => void) | undefined;
  const membership = Promise.withResolvers<boolean>();
  const operation = {
    observe: () => () => {},
    current: () => undefined,
    isObservedBy: () => true,
    remove: async () => {
      removeCalls += 1;
      return { receipt: { receipt: { confirmation: 'confirmed' } } };
    },
  };
  const presentation = new BookshelfMutationPresentation({
    host: () => ({ operations: () => operation }),
    owner: () => owner,
    isCurrentOwner: (current: unknown) => current === owner,
    instance: () => 1,
    mounting: () => 1,
    generation: () => 1,
    retired: () => false,
    route: () => 'detail',
    inBookshelf: () => true,
    detailBook: () => book,
    detailBlocked: () => false,
    detailRemovalSwitchPending: () => conflict,
    filter: () => ({}),
    confirmRemoval: (_message: string, submit: () => void) => { confirm = submit; },
    setMembership: (value: boolean) => membership.resolve(value),
    refreshShelf: () => {},
    refreshSearchMembership: () => {},
    showFailure: (_title: string, message: string) => membership.reject(new Error(message)),
    feedback: (message: string, current: () => boolean) => {
      assert.equal(current(), true);
      messages.push(message);
    },
  } as never, () => {});
  presentation.mount(owner as never);

  assert.equal(presentation.mutationEnabled(book as never), true);
  presentation.request(presentation.identity());
  assert.equal(confirm, undefined);
  assert.deepEqual(messages, ['此书正在确认换源。打开正文完成切换后，即可移出书架。']);
  assert.equal(removeCalls, 0);

  conflict = false;
  presentation.request(presentation.identity());
  assert.equal(typeof confirm, 'function');
  conflict = true;
  confirm!();
  assert.equal(removeCalls, 0);
  assert.equal(messages.length, 2);

  conflict = false;
  presentation.request(presentation.identity());
  confirm!();
  assert.equal(removeCalls, 1);
  assert.equal(await membership.promise, false);
});

test('shelf reentry rebinds the mounted presentation after an in-place library restore', async context => {
  const activation = new ReaderLibraryActivationScope();
  const owner = {
    __current: true,
    currentLibraryActivationChecker: () => activation.current(),
    isLibraryReplacementInProgress: () => !activation.isCurrent(),
  };
  const host = new BookshelfHost();
  let retained = '', retainedReads = 0;
  const scope = {
    host: () => host,
    owner: () => owner,
    instance: () => 1,
    mounting: () => 1,
    readRetainedImport: () => { retainedReads += 1; return retained; },
    writeRetainedImport: (value: string) => { retained = value; },
    isCurrentOwner: (candidate: unknown) => candidate === owner,
    retired: () => false,
    route: () => 'bookshelf',
    generation: () => 1,
    filter: () => ({ readingState: 'all', sourceKind: 'all' }),
    pickerInputAllowed: () => true,
  };
  const presentation = new BookshelfMutationPresentation(scope as never, () => {});
  context.after(() => {
    presentation.detach();
    clearLibraryActivationCacheResets(owner);
  });
  const old = host.operations(owner as never);
  assert.ok(old);
  presentation.mount(owner as never);
  assert.equal(old.isObservedBy(1), true);
  const oldImport = presentation.openImport();
  assert.ok(oldImport);
  assert.equal(old.current().importIdentity, oldImport);
  assert.deepEqual(JSON.parse(retained), { state: 'fileSelection' });

  const release = activation.holdForRestore();
  assert.ok(release);
  presentation.restore();
  assert.equal(presentation.snapshot.importIdentity, oldImport);
  assert.equal(retainedReads, 0);

  release(true);
  flushRegisteredLibraryCaches(error => { throw error; }, owner);
  const fresh = host.operations(owner as never);
  assert.ok(fresh);
  assert.notEqual(fresh, old);
  assert.equal(fresh.isObservedBy(1), false);
  presentation.restore();

  assert.equal(old.isObservedBy(1), false);
  assert.equal(fresh.isObservedBy(1), true);
  assert.equal(retainedReads, 1);
  assert.notEqual(presentation.snapshot.importIdentity, oldImport);
  assert.equal(presentation.snapshot.importIdentity, fresh.current().importIdentity);
  assert.equal(presentation.snapshot.importPresentation?.state, 'fileSelection');
  assert.equal(presentation.snapshot.reconcileBusy, true);
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(presentation.snapshot.reconcileBusy, false);
});
