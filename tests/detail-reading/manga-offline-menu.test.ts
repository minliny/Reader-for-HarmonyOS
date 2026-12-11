import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { downloadChapterUrl, importDownloadSource, installDownloadCatalog } from '../helpers/download-book-fixture.ts';
import { createDownloadRuntimePortFixture } from '../helpers/download-runtime-ports-fixture.ts';
import { applyMangaSnapshot, mangaManifest, mangaSourceVersion } from '../helpers/manga-core-fixture.ts';
import { createRealCoreCliRuntime } from '../helpers/real-core-cli-runtime.ts';
import type { JsonObject } from '../../entry/vendor/core-harmony/sdk/reader_core.ts';
import type { MangaChapterIdentity } from '../../entry/src/main/ets/common/MangaContracts.ts';
import type { LocalReadingTocEntry } from '../../entry/src/main/ets/common/reading/LocalReadingFlowTypes.ts';
import type { RemoteReadingSession } from '../../entry/src/main/ets/common/reading/ReadingFlowTypes.ts';
import type { ReaderDirectoryScene } from '../../entry/src/main/ets/features/reading/presentation/ReaderDirectoryOperations.ts';
import {
  STRICT_PERFORMANCE_KIT_STUB,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
  },
});
const { ReaderDirectoryOperations } = await import('../../entry/src/main/ets/features/reading/presentation/ReaderDirectoryOperations.ts');
hooks.deregister();

async function fixture(t: TestContext, reading = false) {
  const dataDirectory = await mkdtemp(join(tmpdir(), 'reader-offline-manga-menu-'));
  let cli: Awaited<ReturnType<typeof createRealCoreCliRuntime>> | undefined;
  t.after(async () => {
    await cli?.close();
    await rm(dataDirectory, { recursive: true, force: true });
  });
  const core = cli = await createRealCoreCliRuntime({ dataDirectory });
  const identity = { sourceId: 'fixture-source', bookId: 'fixture-book' };
  const book = { ...identity, title: 'Comic', author: 'Author' };
  await importDownloadSource(core, identity.sourceId, 2);
  const sourceVersion = await mangaSourceVersion(core, identity.sourceId);
  await installDownloadCatalog(core, book, 2);
  const session: RemoteReadingSession = {
    identity, contentKind: 'manga', acquisitionMode: 'offline', sourceVersion,
    catalogVersion: 'directory', detailUrl: 'https://example.test/book', tocUrl: 'https://example.test/toc',
    book, continuationVariables: [], hostRequirements: [],
    entries: [0, 1].map(index => ({ index, title: `Chapter ${index}`,
      url: downloadChapterUrl(identity.bookId, index), variables: [] })),
  };
  const owners = session.entries.map(entry => ({ ...identity, chapterId: entry.url }));
  const versions = ['chapter-0-v1', 'chapter-1-v1'];
  const manifests = owners.map((owner, index) => mangaManifest(owner, versions[index], sourceVersion));
  const heads = manifests.map(({ chapter, manifestVersion }) => ({ chapter, manifestVersion }));
  await applyMangaSnapshot(core, manifests, heads);
  for (const chapter of owners) await core.request('manga.retention.set', { chapter, retain: true, retainedAt: 1 });

  // The HarmonyOS runtime owns image files and decides whether an in-use
  // version can be deleted. Core owns retention and the exact directory version.
  const disk = new Set(versions);
  const releases: string[] = [], removals: string[] = [], feedback: string[] = [];
  let protectedVersion: string | undefined;
  const runtime = createDownloadRuntimePortFixture({
    ...core,
    async request(method: string, params: JsonObject = {}) {
      if (method === 'manga.retention.set') {
        const chapter = params.chapter as MangaChapterIdentity;
        assert.deepEqual(chapter, owners.find(owner => owner.chapterId === chapter.chapterId));
        assert.equal(typeof params.retain, 'boolean');
        if (!params.retain) releases.push(chapter.chapterId);
      } else {
        assert.ok(method === 'cache.book.status' || method === 'manga.retention.list', `unexpected request ${method}`);
      }
      return core.request(method, params);
    },
  }, {
    imageResources: {
      listMangaDownloadChapters: async () => owners,
      listMangaDownloadVersions: async (chapter: MangaChapterIdentity) =>
        [...disk].filter(version =>
          version.startsWith(`chapter-${owners.findIndex(owner => owner.chapterId === chapter.chapterId)}-`)),
      deleteMangaDownload: async (chapter: MangaChapterIdentity, version: string) => {
        assert.ok(owners.some(owner => owner.chapterId === chapter.chapterId));
        removals.push(version);
        return version === protectedVersion ? false : disk.delete(version);
      },
    },
  });
  let scene: ReaderDirectoryScene = {
    owner: runtime as never, session, book: { ...identity, ...session.book } as never, retired: false,
    mount: 1, navigation: 2, presentation: 3, sessionGeneration: 4,
    directoryVisible: true, acceptsProjection: true, foreground: true, reading, offlineBusy: false,
  };
  let entries: LocalReadingTocEntry[] = session.entries;
  let afterExit: (() => void) | undefined;
  const diagnostics: string[] = [];
  let nextFeedback: (() => void) | undefined;
  const operations = new ReaderDirectoryOperations({
    scene: () => scene, ownsRuntime: owner => owner === scene.owner,
    currentEntries: () => entries, replaceEntries: next => { entries = next; },
    publishBookmarks() {}, publishOffline() {}, refreshMangaDirectory() {}, openDownloadProgress() {},
    feedback: message => { feedback.push(message); nextFeedback?.(); },
    canExitReader: () => true, afterReaderExitInDetail: action => { afterExit = action; },
    confirmOfflineClear: () => assert.fail('ordinary cache clear must remain independent'),
    diagnostic(_kind, error) { diagnostics.push(error.message); },
  });
  return {
    operations, disk, releases, removals, feedback, diagnostics, owners,
    async changeVersion(index: number) {
      const chapter = owners[index];
      const manifestVersion = `chapter-${index}-v2`;
      manifests.push(mangaManifest(chapter, manifestVersion, sourceVersion));
      heads[index] = { chapter, manifestVersion };
      await applyMangaSnapshot(core, manifests, heads);
      const { data } = await core.request('cache.book.status', { ...identity, includeGlobalStats: false });
      assert.equal((data.chapters as JsonObject[])[index].mangaManifestVersion, manifestVersion);
    },
    retentionVersion: async (index: number) => {
      const { data } = await core.request('manga.retention.get', { chapter: owners[index] });
      return (data.retention as JsonObject | null)?.manifestVersion;
    },
    protect: (version: string): void => { protectedVersion = version; },
    exit: (): Promise<void> => {
      assert.ok(afterExit);
      scene = { ...scene, reading: false, navigation: 9, session: { ...session, entries: session.entries.slice() } };
      return new Promise(resolve => { nextFeedback = resolve; afterExit!(); });
    },
  };
}

test('manga reading menus release selected and whole-book retention while keeping the image files', async (t) => {
  const run = await fixture(t);
  assert.ok((await run.operations.loadMangaActions(0)).some(action => action.id === 'releaseRetention'));
  await run.operations.performMangaAction('releaseRetention', 0);
  assert.deepEqual(run.releases, [run.owners[0].chapterId]);
  assert.equal(await run.retentionVersion(0), undefined);
  assert.equal(await run.retentionVersion(1), 'chapter-1-v1');
  assert.deepEqual([...run.disk], ['chapter-0-v1', 'chapter-1-v1']);
  const whole = await fixture(t);
  await whole.operations.loadMangaActions();
  await whole.operations.performMangaAction('releaseRetention');
  assert.deepEqual(whole.releases, whole.owners.map(owner => owner.chapterId));
  assert.deepEqual(whole.removals, []);
  assert.equal(await whole.retentionVersion(0), undefined);
  assert.equal(await whole.retentionVersion(1), undefined);
});

test('manga reading menus delete selected and whole-book editions while preserving a protected version', async (t) => {
  const single = await fixture(t);
  await single.operations.loadMangaActions(0);
  await single.operations.performMangaAction('deleteDownloads', 0);
  assert.deepEqual(single.removals, ['chapter-0-v1']);
  assert.deepEqual([...single.disk], ['chapter-1-v1']);
  assert.equal(await single.retentionVersion(0), undefined);
  assert.equal(await single.retentionVersion(1), 'chapter-1-v1');

  const whole = await fixture(t);
  whole.protect('chapter-1-v1');
  await whole.operations.loadMangaActions();
  await whole.operations.performMangaAction('deleteDownloads');
  assert.deepEqual(whole.removals, ['chapter-0-v1', 'chapter-1-v1']);
  assert.deepEqual([...whole.disk], ['chapter-1-v1']);
  assert.match(whole.feedback.at(-1) ?? '', /仍在使用/);
  assert.equal(await whole.retentionVersion(0), undefined);
  assert.equal(await whole.retentionVersion(1), 'chapter-1-v1');
});

test('manga reading menus reject new manifest revisions before release, including deletion deferred until exit', async (t) => {
  const single = await fixture(t);
  await single.operations.loadMangaActions(0);
  await single.changeVersion(0);
  await single.operations.performMangaAction('releaseRetention', 0);
  assert.deepEqual(single.releases, []);
  assert.match(single.diagnostics.at(-1) ?? '', /下载版本已变化/);
  assert.equal(await single.retentionVersion(0), 'chapter-0-v1');

  const afterReader = await fixture(t, true);
  await afterReader.operations.loadMangaActions();
  await afterReader.operations.performMangaAction('deleteDownloads');
  await afterReader.changeVersion(1);
  await afterReader.exit();
  assert.deepEqual(afterReader.releases, []);
  assert.deepEqual(afterReader.removals, []);
  assert.match(afterReader.diagnostics.at(-1) ?? '', /下载版本已变化/);
  assert.equal(await afterReader.retentionVersion(1), 'chapter-1-v1');
});
