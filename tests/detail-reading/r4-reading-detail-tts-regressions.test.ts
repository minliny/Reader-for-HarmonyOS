import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { setImmediate as delayImmediate } from 'node:timers/promises';
import type { LocalReadingTocEntry } from '../../entry/src/main/ets/common/reading/LocalReadingFlowTypes.ts';
import type { ReadingSessionChapter } from '../../entry/src/main/ets/features/reading/application/ReadingChapterWindow.ts';
import type { ReadingGatewayRuntime } from '../../entry/src/main/ets/features/reading/application/ReadingGatewayRuntime.ts';
import type { ReaderTtsCoordinatorGateway } from '../../entry/src/main/ets/features/reading/application/ReaderTtsSessionCoordinator.ts';
import type { ReaderTtsHost, ReaderTtsHostEvent, ReaderTtsHostSpeakRequest } from '../../entry/src/main/ets/platform/contracts/ReaderTtsHostContract.ts';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
import {
  READING_COMMON_SPECIFIERS,
  READING_COMMON_SUFFIXES,
  STRICT_ARKUI_FRAME_CALLBACK_STUB,
  STRICT_ARKUI_WINDOW_METRICS_STUB,
  STRICT_BASIC_SERVICES_DEVICE_STUB,
  STRICT_CORE_NAPI_HOST_STUB,
  STRICT_EMPTY_RCP_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  createRealCoreHarmonyIndexResolver,
  createStrictOhosUtilStub,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';
import { resolveDetailDirectorySummary } from '../../entry/src/main/ets/features/reading/presentation/DetailDirectorySummaryPolicy.ts';
import { formatReaderPageProgress } from '../../entry/src/main/ets/features/reading/presentation/ReaderPageChromeModel.ts';
import { ReaderAutoPageCoordinator } from '../../entry/src/main/ets/features/reading/ui/ReaderAutoPageCoordinator.ts';

const hooks = registerStrictHarmonyHooks({
  loadEts: true,
  stripEtsDecorators: true,
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '@kit.ArkUI': `${STRICT_ARKUI_FRAME_CALLBACK_STUB}\n${STRICT_ARKUI_WINDOW_METRICS_STUB}`,
    '@kit.BasicServicesKit': STRICT_BASIC_SERVICES_DEVICE_STUB,
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    '@ohos.util': createStrictOhosUtilStub({ uuidMode: 'sequence' }),
    '@ohos.file.fs': createStrictHarmonyFsStub(),
    '@kit.RemoteCommunicationKit': STRICT_EMPTY_RCP_STUB,
    'libreader_core_napi.so': STRICT_CORE_NAPI_HOST_STUB,
    '@ohos.animator': 'export class AnimatorResult {}',
    '@ohos.curves': 'export default { initCurve: () => ({ interpolate: (x) => x }), springMotion: () => ({}) };',
    '@ohos.vibrator': 'export default { startVibration: async () => undefined };',
    './ReaderBrightnessWriter': 'export class ReaderBrightnessWriter { reset() {} }',
  },
  suffixes: {
    ...READING_COMMON_SUFFIXES,
    '/ReaderNativeAlertWindow': 'export class ReaderNativeAlertWindow { static bind() {} static destroy() {} static isPresented() { return false; } }',
    '/ReaderDocumentPickerActivity': 'export class ReaderDocumentPickerActivity { static bind() {} static setForeground() {} static destroy() {} }',
    '/ReadingEntryLifecycle': `
      const hosts = new WeakMap();
      export class ReadingEntryHost {
        constructor(owner) { this.owner = owner; this.scopeId = 0; }
        static forRuntime(owner) {
          let host = hosts.get(owner);
          if (!host) { host = new ReadingEntryHost(owner); hosts.set(owner, host); }
          return host;
        }
        replaceDirectory() {}
        deferredDirectoryProjection() { return undefined; }
        loadDirectoryPosition(sourceId, bookId, isCurrent) {
          return this.owner.__entryHost.loadDirectoryPosition(sourceId, bookId, isCurrent);
        }
        snapshot() { return { scopeId: this.scopeId }; }
      }
    `,
    '/ReaderThemeHost': 'export class ReaderThemeHost {}',
    '/ReaderAppBuildInfo': 'export function emptyReaderAppBuildInfo() { return {}; } export function readReaderAppBuildInfo() { return {}; } export function readerAppBuildCopy() { return ""; } export function readerAppBuildDisplay() { return ""; }',
    '/ReaderClipboardHost': 'export function copyReaderBuildIdentity() {}',
    '/SettingsGateway': `
      export async function awaitPendingRestoreDefaultsRecovery() {}
      export function createDefaultSettingsSnapshot() { return {}; }
      export function settingsAfterToggle(s) { return s; }
      export class SettingsGateway {}
      export class SettingsCacheCleanup {}
      export class SettingsRestoreDefaultsCursor {}
    `,
    '/SettingsRestoreDefaultsCoordinator': 'export function buildRestoreDefaultsSteps() { return []; } export function resetBookshelfAppStorageFilters() {}',
    '/ReaderMotionPolicy': 'export const READER_REDUCE_MOTION_STORAGE_KEY = "readerReduceMotion"; export const READER_SYSTEM_REDUCE_MOTION_STORAGE_KEY = "readerSystemReduceMotion";',
    '/ReaderSystemReduceMotion': 'export function watchReaderSystemReduceMotion() { return () => {}; }',
    '/ReaderActionMenuSurface': 'export class ReaderMenuActionView {}',
    '/ReaderActionIconResources': 'export function readerUiSymbol() { return ""; }',
    '/ReaderShareActions': 'export function readerCanShareOriginal() { return false; }',
  },
  resolve: createRealCoreHarmonyIndexResolver(import.meta.url),
});

const { ReaderWindowCoordinator, ReaderWindowChromeStyle } = await import(
  '../../entry/src/main/ets/app/ReaderWindowCoordinator.ts'
);

const { ReadingEntryPresentation } = await import(
  '../../entry/src/main/ets/features/reading/presentation/ReadingEntryPresentation.ets'
);

const { ReadingRenderState } = await import(
  '../../entry/src/main/ets/features/reading/ui/ReadingRenderState.ets'
);

const { ReadingSessionProgressOwner, readingSessionProgressOwner } = await import(
  '../../entry/src/main/ets/features/reading/application/ReadingSessionProgressOwner.ts'
);
const { detailReadingActionText } = await import(
  '../../entry/src/main/ets/features/reading/ui/LocalBookDetailModel.ets'
);

const { ReadingSessionGateway } = await import(
  '../../entry/src/main/ets/features/reading/application/ReadingSessionGateway.ts'
);

const { ReaderTtsSessionCoordinator } = await import(
  '../../entry/src/main/ets/features/reading/application/ReaderTtsSessionCoordinator.ts'
);

const { ReaderControlGeometryHost } = await import(
  '../../entry/src/main/ets/features/reading/ui/ReaderControlLayout.ts'
);

const { SETTINGS_TTS_HIDE_TITLE_DESCRIPTION } = await import(
  '../../entry/src/main/ets/features/settings/presentation/SettingsPresentation.ets'
);
const { flushRegisteredLibraryCaches } = await import(
  '../../entry/src/main/ets/common/ReaderLibraryActivationRegistry.ts'
);
hooks.deregister();

function makeFakeWindow() {
  const chromeWrites: Array<Record<string, string>> = [];
  return {
    chromeWrites,
    getWindowProperties: () => ({
      id: 1,
      displayId: 0,
      windowRect: { left: 0, top: 0, width: 1080, height: 2400 },
      globalDisplayRect: { left: 0, top: 0, width: 1080, height: 2400 },
      isKeepScreenOn: false,
    }),
    getPreferredOrientation: () => 0,
    setWindowLayoutFullScreen: async () => {},
    setWindowSystemBarEnable: async () => {},
    setWindowSystemBarProperties: async (props: Record<string, string>) => {
      chromeWrites.push({ ...props });
    },
    getWindowSystemBarProperties: () => chromeWrites.at(-1) ?? {},
    getWindowAvoidArea: () => ({
      visible: true,
      leftRect: { left: 0, top: 0, width: 0, height: 0 },
      topRect: { left: 0, top: 0, width: 1080, height: 108 },
      rightRect: { left: 0, top: 0, width: 0, height: 0 },
      bottomRect: { left: 0, top: 2320, width: 1080, height: 80 },
    }),
    getWindowStatus: () => 0,
    setPreferredOrientation: async () => {},
    setSpecificSystemBarEnabled: async () => {},
    setWindowKeepScreenOn: async () => {},
    on: () => {},
    off: () => {},
  };
}

function chapterEntry(index: number): LocalReadingTocEntry {
  return { index, title: `第 ${index + 1} 章`, navigable: true, downloadState: 'missing' };
}

test('U03: ReaderWindowCoordinator drops retained book-detail lease on reader activation and keeps light icons under book-removal dialog', async () => {
  const coordinator = ReaderWindowCoordinator as unknown as {
    install: (win: unknown) => Promise<boolean>;
    detach: () => void;
    setReaderChromeAllowed: (allowed: boolean) => void;
    isReaderChromeActive?: () => boolean;
    isAppOverlayChromeActive?: (token: string, leaseId: number) => boolean;
    requestReaderChrome: (style: unknown) => void;
    acquireAppOverlayChrome: (
      token: string,
      style: unknown,
      ctx?: { owner?: string; mountId?: string; accepts?: () => boolean },
    ) => { token: string; leaseId: number; isActive: () => boolean; release: () => void };
  };
  assert.equal(typeof coordinator.isReaderChromeActive, 'function', 'ReaderWindowCoordinator must expose isReaderChromeActive()');
  assert.equal(typeof coordinator.isAppOverlayChromeActive, 'function', 'ReaderWindowCoordinator must expose isAppOverlayChromeActive()');

  const prevAppStorage = (globalThis as Record<string, unknown>)['AppStorage'];
  const storageMap = new Map<string, unknown>();
  (globalThis as Record<string, unknown>)['AppStorage'] = {
    get: (k: string) => storageMap.get(k),
    setOrCreate: (k: string, v: unknown) => { storageMap.set(k, v); },
  };
  const win = makeFakeWindow();
  await coordinator.install(win as never);
  try {
    const detailLease = coordinator.acquireAppOverlayChrome(
      'book-detail:dark',
      new ReaderWindowChromeStyle('#FF0F1110', 'light', '#FFECE8E0', '', true),
      {
        owner: 'book-detail',
        mountId: 'dark',
        accepts: () => !coordinator.isReaderChromeActive!(),
      },
    );
    await delayImmediate();
    await delayImmediate();
    assert.equal(coordinator.isAppOverlayChromeActive!(detailLease.token, detailLease.leaseId), true);

    const removalLease = coordinator.acquireAppOverlayChrome(
      'book-removal:1',
      new ReaderWindowChromeStyle('#FF9A978E', 'dark', '#FF1D1B18', '', true),
      { owner: 'book-removal', mountId: '1', accepts: () => true },
    );
    await delayImmediate();
    await delayImmediate();
    assert.equal(
      win.chromeWrites.at(-1)?.statusBarContentColor,
      '#FFECE8E0',
      'book-removal dialog over dark-cover detail must preserve light status bar icons',
    );
    removalLease.release();
    await delayImmediate();

    coordinator.setReaderChromeAllowed(true);
    assert.equal(coordinator.isReaderChromeActive!(), true);
    assert.equal(
      coordinator.isAppOverlayChromeActive!(detailLease.token, detailLease.leaseId),
      false,
      'entering reading route must prune retained book-detail lease immediately',
    );
    coordinator.requestReaderChrome(
      new ReaderWindowChromeStyle('#FFF8F4EC', 'dark', '#FF2B241D', 'day', false),
    );
    await delayImmediate();
    await delayImmediate();
    assert.equal(
      win.chromeWrites.at(-1)?.statusBarContentColor,
      '#FF2B241D',
      'light novel reader status bar must use dark ink without book-detail hijack',
    );

    coordinator.setReaderChromeAllowed(false);
    assert.equal(coordinator.isReaderChromeActive!(), false);
    detailLease.release();
  } finally {
    coordinator.detach();
    if (prevAppStorage === undefined) delete (globalThis as Record<string, unknown>)['AppStorage'];
    else (globalThis as Record<string, unknown>)['AppStorage'] = prevAppStorage;
  }
});

test('U01: ReadingEntryPresentation.beginReading preserves directory position until a chapter commits or book changes', () => {
  const entry = new ReadingEntryPresentation();
  entry.book = { sourceId: 'local', sourceName: '本地', bookId: 'b1', title: 'Book', author: 'Author' };
  entry.toc = [chapterEntry(0), chapterEntry(1), chapterEntry(2), chapterEntry(3), chapterEntry(4)];
  entry.setDirectoryPosition(4, '第 5 章');
  entry.beginReading({ downloads: { setDownloadReadingProtection: () => {} } } as never, 4);
  assert.equal(entry.directoryCurrentChapterIndex, 4, 'beginReading must not wipe current chapter index before commit');
  assert.equal(entry.directoryChapterTitle, '第 5 章', 'beginReading must not wipe current chapter title before commit');
  entry.leaveDetail({ downloads: { setDownloadReadingProtection: () => {} } } as never);
  assert.equal(entry.directoryCurrentChapterIndex, -1, 'leaveDetail must still reset directory position');
});

test('U02: DetailDirectorySummaryPolicy and ReadingRenderState.controlProgress unify floor + <1% formatting', () => {
  const toc = Array.from({ length: 10 }, (_, idx) => chapterEntry(idx));

  const coreBacked = resolveDetailDirectorySummary({
    toc, manga: false, currentChapterIndex: 0, readProgress: 800,
  } as Parameters<typeof resolveDetailDirectorySummary>[0]);
  assert.equal(coreBacked.percent, 8);
  assert.equal(coreBacked.readingMetaText, '第 1 / 10 章 · 8%');

  const subOne = resolveDetailDirectorySummary({
    toc, manga: false, currentChapterIndex: 0, readProgress: 40,
  } as Parameters<typeof resolveDetailDirectorySummary>[0]);
  assert.equal(subOne.readingMetaText, '第 1 / 10 章 · <1%');

  const chapterBacked = resolveDetailDirectorySummary({
    toc, manga: false, currentChapterIndex: 0, chapterProgress: 0.8,
  } as Parameters<typeof resolveDetailDirectorySummary>[0]);
  assert.equal(chapterBacked.percent, 8);
  assert.equal(chapterBacked.readingMetaText, '第 1 / 10 章 · 8%');

  const floorCheck = resolveDetailDirectorySummary({
    toc, manga: false, currentChapterIndex: 2, readProgress: 2290,
  } as Parameters<typeof resolveDetailDirectorySummary>[0]);
  assert.equal(floorCheck.readingMetaText, '第 3 / 10 章 · 22%');
});

test('U02: ReadingEntryPresentation propagates shelf readProgress and fresh chapterProgress without stale zero masking', async () => {
  const toc = Array.from({ length: 10 }, (_, idx) => chapterEntry(idx));
  const entry = new ReadingEntryPresentation();
  entry.book = { sourceId: 'local', sourceName: '本地', bookId: 'b1', title: '测试书', author: '', contentKind: 'text' };
  entry.toc = toc;
  const staleZeroBooks = [{
    sourceId: 'local', bookId: 'b1', title: '测试书', author: '', addedAt: 1,
    currentChapterIndex: 0, readProgress: 0, readingPosition: { chapterIndex: 0, chapterOffset: 0 },
  }] as never;
  const owner = {
    downloads: { setDownloadReadingProtection() {} },
    __entryHost: {
      snapshot: () => ({ scopeId: 1 }),
      loadDirectoryPosition: async () => ({ chapterIndex: 0, chapterProgress: 0.4 }),
      bindReader() {},
    },
  };
  entry.projectDetailDirectoryPosition(owner as never, staleZeroBooks, () => true);
  await delayImmediate();
  assert.equal(entry.directoryCurrentChapterIndex, 0);
  assert.equal(entry.directoryReadProgress, -1, 'stale shelf readProgress=0 must not mask positive chapterProgress');
  assert.equal(entry.directoryChapterProgress, 0.4);
  const summary = resolveDetailDirectorySummary({
    toc, manga: false, currentChapterIndex: entry.directoryCurrentChapterIndex,
    readProgress: entry.directoryReadProgress >= 0 ? entry.directoryReadProgress : undefined,
    chapterProgress: entry.directoryChapterProgress >= 0 ? entry.directoryChapterProgress : undefined,
  });
  assert.equal(summary.readingMetaText, '第 1 / 10 章 · 4%');

  // Re-projection with stale readProgress=0 while Core read fails must keep chapterProgress=0.4 visible.
  owner.__entryHost.loadDirectoryPosition = async () => { throw new Error('offline'); };
  entry.projectDetailDirectoryPosition(owner as never, staleZeroBooks, () => true);
  assert.equal(entry.directoryReadProgress, -1, 'synchronous re-projection must not overwrite -1 with stale 0');
  await delayImmediate();
  assert.equal(entry.directoryReadProgress, -1);
  assert.equal(entry.directoryChapterProgress, 0.4);

  // Positive shelf readProgress is shown synchronously before Core resolves, superseded once Core returns fresh chapterProgress,
  // and retained when Core reports chapterProgress unavailable (-1).
  const positiveEntry = new ReadingEntryPresentation();
  positiveEntry.book = { sourceId: 'local', sourceName: '本地', bookId: 'b2', title: '测试书2', author: '', contentKind: 'text' };
  positiveEntry.toc = toc;
  const positiveOwner = {
    downloads: { setDownloadReadingProtection() {} },
    __entryHost: {
      snapshot: () => ({ scopeId: 1 }),
      loadDirectoryPosition: async () => ({ chapterIndex: 0, chapterOffset: 0, chapterProgress: 0.08 }),
      bindReader() {},
    },
  };
  positiveEntry.projectDetailDirectoryPosition(
    positiveOwner as never,
    [{
      sourceId: 'local', bookId: 'b2', title: '测试书2', author: '', addedAt: 1,
      currentChapterIndex: 0, readProgress: 800, readingPosition: { chapterIndex: 0, chapterOffset: 0 },
    }] as never,
    () => true,
  );
  assert.equal(positiveEntry.directoryReadProgress, 800, 'synchronous shelf projection must display positive readProgress before Core resolves');
  await delayImmediate();
  assert.equal(positiveEntry.directoryReadProgress, -1, 'fresh Core chapterProgress must supersede shelf readProgress even when chapterOffset matches');
  assert.equal(positiveEntry.directoryChapterProgress, 0.08);
  assert.equal(
    resolveDetailDirectorySummary({
      toc, manga: false, currentChapterIndex: positiveEntry.directoryCurrentChapterIndex,
      readProgress: positiveEntry.directoryReadProgress >= 0 ? positiveEntry.directoryReadProgress : undefined,
      chapterProgress: positiveEntry.directoryChapterProgress >= 0 ? positiveEntry.directoryChapterProgress : undefined,
    }).readingMetaText,
    '第 1 / 10 章 · <1%',
  );

  // When Core reports chapterProgress unavailable (-1), positive shelf readProgress on matching chapter is retained.
  const fallbackEntry = new ReadingEntryPresentation();
  fallbackEntry.book = { sourceId: 'local', sourceName: '本地', bookId: 'b3', title: '测试书3', author: '', contentKind: 'text' };
  fallbackEntry.toc = toc;
  const fallbackOwner = {
    downloads: { setDownloadReadingProtection() {} },
    __entryHost: {
      snapshot: () => ({ scopeId: 1 }),
      loadDirectoryPosition: async () => ({ chapterIndex: 0, chapterProgress: -1 }),
      bindReader() {},
    },
  };
  fallbackEntry.projectDetailDirectoryPosition(
    fallbackOwner as never,
    [{
      sourceId: 'local', bookId: 'b3', title: '测试书3', author: '', addedAt: 1,
      currentChapterIndex: 0, readProgress: 800,
    }] as never,
    () => true,
  );
  await delayImmediate();
  assert.equal(fallbackEntry.directoryReadProgress, 800);
  assert.equal(
    resolveDetailDirectorySummary({
      toc, manga: false, currentChapterIndex: fallbackEntry.directoryCurrentChapterIndex,
      readProgress: fallbackEntry.directoryReadProgress,
      chapterProgress: fallbackEntry.directoryChapterProgress,
    }).readingMetaText,
    '第 1 / 10 章 · 8%',
  );
});

test('U02: ReadingRenderState.controlProgress preserves fractional precision for <1% and Math.floor', () => {
  const rs = new ReadingRenderState();
  rs.chrome.tocEntries = [chapterEntry(0)];
  rs.published.currentChapter = { chapterIndex: 0 } as never;
  rs.published.currentLayoutMap = { scalarCount: () => 10_000 } as never;
  rs.published.currentPage = { startScalar: 4 } as never;
  assert.equal(formatReaderPageProgress(rs.controlProgress()), '<1%', '0.04% must format as <1% instead of flooring to 0%');
  rs.published.currentPage = { startScalar: 96 } as never;
  assert.equal(formatReaderPageProgress(rs.controlProgress()), '<1%', '0.96% must format as <1% instead of rounding to 1%');
  rs.published.currentPage = { startScalar: 2296 } as never;
  assert.equal(formatReaderPageProgress(rs.controlProgress()), '22%', '22.96% must format as 22% instead of rounding to 23%');
  rs.published.currentPage = { startScalar: 9996 } as never;
  assert.equal(formatReaderPageProgress(rs.controlProgress()), '99%', '99.96% must format as 99% instead of rounding to 100%');
});

test('S11: ReadingSessionProgressOwner retains background active intent when position.read throws Host request timeout', async () => {
  let calls = 0;
  const runtime = {
    supportsCoreCapability: () => true,
    request: async (command: string) => {
      if (command === 'reading.progress.get') {
        calls += 1;
        throw new Error('Reader-Core request timed out: 42');
      }
      throw new Error(`unexpected command ${command}`);
    },
  } as unknown as ReadingGatewayRuntime;
  const owner = new ReadingSessionProgressOwner(runtime, 'src', 'book');
  try {
    const p = owner.persistPresented(
      'Ch 1',
      { chapterIndex: 1, chapterOffset: 10, chapterProgress: 0.5 },
      { viewportWidth: 360, viewportHeight: 720, fontSize: 18, lineHeight: 28 },
    );
    owner.handoff();
    await assert.rejects(p, /Reader-Core request timed out/);
    assert.ok(calls >= 1);
    assert.ok(owner.pendingProgress() !== undefined, 'timed-out background prepare must retain active intent for retry');
  } finally {
    owner.retire();
  }
});

test('S12: ReadingSessionGateway.releaseProgressOwnerIfIdle evicts idle owner and retains busy owner', async () => {
  let rejectRead!: (err: Error) => void;
  const readPromise = new Promise<never>((_resolve, reject) => { rejectRead = reject; });
  const runtime = {
    supportsCoreCapability: () => true,
    request: async (command: string) => {
      if (command === 'reading.progress.get') {
        return readPromise;
      }
      throw new Error(`unexpected command ${command}`);
    },
  } as unknown as ReadingGatewayRuntime;

  const idleBefore = readingSessionProgressOwner(runtime, 'local', 'book-s12-idle');
  const idleGw = new ReadingSessionGateway('local', 'book-s12-idle', { kind: 'local' }, runtime);
  idleGw.releaseProgressOwnerIfIdle();
  const idleAfter = readingSessionProgressOwner(runtime, 'local', 'book-s12-idle');
  assert.notEqual(idleAfter, idleBefore, 'idle owner must be evicted from runtime registry on releaseProgressOwnerIfIdle()');
  idleAfter.retire();

  const busyBefore = readingSessionProgressOwner(runtime, 'local', 'book-s12-busy');
  const busyGw = new ReadingSessionGateway('local', 'book-s12-busy', { kind: 'local' }, runtime);
  const pending = busyBefore.persistPresented(
    'Ch 1',
    { chapterIndex: 1, chapterOffset: 5, chapterProgress: 0.25 },
    { viewportWidth: 360, viewportHeight: 720, fontSize: 18, lineHeight: 28 },
  );
  busyGw.releaseProgressOwnerIfIdle();
  const busyAfter = readingSessionProgressOwner(runtime, 'local', 'book-s12-busy');
  assert.equal(busyAfter, busyBefore, 'busy owner with pending write must be retained on releaseProgressOwnerIfIdle()');
  rejectRead(new Error('cleanup'));
  await assert.rejects(pending, /cleanup/);
  busyBefore.retire();
});

test('#04: live session A keeps saving across idle release and pre-open B slot takeover; library switch still rejects A', async () => {
  let stored = {
    chapterIndex: 0,
    chapterOffset: 0,
    chapterProgress: 0,
    updatedAt: 1,
    bodyVersion: 'b1',
    processingVersion: 'p1',
  };
  let revision = 'rev-0';
  let saveSeq = 0;
  const runtime = {
    supportsCoreCapability: (cap: string) => cap === 'reading.progress.compareAndSet.v1',
    async request(command: string, params: Record<string, unknown>) {
      if (command === 'reading.progress.get') {
        return {
          type: 'result',
          protocolVersion: 1,
          requestId: 'get',
          data: {
            found: true,
            progressRevision: revision,
            progress: { sourceId: 'local', bookId: 'book-04', ...stored, progressRevision: revision },
          },
        };
      }
      if (command === 'reading.progress.update') {
        if (params['expectedProgressRevision'] !== revision) {
          throw new Error('READING_PROGRESS_CHANGED');
        }
        saveSeq += 1;
        revision = `rev-${saveSeq}`;
        stored = {
          chapterIndex: params['chapterIndex'] as number,
          chapterOffset: params['chapterOffset'] as number,
          chapterProgress: params['chapterProgress'] as number,
          updatedAt: 1 + saveSeq,
          bodyVersion: 'b1',
          processingVersion: 'p1',
        };
        return {
          type: 'result',
          protocolVersion: 1,
          requestId: `save-${saveSeq}`,
          data: {
            stored: true,
            sourceId: 'local',
            bookId: 'book-04',
            ...stored,
            progressRevision: revision,
            locationRevision: `loc-${saveSeq}`,
            operationId: params['operationId'],
          },
        };
      }
      throw new Error(`unexpected command ${command}`);
    },
  } as unknown as ReadingGatewayRuntime;

  const layout = { viewportWidth: 360, viewportHeight: 720, fontScale: 1, lineHeight: 28 };
  // A opens and becomes idle/unregistered.
  const gwA = new ReadingSessionGateway('local', 'book-04', { kind: 'local' }, runtime);
  gwA.releaseProgressOwnerIfIdle();

  // B pre-opens the same book and takes the registry slot.
  const gwB = new ReadingSessionGateway('local', 'book-04', { kind: 'local' }, runtime);
  assert.ok(gwB);

  // Live A saves progress -> must succeed without retiring permanently.
  const firstSaved = await gwA.persistPresentedProgress(
    'book-04',
    'Ch 1',
    { chapterIndex: 1, chapterOffset: 100, chapterProgress: 0.25, bodyVersion: 'b1', processingVersion: 'p1' },
    layout,
  );
  assert.equal(firstSaved.chapterIndex, 1);
  assert.equal(firstSaved.chapterOffset, 100);

  // B cancels and releases.
  gwB.releaseProgressOwnerIfIdle();

  // Live A saves progress again -> must succeed and re-read matches latest position.
  const secondSaved = await gwA.persistPresentedProgress(
    'book-04',
    'Ch 2',
    { chapterIndex: 2, chapterOffset: 240, chapterProgress: 0.6, bodyVersion: 'b1', processingVersion: 'p1' },
    layout,
  );
  assert.equal(secondSaved.chapterIndex, 2);
  assert.equal(secondSaved.chapterOffset, 240);

  const reread = await gwA.loadProgress('book-04', () => true);
  assert.equal(reread.kind, 'restored');
  if (reread.kind === 'restored') {
    assert.equal(reread.progress.chapterIndex, 2);
    assert.equal(reread.progress.chapterOffset, 240);
  }

  // Library switch must still strictly reject old session A.
  flushRegisteredLibraryCaches(undefined, runtime);
  await assert.rejects(
    () => gwA.persistPresentedProgress(
      'book-04',
      'Ch 3',
      { chapterIndex: 3, chapterOffset: 10, chapterProgress: 0.1, bodyVersion: 'b1', processingVersion: 'p1' },
      layout,
    ),
    /READING_PRESENTED_PROGRESS_INVALIDATED/,
  );
});

test('Group 5: ReaderAutoPageCoordinator.endAtBookEnd stops running session', () => {
  const auto = new ReaderAutoPageCoordinator({
    now: () => 0,
    schedule: () => 1,
    cancel: () => {},
    active: () => true,
    ready: () => true,
    canResumeTurn: () => true,
    turn: () => ({ kind: 'started' }),
    changed: () => {},
  }) as ReaderAutoPageCoordinator & { endAtBookEnd?: () => void };
  auto.start();
  assert.equal(typeof auto.endAtBookEnd, 'function', 'ReaderAutoPageCoordinator must expose endAtBookEnd()');
  auto.endAtBookEnd!();
  assert.equal(auto.snapshot().status, 'stopped');
});

test('Group 5: ReaderTtsSessionCoordinator pauses and resumes sleep timer remaining time without burning launch wait or dropping expiry', async () => {
  const plan = { slices: [{ index: 0, text: '第一句', charStart: 0, charEnd: 3 }] };
  let queue = { state: 'playing', currentSliceIndex: 0, totalSlices: 1, consecutiveFailures: 0, failureLimit: 3, drainBehavior: 'stop' };
  const gw = {
    getConfig: async () => ({ engine: 'system' }),
    slice: async () => plan,
    play: async () => { queue = { ...queue, state: 'playing' }; return queue; },
    pause: async () => { queue = { ...queue, state: 'paused' }; return queue; },
    resume: async () => { queue = { ...queue, state: 'playing' }; return queue; },
    stop: async () => { queue = { ...queue, state: 'stopped' }; return queue; },
    previous: async () => queue,
    seek: async () => queue,
    skip: async () => queue,
    setRate: async () => queue,
    chapterPlan: async () => ({ next: undefined, drainBehavior: 'stop' }),
    reportCallback: async () => ({ callbackDisposition: 'applied', failureAction: 'stop', snapshot: queue }),
  } as unknown as ReaderTtsCoordinatorGateway;
  let listener: ((event: ReaderTtsHostEvent) => void) | undefined;
  const host = {
    setEventListener: (l: (event: ReaderTtsHostEvent) => void) => { listener = l; },
    clearEventListener: () => { listener = undefined; },
    isAvailable: async () => true,
    probe: async () => ({ available: true }),
    selectEngine: async () => true,
    activateAudioSession: async () => {},
    deactivateAudioSession: async () => {},
    speak: async (req: ReaderTtsHostSpeakRequest) => { listener?.({ type: 'start', requestId: req.requestId }); },
    stop: async () => {},
    publishPlaybackState: () => {},
  } as unknown as ReaderTtsHost;

  let releaseLaunchMotion: (() => void) | undefined;
  let launchMotionGate: Promise<void> | undefined;
  const tts = new ReaderTtsSessionCoordinator(gw, host, undefined, undefined, undefined, {
    waitForLaunchMotion: async () => {
      if (launchMotionGate !== undefined) await launchMotionGate;
    },
  });
  try {
    await tts.start({
      chapter: { sourceId: 'local', bookId: 'b1', chapterIndex: 0, chapterTitle: 'Ch 1' } as ReadingSessionChapter,
      content: '第一句',
      contentVersion: 'v1',
      scalarPosition: 0,
      timerDurationMs: 10_000,
    });
    await tts.whenSettled();
    assert.ok(tts.getState().timerDeadlineMs !== undefined);
    await new Promise<void>(resolve => setTimeout(resolve, 120));
    await tts.pause();
    await tts.whenSettled();
    const pausedState = tts.getState() as { timerDeadlineMs?: number; timerPaused?: boolean; timerRemainingMs?: number };
    assert.equal(pausedState.timerPaused, true, 'pausing TTS must pause sleep timer');
    assert.equal(pausedState.timerDeadlineMs, undefined, 'paused TTS must clear active timerDeadlineMs');
    const pausedRemaining = pausedState.timerRemainingMs ?? 0;
    assert.ok(pausedRemaining > 0 && pausedRemaining < 9_950, `expected reduced remaining ms, got ${pausedRemaining}`);
    await new Promise<void>(resolve => setTimeout(resolve, 120));
    assert.equal(
      (tts.getState() as { timerRemainingMs?: number }).timerRemainingMs,
      pausedRemaining,
      'paused remaining time must stay frozen',
    );

    launchMotionGate = new Promise<void>(resolve => { releaseLaunchMotion = resolve; });
    const resumePromise = tts.resume();
    await new Promise<void>(resolve => setTimeout(resolve, 40));
    assert.equal(
      tts.getState().timerDeadlineMs,
      undefined,
      'sleep timer must not resume while still waiting for launch motion in preparing state',
    );
    const beforeArmMs = Date.now();
    releaseLaunchMotion?.();
    await resumePromise;
    await tts.whenSettled();
    const resumedState = tts.getState() as { timerDeadlineMs?: number; timerPaused?: boolean };
    assert.equal(resumedState.timerPaused, false, 'resuming TTS must resume sleep timer');
    assert.ok(resumedState.timerDeadlineMs !== undefined, 'resuming TTS must re-arm timerDeadlineMs');
    const resumedBudget = resumedState.timerDeadlineMs! - beforeArmMs;
    assert.ok(
      resumedBudget <= pausedRemaining + 120,
      `resumed timer must keep paused remaining (${pausedRemaining}ms), not reset to 10000ms (got ${resumedBudget}ms)`,
    );
  } finally {
    releaseLaunchMotion?.();
    await tts.dispose();
  }

  // Expired timer at pause time must call stop('timer') instead of silently clearing.
  const origDateNow = Date.now;
  let fakeNow = 1_000_000;
  Date.now = () => fakeNow;
  const expiringTts = new ReaderTtsSessionCoordinator(gw, host);
  try {
    await expiringTts.start({
      chapter: { sourceId: 'local', bookId: 'b1', chapterIndex: 0, chapterTitle: 'Ch 1' } as ReadingSessionChapter,
      content: '第一句',
      contentVersion: 'v1',
      scalarPosition: 0,
      timerDurationMs: 5_000,
    });
    await expiringTts.whenSettled();
    fakeNow = 1_006_000;
    await expiringTts.pause();
    await expiringTts.whenSettled();
    assert.equal(expiringTts.getState().stopReason, 'timer', 'expired sleep timer at pause must stop with reason timer');
    assert.equal(expiringTts.getState().timerDeadlineMs, undefined);
  } finally {
    Date.now = origDateNow;
    await expiringTts.dispose();
  }
});

test('U13: SETTINGS_TTS_HIDE_TITLE_DESCRIPTION matches actual AVSession fields', () => {
  assert.doesNotMatch(SETTINGS_TTS_HIDE_TITLE_DESCRIPTION, /播放进度/);
  assert.match(SETTINGS_TTS_HIDE_TITLE_DESCRIPTION, /播放状态/);
});

test('Group 6: ReaderControlGeometryHost.onBackdropTouch accepts pure TS touch input without ArkUI TouchEvent', () => {
  let dismissed = 0;
  let now = 100;
  const geometry = new ReaderControlGeometryHost(
    {
      controlInputEnabled: () => true,
      motionSession: () => ({
        location: { level: 'home', module: 'directory', directoryTab: 'directory', form: 'quick' },
        transition: undefined,
        heldPointerId: -1,
        closeRevision: 0,
      }),
      nowMs: () => now,
    } as never,
    {} as never,
    {
      dismissFromBackdrop: () => { dismissed += 1; },
    } as never,
  );
  geometry.acceptBackdropRegions([{ x: 0, y: 500, width: 360, height: 200, radius: 16 }], true);
  geometry.onBackdropTouch({
    kind: 'down',
    pointers: [{ id: 1, windowX: 120, windowY: 200 }],
  } as never);
  now = 180;
  geometry.onBackdropTouch({
    kind: 'up',
    pointers: [{ id: 1, windowX: 120, windowY: 200 }],
  } as never);
  assert.equal(dismissed, 1, 'pure TS backdrop tap outside excluded rects must dismiss control panel');
});

test('F2-U02/U01: publishCommittedChapter preserves same-chapter progress, stale positive shelf readProgress never masks fresh chapterProgress, and retained detail re-projects on return', async () => {
  const toc = Array.from({ length: 10 }, (_, idx) => chapterEntry(idx));
  const owner = {
    downloads: { setDownloadReadingProtection() {} },
    __entryHost: {
      snapshot: () => ({ scopeId: 1 }),
      loadDirectoryPosition: async () => ({ chapterIndex: 0, chapterProgress: 0.8 }),
      bindReader() {},
    },
  };

  // (a) 10-chapter book, chapter 1 at 80% -> enter reading & commit same chapter -> must stay at 8% + 继续阅读 (never 0%).
  const entryA = new ReadingEntryPresentation();
  entryA.book = { sourceId: 'local', sourceName: '本地', bookId: 'f2-a', title: '书A', author: '', contentKind: 'text' };
  entryA.toc = toc;
  entryA.setDirectoryPosition(0, '第 1 章', -1, 0.8);
  entryA.beginReading(owner as never, 0);
  entryA.commitDirectoryChapter(owner as never, 0, '第 1 章', () => {});
  assert.equal(entryA.directoryChapterProgress, 0.8, 'committing same chapter must not wipe directoryChapterProgress to -1');
  entryA.finishReading(owner as never);
  const summaryA = resolveDetailDirectorySummary({
    toc, manga: false, currentChapterIndex: entryA.directoryCurrentChapterIndex,
    readProgress: entryA.directoryReadProgress >= 0 ? entryA.directoryReadProgress : undefined,
    chapterProgress: entryA.directoryChapterProgress >= 0 ? entryA.directoryChapterProgress : undefined,
  });
  assert.equal(summaryA.readingMetaText, '第 1 / 10 章 · 8%');
  assert.equal(detailReadingActionText(entryA.book, true, entryA.directoryCurrentChapterIndex), '继续阅读');

  // Switching to a different chapter must still clear the previous chapter's intra-chapter progress.
  entryA.beginReading(owner as never, 1);
  entryA.commitDirectoryChapter(owner as never, 1, '第 2 章', () => {});
  assert.equal(entryA.directoryCurrentChapterIndex, 1);
  assert.equal(entryA.directoryChapterProgress, -1, 'committing a different chapter must not carry over previous chapter progress');
  assert.equal(entryA.directoryReadProgress, -1, 'committing a different chapter must not carry over previous whole-book progress');

  // (b) Chapter 2 at 18% -> enter reading & commit same chapter -> exit back to retained detail -> stays 18% (never 10%).
  const entryB = new ReadingEntryPresentation();
  entryB.book = { sourceId: 'local', sourceName: '本地', bookId: 'f2-b', title: '书B', author: '', contentKind: 'text' };
  entryB.toc = toc;
  entryB.setDirectoryPosition(1, '第 2 章', 1800, 0.8);
  entryB.beginReading(owner as never, 1);
  entryB.commitDirectoryChapter(owner as never, 1, '第 2 章', () => {});
  assert.equal(entryB.directoryReadProgress, 1800, 'committing same chapter must preserve whole-book readProgress');
  assert.equal(entryB.directoryChapterProgress, 0.8, 'committing same chapter must preserve chapterProgress');
  entryB.finishReading(owner as never);
  const summaryB = resolveDetailDirectorySummary({
    toc, manga: false, currentChapterIndex: entryB.directoryCurrentChapterIndex,
    readProgress: entryB.directoryReadProgress >= 0 ? entryB.directoryReadProgress : undefined,
    chapterProgress: entryB.directoryChapterProgress >= 0 ? entryB.directoryChapterProgress : undefined,
  });
  assert.equal(summaryB.readingMetaText, '第 2 / 10 章 · 18%');

  // (c) Stale shelf readProgress=500 (5%) on same chapter must NOT mask fresh loadDirectoryPosition() chapterProgress=0.80 (8%),
  // including when BOTH shelf and Core report chapterOffset === 0.
  const entryC = new ReadingEntryPresentation();
  entryC.book = { sourceId: 'local', sourceName: '本地', bookId: 'f2-c', title: '书C', author: '', contentKind: 'text' };
  entryC.toc = toc;
  const staleFivePercentBooks = [{
    sourceId: 'local', bookId: 'f2-c', title: '书C', author: '', addedAt: 1,
    currentChapterIndex: 0, readProgress: 500, readingPosition: { chapterIndex: 0, chapterOffset: 5000 },
  }] as never;
  entryC.projectDetailDirectoryPosition(owner as never, staleFivePercentBooks, () => true);
  await delayImmediate();
  assert.equal(entryC.directoryCurrentChapterIndex, 0);
  assert.equal(entryC.directoryReadProgress, -1, 'stale shelf readProgress=500 must not mask fresh chapterProgress=0.80');
  assert.equal(entryC.directoryChapterProgress, 0.8);
  assert.equal(
    resolveDetailDirectorySummary({
      toc, manga: false, currentChapterIndex: entryC.directoryCurrentChapterIndex,
      readProgress: entryC.directoryReadProgress >= 0 ? entryC.directoryReadProgress : undefined,
      chapterProgress: entryC.directoryChapterProgress >= 0 ? entryC.directoryChapterProgress : undefined,
    }).readingMetaText,
    '第 1 / 10 章 · 8%',
  );

  // Also when BOTH shelf and Core have chapterOffset === 0 (reflow/stale-zero case from Spec review #1).
  const entryCZero = new ReadingEntryPresentation();
  entryCZero.book = { sourceId: 'local', sourceName: '本地', bookId: 'f2-c0', title: '书C0', author: '', contentKind: 'text' };
  entryCZero.toc = toc;
  const ownerZeroOffset = {
    downloads: { setDownloadReadingProtection() {} },
    __entryHost: {
      snapshot: () => ({ scopeId: 1 }),
      loadDirectoryPosition: async () => ({ chapterIndex: 0, chapterOffset: 0, chapterProgress: 0.8 }),
      bindReader() {},
    },
  };
  entryCZero.projectDetailDirectoryPosition(ownerZeroOffset as never, [{
    sourceId: 'local', bookId: 'f2-c0', title: '书C0', author: '', addedAt: 1,
    currentChapterIndex: 0, readProgress: 500, readingPosition: { chapterIndex: 0, chapterOffset: 0 },
  }] as never, () => true);
  await delayImmediate();
  assert.equal(entryCZero.directoryReadProgress, -1, 'same chapterOffset=0 must NOT allow stale readProgress=500 to mask fresh chapterProgress=0.80');
  assert.equal(entryCZero.directoryChapterProgress, 0.8);
  assert.equal(
    resolveDetailDirectorySummary({
      toc, manga: false, currentChapterIndex: entryCZero.directoryCurrentChapterIndex,
      readProgress: entryCZero.directoryReadProgress >= 0 ? entryCZero.directoryReadProgress : undefined,
      chapterProgress: entryCZero.directoryChapterProgress >= 0 ? entryCZero.directoryChapterProgress : undefined,
    }).readingMetaText,
    '第 1 / 10 章 · 8%',
  );

  // Also with mismatched chapterOffset returned from Core.
  const entryC2 = new ReadingEntryPresentation();
  entryC2.book = { sourceId: 'local', sourceName: '本地', bookId: 'f2-c2', title: '书C2', author: '', contentKind: 'text' };
  entryC2.toc = toc;
  const ownerOffsetMismatch = {
    downloads: { setDownloadReadingProtection() {} },
    __entryHost: {
      snapshot: () => ({ scopeId: 1 }),
      loadDirectoryPosition: async () => ({ chapterIndex: 0, chapterOffset: 8000, chapterProgress: 0.8 }),
      bindReader() {},
    },
  };
  entryC2.projectDetailDirectoryPosition(ownerOffsetMismatch as never, [{
    sourceId: 'local', bookId: 'f2-c2', title: '书C2', author: '', addedAt: 1,
    currentChapterIndex: 0, readProgress: 500, readingPosition: { chapterIndex: 0, chapterOffset: 5000 },
  }] as never, () => true);
  await delayImmediate();
  assert.equal(entryC2.directoryReadProgress, -1, 'mismatched chapterOffset must drop stale readProgress=500');
  assert.equal(entryC2.directoryChapterProgress, 0.8);

  // Unified savedChapterIndex fallback when readingPosition is absent and Core chapterProgress is unavailable (-1).
  const entryC3 = new ReadingEntryPresentation();
  entryC3.book = { sourceId: 'local', sourceName: '本地', bookId: 'f2-c3', title: '书C3', author: '', contentKind: 'text' };
  entryC3.toc = toc;
  const ownerUnavailableProgress = {
    downloads: { setDownloadReadingProtection() {} },
    __entryHost: {
      snapshot: () => ({ scopeId: 1 }),
      loadDirectoryPosition: async () => ({ chapterIndex: 1, chapterProgress: -1 }),
      bindReader() {},
    },
  };
  entryC3.projectDetailDirectoryPosition(ownerUnavailableProgress as never, [{
    sourceId: 'local', bookId: 'f2-c3', title: '书C3', author: '', addedAt: 1,
    currentChapterIndex: 1, readProgress: 1800,
  }] as never, () => true);
  await delayImmediate();
  assert.equal(entryC3.directoryReadProgress, 1800, 'currentChapterIndex fallback must unify with readingPosition?.chapterIndex');

  // Verify BookshelfDetailScene re-projects on return even when sourceBook identity did not change (U01/U02).
  const bookshelfSource = await readFile(
    new URL('../../entry/src/main/ets/features/bookshelf/ui/BookshelfScene.ets', import.meta.url),
    'utf8',
  );
  assert.match(bookshelfSource, /private wasDetailActive:\s*boolean\s*=\s*false/);
  assert.match(bookshelfSource, /const projectChapter\s*=\s*this\.sourceBook === undefined \|\| bookIdentity\(this\.sourceBook\) !== key \|\| !this\.wasDetailActive;/);
});

test('F2-U03/M11: detailIsTopRoute gates book-detail lease across pushed routes, Index updates route before pruning, and wide settings tab returns home', async () => {
  const coordinator = ReaderWindowCoordinator as unknown as {
    install: (win: unknown) => Promise<boolean>;
    detach: () => void;
    setDetailChromeAllowed?: (allowed: boolean) => void;
    isDetailChromeAllowed?: () => boolean;
    pruneStaleAppOverlayChrome: () => void;
    isAppOverlayChromeActive: (token: string, leaseId: number) => boolean;
    acquireAppOverlayChrome: (
      token: string,
      style: unknown,
      ctx?: { owner?: string; mountId?: string; accepts?: () => boolean },
    ) => { token: string; leaseId: number; isActive: () => boolean; release: () => void };
  };
  assert.equal(typeof coordinator.setDetailChromeAllowed, 'function', 'ReaderWindowCoordinator must expose setDetailChromeAllowed()');
  assert.equal(typeof coordinator.isDetailChromeAllowed, 'function', 'ReaderWindowCoordinator must expose isDetailChromeAllowed()');

  const prevAppStorage = (globalThis as Record<string, unknown>)['AppStorage'];
  const storageMap = new Map<string, unknown>();
  (globalThis as Record<string, unknown>)['AppStorage'] = {
    get: (k: string) => storageMap.get(k),
    setOrCreate: (k: string, v: unknown) => { storageMap.set(k, v); },
  };
  const win = makeFakeWindow();
  await coordinator.install(win as never);
  try {
    assert.equal(
      coordinator.isDetailChromeAllowed!(),
      false,
      'detailChromeAllowed must fail closed (false) on install until route === "detail" is published',
    );
    coordinator.setDetailChromeAllowed!(true);
    const detailLease = coordinator.acquireAppOverlayChrome(
      'book-detail:dark-pushed',
      new ReaderWindowChromeStyle('#FF0F1110', 'light', '#FFECE8E0', '', true),
      {
        owner: 'book-detail',
        mountId: 'dark-pushed',
        accepts: () => coordinator.isDetailChromeAllowed!(),
      },
    );
    await delayImmediate();
    assert.equal(coordinator.isAppOverlayChromeActive(detailLease.token, detailLease.leaseId), true);

    // SourceSwitchPanel over dark-cover detail (still route === 'detail'): light icons stay readable.
    const switchSheetLease = coordinator.acquireAppOverlayChrome(
      'bottom-sheet:source-switch',
      new ReaderWindowChromeStyle('#80000000', 'dark', '#FF1D1B18', '', true),
      { owner: 'bottom-sheet', mountId: 'source-switch', accepts: () => true },
    );
    await delayImmediate();
    await delayImmediate();
    assert.equal(
      win.chromeWrites.at(-1)?.statusBarContentColor,
      '#FFECE8E0',
      'SourceSwitchPanel over dark-cover detail (still route === "detail") must preserve light status bar icons',
    );
    switchSheetLease.release();
    await delayImmediate();

    // Push downloads route -> detail lease must be pruned synchronously and status bar restored to app dark ink.
    coordinator.setDetailChromeAllowed!(false);
    coordinator.pruneStaleAppOverlayChrome();
    await delayImmediate();
    await delayImmediate();
    assert.equal(
      coordinator.isAppOverlayChromeActive(detailLease.token, detailLease.leaseId),
      false,
      'pushing downloads route must release book-detail status-bar lease immediately',
    );
    assert.ok(
      win.chromeWrites.length > 0 && win.chromeWrites.at(-1)?.statusBarContentColor !== '#FFECE8E0',
      'pruning book-detail lease on downloads route must restore app dark status bar ink',
    );
    assert.equal(coordinator.isDetailChromeAllowed!(), false);
    detailLease.release();
  } finally {
    coordinator.detach();
    assert.equal(coordinator.isDetailChromeAllowed!(), false, 'detach must reset detailChromeAllowed to false');
    if (prevAppStorage === undefined) delete (globalThis as Record<string, unknown>)['AppStorage'];
    else (globalThis as Record<string, unknown>)['AppStorage'] = prevAppStorage;
  }

  const indexSource = await readFile(
    new URL('../../entry/src/main/ets/pages/Index.ets', import.meta.url),
    'utf8',
  );
  const routeAssignIdx = indexSource.indexOf('this.route = snapshot.route;');
  const syncAllowedIdx = indexSource.indexOf("ReaderWindowCoordinator.setDetailChromeAllowed(snapshot.route === 'detail', this.mountedWindowId);", routeAssignIdx);
  const pruneIdx = indexSource.indexOf('ReaderWindowCoordinator.pruneStaleAppOverlayChrome();', routeAssignIdx);
  assert.ok(routeAssignIdx >= 0 && syncAllowedIdx > routeAssignIdx && pruneIdx > syncAllowedIdx,
    'Index.ets must assign this.route, unconditionally sync setDetailChromeAllowed, then pruneStaleAppOverlayChrome()');
  // Ensure setDetailChromeAllowed is not nested inside if (routeChanged) { ... } immediately after this.route = snapshot.route;
  assert.match(
    indexSource.slice(routeAssignIdx, pruneIdx + 60),
    /this\.route = snapshot\.route;\s*ReaderWindowCoordinator\.setDetailChromeAllowed\(snapshot\.route === 'detail', this\.mountedWindowId\);\s*if \(routeChanged\) \{\s*ReaderWindowCoordinator\.pruneStaleAppOverlayChrome\(\);/,
  );
  assert.match(
    indexSource,
    /this\.route !== 'settings'\s*\|\|\s*this\.settingsChildDestinationIdentity\.length > 0\s*\|\|\s*\(this\.settingsSection !== 'general'\s*&&\s*this\.settingsSection !== 'home'\)/,
    'wide settings bottom tab must return to general from backup/about/child destination',
  );
});
