import assert from 'node:assert/strict';
import test from 'node:test';
import {
  READING_COMMON_SPECIFIERS,
  READING_COMMON_SUFFIXES,
  STRICT_PERFORMANCE_KIT_STUB,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  loadEts: true,
  stripEtsDecorators: true,
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
  },
  suffixes: READING_COMMON_SUFFIXES,
});

const { ReaderControlDirectoryOperationsHost } =
  await import('../../entry/src/main/ets/features/reading/ui/ReaderControlDirectoryOperationsHost.ets');
const { ReaderDirectoryDataPublication } =
  await import('../../entry/src/main/ets/common/reading/ReaderDirectoryDataSnapshot.ts');
hooks.deregister();

test('ReaderControlDirectoryOperationsHost.refreshBookmarks accepts cloned admitted/expanded chapter objects with same identity and version', async () => {
  const chapter = {
    sourceId: 'src-a',
    bookId: 'book-1',
    chapterIndex: 2,
    chapterTitle: 'Chapter 2',
    body: 'text',
    bodyVersion: 'body-v2',
    processingVersion: 'proc-v1',
  };
  // Simulate directoryJumpProof.admit(...) / admitExpandedEntryWindow(...) cloning the chapter object
  let currentChapter = { ...chapter, directoryTargetProof: undefined };
  let capturedCurrent: (() => boolean) | undefined;
  let readCalls = 0;

  const host = new ReaderControlDirectoryOperationsHost(
    {
      chapter: () => currentChapter,
      parentEntries: () => [],
      publishEntriesRevision: () => {},
      tocEntries: () => [],
      catalogPending: () => false,
      catalogNavigation: () => undefined,
      readingToc: () => [],
      hydrateCatalog: async () => {},
      contentMetrics: () => undefined,
      chapterWindow: {} as never,
      chapterMap: () => undefined,
      setChapterMap: () => {},
    } as never,
    {
      selectionActive: (lifecycle: number, selection: number) => lifecycle === 1 && selection === 1,
      mounted: () => false,
      exiting: () => false,
      foreground: () => true,
      windowChromeActive: () => true,
      active: () => true,
      scope: () => ({ lifecycleToken: 1, sourceId: 'src-a', bookId: 'book-1' }),
      openRevision: () => 1,
      scheme: () => 'day',
    } as never,
    {
      read: async (_sourceId: string, _bookId: string, current: () => boolean) => {
        readCalls += 1;
        capturedCurrent = current;
      },
      publishFailed: () => {},
      message: () => '',
      entries: () => [],
    } as never,
    new ReaderDirectoryDataPublication() as never,
    {} as never,
    () => false,
    () => {},
    () => {},
    () => {},
    () => {},
  );

  host.refreshBookmarks(chapter as never, 1, 1);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(readCalls, 1);
  assert.ok(capturedCurrent);
  assert.equal(capturedCurrent!(), true, 'cloned chapter object with identical identity and version must stay current');

  // Expanded window clone retains same bodyVersion/processingVersion
  currentChapter = { ...chapter, directoryTargetProof: 'proof' as never };
  assert.equal(capturedCurrent!(), true);

  // Version drift immediately cancels the in-flight refresh
  currentChapter = { ...chapter, bodyVersion: 'body-v3' };
  assert.equal(capturedCurrent!(), false);

  currentChapter = { ...chapter, processingVersion: 'proc-v2' };
  assert.equal(capturedCurrent!(), false);
});
