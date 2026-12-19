import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { createReadingImageResourcesFixture } from '../helpers/reading-image-resources-fixture.ts';
import { STRICT_HARMONY_FS_STUB } from '../helpers/atomic-file-fs-stub.ts';
import { READING_COMMON_SPECIFIERS, READING_COMMON_SUFFIXES, registerStrictHarmonyHooks } from '../helpers/strict-harmony-hooks.ts';
import { resolveMangaVisibleTileWindow } from '../../entry/src/main/ets/features/manga/presentation/MangaControlPolicy.ts';
import { ReaderNavigation } from '../../entry/src/main/ets/app/navigation/ReaderNavigation.ts';
import type { ReaderDirectoryTargetProof } from '../../entry/src/main/ets/common/reading/ReaderDirectoryTargetProof.ts';
import type { ReaderBookmarkAnchorRequest } from '../../entry/src/main/ets/features/reading/presentation/ReaderBookmarkProjection.ts';

const hooks = registerStrictHarmonyHooks({
  loadEts: true, stripEtsDecorators: true,
  specifiers: { ...READING_COMMON_SPECIFIERS, '@ohos.file.fs': STRICT_HARMONY_FS_STUB },
  suffixes: READING_COMMON_SUFFIXES,
});
const { ReaderRuntimeOwner } = await import('../../entry/src/main/ets/app/ReaderRuntimeOwner');
const { ReaderEntryStartupTrace } = await import('../../entry/src/main/ets/common/ReaderStartupTrace.ts');
const { ReadingEntryPresentation } = await import('../../entry/src/main/ets/features/reading/presentation/ReadingEntryPresentation.ets');
const { ReaderReadingEntryActions } = await import('../../entry/src/main/ets/app/composition/ReaderReadingEntryActions.ets');
const { registerRuntimeOwnerAccessors } = await import('../../entry/src/main/ets/app/ReaderRuntimeIdentity.ts');
registerRuntimeOwnerAccessors(ReaderRuntimeOwner.current, ReaderRuntimeOwner.isCurrent);
hooks.deregister();

for (const first of [0, 8]) {
  test(`漫画分块预算不补齐视口外区域：${first} 到 ${first + 1}`, () => {
    const window = resolveMangaVisibleTileWindow({
      geometryWidth: 1024, geometryHeight: 10240, tileHeight: 1024,
      viewportWidth: 360, viewportHeight: 720, fit: false, zoom: 1,
      firstVisibleRegion: first, lastVisibleRegion: first + 1,
    });
    assert.equal(window.totalRegions, 10);
    assert.equal(window.windowBudget, 8);
    assert.deepEqual(window.tileIndexes, [first, first + 1]);
  });
}

function remoteDetailJourney(t: TestContext, onReaderPublished?: (entry: InstanceType<typeof ReadingEntryPresentation>) => void) {
  const navigation = new ReaderNavigation();
  const entry = new ReadingEntryPresentation();
  const owner = Object.assign(ReaderRuntimeOwner.install({} as never), {
    imageResources: createReadingImageResourcesFixture(),
    downloads: { setDownloadReadingProtection: () => {} },
    readingEntryPreparations: () => ({ setPaused: () => {} }),
    bookAcquisitions: () => ({ setPreparationVisible: () => {} }),
  });
  t.after(() => { entry.retire(); owner.retire(); });
  const actions = new ReaderReadingEntryActions(navigation, new ReaderEntryStartupTrace(), {
    runtime: () => owner, mounting: () => 1, entry: () => entry,
    search: () => ({ host: { visibilityChanged: () => {} }, admissionCandidates: () => [] } as never),
    sourceSwitch: () => ({ pending: undefined, failureMessage: '' } as never),
    shelfBooks: () => [], removalPending: () => false,
    advance: () => { entry.retire(); actions.retirePreparation(); return navigation.advance().generation; },
    show: route => {
      navigation.show(route);
      if (route === 'reading') onReaderPublished?.(entry);
    }, bindReader: () => {}, restoreReaderReturn: () => false,
    entryPorts: () => {
      const generation = navigation.snapshot().generation;
      return {
        current: () => generation === navigation.snapshot().generation, projectionVisible: () => true,
        membership: () => ({ generation: 1, blocked: false, value: false }),
        confirmChapterPay: async () => false, cacheDecision: async () => false,
        notice: () => {}, refreshShelf: () => {},
      };
    },
    sourceName: id => id, failure: title => assert.fail(title), afterOpening: cb => cb(),
    postFrame: cb => cb(), refreshNearEnd: () => {},
  });
  const open = (chapter?: number, bookId = 'b1') => {
    actions.openRemoteDetail({
      seed: { sourceId: 's1', bookId, title: '接续', author: '', detailUrl: bookId, contentKind: 'text' },
      sourceName: '源',
    }, 'bookshelf', undefined, undefined, chapter);
    assert.equal(navigation.snapshot().route, 'detail');
    assert.equal(entry.book?.bookId, bookId);
    assert.equal(entry.sessionActive, false);
    assert.equal(entry.requestedChapterIndex, undefined);
  };
  return { navigation, entry, actions, open, owner };
}

test('非在架线上接续先到详情，目录加载前开始阅读只消费最后一次接续', t => {
  const { actions, entry, navigation, open, owner } = remoteDetailJourney(t);
  open(3);
  open(7);
  assert.equal(entry.toc.length, 0);
  actions.openReading(undefined);
  assert.equal(navigation.snapshot().route, 'reading');
  assert.equal(entry.requestedChapterIndex, 7);
  entry.finishReading(owner);
  navigation.show('detail');
  actions.openReading(undefined);
  assert.equal(entry.sessionActive, true);
  assert.equal(entry.requestedChapterIndex, undefined);
});

test('目录显式第 0 章优先于接续，返回详情不再续读原章', t => {
  const { actions, entry, navigation, open, owner } = remoteDetailJourney(t);
  open(7);
  entry.toc = [{ index: 0, title: '首章', navigable: true, downloadState: 'unknown' }];
  navigation.openDirectory('detail', () => true);
  actions.openReading(0);
  assert.equal(entry.requestedChapterIndex, 0);
  entry.finishReading(owner);
  navigation.show('detail');
  actions.openReading(undefined);
  assert.equal(entry.sessionActive, true);
  assert.equal(entry.requestedChapterIndex, undefined);
});

test('详情目录点击在发布阅读路由前交接唯一的精确章节请求', t => {
  const observed: Array<{ chapter: number | undefined; bookmark: ReaderBookmarkAnchorRequest | undefined }> = [];
  const { actions, entry, navigation, open } = remoteDetailJourney(t, reading => {
    observed.push({ chapter: reading.requestedChapterIndex, bookmark: reading.requestedBookmarkAnchor });
  });
  open(0);
  entry.toc = [
    { index: 0, title: '首章', navigable: true, downloadState: 'unknown' },
    { index: 1, title: '第二章 校验', navigable: true, downloadState: 'unknown' },
  ];
  navigation.openDirectory('detail', () => entry.prepareDirectory(false));
  const proof: ReaderDirectoryTargetProof = {
    sourceId: 's1', bookId: 'b1', chapterIndex: 1, url: 'chapter-1',
    catalogRevision: 'catalog-a', structureRevision: 'structure-a', nodeId: 'second',
  };
  entry.selectDirectoryTarget(1, 0, undefined, proof, {
    openReading: (chapter, directoryProof, bookmark?: ReaderBookmarkAnchorRequest) =>
      actions.openReading(chapter, directoryProof, 'detail', bookmark),
    revealReading: () => assert.fail('unexpected reader reveal'),
    changeChapter: () => assert.fail('unexpected active reader chapter change'),
    unresolvedBookmark: () => assert.fail('unexpected bookmark rejection'),
  });
  assert.equal(navigation.snapshot().route, 'reading');
  assert.equal(observed.length, 1);
  assert.equal(observed[0].chapter, undefined);
  assert.equal(observed[0].bookmark?.chapterIndex, 1);
  assert.equal(observed[0].bookmark?.directoryTargetProof, proof);
  assert.equal(entry.requestedBookmarkAnchor, observed[0].bookmark);
});

for (const path of ['同书重开', '换书', '自动恢复', '未知目录章']) {
  test(`${path}不使用原详情接续章节`, t => {
    const { actions, entry, navigation, open, owner } = remoteDetailJourney(t);
    open(7);
    if (path === '同书重开') {
      actions.retirePreparation();
      entry.leaveDetail(owner);
      navigation.show('bookshelf');
      open();
    } else if (path === '换书') open(undefined, 'b2');
    else if (path === '未知目录章') {
      actions.openReading(99);
      assert.equal(entry.sessionActive, false);
    }
    actions.openReading(undefined, undefined, path === '自动恢复' ? 'resume' : 'detail');
    assert.equal(entry.sessionActive, true);
    assert.equal(entry.requestedChapterIndex, undefined);
  });
}
