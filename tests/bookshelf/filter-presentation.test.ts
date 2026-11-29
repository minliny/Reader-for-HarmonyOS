import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ShelfBook } from '../../entry/src/main/ets/app/ReaderCoreGateway.ts';
import type { ReaderRuntimeOwner } from '../../entry/src/main/ets/app/ReaderRuntimeOwner.ts';
import type { BookshelfDataState, BookshelfFilter, BookshelfFlowGateway } from '../../entry/src/main/ets/features/bookshelf/application/BookshelfFlowGateway.ts';
import {
  BookshelfProjectionOwner,
  type BookshelfProjectionSnapshot,
} from '../../entry/src/main/ets/features/bookshelf/application/BookshelfProjectionOwner.ts';
import {
  BOOKSHELF_CONTENT_FILTER_OPTIONS,
  BOOKSHELF_SOURCE_FILTER_OPTIONS,
  bookshelfActiveFilterLabels,
  bookshelfActiveFilterSummary,
  bookshelfFilterRowLabelWidth,
  bookshelfFilterToggleAccessibilityLabel,
  hasActiveBookshelfFilters,
  normalizeBookshelfContentFilter,
  normalizeBookshelfSourceFilter,
  resolveBookshelfFilterDisplayState,
  resolveBookshelfFilterLayout,
  shouldStackBookshelfFilterRows,
} from '../../entry/src/main/ets/features/bookshelf/presentation/BookshelfFilterModel.ts';
import { ShelfBookPresentation } from '../../entry/src/main/ets/features/bookshelf/presentation/ShelfBookPresentation.ts';

function makeBook(overrides: Partial<ShelfBook> = {}): ShelfBook {
  return {
    sourceId: overrides.sourceId ?? 'https://source.example',
    sourceName: overrides.sourceName ?? '测试书源',
    bookId: overrides.bookId ?? 'book-1',
    title: overrides.title ?? '测试书籍',
    author: overrides.author ?? '作者',
    addedAt: overrides.addedAt ?? 1000,
    contentKind: overrides.contentKind ?? 'text',
    readProgress: overrides.readProgress ?? 2500,
  };
}

test('BookshelfFilterModel normalizes filter values and formats active summaries', () => {
  assert.deepEqual(BOOKSHELF_CONTENT_FILTER_OPTIONS.map((item) => item.value), ['all', 'text', 'manga']);
  assert.deepEqual(BOOKSHELF_SOURCE_FILTER_OPTIONS.map((item) => item.value), ['all', 'local', 'online']);

  assert.equal(normalizeBookshelfContentFilter('text'), 'text');
  assert.equal(normalizeBookshelfContentFilter('manga'), 'manga');
  assert.equal(normalizeBookshelfContentFilter('TEXT'), 'all');
  assert.equal(normalizeBookshelfContentFilter('audio'), 'all');
  assert.equal(normalizeBookshelfContentFilter(undefined), 'all');

  assert.equal(normalizeBookshelfSourceFilter('local'), 'local');
  assert.equal(normalizeBookshelfSourceFilter('online'), 'online');
  assert.equal(normalizeBookshelfSourceFilter('ONLINE'), 'all');
  assert.equal(normalizeBookshelfSourceFilter('unknown'), 'all');
  assert.equal(normalizeBookshelfSourceFilter(undefined), 'all');

  assert.equal(hasActiveBookshelfFilters('all', 'all'), false);
  assert.equal(hasActiveBookshelfFilters('invalid', 'bad'), false);
  assert.equal(hasActiveBookshelfFilters('text', 'all'), true);
  assert.equal(hasActiveBookshelfFilters('all', 'local'), true);
  assert.equal(hasActiveBookshelfFilters('manga', 'online'), true);

  assert.deepEqual(bookshelfActiveFilterLabels('all', 'all'), []);
  assert.deepEqual(bookshelfActiveFilterLabels('text', 'all'), ['小说']);
  assert.deepEqual(bookshelfActiveFilterLabels('all', 'local'), ['本地']);
  assert.deepEqual(bookshelfActiveFilterLabels('manga', 'online'), ['漫画', '在线']);

  assert.equal(bookshelfActiveFilterSummary('all', 'all'), '');
  assert.equal(bookshelfActiveFilterSummary('text', 'local'), '小说 · 本地');
  assert.equal(bookshelfActiveFilterSummary('manga', 'all'), '漫画');

  assert.equal(bookshelfFilterToggleAccessibilityLabel(false, 'all', 'all'), '展开筛选');
  assert.equal(bookshelfFilterToggleAccessibilityLabel(true, 'all', 'all'), '收起筛选');
  assert.equal(bookshelfFilterToggleAccessibilityLabel(false, 'manga', 'local'), '展开筛选，当前：漫画、本地');
  assert.equal(bookshelfFilterToggleAccessibilityLabel(true, 'text', 'online'), '收起筛选，当前：小说、在线');
});

test('BookshelfFilterModel handles responsive row stacking and label width bounds', () => {
  assert.equal(shouldStackBookshelfFilterRows(1.0, 360), false);
  assert.equal(shouldStackBookshelfFilterRows(1.74, 300), false);
  assert.equal(shouldStackBookshelfFilterRows(1.75, 360), true);
  assert.equal(shouldStackBookshelfFilterRows(2.0, 420), true);
  assert.equal(shouldStackBookshelfFilterRows(1.0, 299), true);
  assert.equal(shouldStackBookshelfFilterRows(1.0, 280), true);
  assert.equal(shouldStackBookshelfFilterRows(1.0, 0), false);
  assert.equal(shouldStackBookshelfFilterRows(Number.NaN, 360), false);

  assert.equal(bookshelfFilterRowLabelWidth(1.0), 34);
  assert.equal(bookshelfFilterRowLabelWidth(0.85), 34);
  assert.equal(bookshelfFilterRowLabelWidth(Number.NaN), 34);
  assert.equal(bookshelfFilterRowLabelWidth(1.5), 48);
});

test('resolveBookshelfFilterDisplayState prevents flash-empty during pending or failed server filter refreshes', () => {
  const localSteady = resolveBookshelfFilterDisplayState({
    serverFiltered: false,
    contentFilter: 'manga',
    sourceFilter: 'local',
    projectedContentFilter: 'all',
    projectedSourceFilter: 'all',
    projectedBookCount: 5,
    visibleBookCount: 0,
    filterRefreshing: false,
    filterFailed: false,
  });
  assert.deepEqual(localSteady, {
    pendingServerFilter: false,
    shouldRebuildRows: true,
    displayedBookCount: 0,
    showFilteredEmpty: true,
    listDimmed: false,
  });

  const serverMatchedEmpty = resolveBookshelfFilterDisplayState({
    serverFiltered: true,
    contentFilter: 'manga',
    sourceFilter: 'online',
    projectedContentFilter: 'manga',
    projectedSourceFilter: 'online',
    projectedBookCount: 0,
    visibleBookCount: 0,
    filterRefreshing: false,
    filterFailed: false,
  });
  assert.deepEqual(serverMatchedEmpty, {
    pendingServerFilter: false,
    shouldRebuildRows: true,
    displayedBookCount: 0,
    showFilteredEmpty: true,
    listDimmed: false,
  });

  const serverPending = resolveBookshelfFilterDisplayState({
    serverFiltered: true,
    contentFilter: 'all',
    sourceFilter: 'online',
    projectedContentFilter: 'all',
    projectedSourceFilter: 'local',
    projectedBookCount: 12,
    visibleBookCount: 12,
    filterRefreshing: true,
    filterFailed: false,
  });
  assert.deepEqual(serverPending, {
    pendingServerFilter: true,
    shouldRebuildRows: false,
    displayedBookCount: 12,
    showFilteredEmpty: false,
    listDimmed: true,
  });

  const serverFailed = resolveBookshelfFilterDisplayState({
    serverFiltered: true,
    contentFilter: 'all',
    sourceFilter: 'online',
    projectedContentFilter: 'all',
    projectedSourceFilter: 'local',
    projectedBookCount: 12,
    visibleBookCount: 12,
    filterRefreshing: false,
    filterFailed: true,
  });
  assert.deepEqual(serverFailed, {
    pendingServerFilter: true,
    shouldRebuildRows: false,
    displayedBookCount: 12,
    showFilteredEmpty: false,
    listDimmed: false,
  });
});

test('BookshelfProjectionOwner preserves booksFilter across in-flight and failed filter refreshes', async () => {
  const localBook = makeBook({ sourceId: 'local', sourceName: '本地书籍', bookId: 'l1', title: '本地小说' });
  const onlineManga = makeBook({ sourceId: 'src-manga', bookId: 'm1', title: '在线漫画', contentKind: 'manga' });

  let resolvePending: ((value: BookshelfDataState) => void) | undefined;
  let rejectPending: ((reason: Error) => void) | undefined;

  const ownerStub = {
    requestBook: async () => undefined,
  } as unknown as ReaderRuntimeOwner;

  const projectionOwner = new BookshelfProjectionOwner(
    ownerStub,
    () => true,
    (filter: BookshelfFilter): BookshelfFlowGateway => ({
      load: (): Promise<BookshelfDataState> => new Promise<BookshelfDataState>((resolve, reject) => {
        if (filter.sourceKind === 'online' && filter.contentKind === 'manga') {
          resolvePending = resolve;
          rejectPending = reject;
          return;
        }
        resolve({
          kind: 'populated',
          shelf: {
            books: [localBook],
            total: 1,
            unfilteredTotal: 2,
            unfilteredOnlineTotal: 1,
            projectionRevision: 'rev-1',
            offset: 0,
          },
          continueReading: undefined,
        });
      }),
    }) as unknown as BookshelfFlowGateway,
    async () => [],
  );

  const emitted: BookshelfProjectionSnapshot[] = [];
  const binding = {
    identity: 'test-shelf',
    current: () => true,
    anchorKey: () => '',
    sources: () => [],
    emit: (snapshot: BookshelfProjectionSnapshot) => { emitted.push(snapshot); },
    membership: () => {},
  };

  assert.equal(projectionOwner.attach(binding), true);
  projectionOwner.accept({
    kind: 'populated',
    shelf: {
      books: [localBook],
      total: 1,
      unfilteredTotal: 2,
      unfilteredOnlineTotal: 1,
      projectionRevision: 'rev-1',
      offset: 0,
    },
    continueReading: undefined,
  }, { readingState: 'all', sourceKind: 'local', contentKind: 'all' }, binding);

  assert.deepEqual(projectionOwner.snapshot().filter, { readingState: 'all', sourceKind: 'local', contentKind: 'all' });
  assert.deepEqual(projectionOwner.snapshot().booksFilter, { readingState: 'all', sourceKind: 'local', contentKind: 'all' });

  // Start switching filter to online + manga; during in-flight refresh, filter updates for fact routing
  // while booksFilter and books stay bound to the previous accepted local query.
  const failedRefresh = projectionOwner.refresh(
    { readingState: 'all', sourceKind: 'online', contentKind: 'manga' },
    binding,
    false,
  );
  assert.ok(rejectPending !== undefined);
  assert.deepEqual(projectionOwner.snapshot().filter, { readingState: 'all', sourceKind: 'online', contentKind: 'manga' });
  assert.deepEqual(projectionOwner.snapshot().booksFilter, { readingState: 'all', sourceKind: 'local', contentKind: 'all' });
  assert.equal(projectionOwner.snapshot().books[0]?.bookId, 'l1');
  assert.equal(projectionOwner.snapshot().facts?.fact, 'refreshing');

  rejectPending(new Error('network timeout'));
  await failedRefresh;
  assert.equal(projectionOwner.snapshot().facts?.fact, 'refreshFailed');
  assert.deepEqual(projectionOwner.snapshot().booksFilter, { readingState: 'all', sourceKind: 'local', contentKind: 'all' });
  assert.equal(projectionOwner.snapshot().books[0]?.bookId, 'l1');

  // Succeed on retry: both filter and booksFilter update together.
  const succeededRefresh = projectionOwner.refresh(
    { readingState: 'all', sourceKind: 'online', contentKind: 'manga' },
    binding,
    false,
  );
  assert.ok(resolvePending !== undefined);
  resolvePending({
    kind: 'populated',
    shelf: {
      books: [onlineManga],
      total: 1,
      unfilteredTotal: 2,
      unfilteredOnlineTotal: 1,
      projectionRevision: 'rev-2',
      offset: 0,
    },
    continueReading: undefined,
  });
  await succeededRefresh;

  assert.equal(projectionOwner.snapshot().facts?.fact, 'current');
  assert.deepEqual(projectionOwner.snapshot().filter, { readingState: 'all', sourceKind: 'online', contentKind: 'manga' });
  assert.deepEqual(projectionOwner.snapshot().booksFilter, { readingState: 'all', sourceKind: 'online', contentKind: 'manga' });
  assert.equal(projectionOwner.snapshot().books[0]?.bookId, 'm1');
  assert.equal(projectionOwner.snapshot().matchedTotal, 1);
  assert.ok(emitted.length >= 3);
});

test('ShelfBookPresentation.visible combines sourceKind and contentKind filters accurately', () => {
  const localText = makeBook({ sourceId: 'local', bookId: '1', contentKind: 'text' });
  const onlineText = makeBook({ sourceId: 'src-a', bookId: '2', contentKind: 'text' });
  const onlineManga = makeBook({ sourceId: 'src-b', bookId: '3', contentKind: 'manga' });
  const books = [localText, onlineText, onlineManga];

  assert.deepEqual(ShelfBookPresentation.visible(books, '', 'all', 'all', 'all').map((b) => b.bookId), ['1', '2', '3']);
  assert.deepEqual(ShelfBookPresentation.visible(books, '', 'all', 'local', 'all').map((b) => b.bookId), ['1']);
  assert.deepEqual(ShelfBookPresentation.visible(books, '', 'all', 'online', 'all').map((b) => b.bookId), ['2', '3']);
  assert.deepEqual(ShelfBookPresentation.visible(books, '', 'all', 'all', 'text').map((b) => b.bookId), ['1', '2']);
  assert.deepEqual(ShelfBookPresentation.visible(books, '', 'all', 'all', 'manga').map((b) => b.bookId), ['3']);
  assert.deepEqual(ShelfBookPresentation.visible(books, '', 'all', 'online', 'text').map((b) => b.bookId), ['2']);
  assert.deepEqual(ShelfBookPresentation.visible(books, '', 'all', 'local', 'manga').map((b) => b.bookId), []);
});

test('resolveBookshelfFilterLayout solves Scheme 1 Top-Rail L1-L3 with border deduction and 1B full-width L2', () => {
  const narrow = resolveBookshelfFilterLayout(200, 1.0);
  assert.equal(narrow.tier, 'L1');
  assert.equal(narrow.mode, 'stacked');

  const compactPhone = resolveBookshelfFilterLayout(260, 1.0);
  assert.equal(compactPhone.tier, 'L2');
  assert.equal(compactPhone.mode, 'single-column');
  assert.equal(compactPhone.innerW, 234);
  assert.equal(compactPhone.groupW, 234);
  assert.equal(compactPhone.itemW, 74);

  const phone = resolveBookshelfFilterLayout(343, 1.0);
  assert.equal(phone.tier, 'L2');
  assert.equal(phone.mode, 'single-column');
  assert.equal(phone.innerW, 317);
  assert.equal(phone.groupW, 317);
  assert.ok(Math.abs(phone.itemW - 101.67) < 0.1);

  assert.equal(resolveBookshelfFilterLayout(417, 1.0).tier, 'L2');

  const twoColStart = resolveBookshelfFilterLayout(418, 1.0);
  assert.equal(twoColStart.tier, 'L3');
  assert.equal(twoColStart.mode, 'two-column');
  assert.equal(twoColStart.itemW, 58);
  assert.equal(twoColStart.groupGap, 20);

  const widePhone = resolveBookshelfFilterLayout(430, 1.0);
  assert.equal(widePhone.tier, 'L3');
  assert.ok(widePhone.itemW > 59 && widePhone.itemW < 60.5);

  const tablet574 = resolveBookshelfFilterLayout(574, 1.0);
  assert.equal(tablet574.tier, 'L3');
  assert.equal(tablet574.itemW, 82);
  assert.equal(tablet574.groupGap, 32);

  const tablet680 = resolveBookshelfFilterLayout(680, 1.0);
  assert.equal(tablet680.tier, 'L3');
  assert.equal(tablet680.capped, true);
  assert.equal(tablet680.itemW, 82);
  assert.equal(tablet680.groupGap, 80);
  assert.equal(tablet680.resetGap, 58);

  const wide840 = resolveBookshelfFilterLayout(840, 1.0);
  assert.equal(wide840.groupGap, 96);
  assert.equal(wide840.resetGap, 202);

  let prevGroupGap = 0;
  for (let w = 418; w <= 960; w++) {
    const r = resolveBookshelfFilterLayout(w, 1.0);
    assert.equal(r.tier, 'L3');
    assert.ok(r.itemW >= 57.99 && r.itemW <= 82.01);
    assert.ok(r.groupGap >= prevGroupGap);
    assert.ok(2 * r.groupW + r.groupGap <= r.innerW + 0.01);
    prevGroupGap = r.groupGap;
  }

  // At 1.5x font scale, 343vp phone stays in clean L2 single-column without horizontal squeeze.
  const scaledPhone = resolveBookshelfFilterLayout(343, 1.5);
  assert.equal(scaledPhone.tier, 'L2');

  // At >= 1.75x font scale, always enters L1 stacked mode regardless of width.
  assert.equal(resolveBookshelfFilterLayout(680, 1.75).tier, 'L1');
  assert.equal(resolveBookshelfFilterLayout(0, 1.0).tier, 'L2');
});
