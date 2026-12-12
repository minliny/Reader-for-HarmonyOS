import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { test } from 'node:test';
import type { JsonObject, ReaderCoreResultEvent } from '@reader/core-harmony';
import type { BookRequestOptions } from '../../entry/src/main/ets/common/BookRequestTypes.ts';
import { READING_COMMON_SPECIFIERS, READING_COMMON_SUFFIXES, registerStrictHarmonyHooks } from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({ specifiers: READING_COMMON_SPECIFIERS, suffixes: READING_COMMON_SUFFIXES });
const { BookAcquisitionCoordinator } =
  await import('../../entry/src/main/ets/features/reading/application/BookAcquisitionCoordinator.ts');
const { RemoteReadingGatewayError } = await import('../../entry/src/main/ets/common/reading/RemoteReadingContract.ts');
const { ReaderRuntimeDirectExecutor } = await import('../../entry/src/main/ets/app/ReaderRuntimeDirectRequest.ts');
hooks.deregister();

function candidate(sourceId: string, catalogReady = false) {
  const bookId = `https://${sourceId}.example/book`;
  return { seed: { sourceId, bookId, detailUrl: bookId, title: '同一本小说', author: '作者', contentKind: 'text' as const },
    catalogReady, failed: false };
}

function acquisitionFixture(sourceIds: string[], pausePublicationFor?: string, pauseReadFor?: string) {
  const choices = sourceIds.map(sourceId => candidate(sourceId));
  const bySource = new Map(choices.map(choice => [choice.seed.sourceId, choice.seed]));
  const chapters = new Map<string, {
    options: BookRequestOptions;
    deliver: (content: string) => void;
    fail: (error: Error) => void;
  }>();
  const publications: string[] = [];
  const publicationStarts: string[] = [];
  const releasePublication = Promise.withResolvers<void>();
  const factReads: string[] = [];
  const factReadStarts: string[] = [];
  const releaseRead = Promise.withResolvers<void>();
  const tocFailures = new Map<string, Error>();
  const installedCatalogs = new Set<string>();
  const detailRequests: string[] = [];
  let requestId = 0;
  const coordinator = new BookAcquisitionCoordinator(async (method, params, options) => {
    const receipt = (data: JsonObject): ReaderCoreResultEvent =>
      ({ protocolVersion: 1, requestId: ++requestId, type: 'result', data });
    if (method === 'source.list') return receipt({
      sources: sourceIds.map(sourceId => ({ sourceId, sourceVersion: 'v1', enabled: true })),
    });
    if (method === 'search-book.get' || method === 'search-book.put') {
      const origin = String(params['origin']);
      const reading = method === 'search-book.get';
      (reading ? factReadStarts : publicationStarts).push(origin);
      const pausedOrigin = reading ? pauseReadFor : pausePublicationFor;
      const release = reading ? releaseRead : releasePublication;
      const direct = new ReaderRuntimeDirectExecutor({
        start: () => origin === pausedOrigin ? release.promise : Promise.resolve(),
        currentRuntime: () => ({
          async request() {
            (reading ? factReads : publications).push(origin);
            return receipt(reading ? { book: null } : {});
          },
        }),
        isReady: () => true,
        readingEntryPreparations: () => ({ observeCoreChange: () => false }),
        images: { retireInvalidDisplaySessions() {} },
        mangaProbes: { beginRequest: () => undefined },
      } as never);
      return direct.execute(method, params, options);
    }
    const sourceId = String(params['sourceId']);
    const seed = bySource.get(sourceId);
    assert.ok(seed, method);
    const identity = { sourceId, bookId: seed.bookId };
    const chapter = { title: '第一章', url: `${seed.bookId}/1`, variables: {} };
    if (method === 'cache.book.status') {
      if (installedCatalogs.has(sourceId)) return receipt({ ...identity, chapters: [{ ...chapter, chapterIndex: 0 }] });
      throw new RemoteReadingGatewayError('cachedSessionUnavailable', 'fixture has no cached catalog', 'cache.book.status');
    }
    if (method === 'book.detail') {
      detailRequests.push(sourceId);
      return receipt({ ...identity, contentKind: 'text', sourceVersion: 'v1', tocUrl: `${seed.bookId}/toc`,
        book: { bookId: seed.bookId, title: seed.title, author: seed.author } });
    }
    if (method === 'book.toc') {
      const failure = tocFailures.get(sourceId);
      if (failure !== undefined) throw failure;
      installedCatalogs.add(sourceId);
      return receipt({ ...identity, sourceVersion: 'v1', catalogVersion: 'catalog-v1', contextVersion: 'context-v1',
        toc: [{ ...chapter, index: 0 }] });
    }
    if (method === 'chapter.content') {
      return new Promise((resolve, reject) => chapters.set(sourceId, {
        options,
        deliver: content => resolve(receipt({
          ...identity, chapterTitle: '第一章', content, via: 'rule', bodyVersion: 'body-v1', processingVersion: 'processing-v1',
        })),
        fail: reject,
      }));
    }
    return assert.fail(method);
  });
  const finish = (sourceId: string, readable = true): void => {
    assert.ok(chapters.has(sourceId), sourceId);
    chapters.get(sourceId)!.deliver(readable ? '这一章包含了已经由书源规则提取的连续小说正文。'.repeat(20) : '');
  };
  return { choices, coordinator, chapters, detailRequests, publications, publicationStarts, releasePublication, tocFailures,
    factReads, factReadStarts, releaseRead, finish };
}

test('a retired speculative source cannot dispatch its queued book fact read', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const fixture = acquisitionFixture(['primary', 'secondary'], undefined, 'secondary');
  t.after(() => fixture.coordinator.close());
  const admission = fixture.coordinator.acquireCandidateGroup(fixture.choices, { requireReadable: true });
  await setImmediate();
  t.mock.timers.tick(800);
  await setImmediate();
  assert.deepEqual(fixture.factReadStarts, ['primary', 'secondary']);
  fixture.finish('primary');
  assert.equal((await admission).session.identity.sourceId, 'primary');
  fixture.releaseRead.resolve();
  await setImmediate();
  assert.deepEqual(fixture.factReads, ['primary']);
});

test('the highest ranked candidate wins within the hedge delay without dispatching another source', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const fixture = acquisitionFixture(['unverified', 'primary', 'third']);
  t.after(() => fixture.coordinator.close());
  fixture.choices[1].catalogReady = true;
  const catalogs: string[] = [];
  const admission = fixture.coordinator.acquireCandidateGroup(fixture.choices, {
    requireReadable: true, onCatalog: session => catalogs.push(session.identity.sourceId),
  });
  await setImmediate();
  assert.deepEqual(fixture.detailRequests, ['primary']);
  t.mock.timers.tick(799);
  fixture.finish('primary');
  const winner = (await admission).session;
  assert.equal(winner.identity.sourceId, 'primary');
  assert.equal(winner.preparedChapter?.chapter.chapterIndex, 0);
  t.mock.timers.tick(2000);
  await setImmediate();
  assert.deepEqual(fixture.detailRequests, ['primary']);
  assert.deepEqual(catalogs, ['primary']);
  assert.deepEqual(fixture.publications, ['primary']);
});

test('a slow first chapter starts the second source at 800ms and the winner retires the original', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const fixture = acquisitionFixture(['primary', 'secondary', 'third']);
  t.after(() => fixture.coordinator.close());
  const catalogs: string[] = [];
  const admission = fixture.coordinator.acquireCandidateGroup(fixture.choices, {
    requireReadable: true, onCatalog: session => catalogs.push(session.identity.sourceId),
  });
  void admission.catch(() => {});
  await setImmediate();
  assert.deepEqual([...fixture.chapters.keys()], ['primary']);
  t.mock.timers.tick(799);
  await setImmediate();
  assert.deepEqual(fixture.detailRequests, ['primary']);
  t.mock.timers.tick(1);
  await setImmediate();
  assert.deepEqual([...fixture.chapters.keys()], ['primary', 'secondary']);
  assert.equal(fixture.chapters.get('primary')!.options.shouldCancel?.(), false);
  fixture.finish('secondary');
  assert.equal((await admission).session.identity.sourceId, 'secondary');
  assert.equal(fixture.chapters.get('primary')!.options.shouldCancel?.(), true);
  fixture.finish('primary');
  t.mock.timers.tick(1000);
  await setImmediate();
  assert.deepEqual(fixture.detailRequests, ['primary', 'secondary']);
  assert.deepEqual(catalogs, ['primary']);
  assert.deepEqual(fixture.publications, ['secondary']);
});

test('a speculative terminal failure leaves the earlier candidate eligible to win', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const fixture = acquisitionFixture(['primary', 'secondary', 'third']);
  t.after(() => fixture.coordinator.close());
  const admission = fixture.coordinator.acquireCandidateGroup(fixture.choices, { requireReadable: true });
  void admission.catch(() => {});
  await setImmediate();
  t.mock.timers.tick(800);
  await setImmediate();
  fixture.chapters.get('secondary')!.fail(
    new RemoteReadingGatewayError('storageFailure', 'secondary storage error', 'chapter.content'),
  );
  await setImmediate();
  t.mock.timers.tick(800);
  await setImmediate();
  assert.equal(fixture.chapters.get('primary')!.options.shouldCancel?.(), false);
  assert.deepEqual(fixture.detailRequests, ['primary', 'secondary']);
  fixture.finish('primary');
  assert.equal((await admission).session.identity.sourceId, 'primary');
});

test('a terminal error at rank two is surfaced when the earlier candidate fails', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const fixture = acquisitionFixture(['primary', 'secondary', 'third', 'fourth']);
  t.after(() => fixture.coordinator.close());
  const admission = fixture.coordinator.acquireCandidateGroup(fixture.choices, { requireReadable: true });
  const terminal = new RemoteReadingGatewayError('storageFailure', 'secondary storage error', 'chapter.content');
  const rejected = assert.rejects(admission, error => error === terminal);
  await setImmediate();
  t.mock.timers.tick(800);
  await setImmediate();
  t.mock.timers.tick(800);
  await setImmediate();
  assert.deepEqual([...fixture.chapters.keys()], ['primary', 'secondary', 'third']);
  fixture.chapters.get('secondary')!.fail(terminal);
  await setImmediate();
  assert.equal(fixture.chapters.get('primary')!.options.shouldCancel?.(), false);
  assert.equal(fixture.chapters.get('third')!.options.shouldCancel?.(), true);
  fixture.finish('third');
  fixture.finish('primary', false);
  await rejected;
  assert.deepEqual(fixture.detailRequests, ['primary', 'secondary', 'third']);
  assert.deepEqual(fixture.publications, ['primary']);
});

test('only the highest three eligible sources hedge, followed by the original serial fallbacks if all fail', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const fixture = acquisitionFixture(['primary', 'secondary', 'third', 'fourth', 'fifth']);
  t.after(() => fixture.coordinator.close());
  const admission = fixture.coordinator.acquireCandidateGroup(fixture.choices, { requireReadable: true });
  const rejected = assert.rejects(admission, (error: unknown) => error instanceof RemoteReadingGatewayError &&
    error.command === 'chapter.content');
  await setImmediate();
  t.mock.timers.tick(800);
  await setImmediate();
  assert.deepEqual([...fixture.chapters.keys()], ['primary', 'secondary']);
  t.mock.timers.tick(800);
  await setImmediate();
  assert.deepEqual([...fixture.chapters.keys()], ['primary', 'secondary', 'third']);
  t.mock.timers.tick(800);
  await setImmediate();
  assert.deepEqual(fixture.detailRequests, ['primary', 'secondary', 'third']);
  fixture.finish('third', false);
  fixture.finish('primary', false);
  await setImmediate();
  assert.deepEqual(fixture.detailRequests, ['primary', 'secondary', 'third']);
  fixture.finish('secondary', false);
  await setImmediate();
  assert.deepEqual(fixture.detailRequests, ['primary', 'secondary', 'third', 'fourth']);
  fixture.finish('fourth', false);
  await setImmediate();
  assert.deepEqual(fixture.detailRequests, ['primary', 'secondary', 'third', 'fourth', 'fifth']);
  fixture.finish('fifth', false);
  await rejected;
});

test('a retired session cancels every started candidate and suppresses further dispatch and catalog effects', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const fixture = acquisitionFixture(['primary', 'secondary', 'third']);
  t.after(() => fixture.coordinator.close());
  let current = true;
  const catalogs: string[] = [];
  const admission = fixture.coordinator.acquireCandidateGroup(fixture.choices, {
    requireReadable: true, isCurrent: () => current, onCatalog: session => catalogs.push(session.identity.sourceId),
  });
  const rejected = assert.rejects(admission, (error: unknown) =>
    error instanceof RemoteReadingGatewayError && error.code === 'cancelled');
  await setImmediate();
  t.mock.timers.tick(800);
  await setImmediate();
  assert.deepEqual([...fixture.chapters.keys()], ['primary', 'secondary']);
  current = false;
  t.mock.timers.tick(100);
  await rejected;
  for (const [sourceId, chapter] of fixture.chapters) {
    assert.equal(chapter.options.shouldCancel?.(), true);
    fixture.finish(sourceId);
  }
  t.mock.timers.tick(800);
  await setImmediate();
  assert.deepEqual(fixture.detailRequests, ['primary', 'secondary']);
  assert.deepEqual(catalogs, ['primary']);
  assert.deepEqual(fixture.publications, []);
});

for (const failureStage of ['catalog', 'chapter']) {
  test(`a loser cannot send its queued ${failureStage} verdict after candidate retirement`, async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
    const fixture = acquisitionFixture(['primary', 'secondary'], 'primary');
    t.after(() => {
      fixture.releasePublication.resolve();
      fixture.coordinator.close();
    });
    if (failureStage === 'catalog') {
      fixture.tocFailures.set('primary', new RemoteReadingGatewayError('emptyToc', 'fixture empty catalog', 'book.toc'));
    }
    const admission = fixture.coordinator.acquireCandidateGroup(fixture.choices, { requireReadable: true });
    void admission.catch(() => {});
    await setImmediate();
    t.mock.timers.tick(800);
    await setImmediate();
    if (failureStage === 'chapter') fixture.finish('primary', false);
    await setImmediate();
    assert.deepEqual(fixture.publicationStarts, ['primary']);
    assert.deepEqual(fixture.publications, []);

    fixture.finish('secondary');
    assert.equal((await admission).session.identity.sourceId, 'secondary');
    fixture.releasePublication.resolve();
    await setImmediate();
    assert.deepEqual(fixture.publicationStarts, ['primary', 'secondary']);
    assert.deepEqual(fixture.publications, ['secondary']);
  });
}

test('source checks hold their scheduler position in the background and resume in order', async () => {
  const { readerForegroundWork } = await import('../../entry/src/main/ets/common/ReaderForegroundWork.ts');
  const runtime = {};
  const foreground = readerForegroundWork(runtime);
  const sent: string[] = [];
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const coordinator = new BookAcquisitionCoordinator(async (method, params) => {
    const id = String(params['id']);
    sent.push(id);
    if (id === 'running') { started.resolve(); await release.promise; }
    return { type: 'result', requestId: sent.length, protocolVersion: 1, data: {} };
  }, () => false, runtime as never);
  try {
    const running = coordinator.request('source.check.run', { id: 'running' });
    await started.promise;
    foreground.setForeground(false);
    const queued = coordinator.request('source.check.ephemeral.run', { id: 'pending' });
    release.resolve();
    await running;
    assert.deepEqual(sent, ['running']);
    foreground.setForeground(true);
    await queued;
    assert.deepEqual(sent, ['running', 'pending']);
  } finally { coordinator.close(); }
});
