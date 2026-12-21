import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  clearReaderDirectoryBookStates,
  openReaderDirectoryNavigation,
  readerDirectoryCollapsedIds,
  readerDirectoryScopeKey,
  readerDirectoryToggleCollapsed,
  type ReaderDirectoryNavigationPort,
  type ReaderDirectoryNavigationQuery,
} from '../../entry/src/main/ets/features/reading/application/ReaderDirectoryNavigation.ts';

test('M4-5 (A2-D4): failed locateCurrent reopen does not mutate shared collapsedNodeIds', async () => {
  const sourceId = 'src-m45-fail';
  const bookId = 'book-m45-fail';
  const scopeKey = readerDirectoryScopeKey(sourceId, bookId);
  clearReaderDirectoryBookStates();
  // Admit revision and fold 'vol-1'.
  let callCount = 0;
  const gateway: ReaderDirectoryNavigationPort = {
    open: async (query: ReaderDirectoryNavigationQuery) => {
      callCount += 1;
      if (callCount === 1) {
        return {
          status: 'ready',
          viewId: 'v1',
          runtimeScope: 1,
          navigationRevision: 'rev-1',
          nodes: [],
          visibleTotal: 10,
          currentAncestorNodeId: 'vol-1',
        };
      }
      // Second open (with vol-1 expanded) fails!
      return { status: 'unavailable', reason: 'stale' };
    },
    page: async () => { throw new Error('unused'); },
    resolveTarget: async () => { throw new Error('unused'); },
  };
  readerDirectoryToggleCollapsed(scopeKey, 'rev-1', 'vol-1');
  assert.deepEqual(readerDirectoryCollapsedIds(scopeKey), ['vol-1']);

  const opened = await openReaderDirectoryNavigation(
    gateway,
    { sourceId, bookId, locateCurrent: true, limit: 256 },
    () => true,
  );
  assert.equal(opened, undefined);
  assert.deepEqual(
    readerDirectoryCollapsedIds(scopeKey),
    ['vol-1'],
    'failed reopen must leave shared collapsedNodeIds untouched',
  );
});

test('M4-5 (A2-D4): successful locateCurrent reopen publishes expanded ancestor only after target view is admitted', async () => {
  const sourceId = 'src-m45-ok';
  const bookId = 'book-m45-ok';
  const scopeKey = readerDirectoryScopeKey(sourceId, bookId);
  clearReaderDirectoryBookStates();
  const seenCollapsed: string[][] = [];
  const gateway: ReaderDirectoryNavigationPort = {
    open: async (query: ReaderDirectoryNavigationQuery) => {
      seenCollapsed.push((query.collapsedNodeIds ?? []).slice());
      if (seenCollapsed.length === 1) {
        return {
          status: 'ready',
          viewId: 'v1',
          runtimeScope: 1,
          navigationRevision: 'rev-1',
          nodes: [],
          visibleTotal: 10,
          currentAncestorNodeId: 'vol-1',
        };
      }
      return {
        status: 'ready',
        viewId: 'v2',
        runtimeScope: 1,
        navigationRevision: 'rev-1',
        nodes: [],
        visibleTotal: 20,
        currentVisibleIndex: 7,
      };
    },
    page: async () => { throw new Error('unused'); },
    resolveTarget: async () => { throw new Error('unused'); },
  };
  readerDirectoryToggleCollapsed(scopeKey, 'rev-1', 'vol-1');
  readerDirectoryToggleCollapsed(scopeKey, 'rev-1', 'vol-2');

  const opened = await openReaderDirectoryNavigation(
    gateway,
    { sourceId, bookId, locateCurrent: true, limit: 256 },
    () => true,
  );
  assert.ok(opened !== undefined && opened.locateCurrent === true);
  assert.deepEqual(
    readerDirectoryCollapsedIds(scopeKey),
    ['vol-2'],
    'only the ancestor of the admitted current target should be expanded',
  );
});

test('M4-5 (A2-D1, A2-D4, A2-D5, NEW-A2-D7): surface wiring and single startAtCatalogTop owner', () => {
  const mangaSrc = readFileSync(
    new URL('../../entry/src/main/ets/features/manga/ui/MangaReadingSurface.ets', import.meta.url),
    'utf8',
  );
  const dirSrc = readFileSync(
    new URL('../../entry/src/main/ets/features/reading/ui/ReaderDirectoryNavigationSurface.ets', import.meta.url),
    'utf8',
  );
  const dsSrc = readFileSync(
    new URL('../../entry/src/main/ets/features/reading/ui/ReaderDirectoryNavigationDataSource.ets', import.meta.url),
    'utf8',
  );
  // A2-D1: MangaReadingSurface supplies all 5 missing props
  assert.match(mangaSrc, /scroller: this\.directoryScroller/);
  assert.match(mangaSrc, /directoryEntriesRevision: this\.revision/);
  assert.match(mangaSrc, /chapterInputCurrent:/);
  assert.match(mangaSrc, /onClearSearch:/);
  assert.match(mangaSrc, /fallbackBuilder:/);
  // A2-D1: ownedScroller default in ReaderDirectoryNavigationSurface
  assert.match(dirSrc, /private readonly ownedScroller: Scroller = new Scroller\(\);/);
  // A2-D4: one-shot locateTicket cleared in onInvalidated
  assert.match(dirSrc, /this\.consumedLocateTicket = this\.locateTicket;\s*this\.locate = false;/);
  // A2-D5: chapterOffsetScalar forwarded + single highlight via isCurrentNode
  assert.match(dirSrc, /chapterOffsetScalar: this\.currentChapterIndex < 0 \? undefined : Math\.max\(0, Math\.floor\(this\.currentChapterOffsetScalar\)\)/);
  assert.match(dirSrc, /const current = this\.isCurrentNode\(item\);/);
  // NEW-A2-D7: startAtCatalogTop unified in resolveDirectoryPositionPlan
  assert.match(dsSrc, /if \(adoptingView && view\.startAtCatalogTop\)/);
  assert.doesNotMatch(dirSrc, /if \(adoptingView && view\.startAtCatalogTop\)/);
});
