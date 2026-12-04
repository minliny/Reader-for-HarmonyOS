import {
  bookTitleAuthorKey, type BookAuthorIdentityProof, bookAuthorIdentity,
} from '../../../app/library/BookAuthorMetadata';
import { readerMediaIdentity } from '../../../common/ReaderSourceCategory';
import type { SearchBook, SearchResultDelta } from '../application/SearchGateway';
import type { ShelfBook } from '../../../app/ReaderCoreGatewayTypes';
import { SearchViewState } from './SearchViewState';
import { bookshelfMediaWorkKey } from '../../../common/BookshelfBookIdentity';
import { acquisitionCandidateRank } from '../../../app/library/BookAcquisitionPresentation';

/** Reader presentation policy, not a fuzzy matching/search engine.
 * Rank admitted books only; this cannot manufacture coverage absent from sources. */
export class SearchResultRelevance {
  private readonly query: string;
  private readonly titles: Map<string, string> = new Map();

  /** A navigation-owned query shares its keyword and repeated source titles.
   * Keep the platform's locale/Unicode mapping, but do not initialize its
   * locale again for every admitted variant or after a Detail round trip. */
  constructor(keyword: string) {
    this.query = keyword.trim().toLocaleLowerCase();
  }

  score(title: string, author: string, proof?: BookAuthorIdentityProof, sourceVersion?: string): number {
    if (this.query.length === 0) return 0;
    const titleText = title.trim();
    let name = this.titles.get(titleText);
    if (name === undefined) {
      name = titleText.toLocaleLowerCase();
      this.titles.set(titleText, name);
    }
    const by = bookAuthorIdentity(author, proof, sourceVersion);
    if (name === this.query) return 0;
    if (by === this.query) return 1;
    if (name.startsWith(this.query)) return 2;
    if (name.includes(this.query)) return 3;
    if (by.includes(this.query)) return 4;
    return 5;
  }
}

export function searchResultRelevance(title: string, author: string, keyword: string, proof?: BookAuthorIdentityProof, sourceVersion?: string): number {
  return new SearchResultRelevance(keyword).score(title, author, proof, sourceVersion);
}

/** Same evidence policy as Source Switch, applied to this exact source identity. */
export function searchCandidateRank(book: SearchBook, now: number = Date.now()): number {
  return acquisitionCandidateRank(book.acquisition, book.sourceRuleVersion ?? '', now);
}

export interface SearchGroupProjection {
  key: string;
  book: SearchBook;
  variants: SearchBook[];
  sourceIds: string[];
  inBookshelf: boolean;
  score: number;
  order: number;
}
export interface SearchProjectionUpdate {
  rows: Map<string, SearchGroupProjection>;
  orderedKeys: string[];
  changedKeys: Set<string>;
  orderChanged: boolean;
}
interface SearchProjectionFact { groupKey: string; titleKey: string; score: number; }

/** Reader's exact identity/group projection. Generic sorting remains Array.sort. */
export class SearchResultProjection {
  private books: Map<string, SearchBook> = new Map();
  private facts: Map<string, SearchProjectionFact> = new Map();
  private members: Map<string, Map<string, SearchBook>> = new Map();
  private byTitle: Map<string, Set<string>> = new Map();
  private rows: Map<string, SearchGroupProjection> = new Map();
  private ordered: string[] = [];
  private keyword: string = '';
  private input: SearchBook[] | undefined = undefined;
  private shelfInput: ShelfBook[] | undefined = undefined;
  private shelfIdentities: Set<string> = new Set();
  private shelfTitles: Set<string> = new Set();
  private revision: number = -1;
  private queryRevision: number = -1;

  private identity(book: SearchBook): string { return `${book.sourceId}\u0000${book.bookId}`; }
  private titleKey(title: string, author: string, proof?: BookAuthorIdentityProof, sourceVersion?: string): string {
    return bookTitleAuthorKey(title, author, proof, sourceVersion);
  }
  private unlink(key: string, affected: Set<string>): void {
    const fact = this.facts.get(key);
    if (fact === undefined) return;
    this.members.get(fact.groupKey)?.delete(key);
    this.byTitle.get(fact.titleKey)?.delete(key);
    affected.add(fact.groupKey);
    this.books.delete(key); this.facts.delete(key);
  }

  private updateShelfIndex(shelf: ShelfBook[]): Set<string> {
    const affected = new Set<string>();
    if (this.shelfInput === shelf) return affected;
    const identities = new Set<string>(); const titles = new Set<string>();
    for (const book of shelf) {
      identities.add(`${book.sourceId}\u0000${book.bookId}`);
      const workKey = bookshelfMediaWorkKey(book.title, book.author, book.contentKind);
      if (book.sourceId !== 'local' && workKey !== undefined) titles.add(workKey);
    }
    const identityChanges = new Set<string>(); const titleChanges = new Set<string>();
    for (const key of identities) if (!this.shelfIdentities.has(key)) identityChanges.add(key);
    for (const key of this.shelfIdentities) if (!identities.has(key)) identityChanges.add(key);
    for (const key of titles) if (!this.shelfTitles.has(key)) titleChanges.add(key);
    for (const key of this.shelfTitles) if (!titles.has(key)) titleChanges.add(key);
    for (const key of identityChanges) { const fact = this.facts.get(key); if (fact !== undefined) affected.add(fact.groupKey); }
    for (const title of titleChanges) for (const key of this.byTitle.get(title) ?? []) {
      const fact = this.facts.get(key); if (fact !== undefined) affected.add(fact.groupKey);
    }
    this.shelfIdentities = identities; this.shelfTitles = titles; this.shelfInput = shelf;
    return affected;
  }

  private isInBookshelf(book: SearchBook, titleKey: string): boolean {
    return this.shelfIdentities.has(this.identity(book)) ||
      (book.sourceId !== 'local' && this.shelfTitles.has(titleKey));
  }

  /** An authoritative membership update can reach retained rows while the
   * caller defers result layout and candidate enrichment during scrolling. */
  updateRetainedMembership(shelf: ShelfBook[]): Map<string, boolean> {
    const changed = new Map<string, boolean>();
    for (const key of this.updateShelfIndex(shelf)) {
      const row = this.rows.get(key);
      if (row === undefined) continue;
      const inBookshelf = row.variants.some((variant: SearchBook): boolean => {
        const fact = this.facts.get(this.identity(variant));
        return fact !== undefined && this.isInBookshelf(variant, fact.titleKey);
      });
      if (row.inBookshelf !== inBookshelf) {
        row.inBookshelf = inBookshelf;
        changed.set(key, inBookshelf);
      }
    }
    return changed;
  }

  update(results: SearchBook[], shelf: ShelfBook[], keyword: string, navigation: SearchViewState,
    delta?: SearchResultDelta, allowReorder: boolean = false): SearchProjectionUpdate {
    const affected = new Set<string>();
    const reset = this.input === undefined || keyword !== this.keyword || navigation.revision !== this.queryRevision ||
      (delta?.reset === true && delta.revision !== this.revision);
    if (reset) {
      for (const key of this.rows.keys()) affected.add(key);
      this.books.clear(); this.facts.clear(); this.members.clear(); this.byTitle.clear();
    }
    const changed: SearchBook[] = [];
    const removed: string[] = [];
    // Bind lazily, so unchanged publications do no locale work. The existing
    // query-owned navigation state retains it across a Detail round trip;
    // reset/different query must acquire a fresh scorer.
    let relevance: SearchResultRelevance | undefined = undefined;
    if (this.input !== results || reset) {
      if (!reset && delta !== undefined && delta.baseRevision === this.revision) {
        changed.push(...delta.upserted); removed.push(...delta.removedKeys);
      } else {
        // A remount/missed revision reconstructs only this query, never the global cache.
        const retained = new Set<string>();
        for (const book of results) {
          const key = this.identity(book); retained.add(key);
          if (this.books.get(key) !== book) changed.push(book);
        }
        for (const key of this.books.keys()) if (!retained.has(key)) removed.push(key);
      }
      for (const key of removed) this.unlink(key, affected);
      for (const book of changed) {
        const key = this.identity(book);
        const previous = this.books.get(key);
        const previousFact = this.facts.get(key);
        const titleKey = previous !== undefined && previous.title === book.title && previous.author === book.author &&
          previous.authorIdentity === book.authorIdentity && previous.sourceRuleVersion === book.sourceRuleVersion && previous.category === book.category
          ? (previousFact as SearchProjectionFact).titleKey : readerMediaIdentity(book.category === 'comic', this.titleKey(book.title, book.author, book.authorIdentity, book.sourceRuleVersion));
        const groupKey = book.sourceId === 'local' ? `local:${book.bookId}` : `online:${book.groupKey ?? titleKey}`;
        let score: number;
        if (previous !== undefined && previous.title === book.title && previous.author === book.author &&
          previous.authorIdentity === book.authorIdentity && previous.sourceRuleVersion === book.sourceRuleVersion) {
          score = (previousFact as SearchProjectionFact).score;
        } else {
          if (relevance === undefined) relevance = navigation.relevanceFor(keyword,
            (): SearchResultRelevance => new SearchResultRelevance(keyword));
          score = relevance.score(book.title, book.author, book.authorIdentity, book.sourceRuleVersion);
        }
        this.unlink(key, affected);
        this.books.set(key, book); this.facts.set(key, { groupKey, titleKey, score });
        let members = this.members.get(groupKey);
        if (members === undefined) { members = new Map(); this.members.set(groupKey, members); }
        members.set(key, book);
        let titles = this.byTitle.get(titleKey);
        if (titles === undefined) { titles = new Set(); this.byTitle.set(titleKey, titles); }
        titles.add(key); affected.add(groupKey);
        navigation.rank(groupKey, book.admittedOrder);
        if (previousFact !== undefined && previousFact.groupKey !== groupKey &&
          (this.members.get(previousFact.groupKey)?.size ?? 0) === 0) {
          navigation.redirects.set(previousFact.groupKey, groupKey);
        }
      }
      this.input = results; this.keyword = keyword; this.revision = delta?.revision ?? -1;
      this.queryRevision = navigation.revision;
    }
    for (const key of this.updateShelfIndex(shelf)) affected.add(key);
    let membershipChanged = reset;
    const changedKeys = new Set<string>();
    for (const key of affected) {
      if ((this.members.get(key)?.size ?? 0) > 0) navigation.redirects.delete(key);
      // Discovery and availability are separate facts. A confirmed detail or
      // catalog failure remains a discovered source with its original state;
      // hide neither its count nor the candidate needed for explicit retry.
      const variants = Array.from(this.members.get(key)?.values() ?? []);
      const previous = this.rows.get(key);
      if (variants.length === 0) {
        if (this.rows.delete(key)) { changedKeys.add(key); membershipChanged = true; }
        this.members.delete(key); continue;
      }
      // Arrival sequence is query-owned, independent of source completion/filter order.
      variants.sort((a: SearchBook, b: SearchBook): number => (a.admittedOrder ?? 0) - (b.admittedOrder ?? 0));
      const usableVariants = variants.filter((variant: SearchBook): boolean => searchCandidateRank(variant) < 3);
      let book = usableVariants[0] ?? variants[0]; let score = (this.facts.get(this.identity(book)) as SearchProjectionFact).score;
      const sourceIds = new Set<string>(); let inBookshelf = false;
      for (const variant of variants) {
        const identity = this.identity(variant); const fact = this.facts.get(identity) as SearchProjectionFact;
        sourceIds.add(variant.sourceId);
        inBookshelf = inBookshelf || this.isInBookshelf(variant, fact.titleKey);
        if ((usableVariants.length === 0 || searchCandidateRank(variant) < 3) &&
          (fact.score < score || (fact.score === score && searchCandidateRank(variant) < searchCandidateRank(book)))) {
          book = variant; score = fact.score;
        }
      }
      const order = navigation.rank(key);
      if (previous !== undefined && previous.book === book && previous.inBookshelf === inBookshelf &&
        previous.score === score && previous.order === order &&
        previous.variants.length === variants.length && previous.variants.every((v: SearchBook, i: number): boolean => v === variants[i])) continue;
      this.rows.set(key, { key, book, variants, sourceIds: Array.from(sourceIds), inBookshelf, score, order });
      changedKeys.add(key);
      if (previous === undefined) membershipChanged = true;
    }
    let orderChanged = false;
    if (allowReorder) {
      // Only the idle top boundary permits global relevance publication. The
      // caller freezes order while the user is reading or pressing a row.
      const next = Array.from(this.rows.keys()).sort((a: string, b: string): number => {
        const left = this.rows.get(a) as SearchGroupProjection;
        const right = this.rows.get(b) as SearchGroupProjection;
        return left.score - right.score || left.order - right.order;
      });
      orderChanged = next.length !== this.ordered.length ||
        next.some((key: string, index: number): boolean => key !== this.ordered[index]);
      if (orderChanged) this.ordered = next;
      navigation.rememberDisplayedOrder(keyword, this.ordered);
    } else if (membershipChanged) {
      const displayed = navigation.displayedOrderFor(keyword);
      const displayedSet = new Set<string>(displayed);
      const next: string[] = [];
      const retained = new Set<string>();
      for (const key of displayed) {
        // A canonical replacement can keep the disappeared row's slot. A
        // merge into an already displayed target keeps that target's slot.
        const current = this.rows.has(key) ? key : navigation.resolveKey(key);
        if (this.rows.has(current) && !retained.has(current) &&
          (current === key || !displayedSet.has(current))) {
          next.push(current); retained.add(current);
        }
      }
      const additions = Array.from(this.rows.keys()).filter((key: string): boolean => !retained.has(key));
      // Rank only the newly visible batch. Later enrichment must not move a
      // book the user has already seen or is reaching for.
      additions.sort((a: string, b: string): number => {
        const left = this.rows.get(a) as SearchGroupProjection; const right = this.rows.get(b) as SearchGroupProjection;
        return left.score - right.score || left.order - right.order;
      });
      next.push(...additions);
      orderChanged = next.length !== this.ordered.length ||
        next.some((key: string, index: number): boolean => key !== this.ordered[index]);
      if (orderChanged) this.ordered = next;
      // Store only live keys; disappeared/redirected keys never accumulate in
      // the retained display sequence. Anchor redirects keep their own role.
      navigation.rememberDisplayedOrder(keyword, this.ordered);
    }
    return { rows: this.rows, orderedKeys: this.ordered, changedKeys, orderChanged };
  }
}

export interface SearchSourceSummary {
  primarySource: string;
  multiSourceLabel: string;
}

function isLeadingDecorativeCodePoint(cp: number): boolean {
  return (cp >= 0x1F000 && cp <= 0x1FAFF) ||
    (cp >= 0x2600 && cp <= 0x27BF) ||
    (cp >= 0x2300 && cp <= 0x23FF) ||
    (cp >= 0x25A0 && cp <= 0x25FF) ||
    (cp >= 0x2B00 && cp <= 0x2BFF) ||
    (cp >= 0xFE00 && cp <= 0xFE0F) ||
    cp === 0x200D ||
    cp === 0x20E3 ||
    (cp >= 0xE0020 && cp <= 0xE007F);
}

function isTrailingPrefixSeparator(cp: number): boolean {
  return cp <= 0x20 || cp === 0x3000 || cp === 0x00B7 || cp === 0x2022 || cp === 0x007C;
}

/**
 * Strip leading decorative emoji/symbols for search result display only.
 * Persisted source names and pure-emoji names remain intact via fallback.
 */
export function cleanDisplaySourceName(sourceName: string): string {
  const trimmed = sourceName.trim();
  if (trimmed.length === 0) return '';
  let index = 0;
  let strippedDecorative = false;
  while (index < trimmed.length) {
    const cp = trimmed.codePointAt(index);
    if (cp === undefined) break;
    const step = cp > 0xFFFF ? 2 : 1;
    if (isLeadingDecorativeCodePoint(cp)) {
      strippedDecorative = true;
      index += step;
      continue;
    }
    if (strippedDecorative && isTrailingPrefixSeparator(cp)) {
      index += step;
      continue;
    }
    break;
  }
  const cleaned = trimmed.slice(index).trim();
  return cleaned.length > 0 ? cleaned : trimmed;
}

export function formatSearchSourceSummary(sourceName: string, sourceCount: number): SearchSourceSummary {
  const primarySource = cleanDisplaySourceName(sourceName);
  const count = Number.isFinite(sourceCount) ? Math.max(0, Math.floor(sourceCount)) : 0;
  if (count > 1) {
    return {
      primarySource,
      multiSourceLabel: primarySource.length > 0 ? `等 ${count} 个书源` : `发现 ${count} 个书源`,
    };
  }
  return {
    primarySource,
    multiSourceLabel: primarySource.length > 0 ? '' : (count === 1 ? '1 个书源' : ''),
  };
}

export function formatSearchInitialEmptyHint(enabledSourceCount: number | undefined): string {
  if (enabledSourceCount !== undefined && Number.isFinite(enabledSourceCount) && Math.floor(enabledSourceCount) > 0) {
    return `暂无搜索历史 · 可搜索本地书架与 ${Math.floor(enabledSourceCount)} 个已启用书源`;
  }
  return '暂无搜索历史 · 可输入书名或作者搜索本地与在线书籍';
}
