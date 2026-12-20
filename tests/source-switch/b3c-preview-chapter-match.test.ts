import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  STRICT_OHOS_UTIL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';
import type { SourceSwitchEffect, SourceSwitchLease } from '../../entry/src/main/ets/features/source/application/SourceSwitchHost.ts';

const hooks = registerStrictHarmonyHooks({
  loadEts: true,
  stripEtsDecorators: true,
  specifiers: {
    '@ohos.util': STRICT_OHOS_UTIL_STUB,
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    '../../../app/ReaderRuntimeOwner': 'export class ReaderRuntimeOwner { static isCurrent(owner) { return Boolean(owner?.__current); } }',
    '../../manga/application/MangaAdmissionGateway': 'export class MangaAdmissionGateway {}',
    '../../manga/application/MangaSourceSwitchGateway': 'export class MangaSwitchOperations {}',
    '../../reading/application/ReadingSessionGateway': 'export {};',
  },
});
const { SourceSwitchHost, matchPreviewChapter } = await import(
  '../../entry/src/main/ets/features/source/application/SourceSwitchHost.ts'
);
hooks.deregister();

function makeEntries(titles: string[]) {
  return titles.map((title, index) => ({
    index,
    title,
    url: `https://target.test/c/${index}`,
    variables: [],
  }));
}

async function runUnshelvedPreviewPick(currentChapterTitle: string, targetEntries: ReturnType<typeof makeEntries>) {
  const effects: SourceSwitchEffect[] = [];
  const consumedDuringDeliver: unknown[] = [];
  const runtime = {
    __current: true,
    currentLibraryActivationChecker: () => () => true,
    isLibraryReplacementInProgress: () => false,
    supportsCoreCapability: () => false,
    bookAcquisitions: () => ({
      sourceRegistryRevision: () => 1,
      subscribe: () => () => {},
      async acquireBook(seed: { sourceId: string; bookId: string; title: string; author: string }) {
        return {
          identity: { sourceId: seed.sourceId, bookId: seed.bookId },
          contentKind: 'text',
          sourceVersion: 'v1',
          book: { title: seed.title, author: seed.author },
          tocUrl: 'https://target.test/toc',
          entries: targetEntries,
          variables: [],
        };
      },
    }),
    async request(method: string) {
      if (method === 'source.list') {
        return {
          data: {
            sources: [{
              sourceId: 'target', name: 'Target', baseUrl: 'https://target.test', enabled: true,
              bookSourceType: 0, sourceVersion: 'v1',
            }],
          },
        };
      }
      if (method === 'bookshelf.get') return { data: { book: null } };
      if (method === 'search-book.list') return { data: { books: [] } };
      if (method === 'source.switch.pending.list') return { data: { pending: [] } };
      throw new Error(`unexpected ${method}`);
    },
  };
  const host = new SourceSwitchHost(runtime as never);
  const candidate = {
    sourceId: 'target',
    sourceName: 'Target',
    bookUrl: 'https://target.test/book/1',
    bookName: 'Preview Novel',
    author: 'Alice',
    category: 'novel' as const,
    sourceVersion: 'v1',
  };
  const lease: SourceSwitchLease = {
    isCurrent: () => true,
    changed: () => {},
    effect: (effect) => {
      effects.push(effect);
      if (effect.kind === 'previewReady') {
        consumedDuringDeliver.push(host.consumePendingPreviewTarget(effect.seed.sourceId, effect.seed.bookId));
      }
    },
  };
  const opened = host.open({
    query: {
      sourceId: 'origin',
      bookId: 'https://origin.test/book/1',
      bookName: 'Preview Novel',
      author: 'Alice',
      contentKind: 'text',
      currentChapterIndex: 1,
      currentChapterTitle,
    },
    inBookshelf: false,
    toc: [{ chapterIndex: 1, chapterTitle: currentChapterTitle }],
    knownCandidates: [candidate],
  }, lease);
  assert.equal(opened, true);
  await host.pick(candidate, host.current().scopeId);
  const afterDeliver = host.consumePendingPreviewTarget('target', 'https://target.test/book/1');
  return { effects, consumedDuringDeliver, afterDeliver };
}

test('B3-C item 3: unshelved preview switch matches unique chapter title, flags ambiguous/unmatched, and never leaks target', async () => {
  const unique = await runUnshelvedPreviewPick('第12章 破局', makeEntries(['序章', '第11章 暗流', '  第12章   破局  ']));
  const uniqueEffect = unique.effects.find((item) => item.kind === 'previewReady');
  assert.ok(uniqueEffect?.kind === 'previewReady', 'must deliver previewReady');
  assert.equal(uniqueEffect.chapterMatch, 'matched');
  assert.equal(uniqueEffect.chapterIndex, 2);
  assert.deepEqual(unique.consumedDuringDeliver, [{ kind: 'matched', chapterIndex: 2 }]);
  assert.equal(unique.afterDeliver, undefined, 'pending preview target must be cleared after deliver() returns');

  const ambiguous = await runUnshelvedPreviewPick('番外', makeEntries(['序章', '番外', '番外']));
  const ambiguousEffect = ambiguous.effects.find((item) => item.kind === 'previewReady');
  assert.ok(ambiguousEffect?.kind === 'previewReady');
  assert.equal(ambiguousEffect.chapterMatch, 'ambiguous');
  assert.equal(ambiguousEffect.chapterIndex, undefined, 'ambiguous duplicate title must not jump to index 0');

  const unmatched = await runUnshelvedPreviewPick('第99章 终章', makeEntries(['序章', '第1章 开始']));
  const unmatchedEffect = unmatched.effects.find((item) => item.kind === 'previewReady');
  assert.ok(unmatchedEffect?.kind === 'previewReady');
  assert.equal(unmatchedEffect.chapterMatch, 'unmatched');
  assert.equal(unmatchedEffect.chapterIndex, undefined, 'unmatched title must not jump to index 0');
});

test('B3-C item 3: matchPreviewChapter skips non-navigable and resumeOnly entries and returns none for empty titles', () => {
  assert.deepEqual(matchPreviewChapter(makeEntries(['第1章']), '   '), { kind: 'none' });
  const entries = [
    { index: 0, title: '第10章', url: 'https://a/0', navigable: false, variables: [] },
    { index: 1, title: '第10章', url: 'https://a/1', resumeOnly: true, variables: [] },
    { index: 2, title: '第10章', url: 'https://a/2', variables: [] },
  ];
  assert.deepEqual(matchPreviewChapter(entries, '第10章'), { kind: 'matched', chapterIndex: 2 });
});
