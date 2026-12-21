import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate as flushTasks } from 'node:timers/promises';
import { STRICT_HARMONY_FS_STUB } from '../helpers/atomic-file-fs-stub.ts';
import { READING_COMMON_SPECIFIERS, READING_COMMON_SUFFIXES, registerStrictHarmonyHooks } from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  specifiers: { ...READING_COMMON_SPECIFIERS, '@ohos.file.fs': STRICT_HARMONY_FS_STUB },
  suffixes: {
    ...READING_COMMON_SUFFIXES,
    '/ReadingPrefetchHost': 'export class ReadingPrefetchHost { static forRuntime() { return { noteCatalogRefresh() {} }; } }',
    '/ReaderCoreGateway': 'export class ReaderCoreGateway { async loadShelfBook() { return undefined; } }',
  },
});
const { ReadingEntryHost } = await import('../../entry/src/main/ets/features/reading/application/ReadingEntryLifecycle.ts');
const { ReaderRuntimeOwner: Owner } = await import('../../entry/src/main/ets/app/ReaderRuntimeOwner.ts');
hooks.deregister();

const scenarios = ['known version', 'late version', 'changed version', 'different cover', 'denied revalidation', 'source stops decoding', 'default before old response', 'return to same image', 'reopen decoded image', 'return from downloads'] as const;

for (const scenario of scenarios) {
  test(`detail cover projection handles ${scenario}`, async (t) => {
    const image = 'https://fixture.invalid/cover.jpg';
    const newImage = scenario === 'different cover' ? 'https://fixture.invalid/new-cover.jpg' : image;
    const reopenDecoded = scenario === 'reopen decoded image' || scenario === 'return from downloads';
    const known = scenario === 'known version' || reopenDecoded;
    const versionAtEntry = known ? 'v1' : scenario === 'changed version' ? 'v0' : undefined;
    const seed = { sourceId: 'fixture', bookId: 'https://fixture.invalid/detail', title: 'Novel', author: 'A',
      detailUrl: 'https://fixture.invalid/detail', coverUrl: image, contentKind: 'text', sourceVersion: versionAtEntry };
    const session = { identity: { sourceId: seed.sourceId, bookId: seed.bookId }, book: { ...seed, coverUrl: newImage }, contentKind: 'text',
      sourceVersion: 'v1', detailUrl: seed.detailUrl, entries: [{ index: 0, title: 'One', url: 'https://fixture.invalid/c1' }] };
    let resolveCatalog!: () => void;
    const catalog = new Promise<void>(resolve => { resolveCatalog = resolve; });
    const reopenedCatalog = Promise.withResolvers<void>();
    let acquisitions = 0;
    let resolveNewCover!: () => void;
    const coverReady = new Promise<void>(resolve => { resolveNewCover = resolve; });
    const requests: Array<{ imageUrl: string; expectedSourceVersion?: string }> = [];
    const released: string[] = [];
    const snapshots: Array<string | undefined> = [];
    const owner = Owner.install({} as never);
    t.after(() => owner.close());
    const runtime = Object.assign(owner, {
      readingEntryPreparations: () => ({ setPaused() {} }),
      bookAcquisitions: () => ({ readingProjectionRevision: () => 1, setPreparationVisible() {},
        async acquireBookWithBackgroundRefresh() {
          acquisitions += 1;
          await (acquisitions === 1 ? catalog : reopenedCatalog.promise);
          return { session };
        } }),
      request: () => new Promise(() => {}),
      supportsCoreCapability: () => true,
      coverDecodeGateway: {
        async resolveCover(request: { imageUrl: string; expectedSourceVersion?: string }) {
          requests.push(request);
          const number = requests.length;
          if (number === 2) {
            await coverReady;
            if (scenario === 'denied revalidation') throw Error('fixture rejected the current cover request');
            if (scenario === 'source stops decoding') return { kind: 'direct', request: { url: image } };
          }
          return { kind: 'decoded', transferId: 'transfer-' + number, fileUri: 'file:///' + number + '.jpg' };
        },
        async release(transfer: string) { released.push(transfer); },
      },
    });
    const entry = new ReadingEntryHost(runtime as never);
    const lease = {
      offlineGeneration: () => 0, currentDirectory: () => [], isCurrent: () => true,
      membership: () => ({ generation: 1, value: true, blocked: false }),
      changed: (state: { book?: { displayCoverUrl?: string } }) => { snapshots.push(state.book?.displayCoverUrl); },
      afterDetailLayout: async () => {}, projectionAllowed: () => false, diagnostic() {}, notice() {},
    };
    const opening = entry.openRemote({ seed, fromSearch: true, shelfSnapshot: seed, sourceName: 'Public' } as never, lease as never);
    await flushTasks();
    assert.equal(entry.snapshot().book?.displayCoverUrl, 'file:///1.jpg');
    resolveCatalog();
    await opening;
    await flushTasks();
    const differentImage = scenario === 'different cover';
    const newRequest = !known;
    assert.equal(entry.snapshot().book?.displayCoverUrl, differentImage ? newImage : 'file:///1.jpg');
    assert.deepEqual(released, differentImage ? ['transfer-1'] : []);
    assert.deepEqual(requests.map(request => [request.imageUrl, request.expectedSourceVersion]),
      newRequest ? [[image, versionAtEntry], [newImage, 'v1']] : [[image, 'v1']]);

    if (scenario === 'default before old response' || scenario === 'return to same image') {
      entry.applyUpdatedCover({ customCoverUrl: 'reader://default-cover' } as never);
      assert.equal(entry.snapshot().book?.displayCoverUrl, undefined);
      assert.deepEqual(released, ['transfer-1']);
      if (scenario === 'return to same image') {
        entry.applyUpdatedCover({ coverUrl: image } as never);
        await flushTasks();
        assert.equal(entry.snapshot().book?.displayCoverUrl, 'file:///3.jpg');
      }
    }
    resolveNewCover();
    await flushTasks();
    const visible = snapshots.filter((current, index) => index === 0 || snapshots[index - 1] !== current);
    if (reopenDecoded) {
      if (scenario === 'return from downloads') {
        entry.retire();
        assert.deepEqual(released, ['transfer-1']);
        assert.equal(entry.snapshot().book?.displayCoverUrl, image, 'navigation must keep the original URL after releasing the transfer');
      }
      const beforeReopen = snapshots.length;
      const reopen = entry.openRemote({ seed, shelfSnapshot: seed, sourceName: 'Public',
        displayCoverUrl: entry.snapshot().book?.displayCoverUrl } as never, lease as never);
      await flushTasks();
      assert.equal(entry.snapshot().book?.displayCoverUrl, 'file:///2.jpg');
      if (scenario === 'return from downloads') assert.equal(snapshots.slice(beforeReopen).includes('file:///1.jpg'), false);
      reopenedCatalog.resolve();
      await reopen;
      await flushTasks();
      assert.equal(entry.snapshot().book?.displayCoverUrl, 'file:///2.jpg', 'late catalog must not reopen a retired decoded file');
      assert.deepEqual(released, ['transfer-1']);
    } else if (scenario === 'known version') assert.deepEqual(visible, [image, 'file:///1.jpg']);
    else if (differentImage) assert.deepEqual(visible, [image, 'file:///1.jpg', newImage, 'file:///2.jpg']);
    else if (scenario === 'denied revalidation' || scenario === 'source stops decoding') {
      assert.deepEqual(visible, [image, 'file:///1.jpg', image]);
      assert.deepEqual(released, ['transfer-1'], 'release the replaced decoded file before leaving the detail');
    }
    else if (scenario === 'default before old response') assert.deepEqual(visible, [image, 'file:///1.jpg', undefined]);
    else if (scenario === 'return to same image') assert.deepEqual(visible, [image, 'file:///1.jpg', undefined, image, 'file:///3.jpg']);
    else assert.deepEqual(visible, [image, 'file:///1.jpg', 'file:///2.jpg']);
    entry.retire();
    await flushTasks();
    const expectedReleases = ['transfer-1'];
    if ((newRequest && scenario !== 'denied revalidation' && scenario !== 'source stops decoding') || reopenDecoded) expectedReleases.push('transfer-2');
    if (scenario === 'return to same image') expectedReleases.push('transfer-3');
    assert.deepEqual(released, expectedReleases);
  });
}

test('switching books or invalidating lease during applyUpdatedCover releases previous cover transfer immediately', async (t) => {
  const imageA = 'https://fixture.invalid/a.jpg';
  const imageB = 'https://fixture.invalid/b.jpg';
  const seedA = { sourceId: 'fixture', bookId: 'https://fixture.invalid/book-a', title: 'A', author: 'A',
    detailUrl: 'https://fixture.invalid/book-a', coverUrl: imageA, contentKind: 'text', sourceVersion: 'v1' };
  const seedB = { sourceId: 'fixture', bookId: 'https://fixture.invalid/book-b', title: 'B', author: 'B',
    detailUrl: 'https://fixture.invalid/book-b', coverUrl: imageB, contentKind: 'text', sourceVersion: 'v1' };
  const sessionFor = (seed: typeof seedA) => ({
    identity: { sourceId: seed.sourceId, bookId: seed.bookId }, book: { ...seed }, contentKind: 'text',
    sourceVersion: 'v1', detailUrl: seed.detailUrl, entries: [{ index: 0, title: 'One', url: seed.detailUrl + '/c1' }],
  });
  const released: string[] = [];
  let seq = 0;
  let leaseCurrent = true;
  let invalidateOnChange = false;
  const owner = Owner.install({} as never);
  t.after(() => owner.close());
  const runtime = Object.assign(owner, {
    readingEntryPreparations: () => ({ setPaused() {} }),
    bookAcquisitions: () => ({ readingProjectionRevision: () => 1, setPreparationVisible() {},
      async acquireBookWithBackgroundRefresh(seed: typeof seedA) { return { session: sessionFor(seed) }; } }),
    request: () => new Promise(() => {}),
    supportsCoreCapability: () => true,
    coverDecodeGateway: {
      async resolveCover() {
        seq += 1;
        return { kind: 'decoded', transferId: 't-' + seq, fileUri: 'file:///' + seq + '.jpg' };
      },
      async release(transfer: string) { released.push(transfer); },
    },
  });
  const entry = new ReadingEntryHost(runtime as never);
  const lease = {
    offlineGeneration: () => 0, currentDirectory: () => [], isCurrent: () => leaseCurrent,
    membership: () => ({ generation: 1, value: true, blocked: false }),
    changed: () => { if (invalidateOnChange) leaseCurrent = false; },
    afterDetailLayout: async () => {}, projectionAllowed: () => false, diagnostic() {}, notice() {},
  };
  await entry.openRemote({ seed: seedA, shelfSnapshot: seedA, sourceName: 'Public' } as never, lease as never);
  await flushTasks();
  assert.equal(entry.snapshot().book?.displayCoverUrl, 'file:///1.jpg');

  // Switching to Book B must release Book A's transfer immediately before Book B resolves or decodes.
  await entry.openRemote({ seed: seedB, shelfSnapshot: seedB, sourceName: 'Public', displayCoverUrl: 'file:///1.jpg' } as never, lease as never);
  await flushTasks();
  assert.deepEqual(released, ['t-1']);
  assert.equal(seq, 1, 'non-http stale file URI from Book A must not re-decode as Book B cover');

  // Reopen Book B with its own image URL so t-2 is decoded, then invalidate lease during applyUpdatedCover().
  await entry.openRemote({ seed: seedB, shelfSnapshot: seedB, sourceName: 'Public', displayCoverUrl: imageB } as never, lease as never);
  await flushTasks();
  assert.equal(entry.snapshot().book?.displayCoverUrl, 'file:///2.jpg');

  // applyUpdatedCover switching to default cover must release t-2 even if lease.changed() invalidates the lease without retire().
  invalidateOnChange = true;
  entry.applyUpdatedCover({ customCoverUrl: 'reader://default-cover' } as never);
  await flushTasks();
  assert.deepEqual(released, ['t-1', 't-2']);
});
