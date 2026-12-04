import type { ShelfBook } from '../../../app/ReaderCoreGatewayTypes';
import type { BookAcquisitionCandidate, BookAcquisitionCoordinator } from '../../reading/application/BookAcquisitionCoordinator';
import { diagnosticCodeOf } from '../../../app/LogPrivacy';
import { errorMessageOf } from '../../../common/ErrorMessage';
import { resolveBookshelfBook, type BookshelfBookMatch } from '../../../common/BookshelfBookIdentity';
import { readableBookshelfSourceName } from '../../../common/BookshelfSourceNameProjection';
import { readerPageInitialHeaderHeight } from '../../../ui/foundation/ReaderHeaderSpecs';
import { readerSurfaceRectValid, type ReaderSurfaceRect } from '../../../ui/layout/ReaderSurfaceRect';
import type { RemoteReadingEntryInput } from '../../reading/application/ReadingEntryHost';
import { readingEntryInputForShelfSnapshot } from '../../../app/services/ReadingEntryDto';
import { readingFailureHint } from '../../../app/services/ReadingFailurePresentation';
import { remoteReadingFailureKindOf } from '../../../app/services/RemoteContentAdmission';
import type { RemoteReadingBookSeed } from '../../../common/reading/ReadingFlowTypes';
import type { RemoteReadingVariable } from '../../../common/reading/RemoteReadingContract';
import { readerSourceCategoryIsText } from '../../../common/ReaderSourceCategory';
import { ReaderLibrarySearchModel } from './ReaderLibrarySearchModel';
import { SearchHost } from '../application/SearchHost';
import type { SearchContinuationPageObservation, SearchOnlineAttemptObservation, SearchSourceRetryObservation } from '../application/SearchOrchestrator';
import { searchCandidateRank } from './SearchResultProjection';
import type { SearchBook, SearchWorkCompletion } from '../application/SearchGateway';
import type { SearchPresentation } from './SearchPresentation';

export type LibrarySearchMode = 'idle' | 'input' | 'results';
export type LibrarySearchBackConsumer = 'keyboard' | 'temporary' | 'route';

interface LibraryShelfMoreLease {
  identity: string;
  navigation: number;
  mounting: number;
  open: () => void;
}

interface LibraryContinueCardSample {
  navigation: number;
  mounting: number;
  bookKey: string;
  rect: ReaderSurfaceRect;
}

interface LibraryContinueCardCoverage {
  identity: number;
  navigation: number;
  mounting: number;
}

interface ObsoleteSearchWork {
  completion: SearchWorkCompletion;
  generation: number;
  session: number;
  currentGeneration: number;
  currentSession: number;
  queryRevision: number;
}

interface SearchContinuationEvidence extends SearchContinuationPageObservation {
  capability: string;
  owner: number;
  page: number;
  queryRevision: number;
}

interface SearchOnlineAttemptEvidence extends SearchOnlineAttemptObservation {
  queryRevision: number;
}

interface SearchSourceRetryEvidence extends SearchSourceRetryObservation {
  owner: number;
  page: number;
  queryRevision: number;
  publicationRevision: number;
}

export interface LibrarySearchSelectionPorts {
  beginShelfRead: () => (() => boolean);
  loadShelfBook: (sourceId: string, bookId: string) => Promise<ShelfBook | undefined>;
  refreshMembership: () => void;
  failure: (title: string, message: string) => void;
  sourceName: (sourceId: string) => string;
  local: (book: ShelfBook) => boolean;
  remote: (input: RemoteReadingEntryInput) => boolean;
}

/** Owns the retained library search presentation. SearchHost still owns the
 * query/publication, and BookAcquisitionCoordinator still owns preparation. */
@Observed
export class LibrarySearchPresentation {
  readonly model: ReaderLibrarySearchModel = new ReaderLibrarySearchModel();
  readonly host: SearchHost;
  mode: LibrarySearchMode = 'idle';
  identity: number = 0;
  headerBottom: number = readerPageInitialHeaderHeight('bookshelf');
  animateOnAppear: boolean = false;
  publicationRevision: number = 0;
  private shelfMore: LibraryShelfMoreLease | undefined = undefined;
  private cardSample: LibraryContinueCardSample | undefined = undefined;
  private cardCoverage: LibraryContinueCardCoverage | undefined = undefined;
  private detailCandidates: SearchBook[] = [];
  private readonly isDetailJourneyCurrent: () => boolean;
  private onPublication: () => void = (): void => {};

  constructor(isVisible: () => boolean, isDetailJourneyCurrent: () => boolean) {
    this.isDetailJourneyCurrent = isDetailJourneyCurrent;
    this.host = new SearchHost((): void => this.onPublication(), isVisible,
      (generation: number, session: number, completion: SearchWorkCompletion): void =>
        this.observeObsoleteSearchWork(generation, session, completion), {
        enabled: (): boolean => this.model.verification?.enabled() === true,
        observe: (observation: SearchContinuationPageObservation): void => this.observeSearchContinuationPage(observation),
        observeAttempt: (observation: SearchOnlineAttemptObservation): void => this.observeSearchOnlineAttempt(observation),
      }, (observation: SearchSourceRetryObservation): void => this.observeSourceRetry(observation));
  }

  private observeObsoleteSearchWork(generation: number, session: number, completion: SearchWorkCompletion): void {
    const probe = this.model.verification;
    if (probe?.enabled() !== true) return;
    const current = this.host.observeWriteLease();
    if (current === undefined) return;
    const facts: ObsoleteSearchWork = { completion: completion, generation: generation, session: session, currentGeneration: current.generation,
      currentSession: current.session, queryRevision: this.host.viewState.revision };
    probe.emit('search-obsolete-work-discarded', 'business', facts);
  }

  private observeSearchContinuationPage(observation: SearchContinuationPageObservation): void {
    const probe = this.model.verification;
    if (probe?.enabled() !== true || this.mode !== 'results' || !this.model.interactive) return;
    const lease = this.host.observeWriteLease();
    const owner = this.model.currentOwner();
    if (owner === 0 || lease?.active !== true || lease.generation !== observation.generation ||
      lease.session !== observation.session) return;
    const view = this.host.viewState;
    const facts: SearchContinuationEvidence = {
      stage: observation.stage, trigger: observation.trigger, generation: observation.generation,
      session: observation.session, sourceOrdinal: observation.sourceOrdinal,
      requestedPage: observation.requestedPage, previousPage: observation.previousPage,
      outcome: observation.outcome, addedResultCount: observation.addedResultCount,
      receiptState: observation.receiptState, progressState: observation.progressState,
      nextPage: observation.nextPage, capability: 'book.search.page-receipt.v1', owner,
      page: view.pageRevision, queryRevision: view.revision,
    };
    probe.emit('search-continuation-page', 'business', facts);
  }

  private observeSearchOnlineAttempt(observation: SearchOnlineAttemptObservation): void {
    const probe = this.model.verification;
    const lease = this.host.observeWriteLease();
    if (probe?.enabled() !== true || this.mode !== 'results' || lease?.active !== true ||
      lease.generation !== observation.generation || lease.session !== observation.session) return;
    const facts: SearchOnlineAttemptEvidence = {
      stage: observation.stage, trigger: observation.trigger, generation: observation.generation,
      session: observation.session, sourceCount: observation.sourceCount, sourceOrdinal: observation.sourceOrdinal,
      requestedPage: observation.requestedPage, sameFailedSource: observation.sameFailedSource,
      outcome: observation.outcome, httpStatus: observation.httpStatus, capability: observation.capability,
      receiptState: observation.receiptState, receiptReason: observation.receiptReason,
      progressState: observation.progressState, nextPage: observation.nextPage,
      addedResultCount: observation.addedResultCount, queryRevision: this.host.viewState.revision,
    };
    probe.emit('search-online-attempt', 'business', facts);
  }

  private observeSourceRetry(observation: SearchSourceRetryObservation): void {
    const probe = this.model.verification;
    const owner = this.model.currentOwner();
    if (probe?.enabled() !== true || this.mode !== 'input' || !this.model.interactive || owner === 0 ||
      this.host.observeWriteLease()?.session !== observation.session) return;
    const view = this.host.viewState;
    const facts: SearchSourceRetryEvidence = {
      phase: observation.phase, session: observation.session, attempt: observation.attempt,
      outcome: observation.outcome, sourceCount: observation.sourceCount, owner, page: view.pageRevision,
      queryRevision: view.revision, publicationRevision: this.publicationRevision,
    };
    probe.emit('search-source-list-retry', 'business', facts);
  }

  mount(): void {
    // Bind through the observed instance used by the mounted root.
    this.onPublication = (): void => {
      this.publicationRevision += 1;
      this.mergeDetailCandidates(this.host.presentation());
    };
  }

  dispose(): void {
    this.close();
    this.shelfMore = undefined;
    this.cardSample = undefined;
    this.host.clearShelfMembership();
    this.onPublication = (): void => {};
  }

  prepareEntry(): void {
    this.identity += 1;
    this.cardCoverage = undefined;
    this.animateOnAppear = true;
    this.host.prepareEntry();
  }

  open(refreshMembership: () => void): void {
    this.mode = 'input';
    refreshMembership();
    this.host.open();
  }

  search(keyword: string, scopeSourceIds?: string[]): void {
    const query = keyword.trim();
    if (query.length === 0) return;
    this.model.suspend();
    this.host.search(query, scopeSourceIds);
    this.mode = 'results';
  }

  sourceManagementKeyword(): string {
    const draft = this.host.viewState.keywordDraft.trim();
    if (this.mode !== 'results') return draft;
    const query = this.host.presentation();
    return query.kind === 'loading' || query.kind === 'results' || query.kind === 'empty' || query.kind === 'error' ?
      query.keyword : draft;
  }

  returnFromSourceManagement(searchAgain?: string): void {
    if (searchAgain !== undefined && searchAgain.trim().length > 0) {
      // A new search checks the current enabled sources. The retained host
      // still owns the entry and does not need to be opened again.
      this.search(searchAgain);
      return;
    }
    this.host.refreshSources();
    this.host.resume();
  }

  prepareReturnFromDetail(): void {
    this.animateOnAppear = false;
    this.host.viewState.returnFromDetail();
  }

  resumeAfterDetail(): void {
    // Keep the original query, result order and queue, including sources
    // that completed while the results were hidden.
    this.host.resume();
  }

  /** Returns whether the caller should leave the search route immediately. */
  back(observe?: (consumer: LibrarySearchBackConsumer) => void): boolean {
    if (this.model.consumeInputBack()) { observe?.('keyboard'); return false; }
    if (this.model.consumeTemporaryBack(this.model.currentOwner())) { observe?.('temporary'); return false; }
    observe?.('route');
    if (this.mode === 'idle') return true;
    this.model.suspend();
    this.mode = 'idle';
    return false;
  }

  edit(): void {
    if (this.mode !== 'results') return;
    this.host.stop();
    this.host.refreshHistory();
    this.mode = 'input';
  }

  close(): void {
    this.mode = 'idle';
    this.animateOnAppear = false;
    this.cardCoverage = undefined;
    this.detailCandidates = [];
    this.host.close();
  }

  candidates(): SearchBook[] { return this.detailCandidates; }

  bindShelfMore(identity: string, navigation: number, mounting: number, open?: () => void): void {
    if (identity.length === 0) return;
    if (open !== undefined) {
      this.shelfMore = { identity, navigation, mounting, open };
    } else if (identity === this.shelfMoreIdentity(navigation, mounting)) {
      this.shelfMore = undefined;
    }
  }

  shelfMoreIdentity(navigation: number, mounting: number): string {
    const lease = this.shelfMore;
    return lease !== undefined && lease.navigation === navigation && lease.mounting === mounting ? lease.identity : '';
  }

  openShelfMore(identity: string, navigation: number, mounting: number): void {
    if (identity.length > 0 && identity === this.shelfMoreIdentity(navigation, mounting)) this.shelfMore?.open();
  }

  measureContinueCard(rect: ReaderSurfaceRect | undefined, navigation: number, mounting: number, bookKey: string,
    book: ShelfBook | undefined): void {
    if (bookKey !== this.continueCardBookKey(book) || (rect !== undefined && !readerSurfaceRectValid(rect))) return;
    if (rect === undefined) {
      this.cardSample = undefined;
      return;
    }
    const previous = this.continueCardRect(navigation, mounting, book);
    if (previous === undefined || Math.abs(previous.x - rect.x) > .1 || Math.abs(previous.y - rect.y) > .1 ||
      Math.abs(previous.width - rect.width) > .1 || Math.abs(previous.height - rect.height) > .1) {
      this.cardSample = { navigation, mounting, bookKey, rect };
    }
  }

  continueCardRect(navigation: number, mounting: number, book: ShelfBook | undefined): ReaderSurfaceRect | undefined {
    const sample = this.cardSample;
    return sample !== undefined && sample.navigation === navigation && sample.mounting === mounting &&
      sample.bookKey === this.continueCardBookKey(book) ? sample.rect : undefined;
  }

  setContinueCardCoverage(suppressed: boolean, identity: number, navigation: number, mounting: number): void {
    if (identity !== this.identity) return;
    this.cardCoverage = suppressed ? { identity, navigation, mounting } : undefined;
  }

  continueCardSuppressed(navigation: number, mounting: number): boolean {
    const coverage = this.cardCoverage;
    return coverage !== undefined && coverage.identity === this.identity &&
      coverage.navigation === navigation && coverage.mounting === mounting;
  }

  private continueCardBookKey(book: ShelfBook | undefined): string {
    return book === undefined ? '' : JSON.stringify([book.sourceId, book.bookId]);
  }

  prepareGroups(coordinator: BookAcquisitionCoordinator, groups: SearchBook[][], visible: boolean): void {
    coordinator.setPreparationVisible(visible);
    coordinator.prepareGroups(groups.slice(0, 6).map((books: SearchBook[]): BookAcquisitionCandidate[] => books
      .filter((book: SearchBook): boolean => book.sourceId !== 'local' && readerSourceCategoryIsText(book.category))
      .map((book: SearchBook): BookAcquisitionCandidate => this.acquisitionCandidate(book))));
  }

  /** Merge late search publications into the selected same-book candidate set. */
  private mergeDetailCandidates(presentation: SearchPresentation): void {
    if (presentation.kind !== 'results' || this.detailCandidates.length === 0) return;
    if (!this.isDetailJourneyCurrent()) return;
    const anchor = this.detailCandidates[0];
    if (anchor === undefined) return;
    const sameGroup = (candidate: SearchBook): boolean =>
      (anchor.groupKey !== undefined && candidate.groupKey === anchor.groupKey) ||
      (candidate.title === anchor.title && candidate.author === anchor.author);
    const latest = new Map<string, SearchBook>();
    for (const candidate of presentation.results) {
      if (sameGroup(candidate)) latest.set(`${candidate.sourceId}\u0000${candidate.bookId}`, candidate);
    }
    if (latest.size === 0) return;
    const merged: SearchBook[] = [];
    const seen = new Set<string>();
    for (const previous of this.detailCandidates) {
      const key = `${previous.sourceId}\u0000${previous.bookId}`;
      const next = latest.get(key) ?? previous;
      if (!seen.has(key)) { merged.push(next); seen.add(key); }
    }
    latest.forEach((candidate: SearchBook, key: string): void => {
      if (!seen.has(key)) { merged.push(candidate); seen.add(key); }
    });
    const changed = merged.length !== this.detailCandidates.length ||
      merged.some((candidate: SearchBook, index: number): boolean => candidate !== this.detailCandidates[index]);
    if (changed) this.detailCandidates = merged;
  }

  admissionCandidates(seed: RemoteReadingBookSeed, fallbackSeeds: RemoteReadingBookSeed[]): BookAcquisitionCandidate[] {
    const candidates: BookAcquisitionCandidate[] = [];
    for (const candidate of [seed, ...fallbackSeeds]) {
      const row = this.detailCandidates.find((book: SearchBook): boolean =>
        book.sourceId === candidate.sourceId && book.bookId === candidate.bookId);
      if (row !== undefined) candidates.push(this.acquisitionCandidate(row));
    }
    return candidates;
  }

  private acquisitionCandidate(book: SearchBook): BookAcquisitionCandidate {
    const rank = searchCandidateRank(book);
    return { seed: this.remoteSeedForSearchBook(book), catalogReady: rank < 2, failed: rank === 3 };
  }

  private remoteSeedForSearchBook(candidate: SearchBook): RemoteReadingBookSeed {
    return {
      contentKind: candidate.category === 'comic' ? 'manga' : 'text',
      sourceId: candidate.sourceId,
      sourceVersion: candidate.sourceRuleVersion,
      bookId: candidate.bookId,
      detailUrl: candidate.detailUrl,
      title: candidate.title,
      author: candidate.author,
      authorIdentity: candidate.authorIdentity,
      coverUrl: candidate.coverUrl,
      intro: candidate.intro,
      kind: candidate.kind,
      lastChapter: candidate.latestChapterTitle,
      searchVariables: candidate.variables.map((variable): RemoteReadingVariable => ({
        name: variable.name,
        value: variable.value,
      })),
    };
  }


  selectResult(book: SearchBook, variants: SearchBook[], shelf: ShelfBook[], ports: LibrarySearchSelectionPorts,
    displayCoverUrl?: string, focusKey?: string): void {
    if (this.mode !== 'results') return;
    const view = this.host.viewState;
    const revision = view.revision, category = view.category, contentType = view.contentType;
    const sameSelection = (): boolean => this.mode === 'results' && view.revision === revision &&
      view.category === category && view.contentType === contentType;
    const openDetail = (open: () => boolean): void => {
      if (sameSelection() && open() && focusKey !== undefined) view.rememberDetailResult(focusKey);
    };
    this.detailCandidates = [book, ...variants.filter((candidate: SearchBook): boolean =>
      candidate.category === book.category &&
      (candidate.sourceId !== book.sourceId || candidate.bookId !== book.bookId) &&
      (book.groupKey !== undefined && candidate.groupKey === book.groupKey ||
        candidate.title === book.title && candidate.author === book.author))];
    // A completed membership read, including an empty one, supersedes the
    // retained filtered shelf window. That window may predate a removal.
    const membership = this.host.shelfMembership() ?? shelf;
    const beginShelfRead = (): (() => boolean) => {
      const routeCurrent = ports.beginShelfRead();
      const candidates = this.detailCandidates;
      return (): boolean => routeCurrent() && this.detailCandidates === candidates && sameSelection();
    };
    if (book.sourceId === 'local') {
      const stillOnShelf = membership.some((item: ShelfBook): boolean => item.sourceId === 'local' && item.bookId === book.bookId);
      const visibleBook = stillOnShelf ? shelf.find((item: ShelfBook): boolean =>
        item.sourceId === 'local' && item.bookId === book.bookId) : undefined;
      if (visibleBook !== undefined) { openDetail((): boolean => ports.local(visibleBook)); return; }
      const current = beginShelfRead();
      void ports.loadShelfBook(book.sourceId, book.bookId).then((stored: ShelfBook | undefined): void => {
        if (!current()) return;
        if (stored === undefined) {
          ports.refreshMembership();
          ports.failure('本地书籍已移除', '这本书已不在书架中，请重新搜索。');
        } else openDetail((): boolean => ports.local(stored));
      }).catch((error: Error): void => {
        if (current()) {
          ports.failure('打开本地书籍失败',
            readingFailureHint(diagnosticCodeOf(errorMessageOf(error)), remoteReadingFailureKindOf(error)));
        }
      });
      return;
    }
    // The search badge describes a saved work, not just this source URL. Keep
    // its exact durable identity so changing source owns the existing row.
    const shelfMatch = resolveBookshelfBook(book, variants, membership);
    const open = (match: BookshelfBookMatch): void => {
      openDetail((): boolean => this.openRemoteResult(book, match, ports, displayCoverUrl));
    };
    if (shelfMatch.kind === 'matched' && shelfMatch.book.contentKind === undefined) {
      const current = beginShelfRead();
      void this.confirmSearchShelfMatch(book, variants, membership, shelf, shelfMatch, ports, current)
        .then((match: BookshelfBookMatch | undefined): void => {
          if (match !== undefined && current()) open(match);
        }).catch((_error: Error): void => {
          if (current()) ports.failure('读取书架信息失败', '请重试读取书架信息。');
        });
    } else open(shelfMatch);
  }

  private async confirmSearchShelfMatch(book: SearchBook, variants: SearchBook[], membership: ShelfBook[], visible: ShelfBook[],
    match: BookshelfBookMatch, ports: LibrarySearchSelectionPorts, current: () => boolean): Promise<BookshelfBookMatch | undefined> {
    let rows = membership;
    let published = membership;
    while (match.kind === 'matched' && match.book.contentKind === undefined) {
      const saved = match.book;
      const confirmed = await ports.loadShelfBook(saved.sourceId, saved.bookId);
      if (!current()) return undefined;
      if (confirmed !== undefined && confirmed.contentKind === undefined) {
        ports.failure('书籍类型尚未确认', '请重试读取书架信息。');
        return undefined;
      }
      if (confirmed === undefined) ports.refreshMembership();
      const latest = this.host.shelfMembership() ?? visible;
      if (published !== latest) { rows = latest; published = latest; }
      // Use current membership and replace only this provisional identity. A
      // confirmed manga cannot satisfy a cross-source novel alias.
      const remaining = rows.filter((row: ShelfBook): boolean => row.sourceId !== saved.sourceId || row.bookId !== saved.bookId);
      if (remaining.length < rows.length && confirmed !== undefined) remaining.push(confirmed);
      rows = remaining;
      match = resolveBookshelfBook(book, variants, rows);
    }
    return match;
  }

  private openRemoteResult(book: SearchBook, shelfMatch: BookshelfBookMatch, ports: LibrarySearchSelectionPorts,
    displayCoverUrl?: string): boolean {
    if (shelfMatch.kind === 'ambiguous') {
      ports.failure('书架中有多个版本', '请从书架选择要阅读或换源的版本，已有书籍不会自动合并。');
      return false;
    }
    if (shelfMatch.kind === 'matched') {
      const saved = shelfMatch.book;
      const seed: RemoteReadingBookSeed = { sourceId: saved.sourceId, bookId: saved.bookId,
        contentKind: saved.contentKind,
        detailUrl: saved.bookId, title: saved.title, author: saved.author, coverUrl: saved.coverUrl,
        intro: saved.intro, kind: saved.kind, lastChapter: saved.lastChapter };
      const namedCandidate = this.detailCandidates.find((candidate: SearchBook): boolean => candidate.sourceId === saved.sourceId &&
        readableBookshelfSourceName(saved.sourceId, candidate.sourceName.trim()));
      const sourceName = namedCandidate?.sourceName ?? ports.sourceName(saved.sourceId);
      return ports.remote(readingEntryInputForShelfSnapshot({
        seed, sourceName, fallbackSeeds: [], fallbackSourceNames: [], displayCoverUrl,
      }, saved));
    }
    // Unsaved works retain every source candidate. The shared scheduler bounds concurrency.
    const ordered: SearchBook[] = [book];
    for (const candidate of this.detailCandidates) {
      if (candidate.sourceId === book.sourceId && candidate.bookId === book.bookId) {
        continue;
      }
      ordered.push(candidate);
    }
    const seeds: RemoteReadingBookSeed[] = [];
    const sourceNames: string[] = [];
    for (const candidate of ordered) {
      const duplicate = seeds.some((admitted: RemoteReadingBookSeed): boolean =>
        admitted.sourceId === candidate.sourceId && admitted.bookId === candidate.bookId);
      if (duplicate) {
        continue;
      }
      const seed = this.remoteSeedForSearchBook(candidate);
      seeds.push(seed);
      sourceNames.push(candidate.sourceName);
    }
    return ports.remote({ seed: seeds[0], sourceName: sourceNames[0],
      fallbackSeeds: seeds.slice(1), fallbackSourceNames: sourceNames.slice(1), displayCoverUrl });
  }
}
