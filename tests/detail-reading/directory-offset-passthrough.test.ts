import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { crc32 } from 'node:zlib';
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

function buildStoredZip(files: Array<{ name: string; content: string }>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBuf = Buffer.from(file.name, 'utf8');
    const dataBuf = Buffer.from(file.content, 'utf8');
    const crc = crc32(dataBuf) >>> 0;

    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(dataBuf.length, 18);
    local.writeUInt32LE(dataBuf.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    nameBuf.copy(local, 30);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(dataBuf.length, 20);
    central.writeUInt32LE(dataBuf.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);

    localParts.push(local, dataBuf);
    centralParts.push(central);
    offset += local.length + dataBuf.length;
  }

  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, ...centralParts, eocd]);
}

function buildSameChapterThreeSectionEpub(): Buffer {
  const sec1 = 'a'.repeat(600);
  const sec2 = 'b'.repeat(600);
  const sec3 = 'c'.repeat(120);
  return buildStoredZip([
    { name: 'mimetype', content: 'application/epub+zip' },
    {
      name: 'META-INF/container.xml',
      content: '<?xml version="1.0" encoding="UTF-8"?>' +
        '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">' +
        '<rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>' +
        '</container>',
    },
    {
      name: 'OEBPS/content.opf',
      content: '<?xml version="1.0" encoding="UTF-8"?>' +
        '<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">' +
        '<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">' +
        '<dc:identifier id="uid">urn:uuid:three-section-same-chapter</dc:identifier>' +
        '<dc:title>同章三节测试书</dc:title>' +
        '<dc:language>zh</dc:language>' +
        '</metadata>' +
        '<manifest>' +
        '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>' +
        '<item id="one" href="one.xhtml" media-type="application/xhtml+xml"/>' +
        '</manifest>' +
        '<spine><itemref idref="one"/></spine>' +
        '</package>',
    },
    {
      name: 'OEBPS/nav.xhtml',
      content: '<?xml version="1.0" encoding="UTF-8"?>' +
        '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">' +
        '<head><title>TOC</title></head>' +
        '<body><nav epub:type="toc"><ol>' +
        '<li><span>Part</span><ol>' +
        '<li><a href="one.xhtml">Sec1</a><ol>' +
        '<li><a href="one.xhtml#s2"><img alt="Sec2"/></a></li>' +
        '<li><a href="one.xhtml#s3"><img alt="Sec3"/></a></li>' +
        '</ol></li>' +
        '<li><span>Other</span></li>' +
        '</ol></li>' +
        '</ol></nav></body></html>',
    },
    {
      name: 'OEBPS/one.xhtml',
      content: '<?xml version="1.0" encoding="UTF-8"?>' +
        '<html xmlns="http://www.w3.org/1999/xhtml">' +
        '<head><title>Chapter 1</title></head>' +
        `<body><p>${sec1}</p><p id="s2">${sec2}</p><p id="s3">${sec3}</p></body></html>`,
    },
  ]);
}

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

let mockRestoredPosition: { kind: 'restored'; progress: { chapterIndex: number; chapterProgress: number; chapterOffset: number } } | { kind: 'none' } = {
  kind: 'none',
};

(globalThis as Record<string, unknown>)['__testReadDirectoryPosition'] = () => mockRestoredPosition;

const { createRealCoreCliRuntime } = await import('../helpers/real-core-cli-runtime.ts');
const { readerControlFrame } = await import('../../entry/src/main/ets/features/reading/ui/ReaderControlDirectoryHost.ets');
const { ReadingRenderState } = await import('../../entry/src/main/ets/features/reading/ui/ReadingRenderState.ets');
const {
  advanceReaderControlSession,
  createReaderControlSessionState,
  openReaderControlSession,
} = await import('../../entry/src/main/ets/features/reading/presentation/ReaderControlState.ts');
const { createReaderTtsState } = await import('../../entry/src/main/ets/features/reading/application/ReaderTtsState.ts');
const { ReaderRuntimeOwner } = await import('../../entry/src/main/ets/app/ReaderRuntimeOwner.ts');
const { ReadingEntryPresentation } = await import('../../entry/src/main/ets/features/reading/presentation/ReadingEntryPresentation.ets');
const { ReadingCommit } = await import('../../entry/src/main/ets/features/reading/application/ReadingCommit.ts');
const { ReadingCommitPresentation } = await import('../../entry/src/main/ets/features/reading/presentation/ReadingCommitPresentation.ets');
const { ReaderDirectoryNavigationGateway, openReaderDirectoryNavigation } =
  await import('../../entry/src/main/ets/features/reading/application/ReaderDirectoryNavigation.ts');

hooks.deregister();

const hiddenTtsState = createReaderTtsState(false);

function visibleControlSession() {
  const opened = openReaderControlSession(createReaderControlSessionState(), 0);
  return advanceReaderControlSession(opened, 1, opened.epoch);
}

function createControlHarness(navigationMode: 'page' | 'continuous', startScalar: number, bookId: string) {
  const renderState = new ReadingRenderState();
  renderState.chrome.viewportWidth = 390;
  renderState.chrome.viewportHeight = 844;
  renderState.chrome.chapterTitle = 'Sec3';
  renderState.chrome.controlSession = visibleControlSession() as never;
  renderState.chrome.readerSettingsSnapshot = {
    ...renderState.chrome.readerSettingsSnapshot,
    navigationMode,
  } as never;
  renderState.chrome.tocEntries = [{ index: 0, title: 'Sec1', navigable: true }];
  renderState.session.mounted = true;
  renderState.published.mounted = true;
  renderState.published.activeChapterIndex = 0;
  renderState.published.currentChapter = { chapterIndex: 0, chapterTitle: 'Sec3' } as never;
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
  const stableBookmarkIdentity = { sourceId: 'local', bookId, bookName: '同章三节测试书', bookAuthor: '' };
  const route = {
    appForeground: () => true,
    windowChromeActive: () => true,
    exitRequested: () => false,
    externalInputCurrent: () => true,
    readerAppScheme: () => 'day',
    sourceId: () => 'local',
    bookId: () => bookId,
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

function createRealCoreGateway(cliRuntime: { request: (method: string, params?: Record<string, unknown>) => Promise<unknown> }) {
  return new ReaderDirectoryNavigationGateway({
    supportsCoreCapability: (capability: string) =>
      capability === 'reading.directory.view.v2' || capability === 'reading.directory.view.v1',
    request: (method: string, params?: Record<string, unknown>) => cliRuntime.request(method, params),
  } as never);
}

test('real Core EPUB same-chapter 3-section floor-locate across control bar, full directory, reuse, descending, search, and collapsed parent', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'reader-epub-locate-'));
  const cliRuntime = await createRealCoreCliRuntime({ dataDirectory: dir });
  t.after(async () => {
    await cliRuntime.close();
    await rm(dir, { recursive: true, force: true });
  });

  const epubBytes = buildSameChapterThreeSectionEpub();
  const bookId = `local:${createHash('sha256').update(epubBytes).digest('hex')}`;
  await cliRuntime.request('local_book.import', {
    bookId,
    fileName: 'three-sections.epub',
    format: 'epub',
    bytesBase64: epubBytes.toString('base64'),
  });

  const gateway = createRealCoreGateway(cliRuntime);

  // Cold open base view at offset 0 to read real Core section offsets and node IDs.
  const baseView = await openReaderDirectoryNavigation(gateway, {
    sourceId: 'local',
    bookId,
    chapterIndex: 0,
    chapterOffsetScalar: 0,
    locateCurrent: true,
    limit: 50,
  }, () => true, () => {});
  assert.equal(baseView?.status, 'ready');
  assert.ok(baseView && baseView.status === 'ready');

  const nodeByTitle = (title: string, nodes = baseView.nodes) => {
    const found = nodes.find((node) => node.title === title);
    assert.ok(found, `expected directory node titled ${title}`);
    return found;
  };
  const partNode = nodeByTitle('Part');
  const sec1Node = nodeByTitle('Sec1');
  const sec2Node = nodeByTitle('Sec2');
  const sec3Node = nodeByTitle('Sec3');

  const off2 = sec2Node.chapterOffsetScalar;
  const off3 = sec3Node.chapterOffsetScalar;
  assert.ok(typeof off2 === 'number' && off2 > 0, `expected Sec2 offset > 0, got ${String(off2)}`);
  assert.ok(typeof off3 === 'number' && off3 > off2, `expected Sec3 offset > Sec2 (${off2}), got ${String(off3)}`);
  assert.equal(baseView.nodes[baseView.currentVisibleIndex ?? -1]?.nodeId, sec1Node.nodeId, 'offset 0 must locate Sec1');

  // 1. Control-bar directory entry forwards real chapterOffsetScalar (paged & continuous)
  const paged = createControlHarness('page', off3, bookId);
  const framePaged = readerControlFrame(paged.inputs as never, undefined, hiddenTtsState);
  assert.equal(framePaged.document.chapterOffsetScalar, off3, 'ReaderControlDocumentSnapshot must carry paged currentPage.startScalar');

  paged.renderState.published.currentPage = { startScalar: off3, endScalar: off3 + 180 } as never;
  const frameSame = readerControlFrame(paged.inputs as never, framePaged as never, hiddenTtsState);
  assert.equal(frameSame.document, framePaged.document, 'identical chapterOffsetScalar must reuse previous document snapshot');

  paged.renderState.published.currentPage = { startScalar: off2, endScalar: off2 + 180 } as never;
  const frameChanged = readerControlFrame(paged.inputs as never, framePaged as never, hiddenTtsState);
  assert.notEqual(frameChanged.document, framePaged.document, 'changed chapterOffsetScalar must produce a new document snapshot');
  assert.equal(frameChanged.document.chapterOffsetScalar, off2);

  const continuous = createControlHarness('continuous', off3 + 80.7, bookId);
  const frameContinuous = readerControlFrame(continuous.inputs as never, undefined, hiddenTtsState);
  assert.equal(frameContinuous.document.chapterOffsetScalar, off3 + 80, 'ReaderControlDocumentSnapshot must floor continuousVisibleScalar');

  const negative = createControlHarness('page', -15, bookId);
  const frameNeg = readerControlFrame(negative.inputs as never, undefined, hiddenTtsState);
  assert.equal(frameNeg.document.chapterOffsetScalar, 0);

  // Verify control-bar UI wiring forwards currentChapterOffsetScalar to ReaderCatalogContent
  const panelModuleSrc = readSource('entry/src/main/ets/features/reading/ui/ReaderControlPanelModuleContent.ets');
  const controlDirSrc = readSource('entry/src/main/ets/features/reading/ui/ReaderControlDirectoryContent.ets');
  assert.match(panelModuleSrc, /currentChapterOffsetScalar:\s*\$\$\.scene\.facts\(\)\.document\.chapterOffsetScalar\b/);
  assert.match(controlDirSrc, /@Prop\s+currentChapterOffsetScalar:\s*number\s*=\s*0\b/);
  assert.match(controlDirSrc, /ReaderCatalogContent\(\{[\s\S]*currentChapterOffsetScalar:\s*this\.currentChapterOffsetScalar\b/);

  // 2. Real Core floor-locate across cold open / same-view reuse via control-bar snapshot offsets
  const locateCases: Array<[number, string]> = [
    [0, sec1Node.nodeId],
    [off2 - 1, sec1Node.nodeId],
    [off2, sec2Node.nodeId],
    [off3, sec3Node.nodeId],
    [off3 + 1, sec3Node.nodeId],
    [frameContinuous.document.chapterOffsetScalar ?? 0, sec3Node.nodeId], // off3 + 80
  ];
  for (const [offset, expectedNodeId] of locateCases) {
    const view = await openReaderDirectoryNavigation(gateway, {
      sourceId: 'local',
      bookId,
      chapterIndex: 0,
      chapterOffsetScalar: offset,
      locateCurrent: true,
      limit: 50,
    }, () => true, () => {});
    assert.equal(view?.status, 'ready');
    assert.ok(view && view.status === 'ready');
    assert.equal(
      view.nodes[view.currentVisibleIndex ?? -1]?.nodeId,
      expectedNodeId,
      `offset ${offset} (off2=${off2}, off3=${off3}) must locate ${expectedNodeId}`,
    );
  }

  // 3. Full directory entry: detail position projection + ReadingCommit via real ReadingEntryHost.forRuntime
  mockRestoredPosition = {
    kind: 'restored',
    progress: { chapterIndex: 0, chapterProgress: 0.72, chapterOffset: off3 + 1 },
  };
  const entry = new ReadingEntryPresentation();
  const book = { sourceId: 'local', sourceName: '本地书籍', bookId, title: '同章三节测试书', author: '' };
  entry.book = book;
  entry.toc = [
    { index: 0, title: 'Sec1', navigable: true },
    { index: 1, title: '第二章', navigable: true },
  ];
  const runtime = Object.assign(ReaderRuntimeOwner.install(), {
    currentLibraryActivationChecker: () => () => true,
    admitsDirectoryState: () => true,
  });
  const host = entry.currentHost(runtime);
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
  const projected = await host.loadDirectoryPosition('local', bookId, () => true);
  assert.equal(projected?.chapterIndex, 0);
  assert.equal(projected?.chapterOffset, off3 + 1);

  entry.projectDetailDirectoryPosition(runtime as never, [], () => true);
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(entry.directoryCurrentChapterIndex, 0);
  assert.equal(entry.directoryCurrentChapterOffsetScalar, off3 + 1);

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
  commits.accept(new ReadingCommit('local', bookId, 0, off3 + 80, 0.85, 1, 1));
  assert.equal(entry.directoryCurrentChapterOffsetScalar, off3 + 80);

  const fullOpened = await openReaderDirectoryNavigation(gateway, {
    sourceId: 'local',
    bookId,
    chapterIndex: entry.directoryCurrentChapterIndex,
    chapterOffsetScalar: Math.max(0, Math.floor(entry.directoryCurrentChapterOffsetScalar ?? 0)),
    locateCurrent: true,
    limit: 50,
  }, () => true, () => {});
  assert.equal(fullOpened?.status, 'ready');
  assert.ok(fullOpened && fullOpened.status === 'ready');
  assert.equal(fullOpened.nodes[fullOpened.currentVisibleIndex ?? -1]?.nodeId, sec3Node.nodeId);

  // Switching chapter and resetting position both clear offset to 0
  entry.sessionActive = true;
  entry.commitDirectoryChapter({ downloads: { setDownloadReadingProtection: () => {} } } as never, 1, '第二章', () => {});
  assert.equal(entry.directoryCurrentChapterIndex, 1);
  assert.equal(entry.directoryCurrentChapterOffsetScalar, 0);
  entry.setDirectoryPosition(0, 'Sec1', -1, 0.72, off3);
  entry.resetDirectoryPosition();
  assert.equal(entry.directoryCurrentChapterOffsetScalar, 0);

  // Verify full-directory UI wiring
  const retainedSrc = readSource('entry/src/main/ets/app/composition/RetainedReaderScene.ets');
  const detailSrc = readSource('entry/src/main/ets/features/reading/ui/DetailDirectoryScene.ets');
  const shellSrc = readSource('entry/src/main/ets/features/reading/ui/ReaderShell.ets');
  const destSrc = readSource('entry/src/main/ets/features/reading/ui/ReaderDirectoryDestination.ets');
  const fullSrc = readSource('entry/src/main/ets/features/reading/ui/ReaderFullDirectory.ets');
  assert.match(retainedSrc, /directoryCurrentChapterOffsetScalar:\s*this\.reading\.directoryCurrentChapterOffsetScalar\b/);
  assert.match(detailSrc, /currentChapterOffsetScalar:\s*this\.paint\.currentChapterOffsetScalar\b/);
  assert.match(shellSrc, /@Prop\s+directoryCurrentChapterOffsetScalar:\s*number\s*=\s*0\b/);
  assert.match(shellSrc, /currentChapterOffsetScalar:\s*this\.directoryCurrentChapterOffsetScalar\b/);
  assert.match(destSrc, /@Prop\s+currentChapterOffsetScalar:\s*number\s*=\s*0\b/);
  assert.match(destSrc, /currentChapterOffsetScalar:\s*this\.currentChapterOffsetScalar\b/);
  assert.match(fullSrc, /@Prop\s+currentChapterOffsetScalar:\s*number\s*=\s*0\b/);
  assert.match(fullSrc, /ReaderCatalogContent\(\{[\s\S]*currentChapterOffsetScalar:\s*this\.currentChapterOffsetScalar\b/);

  // 4. Descending order locates Sec3
  const descendingView = await openReaderDirectoryNavigation(gateway, {
    sourceId: 'local',
    bookId,
    chapterIndex: 0,
    chapterOffsetScalar: off3 + 80,
    descending: true,
    locateCurrent: true,
    limit: 50,
  }, () => true, () => {});
  assert.equal(descendingView?.status, 'ready');
  assert.ok(descendingView && descendingView.status === 'ready');
  assert.equal(descendingView.nodes[descendingView.currentVisibleIndex ?? -1]?.nodeId, sec3Node.nodeId);

  // 5. Search locates Sec3
  const searchView = await openReaderDirectoryNavigation(gateway, {
    sourceId: 'local',
    bookId,
    chapterIndex: 0,
    chapterOffsetScalar: off3 + 1,
    query: 'Sec3',
    locateCurrent: true,
    limit: 50,
  }, () => true, () => {});
  assert.equal(searchView?.status, 'ready');
  assert.ok(searchView && searchView.status === 'ready');
  assert.equal(searchView.nodes[searchView.currentVisibleIndex ?? -1]?.nodeId, sec3Node.nodeId);

  // 6. Collapsed parent: raw gateway.open reports nearest visible ancestor;
  //    openReaderDirectoryNavigation with locateCurrent auto-expands to highlight Sec3.
  const collapsedSec1View = await gateway.open({
    sourceId: 'local',
    bookId,
    chapterIndex: 0,
    chapterOffsetScalar: off3 + 80,
    collapsedNodeIds: [sec1Node.nodeId],
    limit: 50,
  }, () => true);
  assert.equal(collapsedSec1View.status, 'ready');
  assert.ok(collapsedSec1View.status === 'ready');
  assert.equal(collapsedSec1View.currentVisibleIndex, undefined);
  assert.equal(collapsedSec1View.currentAncestorNodeId, sec1Node.nodeId);

  const collapsedPartView = await gateway.open({
    sourceId: 'local',
    bookId,
    chapterIndex: 0,
    chapterOffsetScalar: off3 + 80,
    collapsedNodeIds: [partNode.nodeId],
    limit: 50,
  }, () => true);
  assert.equal(collapsedPartView.status, 'ready');
  assert.ok(collapsedPartView.status === 'ready');
  assert.equal(collapsedPartView.currentVisibleIndex, undefined);
  assert.equal(collapsedPartView.currentAncestorNodeId, partNode.nodeId);

  const expandedToCurrentView = await openReaderDirectoryNavigation(gateway, {
    sourceId: 'local',
    bookId,
    chapterIndex: 0,
    chapterOffsetScalar: off3 + 80,
    collapsedNodeIds: [partNode.nodeId],
    locateCurrent: true,
    limit: 50,
  }, () => true, () => {});
  assert.equal(expandedToCurrentView?.status, 'ready');
  assert.ok(expandedToCurrentView && expandedToCurrentView.status === 'ready');
  assert.equal(expandedToCurrentView.nodes[expandedToCurrentView.currentVisibleIndex ?? -1]?.nodeId, sec3Node.nodeId);
});
