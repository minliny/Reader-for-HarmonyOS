import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import type { MangaChapterIdentity } from '../../entry/src/main/ets/common/MangaContracts.ts';
import type { LocalReadingTocEntry } from '../../entry/src/main/ets/common/reading/LocalReadingFlowTypes.ts';
import type { RemoteReadingSession } from '../../entry/src/main/ets/common/reading/ReadingFlowTypes.ts';
import type { ReaderDirectoryScene } from '../../entry/src/main/ets/features/reading/presentation/ReaderDirectoryOperations.ts';

const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    const stub = specifier === '@reader/core-harmony' ?
      'export class ReaderCoreRequestError extends Error {}; export const isReaderCoreTransactionPendingError = () => false;' :
      specifier === '@kit.PerformanceAnalysisKit' ?
        'export const hilog = { info() {}, warn() {}, error() {}, debug() {} };' :
        specifier.startsWith('@ohos.') || specifier.startsWith('@kit.') ? 'export default {};' : undefined;
    return stub === undefined ? nextResolve(specifier, context) :
      { url: `data:text/javascript,${encodeURIComponent(stub)}`, shortCircuit: true };
  },
});
const { ReaderDirectoryOperations } = await import('../../entry/src/main/ets/features/reading/presentation/ReaderDirectoryOperations.ts');
hooks.deregister();

function fixture(reading = false) {
  const identity = { sourceId: 'fixture-source', bookId: 'fixture-book' };
  const session: RemoteReadingSession = {
    identity, contentKind: 'manga', acquisitionMode: 'offline', sourceVersion: 'rule',
    catalogVersion: 'directory', detailUrl: 'https://example.test/book', tocUrl: 'https://example.test/toc',
    book: { title: 'Comic', author: 'Author' }, continuationVariables: [], hostRequirements: [],
    entries: [0, 1].map(index => ({ index, title: `chapter ${index}`, url: `https://example.test/chapter/${index}`, variables: [] })),
  };
  const owners = session.entries.map(entry => ({ ...identity, chapterId: entry.url }));
  const versions = ['chapter-0-v1', 'chapter-1-v1'];
  const retained = new Map(owners.map((owner, index) => [owner.chapterId, versions[index]]));
  const disk = new Set(versions);
  const releases: string[] = [], removals: string[] = [], feedback: string[] = [];
  let protectedVersion: string | undefined;
  const runtime = {
    supportsCoreCapability: (capability: string) => capability === 'manga.offline.v1',
    listMangaDownloadChapters: async () => owners,
    listMangaDownloadVersions: async (chapter: MangaChapterIdentity) =>
      [...disk].filter(version => version.startsWith(`chapter-${owners.findIndex(owner => owner.chapterId === chapter.chapterId)}-`)),
    deleteMangaDownload: async (chapter: MangaChapterIdentity, version: string) => {
      assert.ok(owners.some(owner => owner.chapterId === chapter.chapterId));
      removals.push(version);
      return version === protectedVersion ? false : disk.delete(version);
    },
    async request(method: string, params: Record<string, unknown> = {}) {
      if (method === 'cache.book.status') return { data: { ...identity, chapters: session.entries.map((entry, index) => ({
        chapterIndex: entry.index, title: entry.title, url: entry.url, navigable: true, state: 'cached',
        mangaManifestVersion: versions[index],
      })) } };
      if (method === 'manga.retention.list') return { data: { retentions: owners.flatMap(chapter => {
        const manifestVersion = retained.get(chapter.chapterId);
        return manifestVersion === undefined ? [] : [{ chapter, manifestVersion, retainedAt: 1 }];
      }) } };
      if (method === 'manga.retention.set') {
        const chapter = params.chapter as MangaChapterIdentity;
        assert.deepEqual(chapter, owners.find(owner => owner.chapterId === chapter.chapterId));
        assert.equal(params.retain, false);
        retained.delete(chapter.chapterId);
        releases.push(chapter.chapterId);
        return { data: { retention: null } };
      }
      throw new Error(`unexpected request ${method}`);
    },
  };
  let scene: ReaderDirectoryScene = {
    owner: runtime as never, session, book: { ...identity, ...session.book } as never, retired: false,
    mount: 1, navigation: 2, presentation: 3, sessionGeneration: 4,
    directoryVisible: true, acceptsProjection: true, foreground: true, reading, offlineBusy: false,
  };
  let entries: LocalReadingTocEntry[] = session.entries;
  let afterExit: (() => void) | undefined;
  let nextFeedback: (() => void) | undefined;
  const operations = new ReaderDirectoryOperations({
    scene: () => scene, ownsRuntime: owner => owner === scene.owner,
    currentEntries: () => entries, replaceEntries: next => { entries = next; },
    publishBookmarks() {}, publishOffline() {}, refreshMangaDirectory() {}, openDownloadProgress() {},
    feedback: message => { feedback.push(message); nextFeedback?.(); },
    canExitReader: () => true, afterReaderExitInDetail: action => { afterExit = action; },
    confirmOfflineClear: () => assert.fail('ordinary cache clear must remain independent'),
    diagnostic() {},
  });
  return {
    operations, disk, releases, removals, feedback, owners,
    changeVersion: (index: number): void => { versions[index] = `chapter-${index}-v2`; },
    protect: (version: string): void => { protectedVersion = version; },
    exit: (): Promise<void> => {
      assert.ok(afterExit);
      scene = { ...scene, reading: false, navigation: 9, session: { ...session, entries: session.entries.slice() } };
      return new Promise(resolve => { nextFeedback = resolve; afterExit!(); });
    },
  };
}

test('manga reading menus release selected and whole-book retention while keeping the image files', async () => {
  const run = fixture();
  assert.ok((await run.operations.loadMangaActions(0)).some(action => action.id === 'releaseRetention'));
  await run.operations.performMangaAction('releaseRetention', 0);
  assert.deepEqual(run.releases, [run.owners[0].chapterId]);
  assert.deepEqual([...run.disk], ['chapter-0-v1', 'chapter-1-v1']);
  const whole = fixture();
  await whole.operations.loadMangaActions();
  await whole.operations.performMangaAction('releaseRetention');
  assert.deepEqual(whole.releases, whole.owners.map(owner => owner.chapterId));
  assert.deepEqual(whole.removals, []);
});

test('manga reading menus delete selected and whole-book editions while preserving a protected version', async () => {
  const single = fixture();
  await single.operations.loadMangaActions(0);
  await single.operations.performMangaAction('deleteDownloads', 0);
  assert.deepEqual(single.removals, ['chapter-0-v1']);
  assert.deepEqual([...single.disk], ['chapter-1-v1']);

  const whole = fixture();
  whole.protect('chapter-1-v1');
  await whole.operations.loadMangaActions();
  await whole.operations.performMangaAction('deleteDownloads');
  assert.deepEqual(whole.removals, ['chapter-0-v1', 'chapter-1-v1']);
  assert.deepEqual([...whole.disk], ['chapter-1-v1']);
  assert.match(whole.feedback.at(-1) ?? '', /仍在使用/);
});

test('manga reading menus reject new manifest revisions before release, including deletion deferred until exit', async () => {
  const single = fixture();
  await single.operations.loadMangaActions(0);
  single.changeVersion(0);
  await single.operations.performMangaAction('releaseRetention', 0);
  assert.deepEqual(single.releases, []);

  const afterReader = fixture(true);
  await afterReader.operations.loadMangaActions();
  await afterReader.operations.performMangaAction('deleteDownloads');
  afterReader.changeVersion(1);
  await afterReader.exit();
  assert.deepEqual(afterReader.releases, []);
  assert.deepEqual(afterReader.removals, []);
});
