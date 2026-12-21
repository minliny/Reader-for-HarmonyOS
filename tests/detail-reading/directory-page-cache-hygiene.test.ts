import assert from 'node:assert/strict';
import { test } from 'node:test';
import type {
  ReaderDirectoryNavigationNode,
  ReaderDirectoryNavigationReady,
} from '../../entry/src/main/ets/features/reading/application/ReaderDirectoryNavigation.ts';
import { STRICT_ARKTS_UTIL_STUB, registerStrictHarmonyHooks } from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({ specifiers: { '@kit.ArkTS': STRICT_ARKTS_UTIL_STUB } });
const { clearReaderDirectoryBookStatesForRuntime, readerDirectoryScopeKey, readerDirectoryQuerySignature } =
  await import('../../entry/src/main/ets/features/reading/application/ReaderDirectoryNavigation.ts');
const testRuntime = {} as never;
const { DIRECTORY_PAGE_SIZE, ReaderDirectoryPageWindow, cacheReaderDirectoryNavigationPage, cachedDirectoryPage,
  directoryPagePrefix, sameDirectoryView } =
  await import('../../entry/src/main/ets/features/reading/application/ReaderDirectoryPageCache.ts');
hooks.deregister();

// These are Host projection inputs only. Real RPC, paging and runtime rebuild run in directory-rules-protocol.test.ts.
function view(bookId: string, runtimeScope = 1): ReaderDirectoryNavigationReady {
  return { status: 'ready', viewId: 'rev-1:1', runtimeScope, navigationRevision: 'rev-1',
    scopeKey: readerDirectoryScopeKey('local', bookId), querySignature: readerDirectoryQuerySignature(),
    nodes: [], visibleTotal: 300 };
}

function rows(prefix: string, offset: number, size: number): ReaderDirectoryNavigationNode[] {
  return Array.from({ length: size }, (_, i) => ({
    nodeId: `${prefix}:${offset + i}`, title: prefix, chapterIndex: offset + i,
    depth: 0, kind: 'target', hasChildren: false, expanded: false,
  }));
}

test('Host windows with equal view IDs isolate owner, book, query, sort, fold and v2 identity', () => {
  clearReaderDirectoryBookStatesForRuntime(testRuntime);
  assert.equal(DIRECTORY_PAGE_SIZE, 256);
  const a = view('book-alpha');
  const page0 = cacheReaderDirectoryNavigationPage(a, 0, { ...a, nodes: rows('alpha', 0, 256), nextOffset: 256 });
  assert.deepEqual(page0.nodes, []);
  cacheReaderDirectoryNavigationPage(a, 256, { ...a, nodes: rows('alpha', 256, 44) });
  assert.equal(cachedDirectoryPage(a, 0)?.nodes.length, 256);
  assert.equal(cachedDirectoryPage(a, 256)?.nodes.length, 44);
  assert.equal(cachedDirectoryPage(a, 256)?.nodes[0].nodeId, 'alpha:256');
  assert.equal(cachedDirectoryPage(a, 256)?.nextOffset, undefined);
  for (const other of [
    { ...a, querySignature: readerDirectoryQuerySignature('Boss') },
    { ...a, querySignature: readerDirectoryQuerySignature('', true) },
    { ...a, querySignature: readerDirectoryQuerySignature('', false, ['vol-1']) },
    view('book-beta'), view('book-alpha', 2), { ...a, viewId: 'rev-1:2' },
  ]) {
    assert.equal(sameDirectoryView(a, other), false);
    assert.equal(cachedDirectoryPage(other, 256), undefined);
  }
  const v2 = { ...a, identity: { sourceId: 'src', bookId: 'book-alpha', catalogRevision: 'cat-1', structureRevision: 'tree-1' } };
  cacheReaderDirectoryNavigationPage(v2, 256, { ...v2, nodes: rows('v2', 256, 44) });
  assert.equal(cachedDirectoryPage(v2, 256)?.nodes.length, 44);
  for (const change of [{ catalogRevision: 'cat-2' }, { structureRevision: 'tree-2' }, { sourceId: 'other' }]) {
    const next = { ...v2, identity: { ...v2.identity, ...change } };
    assert.notEqual(directoryPagePrefix(v2), directoryPagePrefix(next));
    assert.equal(cachedDirectoryPage(next, 256), undefined);
  }
});

test('Rebuilt runtime reusing viewId cannot read old pages or lose new pages when the old window clears', () => {
  clearReaderDirectoryBookStatesForRuntime(testRuntime);
  const first = view('book-alpha');
  const window = new ReaderDirectoryPageWindow();
  window.bind(first);
  window.put(256, rows('old', 256, 44));
  const next = view('book-alpha', 2);
  // Matching the full scope (including the owner) is still a hit.
  assert.equal(cachedDirectoryPage({ ...next, runtimeScope: first.runtimeScope }, 256)?.nodes[0].nodeId, 'old:256');
  assert.equal(cachedDirectoryPage(next, 256), undefined);
  cacheReaderDirectoryNavigationPage(next, 256, { ...next, nodes: rows('fresh', 256, 44) });
  assert.equal(window.get(256)?.[0].nodeId, 'old:256');
  window.clear();
  assert.equal(cachedDirectoryPage(next, 256)?.nodes[0].nodeId, 'fresh:256');
  const nextWindow = new ReaderDirectoryPageWindow();
  nextWindow.bind(next);
  nextWindow.clear();
  assert.equal(cachedDirectoryPage(next, 256), undefined);
  cacheReaderDirectoryNavigationPage(next, 256, { ...next, nodes: rows('new', 256, 44) });
  assert.equal(cachedDirectoryPage(next, 256)?.nodes[0].nodeId, 'new:256');
});

test('The 12-page budget is shared and clearing a window leaves other books intact', () => {
  clearReaderDirectoryBookStatesForRuntime(testRuntime);
  const a = new ReaderDirectoryPageWindow();
  const b = new ReaderDirectoryPageWindow();
  a.bind({ ...view('book-a'), visibleTotal: 12 * DIRECTORY_PAGE_SIZE });
  b.bind(view('book-b'));
  for (let i = 0; i < 12; i++) {
    const offset = i * DIRECTORY_PAGE_SIZE;
    a.put(offset, rows('a', offset, DIRECTORY_PAGE_SIZE));
  }
  assert.equal(a.keys().length, 12);
  assert.ok(a.get(0));
  b.put(0, rows('b', 0, DIRECTORY_PAGE_SIZE));
  assert.equal(a.get(256), undefined);
  assert.ok(a.get(0));
  assert.ok(b.get(0));
  a.clear();
  assert.equal(a.keys().length, 0);
  assert.ok(b.get(0));
});
