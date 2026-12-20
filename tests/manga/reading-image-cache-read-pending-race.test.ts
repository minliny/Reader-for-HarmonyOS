import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
import { STRICT_OHOS_UTIL_STUB, registerStrictHarmonyHooks } from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    '@ohos.file.fs': createStrictHarmonyFsStub({ forbidAtomicReadFully: true }),
    '@ohos.security.cryptoFramework': `
      import { createHash } from 'node:crypto';
      export default { createMd: () => {
        const hash = createHash('sha256');
        return { update: ({ data }) => hash.update(data), digest: () => ({ data: hash.digest() }) };
      } };
    `,
    '@ohos.util': STRICT_OHOS_UTIL_STUB,
  },
});

const { ReadingImageDiskCache } =
  await import('../../entry/src/main/ets/platform/reading-resources/ReadingImageDiskCache.ts');
hooks.deregister();

test('pre-restore readPending() resolving after withMangaStorageRestore advances restoreEpoch and sets restoreBlocked=true must not overwrite pending or clear restoreBlocked', async (t) => {
  const filesDir = await mkdtemp(join(tmpdir(), 'reader-read-pending-race-'));
  const cache = new ReadingImageDiskCache(
    { filesDir } as ConstructorParameters<typeof ReadingImageDiskCache>[0],
    { getFreeBytes: async (): Promise<number> => 2 * 1024 ** 3 },
  );
  t.after(async () => {
    cache.close();
    await rm(filesDir, { recursive: true, force: true });
  });

  const staleChapter = {
    sourceId: 'source',
    bookId: 'book-stale',
    chapterId: 'ch-stale',
    chapterIndex: 0,
    contentVersion: 'v1',
    mangaDecodeRevision: 'identity-v1',
    imageUrl: 'https://fixture.invalid/stale.png',
    resourceRef: 'manga:mp1:' + '1'.repeat(64),
  };
  const postRestoreChapter = {
    sourceId: 'source',
    bookId: 'book-post',
    chapterId: 'ch-post',
    chapterIndex: 1,
    contentVersion: 'v1',
    mangaDecodeRevision: 'identity-v1',
    imageUrl: 'https://fixture.invalid/post.png',
    resourceRef: 'manga:mp1:' + '2'.repeat(64),
  };

  const preRestorePendingEntered = Promise.withResolvers<void>();
  const releasePreRestorePending = Promise.withResolvers<void>();
  const postRestorePendingEntered = Promise.withResolvers<void>();
  const releasePostRestorePending = Promise.withResolvers<void>();
  let pendingCall = 0;

  cache.setMangaStorageAuthority({
    async classify() { return 'cache'; },
    async candidates() { return []; },
    async claim(item) { return { ...item, grantToken: 'g1' }; },
    async complete(_grant, removed) { return removed; },
    async pending() {
      pendingCall += 1;
      if (pendingCall === 1) {
        preRestorePendingEntered.resolve();
        await releasePreRestorePending.promise;
        return [{ ...staleChapter, grantToken: 'stale-grant' }];
      }
      if (pendingCall === 2) {
        postRestorePendingEntered.resolve();
        await releasePostRestorePending.promise;
        throw new Error('POST_RESTORE_PENDING_FAILED');
      }
      return [{ ...postRestoreChapter, grantToken: 'post-grant' }];
    },
  });

  // 1. Pre-restore write pauses on authority.pending() #1.
  const preRestoreReserve = cache.reserveExternalWrite(staleChapter, 64);
  await preRestorePendingEntered.promise;

  // 2. Storage restore advances restoreEpoch and sets restoreBlocked = true in finally, pausing on pending() #2.
  const restorePromise = cache.withMangaStorageRestore(async () => 'restored');
  await postRestorePendingEntered.promise;

  const internal = cache as unknown as {
    restoreBlocked: boolean;
    restoreEpoch: number;
    pending: Map<string, unknown>;
  };
  assert.equal(internal.restoreBlocked, true);
  assert.equal(internal.restoreEpoch, 2);

  // 3. Reject post-restore pending #2 so restore fails with restoreBlocked === true.
  releasePostRestorePending.reject(new Error('POST_RESTORE_PENDING_FAILED'));
  await assert.rejects(restorePromise, /POST_RESTORE_PENDING_FAILED/);
  assert.equal(internal.restoreBlocked, true, 'restoreBlocked must stay true after failed post-restore pending()');

  // 4. Now pre-restore pending() #1 resolves with stale grants.
  // Before the epoch fix, #1's callback clears restoreBlocked = false and writes staleChapter into pending!
  releasePreRestorePending.resolve();

  // Wait for preRestoreReserve to settle (it retries pending() #3 with postRestoreChapter).
  const reservation = await preRestoreReserve;
  try {
    assert.equal(internal.pending.size, 1);
    assert.equal(
      Array.from(internal.pending.keys()).some(k => k.includes('book-stale')),
      false,
      'stale pre-restore grants must never overwrite post-restore pending map',
    );
    assert.equal(
      Array.from(internal.pending.keys()).some(k => k.includes('book-post')),
      true,
      'post-restore grants from epoch-1 retry must populate pending map',
    );
  } finally {
    reservation.release();
  }

  // 5. Also verify: if post-restore pending() keeps failing while pre-restore pending() resolves,
  // restoreBlocked MUST remain true and stale callback MUST NOT clear restoreBlocked = false!
  let phase2Call = 0;
  const p2PreEntered = Promise.withResolvers<void>();
  const p2PreRelease = Promise.withResolvers<void>();
  const p2PostEntered = Promise.withResolvers<void>();
  const p2PostRelease = Promise.withResolvers<void>();

  cache.setMangaStorageAuthority({
    async classify() { return 'cache'; },
    async candidates() { return []; },
    async claim(item) { return { ...item, grantToken: 'g2' }; },
    async complete(_grant, removed) { return removed; },
    async pending() {
      phase2Call += 1;
      if (phase2Call === 1) {
        p2PreEntered.resolve();
        await p2PreRelease.promise;
        return [{ ...staleChapter, grantToken: 'stale-grant-2' }];
      }
      if (phase2Call === 2) {
        p2PostEntered.resolve();
        await p2PostRelease.promise;
      }
      throw new Error('PERSISTENT_POST_RESTORE_PENDING_ERROR');
    },
  });

  const phase2PreWrite = cache.reserveExternalWrite(postRestoreChapter, 64);
  await p2PreEntered.promise;
  const phase2Restore = cache.withMangaStorageRestore(async () => 'restored-2');
  await p2PostEntered.promise;

  p2PostRelease.resolve();
  await assert.rejects(phase2Restore, /PERSISTENT_POST_RESTORE_PENDING_ERROR/);
  assert.equal(internal.restoreBlocked, true);

  p2PreRelease.resolve();
  await assert.rejects(phase2PreWrite, /PERSISTENT_POST_RESTORE_PENDING_ERROR/);
  assert.equal(
    internal.restoreBlocked,
    true,
    'stale pre-restore callback must never clear restoreBlocked = false when epoch advanced',
  );
  assert.equal(
    Array.from(internal.pending.keys()).some(k => k.includes('book-stale')),
    false,
    'stale pre-restore callback must never repopulate pending after restore',
  );
});

test('late post-restore readPending() returning [] after finally readPending() issued a valid grant must not clear pending or admit external writes', async (t) => {
  const filesDir = await mkdtemp(join(tmpdir(), 'reader-read-pending-same-epoch-'));
  const cache = new ReadingImageDiskCache(
    { filesDir } as ConstructorParameters<typeof ReadingImageDiskCache>[0],
    { getFreeBytes: async (): Promise<number> => 2 * 1024 ** 3 },
  );
  t.after(async () => {
    cache.close();
    await rm(filesDir, { recursive: true, force: true });
  });

  const targetChapter = {
    sourceId: 'source',
    bookId: 'book-target',
    chapterId: 'ch-target',
    chapterIndex: 0,
    contentVersion: 'v1',
    mangaDecodeRevision: 'identity-v1',
    imageUrl: 'https://fixture.invalid/target.png',
    resourceRef: 'manga:mp1:' + '3'.repeat(64),
  };

  const call1Entered = Promise.withResolvers<void>();
  const call1Release = Promise.withResolvers<void>();
  const call2Entered = Promise.withResolvers<void>();
  const call2Release = Promise.withResolvers<void>();
  const restoreBodyEntered = Promise.withResolvers<void>();
  const restoreBodyRelease = Promise.withResolvers<void>();
  let pendingCall = 0;

  cache.setMangaStorageAuthority({
    async classify() { return 'cache'; },
    async candidates() { return []; },
    async claim(item) { return { ...item, grantToken: 'g-target' }; },
    async complete(_grant, removed) { return removed; },
    async pending() {
      pendingCall += 1;
      if (pendingCall === 1) {
        call1Entered.resolve();
        await call1Release.promise;
        return [];
      }
      if (pendingCall === 2) {
        call2Entered.resolve();
        await call2Release.promise;
        return [];
      }
      if (pendingCall === 3) {
        return [{ ...targetChapter, grantToken: 'evicting-grant' }];
      }
      return [];
    },
  });

  // #1 hangs before restore.
  const preWrite = cache.reserveExternalWrite(targetChapter, 64);
  await call1Entered.promise;

  // Enter withMangaStorageRestore; pause inside restore() body.
  const restorePromise = cache.withMangaStorageRestore(async () => {
    restoreBodyEntered.resolve();
    await restoreBodyRelease.promise;
    return 'restored';
  });
  await restoreBodyEntered.promise;

  // Release #1 so preWrite loops into #2 while still inside restore().
  call1Release.resolve();
  await call2Entered.promise;

  // Let restore() exit to finally -> issues #3 returning grant for targetChapter.
  restoreBodyRelease.resolve();
  await restorePromise;

  // Before late #2 returns []: reserveExternalWrite on targetChapter must reject with MANGA_CACHE_EVICTING.
  await assert.rejects(
    cache.reserveExternalWrite(targetChapter, 64),
    /MANGA_CACHE_EVICTING/,
  );

  // Release late #2 returning []: must NOT clear pending or admit preWrite / subsequent writes!
  call2Release.resolve();
  await assert.rejects(preWrite, /MANGA_CACHE_EVICTING/);
  await assert.rejects(
    cache.reserveExternalWrite(targetChapter, 64),
    /MANGA_CACHE_EVICTING/,
  );
  assert.equal(pendingCall, 3);
});

test('late post-restore readPending() returning [] when finally readPending() #3 rejects must keep restoreBlocked=true and not admit stale write until valid #4', async (t) => {
  const filesDir = await mkdtemp(join(tmpdir(), 'reader-read-pending-reject-race-'));
  const cache = new ReadingImageDiskCache(
    { filesDir } as ConstructorParameters<typeof ReadingImageDiskCache>[0],
    { getFreeBytes: async (): Promise<number> => 2 * 1024 ** 3 },
  );
  t.after(async () => {
    cache.close();
    await rm(filesDir, { recursive: true, force: true });
  });

  const chapter = {
    sourceId: 'source',
    bookId: 'book-reject',
    chapterId: 'ch-reject',
    chapterIndex: 0,
    contentVersion: 'v1',
    mangaDecodeRevision: 'identity-v1',
    imageUrl: 'https://fixture.invalid/reject.png',
    resourceRef: 'manga:mp1:' + '4'.repeat(64),
  };

  const call1Entered = Promise.withResolvers<void>();
  const call1Release = Promise.withResolvers<void>();
  const call2Entered = Promise.withResolvers<void>();
  const call2Release = Promise.withResolvers<void>();
  const restoreBodyEntered = Promise.withResolvers<void>();
  const restoreBodyRelease = Promise.withResolvers<void>();
  let pendingCall = 0;

  cache.setMangaStorageAuthority({
    async classify() { return 'cache'; },
    async candidates() { return []; },
    async claim(item) { return { ...item, grantToken: 'g-reject' }; },
    async complete(_grant, removed) { return removed; },
    async pending() {
      pendingCall += 1;
      if (pendingCall === 1) {
        call1Entered.resolve();
        await call1Release.promise;
        return [];
      }
      if (pendingCall === 2) {
        call2Entered.resolve();
        await call2Release.promise;
        return [];
      }
      if (pendingCall === 3) {
        throw new Error('PENDING_3_FAILED');
      }
      if (pendingCall === 4) {
        throw new Error('MANGA_CACHE_EVICTING');
      }
      return [];
    },
  });

  const preWrite = cache.reserveExternalWrite(chapter, 64);
  await call1Entered.promise;

  const restorePromise = cache.withMangaStorageRestore(async () => {
    restoreBodyEntered.resolve();
    await restoreBodyRelease.promise;
    return 'restored';
  });
  await restoreBodyEntered.promise;

  call1Release.resolve();
  await call2Entered.promise;

  restoreBodyRelease.resolve();
  await assert.rejects(restorePromise, /PENDING_3_FAILED/);

  const internal = cache as unknown as { restoreBlocked: boolean };
  assert.equal(internal.restoreBlocked, true);

  // Release late #2 returning []: preWrite must NOT admit on stale #2!
  // It loops to #4 (which throws MANGA_CACHE_EVICTING) and restoreBlocked stays true.
  call2Release.resolve();
  await assert.rejects(preWrite, /MANGA_CACHE_EVICTING/);
  assert.equal(internal.restoreBlocked, true);

  // Subsequent valid re-read (#5) returns [] -> clears restoreBlocked and admits!
  const reservation = await cache.reserveExternalWrite(chapter, 64);
  try {
    assert.equal(internal.restoreBlocked, false);
  } finally {
    reservation.release();
  }
});

test('library switch via setMangaStorageAuthority supersedes in-flight pending() resolution and rejection cleanly', async (t) => {
  const filesDir = await mkdtemp(join(tmpdir(), 'reader-read-pending-switch-'));
  const cache = new ReadingImageDiskCache(
    { filesDir } as ConstructorParameters<typeof ReadingImageDiskCache>[0],
    { getFreeBytes: async (): Promise<number> => 2 * 1024 ** 3 },
  );
  t.after(async () => {
    cache.close();
    await rm(filesDir, { recursive: true, force: true });
  });

  const chapter = {
    sourceId: 'source',
    bookId: 'book-switch',
    chapterId: 'ch-switch',
    chapterIndex: 0,
    contentVersion: 'v1',
    mangaDecodeRevision: 'identity-v1',
    imageUrl: 'https://fixture.invalid/switch.png',
    resourceRef: 'manga:mp1:' + '5'.repeat(64),
  };

  const oldEntered = Promise.withResolvers<void>();
  const oldReject = Promise.withResolvers<void>();
  let newPendingCount = 0;

  const oldAuthority = {
    async classify() { return 'cache' as const; },
    async candidates() { return []; },
    async claim(item: typeof chapter) { return { ...item, grantToken: 'old' }; },
    async complete(_grant: unknown, removed: boolean) { return removed; },
    async pending() {
      oldEntered.resolve();
      await oldReject.promise;
      throw new Error('OLD_AUTHORITY_DISPOSED');
    },
  };
  const newAuthority = {
    async classify() { return 'cache' as const; },
    async candidates() { return []; },
    async claim(item: typeof chapter) { return { ...item, grantToken: 'new' }; },
    async complete(_grant: unknown, removed: boolean) { return removed; },
    async pending() {
      newPendingCount += 1;
      return [];
    },
  };

  cache.setMangaStorageAuthority(oldAuthority);
  const writePromise = cache.reserveExternalWrite(chapter, 64);
  await oldEntered.promise;

  // Switch library authority while old pending() is still in flight.
  cache.setMangaStorageAuthority(newAuthority);

  // Old authority fails late: must NOT fail writePromise or clobber new authority!
  oldReject.resolve();
  const reservation = await writePromise;
  reservation.release();
  assert.equal(newPendingCount, 1);

  // Now test old authority resolving late with a stale grant after switching back to oldAuthority instance.
  const staleEntered = Promise.withResolvers<void>();
  const staleRelease = Promise.withResolvers<void>();
  let switchedCalls = 0;
  const reusableAuthority = {
    async classify() { return 'cache' as const; },
    async candidates() { return []; },
    async claim(item: typeof chapter) { return { ...item, grantToken: 'reused' }; },
    async complete(_grant: unknown, removed: boolean) { return removed; },
    async pending() {
      switchedCalls += 1;
      if (switchedCalls === 1) {
        staleEntered.resolve();
        await staleRelease.promise;
        return [{ ...chapter, grantToken: 'stale-from-first-mount' }];
      }
      return [];
    },
  };

  cache.setMangaStorageAuthority(reusableAuthority);
  const firstMountWrite = cache.reserveExternalWrite(chapter, 64);
  await staleEntered.promise;

  // Re-bind authority (same reference, simulating library round-trip / rebind).
  cache.setMangaStorageAuthority(reusableAuthority);
  const secondMountWrite = cache.reserveExternalWrite(chapter, 64);
  const secondMountReservation = await secondMountWrite;
  secondMountReservation.release();

  // Stale #1 from first mount resolves late with a grant: must NOT poison second mount.
  staleRelease.resolve();
  const firstMountReservation = await firstMountWrite;
  firstMountReservation.release();
  const afterStale = await cache.reserveExternalWrite(chapter, 64);
  afterStale.release();
});

test('close() during in-flight readPending() fails closed with MANGA_CACHE_EVICTING on both late resolve and late reject without re-invoking pending()', async (t) => {
  // Case A: in-flight pending() resolves late with [] after cache.close()
  {
    const filesDir = await mkdtemp(join(tmpdir(), 'reader-read-pending-close-resolve-'));
    const cache = new ReadingImageDiskCache(
      { filesDir } as ConstructorParameters<typeof ReadingImageDiskCache>[0],
      { getFreeBytes: async (): Promise<number> => 2 * 1024 ** 3 },
    );
    t.after(async () => {
      cache.close();
      await rm(filesDir, { recursive: true, force: true });
    });

    const chapter = {
      sourceId: 'source',
      bookId: 'book-close-resolve',
      chapterId: 'ch-close-1',
      chapterIndex: 0,
      contentVersion: 'v1',
      mangaDecodeRevision: 'identity-v1',
      imageUrl: 'https://fixture.invalid/close1.png',
      resourceRef: 'manga:mp1:' + '6'.repeat(64),
    };

    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    let pendingCalls = 0;
    cache.setMangaStorageAuthority({
      async classify() { return 'cache'; },
      async candidates() { return []; },
      async claim(item) { return { ...item, grantToken: 'g-close' }; },
      async complete(_grant, removed) { return removed; },
      async pending() {
        pendingCalls += 1;
        entered.resolve();
        await release.promise;
        return [];
      },
    });

    const internal = cache as unknown as {
      restoreBlocked: boolean;
      pending: Map<string, unknown>;
    };
    internal.restoreBlocked = true;

    const inFlightWrite = cache.reserveExternalWrite(chapter, 64);
    await entered.promise;

    // Close while readPending() is still awaiting authority.pending().
    cache.close();

    // Late resolution with [] must NOT clear restoreBlocked or re-invoke pending().
    release.resolve();
    await assert.rejects(inFlightWrite, /MANGA_CACHE_EVICTING/);
    assert.equal(pendingCalls, 1, 'pending() must never be re-invoked after close()');
    assert.equal(internal.restoreBlocked, true, 'late resolve after close() must not clear restoreBlocked');
    assert.equal(internal.pending.size, 0);

    // Subsequent reserveExternalWrite after close() also fails closed with MANGA_CACHE_EVICTING without calling pending().
    await assert.rejects(cache.reserveExternalWrite(chapter, 64), /MANGA_CACHE_EVICTING/);
    assert.equal(pendingCalls, 1);
  }

  // Case B: in-flight pending() rejects late after cache.close()
  {
    const filesDir = await mkdtemp(join(tmpdir(), 'reader-read-pending-close-reject-'));
    const cache = new ReadingImageDiskCache(
      { filesDir } as ConstructorParameters<typeof ReadingImageDiskCache>[0],
      { getFreeBytes: async (): Promise<number> => 2 * 1024 ** 3 },
    );
    t.after(async () => {
      cache.close();
      await rm(filesDir, { recursive: true, force: true });
    });

    const chapter = {
      sourceId: 'source',
      bookId: 'book-close-reject',
      chapterId: 'ch-close-2',
      chapterIndex: 0,
      contentVersion: 'v1',
      mangaDecodeRevision: 'identity-v1',
      imageUrl: 'https://fixture.invalid/close2.png',
      resourceRef: 'manga:mp1:' + '7'.repeat(64),
    };

    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    let pendingCalls = 0;
    cache.setMangaStorageAuthority({
      async classify() { return 'cache'; },
      async candidates() { return []; },
      async claim(item) { return { ...item, grantToken: 'g-close-reject' }; },
      async complete(_grant, removed) { return removed; },
      async pending() {
        pendingCalls += 1;
        entered.resolve();
        await release.promise;
        throw new Error('TEARDOWN_ERROR_AFTER_CLOSE');
      },
    });

    const inFlightWrite = cache.reserveExternalWrite(chapter, 64);
    await entered.promise;
    cache.close();

    release.resolve();
    await assert.rejects(inFlightWrite, /MANGA_CACHE_EVICTING/);
    assert.equal(pendingCalls, 1, 'pending() must never be re-invoked after close() rejection');
  }
});
