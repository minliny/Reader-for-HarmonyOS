import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { decodeShelfBook } from '../../entry/src/main/ets/features/source/application/SourceWire.ts';
import { readableBookshelfSourceName } from '../../entry/src/main/ets/common/BookshelfSourceNameProjection.ts';

const ROOT = path.resolve(import.meta.dirname, '..', '..');

function readEts(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function block(source: string, start: string, end: string): string {
  const from = source.indexOf(start);
  assert.ok(from >= 0, `missing block start: ${start}`);
  const to = source.indexOf(end, from + start.length);
  assert.ok(to > from, `missing block end: ${end}`);
  return source.slice(from, to);
}

function method(source: string, signature: string, endMarker: string = '\n  }\n'): string {
  const start = source.indexOf(signature);
  assert.ok(start >= 0, `missing method: ${signature}`);
  return block(source.slice(start), signature, endMarker);
}

test('W7-H4 #4 shelf wire decodes optional sourceName and source names keep colon prefixes', () => {
  const decoded = decodeShelfBook({
    sourceId: 'source-a', bookId: 'book-a', title: '书', author: '', addedAt: 1, sourceName: 'V2:笔趣阁',
  });
  assert.equal(decoded.sourceName, 'V2:笔趣阁');
  const bare = decodeShelfBook({ sourceId: 'source-a', bookId: 'book-a', title: '书', author: '', addedAt: 1 });
  assert.equal(bare.sourceName, undefined);

  assert.equal(readableBookshelfSourceName('source-a', 'V2:笔趣阁'), true);
  assert.equal(readableBookshelfSourceName('source-a', 'ReaderNovelA'), true);
  assert.equal(readableBookshelfSourceName('source-a', 'https://source.example.test'), false);
  assert.equal(readableBookshelfSourceName('source-a', 'www.source.example.test'), false);
  assert.equal(readableBookshelfSourceName('source-a', '书源名称暂不可用'), false);
  assert.equal(readableBookshelfSourceName('source-a', '书源已移除'), false);

  const projection = readEts('entry/src/main/ets/common/BookshelfSourceNameProjection.ts');
  assert.equal(projection.includes('/^[a-z][a-z0-9+.-]*:/i'), false);
  assert.match(projection, /!\/\^https\?:\\\/\\\/\/i\.test\(name\) && !\/\^www\\\.\/i\.test\(name\)/);
  const gateway = readEts('entry/src/main/ets/app/ReaderCoreGateway.ts');
  assert.equal(gateway.includes('/^[a-z][a-z0-9+.-]*:/i'), false);
  assert.match(gateway, /!\/\^https\?:\\\/\\\/\/i\.test\(name\) && !\/\^www\\\.\/i\.test\(name\)/);
  const wire = readEts('entry/src/main/ets/features/source/application/SourceWire.ts');
  assert.match(wire, /lastChapter: optionalString\(book, 'lastChapter'\),\s*sourceName: optionalString\(book, 'sourceName'\),/);
});

test('W7-H4 #4 source switch captures the resolved name before advance retires named candidates', () => {
  const journey = readEts('entry/src/main/ets/app/composition/ReaderSourceSwitchJourney.ets');
  const commit = block(journey, 'commit(book: ShelfBook, session?: RemoteReadingSession, chapterIndex?: number): void {', '\n  reopenCommitted(');
  const capture = commit.indexOf('const resolvedSourceName = this.ports.sourceName(book.sourceId, book.sourceName);');
  const advance = commit.indexOf('this.ports.advance();');
  assert.ok(capture > 0 && advance > capture, 'sourceName must be captured before advance()');
  assert.match(commit, /return \{ sourceName: resolvedSourceName, ports: this\.ports\.entryPorts\(owner\) \};/);
  assert.match(commit, /this\.reopenCommitted\(book, resolvedSourceName\);/);
  assert.equal(commit.includes('this.ports.sourceName(book.sourceId, book.sourceName), ports'), false);

  const reopen = block(journey, 'reopenCommitted(book: ShelfBook, resolvedSourceName?: string): void {', '\n  retire(): void {');
  assert.match(reopen, /const resolved = resolvedSourceName \?\? this\.ports\.sourceName\(book\.sourceId, book\.sourceName\);/);
  assert.match(reopen, /readableBookshelfSourceName\(book\.sourceId, trimmed\)/);
  assert.equal(reopen.includes('...book'), false, 'ArkTS forbids object spread');
  assert.match(reopen, /this\.ports\.entryActions\(\)\.openShelfEntry\(book, 'committedSource', parent, sourceNameOverride\);/);

  const workflowPorts = block(journey, 'reopen: (book: ShelfBook)', 'closed: this.ports.navigationSettled,');
  assert.match(workflowPorts, /reopen: \(book: ShelfBook\): void => \{\s*this\.cacheNamedCandidates\(\);\s*this\.reopenCommitted\(book, this\.ports\.sourceName\(book\.sourceId, book\.sourceName\)\);\s*\},/);
  assert.match(workflowPorts, /detailForShelf: \(book: ShelfBook\): ReadingBookDetail => \{\s*this\.cacheNamedCandidates\(\);\s*return this\.ports\.entry\(\)\.detailForShelf\(book, this\.ports\.sourceName\(book\.sourceId, book\.sourceName\)\);\s*\},/);

  const actions = readEts('entry/src/main/ets/app/composition/ReaderReadingEntryActions.ets');
  assert.match(actions, /openShelfEntry\(book: ShelfBook, intent: ReadingShelfEntryIntent, parent\?: DetailReturnRoute,\s*sourceNameOverride\?: string, chapterIndex\?: number,\s*mangaOfflineChapterId\?: string\): boolean \{/);
  const override = method(actions, 'openShelfEntry(book: ShelfBook, intent: ReadingShelfEntryIntent, parent?: DetailReturnRoute,');
  assert.match(override, /const overrideName = sourceNameOverride\?\.trim\(\);/);
  assert.match(override, /sourceName: \(\): string => overrideName !== undefined && overrideName\.length > 0\s*\?\s*overrideName : this\.ports\.sourceName\(book\.sourceId, book\.sourceName\),/);
  assert.equal(override.includes('...book'), false);

  const retire = block(journey, 'retire(): void {', '\n  private cacheNamedCandidates()');
  assert.match(retire, /this\.cacheNamedCandidates\(\);\s*this\.ports\.manga\(\)\.retire\(\);/);
  const workflow = block(journey, 'workflow(): SourceSwitchWorkflowPorts {', 'return {');
  assert.match(workflow, /this\.cacheNamedCandidates\(\);/);
  const cache = block(journey, 'private cacheNamedCandidates(): void {', '\n  presentReaderFailure()');
  assert.match(cache, /this\.ports\.search\(\)\.rememberNamedSources\(rows\);/);

  const search = readEts('entry/src/main/ets/features/search/presentation/LibrarySearchPresentation.ets');
  assert.match(search, /rememberNamedSources\(sources: readonly BookshelfNamedSource\[\]\): void \{/);
  assert.match(search, /namedSources\(\): BookshelfNamedSource\[\] \{ return this\.namedSourcesCache; \}/);

  const builders = readEts('entry/src/main/ets/app/composition/AppRouteLibraryPortBuilders.ets');
  const sources = block(builders, 'sources: (): BookshelfNamedSource[][] => {', 'membership: (books: ShelfBook[]): void =>');
  assert.match(sources, /host\.librarySearch\.namedSources\?\.\(\) \?\? \[\],/);
  assert.match(sources, /if \(host\.sourceSwitchPresentation !== undefined\) groups\.push\(sourceSwitchNamedSources\(host\.sourceSwitchPresentation\)\);/);
  assert.match(sources, /if \(host\.discoverPresentation !== undefined\) groups\.push\(discoverNamedSources\(host\.discoverPresentation\)\);/);
  assert.match(builders, /readonly sourceSwitchPresentation\?: SourceSwitchPresentation;/);
  assert.match(builders, /readonly discoverPresentation\?: DiscoverScenePresentation;/);

  const lifecycle = readEts('entry/src/main/ets/features/reading/application/ReadingEntryLifecycle.ts');
  const bind = block(lifecycle, 'bindReader(', '\n  private ');
  assert.match(bind, /if \(book\.sourceId !== LOCAL_SOURCE_ID && bookshelfSourceNameNeedsLookup\(book\.sourceId, book\.sourceName\)\) \{\s*void this\.resolveSourceName\(session, scope, lease\);\s*\}/);
  assert.match(lifecycle, /private async resolveSourceName\(session: RemoteReadingSession \| undefined, scope: number, lease: ReadingEntryLease\): Promise<void> \{/);
  const resolve = block(lifecycle, 'private async resolveSourceName(', '\n  private ');
  assert.match(resolve, /const sessionMatches = \(\): boolean => session === undefined \|\| this\.sameBook\(this\.state\.session, session\.identity\);/);
});

test('W7-H4 #5 search and detail navigation batch publication and stop blocking untyped shelf matches', () => {
  const results = readEts('entry/src/main/ets/features/search/ui/LibrarySearchResults.ets');
  const syncRows = method(results, 'private syncRows(): void {');
  assert.match(syncRows, /if \(!this\.mounted \|\| !this\.presented \|\| !this\.isCurrent\(\)\) return;/);
  assert.match(results, /@Prop @Watch\('visibilityChanged'\) presented: boolean = true;/);
  const visibility = method(results, 'private visibilityChanged(): void {');
  assert.match(visibility, /if \(this\.presented\) \{ this\.syncRows\(\); this\.restorePosition\(\); \}/);

  const index = readEts('entry/src/main/ets/pages/Index.ets');
  assert.match(index, /if \(this\.route === 'search'\) void this\.librarySearch\.publicationRevision;/);
  assert.equal(index.split('this.librarySearch.publicationRevision').length - 1, 1);

  const search = readEts('entry/src/main/ets/features/search/presentation/LibrarySearchPresentation.ets');
  assert.equal(search.includes('confirmMatch'), false);
  assert.equal(search.includes('match.kind !== \'matched\' || match.book.contentKind !== undefined'), false);
  const select = method(search, 'selectResult(book: SearchBook, variants: SearchBook[], shelf: ShelfBook[], ports: LibrarySearchSelectionPorts,');
  assert.match(select, /const match = resolveBookshelfBook\(book, variants, membership\);\s*\/\/ An untyped shelf match opens the detail route immediately; kind confirmation runs after the route commits\.\s*remote\(match\);/);

  const actions = readEts('entry/src/main/ets/app/composition/ReaderReadingEntryActions.ets');
  const prepare = method(actions, 'private prepareDetailRoute(owner: ReaderRuntimeOwner, resume: boolean, parent?: DetailReturnRoute,');
  const show = prepare.indexOf('if (commitRoute) this.navigation.show(route);');
  const advance = prepare.indexOf('const generation = this.ports.advance();');
  assert.ok(show > 0 && advance > show, 'navigation.show must commit before advance publishes');
  assert.equal(actions.includes('this.ports.show(route)'), false);
  assert.match(actions, /this\.prepareDetailRoute\(owner, resume, parent, download === undefined\);/);
  assert.match(actions, /if \(download !== undefined && input\.shelfSnapshot !== undefined && input\.shelfSnapshot\.contentKind === undefined\) \{/);

  const lifecycle = readEts('entry/src/main/ets/features/reading/application/ReadingEntryLifecycle.ts');
  const openRemote = block(lifecycle, 'async openRemote(input: RemoteReadingEntryInput, lease: ReadingEntryLease): Promise<void> {', '    if (untypedShelf || (input.fromSearch && shelf === undefined)) {');
  assert.match(openRemote, /if \(input\.fromSearch\) await lease\.afterDetailLayout\(\);[\s\S]*?if \(!current\(\)\) return;\s*ReadingPrefetchHost/);
  const bindings = readEts('entry/src/main/ets/app/composition/AppRouteJourneyBindings.ets');
  assert.match(bindings, /afterDetailLayout:[^}]*context\.postFrameCallback\(new ReaderPostLayoutFrame\(context,[^}]*resolve\(\)/);
});

test('W7-H4 #5 detail hero decode sizes stay fixed and the detail surface survives candidate admission', () => {
  const hero = readEts('entry/src/main/ets/features/reading/ui/DetailCoverHeroStage.ets');
  const decode = method(hero, 'private decodeSize(): ImageSourceSize {');
  assert.match(decode, /vp2px\(/);
  assert.match(decode, /resolveDetailCoverDecodeSize\(/);
  assert.equal(decode.includes('this.naturalRatio'), false);
  assert.equal(decode.includes('this.coverWidth'), false);
  assert.equal(decode.includes('this.coverHeight'), false);
  assert.match(hero, /\.sourceSize\(this\.decodeSize\(\)\)/);

  // W6-H2 lock: backdropSourceSize must keep vp2px and resolveDetailCoverDecodeSize.
  assert.match(hero, /\.sourceSize\(this\.backdropSourceSize\(\)\)/);
  const backdrop = method(hero, 'private backdropSourceSize(): ImageSourceSize {');
  assert.match(backdrop, /vp2px\(/);
  assert.match(backdrop, /resolveDetailCoverDecodeSize/);
  assert.equal(backdrop.includes('this.naturalRatio'), false);
  assert.equal(backdrop.includes('this.geometry.sheetTop'), false);
  assert.equal(backdrop.includes('this.scrollOffset'), false);

  const bookshelf = readEts('entry/src/main/ets/features/bookshelf/ui/BookshelfScene.ets');
  const detailSurface = block(bookshelf, '@Builder private detailSurface() {', '\n  }\n}');
  assert.match(detailSurface, /ForEach\(\['bookshelf-detail'\], \(_key: string\): void => \{/);
  assert.equal(detailSurface.includes('bookIdentity(this.bodyBook!)'), false);
  assert.match(bookshelf, /private detailInputCurrent\(key\?: string\): boolean \{/);
  assert.match(bookshelf, /private captureDocumentSave\(key\?: string\): \(\) => boolean \{/);

  const detail = readEts('entry/src/main/ets/features/reading/ui/LocalBookDetail.ets');
  assert.match(detail, /@State private viewportWidth: number = readerWindowMetrics\(\)\.windowRect\.width;/);
  assert.match(detail, /@State private viewportHeight: number = readerWindowMetrics\(\)\.windowRect\.height;/);
  assert.match(detail, /aboutToAppear\(\): void \{\s*this\.mounted = true;\s*if \(this\.heroInsets\.startInset === 0 && this\.heroInsets\.endInset === 0\) this\.heroInsets = this\.initialHeroInsets\(\);/);
  assert.match(detail, /private initialHeroInsets\(\): ReaderScrollLayout \{/);
  assert.match(detail, /Math\.abs\(layout\.startInset - this\.heroInsets\.startInset\) > 0\.1 \|\|\s*Math\.abs\(layout\.endInset - this\.heroInsets\.endInset\) > 0\.1/);
  const refresh = method(detail, 'private refreshCoverSource(): void {');
  assert.match(refresh, /if \(url === undefined\) this\.coverRatio = 0;/);
  assert.equal(/this\.coverRatio = 0;\s*this\.updateDetailContrast/.test(refresh), false);
  const onBookChanged = method(detail, 'private onBookChanged(): void {');
  assert.match(onBookChanged, /const previousCoverUrl = this\.observedCoverUrl;/);
  assert.match(onBookChanged, /const nextCoverUrl = this\.displayCoverUrl\(\);/);
  assert.match(onBookChanged, /if \(nextCoverUrl !== previousCoverUrl \|\| previousCoverUrl === undefined\) \{\s*this\.observedCoverUrl = undefined;\s*this\.coverRatio = 0;\s*\}/);
  assert.match(detail, /BookCoverFailureCache\.recordFailure\(url\);/);
  assert.match(detail, /this\.failedCoverUrls = rememberBookCoverFailure\(this\.failedCoverUrls, url\);/);
  assert.match(detail, /this\.failedCoverUrls = BookCoverFailureCache\.snapshotUrls\(\);/);

  const veil = readEts('entry/src/main/ets/ui/layout/ReaderImmersiveTopVeil.ets');
  assert.match(veil, /@State private viewportHeight: number = readerWindowMetrics\(\)\.windowRect\.height;/);
});
