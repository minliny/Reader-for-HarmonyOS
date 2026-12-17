import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDownloadRuntimePortFixture } from '../helpers/download-runtime-ports-fixture.ts';
import { STRICT_HARMONY_PREFERENCES_STUB } from '../helpers/strict-harmony-preferences-stub.ts';
import { STRICT_PERFORMANCE_KIT_STUB, registerStrictHarmonyHooks } from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    '@ohos.data.preferences': STRICT_HARMONY_PREFERENCES_STUB,
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
  },
  suffixes: {
    '/ReaderRuntimeOwner': 'export class ReaderRuntimeOwner {}',
    '/ReadingSessionGateway': 'export class ReadingSessionGateway {}',
    '/MangaDownloadActionsGateway': 'export class MangaDownloadActionsGateway {}',
    '/ReadingOfflineGateway': 'export class ReadingOfflineGateway { retireLiveClears() {} } export class TextPrefetchSuspended extends Error {}',
    '/ReadingLegacyOperationDrain': 'export class CacheClearOperationIntentStore {}',
  },
});

const { SharedDownloadCoordinator, SharedDownloadAdmissionError } = await import(
  '../../entry/src/main/ets/features/downloads/application/SharedDownloadCoordinator.ts'
);
const { createReadingDownloadServices } = await import(
  '../../entry/src/main/ets/features/reading/application/ReadingDownloadServices.ts'
);
const { setDefaultDownloadReadingServices } = await import('../helpers/download-runtime-ports-fixture.ts');
setDefaultDownloadReadingServices(createReadingDownloadServices());
hooks.deregister();

test('Audit 2.3: SharedDownloadCoordinator.sourceKind normalizes top-level and nested numeric/string media types so comic/audio sources in summary mode are never misclassified as text', async () => {
  const cases: Array<{ source: Record<string, unknown>; expected: 'manga' | 'text' | 'unsupported' }> = [
    { source: { sourceId: 's1', name: 'Summary Comic Num', bookSourceType: 2 }, expected: 'manga' },
    { source: { sourceId: 's1', name: 'Summary Comic Str', bookSourceType: 'comic' }, expected: 'manga' },
    { source: { sourceId: 's1', name: 'Summary Manga Str', bookSourceType: 'manga' }, expected: 'manga' },
    { source: { sourceId: 's1', name: 'Summary Image Str', bookSourceType: 'image' }, expected: 'manga' },
    { source: { sourceId: 's1', name: 'Summary Group Comic', bookSourceType: 0, bookSourceGroup: '漫画' }, expected: 'manga' },
    { source: { sourceId: 's1', name: 'Summary Audio Num', bookSourceType: 1 }, expected: 'unsupported' },
    { source: { sourceId: 's1', name: 'Summary Audio Str', bookSourceType: 'audio' }, expected: 'unsupported' },
    { source: { sourceId: 's1', name: 'Summary Text Str', bookSourceType: 'text' }, expected: 'text' },
    { source: { sourceId: 's1', name: 'Nested Comic', bookSource: { bookSourceType: '2' } }, expected: 'manga' },
    { source: { sourceId: 's1', name: 'Top Fallback When Nested Null', bookSourceType: 'comic', bookSource: { bookSourceType: null } }, expected: 'manga' },
  ];

  for (const entry of cases) {
    const coordinator = new SharedDownloadCoordinator(createDownloadRuntimePortFixture({
      request: async (method: string) => {
        assert.equal(method, 'source.list');
        return { data: { sources: [entry.source] } };
      },
      getUIAbilityContext: () => ({ filesDir: '' }),
    }) as never, () => true);

    try {
      const sourceKindFn = (coordinator as unknown as { sourceKind(id: string): Promise<'manga' | 'text'> }).sourceKind.bind(coordinator);
      if (entry.expected === 'unsupported') {
        await assert.rejects(() => sourceKindFn('s1'), (err: unknown) => err instanceof SharedDownloadAdmissionError);
      } else {
        assert.equal(await sourceKindFn('s1'), entry.expected, `failed for ${JSON.stringify(entry.source)}`);
      }
    } finally {
      await coordinator.close();
    }
  }
});
