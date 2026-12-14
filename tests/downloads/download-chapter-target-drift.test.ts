import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { JsonObject, ReaderCoreResultEvent } from '@reader/core-harmony';
import type { ShelfBook } from '../../entry/src/main/ets/app/ReaderCoreGatewayTypes.ts';
import type { SharedDownloadAction } from '../../entry/src/main/ets/features/downloads/application/SharedDownloadCoordinator.ts';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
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
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';
import { STRICT_HARMONY_PREFERENCES_STUB } from '../helpers/strict-harmony-preferences-stub.ts';

const hooks = registerStrictHarmonyHooks({
  loadEts: true,
  stripEtsDecorators: true,
  resolve: createRealCoreHarmonyIndexResolver(import.meta.url),
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    'libreader_core_napi.so': STRICT_CORE_NAPI_HOST_STUB,
    '@ohos.app.ability.common': 'export default {};',
    '@kit.AbilityKit': STRICT_ABILITY_KIT_STUB,
    '@kit.ArkUI': STRICT_ARKUI_WINDOW_METRICS_STUB,
    '@kit.BasicServicesKit': STRICT_BASIC_SERVICES_DEVICE_STUB,
    '@kit.RemoteCommunicationKit': STRICT_EMPTY_RCP_STUB,
    '@ohos.file.fs': createStrictHarmonyFsStub(),
    '@ohos.file.statvfs': 'export default {};',
    '@ohos.file.picker': 'export default {};',
    '@ohos.file.fileuri': 'export default {};',
    '@ohos.data.preferences': STRICT_HARMONY_PREFERENCES_STUB,
    '@ohos.security.cryptoFramework': STRICT_SHA256_CRYPTO_STUB,
    '@ohos.url': STRICT_OHOS_URL_STUB,
  },
  suffixes: {
    '/ReaderRuntimeOwner': READING_COMMON_SUFFIXES['/ReaderRuntimeOwner'],
  },
});

const { DownloadBookView, DownloadChapter } =
  await import('../../entry/src/main/ets/features/downloads/application/DownloadCore.ts');
const {
  downloadDeleteIdentity,
  isSharedDownloadActionAllowed,
  resolveSharedDownloadActionCapabilities,
} = await import('../../entry/src/main/ets/features/downloads/presentation/SharedDownloadActionPolicy.ts');
const {
  SharedDownloadPresentation,
  freezeDownloadChapterTargets,
  freezeDownloadRangeSnapshot,
  resolveDownloadChapterTargets,
  resolveDownloadRangeTargets,
  validateDownloadActionTargets,
} = await import('../../entry/src/main/ets/features/downloads/presentation/SharedDownloadPresentation.ets');
hooks.deregister();

const SHELF_BOOK: ShelfBook = {
  sourceId: 'source-1',
  bookId: 'book-1',
  title: 'Target Drift Book',
  author: 'Author',
  contentKind: 'text',
  addedAt: 100,
};

function makeChapters(count: number, suffix: string, savedIndexes: ReadonlySet<number> = new Set()): InstanceType<typeof DownloadChapter>[] {
  return Array.from({ length: count }, (_v, index) => {
    const saved = savedIndexes.has(index);
    return new DownloadChapter(
      index,
      `第${index + 1}章 (${suffix})`,
      `https://example.test/ch/${suffix}/${index}`,
      true,
      saved ? 'completed' : 'queued',
      saved,
      false,
      `rev-${suffix}-${index}`,
    );
  });
}

test('opening menu on chapter 10 (A), refreshing catalog so chapter 10 becomes B, rejects download/cancel/delete without operating on B', async () => {
  const operated: Array<{ action: SharedDownloadAction; chapterIds: string[] }> = [];
  const coordinatorStub = {
    jobs: () => [],
    books: () => [],
    snapshot: () => ({ jobs: [], error: '' }),
    subscribe: () => () => {},
    operate: async (action: SharedDownloadAction, request: { expectedChapters?: Array<{ chapterId: string }> }) => {
      operated.push({
        action,
        chapterIds: (request.expectedChapters ?? []).map(c => c.chapterId),
      });
    },
  };
  const storageStub = {
    completedBooks: async () => [],
    summary: async () => ({}),
    readPolicy: async () => ({ capacityBytes: 256 * 1024 * 1024, expiryDays: 30 }),
  };
  const ownerStub = {
    downloads: {
      getDownloadCoordinator: () => coordinatorStub,
      getDownloadStorageGateway: () => storageStub,
    },
    imageResources: createReadingImageResourcesFixture(),
    request: async (_method: string, _params?: JsonObject): Promise<ReaderCoreResultEvent> => ({
      protocolVersion: 1,
      requestId: 1,
      type: 'result',
      data: { books: [] },
    }),
  };

  const presentation = new SharedDownloadPresentation();
  presentation.open(
    ownerStub as never,
    'open-1',
    () => true,
    { kind: 'push', detailKey: '' },
    undefined,
    () => {},
  );

  // Initial catalog: chapter 10 is A (saved & navigable, plus queued/not saved variants).
  const bookA = new DownloadBookView(SHELF_BOOK);
  bookA.ready = true;
  bookA.chapters = makeChapters(15, 'A', new Set([10]));

  // User opens action menu on chapter 10 (A) -> freezes { index: 10, chapterId: '.../A/10' }.
  const frozenSelection = freezeDownloadChapterTargets([bookA.chapters[10]]);
  assert.deepEqual(frozenSelection, [{ index: 10, chapterId: 'https://example.test/ch/A/10' }]);
  const frozenDeleteId = downloadDeleteIdentity([bookA], [bookA.chapters[10]]);

  // Catalog refreshes so chapter 10 becomes B (`https://example.test/ch/B/10`).
  const bookB = new DownloadBookView(SHELF_BOOK);
  bookB.ready = true;
  bookB.chapters = makeChapters(15, 'B', new Set([10]));
  bookB.chapters[10] = new DownloadChapter(10, '第11章 (B)', 'https://example.test/ch/B/10', true, 'queued', true, false, 'rev-B-10');

  // Target resolution against refreshed book B MUST detect drift and return zero chapters.
  const resolution = resolveDownloadChapterTargets(bookB, frozenSelection);
  assert.equal(resolution.drifted, true);
  assert.deepEqual(resolution.chapters, []);

  // For download, pause, resume, cancel, and delete, validation MUST reject the drifted target.
  for (const action of ['download', 'pause', 'resume', 'cancel', 'delete'] as const) {
    const validation = validateDownloadActionTargets(
      [bookB],
      bookB.key,
      [],
      false,
      frozenSelection,
      action === 'delete' ? frozenDeleteId : undefined,
    );
    assert.equal(validation.drifted, true, `expected drift rejection for ${action}`);
    assert.equal(validation.ok, false, `expected validation failure for ${action}`);
    assert.equal(validation.chapters, undefined);

    if (validation.ok) {
      await presentation.operate('open-1', action, validation.books, validation.chapters, () => {});
    }
  }
  assert.deepEqual(operated, [], 'drifted target must never dispatch operate() on chapter B');

  // When chapter 10 stays A, validation resolves A and operate() receives only A.
  const valid = validateDownloadActionTargets([bookA], bookA.key, [], false, frozenSelection, frozenDeleteId);
  assert.equal(valid.drifted, false);
  assert.equal(valid.ok, true);
  assert.equal(valid.chapters?.length, 1);
  assert.equal(valid.chapters?.[0].chapterId, 'https://example.test/ch/A/10');
  const caps = resolveSharedDownloadActionCapabilities(valid.books, [], valid.chapters);
  assert.equal(isSharedDownloadActionAllowed('delete', caps), true);
  await presentation.operate('open-1', 'delete', valid.books, valid.chapters, () => {});
  assert.deepEqual(operated, [{ action: 'delete', chapterIds: ['https://example.test/ch/A/10'] }]);

  presentation.dispose();
});

test('range selection freezes chapter identities at open time and rejects when catalog chapters drift before confirmation', () => {
  const bookA = new DownloadBookView(SHELF_BOOK);
  bookA.ready = true;
  bookA.chapters = makeChapters(12, 'A');
  const snapshot = freezeDownloadRangeSnapshot(bookA.chapters);

  const bookB = new DownloadBookView(SHELF_BOOK);
  bookB.ready = true;
  bookB.chapters = makeChapters(12, 'A');
  bookB.chapters[10] = new DownloadChapter(10, '第11章 (B)', 'https://example.test/ch/B/10', true, 'none', false, false, 'rev-B-10');

  const driftedRange = resolveDownloadRangeTargets(bookB, snapshot, 9, 12);
  assert.equal(driftedRange.drifted, true);
  assert.deepEqual(driftedRange.targets, []);

  const validRange = resolveDownloadRangeTargets(bookA, snapshot, 9, 12);
  assert.equal(validRange.drifted, false);
  assert.equal(validRange.empty, false);
  assert.equal(validRange.targets.length, 4);
  assert.equal(validRange.targets[2].chapterId, 'https://example.test/ch/A/10');
});
