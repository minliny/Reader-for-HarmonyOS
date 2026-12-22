import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  READING_COMMON_SPECIFIERS,
  READING_COMMON_SUFFIXES,
  STRICT_ABILITY_KIT_STUB,
  STRICT_ARKUI_FRAME_CALLBACK_STUB,
  STRICT_ARKUI_WINDOW_METRICS_STUB,
  STRICT_BASIC_SERVICES_DEVICE_STUB,
  STRICT_HILOG_STUB,
  createStrictOhosUtilStub,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';
import type { LocalReadingTocEntry } from '../../entry/src/main/ets/common/reading/LocalReadingFlowTypes.ts';
import type { ReadingGatewayRuntime } from '../../entry/src/main/ets/features/reading/application/ReadingGatewayRuntime.ts';

const hooks = registerStrictHarmonyHooks({
  loadEts: true,
  stripEtsDecorators: true,
  suffixes: READING_COMMON_SUFFIXES,
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '@ohos.util': createStrictOhosUtilStub({ uuidMode: 'sequence' }),
    '@kit.ArkUI': `${STRICT_ARKUI_FRAME_CALLBACK_STUB}\n${STRICT_ARKUI_WINDOW_METRICS_STUB}`,
    '@kit.BasicServicesKit': STRICT_BASIC_SERVICES_DEVICE_STUB,
    '@kit.AbilityKit': STRICT_ABILITY_KIT_STUB,
    '@ohos.hilog': STRICT_HILOG_STUB,
    '../../../app/ReaderCoreGateway': `
      export class ReaderCoreGateway {
        async loadShelfBook() { return undefined; }
      }
    `,
    '../application/ReadingEntryLifecycle': `
      export class ReadingEntryHost {
        static forRuntime(owner) { return owner.__entryHost; }
      }
    `,
    '../../bookshelf/application/BookshelfFlowGateway': 'export class BookshelfCatalogSeeds {}',
    '../../../ui/foundation/ReaderActionIconResources': 'export function readerUiSymbol(name) { return name; }',
    '../../../ui/surfaces/ReaderActionMenuSurface': 'export class ReaderMenuActionView { constructor(...args) { this.args = args; } }',
    '../../../ui/platform/ReaderNativeAlertWindow': 'export class ReaderNativeAlertWindow { static isPresented() { return false; } }',
    '../../../ui/foundation/ReaderKeyboardBack': 'export function readerControlKeyboardVisible() { return false; }',
    '../../../ui/foundation/ReaderTransitionSignals': 'export function readerBeginTransition() {} export function readerTransitionsEnabled() { return false; }',
    '../../../ui/foundation/ReaderMotionClock': 'export function readerMotionNowMs() { return 0; }',
    '../../../ui/foundation/ReaderFonts': 'export function readerRegisteredFontFamily(_f, family) { return family; }',
    '../application/ReadingPlatformBridge': 'export function readerHardwareKeyboardShortcut() { return undefined; }',
    '../../../app/ReaderWindowCoordinator': `
      export class ReaderWindowCoordinator {
        static metrics() {
          return {
            ready: true, revision: 1, densityPixels: 1, systemFontScale: 1,
            windowRect: { left: 0, top: 0, width: 400, height: 800 },
            statusBarHeight: 24, statusBarRect: { left: 0, top: 0, width: 400, height: 24 },
            statusBarCutoutRect: { left: 0, top: 0, width: 0, height: 0 },
            systemInsets: { top: 24, right: 0, bottom: 16, left: 0 },
            cutoutInsets: { top: 0, right: 0, bottom: 0, left: 0 },
            gestureInsets: { top: 0, right: 16, bottom: 24, left: 16 },
            navigationInsets: { top: 0, right: 0, bottom: 16, left: 0 },
          };
        }
      }
    `,
    './ReaderAppearanceRenderStyle': 'export function readerAppearanceLineHeight() { return 24; } export function readerAppearanceParagraphIndent() { return 0; } export function readerAppearanceSnapshotFontFamily() { return "system"; } export function readerAppearanceThemeStyle() { return { ink: "#000" }; } export function readerAppearanceUsesJustify() { return false; }',
    './ReaderNativeParagraph': 'export function readerNativeParagraphKey() { return "p"; }',
    './ReaderNativeTextMeasurement': 'export const READER_CHAPTER_TITLE_FONT_SIZE_FP = 20;',
    './ReaderPageTurnStage': 'export const READER_PAGE_TURN_SLOT_A = "a"; export const READER_PAGE_TURN_SLOT_B = "b";',
    './ReadingRenderState': 'export function readBatteryPercentSafe() { return 80; }',
  },
});

const { readingSessionProgressOwner } = await import(
  '../../entry/src/main/ets/features/reading/application/ReadingSessionProgressOwner.ts'
);
const { ReadingEntryPresentation } = await import(
  '../../entry/src/main/ets/features/reading/presentation/ReadingEntryPresentation.ets'
);
const { ReaderExitActions } = await import(
  '../../entry/src/main/ets/app/composition/ReaderExitActions.ets'
);
const { ReaderNavigation } = await import(
  '../../entry/src/main/ets/app/navigation/ReaderNavigation.ts'
);
const { ReaderPageChromeAndContinuousController } = await import(
  '../../entry/src/main/ets/features/reading/ui/ReaderPageChromeAndContinuousController.ets'
);
const { ReadingPaginationIndex } = await import(
  '../../entry/src/main/ets/features/reading/application/ReadingPaginationIndex.ts'
);
const { ReaderContinuousReadingProjection } = await import(
  '../../entry/src/main/ets/features/reading/ui/ReaderContinuousReadingProjection.ts'
);
const {
  formatReaderPageOrdinal,
  formatReaderPageProgress,
  ReaderPageOrdinal,
} = await import(
  '../../entry/src/main/ets/features/reading/presentation/ReaderPageChromeModel.ts'
);
const { resolveDetailDirectorySummary } = await import(
  '../../entry/src/main/ets/features/reading/presentation/DetailDirectorySummaryPolicy.ts'
);
const { ShelfBookPresentation } = await import(
  '../../entry/src/main/ets/features/bookshelf/presentation/ShelfBookPresentation.ts'
);
const { detailReadingActionText } = await import(
  '../../entry/src/main/ets/features/reading/ui/LocalBookDetailModel.ets'
);
hooks.deregister();

function makeBusyError() {
  return Object.assign(new Error('Core busy'), {
    event: { type: 'error', error: { code: 'BUSY', message: 'Core busy', retryable: true } },
  });
}

test('S11: transient BUSY on reading.progress.get during exit handoff retains active intent and retries without losing last position', async (t) => {
  const identity = { sourceId: 'local', bookId: 'book-s11' };
  let readAttempts = 0;
  let updateCalls = 0;
  let storedOffset = 10;
  let storedRev = 'rev-1';
  const runtime = {
    readingEntryPreparations: () => ({ captureContentValidity: () => () => true }),
    supportsCoreCapability: (cap: string) => cap === 'reading.progress.compareAndSet.v1',
    async request(method: string, params: Record<string, unknown>) {
      if (method === 'reading.progress.get') {
        readAttempts += 1;
        if (readAttempts === 1) throw makeBusyError();
        return {
          data: {
            found: true,
            progressRevision: storedRev,
            progress: {
              sourceId: identity.sourceId,
              bookId: identity.bookId,
              chapterIndex: 2,
              chapterOffset: storedOffset,
              chapterProgress: 0.2,
              updatedAt: 100,
              progressRevision: storedRev,
            },
          },
        };
      }
      assert.equal(method, 'reading.progress.update');
      assert.equal(params['expectedProgressRevision'], storedRev);
      updateCalls += 1;
      storedOffset = Number(params['chapterOffset']);
      storedRev = `rev-${updateCalls + 1}`;
      return {
        data: {
          stored: true,
          sourceId: identity.sourceId,
          bookId: identity.bookId,
          chapterIndex: params['chapterIndex'],
          chapterOffset: storedOffset,
          chapterProgress: params['chapterProgress'],
          updatedAt: 200,
          operationId: params['operationId'],
          progressRevision: storedRev,
          locationRevision: 'loc-1',
        },
      };
    },
  } as unknown as ReadingGatewayRuntime;

  const owner = readingSessionProgressOwner(runtime, identity.sourceId, identity.bookId);
  t.after(() => owner.retire());

  const exitWrite = owner.persistPresented(
    '第三章',
    { chapterIndex: 2, chapterOffset: 512, chapterProgress: 0.6 },
    { viewportWidth: 400, viewportHeight: 800, fontScale: 1 },
  );
  owner.handoff();
  await assert.rejects(exitWrite, /Core busy/);
  assert.equal(readAttempts, 1);
  assert.equal(updateCalls, 0);
  // Active intent MUST remain retained (not dropped silently) while awaiting retry!
  const pending = owner.pendingProgress();
  assert.equal(pending?.kind, 'restored');
  assert.equal(pending?.progress.chapterIndex, 2);
  assert.equal(pending?.progress.chapterOffset, 512);

  // Explicit flush / retry commits the retained last position once Core recovers.
  const settled = await owner.awaitPersistence();
  assert.equal(readAttempts, 2);
  assert.equal(updateCalls, 1);
  assert.equal(settled?.chapterOffset, 512);
  assert.equal(storedOffset, 512);
});

test('S11: retained preflight-failed intent cannot overwrite a newer session position (tail supersede and CAS baseline)', async (t) => {
  // Case A: newer foreground session queues tail -> supersedes old active intent.
  const identityA = { sourceId: 'local', bookId: 'book-s11-supersede' };
  let readAttemptsA = 0;
  const writtenOffsetsA: number[] = [];
  const runtimeA = {
    readingEntryPreparations: () => ({ captureContentValidity: () => () => true }),
    supportsCoreCapability: () => true,
    async request(method: string, params: Record<string, unknown>) {
      if (method === 'reading.progress.get') {
        readAttemptsA += 1;
        if (readAttemptsA === 1) throw makeBusyError();
        return {
          data: {
            found: true,
            progressRevision: 'rev-1',
            progress: {
              sourceId: identityA.sourceId, bookId: identityA.bookId,
              chapterIndex: 1, chapterOffset: 0, chapterProgress: 0, updatedAt: 1, progressRevision: 'rev-1',
            },
          },
        };
      }
      writtenOffsetsA.push(Number(params['chapterOffset']));
      return {
        data: {
          stored: true, sourceId: identityA.sourceId, bookId: identityA.bookId,
          chapterIndex: params['chapterIndex'], chapterOffset: params['chapterOffset'],
          chapterProgress: params['chapterProgress'], updatedAt: 2,
          operationId: params['operationId'], progressRevision: 'rev-2', locationRevision: 'loc-2',
        },
      };
    },
  } as unknown as ReadingGatewayRuntime;
  const ownerA = readingSessionProgressOwner(runtimeA, identityA.sourceId, identityA.bookId);
  t.after(() => ownerA.retire());
  const stale = ownerA.persistPresented('Ch1', { chapterIndex: 1, chapterOffset: 100, chapterProgress: 0.1 },
    { viewportWidth: 400, viewportHeight: 800, fontScale: 1 });
  ownerA.handoff();
  await assert.rejects(stale, /Core busy/);
  const newer = ownerA.persistPresented('Ch2', { chapterIndex: 2, chapterOffset: 900, chapterProgress: 0.9 },
    { viewportWidth: 400, viewportHeight: 800, fontScale: 1 });
  const settledA = await newer;
  assert.equal(settledA.chapterOffset, 900);
  assert.deepEqual(writtenOffsetsA, [900], 'superseded old intent must never write over newer tail');

  // Case B: Core progressRevision advanced externally past captured baseline -> late retry aborts without overwriting.
  const identityB = { sourceId: 'local', bookId: 'book-s11-cas' };
  let readAttemptsB = 0;
  let updateCallsB = 0;
  const runtimeB = {
    readingEntryPreparations: () => ({ captureContentValidity: () => () => true }),
    supportsCoreCapability: () => true,
    async request(method: string, params: Record<string, unknown>) {
      if (method === 'reading.progress.get') {
        readAttemptsB += 1;
        if (readAttemptsB === 1) throw makeBusyError();
        return {
          data: {
            found: true,
            progressRevision: 'rev-new',
            progress: {
              sourceId: identityB.sourceId, bookId: identityB.bookId,
              chapterIndex: 5, chapterOffset: 777, chapterProgress: 0.7, updatedAt: 50, progressRevision: 'rev-new',
            },
          },
        };
      }
      updateCallsB += 1;
      throw new Error(`unexpected overwrite: ${String(params['chapterOffset'])}`);
    },
  } as unknown as ReadingGatewayRuntime;
  const ownerB = readingSessionProgressOwner(runtimeB, identityB.sourceId, identityB.bookId);
  t.after(() => ownerB.retire());
  const old = ownerB.persistPresented(
    'Ch1',
    { chapterIndex: 1, chapterOffset: 120, chapterProgress: 0.2 },
    { viewportWidth: 400, viewportHeight: 800, fontScale: 1 },
    undefined,
    () => true,
    {
      kind: 'restored',
      progressRevision: 'rev-old',
      progress: { bookId: identityB.bookId, chapterIndex: 1, chapterOffset: 50, chapterProgress: 0.1, updatedAt: 10 },
    },
  );
  ownerB.handoff();
  await assert.rejects(old, /Core busy/);
  assert.equal(ownerB.pendingProgress()?.progress.chapterOffset, 120);
  await assert.rejects(() => ownerB.awaitPersistence(), /READING_PRESENTED_PROGRESS_RECOVERY_CONFLICT/);
  assert.equal(updateCallsB, 0);
  assert.equal(ownerB.pendingProgress(), undefined);

  // Case C: non-handed-off foreground BUSY error must NOT strand a rejected intent in pendingProgress().
  const identityC = { sourceId: 'local', bookId: 'book-s11-fg' };
  const runtimeC = {
    readingEntryPreparations: () => ({ captureContentValidity: () => () => true }),
    supportsCoreCapability: () => true,
    async request(method: string) {
      assert.equal(method, 'reading.progress.get');
      throw makeBusyError();
    },
  } as unknown as ReadingGatewayRuntime;
  const ownerC = readingSessionProgressOwner(runtimeC, identityC.sourceId, identityC.bookId);
  t.after(() => ownerC.retire());
  await assert.rejects(
    ownerC.persistPresented('Ch1', { chapterIndex: 1, chapterOffset: 50, chapterProgress: 0.1 },
      { viewportWidth: 400, viewportHeight: 800, fontScale: 1 }),
    /Core busy/,
  );
  assert.equal(ownerC.pendingProgress(), undefined);
});

test('U01: exiting reader back to detail keeps confirmed chapter, summary label, percent, and "继续阅读" button', async () => {
  const toc: LocalReadingTocEntry[] = [
    { index: 0, title: '第一章', navigable: true },
    { index: 1, title: '第二章', navigable: true },
    { index: 2, title: '第三章', navigable: true },
    { index: 3, title: '第四章', navigable: true },
  ];
  const entry = new ReadingEntryPresentation();
  const owner = {
    downloads: { setDownloadReadingProtection() {} },
    mangaProbes: {},
    __entryHost: {
      snapshot: () => ({ scopeId: 1 }),
      loadDirectoryPosition: async () => ({ chapterIndex: -1, chapterProgress: -1 }), // simulate stale/pending Core readback while write is in flight
      bindReader() {},
    },
  };
  entry.book = { sourceId: 'local', sourceName: '本地', bookId: 'b1', title: '测试书', author: '', contentKind: 'text' };
  entry.toc = toc;
  entry.beginReading(owner as never, 2);
  entry.commitDirectoryChapter(owner as never, 2, '第三章', () => {});
  assert.equal(entry.directoryCurrentChapterIndex, 2);

  const nav = new ReaderNavigation();
  nav.show('detail');
  nav.show('reading');
  const exitActions = new ReaderExitActions(nav, {
    entry: () => entry,
    runtime: () => owner as never,
    mounting: () => 1,
    foreground: () => true,
    captureReturn: () => undefined,
    switchBlocked: () => false,
    fileOpenBlocked: () => false,
    advance: () => {},
    publish: () => {},
    bindReader: () => {},
    hydrateMangaPosition: () => {},
    refreshDetail: () => {
      // Simulate stale shelf snapshot with no saved readingPosition yet.
      entry.projectDetailDirectoryPosition(owner as never, [], () => true);
    },
    refreshShelf: () => {},
    returnToBookshelf: () => {},
    returnFromDetail: () => {},
    showDownloads: () => {},
    showRules: () => {},
    unavailableDownloads: () => {},
    prepareFileOpen: () => {},
    openShelfBook: () => {},
    resolveFileReaderTransaction: async () => {},
    fileNotice: () => {},
  });

  exitActions.completeReturn();
  await sleep(10);

  assert.equal(entry.sessionActive, false);
  assert.equal(entry.directoryCurrentChapterIndex, 2, 'returning to same book detail must not wipe currentChapterIndex to -1');
  assert.equal(entry.directoryChapterTitle, '第三章');

  const summary = resolveDetailDirectorySummary({
    toc,
    manga: false,
    currentChapterIndex: entry.directoryCurrentChapterIndex,
  });
  assert.equal(summary.readingLabel, '正在阅读');
  assert.equal(summary.readingMetaText, '第 3 / 4 章 · 50%');
  assert.equal(detailReadingActionText(entry.book, true, entry.directoryCurrentChapterIndex), '继续阅读');

  // Leaving detail completely MUST still clear directory position.
  entry.leaveDetail(owner as never);
  assert.equal(entry.directoryCurrentChapterIndex, -1);
  assert.equal(entry.directoryChapterTitle, '');
});

test('U02: progress formatting aligns bookshelf and reader, and reader footer never repeats page ordinal', () => {
  // Bookshelf & reader must agree on floor + <1% rule (no Math.round vs Math.floor drift).
  for (const [basisPoints, expected] of [[0, '0%'], [40, '<1%'], [90, '<1%'], [2290, '22%'], [9990, '99%'], [10000, '100%']] as const) {
    const shelfLabel = ShelfBookPresentation.listProgress({
      sourceId: 'local', bookId: 'b', title: '书', author: '', addedAt: 1,
      contentKind: 'text', currentChapterTitle: '第一章', readProgress: basisPoints,
    });
    const readerLabel = formatReaderPageProgress(basisPoints / 100);
    assert.equal(readerLabel, expected);
    assert.equal(readerLabel, shelfLabel);
  }

  // Reader footer must show ordinal once on the left and percentage only on the right.
  const paginationIndex = new ReadingPaginationIndex();
  const key = {
    sourceId: 'local', bookId: 'b', chapterIndex: 0,
    layoutSignature: 'sig', contentVersion: 'v1',
  };
  paginationIndex.recordChapter({
    key,
    contentScalarLength: 500,
    pageStartScalars: [0, 100, 200, 300, 400],
  });
  const state = {
    published: {
      chapterKeys: new Map([[0, key]]),
      physicalPagination: { index: paginationIndex },
      continuousProjection: new ReaderContinuousReadingProjection(),
      continuousVisibleScalar: 0,
      mounted: true,
      ready: true,
    },
    chrome: {
      pageChromeClockText: '12:00',
      pageChromeBatteryPercent: 80,
      sessionCapsuleMeasurement: undefined,
      tocEntries: [{ index: 0, title: '第一章', navigable: true }],
    },
    session: { playbackCapsuleActive: () => false },
    activeSessionCapsuleFootprint: () => ({ visible: false, width: 0, height: 0 }),
    continuousActive: () => false,
    progressAt: (_c: number, start: number, total: number) => start / total,
  };
  const controller = new ReaderPageChromeAndContinuousController(
    {
      renderState: state,
      route: {
        sourceId: () => 'local',
        bookId: () => 'b',
        chapterSelectionToken: () => 1,
        isReaderIdentityCurrent: () => true,
      },
      shared: {
        pageGeometry: {
          existingChapterKey: () => key,
          chapterKey: () => key,
        },
      },
    } as never,
    {} as never,
    {} as never,
    {} as never,
  );
  const snapshot = controller.pageChromeSnapshotFor(0, '第一章', 100, 200, { scalarCount: () => 500 } as never);
  assert.equal(snapshot.bottomStartText, formatReaderPageOrdinal(new ReaderPageOrdinal(1, 5)));
  assert.equal(snapshot.bottomStartText, '第 2 / 5 页');
  assert.equal(snapshot.bottomEndText, '20%', 'bottom-right footer must not repeat page ordinal "2/5 ·"');
});
