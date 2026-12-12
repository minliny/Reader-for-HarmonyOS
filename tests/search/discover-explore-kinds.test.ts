import assert from 'node:assert/strict';
import { test } from 'node:test';
import { READING_COMMON_SPECIFIERS, READING_COMMON_SUFFIXES, registerStrictHarmonyHooks } from '../helpers/strict-harmony-hooks.ts';
import type { ReaderRuntimeOwner } from '../../entry/src/main/ets/app/ReaderRuntimeOwner.ts';

const hooks = registerStrictHarmonyHooks({
  specifiers: READING_COMMON_SPECIFIERS,
  suffixes: READING_COMMON_SUFFIXES,
});

const { DiscoverGateway } = await import('../../entry/src/main/ets/features/discover/application/DiscoverGateway.ts');
hooks.deregister();

test('loadExploreKinds skips Legado group headings with missing or null url without marking invalidCount', async () => {
  let partialCalls = 0;
  let lastPartialCount = -1;
  const runtime = {
    async requestBook(method: string, params: Record<string, unknown>, options: {
      canDispatch?: () => boolean;
      canContinue?: () => boolean;
      shouldCancel?: () => boolean;
    }, priority: string) {
      assert.equal(method, 'source.exploreKinds');
      assert.equal(params['sourceId'], 'legado-1');
      assert.equal(priority, 'foreground');
      assert.equal(options.canDispatch?.(), true);
      assert.equal(options.canContinue?.(), true);
      assert.equal(options.shouldCancel?.(), false);
      return {
        data: {
          kinds: [
            { title: '== 榜单分区 ==', url: null },
            { title: '== 仅标题分组 ==' },
            { title: '空白分隔', url: '   ' },
            { title: '玄幻', url: 'https://example.com/xuanhuan/{{page}}' },
            { title: '都市', url: 'https://example.com/dushi/{{page}}' },
          ],
        },
      };
    },
  } as unknown as ReaderRuntimeOwner;

  const gateway = new DiscoverGateway(runtime);
  const kinds = await gateway.loadExploreKinds(
    'legado-1',
    (invalidCount: number) => {
      partialCalls += 1;
      lastPartialCount = invalidCount;
    },
    () => true,
  );

  assert.deepEqual(kinds, [
    { title: '玄幻', url: 'https://example.com/xuanhuan/{{page}}' },
    { title: '都市', url: 'https://example.com/dushi/{{page}}' },
  ]);
  assert.equal(partialCalls, 1);
  assert.equal(lastPartialCount, 0);
});

test('loadExploreKinds counts non-string url and missing title as malformed rows', async () => {
  let reportedInvalid = 0;
  const runtime = {
    async requestBook() {
      return {
        data: {
          kinds: [
            { title: '坏URL类型', url: 123 },
            { url: 'https://example.com/no-title' },
            { title: '正常分类', url: 'https://example.com/ok' },
          ],
        },
      };
    },
  } as unknown as ReaderRuntimeOwner;

  const gateway = new DiscoverGateway(runtime);
  const kinds = await gateway.loadExploreKinds(
    'legado-2',
    (invalidCount: number) => { reportedInvalid = invalidCount; },
    () => true,
  );

  assert.deepEqual(kinds, [{ title: '正常分类', url: 'https://example.com/ok' }]);
  assert.equal(reportedInvalid, 2);
  await assert.rejects(
    () => gateway.loadExploreKinds('legado-2', undefined, () => true),
    /source\.exploreKinds returned malformed categories/,
  );
});
