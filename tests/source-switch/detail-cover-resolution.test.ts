import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createReadingImageResourcesFixture } from '../helpers/reading-image-resources-fixture.ts';
import { STRICT_HARMONY_FS_STUB } from '../helpers/atomic-file-fs-stub.ts';
import { READING_COMMON_SPECIFIERS, READING_COMMON_SUFFIXES, registerStrictHarmonyHooks } from '../helpers/strict-harmony-hooks.ts';
import type { RemoteReadingSession } from '../../entry/src/main/ets/common/reading/ReadingFlowTypes.ts';

const hooks = registerStrictHarmonyHooks({
  specifiers: { ...READING_COMMON_SPECIFIERS, '@ohos.file.fs': STRICT_HARMONY_FS_STUB },
  suffixes: READING_COMMON_SUFFIXES,
});
const { ReaderRuntimeOwner } = await import('../../entry/src/main/ets/app/ReaderRuntimeOwner');
const { ReadingEntryHost } = await import('../../entry/src/main/ets/features/reading/application/ReadingEntryLifecycle.ts');
const { registerRuntimeOwnerAccessors } = await import('../../entry/src/main/ets/app/ReaderRuntimeIdentity.ts');
registerRuntimeOwnerAccessors(ReaderRuntimeOwner.current, ReaderRuntimeOwner.isCurrent);
hooks.deregister();

for (const onShelf of [true, false]) {
  test(`详情只解析备用封面，解码回写和会话刷新不再请求：${onShelf ? '在架' : '候选组'}`, async t => {
    const primary = 'https://bad.test/primary.jpg';
    const fallback = 'https://good.test/fallback.jpg';
    const fileUri = 'file:///covers/decoded.jpg';
    const identity = { sourceId: 's1', bookId: 'b1' };
    const book = { title: '书', author: '作者', coverUrl: primary };
    const session: RemoteReadingSession = {
      identity, book, acquisitionMode: 'online', contentKind: 'text', detailUrl: 'https://s1/b1',
      tocUrl: 'https://s1/b1/toc', continuationVariables: [], hostRequirements: [],
      entries: [{ index: 0, title: '首章', url: 'https://s1/b1/0', variables: [] }],
    };
    const requests: string[] = [];
    const owner = Object.assign(ReaderRuntimeOwner.install({} as never), {
      imageResources: createReadingImageResourcesFixture(),
      supportsCoreCapability: (capability: string) => capability === 'cover.decode.transfer.v1',
      coverDecodeGateway: {
        resolveCover: async ({ imageUrl }: { imageUrl: string }) => {
          requests.push(imageUrl);
          return { kind: 'decoded', transferId: `cover-${requests.length}`, fileUri,
            bytes: new Uint8Array([1]), decoded: true, scriptApplied: true };
        },
        release: async () => {},
      },
      readingEntryPreparations: () => ({ setPaused: () => {} }),
      bookAcquisitions: () => ({
        setPreparationVisible: () => {}, readingProjectionRevision: () => 0,
        acquireBookWithBackgroundRefresh: async () => ({ session }),
        acquireCandidateGroup: async () => ({ session }),
      }),
      request: async (method: string) => ({ data: method === 'bookshelf.get' ? {
        book: onShelf ? { ...identity, ...book, contentKind: 'text', addedAt: 1, sortIndex: 0 } : null,
      } : {} }),
    });
    const host = new ReadingEntryHost(owner);
    t.after(() => { host.retire(); owner.retire(); });
    const open = (displayCoverUrl: string) => host.openRemote({
      seed: { ...identity, ...book, detailUrl: session.detailUrl, contentKind: 'text' },
      sourceName: '源A', fromSearch: true, displayCoverUrl,
    }, {
      isCurrent: () => true, afterDetailLayout: async () => {}, projectionAllowed: () => false, currentDirectory: () => [], offlineGeneration: () => 0,
      membership: () => ({ generation: 1, blocked: false, value: false }), changed: () => {},
      confirmChapterPay: async () => false, cacheDecision: async () => false,
      notice: () => {}, refreshShelf: () => {}, diagnostic: () => {},
    });
    await open(fallback);
    assert.deepEqual(requests, [fallback]);
    assert.equal(host.snapshot().session?.identity.bookId, identity.bookId, host.snapshot().loadingMessage);
    assert.equal(host.snapshot().inBookshelf, onShelf);
    assert.equal(host.snapshot().book?.displayCoverUrl, fileUri);
    assert.equal(host.readerSessionReady(session), true);
    assert.equal(host.snapshot().book?.displayCoverUrl, fileUri);
    assert.equal(host.snapshot().book?.coverUrl, primary);
    assert.deepEqual(requests, [fallback]);
    const replacement = 'https://good.test/replacement.jpg';
    await open(replacement);
    assert.deepEqual(requests, [fallback, replacement]);
    host.retire();
    const restored = host.snapshot().book?.displayCoverUrl;
    assert.equal(restored, replacement, 'return to the fallback image source, never to a released file or the failed primary');
    await open(restored);
    assert.deepEqual(requests, [fallback, replacement, replacement]);
    assert.equal(host.snapshot().book?.displayCoverUrl, fileUri);
  });
}
