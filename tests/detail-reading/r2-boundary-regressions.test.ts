import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  READING_COMMON_SPECIFIERS,
  READING_COMMON_SUFFIXES,
  STRICT_HILOG_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const WORKTREE_ROOT = new URL('../../', import.meta.url);
const readSource = (relPath: string): string => readFileSync(new URL(relPath, WORKTREE_ROOT), 'utf8');

const storage = new Map<string, unknown>();
(globalThis as Record<string, unknown>)['AppStorage'] = {
  get: (key: string) => storage.get(key),
  setOrCreate: (key: string, value: unknown) => { storage.set(key, value); },
  has: (key: string) => storage.has(key),
};

const hooks = registerStrictHarmonyHooks({
  loadEts: true,
  stripEtsDecorators: true,
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    '@ohos.hilog': STRICT_HILOG_STUB,
  },
  suffixes: {
    ...READING_COMMON_SUFFIXES,
    '/ReaderRuntimeIdentity': `
      export function getCurrentRuntimeOwner() { return undefined; }
      export function isCurrentRuntimeOwner(r) { return r?._alive !== false; }
    `,
    '/ReaderForegroundWork': `
      export function readerForegroundWork() {
        return { onClose: () => {}, isForeground: () => true, waitForForeground: async () => true };
      }
    `,
    '/ReadingOfflineGateway': `
      export class ReadingOfflineGateway {
        constructor(_runtime) {}
        async loadTextPrefetchAvailability() { return { cached: new Set(), reserved: new Set() }; }
        async prefetchTextChapter() { throw new Error('unused'); }
        deepPrefetchFailure() { return 'error'; }
        async prefetchWindow() { throw new Error('unused'); }
      }
    `,
    '/ReadingPositionGateway': `
      export class ReadingPositionGateway {
        constructor(_runtime) {}
        async read() { return { kind: 'none' }; }
      }
    `,
    '/ReadingSessionGateway': `
      export class ReadingSessionGateway {
        static async acquireRemoteSession() { throw new Error('unused'); }
      }
    `,
  },
});

const { ReaderSettingsJourney } = await import('../../entry/src/main/ets/app/composition/ReaderSettingsJourney.ets');
const { ReaderNavigation } = await import('../../entry/src/main/ets/app/navigation/ReaderNavigation.ts');
const { ReaderDirectoryHost } = await import('../../entry/src/main/ets/features/reading/application/ReaderDirectoryHost.ts');
const {
  ReaderTransientFeedback,
  invokeReaderTransientAction,
  readReaderTransientToastForWindow,
  registerReaderTransientHost,
  unregisterReaderTransientHost,
} = await import('../../entry/src/main/ets/ui/feedback/ReaderTransientFeedback.ts');
const { ReadingPrefetchHost } = await import('../../entry/src/main/ets/features/reading/application/ReadingPrefetchHost.ts');

hooks.deregister();

test('R2 II.1: control-bar rules management button dispatches through component wiring and preserves active reading session', () => {
  const moduleContentSrc = readSource('entry/src/main/ets/features/reading/ui/ReaderControlPanelModuleContent.ets');
  const dirHostSrc = readSource('entry/src/main/ets/features/reading/ui/ReaderControlDirectoryHost.ets');
  const experienceSrc = readSource('entry/src/main/ets/features/reading/ui/LocalReadingExperience.ets');
  const shellSrc = readSource('entry/src/main/ets/features/reading/ui/ReaderShell.ets');
  const retainedSrc = readSource('entry/src/main/ets/app/composition/RetainedReaderScene.ets');
  const bindingsSrc = readSource('entry/src/main/ets/app/composition/AppRouteJourneyBindings.ets');

  assert.match(moduleContentSrc, /onOpenRulesManagement:\s*\(\):\s*void\s*=>\s*\{\s*\$\$\.scene\.dispatch\(\{\s*kind:\s*'openRulesManagement'\s*\}\);/);
  assert.match(dirHostSrc, /case 'openRulesManagement':\s*route\.onOpenRulesManagement\?\.\(\);/);
  assert.match(experienceSrc, /case 'openRulesManagement':\s*this\.onOpenRulesManagement\(\);/);
  assert.match(shellSrc, /onOpenRulesManagement:\s*\(\):\s*void\s*=>\s*\{\s*if \(this\.acceptsTextInput\(_identity\)\) this\.onOpenRulesManagement\(\);/);
  assert.match(retainedSrc, /onOpenRulesManagement:\s*this\.ports\.openRulesManagement/);
  assert.match(bindingsSrc, /openRulesManagement:\s*\(\):\s*void\s*=>\s*this\.settingsNavigation\.presentRulesFromReader\(\)/);

  const nav = new ReaderNavigation();
  nav.show('reading');
  const advanceCalls: Array<[boolean | undefined, boolean | undefined]> = [];
  let endReadingCalls = 0;
  const reading = {
    sessionActive: true,
    bookmarkWriteEnabled: true,
    book: { sourceId: 'local', sourceName: '本地', bookId: 'b1', title: 'Book', author: '' },
    endReading: () => { endReadingCalls += 1; },
  };
  const journey = new ReaderSettingsJourney(nav, {
    scope: () => ({ owner: {} as never, instance: 1, mounting: 1, retired: false, inputAllowed: true }),
    ownsRuntime: () => true,
    settings: () => ({ open: () => {} } as never),
    rules: () => ({ open: () => {} } as never),
    reading: () => reading as never,
    readingActions: () => ({ openReading: () => true } as never),
    advance: (publish?: boolean, preserveActiveReading?: boolean) => {
      advanceCalls.push([publish, preserveActiveReading]);
    },
    publish: () => {},
    showBookshelf: () => {},
  });

  journey.presentRulesFromReader();
  assert.deepEqual(advanceCalls, [[false, true]], 'reader origin must pass preserveActiveReading = true');
  assert.equal(endReadingCalls, 0, 'reader origin must never end reading session');
  assert.equal(reading.sessionActive, true);
  assert.equal(reading.bookmarkWriteEnabled, true);
  assert.equal(nav.snapshot().route, 'rulesManagement');

  journey.returnFromRulesManagement();
  assert.equal(nav.snapshot().route, 'reading');
  assert.equal(reading.sessionActive, true);
  assert.equal(reading.bookmarkWriteEnabled, true);
});

test('R2 #05: bookmark initial admission read failure fails closed and recovers after successful retry', async () => {
  let failAdmission = true;
  let createCalls = 0;
  const failedErrors: Error[] = [];
  const book = { sourceId: 'local', sourceName: '本地', bookId: 'b-bm', title: 'BM', author: 'A' };
  const entries = [{ index: 0, title: 'Ch1', navigable: true, bookmarks: [] }];
  const binding = {
    book,
    current: () => true,
    currentEntries: () => entries,
    emitEntries: () => {},
    failed: (err: Error) => { failedErrors.push(err); },
  };
  const host = new ReaderDirectoryHost({
    ownsRuntime: () => true,
    gateway: {
      bookmarkAuthorityAvailable: () => true,
      pendingBookmarkOperation: async () => {
        if (failAdmission) throw new Error('admission read failed');
        return undefined;
      },
      loadBookmarkProjection: async () => entries,
      createChapterStartBookmark: async () => { createCalls += 1; },
    } as never,
  });

  await host.load(binding);
  assert.equal(failedErrors.length, 1);
  assert.match(failedErrors[0].message, /admission read failed/);
  assert.equal(host.bookmarkWriteEnabled(), false, 'must fail closed when initial admission read throws');

  await host.createChapterStart(0, binding);
  assert.equal(createCalls, 0, 'write must be refused while bookmarkAdmissionUnknown is true');

  failAdmission = false;
  await host.load(binding);
  assert.equal(host.bookmarkWriteEnabled(), true, 'must recover write admission after successful read');
});

test('R2 #07: missing windowId cannot cross windows and window B error never blocks/overwrites window A undo toast', () => {
  storage.set('readerAppForeground', true);
  const hostA = registerReaderTransientHost(10, 101);
  const hostB = registerReaderTransientHost(20, 202);
  const fbA = new ReaderTransientFeedback();
  const fbB = new ReaderTransientFeedback();
  const fbMissing = new ReaderTransientFeedback();

  try {
    let undoCount = 0;
    const shownA = fbA.show(() => ({ getWindowId: () => 101 }), {
      message: '已删除',
      action: { label: '撤销', onAction: () => { undoCount += 1; } },
      key: 'a-undo',
    }, () => true);
    assert.equal(shownA, true);

    const toastA = readReaderTransientToastForWindow(101);
    assert.equal(toastA.visible, true);

    // Window B publishes an error toast while window A's undo toast is active.
    const shownB = fbB.show(() => ({ getWindowId: () => 202 }), {
      message: '窗口B错误',
      tone: 'error',
      key: 'b-error',
    }, () => true);
    assert.equal(shownB, true);
    assert.equal(readReaderTransientToastForWindow(202).visible, true);
    assert.equal(readReaderTransientToastForWindow(202).message, '窗口B错误');

    // Window A's undo toast remains visible and clickable strictly once.
    assert.equal(readReaderTransientToastForWindow(101).visible, true);
    assert.equal(invokeReaderTransientAction(toastA.generation, hostB), false, 'window B must not invoke window A undo');
    assert.equal(invokeReaderTransientAction(toastA.generation, hostA), true);
    assert.equal(invokeReaderTransientAction(toastA.generation, hostA), false);
    assert.equal(undoCount, 1);

    // Missing windowId (getWindowId throws) must never be acted on by named host B.
    let missingUndo = 0;
    const shownMissing = fbMissing.show(() => ({
      getWindowId: () => { throw new Error('detached context'); },
    }), {
      message: '无窗号',
      action: { label: '撤销', onAction: () => { missingUndo += 1; } },
      key: 'missing-undo',
    }, () => true);
    assert.equal(shownMissing, true);
    const toastMissing = readReaderTransientToastForWindow(undefined);
    assert.equal(toastMissing.windowId, undefined);
    assert.equal(invokeReaderTransientAction(toastMissing.generation, hostB), false, 'named window B must never act on undefined-window toast');
    assert.equal(missingUndo, 0);
  } finally {
    fbA.reset();
    fbB.reset();
    fbMissing.reset();
    unregisterReaderTransientHost(hostA);
    unregisterReaderTransientHost(hostB);
  }
});

test('R2 #08: completed prefetch window replays cached download-state entries to late-joining consumer B', async () => {
  const entries = [
    { index: 0, title: 'Ch0', url: 'https://example.test/0', navigable: true, downloadState: 'none' },
    { index: 1, title: 'Ch1', url: 'https://example.test/1', navigable: true, downloadState: 'none' },
  ];
  const downloaded = [
    { index: 0, title: 'Ch0', url: 'https://example.test/0', navigable: true, downloadState: 'completed' },
    { index: 1, title: 'Ch1', url: 'https://example.test/1', navigable: true, downloadState: 'completed' },
  ];
  const session = {
    identity: { sourceId: 'src-1', bookId: 'book-1' },
    contentKind: 'text',
    acquisitionMode: 'online',
    sourceVersion: 'v1',
    catalogVersion: 'c1',
    contextVersion: 'x1',
    detailUrl: 'https://example.test/book',
    book: { title: 'B', author: 'A' },
    entries,
  };
  let loadCalls = 0;
  const runtime = {
    _alive: true,
    readingEntryPreparations: () => ({ captureContentValidity: () => () => true }),
  };
  const host = new ReadingPrefetchHost(runtime as never, async () => {
    loadCalls += 1;
    return { entries: downloaded, failedChapters: 0 };
  });

  const projectedA: unknown[] = [];
  const leaseA = {
    isCurrent: () => true,
    displayedSession: () => session,
    directory: () => entries.map((e) => ({ ...e })),
    projected: (next: unknown) => { projectedA.push(next); },
    refreshed: () => {},
    diagnostic: () => {},
  };
  const projectedB: unknown[] = [];
  const leaseB = {
    isCurrent: () => true,
    displayedSession: () => session,
    directory: () => entries.map((e) => ({ ...e })),
    projected: (next: unknown) => { projectedB.push(next); },
    refreshed: () => {},
    diagnostic: () => {},
  };

  await host.prefetch(session as never, 0, leaseA as never, 'reader');
  assert.equal(loadCalls, 1);
  assert.equal(projectedA.length, 1);

  await host.prefetch(session as never, 0, leaseB as never, 'reader');
  assert.equal(loadCalls, 1, 'late consumer B must reuse completed prefetch without reloading');
  assert.equal(projectedB.length, 1, 'late consumer B must receive replayed directory update');
});
