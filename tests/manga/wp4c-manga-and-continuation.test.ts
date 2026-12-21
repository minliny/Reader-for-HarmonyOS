import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mangaTileDecodeHeight, MANGA_ACTIVE_TILE_BYTES } from '../../entry/src/main/ets/common/reading/MangaTileGeometry.ts';
import type { MangaPreparedEntry } from '../../entry/src/main/ets/common/MangaContracts.ts';
import type { ShelfBook } from '../../entry/src/main/ets/app/ReaderCoreGatewayTypes.ts';
import type { ReaderRuntimeOwner } from '../../entry/src/main/ets/app/ReaderRuntimeOwner.ts';
import type { NativeLaunchDispatchPort } from '../../entry/src/main/ets/app/composition/ReaderNativeLaunchBridge.ts';
import type * as MangaControlPolicyModule from '../../entry/src/main/ets/features/manga/presentation/MangaControlPolicy.ts';
import type { ReaderContinuationPayload } from '../../entry/src/main/ets/app/ReaderContinuationState.ts';
import { createReadingImageResourcesFixture } from '../helpers/reading-image-resources-fixture.ts';
import {
  READING_COMMON_SPECIFIERS,
  READING_COMMON_SUFFIXES,
  STRICT_ABILITY_KIT_STUB,
  STRICT_ARKUI_WINDOW_METRICS_STUB,
  STRICT_BASIC_SERVICES_DEVICE_STUB,
  STRICT_CORE_NAPI_HOST_STUB,
  STRICT_EMPTY_RCP_STUB,
  STRICT_OHOS_URL_STUB,
  STRICT_SHA256_CRYPTO_STUB,
  createRealCoreHarmonyIndexResolver,
  createStrictOhosUtilStub,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
import { STRICT_HARMONY_PREFERENCES_STUB } from '../helpers/strict-harmony-preferences-stub.ts';

const hooks = registerStrictHarmonyHooks({
  loadEts: true,
  stripEtsDecorators: true,
  resolve: createRealCoreHarmonyIndexResolver(import.meta.url),
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '@ohos.util': createStrictOhosUtilStub({ uuidMode: 'sequence' }),
    '@ohos.file.fs': createStrictHarmonyFsStub(),
    '@ohos.file.statvfs': 'export default {};',
    '@ohos.file.picker': 'export default {};',
    '@ohos.file.fileuri': 'export default {};',
    '@ohos.app.ability.common': 'export default {};',
    '@ohos.data.preferences': STRICT_HARMONY_PREFERENCES_STUB,
    '@ohos.security.cryptoFramework': STRICT_SHA256_CRYPTO_STUB,
    '@ohos.url': STRICT_OHOS_URL_STUB,
    '@kit.AbilityKit': STRICT_ABILITY_KIT_STUB,
    '@kit.ArkUI': STRICT_ARKUI_WINDOW_METRICS_STUB,
    '@kit.BasicServicesKit': STRICT_BASIC_SERVICES_DEVICE_STUB,
    '@kit.RemoteCommunicationKit': STRICT_EMPTY_RCP_STUB,
    'libreader_core_napi.so': STRICT_CORE_NAPI_HOST_STUB,
  },
  suffixes: {
    '/ReaderRuntimeOwner': READING_COMMON_SUFFIXES['/ReaderRuntimeOwner'],
    '/ReaderKnockShareHost': `export class ReaderKnockShareHost {
      static setPayload() {}
      static clear() {}
      static setForeground() {}
    }`,
    '/ReadingEntryLifecycle': `export class ReadingEntryHost {
      static forRuntime() { return new ReadingEntryHost(); }
      async openLocal(selection, lease, resumeImmediately) {
        lease.changed({
          scopeId: 1,
          sessionGeneration: 1,
          book: {
            sourceId: selection.sourceId,
            sourceName: '本地书籍',
            bookId: selection.bookId,
            title: selection.title,
            author: selection.author,
            contentKind: selection.contentKind,
          },
          toc: [],
          inBookshelf: true,
          loadingMessage: '',
          catalogLoading: !resumeImmediately,
          verdict: !resumeImmediately ? 'verifying' : 'readable',
          candidateAdmissionActive: false,
          candidateAdmissionFailed: false,
        });
      }
      async openRemote(input, lease) {
        lease.changed({
          scopeId: 2,
          sessionGeneration: 2,
          book: {
            sourceId: input.seed.sourceId,
            sourceName: input.sourceName,
            bookId: input.seed.bookId,
            title: input.seed.title,
            author: input.seed.author,
            contentKind: input.seed.contentKind,
          },
          seed: input.seed,
          toc: [],
          inBookshelf: true,
          loadingMessage: '',
          catalogLoading: true,
          verdict: 'verifying',
          candidateAdmissionActive: false,
          candidateAdmissionFailed: false,
        });
      }
      async refreshDetailAcquisition() {}
      retire() {}
      preparePersisted() {}
    }`,
  },
});

const mangaControlPolicy: typeof MangaControlPolicyModule = await import(
  '../../entry/src/main/ets/features/manga/presentation/MangaControlPolicy.ts'
);
const { ReaderContinuationState } = await import(
  '../../entry/src/main/ets/app/ReaderContinuationState.ts'
);
const { MangaSessionController } = await import(
  '../../entry/src/main/ets/features/manga/application/MangaSession.ts'
);
const { ReaderNativeLaunchBridge } = await import(
  '../../entry/src/main/ets/app/composition/ReaderNativeLaunchBridge.ts'
);
const { ReaderNavigation } = await import(
  '../../entry/src/main/ets/app/navigation/ReaderNavigation.ts'
);
const { ReaderEntryStartupTrace } = await import(
  '../../entry/src/main/ets/common/ReaderStartupTrace.ts'
);
const { ReadingEntryPresentation } = await import(
  '../../entry/src/main/ets/features/reading/presentation/ReadingEntryPresentation.ets'
);
const { ReaderReadingEntryActions } = await import(
  '../../entry/src/main/ets/app/composition/ReaderReadingEntryActions.ets'
);
hooks.deregister();

function makeMangaPreparedEntry(displayHints?: { sourceImageStyle: string; fit?: 'width' | 'contain' }): MangaPreparedEntry {
  const ref = 'manga:wp4c:' + 'a'.repeat(64);
  return {
    chapter: {
      chapterIndex: 0,
      chapterTitle: 'Chapter 1',
      cached: true,
      pageStart: 0,
      totalPages: 1,
      manifest: {
        chapter: { sourceId: 's1', bookId: 'b1', chapterId: 'c1' },
        sourceRuleVersion: 'rules-v1',
        manifestVersion: 'manifest-v1',
        decodeRevision: 'identity-v1',
        pages: [{ pageId: 'p0', ordinal: 0, resourceRef: ref }],
        displayHints,
      },
      resources: [{ resourceRef: ref, request: { url: 'https://fixture.invalid/p0.png' } }],
    },
    progress: { token: { epoch: 1, revision: 0 }, location: null },
    targetOrdinal: 0,
    recoveryRequired: false,
  };
}

function makeLaunchPort(overrides: Partial<NativeLaunchDispatchPort>): NativeLaunchDispatchPort {
  return {
    canDispatch: () => true,
    shelfReady: () => true,
    shelfBooks: () => [],
    loadShelfBook: async () => undefined,
    continueReadingBook: () => undefined,
    openSearch: () => true,
    openImport: () => true,
    openShelfBook: () => true,
    openRemoteContinuation: () => true,
    ...overrides,
  };
}

test('resolveEffectiveMangaFit honors displayHints in source mode and user overrides in width/contain modes', () => {
  const resolveFit = (mangaControlPolicy as Record<string, unknown>).resolveEffectiveMangaFit as
    | ((fitMode: 'source' | 'width' | 'contain', hints?: { sourceImageStyle: string; fit?: 'width' | 'contain' }) => 'width' | 'contain')
    | undefined;
  assert.equal(typeof resolveFit, 'function', 'resolveEffectiveMangaFit must be exported');

  assert.equal(resolveFit!('source', { sourceImageStyle: 'SINGLE', fit: 'contain' }), 'contain');
  assert.equal(resolveFit!('source', { sourceImageStyle: 'FULL', fit: 'width' }), 'width');
  assert.equal(resolveFit!('source', undefined), 'width');
  assert.equal(resolveFit!('width', { sourceImageStyle: 'SINGLE', fit: 'contain' }), 'width');
  assert.equal(resolveFit!('contain', { sourceImageStyle: 'FULL', fit: 'width' }), 'contain');
});

test('MangaSessionController.displayHints exposes active chapter manifest displayHints', async () => {
  const controller = new MangaSessionController({
    request: async () => assert.fail('prepared fixture does not issue Core RPC'),
    imageResources: createReadingImageResourcesFixture({
      loadReadingImage: async () => ({
        pixelMap: undefined,
        fileUri: 'file:///p0.png',
        width: 800,
        height: 1200,
        intrinsicWidth: 800,
        intrinsicHeight: 1200,
        revision: '1',
      }),
    }),
  });
  try {
    await controller.openPrepared(makeMangaPreparedEntry({ sourceImageStyle: 'SINGLE', fit: 'contain' }));
    const getter = (controller as unknown as Record<string, unknown>).displayHints;
    assert.equal(typeof getter, 'function', 'MangaSessionController.displayHints() must be defined');
    assert.deepEqual((getter as () => unknown).call(controller), { sourceImageStyle: 'SINGLE', fit: 'contain' });
  } finally {
    await controller.close();
  }
});

test('the same visible regions adapt to viewport, fit and zoom without dropping a region', () => {
  const input = {
    geometryWidth: 1024, geometryHeight: 40960, tileHeight: 1024,
    viewportWidth: 360, viewportHeight: 800, fit: true, zoom: 1,
    firstVisibleRegion: 0, lastVisibleRegion: 39,
  };
  const fit = mangaControlPolicy.resolveMangaVisibleTileWindow(input);
  const width = mangaControlPolicy.resolveMangaVisibleTileWindow({ ...input, fit: false });
  const zoomed = mangaControlPolicy.resolveMangaVisibleTileWindow({ ...input, fit: false, zoom: 3 });
  const resized = mangaControlPolicy.resolveMangaVisibleTileWindow({ ...input, viewportHeight: 2000 });
  for (const result of [fit, width, zoomed, resized]) {
    assert.equal(result.totalRegions, 40);
    assert.deepEqual(result.tileIndexes, Array.from({ length: 40 }, (_, index) => index));
    assert.ok(result.decodeWidth! ** 2 * 4 * result.tileIndexes.length <= MANGA_ACTIVE_TILE_BYTES);
  }
  assert.ok(fit.decodeWidth! < resized.decodeWidth!);
  assert.ok(fit.decodeWidth! < width.decodeWidth!);
  const five = { ...input, fit: false, lastVisibleRegion: 4 };
  assert.ok(mangaControlPolicy.resolveMangaVisibleTileWindow({ ...five, zoom: 3 }).decodeWidth! >
    mangaControlPolicy.resolveMangaVisibleTileWindow(five).decodeWidth!);
});

test('the active controller loads above 24 strips below its byte limit and rejects an oversized native-resolution window', async () => {
  const loads: Array<{ tile: number; decodeWidth: number }> = [];
  const controller = new MangaSessionController({
    request: async () => assert.fail('prepared fixture does not issue Core RPC'),
    imageResources: createReadingImageResourcesFixture({
      loadReadingImage: async (_s, _b, _c, _v, _i, _u, _n, _cur, _ref, position,
        _version, _preview, _decode, _display, decodeTarget) => {
        const tile = Math.round((position ?? 0) * 40), width = decodeTarget?.width ?? 1024;
        loads.push({ tile, decodeWidth: width });
        return { pixelMap: undefined, fileUri: `file:///tile-${tile}-${width}.png`, width, height: width,
          intrinsicWidth: 1024, intrinsicHeight: 40960, revision: '1' };
      },
    }),
  });
  try {
    await controller.openPrepared(makeMangaPreparedEntry());
    const input = {
      geometryWidth: 1024, geometryHeight: 40960, tileHeight: 1024, viewportWidth: 360,
      viewportHeight: 800, fit: true, zoom: 1, firstVisibleRegion: 0, lastVisibleRegion: 39,
    };
    const window = mangaControlPolicy.resolveMangaVisibleTileWindow(input);
    const oversized = window.tileIndexes.map(tileIndex => ({ ordinal: 0, tileIndex }));
    await assert.rejects(() => controller.setTileWindow(oversized), /MANGA_TILE_WINDOW_BUDGET/);
    assert.equal(loads.length, 1);
    const requests = oversized.map(item => ({ ...item, decodeWidth: window.decodeWidth }));
    controller.setNativeViewportTiles(requests);
    await controller.setTileWindow(requests);
    const loaded = requests.map(({ tileIndex }) => controller.tile(0, tileIndex)?.image);
    assert.ok(loaded.every(tile => tile?.width === window.decodeWidth));
    assert.equal(loads.length, 41);
    assert.ok(loaded.reduce((sum, tile) => sum + tile!.width * tile!.height * 4, 0) <= MANGA_ACTIVE_TILE_BYTES);
    assert.equal(controller.pageGeometry(0)?.tileHeight, 1024, 'a low resolution result must not change the source crop grid');
    await assert.rejects(() => controller.setTileWindow([{ ordinal: 0, tileIndex: 40 }]), /MANGA_TILE_WINDOW_BUDGET/);
    assert.equal(mangaTileDecodeHeight(1024, 512, 32), 16);
  } finally {
    await controller.close();
  }
});

test('N05 includes the latest committed text or manga chapter in the outgoing continuation', (t) => {
  const bridge = new ReaderNativeLaunchBridge();
  t.after(() => { bridge.dispose(); ReaderContinuationState.clear(); });
  const entry = new ReadingEntryPresentation((book: { sourceId: string; bookId: string; title: string; author: string },
    chapterIndex: number) => bridge.syncActiveReading('reading', book, chapterIndex));
  const book = { sourceId: 'local', sourceName: '本地', bookId: 'b1', title: '接续测试', author: '作者' };
  const owner = { downloads: { setDownloadReadingProtection() {} } } as never;
  entry.book = book;
  entry.startReading(owner);
  bridge.syncActiveReading('reading', book, -1);
  const outgoingChapter = (): number | undefined => {
    const want: Record<string, Object> = {};
    assert.equal(ReaderContinuationState.writeToWantParam(want), true);
    assert.equal(ReaderContinuationState.stageFromWant(want), true);
    return ReaderContinuationState.consumeIncoming()?.chapterIndex;
  };
  entry.presentPreparedPage(1, false, () => ({ runtime: () => undefined, current: () => true, afterOpening: () => {} }));
  assert.equal(outgoingChapter(), 1, 'the first admitted page can precede directory projection');
  entry.toc = [2, 8].map(index => ({ index, title: `第${index}章` })) as never;
  entry.commitDirectoryChapter(owner, 2, '第2章', () => {});
  assert.equal(outgoingChapter(), 2);
  entry.commitDirectoryChapter(owner, 7, '不存在', () => {});
  assert.equal(outgoingChapter(), 2);
  entry.contentKind = 'manga';
  entry.commitMangaAdjacentChapter(owner, 8, '第8章', () => {});
  assert.equal(outgoingChapter(), 8);
  entry.endReading(owner);
  bridge.syncActiveReading('bookshelf', undefined, -1);
  assert.equal(ReaderContinuationState.writeToWantParam({}), false);
});

test('N05: ReaderNativeLaunchBridge forwards continuation.chapterIndex on shelf match and notifies when local book is missing', async () => {
  ReaderContinuationState.clear();
  try {
    const matchedBook: ShelfBook = {
      sourceId: 's1',
      bookId: 'b1',
      title: '接续测试',
      author: '作者',
      contentKind: 'text',
      addedAt: 1,
    };

    // Case A: shelf match forwards chapterIndex
    const shelfOpened: Array<{ book: ShelfBook; chapterIndex: number | undefined }> = [];
    const bridge = new ReaderNativeLaunchBridge();
    assert.equal(ReaderContinuationState.stageFromWant({
      readerContinuationPayload: JSON.stringify({
        version: 1,
        sourceId: 's1',
        bookId: 'b1',
        chapterIndex: 12,
        bookTitle: '接续测试',
      }),
    }), true);
    bridge.dispatchPending(makeLaunchPort({
      shelfBooks: () => [matchedBook],
      openShelfBook: (book: ShelfBook, chapterIndex?: number): boolean => {
        shelfOpened.push({ book, chapterIndex });
        return true;
      },
    }));
    assert.equal(shelfOpened.length, 1);
    assert.equal(shelfOpened[0].book.bookId, 'b1');
    assert.equal(shelfOpened[0].chapterIndex, 12);

    // Case B: local book missing notifies user cleanly and consumes incoming payload
    const unavailableCalls: Array<{ payload: ReaderContinuationPayload; reason: string }> = [];
    assert.equal(ReaderContinuationState.stageFromWant({
      readerContinuationPayload: JSON.stringify({
        version: 1,
        sourceId: 'local',
        bookId: 'local:missing',
        chapterIndex: 5,
        bookTitle: '本地缺失书',
      }),
    }), true);
    bridge.dispatchPending({
      ...makeLaunchPort({ shelfBooks: () => [] }),
      notifyContinuationUnavailable: (payload: ReaderContinuationPayload, reason: string): void => {
        unavailableCalls.push({ payload, reason });
      },
    } as NativeLaunchDispatchPort);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(unavailableCalls.length, 1);
    assert.equal(unavailableCalls[0].reason, 'localBookMissing');
    assert.equal(unavailableCalls[0].payload.bookId, 'local:missing');
    assert.equal(ReaderContinuationState.peekIncoming(), undefined);

    // Case C: remote book missing forwards full payload (including chapterIndex)
    const remoteOpened: ReaderContinuationPayload[] = [];
    assert.equal(ReaderContinuationState.stageFromWant({
      readerContinuationPayload: JSON.stringify({
        version: 1,
        sourceId: 's2',
        bookId: 'b2',
        chapterIndex: 7,
        bookTitle: '远端书',
      }),
    }), true);
    bridge.dispatchPending(makeLaunchPort({
      shelfBooks: () => [],
      openRemoteContinuation: (payload: ReaderContinuationPayload): boolean => {
        remoteOpened.push(payload);
        return true;
      },
    }));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(remoteOpened.length, 1);
    assert.equal(remoteOpened[0].chapterIndex, 7);
  } finally {
    ReaderContinuationState.clear();
  }
});

test('N05: ReaderReadingEntryActions.resumeShelf forwards continuation chapterIndex into entry.beginReading even before TOC loads', () => {
  const recordedChapters: Array<number | undefined> = [];
  const navigation = new ReaderNavigation();
  const owner = {
    downloads: { setDownloadReadingProtection: () => {} },
    mangaProbes: {},
    bookAcquisitions: () => ({ presentationContentKind: () => undefined }),
  } as unknown as ReaderRuntimeOwner;
  const entry = new ReadingEntryPresentation();
  const originalBeginReading = entry.beginReading.bind(entry);
  entry.beginReading = (argOwner, chapterIndex, proof, offlineId) => {
    recordedChapters.push(chapterIndex);
    originalBeginReading(argOwner, chapterIndex, proof, offlineId);
  };

  const actions = new ReaderReadingEntryActions(
    navigation,
    new ReaderEntryStartupTrace(),
    {
      runtime: () => owner,
      mounting: () => 1,
      entry: () => entry,
      search: () => ({
        host: { visibilityChanged: () => {} },
        admissionCandidates: () => [],
      } as never),
      sourceSwitch: () => ({ visible: false, pending: undefined, failureMessage: '' } as never),
      shelfBooks: () => [],
      removalPending: () => false,
      advance: () => navigation.advance().generation,
      show: (route) => navigation.show(route),
      bindReader: () => {},
      restoreReaderReturn: () => false,
      entryPorts: () => ({
        current: () => true,
        afterDetailLayout: async () => {}, projectionVisible: () => true,
        membership: () => ({ generation: 1, blocked: false, value: true }),
        confirmChapterPay: async () => false,
        cacheDecision: async () => false,
        notice: () => {},
        refreshShelf: () => {},
      }),
      sourceName: (id) => id,
      failure: () => {},
      afterOpening: (cb) => cb(),
      postFrame: (cb) => cb(),
      refreshNearEnd: () => {},
    },
  );

  // Local book continuation with TOC empty at cold resume time
  navigation.show('bookshelf');
  const localBook: ShelfBook = {
    sourceId: 'local',
    bookId: 'local:book-1',
    title: '本地接续',
    author: '作者',
    contentKind: 'text',
    addedAt: 1,
  };
  (actions as unknown as { resumeShelf: (b: ShelfBook, chapterIndex?: number) => void }).resumeShelf(localBook, 12);
  entry.finishReading(owner);
  navigation.show('bookshelf');

  // Online book continuation with TOC empty at cold resume time
  const onlineBook: ShelfBook = {
    sourceId: 's1',
    bookId: 'b1',
    title: '在线接续',
    author: '作者',
    contentKind: 'text',
    addedAt: 1,
  };
  (actions as unknown as { resumeShelf: (b: ShelfBook, chapterIndex?: number) => void }).resumeShelf(onlineBook, 9);

  entry.finishReading(owner);
  navigation.show('bookshelf');
  const bridge = new ReaderNativeLaunchBridge();
  ReaderContinuationState.clear();
  let projected: ShelfBook = { ...localBook, contentKind: 'audio' };
  const port = makeLaunchPort({
    shelfBooks: () => [projected],
    openShelfBook: (book, chapterIndex) => actions.resumeShelf(book, chapterIndex),
  });
  assert.equal(ReaderContinuationState.stageFromWant({ readerContinuationPayload: JSON.stringify({
    version: 1, sourceId: localBook.sourceId, bookId: localBook.bookId, bookTitle: localBook.title, chapterIndex: 23,
  }) }), true);
  bridge.dispatchPending(port);
  assert.equal(navigation.snapshot().route, 'bookshelf');
  assert.equal(ReaderContinuationState.peekIncoming()?.chapterIndex, 23);
  assert.deepEqual(recordedChapters, [12, 9]);

  projected = localBook;
  bridge.dispatchPending(port);
  assert.equal(ReaderContinuationState.peekIncoming(), undefined);
  assert.deepEqual(recordedChapters, [12, 9, 23]);
});
