import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  READING_COMMON_SPECIFIERS,
  READING_COMMON_SUFFIXES,
  STRICT_ARKUI_FRAME_CALLBACK_STUB,
  STRICT_ARKUI_WINDOW_METRICS_STUB,
  STRICT_BASIC_SERVICES_DEVICE_STUB,
  STRICT_HILOG_STUB,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const WORKTREE_ROOT = new URL('../../', import.meta.url);
const readSource = (relPath: string): string => readFileSync(new URL(relPath, WORKTREE_ROOT), 'utf8');

const positionGatewayReads: Array<{ sourceId: string; bookId: string; chapterIndex: number; chapterProgress: number; chapterOffset: number }> = [];
let mockRestoredPosition: { kind: 'restored'; progress: { chapterIndex: number; chapterProgress: number; chapterOffset: number } } | { kind: 'none' } = {
  kind: 'restored',
  progress: { chapterIndex: 0, chapterProgress: 0.72, chapterOffset: 1020 },
};

const hooks = registerStrictHarmonyHooks({
  loadEts: true,
  stripEtsDecorators: true,
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '@kit.ArkUI': `${STRICT_ARKUI_WINDOW_METRICS_STUB}\n${STRICT_ARKUI_FRAME_CALLBACK_STUB}`,
    '@kit.BasicServicesKit': STRICT_BASIC_SERVICES_DEVICE_STUB,
    '@ohos.animator': 'export class AnimatorResult {}',
    '@ohos.curves':
      'export default { cubicBezierCurve: () => ({ interpolate: (p) => p }), initCurve: () => ({ interpolate: (p) => p }), springMotion: () => ({}) };',
    '@ohos.vibrator': 'export default { startVibration: async () => undefined };',
    '@ohos.hilog': STRICT_HILOG_STUB,
    '../../../app/ReaderWindowCoordinator':
      'export class ReaderWindowCoordinator { static metrics() { return { systemFontScale: 1 }; } }',
  },
  suffixes: {
    ...READING_COMMON_SUFFIXES,
    '/ReaderControlPanelHost': `
      export class ReaderControlPanelFrame {
        constructor(facts) {
          this.geometry = facts.geometry;
          this.launch = facts.launch;
          this.document = facts.document;
          this.preferences = facts.preferences;
          this.playback = facts.playback;
        }
      }
      export class ReaderControlPanel {}
    `,
    '/ReadingPositionGateway': `
      export function readingProgressWriteDidNotExecute() { return false; }
      export function readingProgressWriteFailure(e) { return e; }
      export class ReadingPositionGateway {
        constructor(_runtime) {}
        async read(identity, _current) {
          return globalThis.__testReadDirectoryPosition(identity);
        }
      }
    `,
  },
  load(url) {
    const parsed = new URL(url);
    if (parsed.protocol === 'file:' && parsed.pathname.endsWith('/ReaderControlDirectoryHost.ets')) {
      let source = readFileSync(fileURLToPath(parsed), 'utf8');
      source = source.replace(
        /@(?:Observed|Track|State|Prop|Link|Provide|Consume|Watch|StorageLink|StorageProp|Local|Param|Once|Event)\b(?:\([^)\n]*\))?[ \t]*(?:\r?\n)?/g,
        '',
      );
      source = source.replace(
        /@Component\s+export\s+struct\s+ReaderControlDirectoryHost/,
        'export class ReaderControlDirectoryHost',
      );
      return {
        format: 'module',
        source: stripTypeScriptTypes(source, { mode: 'strip', sourceUrl: parsed.href }),
        shortCircuit: true,
      };
    }
    return undefined;
  },
});

(globalThis as Record<string, unknown>)['__testReadDirectoryPosition'] = (identity: { sourceId: string; bookId: string }) => {
  if (mockRestoredPosition.kind === 'restored') {
    positionGatewayReads.push({
      sourceId: identity.sourceId,
      bookId: identity.bookId,
      ...mockRestoredPosition.progress,
    });
  }
  return mockRestoredPosition;
};

const { readerControlFrame } = await import('../../entry/src/main/ets/features/reading/ui/ReaderControlDirectoryHost.ets');
const { ReadingRenderState } = await import('../../entry/src/main/ets/features/reading/ui/ReadingRenderState.ets');
const {
  advanceReaderControlSession,
  createReaderControlSessionState,
  openReaderControlSession,
} = await import('../../entry/src/main/ets/features/reading/presentation/ReaderControlState.ts');
const { createReaderTtsState } = await import('../../entry/src/main/ets/features/reading/application/ReaderTtsState.ts');
const { ReadingEntryHost } = await import('../../entry/src/main/ets/features/reading/application/ReadingEntryLifecycle.ts');
const { ReaderRuntimeOwner } = await import('../../entry/src/main/ets/app/ReaderRuntimeOwner.ts');
const { ReadingEntryPresentation } = await import('../../entry/src/main/ets/features/reading/presentation/ReadingEntryPresentation.ets');
const { ReadingCommit } = await import('../../entry/src/main/ets/features/reading/application/ReadingCommit.ts');
const { ReadingCommitPresentation } = await import('../../entry/src/main/ets/features/reading/presentation/ReadingCommitPresentation.ets');
const { openReaderDirectoryNavigation } = await import('../../entry/src/main/ets/features/reading/application/ReaderDirectoryNavigation.ts');

hooks.deregister();

const hiddenTtsState = createReaderTtsState(false);

/**
 * Three-section same-chapter EPUB directory navigation gateway stub.
 * Mirrors Core's real locate semantics: resolves the deepest section whose
 * startScalar <= query.chapterOffsetScalar and records every incoming query.
 */
function createSameChapterThreeSectionGateway() {
  const sections = [
    { nodeId: 'sec-1', title: '第一章 第1节', chapterIndex: 0, chapterOffsetScalar: 0 },
    { nodeId: 'sec-2', title: '第一章 第2节', chapterIndex: 0, chapterOffsetScalar: 400 },
    { nodeId: 'sec-3', title: '第一章 第3节', chapterIndex: 0, chapterOffsetScalar: 950 },
  ];
  const recordedQueries: Array<{ chapterIndex?: number; chapterOffsetScalar?: number; locateCurrent?: boolean }> = [];
  const gateway = {
    async open(query: {
      sourceId?: string;
      bookId: string;
      chapterIndex?: number;
      chapterOffsetScalar?: number;
      locateCurrent?: boolean;
    }) {
      recordedQueries.push({
        chapterIndex: query.chapterIndex,
        chapterOffsetScalar: query.chapterOffsetScalar,
        locateCurrent: query.locateCurrent,
      });
      const targetOffset = query.chapterOffsetScalar ?? 0;
      let currentVisibleIndex = 0;
      for (let i = 0; i < sections.length; i += 1) {
        if (sections[i].chapterIndex === query.chapterIndex && sections[i].chapterOffsetScalar <= targetOffset) {
          currentVisibleIndex = i;
        }
      }
      return {
        status: 'ready' as const,
        viewId: 'view-epub-ch0',
        navigationRevision: 'rev-1',
        visibleTotal: sections.length,
        currentVisibleIndex,
        nodes: sections.map((sec) => ({
          nodeId: sec.nodeId,
          depth: 0,
          title: sec.title,
          kind: 'target' as const,
          chapterIndex: sec.chapterIndex,
          chapterOffsetScalar: sec.chapterOffsetScalar,
          hasChildren: false,
          expanded: false,
        })),
      };
    },
    async page() {
      throw new Error('unexpected page call');
    },
  };
  return { gateway, recordedQueries, sections };
}

function visibleControlSession() {
  const opened = openReaderControlSession(createReaderControlSessionState(), 0);
  return advanceReaderControlSession(opened, 1, opened.epoch);
}

function createControlHarness(navigationMode: 'page' | 'continuous', startScalar: number) {
  const renderState = new ReadingRenderState();
  renderState.chrome.viewportWidth = 390;
  renderState.chrome.viewportHeight = 844;
  renderState.chrome.chapterTitle = '第一章 第3节';
  renderState.chrome.controlSession = visibleControlSession() as never;
  renderState.chrome.readerSettingsSnapshot = {
    ...renderState.chrome.readerSettingsSnapshot,
    navigationMode,
  } as never;
  renderState.chrome.tocEntries = [{ index: 0, title: '第一章', navigable: true }];
  renderState.session.mounted = true;
  renderState.published.mounted = true;
  renderState.published.activeChapterIndex = 0;
  renderState.published.currentChapter = { chapterIndex: 0, chapterTitle: '第一章 第3节' } as never;
  if (navigationMode === 'continuous') {
    renderState.continuousActive = () => true;
    renderState.published.continuousVisibleScalar = startScalar;
    renderState.published.currentPage = { startScalar: 0, endScalar: 100 } as never;
  } else {
    renderState.continuousActive = () => false;
    renderState.published.continuousVisibleScalar = 0;
    renderState.published.currentPage = { startScalar, endScalar: startScalar + 180 } as never;
  }

  const stableRecovery = {
    bookmarks: { visible: false, generation: 0 },
    offline: { visible: false, generation: 0 },
    presentationId: 'pres-1',
    bookmarkWriteEnabled: true,
  };
  const stableBookmarkIdentity = { sourceId: 'local', bookId: 'epub-three-sec', bookName: '同章三节测试书', bookAuthor: '' };
  const route = {
    appForeground: () => true,
    windowChromeActive: () => true,
    exitRequested: () => false,
    externalInputCurrent: () => true,
    readerAppScheme: () => 'day',
    sourceId: () => 'local',
    bookId: () => 'epub-three-sec',
    sourceName: () => '本地书籍',
    bookTitle: () => '同章三节测试书',
    reduceMotion: () => false,
    controlObscured: () => false,
    interactionBlocked: () => false,
    readerWindowMetricsRevision: () => 1,
    bookmarkIdentity: () => stableBookmarkIdentity,
    bookmarkRecovery: () => stableRecovery,
    offlineBookOperationActive: () => false,
    totalChapters: () => 1,
    chapterStartBookmarkCreationEnabled: () => true,
    bookmarkLoadMessage: () => '',
    inBookshelf: () => true,
  };

  const shared = {
    pageGeometry: { sessionLayout: () => ({ systemFontScale: 1 }) },
    controlGeometry: {
      panelTheme: () => ({
        ink: '#111', muted: '#666', primary: '#005', panel: '#fff',
        panelSoft: '#f5f5f5', line: '#ddd', lineStrong: '#bbb',
      }),
      layout: () => ({}),
    },
    directoryOps: {
      selection: { ticket: undefined },
      publication: undefined,
      catalogPosition: () => 0,
      catalogReadablePosition: () => 0,
    },
    autoPage: {
      snapshot: () => ({ status: 'stopped', speedSeconds: 5, remainingSeconds: undefined, awaitingPageCommit: false }),
      configurationAt: () => ({ timerMinutes: 0, timerSeconds: 0, followHighlight: false }),
    },
    brightnessSession: { automatic: () => false },
    quickSearchPublication: undefined,
  };

  return {
    renderState,
    inputs: { renderState, route, shared, localSourceId: 'local' },
  };
}

test('control-bar directory entry forwards real chapterOffsetScalar (paged & continuous) to directory navigation locate query', async () => {
  // 1. Paged mode at section 3 (scalar 1020)
  const paged = createControlHarness('page', 1020);
  const framePaged = readerControlFrame(paged.inputs as never, undefined, hiddenTtsState);
  assert.equal(framePaged.document.chapterOffsetScalar, 1020, 'ReaderControlDocumentSnapshot must carry paged currentPage.startScalar');

  // Verify sameDocument invalidates frame when chapterOffsetScalar changes
  paged.renderState.published.currentPage = { startScalar: 1020, endScalar: 1200 } as never;
  const frameSame = readerControlFrame(paged.inputs as never, framePaged as never, hiddenTtsState);
  assert.equal(frameSame.document, framePaged.document, 'identical chapterOffsetScalar must reuse previous document snapshot');

  paged.renderState.published.currentPage = { startScalar: 450, endScalar: 630 } as never;
  const frameChanged = readerControlFrame(paged.inputs as never, framePaged as never, hiddenTtsState);
  assert.notEqual(frameChanged.document, framePaged.document, 'changed chapterOffsetScalar must produce a new document snapshot');
  assert.equal(frameChanged.document.chapterOffsetScalar, 450);

  // 2. Continuous mode at section 3 (scalar 1085.7 -> floored 1085)
  const continuous = createControlHarness('continuous', 1085.7);
  const frameContinuous = readerControlFrame(continuous.inputs as never, undefined, hiddenTtsState);
  assert.equal(frameContinuous.document.chapterOffsetScalar, 1085, 'ReaderControlDocumentSnapshot must floor continuousVisibleScalar');

  // 3. Negative scalar clamps to 0
  const negative = createControlHarness('page', -15);
  const frameNeg = readerControlFrame(negative.inputs as never, undefined, hiddenTtsState);
  assert.equal(frameNeg.document.chapterOffsetScalar, 0);

  // 4. Verify control-bar UI wiring forwards currentChapterOffsetScalar all the way to ReaderCatalogContent
  const panelModuleSrc = readSource('entry/src/main/ets/features/reading/ui/ReaderControlPanelModuleContent.ets');
  const controlDirSrc = readSource('entry/src/main/ets/features/reading/ui/ReaderControlDirectoryContent.ets');
  assert.match(panelModuleSrc, /currentChapterOffsetScalar:\s*\$\$\.scene\.facts\(\)\.document\.chapterOffsetScalar\b/,
    'ReaderControlPanelModuleContent must forward document.chapterOffsetScalar');
  assert.match(controlDirSrc, /@Prop\s+currentChapterOffsetScalar:\s*number\s*=\s*0\b/,
    'ReaderControlDirectoryContent must declare @Prop currentChapterOffsetScalar');
  assert.match(controlDirSrc, /ReaderCatalogContent\(\{[\s\S]*currentChapterOffsetScalar:\s*this\.currentChapterOffsetScalar\b/,
    'ReaderControlDirectoryContent must pass currentChapterOffsetScalar into ReaderCatalogContent');

  // 5. Execute real openReaderDirectoryNavigation query against the 3-section same-chapter EPUB gateway
  const { gateway, recordedQueries, sections } = createSameChapterThreeSectionGateway();
  const opened = await openReaderDirectoryNavigation(gateway as never, {
    sourceId: 'local',
    bookId: 'epub-three-sec',
    chapterIndex: frameContinuous.document.chapterIndex,
    chapterOffsetScalar: Math.max(0, Math.floor(frameContinuous.document.chapterOffsetScalar ?? 0)),
    locateCurrent: true,
    limit: 50,
  }, () => true, () => {});
  assert.equal(recordedQueries.length, 1);
  assert.equal(recordedQueries[0].chapterIndex, 0);
  assert.equal(recordedQueries[0].chapterOffsetScalar, 1085, 'gateway.open must receive exact non-zero chapterOffsetScalar');
  assert.equal(opened?.status, 'ready');
  if (opened?.status === 'ready') {
    assert.equal(opened.currentVisibleIndex, 2, 'highlight must land on section 3 (index 2), not section 1 (index 0)');
    assert.equal(sections[opened.currentVisibleIndex ?? -1]?.nodeId, 'sec-3');
  }
});

test('full directory entry forwards chapterOffsetScalar from detail position projection and ReadingCommit', async () => {
  positionGatewayReads.length = 0;
  mockRestoredPosition = {
    kind: 'restored',
    progress: { chapterIndex: 0, chapterProgress: 0.72, chapterOffset: 1020 },
  };

  const entry = new ReadingEntryPresentation();
  const book = { sourceId: 'local', sourceName: '本地书籍', bookId: 'epub-three-sec', title: '同章三节测试书', author: '' };
  entry.book = book;
  entry.toc = [
    { index: 0, title: '第一章', navigable: true },
    { index: 1, title: '第二章', navigable: true },
  ];
  const fakeRuntime = Object.assign(ReaderRuntimeOwner.install(), {
    currentLibraryActivationChecker: () => () => true,
    admitsDirectoryState: () => true,
  });
  const host = new ReadingEntryHost(fakeRuntime as never);
  (host as unknown as { lease: unknown; state: { scopeId: number; book: unknown } }).lease = {
    isCurrent: () => true,
    projectionAllowed: () => true,
    currentDirectory: () => entry.toc,
    offlineGeneration: () => 0,
    membership: () => ({ generation: 0, blocked: false, value: true }),
    changed: () => {},
    cacheDecision: async () => false,
    notice: () => {},
    refreshShelf: () => {},
    diagnostic: () => {},
  };
  (host as unknown as { state: { scopeId: number; book: unknown } }).state = {
    ...(host as unknown as { state: Record<string, unknown> }).state,
    scopeId: 1,
    book,
  };
  entry.host = host;
  entry.currentHost = () => host;

  // 1. Detail directory position projection must retain chapterOffset from ReadingPositionGateway.read
  const projected = await host.loadDirectoryPosition('local', 'epub-three-sec', () => true);
  assert.equal(projected?.chapterIndex, 0);
  assert.equal(projected?.chapterOffset, 1020, 'DirectoryPositionProjection must retain chapterOffset');

  entry.projectDetailDirectoryPosition(fakeRuntime as never, [], () => true);
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(entry.directoryCurrentChapterIndex, 0);
  assert.equal(entry.directoryCurrentChapterOffsetScalar, 1020, 'detail projection must populate directoryCurrentChapterOffsetScalar');

  // 2. ReadingCommit.accept must update directoryCurrentChapterOffsetScalar for active chapter
  const commits = new ReadingCommitPresentation({
    entry: () => entry,
    scene: () => ({ owner: undefined, retired: false, navigation: 1, mounting: 1, active: true, readyGeneration: 1 }),
    ownsRuntime: () => false,
    readerSwitchPresentationOwns: () => false,
    finalize: () => undefined,
    cleanup: () => {},
    sourceName: (_id, name) => name,
    applyRefreshedSession: () => {},
    refreshShelf: () => {},
    notifyFileNavigation: () => {},
    diagnostic: () => {},
  });
  commits.accept(new ReadingCommit('local', 'epub-three-sec', 0, 1180, 0.85, 1, 1));
  assert.equal(entry.directoryCurrentChapterOffsetScalar, 1180, 'ReadingCommit must update directoryCurrentChapterOffsetScalar');

  // 3. Switching chapter resets offset to 0; resetDirectoryPosition resets offset to 0
  entry.sessionActive = true;
  entry.commitDirectoryChapter({ downloads: { setDownloadReadingProtection: () => {} } } as never, 1, '第二章', () => {});
  assert.equal(entry.directoryCurrentChapterIndex, 1);
  assert.equal(entry.directoryCurrentChapterOffsetScalar, 0, 'switching chapter must reset directoryCurrentChapterOffsetScalar to 0');

  entry.setDirectoryPosition(0, '第一章', -1, 0.72, 1020);
  assert.equal(entry.directoryCurrentChapterOffsetScalar, 1020);
  entry.resetDirectoryPosition();
  assert.equal(entry.directoryCurrentChapterOffsetScalar, 0, 'resetDirectoryPosition must reset offset to 0');

  // 4. Verify full-directory UI chain wires currentChapterOffsetScalar all the way to ReaderCatalogContent
  const retainedSrc = readSource('entry/src/main/ets/app/composition/RetainedReaderScene.ets');
  const detailSrc = readSource('entry/src/main/ets/features/reading/ui/DetailDirectoryScene.ets');
  const shellSrc = readSource('entry/src/main/ets/features/reading/ui/ReaderShell.ets');
  const destSrc = readSource('entry/src/main/ets/features/reading/ui/ReaderDirectoryDestination.ets');
  const fullSrc = readSource('entry/src/main/ets/features/reading/ui/ReaderFullDirectory.ets');
  assert.match(retainedSrc, /directoryCurrentChapterOffsetScalar:\s*this\.reading\.directoryCurrentChapterOffsetScalar\b/,
    'RetainedReaderScene must forward directoryCurrentChapterOffsetScalar');
  assert.match(detailSrc, /currentChapterOffsetScalar:\s*this\.paint\.currentChapterOffsetScalar\b/,
    'DetailDirectoryScene must forward currentChapterOffsetScalar');
  assert.match(shellSrc, /@Prop\s+directoryCurrentChapterOffsetScalar:\s*number\s*=\s*0\b/,
    'ReaderShell must declare @Prop directoryCurrentChapterOffsetScalar');
  assert.match(shellSrc, /currentChapterOffsetScalar:\s*this\.directoryCurrentChapterOffsetScalar\b/,
    'ReaderShell must pass currentChapterOffsetScalar to ReaderDirectoryDestination');
  assert.match(destSrc, /@Prop\s+currentChapterOffsetScalar:\s*number\s*=\s*0\b/,
    'ReaderDirectoryDestination must declare @Prop currentChapterOffsetScalar');
  assert.match(destSrc, /currentChapterOffsetScalar:\s*this\.currentChapterOffsetScalar\b/,
    'ReaderDirectoryDestination must pass currentChapterOffsetScalar to ReaderFullDirectory');
  assert.match(fullSrc, /@Prop\s+currentChapterOffsetScalar:\s*number\s*=\s*0\b/,
    'ReaderFullDirectory must declare @Prop currentChapterOffsetScalar');
  assert.match(fullSrc, /ReaderCatalogContent\(\{[\s\S]*currentChapterOffsetScalar:\s*this\.currentChapterOffsetScalar\b/,
    'ReaderFullDirectory must pass currentChapterOffsetScalar to ReaderCatalogContent');

  // 5. Execute real openReaderDirectoryNavigation query using committed offset 1180
  entry.setDirectoryPosition(0, '第一章', -1, 0.72, 1020);
  commits.accept(new ReadingCommit('local', 'epub-three-sec', 0, 1180, 0.85, 1, 1));
  const { gateway, recordedQueries, sections } = createSameChapterThreeSectionGateway();
  const opened = await openReaderDirectoryNavigation(gateway as never, {
    sourceId: 'local',
    bookId: 'epub-three-sec',
    chapterIndex: entry.directoryCurrentChapterIndex,
    chapterOffsetScalar: Math.max(0, Math.floor(entry.directoryCurrentChapterOffsetScalar ?? 0)),
    locateCurrent: true,
    limit: 50,
  }, () => true, () => {});
  assert.equal(recordedQueries.length, 1);
  assert.equal(recordedQueries[0].chapterIndex, 0);
  assert.equal(recordedQueries[0].chapterOffsetScalar, 1180, 'gateway.open must receive exact non-zero chapterOffsetScalar');
  assert.equal(opened?.status, 'ready');
  if (opened?.status === 'ready') {
    assert.equal(opened.currentVisibleIndex, 2, 'highlight must land on section 3 (index 2), not section 1 (index 0)');
    assert.equal(sections[opened.currentVisibleIndex ?? -1]?.nodeId, 'sec-3');
  }
});
