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

function emptyUiBodies(source: string, markerRe: RegExp): string {
  let result = '';
  let cursor = 0;
  while (cursor < source.length) {
    markerRe.lastIndex = cursor;
    const match = markerRe.exec(source);
    if (match === null) {
      result += source.slice(cursor);
      break;
    }
    const openBrace = source.indexOf('{', match.index + match[0].length - 1);
    if (openBrace < 0) {
      result += source.slice(cursor);
      break;
    }
    let depth = 0;
    let inSingle = false;
    let inDouble = false;
    let inTemplate = false;
    let escaped = false;
    let closeBrace = -1;
    for (let i = openBrace; i < source.length; i += 1) {
      const ch = source[i];
      if (escaped) { escaped = false; continue; }
      if (ch === '\\' && (inSingle || inDouble || inTemplate)) { escaped = true; continue; }
      if (!inDouble && !inTemplate && ch === '\'') { inSingle = !inSingle; continue; }
      if (!inSingle && !inTemplate && ch === '"') { inDouble = !inDouble; continue; }
      if (!inSingle && !inDouble && ch === '`') { inTemplate = !inTemplate; continue; }
      if (inSingle || inDouble || inTemplate) continue;
      if (ch === '{') depth += 1;
      else if (ch === '}') {
        depth -= 1;
        if (depth === 0) { closeBrace = i; break; }
      }
    }
    if (closeBrace < 0) {
      result += source.slice(cursor);
      break;
    }
    result += source.slice(cursor, openBrace) + '{}';
    cursor = closeBrace + 1;
  }
  return result;
}

function prepareDirectoryDataSourceForNode(fullSource: string): string {
  const marker = '\n@Component\nexport struct ReaderDirectoryMangaEmptyState';
  const start = fullSource.indexOf(marker);
  if (start < 0) return fullSource;
  const openBrace = fullSource.indexOf('{', start);
  let depth = 0;
  let closeBrace = -1;
  for (let i = openBrace; i < fullSource.length; i += 1) {
    if (fullSource[i] === '{') depth += 1;
    else if (fullSource[i] === '}') {
      depth -= 1;
      if (depth === 0) { closeBrace = i; break; }
    }
  }
  if (closeBrace < 0) return fullSource;
  return fullSource.slice(0, start) +
    '\nexport function ReaderDirectoryMangaEmptyState() {}\n' +
    fullSource.slice(closeBrace + 1);
}

function prepareDirectorySurfaceForNode(fullSource: string): string {
  const rowStructIdx = fullSource.indexOf('\n@Component\nstruct ReaderMangaDirectoryPaintRow');
  let source = rowStructIdx >= 0 ? fullSource.slice(0, rowStructIdx) : fullSource;
  source = emptyUiBodies(source, /\n[ \t]*@Builder\b[\s\S]*?\)\s*\{/g);
  source = emptyUiBodies(source, /\n[ \t]*build\s*\(\s*\)\s*\{/g);
  source = source.replace(
    /\bexport\s+struct\s+ReaderDirectoryNavigationSurface\b/,
    'export class ReaderDirectoryNavigationSurface',
  );
  source = source.replace(
    /@(?:Component|Observed|Track|State|Prop|Link|Provide|Consume|Watch|StorageLink|StorageProp|Local|Param|Once|Event|BuilderParam|Builder)\b(?:\([^)\n]*\))?[ \t]*(?:\r?\n)?/g,
    '',
  );
  return source;
}

Object.assign(globalThis, { EdgeEffect: { None: 0 } });

const hooks = registerStrictHarmonyHooks({
  loadEts: true,
  stripEtsDecorators: true,
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '@kit.ArkUI': `${STRICT_ARKUI_FRAME_CALLBACK_STUB}\nexport const LengthMetrics = { vp: (v) => v };`,
    '../../../ui/foundation/ReaderMotionPolicy': 'export function readerMotionAnimateParam() { return {}; }',
    '../../../ui/foundation/ReaderPressFeedback': 'export class ReaderPressFeedback {}',
    '../../../ui/foundation/ReaderPressMotion': 'export const readerPressOpacity = () => 1; export const readerPressScale = () => 1; export const readerAnimatePress = () => {}; export class ReaderDelayedRowPress { cancel() {} }',
    '../../../ui/feedback/ReaderPageState': 'export function ReaderPageState() {}',
    '../../../ui/feedback/ReaderRecoveryAction': 'export function ReaderRecoveryAction() {}',
    '../../../ui/feedback/ReaderTransientFeedback': 'export class ReaderTransientFeedback { reset() {} }',
    '../../../ui/foundation/ReaderAppColors': 'export function readerAppColor() { return "#000000"; }',
    '../../../ui/foundation/ReaderActionIconResources': 'export function readerUiSymbol() { return ""; }',
    '../../../ui/foundation/ReaderSymbolIcon': 'export function ReaderSymbolIcon() {}',
    '../../../ui/controls/ReaderActionAccessibility': 'export class ReaderActionAccessibility {}',
    '../../../ui/controls/ReaderButton': 'export function ReaderButton() {}',
    '../../../ui/layout/ReaderScrollLayout': 'export class ReaderScrollLayout { constructor() {} } export function readerScrollDistanceFromTop() { return 0; } export function readerScrollEndOffset() { return 0; } export function readerScrollStartOffset() { return 0; }',
    '../../../ui/foundation/ReaderFonts': 'export function mangaSheetFontsReady() { return true; } export async function prepareMangaSheetFonts() { return true; }',
    '../../../app/ReaderRuntimeOwner': 'export class ReaderRuntimeOwner { static current() { return undefined; } static directoryStateOwner() { return undefined; } static isCurrent() { return true; } }',
    '../../../ui/foundation/ReaderFontFamilies': 'export const READER_FONT_NOTO_SANS_SC_UI_REGULAR = "sans";',
    '../../../ui/patterns/MangaDirectoryDisplay': 'export function mangaDirectoryDisplay() { return {}; }',
    '../../../ui/patterns/MangaDirectoryLayout': 'export function mangaDirectoryNodePlacements() { return []; } export function mangaDirectorySameNodeRun() { return false; }',
    '../../../ui/patterns/MangaDirectoryState': 'export function mangaDirectoryDownloadStatusText() { return ""; } export function mangaDirectoryDownloadStatusWidth() { return 0; }',
    '../../../ui/patterns/MangaDirectoryVisual': 'export const MANGA_DIRECTORY_VISUAL = {}; export function mangaDirectoryColor() { return "#000000"; } export function mangaDirectoryScale() { return 1; }',
    './ReaderDirectoryChapterRow': 'export function ReaderDirectoryChapterRow() {}',
  },
  suffixes: READING_COMMON_SUFFIXES,
  load(url) {
    const parsedUrl = new URL(url);
    if (parsedUrl.protocol === 'file:' && parsedUrl.pathname.endsWith('/ReaderDirectoryNavigationDataSource.ets')) {
      const fullSource = readFileSync(fileURLToPath(parsedUrl), 'utf8');
      return {
        format: 'module',
        source: stripTypeScriptTypes(prepareDirectoryDataSourceForNode(fullSource), { mode: 'strip', sourceUrl: parsedUrl.href }),
        shortCircuit: true,
      };
    }
    if (parsedUrl.protocol === 'file:' && parsedUrl.pathname.endsWith('/ReaderDirectoryNavigationSurface.ets')) {
      const fullSource = readFileSync(fileURLToPath(parsedUrl), 'utf8');
      return {
        format: 'module',
        source: stripTypeScriptTypes(prepareDirectorySurfaceForNode(fullSource), { mode: 'strip', sourceUrl: parsedUrl.href }),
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
const { ReaderDirectoryNavigationSurface } =
  await import('../../entry/src/main/ets/features/reading/ui/ReaderDirectoryNavigationSurface.ets');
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

test('R20-04: ReaderDirectoryNavigationSurface.adoptView accepts same-book open.v1 transitions with colliding viewId when filter/sort/fold inputs change', async () => {
  clearReaderDirectoryBookStates();

  const runtime = makeOpenV1Runtime((bookId, query, descending, collapsed) => [{
    nodeId: `${bookId}:${query}:${descending ? 'desc' : 'asc'}:${collapsed.join(',')}:0`,
    title: `${bookId} ${query || 'all'} ${descending ? 'desc' : 'asc'} Ch0`,
    chapterIndex: 0,
  }]);
  const gateway = new ReaderDirectoryNavigationGateway(runtime as never);

  const initialView = await openReaderDirectoryNavigation(
    gateway,
    { bookId: 'book-alpha', sourceId: 'local', query: '', descending: false, collapsedNodeIds: [] },
    () => true,
  );
  assert.ok(initialView && initialView.status === 'ready');
  assert.equal(initialView.viewId, 'shared-v1-view');

  const filteredView = await openReaderDirectoryNavigation(
    gateway,
    { bookId: 'book-alpha', sourceId: 'local', query: 'Boss', descending: true, collapsedNodeIds: ['vol-1'] },
    () => true,
  );
  assert.ok(filteredView && filteredView.status === 'ready');
  assert.equal(filteredView.viewId, 'shared-v1-view');

  const surface = new ReaderDirectoryNavigationSurface() as unknown as {
    bookId: string;
    sourceId: string;
    adoptView: (view: typeof initialView) => void;
    view: typeof initialView | undefined;
    dataSource: InstanceType<typeof ReaderDirectoryNavigationDataSource>;
  };
  surface.bookId = 'book-alpha';
  surface.sourceId = 'local';

  surface.adoptView(initialView);
  assert.equal(surface.dataSource.loadedNode(0)?.nodeId, 'book-alpha::asc::0');

  surface.adoptView(filteredView);
  assert.equal(
    surface.view,
    filteredView,
    'adoptView must not short-circuit on colliding open.v1 viewId when query/sort/fold inputs changed',
  );
  assert.equal(
    surface.dataSource.loadedNode(0)?.nodeId,
    'book-alpha:Boss:desc:vol-1:0',
    'adoptView must replace dataSource rows with the new filtered/sorted/folded view',
  );
});
