import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate as drainTasks } from 'node:timers/promises';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
import {
  READING_COMMON_SPECIFIERS,
  READING_COMMON_SUFFIXES,
  STRICT_ARKUI_FRAME_CALLBACK_STUB,
  STRICT_BASIC_SERVICES_DEVICE_STUB,
  STRICT_OHOS_URL_STUB,
  createStrictOhosUtilStub,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const SOURCE_ID = 'https://api-bc.wtzw.com';
const BOOK_ID = 'book-1805231';

const ENTRY_HOST_STUB = `
const hosts = new WeakMap();
export class ReadingEntryHost {
  constructor(owner) {
    this.owner = owner;
    this.scopeId = 0;
    this.replaced = [];
    this.recover = undefined;
  }
  static forRuntime(owner) {
    let host = hosts.get(owner);
    if (host === undefined) {
      host = new ReadingEntryHost(owner);
      hosts.set(owner, host);
    }
    return host;
  }
  replaceDirectory(scope, entries) { this.replaced.push({ scope, entries }); }
  deferredDirectoryProjection() { return undefined; }
  snapshot() { return { scopeId: this.scopeId }; }
  recoverCachedChapter(scope, error, current) {
    return this.recover === undefined ? Promise.resolve(undefined) : this.recover(scope, error, current);
  }
}
`;

const hooks = registerStrictHarmonyHooks({
  loadEts: true,
  stripEtsDecorators: true,
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '@ohos.url': STRICT_OHOS_URL_STUB,
    '@ohos.util': createStrictOhosUtilStub({ uuidMode: 'sequence' }),
    '@ohos.file.fs': createStrictHarmonyFsStub(),
    '@kit.ArkUI': STRICT_ARKUI_FRAME_CALLBACK_STUB,
    '@kit.BasicServicesKit': STRICT_BASIC_SERVICES_DEVICE_STUB,
    '@ohos.animator': 'export class AnimatorResult {}',
    '@ohos.curves': 'export default { initCurve: () => ({ interpolate: (x) => x }), springMotion: () => ({}) };',
    '@ohos.vibrator': 'export default { startVibration: async () => undefined };',
    '../../../app/ReaderTtsPrivacyPreferences':
      'export class ReaderTtsPrivacyPreferences { static isHidden() { return false; } static subscribe() { return () => {}; } static async read() { return {}; } }',
    '../../../app/ReaderWindowCoordinator':
      'export class ReaderWindowCoordinator { static metrics() { return { viewportWidth: 360, viewportHeight: 800, densityPixels: 3, scaledDensity: 3, windowRect: { width: 360, height: 800 }, ready: true, revision: 0 }; } }',
    '../../../ui/foundation/ReaderMotionPolicy':
      'export function readerMotionReducedFadeParam() { return {}; } export function readerMotionAnimateParam() { return {}; }',
    '../../../ui/foundation/MotionSpec':
      'export function motionAnimateParam() { return {}; } export function readerMotionStandardCurve() { return {}; }',
    '../../../ui/foundation/ReaderTransitionSignals':
      'export function readerTransitionFrameSamplingEnabled() { return false; }',
    './ReaderAppearanceRenderStyle':
      'export function readerAppearanceSnapshotFontFamily() { return ""; } export function readerAppearanceChromeTone() { return "day"; }',
    './BookTurnNativeBridge':
      'export const BOOK_TURN_PROFILE_AUTOMATIC = 0; export const BOOK_TURN_PROFILE_MANUAL = 1; export const BOOK_TURN_PROFILE_RAPID = 2; ' +
      'export class BookTurnNativeBridge { session = { isReady: () => false }; scheduleTextures() {} surfaceLoaded() {} onNativeEvent() {} } export class BookTurnNativeEvent {} ' +
      'export function beginBookTurnMotion() {} export function bookTurnInput() { return {}; } ' +
      'export function stopBookTurnMotion() {} export function updateBookTurnMotionInPlace() {}',
    './ReaderPageGeometryHost': 'export function firstReaderParagraphStart() { return 0; }',
    './ReaderUIFrameCallback': 'export class ReaderUIFrameCallback { constructor(cb) { this.cb = cb; } }',
    '../application/ReadingPrefetchHost': 'export class ReadingPrefetchHost { static forRuntime() { return new ReadingPrefetchHost(); } }',
    '../application/ReadingPlatformBridge':
      'export class ReaderTtsCredentialStore { static instance = { load: async () => undefined, save: async () => {} }; }',
    '../application/ReaderTtsPreferenceHost': 'export class ReaderTtsPreferenceHost {}',
    '../application/ReaderTtsPreferencesGateway': 'export class ReaderTtsPreferencesGateway {}',
  },
  suffixes: {
    ...READING_COMMON_SUFFIXES,
    '/ReaderRuntimeOwner':
      'export class ReaderRuntimeOwner { static current() { return new ReaderRuntimeOwner(); } static isCurrent() { return true; } }',
    '/ReadingEntryLifecycle': ENTRY_HOST_STUB,
  },
});

const { ReadingRenderState } = await import('../../entry/src/main/ets/features/reading/ui/ReadingRenderState.ets');
const { ReadingEntryPresentation } = await import('../../entry/src/main/ets/features/reading/presentation/ReadingEntryPresentation.ets');
const { ReaderChapterSelectionOwner, ReaderDeferredChapterSelection } = await import(
  '../../entry/src/main/ets/features/reading/presentation/ReaderChapterSelectionOwner.ts'
);
const { ReadingSessionGateway } = await import('../../entry/src/main/ets/features/reading/application/ReadingSessionGateway.ts');
const { RemoteReadingGatewayError } = await import('../../entry/src/main/ets/common/reading/RemoteReadingContract.ts');
const { ReaderChapterSessionController } = await import(
  '../../entry/src/main/ets/features/reading/ui/ReaderChapterSessionController.ets'
);
const { ReadingEntryHost } = await import('../../entry/src/main/ets/features/reading/application/ReadingEntryLifecycle.ts');
hooks.deregister();

function tocEntry(index: number, extra: Record<string, unknown> = {}) {
  return {
    index,
    title: `第${index + 1}章`,
    downloadState: 'unknown',
    navigable: true,
    ...extra,
  };
}

function windowToc(center: number, size: number = 7) {
  const start = Math.max(0, center - Math.floor(size / 2));
  return Array.from({ length: size }, (_value, offset) => tocEntry(start + offset));
}

function navigationFixture(chapterIndex: number, chapterCount: number, position: number, readablePosition?: number) {
  const item = (index: number, itemPosition: number, itemReadablePosition?: number) => ({
    ...tocEntry(index),
    position: itemPosition,
    ...(itemReadablePosition === undefined ? {} : { readablePosition: itemReadablePosition }),
  });
  return {
    revision: 'nav-1',
    chapterCount,
    readableChapterCount: chapterCount,
    current: item(chapterIndex, position, readablePosition),
    before: [item(Math.max(0, chapterIndex - 1), Math.max(0, position - 1), readablePosition === undefined ? undefined : Math.max(0, readablePosition - 1))],
    after: [item(Math.min(chapterCount - 1, chapterIndex + 1), Math.min(chapterCount - 1, position + 1),
      readablePosition === undefined ? undefined : Math.min(chapterCount - 1, readablePosition + 1))],
  };
}

function remoteSeed(sourceVersion: string = 'v7') {
  return {
    sourceId: SOURCE_ID,
    bookId: BOOK_ID,
    sourceVersion,
    detailUrl: `${SOURCE_ID}/book/${BOOK_ID}`,
    tocUrl: `${SOURCE_ID}/toc/${BOOK_ID}`,
    title: '重塑千禧年代',
    author: 'Author',
    searchVariables: [],
    acquisitionMode: 'online',
  };
}

function remoteSession(count: number, sourceVersion: string = 'v7', options: { navigable?: boolean } = {}) {
  return {
    identity: { sourceId: SOURCE_ID, bookId: BOOK_ID },
    acquisitionMode: 'online',
    sourceVersion,
    catalogVersion: `cat-${sourceVersion}`,
    contextVersion: `ctx-${sourceVersion}`,
    detailUrl: `${SOURCE_ID}/book/${BOOK_ID}`,
    tocUrl: `${SOURCE_ID}/toc/${BOOK_ID}`,
    book: { title: '重塑千禧年代', author: 'Author' },
    continuationVariables: [],
    hostRequirements: [],
    entries: Array.from({ length: count }, (_value, index) => ({
      index,
      title: `第${index + 1}章`,
      url: `${SOURCE_ID}/ch/${BOOK_ID}/${index}`,
      variables: [],
      ...(options.navigable === false ? { navigable: false } : {}),
    })),
  };
}

function result(requestId: number, data: Record<string, unknown>) {
  return { requestId, ok: true, data };
}

function failureDiagnostic(extra: Record<string, unknown> = {}) {
  return { sourceId: SOURCE_ID, bookId: BOOK_ID, tocUrl: `${SOURCE_ID}/toc/${BOOK_ID}`, returnedEntryCount: 1, ...extra };
}

function selectionFixture() {
  interface Display {
    label: string;
    anchor: { chapterIndex: number; pageStartScalar: number; visibleScalar: number; scalarCount: number;
      continuous: boolean; bodyVersion: string; processingVersion: string };
    matchesLayout: boolean;
  }
  const origin: Display = {
    label: 'origin',
    anchor: { chapterIndex: 3, pageStartScalar: 5, visibleScalar: 5, scalarCount: 80, continuous: false,
      bodyVersion: 'origin-body', processingVersion: 'rules' },
    matchesLayout: true,
  };
  const target: Display = {
    label: 'target',
    anchor: { chapterIndex: 4, pageStartScalar: 7, visibleScalar: 7, scalarCount: 100, continuous: false,
      bodyVersion: 'body', processingVersion: 'rules' },
    matchesLayout: true,
  };
  const chapter = {
    sourceId: 'source', bookId: 'book', chapterIndex: 4, chapterTitle: 'Chapter', chapterUrl: undefined,
    content: 'body', images: [], contentVersion: 'body', bodyVersion: 'body', processingVersion: 'rules', extractionVia: 'rule',
  };
  const calls: string[] = [];
  const scope = { sourceId: 'source', bookId: 'book', lifecycleToken: 2, selectionToken: 3 };
  const state = { openRevision: 8, mounted: true, controlVisible: true, prepared: true, known: true,
    pending: false, settling: false, visible: origin as Display | undefined };
  const serial = Promise.withResolvers<void>();
  const read = Promise.withResolvers<unknown>();
  const loads: Array<Record<string, unknown>> = [];
  const reopen: Array<{ ticket: unknown; context: unknown; offset: number }> = [];
  let retry: (() => void) | undefined;
  let failReopen = false;
  const owner = new ReaderChapterSelectionOwner({
    prepare: () => { calls.push('prepare'); return state.prepared; },
    scope: () => ({ ...scope }),
    owner: () => ({ ...scope, mounted: state.mounted, controlOpenRevision: state.openRevision,
      exitRequested: false, controlVisible: state.controlVisible, controlClosing: false }),
    nextSelection: () => { scope.selectionToken += 1; return scope.selectionToken; },
    adoptControlRevision: () => state.controlVisible ? state.openRevision : -1,
    openRevision: () => state.openRevision,
    selectionActive: (lifecycle: number, selection: number) => state.mounted && lifecycle === scope.lifecycleToken && selection === scope.selectionToken,
    isKnown: () => state.known,
    catalogPending: () => state.pending,
    deferCatalog: () => undefined,
    chapterAt: (index: number) => index === 4 ? chapter : undefined,
    queueOnSettlement: (request: { chapterIndex: number }) => { calls.push(`loading:${request.chapterIndex}`); return state.settling; },
    interruptPlayback: (stop: boolean) => { calls.push(`stop:${stop}`); },
    resetObservations: () => { calls.push('reset-observations'); },
    load: (request: Record<string, unknown>, life: number, selection: number) => {
      calls.push(`load:${life}:${selection}`);
      loads.push(request);
    },
    closeControl: () => { calls.push('close-panel'); },
  }, {
    captureVisibleOrigin: () => state.visible,
    anchor: (display: Display | undefined) => display?.anchor,
    matchesLayout: (display: Display) => display.matchesLayout,
    beginFailure: (error: Error) => { calls.push(`failed:${error.message}`); },
    invalidateUnverifiedDisplay: () => { calls.push('invalidate-display'); },
    showFailure: (ticket: unknown, _error: Error, detail: string) => { calls.push(`show:${detail}`); retry = owner.retryAction(ticket); },
    restore: (display: Display, stored: { chapterOffset: number }) => { calls.push(`restore:${display.label}:${stored.chapterOffset}`); },
    completeRestoredTarget: () => { calls.push('complete-target'); },
    notifyRestored: (_ticket: unknown, display: Display) => { calls.push(`notify:${display.label}`); },
    reopenRefreshed: async (ticket: unknown, stored: { chapterOffset: number }, context: unknown) => {
      calls.push('reopen');
      reopen.push({ ticket, context, offset: stored.chapterOffset });
      if (failReopen) throw new Error('second measurement');
    },
  }, () => ({
    runProgressCommitSerial: async (operation: () => Promise<void>) => { calls.push('serial'); await serial.promise; await operation(); },
    loadProgress: () => { calls.push('read'); return read.promise; },
  }));
  const stored = (chapterIndex: number, offset: number, bodyVersion: string, processingVersion: string = 'rules') => ({
    kind: 'restored',
    progress: { bookId: 'book', chapterIndex, chapterOffset: offset, chapterProgress: 0.1,
      updatedAt: 55, bodyVersion, processingVersion },
  });
  const request = (chapterIndex: number = 4, refresh: boolean = false) =>
    new ReaderDeferredChapterSelection(chapterIndex, 11, false, true, undefined, -2, true, refresh);
  return {
    owner, state, origin, target, calls, loads, reopen, request, stored,
    resolveSerial: () => serial.resolve(),
    resolveRead: (value: unknown) => read.resolve(value),
    runRetry: () => retry?.(),
    rejectReopen: () => { failReopen = true; },
  };
}

test('ReadingRenderState.progressAt uses catalogNavigation full-book denominator instead of the 7-chapter first-frame window', () => {
  const renderState = new ReadingRenderState();
  const navigation = navigationFixture(200, 433, 200);
  renderState.published.catalogNavigation = navigation;
  renderState.chrome.tocEntries = windowToc(200, 7);

  const progress = renderState.progressAt(200, 500, 1000);
  assert.ok(Math.abs(progress - (200 + 0.5) / 433) < 1e-9, `expected full-book progress, got ${progress}`);
  assert.ok(Math.abs(progress - 0.5) > 0.01, '7-chapter window must not be used as denominator');

  const beforeProgress = renderState.progressAt(199, 0, 1000);
  assert.ok(Math.abs(beforeProgress - 199 / 433) < 1e-9, `expected before-window position progress, got ${beforeProgress}`);
  const afterProgress = renderState.progressAt(201, 1000, 1000);
  assert.ok(Math.abs(afterProgress - 202 / 433) < 1e-9, `expected after-window position progress, got ${afterProgress}`);
});

test('ReadingRenderState.progressAt never falls back to a 7-chapter window when navigation lacks the chapter', () => {
  const renderState = new ReadingRenderState();
  renderState.published.catalogNavigation = navigationFixture(200, 433, 200);
  renderState.chrome.tocEntries = windowToc(200, 7);

  assert.equal(renderState.progressAt(300, 500, 1000), 0.5);
});

test('ReadingRenderState.progressAt keeps legacy toc behavior when catalogNavigation is absent', () => {
  const renderState = new ReadingRenderState();
  renderState.chrome.tocEntries = windowToc(0, 7);

  assert.ok(Math.abs(renderState.progressAt(3, 500, 1000) - (3 + 0.5) / 7) < 1e-9);
});

test('ReadingRenderState.controlProgress falls back to navigation.current.index when currentChapter is undefined', () => {
  const renderState = new ReadingRenderState();
  renderState.published.catalogNavigation = navigationFixture(200, 433, 200);

  const progress = renderState.controlProgress();
  assert.equal(progress, Math.round((200 / 433) * 1000) / 10);

  renderState.published.catalogNavigation = undefined;
  assert.equal(renderState.controlProgress(), 0);
});

test('ReadingEntryPresentation.applyDirectoryProjection replaces the first-frame window with the full catalog and syncs host', () => {
  const presentation = new ReadingEntryPresentation();
  presentation.book = { sourceId: 'src', sourceName: 'Source', bookId: 'book', title: 'Book', author: 'Author' };
  presentation.scopeId = 7;
  presentation.toc = windowToc(0, 7);
  presentation.loadingMessage = '加载中';
  presentation.catalogBusy = true;
  const owner = {};
  const host = ReadingEntryHost.forRuntime(owner);
  host.scopeId = 7;

  const fullCatalog = Array.from({ length: 433 }, (_value, index) => tocEntry(index));
  presentation.applyDirectoryProjection(fullCatalog, owner);
  assert.equal(presentation.toc.length, 433);
  assert.equal(presentation.loadingMessage, '');
  assert.equal(presentation.catalogBusy, false);
  assert.equal(host.replaced.length, 1);
  assert.equal(host.replaced[0].scope, 7);
  assert.equal(host.replaced[0].entries.length, 433);

  // A shorter first-frame-like projection must not overwrite the admitted full catalog.
  presentation.applyDirectoryProjection(windowToc(0, 7), owner);
  assert.equal(presentation.toc.length, 433);
  assert.equal(host.replaced.length, 1);
});

test('ReaderChapterSelectionOwner retries stale position/processing/old-chapter failures with refreshContent=true', async () => {
  const failures: Array<{ label: string; error: Error }> = [
    { label: 'positionContextStale code', error: new RemoteReadingGatewayError('positionContextStale', 'position_context_stale', 'chapter.content') },
    {
      label: 'POSITION_CONTEXT_STALE category',
      error: new RemoteReadingGatewayError('commandFailed', 'context refused', 'chapter.content', undefined, undefined, undefined, 'POSITION_CONTEXT_STALE'),
    },
    { label: 'PROCESSING_CONTEXT_STALE message', error: new Error('PROCESSING_CONTEXT_STALE: processing output changed') },
    { label: 'old_chapter_missing message', error: new Error('old_chapter_missing: previous chapter unavailable') },
  ];
  for (const item of failures) {
    const fixture = selectionFixture();
    fixture.owner.select(fixture.request(4, false));
    assert.equal(fixture.loads.length, 1);
    assert.equal(fixture.loads[0].refreshContent, false);
    assert.equal(fixture.owner.recover(item.error, 2), true);
    fixture.resolveSerial();
    fixture.resolveRead(fixture.stored(3, 5, 'origin-body'));
    await drainTasks();
    fixture.runRetry();
    assert.equal(fixture.loads.length, 2, `${item.label} must retry once`);
    assert.equal(fixture.loads[1].refreshContent, true, `${item.label} must request force refresh`);
    assert.deepEqual(fixture.loads[1].positionContext, {
      bodyVersion: 'body', processingVersion: 'rules', anchors: [{ id: 'requested', offset: 11 }],
    });
  }
});

test('ReaderChapterSelectionOwner keeps refreshContent=false for ordinary failures and resets after recoverRefreshed', async () => {
  const ordinary = selectionFixture();
  ordinary.owner.select(ordinary.request(4, false));
  ordinary.owner.recover(new Error('save timeout'), 2);
  ordinary.resolveSerial();
  ordinary.resolveRead(ordinary.stored(3, 5, 'origin-body'));
  await drainTasks();
  ordinary.runRetry();
  assert.equal(ordinary.loads.length, 2);
  assert.equal(ordinary.loads[1].refreshContent, false);

  const refreshed = selectionFixture();
  refreshed.owner.select(refreshed.request(4, true));
  refreshed.rejectReopen();
  refreshed.owner.recover(new RemoteReadingGatewayError('positionContextStale', 'position_context_stale', 'chapter.content'), 2);
  refreshed.resolveSerial();
  refreshed.resolveRead(refreshed.stored(4, 17, 'fresh', 'new rules'));
  await drainTasks();
  assert.equal(refreshed.reopen.length, 1);
  assert.equal(refreshed.owner.retryCurrent(), true);
  assert.equal(refreshed.loads.at(-1).refreshContent, false);
  assert.equal(refreshed.loads.at(-1).chapterOffset, 17);
});

test('ReadingSessionGateway.loadChapter retries stale context failures once with forceRefresh:true', async () => {
  for (const mode of ['position_context_stale', 'processing_context_stale', 'old_chapter_missing', 'category_position_context_stale'] as const) {
    const session = remoteSession(2, 'v7');
    const chapterRequests: Array<Record<string, unknown>> = [];
    const runtime = {
      supportsCoreCapability: () => false,
      request: async (method: string, params?: Record<string, unknown>) => {
        if (method === 'cache.book.status') {
          return result(1, {
            sourceId: SOURCE_ID,
            bookId: BOOK_ID,
            chapters: [{ chapterIndex: 0, title: '第1章', url: `${SOURCE_ID}/ch/${BOOK_ID}/0`, navigable: true }],
          });
        }
        if (method === 'chapter.content') {
          chapterRequests.push(params ?? {});
          if (params?.['forceRefresh'] !== true) {
            if (mode === 'position_context_stale') {
              throw Object.assign(new Error('position context stale'), {
                code: 'POSITION_CONTEXT_STALE',
                details: { reason: 'POSITION_CONTEXT_STALE', requiresPositionMigration: true },
              });
            }
            if (mode === 'processing_context_stale') {
              throw Object.assign(new Error('processing context stale'), {
                code: 'PROCESSING_CONTEXT_STALE',
                details: { reason: 'PROCESSING_CONTEXT_STALE', requiresPositionMigration: true },
              });
            }
            if (mode === 'category_position_context_stale') {
              throw Object.assign(new Error('context refused'), { details: { category: 'POSITION_CONTEXT_STALE' } });
            }
            throw new Error('old_chapter_missing');
          }
          return result(2, {
            sourceId: SOURCE_ID,
            bookId: BOOK_ID,
            chapterTitle: '第1章',
            content: '正文内容测试段落。'.repeat(20),
            via: 'rule',
            bodyVersion: 'body-0',
            processingVersion: 'proc-1',
          });
        }
        assert.fail(`unexpected RPC ${method}`);
      },
    };
    const gateway = new ReadingSessionGateway(SOURCE_ID, BOOK_ID, { kind: 'remote', session }, runtime);
    const chapter = await gateway.loadChapter(BOOK_ID, 0, () => true, false);
    assert.equal(chapter.chapterIndex, 0);
    assert.equal(chapter.chapterTitle, '第1章');
    assert.equal(chapterRequests.length, 2, `${mode} must retry once`);
    assert.equal(chapterRequests[0]['forceRefresh'], undefined);
    assert.equal(chapterRequests[1]['forceRefresh'], true);
  }
});

test('ReadingSessionGateway.loadChapter does not force refresh for unrelated chapter failures', async () => {
  const session = remoteSession(2, 'v7');
  let chapterRequests = 0;
  const runtime = {
    supportsCoreCapability: () => false,
    request: async (method: string) => {
      if (method === 'cache.book.status') {
        return result(1, {
          sourceId: SOURCE_ID,
          bookId: BOOK_ID,
          chapters: [{ chapterIndex: 0, title: '第1章', url: `${SOURCE_ID}/ch/${BOOK_ID}/0`, navigable: true }],
        });
      }
      if (method === 'chapter.content') {
        chapterRequests += 1;
        throw Object.assign(new Error('source failed'), { details: { category: 'SOURCE_HTTP_FAILED' } });
      }
      assert.fail(`unexpected RPC ${method}`);
    },
  };
  const gateway = new ReadingSessionGateway(SOURCE_ID, BOOK_ID, { kind: 'remote', session }, runtime);
  await assert.rejects(gateway.loadChapter(BOOK_ID, 0, () => true, false));
  assert.equal(chapterRequests, 1);
});

test('ReadingSessionGateway.openRemoteSession accepts a pending source-switch read-only catalog', async () => {
  const runtime = {
    request: async (method: string) => {
      if (method === 'book.detail') {
        return result(1, {
          sourceId: SOURCE_ID,
          sourceVersion: 'v7',
          contentKind: 'text',
          tocUrl: `${SOURCE_ID}/toc/${BOOK_ID}`,
          book: { bookId: BOOK_ID, title: '重塑千禧年代', author: 'Author' },
        });
      }
      if (method === 'book.toc') {
        return result(2, {
          sourceId: SOURCE_ID,
          bookId: BOOK_ID,
          sourceVersion: 'v7',
          catalogVersion: 'cat-v7',
          contextVersion: 'ctx-v7',
          catalogInstalled: false,
          catalogDeferredReason: 'sourceSwitchPending',
          toc: [
            { index: 0, title: '第1章', url: `${SOURCE_ID}/ch/${BOOK_ID}/0` },
            { index: 1, title: '第2章', url: `${SOURCE_ID}/ch/${BOOK_ID}/1` },
          ],
        });
      }
      assert.fail(`unexpected RPC ${method}`);
    },
  };
  const session = await ReadingSessionGateway.openRemoteSession(runtime, remoteSeed('v7'));
  assert.equal(session.acquisitionMode, 'online');
  assert.equal(session.requiresContextRefresh, undefined);
  assert.equal(session.catalogVersion, 'cat-v7');
  assert.equal(session.entries.length, 2);
});

test('ReadingSessionGateway.openRemoteSession rejects pending source-switch catalogs without readable chapters and non-pending deferred catalogs', async () => {
  const pendingEmptyRuntime = {
    request: async (method: string) => {
      if (method === 'book.detail') {
        return result(1, {
          sourceId: SOURCE_ID,
          sourceVersion: 'v7',
          contentKind: 'text',
          tocUrl: `${SOURCE_ID}/toc/${BOOK_ID}`,
          book: { bookId: BOOK_ID, title: '重塑千禧年代', author: 'Author' },
        });
      }
      if (method === 'book.toc') {
        return result(2, {
          sourceId: SOURCE_ID,
          bookId: BOOK_ID,
          sourceVersion: 'v7',
          catalogVersion: 'cat-v7',
          contextVersion: 'ctx-v7',
          catalogInstalled: false,
          catalogDeferredReason: 'sourceSwitchPending',
          toc: [{ index: 0, title: '第1章', url: `${SOURCE_ID}/ch/${BOOK_ID}/0` }],
          readableChapterIndexes: [],
        });
      }
      assert.fail(`unexpected RPC ${method}`);
    },
  };
  await assert.rejects(
    ReadingSessionGateway.openRemoteSession(pendingEmptyRuntime, remoteSeed('v7')),
    (error: { code?: string }) => error.code === 'sourceSwitchPending',
  );

  const deferredRuntime = {
    request: async (method: string) => {
      if (method === 'book.detail') {
        return result(1, {
          sourceId: SOURCE_ID,
          sourceVersion: 'v7',
          contentKind: 'text',
          tocUrl: `${SOURCE_ID}/toc/${BOOK_ID}`,
          book: { bookId: BOOK_ID, title: '重塑千禧年代', author: 'Author' },
        });
      }
      if (method === 'book.toc') {
        return result(2, {
          sourceId: SOURCE_ID,
          bookId: BOOK_ID,
          sourceVersion: 'v7',
          catalogVersion: 'cat-v7',
          contextVersion: 'ctx-v7',
          catalogInstalled: false,
          toc: [{ index: 0, title: '第1章', url: `${SOURCE_ID}/ch/${BOOK_ID}/0` }],
        });
      }
      assert.fail(`unexpected RPC ${method}`);
    },
  };
  await assert.rejects(
    ReadingSessionGateway.openRemoteSession(deferredRuntime, remoteSeed('v7')),
    (error: { code?: string }) => error.code === 'sourceVersionChanged',
  );
});

test('ReadingSessionGateway.loadToc projects the pending source-switch read-only catalog without reading cache.book.status', async () => {
  const session = remoteSession(3, 'v7');
  let acquireCalls = 0;
  let forceRefresh = false;
  const runtime = {
    request: async (method: string) => assert.fail(`pending source-switch loadToc must not depend on cached catalog: ${method}`),
    bookAcquisitions: () => ({
      currentSourceVersion: async () => 'v7',
      acquireBook: async (_seed: unknown, options?: { forceRefresh?: boolean }) => {
        acquireCalls += 1;
        forceRefresh = options?.forceRefresh === true;
        return session;
      },
    }),
  };
  const gateway = new ReadingSessionGateway(SOURCE_ID, BOOK_ID, { kind: 'remote', seed: remoteSeed('v7') }, runtime, 'tx-pending');
  const toc = await gateway.loadToc(BOOK_ID, () => true);
  assert.equal(acquireCalls, 1);
  assert.equal(forceRefresh, true);
  assert.equal(toc.entries.length, 3);
  assert.equal(toc.entries.every((entry: { navigable?: boolean }) => entry.navigable !== false), true);
});

test('ReadingSessionGateway.loadToc rejects pending source-switch catalogs without readable entries', async () => {
  const session = remoteSession(2, 'v7', { navigable: false });
  let acquireCalls = 0;
  const runtime = {
    request: async (method: string) => assert.fail(`unexpected RPC ${method}`),
    bookAcquisitions: () => ({
      currentSourceVersion: async () => 'v7',
      acquireBook: async () => {
        acquireCalls += 1;
        return session;
      },
    }),
  };
  const gateway = new ReadingSessionGateway(SOURCE_ID, BOOK_ID, { kind: 'remote', seed: remoteSeed('v7') }, runtime, 'tx-pending');
  await assert.rejects(
    gateway.loadToc(BOOK_ID, () => true),
    (error: { code?: string; message?: string }) => error.code === 'cachedSessionUnavailable' &&
      error.message === 'REMOTE_TOC_NOT_DOWNLOADED',
  );
  assert.equal(acquireCalls, 2);
});

function controllerFixture(renderState = new ReadingRenderState()) {
  const pauses: string[] = [];
  const anchors: unknown[][] = [];
  const scopeCalls: Array<{ scope: unknown; chapterIndex: number; offset: number; proof: unknown }> = [];
  const failures: unknown[][] = [];
  const ctx = {
    route: {
      sourceId: () => SOURCE_ID,
      bookId: () => BOOK_ID,
      chapterSelectionToken: () => 1,
      isReaderIdentityCurrent: () => true,
      requestedChapterIndex: () => undefined,
      positionContextForScope: (scope: unknown, chapterIndex: number, offset: number, proof: unknown) => {
        scopeCalls.push({ scope, chapterIndex, offset, proof });
        return { anchors: [{ id: 'requested', offset }] };
      },
      onReadingFailure: (...args: unknown[]) => { failures.push(args); },
    },
    renderState,
    shared: {
      chapterWindow: {},
      autoPage: { pause: (reason: string) => { pauses.push(reason); }, stop: () => undefined },
      directoryOps: { selectAnchor: (...args: unknown[]) => { anchors.push(args); } },
    },
  };
  const preferences = {
    admitCached: () => true,
    fontReady: () => true,
    loadAppearance: async () => undefined,
    loadSettings: async () => undefined,
    onChapterReady: () => undefined,
    restartEntry: () => undefined,
  };
  const controller = new ReaderChapterSessionController(
    ctx as never,
    preferences as never,
    () => undefined,
    { resumePaging: () => undefined } as never,
  );
  (controller as unknown as { mountedState: boolean }).mountedState = true;
  return { controller, renderState, pauses, anchors, scopeCalls, failures };
}

test('ReaderChapterSessionController.refreshCurrentChapter resolves a chapter index when currentChapter is undefined', () => {
  const navigation = navigationFixture(120, 433, 120);
  const cases: Array<{ label: string; prepare: (state: InstanceType<typeof ReadingRenderState>) => void; expected: number }> = [
    {
      label: 'activeChapterIndex',
      prepare: (state) => { state.published.activeChapterIndex = 42; },
      expected: 42,
    },
    {
      label: 'loadingChapterIndex',
      prepare: (state) => { state.session.loadingChapterIndex = 55; },
      expected: 55,
    },
    {
      label: 'catalogNavigation.current.index',
      prepare: (state) => { state.published.catalogNavigation = navigation; },
      expected: 120,
    },
  ];
  for (const item of cases) {
    const renderState = new ReadingRenderState();
    renderState.published.currentChapter = undefined;
    item.prepare(renderState);
    const fixture = controllerFixture(renderState);
    fixture.controller.refreshCurrentChapter();
    assert.equal(fixture.pauses.at(-1), 'touch', `${item.label} must pause auto page`);
    assert.equal(fixture.anchors.length, 1, `${item.label} must dispatch a refresh anchor`);
    assert.equal(fixture.anchors[0][0], item.expected, `${item.label} must use the fallback chapter index`);
    assert.equal(fixture.anchors[0][7], true, `${item.label} must request refreshContent`);
    assert.equal(fixture.scopeCalls.length, 1);
    assert.equal(fixture.scopeCalls[0].scope, undefined);
    assert.equal(fixture.scopeCalls[0].chapterIndex, item.expected);
  }

  const empty = controllerFixture(new ReadingRenderState());
  empty.controller.refreshCurrentChapter();
  assert.equal(empty.anchors.length, 0);
  assert.equal(empty.pauses.length, 0);
});

test('ReaderChapterSessionController.onSessionFailure forwards publication failure and recovery hint and disables retry for terminal states', () => {
  const plain = controllerFixture();
  plain.controller.onMeasurementFailed(new Error('unexpected layout failure'));
  assert.equal(plain.renderState.overlay.readerRecoveryView.visible, true);
  assert.equal(plain.renderState.overlay.readerRecoveryView.canRetry, true);
  assert.equal(plain.failures.length, 1);

  const protectedFixture = controllerFixture();
  protectedFixture.controller.onMeasurementFailed(new RemoteReadingGatewayError(
    'storageFailure', 'source switch position protected', 'chapter.content', undefined,
    failureDiagnostic({ chapterPublicationFailure: 'SOURCE_SWITCH_POSITION_PROTECTION' }),
  ));
  assert.equal(protectedFixture.renderState.overlay.readerRecoveryView.canRetry, false);
  assert.equal(protectedFixture.renderState.overlay.failureHint.includes('原书源'), true);
  assert.equal(protectedFixture.failures.length, 1);

  const positionStale = controllerFixture();
  positionStale.controller.onMeasurementFailed(new RemoteReadingGatewayError(
    'positionContextStale', 'position_context_stale', 'chapter.content', undefined,
    failureDiagnostic({ recoveryHint: 'reimport_original_with_position_migration' }),
  ));
  assert.equal(positionStale.renderState.overlay.readerRecoveryView.canRetry, true);
  assert.equal(positionStale.failures[0][3], 'POSITION_CONTEXT_STALE');

  const terminalFailures: Array<{ label: string; error: Error; kinds: string[] }> = [
    {
      label: 'SOURCE_DISABLED',
      error: new RemoteReadingGatewayError('commandFailed', 'source disabled', 'chapter.content', undefined, undefined, undefined, 'SOURCE_DISABLED'),
      kinds: ['SOURCE_UNAVAILABLE'],
    },
    {
      label: 'SOURCE_UNAVAILABLE',
      error: new RemoteReadingGatewayError('commandFailed', 'source unavailable', 'chapter.content', undefined, undefined, undefined, 'SOURCE_UNAVAILABLE'),
      kinds: ['SOURCE_UNAVAILABLE'],
    },
    {
      label: 'LOCAL_BOOK_UNMATERIALIZED',
      error: new RemoteReadingGatewayError('commandFailed', 'local book is not materialized', 'chapter.content', undefined, undefined, undefined, 'LOCAL_BOOK_UNMATERIALIZED'),
      kinds: ['LOCAL_BOOK_UNMATERIALIZED'],
    },
    {
      // W6.5-H2 reclassifies nonTextChapter as NON_TEXT_CHAPTER; the pre-H2 base reported SOURCE_PARSE_FAILED.
      label: 'nonTextChapter',
      error: new RemoteReadingGatewayError('nonTextChapter', 'structured JS content', 'chapter.content'),
      kinds: ['NON_TEXT_CHAPTER', 'SOURCE_PARSE_FAILED'],
    },
  ];
  for (const item of terminalFailures) {
    const fixture = controllerFixture();
    fixture.controller.onMeasurementFailed(item.error);
    assert.equal(fixture.renderState.overlay.readerRecoveryView.canRetry, false, `${item.label} must be terminal`);
    assert.equal(item.kinds.includes(fixture.failures[0][3]), true, `${item.label} must keep its failure kind`);
  }
});

test('ReadingEntryPresentation.chooseCachedChapterRefresh forwards diagnostics and stops recursion on terminal failures', async () => {
  const presentation = new ReadingEntryPresentation();
  presentation.scopeId = 7;
  const owner = {};
  const host = ReadingEntryHost.forRuntime(owner);
  host.scopeId = 7;
  const notices: Array<{ message: string; label: string; action: () => void }> = [];
  const feedback: string[] = [];
  const ports = {
    runtime: () => owner,
    notice: (message: string, label: string, action: () => void) => { notices.push({ message, label, action }); },
    feedback: (message: string) => { feedback.push(message); },
  };

  host.recover = () => Promise.reject(new RemoteReadingGatewayError(
    'storageFailure', 'source switch position protected', 'chapter.content', undefined,
    failureDiagnostic({ chapterPublicationFailure: 'SOURCE_SWITCH_POSITION_PROTECTION' }),
  ));
  await presentation.chooseCachedChapterRefresh({ code: 'cacheDerivedCorrupt' } as never, () => true, ports as never);
  assert.equal(notices.length, 1);
  notices[0].action();
  await drainTasks();
  await drainTasks();
  assert.equal(feedback.length, 1);
  assert.equal(feedback[0].includes('原书源'), true);
  assert.equal(notices.length, 1, 'terminal source-switch protection must not re-enter chooseCachedChapterRefresh');

  const retryNotices: Array<{ message: string; label: string; action: () => void }> = [];
  const retryFeedback: string[] = [];
  const retryPorts = {
    runtime: () => owner,
    notice: (message: string, label: string, action: () => void) => { retryNotices.push({ message, label, action }); },
    feedback: (message: string) => { retryFeedback.push(message); },
  };
  host.recover = () => Promise.reject(new Error('transient cache verification failure'));
  await presentation.chooseCachedChapterRefresh({ code: 'cacheDerivedCorrupt' } as never, () => true, retryPorts as never);
  assert.equal(retryNotices.length, 1);
  retryNotices[0].action();
  await drainTasks();
  await drainTasks();
  assert.equal(retryFeedback.length, 1);
  assert.equal(retryNotices.length, 2, 'non-terminal failures re-expose the same decision');
});
