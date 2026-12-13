import { bookAuthorIdentity, bookIdentityText, bookTitleAuthorKey } from '../../../app/library/BookAuthorMetadata';
import { acquisitionCandidateRank } from '../../../app/library/BookAcquisitionPresentation';
import type { ShelfBook } from '../../../app/ReaderCoreGatewayTypes';
import { bookshelfMediaWorkKey } from '../../../common/BookshelfBookIdentity';
import { readerMediaIdentity } from '../../../common/ReaderSourceCategory';
import type { SearchBook } from '../../../common/SearchContracts';

// A fast submit and edit can return to input before ArkUI rebinds the header owner.
export class SearchInputOpening {
  readonly key: string;

  constructor(identity: number, owner: number, selection: number) {
    this.key = JSON.stringify([identity, owner, selection]);
  }

  accepts(active: boolean, current: SearchInputOpening): boolean {
    return active && this.key === current.key;
  }
}

// The history gateway returns every keyword. Only mount the next chip group as it comes into view.
const SEARCH_HISTORY_BATCH = 48;
export class SearchHistoryWindow {
  readonly words: string[];
  readonly indices = new Map<string, number>();
  readonly hasMore: boolean;

  constructor(history: string[], visible: number = 0) {
    this.words = history.slice(0, Math.max(SEARCH_HISTORY_BATCH, visible));
    this.words.forEach((word: string, index: number): void => { this.indices.set(word, index); });
    this.hasMore = history.length > this.words.length;
  }

  extend(history: string[]): SearchHistoryWindow {
    return new SearchHistoryWindow(history, this.words.length + SEARCH_HISTORY_BATCH);
  }
}

export interface SearchResultRow {
  key: string;
  book: SearchBook;
  variants: SearchBook[];
  inBookshelf: boolean;
}

export function searchBookKey(book: SearchBook): string { return searchIdentity(book.sourceId, book.bookId); }

function searchIdentity(sourceId: string, bookId: string): string { return JSON.stringify([sourceId, bookId]); }

export function searchWorkKey(book: SearchBook): string {
  if (book.sourceId === 'local') return `local:${book.bookId}`;
  const isManga = book.category === 'comic';
  const title = bookIdentityText(book.title);
  const author = bookAuthorIdentity(book.author, book.authorIdentity, book.sourceRuleVersion);
  if (title.length === 0 || author.length === 0) {
    return `online:${readerMediaIdentity(isManga, `unique:${searchIdentity(book.sourceId, book.bookId)}`)}`;
  }
  return `online:${readerMediaIdentity(isManga, `${title}\u0000${author}`)}`;
}

export function searchCandidateRank(book: SearchBook): number {
  return acquisitionCandidateRank(book.acquisition, book.sourceRuleVersion);
}

const EXACT_TITLE = 0;
const EXACT_AUTHOR = 1;

function relevance(book: SearchBook, query: string): number {
  if (query.length === 0) return 5;
  const title = bookIdentityText(book.title);
  const author = bookAuthorIdentity(book.author, book.authorIdentity, book.sourceRuleVersion);
  if (title === query) return EXACT_TITLE;
  if (author === query) return EXACT_AUTHOR;
  if (title.startsWith(query)) return 2;
  if (title.includes(query)) return 3;
  return author.includes(query) ? 4 : 5;
}

/** A row represents a work, while its variants retain exact Core identities. */
export function groupedSearchResults(books: SearchBook[], shelf: ShelfBook[], keyword: string,
  priorKeys: string[] = []): SearchResultRow[] {
  const exact = new Set<string>(), savedWorks = new Set<string>();
  for (const book of shelf) {
    exact.add(searchIdentity(book.sourceId, book.bookId));
    const key = bookshelfMediaWorkKey(book.title, book.author, book.contentKind);
    if (book.sourceId !== 'local' && key !== undefined) savedWorks.add(`online:${key}`);
  }
  const groups = new Map<string, SearchResultRow>(), seen = new Set<string>();
  for (const book of books) {
    const identity = searchBookKey(book);
    if (seen.has(identity)) continue;
    seen.add(identity);
    const key = searchWorkKey(book);
    const onShelf = exact.has(identity) || savedWorks.has(key);
    const row = groups.get(key);
    if (row === undefined) {
      groups.set(key, { key, book, variants: [book], inBookshelf: onShelf });
    } else {
      row.variants.push(book);
      row.inBookshelf = row.inBookshelf || onShelf;
      if (searchCandidateRank(book) < searchCandidateRank(row.book)) row.book = book;
    }
  }
  const query = bookIdentityText(keyword);
  const ranks = new Map<string, number>();
  for (const row of groups.values()) ranks.set(row.key, relevance(row.book, query));
  const previous = new Map<string, number>();
  priorKeys.forEach((key: string, index: number): void => { previous.set(key, index); });
  return Array.from(groups.values()).sort((a: SearchResultRow, b: SearchResultRow): number => {
    // Only exact titles and authors may displace works already on screen.
    const rankA = ranks.get(a.key) as number, rankB = ranks.get(b.key) as number;
    if (rankA !== rankB && (rankA <= EXACT_AUTHOR || rankB <= EXACT_AUTHOR)) return rankA - rankB;
    const ai = previous.get(a.key), bi = previous.get(b.key);
    if (ai !== undefined || bi !== undefined) return (ai ?? Number.MAX_SAFE_INTEGER) - (bi ?? Number.MAX_SAFE_INTEGER);
    return rankA - rankB ||
      (a.variants[0].admittedOrder ?? 0) - (b.variants[0].admittedOrder ?? 0) || a.key.localeCompare(b.key);
  });
}

export type SearchContentType = '全部类型' | '小说' | '漫画';

export class SearchReturnState {
  revision: number = 0;
  pageRevision: number = 0;
  keywordDraft: string = '';
  category: string = '全部';
  contentType: SearchContentType = '全部类型';
  shownKeys: string[] = [];
  anchorIndex: number = 0;
  private detailKey: string = '';
  private returnKey: string = '';

  reset(keyword: string = ''): void {
    this.revision += 1;
    this.pageRevision += 1;
    this.keywordDraft = keyword;
    this.category = '全部';
    this.contentType = '全部类型';
    this.shownKeys = [];
    this.anchorIndex = 0;
    this.detailKey = '';
    this.returnKey = '';
  }

  updateShownKeys(keys: string[]): void {
    // A reader already at the top should see the newly promoted match.
    const anchor = this.anchorIndex > 0 ? this.shownKeys[this.anchorIndex] : undefined;
    this.shownKeys = keys;
    this.anchorIndex = anchor === undefined ? 0 : Math.max(0, keys.indexOf(anchor));
  }

  rememberDetailResult(key: string): void { this.detailKey = key; }
  returnFromDetail(): void {
    this.returnKey = this.detailKey;
    this.detailKey = '';
  }
  takeReturningResult(): string {
    const key = this.returnKey;
    this.returnKey = '';
    return key;
  }
}
