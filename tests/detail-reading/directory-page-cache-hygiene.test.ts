import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { stripTypeScriptTypes } from 'node:module';
import {
  READING_COMMON_SPECIFIERS,
  READING_COMMON_SUFFIXES,
  STRICT_ARKUI_FRAME_CALLBACK_STUB,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  loadEts: true,
  stripEtsDecorators: true,
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '@kit.ArkUI': STRICT_ARKUI_FRAME_CALLBACK_STUB,
    '../../../ui/foundation/ReaderPressFeedback': 'export class ReaderPressFeedback {}',
    '../../../ui/foundation/ReaderPressMotion': 'export const readerPressOpacity = () => 1; export const readerPressScale = () => 1; export const readerAnimatePress = () => {}; export class ReaderDelayedRowPress { cancel() {} }',
    '../../../ui/feedback/ReaderPageState': 'export function ReaderPageState() {}',
    '../../../ui/foundation/ReaderAppColors': 'export function readerAppColor() { return "#000000"; }',
    '../../../ui/foundation/ReaderFontFamilies': 'export const READER_FONT_NOTO_SANS_SC_UI_REGULAR = "sans";',
    '../../../ui/patterns/MangaDirectoryDisplay': 'export function mangaDirectoryDisplay() { return {}; }',
    '../../../ui/patterns/MangaDirectoryLayout': 'export function mangaDirectoryNodePlacements() { return []; } export function mangaDirectorySameNodeRun() { return false; }',
    '../../../ui/patterns/MangaDirectoryState': 'export function mangaDirectoryDownloadStatusText() { return ""; } export function mangaDirectoryDownloadStatusWidth() { return 0; }',
    '../../../ui/patterns/MangaDirectoryVisual': 'export const MANGA_DIRECTORY_VISUAL = {};',
  },
  suffixes: READING_COMMON_SUFFIXES,
  load(url) {
    const parsedUrl = new URL(url);
    if (parsedUrl.protocol === 'file:' && parsedUrl.pathname.endsWith('/ReaderDirectoryNavigationDataSource.ets')) {
      const fullSource = readFileSync(fileURLToPath(parsedUrl), 'utf8');
      const marker = '\n@Component\nexport struct ReaderDirectoryMangaEmptyState';
      const cutAt = fullSource.indexOf(marker);
      const source = cutAt >= 0 ? fullSource.slice(0, cutAt) : fullSource;
      return {
        format: 'module',
        source: stripTypeScriptTypes(source, { mode: 'strip', sourceUrl: parsedUrl.href }),
        shortCircuit: true,
      };
    }
    return undefined;
  },
});

const {
  clearReaderDirectoryBookStates,
  openReaderDirectoryNavigation,
  ReaderDirectoryNavigationGateway,
} = await import('../../entry/src/main/ets/features/reading/application/ReaderDirectoryNavigation.ts');
const {
  cacheReaderDirectoryNavigationPage,
  cachedDirectoryPage,
  ReaderDirectoryNavigationDataSource,
} = await import('../../entry/src/main/ets/features/reading/ui/ReaderDirectoryNavigationDataSource.ets');
hooks.deregister();

function makeOpenV1Runtime(nodesByBookAndQuery: (bookId: string, query: string, descending: boolean, collapsed: string[]) => Array<{
  nodeId: string; title: string; chapterIndex: number;
}>) {
  return {
    supportsCoreCapability: () => false,
    async request(method: string, params?: Record<string, unknown>) {
      if (method === 'reading.directory.view.open.v1') {
        const bookId = String(params?.['bookId'] ?? '');
        const query = String(params?.['query'] ?? '');
        const descending = params?.['descending'] === true;
        const collapsed = Array.isArray(params?.['collapsedNodeIds']) ? params['collapsedNodeIds'].map(String) : [];
        const rows = nodesByBookAndQuery(bookId, query, descending, collapsed);
        return {
          data: {
            status: 'ready',
            // Intentionally reuse same viewId & navigationRevision across books/queries to model open.v1 collisions.
            viewId: 'shared-v1-view',
            navigationRevision: 'rev-1',
            visibleTotal: 300,
            nodes: rows.map((row) => ({
              nodeId: row.nodeId,
              depth: 0,
              title: row.title,
              kind: 'target',
              chapterIndex: row.chapterIndex,
              hasChildren: false,
              expanded: true,
            })),
          },
        };
      }
      throw new Error(`Unexpected RPC ${method}`);
    },
  };
}

test('R20-04: open.v1 cached pages never collide across book switch, filter/sort/fold change, or clearReaderDirectoryBookStates()', async () => {
  clearReaderDirectoryBookStates();

  const runtime = makeOpenV1Runtime((bookId, query) => [{
    nodeId: `${bookId}:${query}:0`,
    title: `${bookId} ${query || 'all'} Ch0`,
    chapterIndex: 0,
  }]);
  const gateway = new ReaderDirectoryNavigationGateway(runtime as never);

  // 1. Open Book A via open.v1 (identity === undefined) and cache offset 256.
  const viewA = await openReaderDirectoryNavigation(gateway, { bookId: 'book-alpha', sourceId: 'local' }, () => true);
  assert.ok(viewA && viewA.status === 'ready');
  assert.equal(viewA.identity, undefined);

  cacheReaderDirectoryNavigationPage(viewA, 256, {
    viewId: viewA.viewId,
    visibleTotal: viewA.visibleTotal,
    nodes: [{
      nodeId: 'alpha-256',
      depth: 0,
      title: 'Alpha Chapter 256',
      kind: 'target',
      chapterIndex: 256,
      hasChildren: false,
      expanded: true,
    }],
  });
  assert.equal(cachedDirectoryPage(viewA, 256)?.nodes[0]?.nodeId, 'alpha-256');

  // 2. Book switch to Book B via open.v1 with same viewId & navigationRevision -> MUST NOT adopt Book A's cached page!
  const viewB = await openReaderDirectoryNavigation(gateway, { bookId: 'book-beta', sourceId: 'local' }, () => true);
  assert.ok(viewB && viewB.status === 'ready');
  assert.equal(
    cachedDirectoryPage(viewB, 256),
    undefined,
    'open.v1 book switch must never adopt prior book cached page',
  );

  // Also verify DataSource.replace(viewB) does not adopt Book A's page at offset 256.
  const ds = new ReaderDirectoryNavigationDataSource(() => {});
  ds.replace(viewA);
  ds.replace(viewB);
  assert.equal(ds.loadedNode(256), undefined, 'DataSource must not adopt stale page across book switch');

  // 3. Same-book filter / descending / collapsedNodeIds changes MUST NOT adopt unfiltered cached page!
  const viewAFiltered = await openReaderDirectoryNavigation(
    gateway,
    { bookId: 'book-alpha', sourceId: 'local', query: 'Boss' },
    () => true,
  );
  assert.ok(viewAFiltered && viewAFiltered.status === 'ready');
  assert.equal(
    cachedDirectoryPage(viewAFiltered, 256),
    undefined,
    'filter query change must invalidate page cache prefix',
  );

  const viewADescending = await openReaderDirectoryNavigation(
    gateway,
    { bookId: 'book-alpha', sourceId: 'local', descending: true },
    () => true,
  );
  assert.ok(viewADescending && viewADescending.status === 'ready');
  assert.equal(
    cachedDirectoryPage(viewADescending, 256),
    undefined,
    'descending order change must invalidate page cache prefix',
  );

  const viewACollapsed = await openReaderDirectoryNavigation(
    gateway,
    { bookId: 'book-alpha', sourceId: 'local', collapsedNodeIds: ['vol-1'] },
    () => true,
  );
  assert.ok(viewACollapsed && viewACollapsed.status === 'ready');
  assert.equal(
    cachedDirectoryPage(viewACollapsed, 256),
    undefined,
    'collapsedNodeIds change must invalidate page cache prefix',
  );

  // 4. Runtime reset / library switch (clearReaderDirectoryBookStates) clears directoryPages cache!
  assert.equal(cachedDirectoryPage(viewA, 256)?.nodes[0]?.nodeId, 'alpha-256');
  clearReaderDirectoryBookStates();
  assert.equal(
    cachedDirectoryPage(viewA, 256),
    undefined,
    'clearReaderDirectoryBookStates() must clear directoryPages cache',
  );
});
