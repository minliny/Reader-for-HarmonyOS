import assert from 'node:assert/strict';
import { test } from 'node:test';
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
    '@ohos.util': STRICT_OHOS_UTIL_STUB,
  },
  suffixes: {
    '/BookshelfHost': 'export class BookshelfHost {}',
    '/ShelfBookPresentation': 'export class ShelfBookPresentation {}',
    '/ReaderHeaderMetrics': 'export const APP_FLOATING_HEADER_BAR_HEIGHT = 56; export const APP_FLOATING_HEADER_TOP_GAP = 8;',
    '/ReaderNavigation': 'export interface BookshelfDetailReturnFocus {}',
    '/ReaderCoreGateway': 'export class ReaderCoreGateway {}',
    '/BookshelfManagementOrchestrator': `
      export const EMPTY_BOOKSHELF_MANAGEMENT_SNAPSHOT = {};
      export function uniqueBooksByIdentity(items) { return items; }
    `,
    '/BookshelfFlowGateway': `
      export const EMPTY_BOOKSHELF_OPERATION_SNAPSHOT = {
        generation: 1,
        busy: false,
        removalKey: '',
        action: 'remove',
        removalMutation: { method: 'bookshelf.remove', sourceId: 'src-1', bookId: 'book-1' },
        canContinueOriginal: true,
        unknownWrite: true,
        reconcileBusy: false,
      };
      export const EMPTY_READABLE_ADMISSION = {
        key: '',
        generation: 0,
        adding: false,
        cancelling: false,
        confirmation: 'undispatched',
        message: '',
      };
      export const LOCAL_IMPORT_PRESENTATION_KEY = 'local-import';
      export class BookshelfProjectionSnapshot {}
      export class BookshelfFlowGateway {}
    `,
  },
});

const { BookshelfMutationPresentation } =
  await import('../../entry/src/main/ets/features/bookshelf/presentation/BookshelfPresentations.ets');
hooks.deregister();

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


test('shelf reentry rebinds the mounted presentation after an in-place library restore', () => {
  const owner = {};
  const globals = globalThis as { AppStorage?: { get(): unknown } };
  const previousAppStorage = globals.AppStorage;
  globals.AppStorage = { get: () => undefined };
  try {
    const calls: string[] = [];
    let oldCurrent = true, newCurrent = false;
    function operation(name: string, active: () => boolean, generation: number) {
      return {
        observe: () => { calls.push(name + ':observe'); return () => { calls.push(name + ':detach'); }; },
        isObservedBy: () => active(),
        current: () => ({ generation, importIdentity: 0 }),
        presentImport: (_opening: number, current: () => boolean) => {
          assert.equal(current(), true);
          calls.push(name + ':import');
        },
        async recoverRemoval(_filter: unknown, current: () => boolean) {
          assert.equal(current(), true);
          calls.push(name + ':recover');
        },
      };
    }
    const old = operation('old', () => oldCurrent, 1);
    const fresh = operation('new', () => newCurrent, 2);
    const scope = {
      host: () => ({ operations: () => oldCurrent ? old : newCurrent ? fresh : undefined }),
      owner: () => owner,
      instance: () => 1,
      mounting: () => 1,
      isCurrentOwner: (candidate: unknown) => candidate === owner,
      retired: () => false,
      route: () => 'bookshelf',
      generation: () => 1,
      filter: () => ({ readingState: 'all', sourceKind: 'all' }),
      pickerInputAllowed: () => true,
    };
    const presentation = new BookshelfMutationPresentation(scope as never, () => {});
    presentation.mount(owner as never);
    assert.equal(presentation.snapshot.generation, 1);

    oldCurrent = false;
    presentation.restore();
    assert.deepEqual(calls, ['old:observe']);

    newCurrent = true;
    presentation.restore();
    assert.equal(presentation.snapshot.generation, 2);
    assert.deepEqual(calls, ['old:observe', 'old:detach', 'new:observe', 'new:import', 'new:recover']);
  } finally {
    if (previousAppStorage === undefined) delete globals.AppStorage;
    else globals.AppStorage = previousAppStorage;
  }
});
