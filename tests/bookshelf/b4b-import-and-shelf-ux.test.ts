import assert from 'node:assert/strict';
import { test } from 'node:test';
import { STRICT_ARKUI_WINDOW_METRICS_STUB, STRICT_PERFORMANCE_KIT_STUB, registerStrictHarmonyHooks } from '../helpers/strict-harmony-hooks.ts';

function createAppStorageStub() {
  const store = new Map<string, unknown>();
  return {
    get: (key: string) => store.get(key),
    setOrCreate: (key: string, value: unknown) => { store.set(key, value); },
    clear: () => { store.clear(); },
  };
}
const appStorage = createAppStorageStub();
(globalThis as Record<string, unknown>).AppStorage = appStorage;

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    '@kit.ArkUI': STRICT_ARKUI_WINDOW_METRICS_STUB,
    '@kit.ArkTS': 'export const util = { generateRandomUUID: () => "00000000-0000-0000-0000-000000000001" };',
    '@ohos.util': 'export default { generateRandomUUID: () => "00000000-0000-0000-0000-000000000001" };',
    '@ohos.file.fs': 'export default { open: async () => { throw new Error("stub"); }, read: async () => 0, close: async () => {}, readText: async () => "", unlink: async () => {} };',
    '@kit.ArkData': 'export const uniformTypeDescriptor = { UniformDataType: { FILE_URI: "uri", FILE: "file", DIRECTORY: "dir" } };',
    '@kit.AbilityKit': 'export default {};',
    '@ohos.app.ability.common': 'export default {};',
  },
  suffixes: {
    '/ReaderRuntimeOwner': `
      export class ReaderRuntimeOwner {
        static currentOwner = undefined;
        static current() { return ReaderRuntimeOwner.currentOwner; }
        static isCurrent(owner) { return owner !== undefined && owner === ReaderRuntimeOwner.currentOwner; }
      }
    `,
    '/ReaderWindowCoordinator': 'export class ReaderWindowCoordinator { static metrics() { return {}; } }',
    '/BookshelfViewModePreferences': 'export class BookshelfViewModePreferences { static instance = {}; }',
    '/ReaderThemeHost': 'export class ReaderThemeHost { static async prepareUserChange() {} }',
    '/SourceGateway': 'export class SourceGateway {}',
    '/ReadingSessionGateway': 'export class ReadingSessionGateway { static async loadLocalToc() { return { entries: [] }; } }',
  },
});

const {
  READER_FEEDBACK_ACTION_MS,
  READER_FEEDBACK_BRIEF_MS,
  READER_TRANSIENT_TOAST_STORAGE_KEY,
  ReaderTransientFeedback,
  publishReaderTransientFeedbackFromHost,
  retireReaderTransientToast,
} = await import('../../entry/src/main/ets/ui/feedback/ReaderTransientFeedback.ts');
const { LocalBookImportGateway } = await import('../../entry/src/main/ets/features/bookshelf/application/LocalBookImportGateway.ts');
const { ReaderRectVp, ReaderWindowMetricsSnapshot } = await import('../../entry/src/main/ets/ui/foundation/ReaderWindowMetrics.ts');
const { readerBottomSheetViewport } = await import('../../entry/src/main/ets/ui/layout/ReaderOverlayGeometry.ts');
const { readerKeyboardViewport } = await import('../../entry/src/main/ets/ui/layout/ReaderKeyboardGeometry.ts');
const {
  isBookshelfGroupKeyboardActive,
  resolveBookshelfGroupSheetChrome,
} = await import('../../entry/src/main/ets/features/bookshelf/presentation/BookshelfGroupSheetLayout.ts');
const {
  BOOKSHELF_IMPORT_PENDING_IMPORT_LABEL,
  BOOKSHELF_IMPORT_PENDING_PICKER_LABEL,
  BOOKSHELF_IMPORT_PENDING_PREPARING_LABEL,
  bookshelfImportDialogPendingActionLabel,
  formatBookshelfImportProgressMessage,
  resolveLocalImportFormatBadges,
  resolveLocalImportFormatHint,
  resolveLocalImportSupportedSuffixes,
  summarizeLocalImportBatch,
} = await import('../../entry/src/main/ets/features/bookshelf/presentation/BookshelfImportDialogLayout.ts');
const {
  BookshelfFlowGateway,
} = await import('../../entry/src/main/ets/features/bookshelf/application/BookshelfFlowGateway.ts');
hooks.deregister();

test('X-P2-3: ordinary info/success toasts and host feedback do not overwrite an active Undo action toast', () => {
  appStorage.clear();
  appStorage.setOrCreate('readerAppForeground', true);
  const feedback = new ReaderTransientFeedback();
  let undone = false;
  const shown = feedback.show(
    () => ({}),
    {
      message: '已禁用此书源',
      duration: READER_FEEDBACK_ACTION_MS,
      key: 'disable-undo',
      action: { label: '撤销', onAction: () => { undone = true; } },
    },
    () => true,
  );
  assert.equal(shown, true);
  const before = appStorage.get(READER_TRANSIENT_TOAST_STORAGE_KEY) as { generation: number; actionLabel: string; message: string };
  assert.equal(before.actionLabel, '撤销');

  const overwrittenByOwner = feedback.show(
    () => ({}),
    { message: '普通提示', duration: READER_FEEDBACK_BRIEF_MS, key: 'plain-info', tone: 'info' },
    () => true,
  );
  assert.equal(overwrittenByOwner, false, 'plain info toast must not overwrite active Undo toast');
  const overwrittenByHost = publishReaderTransientFeedbackFromHost('后台提示', READER_FEEDBACK_BRIEF_MS, 'host-info');
  assert.equal(overwrittenByHost, false, 'host message-only toast must not overwrite active Undo toast');

  const after = appStorage.get(READER_TRANSIENT_TOAST_STORAGE_KEY) as { generation: number; actionLabel: string; message: string };
  assert.equal(after.generation, before.generation);
  assert.equal(after.actionLabel, '撤销');
  assert.equal(after.message, '已禁用此书源');

  // An error toast is still allowed to preempt an active action toast.
  const errorShown = feedback.show(
    () => ({}),
    { message: '严重错误', duration: READER_FEEDBACK_BRIEF_MS, key: 'err', tone: 'error' },
    () => true,
  );
  assert.equal(errorShown, true);
  assert.equal(undone, false);
  retireReaderTransientToast((appStorage.get(READER_TRANSIENT_TOAST_STORAGE_KEY) as { generation: number }).generation);
});

test('U04: LocalBookImportGateway drag-drop admits .kf8 from the unified L0 format admission list', async () => {
  const checkedNames: Array<{ name: string; admitted: boolean }> = [];
  const fakeOwner = {
    localBooks: {
      prepareSystemLocalBookInput: async (uri: string, admit?: (name: string) => boolean) => {
        const name = uri.split('/').pop() ?? '';
        const admitted = admit ? admit(name) : true;
        checkedNames.push({ name, admitted });
        if (!admitted) {
          return { state: 'failed' as const, fileName: name, failure: { code: 'unsupportedFormat' as const, message: '不支持' } };
        }
        return { state: 'ready' as const, input: { bookId: 'b1', fileName: name, stagedPath: '/tmp/a.kf8' } };
      },
      discardLocalBookInput: async () => {},
    },
  };
  const gateway = new LocalBookImportGateway(fakeOwner as never);
  const prepared = await gateway.prepareDroppedBookInputs(['file:///books/sample.kf8'], () => true);
  assert.equal(checkedNames.length, 1);
  assert.equal(checkedNames[0].admitted, true, '.kf8 must be admitted by drag-drop');
  assert.equal(prepared[0].state, 'ready');
});

test('Wave 0 BookshelfDialogs: passing pre-shrunk viewport to readerKeyboardViewport hides keyboard occlusion when known=true', () => {
  const metrics = new ReaderWindowMetricsSnapshot();
  metrics.ready = true;
  metrics.windowRect = new ReaderRectVp(0, 0, 390, 844);
  metrics.keyboardInsets = { left: 0, top: 0, right: 0, bottom: 320 };
  metrics.keyboardArea = {
    available: true,
    visible: true,
    rects: [new ReaderRectVp(0, 524, 390, 320)],
  };
  const shrunk = readerBottomSheetViewport(metrics);
  // Old buggy call path: passing shrunk.viewport into readerKeyboardViewport masks occlusion.
  const doubleDeducted = readerKeyboardViewport(metrics, shrunk.viewport);
  assert.equal(doubleDeducted.known, true);
  assert.equal(doubleDeducted.occluded, false, 'demonstrates the Wave 0 double-deduction bug');

  // Correct call path: passing un-shrunk window host preserves occlusion=true.
  const fullHost = new ReaderRectVp(0, 0, metrics.windowRect.width, metrics.windowRect.height);
  const accurate = readerKeyboardViewport(metrics, fullHost);
  assert.equal(accurate.known, true);
  assert.equal(accurate.occluded, true);
  assert.equal(isBookshelfGroupKeyboardActive(metrics), true);
  const chrome = resolveBookshelfGroupSheetChrome(metrics, true, 16, 68, 56);
  assert.equal(chrome.pinFooter, false, 'keyboard-active editing sheet must unpin footer');
});

test('U04/U05/U06: import format list, 3-way batch summary, and stage progress messages stay truthful', () => {
  assert.deepEqual(
    resolveLocalImportSupportedSuffixes(),
    ['.txt', '.epub', '.mobi', '.azw', '.azw3', '.kf8'],
  );
  const badges = resolveLocalImportFormatBadges();
  assert.equal(badges.length, 6);
  assert.equal(badges.every(b => b.supported), true);
  assert.match(resolveLocalImportFormatHint(), /TXT \/ EPUB \/ MOBI \/ AZW \/ AZW3 \/ KF8/);

  const summary = summarizeLocalImportBatch({
    state: 'completed',
    imported: 3,
    failed: 1,
    items: [
      { fileName: 'new.txt', state: 'success', disposition: 'created' },
      { fileName: 'dup.epub', state: 'success', disposition: 'existing' },
      { fileName: 'legacy.mobi', state: 'success' },
      { fileName: 'bad.azw3', state: 'failed', failure: { code: 'invalidBook', message: '损坏' } },
    ],
  });
  assert.equal(summary.created, 2);
  assert.equal(summary.existing, 1);
  assert.equal(summary.failed, 1);
  assert.equal(summary.summaryText, '新增 2 本 · 已在书架 1 本 · 失败 1 本');

  assert.equal(bookshelfImportDialogPendingActionLabel('pickerOpening', 'picker'), BOOKSHELF_IMPORT_PENDING_PICKER_LABEL);
  assert.equal(bookshelfImportDialogPendingActionLabel('importing', 'preparing'), BOOKSHELF_IMPORT_PENDING_PREPARING_LABEL);
  assert.equal(bookshelfImportDialogPendingActionLabel('importing', 'importing'), BOOKSHELF_IMPORT_PENDING_IMPORT_LABEL);
  assert.match(formatBookshelfImportProgressMessage('importing', { stage: 'preparing', completed: 0, total: 4 }), /准备.*4/);
  assert.match(formatBookshelfImportProgressMessage('importing', { stage: 'importing', completed: 2, total: 4 }), /2\/4/);
});

test('X-P1-7: BookshelfFlowGateway forwards group/hasGroup filters and excludes hidden groups with exact matchedTotal', async () => {
  const capturedParams: Array<Record<string, unknown>> = [];
  const allBooks = [
    { sourceId: 's1', bookId: 'b1', title: '玄幻甲', author: 'A', addedAt: 1, sortIndex: 0, group: '玄幻' },
    { sourceId: 's1', bookId: 'b2', title: '隐藏乙', author: 'B', addedAt: 2, sortIndex: 1, group: '隐藏组' },
    { sourceId: 'local', bookId: 'b3', title: '默认丙', author: 'C', addedAt: 3, sortIndex: 2 },
  ];
  const fakeOwner = {
    supportsCoreCapability: () => true,
    request: async (method: string, params: Record<string, unknown>) => {
      assert.equal(method, 'bookshelf.list');
      capturedParams.push({ ...params });
      let rows = allBooks.slice();
      if (params.hasGroup === false) rows = rows.filter(b => !b.group);
      else if (typeof params.group === 'string') rows = rows.filter(b => b.group === params.group);
      const offset = Number(params.offset ?? 0);
      const limit = Number(params.limit ?? 48);
      return {
        data: {
          books: rows.slice(offset, offset + limit),
          total: rows.length,
          offset,
          unfilteredTotal: allBooks.length,
          unfilteredOnlineTotal: 2,
          projectionRevision: 'rev-groups',
          changed: false,
        },
      };
    },
  };

  // Hidden group exclusion keeps exact matchedTotal (2, not 3).
  const hiddenGw = new BookshelfFlowGateway(fakeOwner as never, {
    readingState: 'all',
    sourceKind: 'all',
    group: 'all',
    hiddenGroups: ['隐藏组'],
  });
  const hiddenState = await hiddenGw.load(() => true);
  assert.equal(hiddenState.shelf.total, 2);
  assert.deepEqual(hiddenState.shelf.books.map(b => b.bookId), ['b1', 'b3']);

  // Custom group filter forwards `group` to Core.
  const customGw = new BookshelfFlowGateway(fakeOwner as never, {
    readingState: 'all',
    sourceKind: 'all',
    group: '玄幻',
  });
  const customState = await customGw.load(() => true);
  assert.equal(customState.shelf.total, 1);
  assert.equal(customState.shelf.books[0].bookId, 'b1');
  assert.ok(capturedParams.some(p => p.group === '玄幻'));

  // Default group filter forwards `hasGroup: false`.
  const defaultGw = new BookshelfFlowGateway(fakeOwner as never, {
    readingState: 'all',
    sourceKind: 'all',
    group: 'default',
  });
  const defaultState = await defaultGw.load(() => true);
  assert.equal(defaultState.shelf.total, 1);
  assert.equal(defaultState.shelf.books[0].bookId, 'b3');
  assert.ok(capturedParams.some(p => p.hasGroup === false));
});
