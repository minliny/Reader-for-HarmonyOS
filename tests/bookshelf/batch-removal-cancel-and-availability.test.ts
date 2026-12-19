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

const { BookshelfMutationPresentation } =
  await import('../../entry/src/main/ets/features/bookshelf/presentation/BookshelfPresentations.ets');
const { EMPTY_BOOKSHELF_OPERATION_SNAPSHOT } =
  await import('../../entry/src/main/ets/features/bookshelf/application/BookshelfFlowGateway');
const { ReaderNavigation } = await import('../../entry/src/main/ets/app/navigation/ReaderNavigation.ts');
const { ReaderLibraryJourney } = await import('../../entry/src/main/ets/app/composition/ReaderLibraryJourney.ets');
hooks.deregister();

const FIRST: ShelfBook = { sourceId: 'src-a', bookId: 'book-1', title: '测试书一', author: '作者', addedAt: 1 };

function makeScopeAndHost(options: {
  initialSnapshot?: BookshelfOperationSnapshot;
  removeOutcome?: () => unknown;
}) {
  let currentSnapshot = options.initialSnapshot ?? { ...EMPTY_BOOKSHELF_OPERATION_SNAPSHOT };
  let activeRoute: 'bookshelfMultiSelect' | 'bookshelf' | 'detail' = 'bookshelfMultiSelect';
  let listener: ((snapshot?: BookshelfOperationSnapshot) => void) | undefined;
  let finishSelectionCalls = 0;
  let confirmCalls = 0;
  let applyCalls = 0;
  let importCalls = 0;
  let pendingConfirm: (() => void) | undefined;
  const feedbacks: string[] = [];
  const owner = { __current: true, currentLibraryActivationChecker: () => () => true };
  const fakeOperation = {
    observe(_instance: number, cb: (snapshot?: BookshelfOperationSnapshot) => void) {
      listener = cb;
      return () => { listener = undefined; };
    },
    current: () => currentSnapshot,
    isObservedBy: () => true,
    remove: async () => options.removeOutcome?.(),
    canMutate: () => !currentSnapshot.busy && !currentSnapshot.reconcileBusy,
    importFiles: async () => { importCalls += 1; },
  };
  const host = { operations: () => fakeOperation };
  const shelfState: BookshelfState = { books: [FIRST], total: 1, offset: 0, unfilteredTotal: 1 };
  const scope: Partial<BookshelfMutationScope> = {
    host: () => host as never,
    instance: () => 1,
    mounting: () => 1,
    owner: () => owner as never,
    isCurrentOwner: candidate => candidate === (owner as never),
    retired: () => false,
    route: () => activeRoute,
    generation: () => 1,
    filter: () => ({ readingState: 'all', sourceKind: 'all' }),
    pickerInputAllowed: () => true,
    detailBook: () => FIRST as never,
    detailBlocked: () => false,
    detailRemovalSwitchPending: () => false,
    inBookshelf: () => true,
    showFailure: (_title, message) => { feedbacks.push(message); },
    invalidate: () => {},
    refreshShelf: () => {},
    apply: () => { applyCalls += 1; },
    feedback: (message: string) => { feedbacks.push(message); },
    readSelection: async () => shelfState,
    shelfProjection: () => ({
      value: { shelf: shelfState },
      filter: { readingState: 'all', sourceKind: 'all' },
      generation: 1,
      revision: 1,
      books: [FIRST],
    }) as never,
    readingActive: () => false,
    selectionMatches: async () => true,
    confirmRemoval: (_message: string, action: () => void) => {
      confirmCalls += 1;
      pendingConfirm = action;
    },
    leaveSelection: () => {},
    finishSelection: () => { finishSelectionCalls += 1; },
    writeRetainedImport: () => {},
    readRetainedImport: () => '',
  };

  const presentation = new BookshelfMutationPresentation(scope as BookshelfMutationScope, () => {});
  presentation.mount(owner as never);
  return {
    presentation,
    owner,
    pushSnapshot(next: BookshelfOperationSnapshot) {
      currentSnapshot = next;
      listener?.(next);
    },
    setRoute(next: 'bookshelfMultiSelect' | 'bookshelf' | 'detail') {
      activeRoute = next;
    },
    get finishSelectionCalls() { return finishSelectionCalls; },
    get confirmCalls() { return confirmCalls; },
    get applyCalls() { return applyCalls; },
    get importCalls() { return importCalls; },
    get feedbacks() { return feedbacks; },
    async runConfirmedRemoval() {
      assert.ok(pendingConfirm, 'expected confirmRemoval callback');
      const fn = pendingConfirm;
      pendingConfirm = undefined;
      fn();
      // flush async verifyRemoval
      for (let i = 0; i < 6; i += 1) await Promise.resolve();
    },
  };
}

test('batch removal does not finish multi-select on undispatched or unknown outcomes', async () => {
  let confirmation: 'undispatched' | 'unknown' | 'confirmed' = 'undispatched';
  const harness = makeScopeAndHost({
    removeOutcome: () => ({
      shelf: undefined,
      receipt: {
        facts: { generation: 1 },
        receipt: { confirmation, readback: confirmation === 'confirmed' ? 'succeeded' : 'notRun' },
      },
    }),
  });
  const key = `${FIRST.sourceId}\u0000${FIRST.bookId}`;
  harness.presentation.openSelection(FIRST, [FIRST]);
  await Promise.resolve();
  const id = harness.presentation.selection.identity;

  // 1. Pre-dispatch rejection ('undispatched') must stay in multi-select.
  harness.presentation.requestSelectionRemoval(id, [key]);
  assert.equal(harness.confirmCalls, 1);
  await harness.runConfirmedRemoval();
  assert.equal(harness.finishSelectionCalls, 0);
  assert.equal(harness.presentation.isSelectionCurrent(id), true);

  // 2. Post-dispatch lost ACK ('unknown') must also stay in multi-select.
  confirmation = 'unknown';
  harness.presentation.requestSelectionRemoval(id, [key]);
  assert.equal(harness.confirmCalls, 2);
  await harness.runConfirmedRemoval();
  assert.equal(harness.finishSelectionCalls, 0);
  assert.equal(harness.presentation.isSelectionCurrent(id), true);

  // 3. Confirmed removal finishes multi-select.
  confirmation = 'confirmed';
  harness.presentation.requestSelectionRemoval(id, [key]);
  assert.equal(harness.confirmCalls, 3);
  await harness.runConfirmedRemoval();
  assert.equal(harness.finishSelectionCalls, 1);
});

test('unknown pending bookshelf write surfaces feedback instead of silently swallowing removal', async () => {
  const unknownSnapshot: BookshelfOperationSnapshot = {
    ...EMPTY_BOOKSHELF_OPERATION_SNAPSHOT,
    generation: 2,
    receipt: {
      facts: { generation: 2 },
      receipt: {
        operationId: 'op-1',
        sequence: 1,
        method: 'bookshelf.remove',
        payloadHash: 'h',
        confirmation: 'unknown',
        readback: 'failed',
      },
    } as never,
    removalMutation: {
      operationId: 'op-1',
      sequence: 1,
      method: 'bookshelf.remove',
      blocked: true,
      canContinueOriginal: false,
      confirmation: 'unknown',
      message: '上次移除结果待核对，请先核对书架。',
    } as never,
  };
  const harness = makeScopeAndHost({ initialSnapshot: unknownSnapshot });
  const key = `${FIRST.sourceId}\u0000${FIRST.bookId}`;
  harness.presentation.openSelection(FIRST, [FIRST]);
  await Promise.resolve();
  const id = harness.presentation.selection.identity;

  harness.presentation.requestSelectionRemoval(id, [key]);
  assert.equal(harness.confirmCalls, 0);
  assert.ok(harness.feedbacks.length >= 1, 'requestSelectionRemoval must notify instead of silent no-op when blocked');

  harness.setRoute('bookshelf');
  harness.presentation.requestSingleRemoval(FIRST);
  assert.equal(harness.confirmCalls, 0);
  assert.ok(harness.feedbacks.length >= 2, 'requestSingleRemoval must notify instead of silent no-op when blocked');
});

test('ReaderLibraryJourney.backFromSelection blocks exiting multi-select during both batchRemovalBusy and selectionVerifying', () => {
  const navigation = new ReaderNavigation();
  const opened = navigation.openBookshelfMultiSelect(() => { navigation.advance(); });
  assert.ok(opened);
  let visibleRoute = opened.route;

  let batchRemovalBusy = false;
  let busy = false;
  let reconcileBusy = false;
  let selectionVerifying = false;
  const owner = { __current: true };
  const journey = new ReaderLibraryJourney(navigation, {
    scope: () => ({ owner: owner as never, instance: 1, mounting: 1, retired: false, inputAllowed: true }),
    runtime: () => owner as never,
    ownsRuntime: candidate => candidate === owner,
    shelfHost: () => ({}) as never,
    management: () => ({}) as never,
    read: () => ({ invalidate() {}, containsVisibleBook: () => true, headerBottom: 0 }) as never,
    checkCatalog: () => {},
    preparePersistedShelf: () => {},
    emptyShelfReady: () => {},
    mutations: () => ({
      snapshot: { batchRemovalBusy, busy, reconcileBusy },
      selectionVerifying,
      selectionBusy: () => batchRemovalBusy || busy || reconcileBusy || selectionVerifying,
    }) as never,
    search: () => ({ model: {}, close() {} }) as never,
    acquisition: () => ({ currentOwner: () => owner, endSearch() {} }) as never,
    reading: () => ({ endReading() {}, leaveDetail() {} }) as never,
    readingActions: () => ({}) as never,
    shelfBooks: () => [],
    sourceName: id => id,
    failure: () => {},
    feedback: () => {},
    refreshShelf: () => {},
    advance: () => navigation.advance().generation,
    publish: snapshot => { visibleRoute = snapshot.route; },
  } as never);

  // During batchRemovalBusy, backFromSelection stays on bookshelfMultiSelect.
  batchRemovalBusy = true;
  journey.backFromSelection();
  assert.equal(visibleRoute, 'bookshelfMultiSelect');

  // During pre-removal selectionVerifying, backFromSelection must ALSO stay on bookshelfMultiSelect.
  batchRemovalBusy = false;
  selectionVerifying = true;
  journey.backFromSelection();
  assert.equal(visibleRoute, 'bookshelfMultiSelect');

  selectionVerifying = false;
  busy = true;
  journey.backFromSelection();
  assert.equal(visibleRoute, 'bookshelfMultiSelect');
  busy = false;
  reconcileBusy = true;
  journey.backFromSelection();
  assert.equal(visibleRoute, 'bookshelfMultiSelect');
  reconcileBusy = false;

  // After every busy state clears, backFromSelection returns to bookshelf.
  journey.backFromSelection();
  assert.equal(visibleRoute, 'bookshelf');
});


test('detail confirmation rejected before dispatch shows an explicit failure', async () => {
  const h = makeScopeAndHost({});
  h.setRoute('detail');
  h.presentation.request(h.presentation.identity());
  await h.runConfirmedRemoval();
  assert.match(h.feedbacks.at(-1) ?? '', /无法移除|未能移除/);
  assert.equal(h.applyCalls, 0);
});

test('dropping valid local files during a pending shelf write reports why no import starts', () => {
  const h = makeScopeAndHost({});
  h.setRoute('bookshelf');
  h.pushSnapshot({ ...EMPTY_BOOKSHELF_OPERATION_SNAPSHOT, reconcileBusy: true });
  assert.equal(h.presentation.importDroppedFiles({ uris: ['file://novel.txt'] }, 1), false);
  assert.match(h.feedbacks.at(-1) ?? '', /书架操作仍在处理/);
  assert.equal(h.importCalls, 0);
});
