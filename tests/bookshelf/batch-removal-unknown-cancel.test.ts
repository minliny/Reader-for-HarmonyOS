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
hooks.deregister();

const FIRST: ShelfBook = { sourceId: 'src-a', bookId: 'book-1', title: '测试书一', author: '作者', addedAt: 1 };

test('hasUnknownWrite keeps multi-select Cancel/Back enabled while still blocking removals with feedback', async () => {
  let snapshot: BookshelfOperationSnapshot = {
    ...EMPTY_BOOKSHELF_OPERATION_SNAPSHOT,
    generation: 2,
    receipt: {
      facts: { generation: 2 },
      receipt: {
        operationId: 'op-1',
        sequence: 1,
        method: 'bookshelf.removeBatch',
        payloadHash: 'h',
        confirmation: 'unknown',
        readback: 'failed',
      },
    } as never,
    removalMutation: {
      operationId: 'op-1',
      sequence: 1,
      method: 'bookshelf.removeBatch',
      blocked: true,
      canContinueOriginal: false,
      confirmation: 'unknown',
      message: '上次移除结果待核对，请先核对书架。',
    } as never,
  };
  let listener: ((next?: BookshelfOperationSnapshot) => void) | undefined;
  let confirmCalls = 0;
  const feedbacks: string[] = [];
  const owner = { __current: true, currentLibraryActivationChecker: () => () => true };
  const fakeOperation = {
    observe(_instance: number, cb: (next?: BookshelfOperationSnapshot) => void) {
      listener = cb;
      return () => { listener = undefined; };
    },
    current: () => snapshot,
    isObservedBy: () => true,
  };
  const shelfState: BookshelfState = { books: [FIRST], total: 1, offset: 0, unfilteredTotal: 1 };
  const scope: Partial<BookshelfMutationScope> = {
    host: () => ({ operations: () => fakeOperation }) as never,
    instance: () => 1,
    mounting: () => 1,
    owner: () => owner as never,
    isCurrentOwner: candidate => candidate === (owner as never),
    retired: () => false,
    route: () => 'bookshelfMultiSelect',
    generation: () => 1,
    filter: () => ({ readingState: 'all', sourceKind: 'all' }),
    pickerInputAllowed: () => true,
    invalidate: () => {},
    refreshShelf: () => {},
    apply: () => {},
    feedback: (msg: string) => { feedbacks.push(msg); },
    readSelection: async () => shelfState,
    shelfProjection: () => ({ value: { shelf: shelfState }, filter: { readingState: 'all', sourceKind: 'all' }, generation: 1, revision: 1, books: [FIRST] }) as never,
    readingActive: () => false,
    selectionMatches: async () => true,
    confirmRemoval: () => { confirmCalls += 1; },
    leaveSelection: () => {},
    finishSelection: () => {},
    writeRetainedImport: () => {},
    readRetainedImport: () => '',
  };

  const presentation = new BookshelfMutationPresentation(scope as BookshelfMutationScope, () => {});
  presentation.mount(owner as never);
  presentation.openSelection(FIRST, [FIRST]);
  await Promise.resolve();
  const id = presentation.selection.identity;

  // Unknown write must NOT lock Cancel/Back on bookshelfMultiSelect (where no reconcile UI lives).
  assert.equal(presentation.hasUnknownWrite(), true);
  assert.equal(presentation.selectionBusy(), false);
  assert.equal(presentation.selectionActionEnabled(id), true);

  // Tapping Remove still rejects with clear unknown-write feedback.
  presentation.requestSelectionRemoval(id, [`${FIRST.sourceId}\u0000${FIRST.bookId}`]);
  assert.equal(confirmCalls, 0);
  assert.deepEqual(feedbacks, ['上次移除结果待核对，请先核对书架。']);

  // While batchRemovalBusy is true, Cancel/Back MUST be locked.
  snapshot = { ...snapshot, batchRemovalBusy: true };
  listener?.(snapshot);
  assert.equal(presentation.selectionBusy(), true);
  assert.equal(presentation.selectionActionEnabled(id), false);
});
