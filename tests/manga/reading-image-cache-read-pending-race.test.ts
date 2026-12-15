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
    async complete() {},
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
  assert.equal(internal.restoreEpoch, 1);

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
    async complete() {},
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
