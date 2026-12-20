import type { ShelfBook } from '../../../app/ReaderCoreGatewayTypes';
import { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import type { ReaderUIVerificationChannel } from '../../../app/diagnostics/ReaderUIVerificationProbe';
import { readingEntryInputForShelfSnapshot } from '../../reading/presentation/ReadingEntryDto';
import { readingFailureHint } from '../../reading/presentation/ReadingFailurePresentation';
import {
  remoteReadingPublicationFailureOf, remoteReadingRecoveryHintOf,
} from '../../../common/reading/RemoteReadingContract';
import { remoteReadingFailureKindOf } from '../../../common/reading/RemoteContentAdmission';
import { resolveBookshelfBook, type BookshelfBookMatch } from '../../../common/BookshelfBookIdentity';
import { searchBookKey } from '../../../common/SearchContracts';
import { diagnosticCodeOf, errorMessageOf } from '../../../common/ErrorMessage';
import type { BookAcquisitionChange, RemoteReadingBookSeed, RemoteReadingEntryInput } from '../../../common/reading/ReadingFlowTypes';
import { readerSourceCategoryIsText } from '../../../common/ReaderSourceCategory';
import { APP_FLOATING_HEADER_BAR_HEIGHT, APP_FLOATING_HEADER_TOP_GAP } from '../../../ui/foundation/ReaderHeaderMetrics';
import { readerSurfaceRectValid, type ReaderSurfaceRect } from '../../../ui/layout/ReaderSurfaceRect';
import type { BookAcquisitionCandidate, BookAcquisitionCoordinator } from '../../reading/application/BookAcquisitionCoordinator';
import { SearchHost, type SearchFacts, type SearchSnapshot } from '../application/SearchHost';
import type { SearchBook, SearchCore } from '../application/SearchGateway';
import { searchCandidateRank, SearchInputOpening, searchWorkKey } from './SearchResults';
import type { BookshelfNamedSource } from '../../../common/BookshelfSourceNameProjection';

export type LibrarySearchMode = 'idle' | 'input' | 'results';
export type LibrarySearchBackConsumer = 'keyboard' | 'temporary' | 'route';

export interface SearchResultsStatusProjection {
  summaryText: string;
  taskSummaryText: string;
  onlineSourcesFailed: boolean;
  onlineSourceFailureTitle: string;
  onlineSourceFailureMessage: string;
  onlineSourceRetryLabel: string;
  taskActionLabel: string;
  taskActionKind: 'stop' | 'retry' | 'research';
  hasFailureOrSkipped: boolean;
}

export function projectSearchResultsStatus(snapshot: SearchSnapshot, displayedCount: number): SearchResultsStatusProjection {
  if (snapshot.running) {
    return {
      summaryText: displayedCount > 0
        ? `已找到 ${displayedCount} 本 · 搜索中 ${snapshot.scanned}/${snapshot.total}`
        : `正在并发检索 · ${snapshot.scanned}/${snapshot.total} 个书源`,
      taskSummaryText: `已搜索 ${snapshot.scanned} / ${snapshot.total} 个书源`,
      onlineSourcesFailed: false,
      onlineSourceFailureTitle: '',
      onlineSourceFailureMessage: '',
      onlineSourceRetryLabel: '重试',
      taskActionLabel: '停止',
      taskActionKind: 'stop',
      hasFailureOrSkipped: false,
    };
  }
  const hasLocalOnly = displayedCount > 0 && snapshot.results.length > 0 &&
    snapshot.results.every((book: SearchBook): boolean => book.sourceId === 'local');
  const hasOnlineFailure = snapshot.failedSourceCount > 0 || snapshot.skippedSourceCount > 0;
  const hasFailureOrSkipped = snapshot.sourcesFailed || snapshot.localFailed || hasOnlineFailure || snapshot.hasMore;
  if (snapshot.sourcesFailed) {
    return {
      summaryText: displayedCount > 0
        ? (hasLocalOnly ? `找到 ${displayedCount} 本本地书籍 · 在线书源读取失败` : `找到 ${displayedCount} 本 · 在线书源读取失败`)
        : '在线书源读取失败',
      taskSummaryText: '暂时无法读取在线书源',
      onlineSourcesFailed: true,
      onlineSourceFailureTitle: '暂时无法读取在线书源',
      onlineSourceFailureMessage: displayedCount > 0
        ? '已保留本地书架命中结果，请重试读取在线书源或前往管理书源'
        : '请重试读取在线书源，或前往管理书源',
      onlineSourceRetryLabel: '重读书源',
      taskActionLabel: '重读书源',
      taskActionKind: 'retry',
      hasFailureOrSkipped: true,
    };
  }
  if (snapshot.stopped) {
    return {
      summaryText: displayedCount > 0
        ? `已停止 · 找到 ${displayedCount} 本（已搜 ${snapshot.scanned}/${snapshot.total} 个书源）`
        : `已停止搜索 · 已搜 ${snapshot.scanned}/${snapshot.total} 个书源`,
      taskSummaryText: `已停止 · 已搜索 ${snapshot.scanned} / ${snapshot.total} 个书源`,
      onlineSourcesFailed: false,
      onlineSourceFailureTitle: '',
      onlineSourceFailureMessage: '',
      onlineSourceRetryLabel: '重新搜索',
      taskActionLabel: '重新搜索',
      taskActionKind: 'research',
      hasFailureOrSkipped,
    };
  }
  if (snapshot.total === 0) {
    return {
      summaryText: displayedCount > 0
        ? `找到 ${displayedCount} 本本地书籍 · 无可用在线书源`
        : snapshot.localFailed
          ? '无可用在线书源 · 本地书架读取失败'
          : '无可用在线书源',
      taskSummaryText: '当前没有已启用且支持搜索的在线书源',
      onlineSourcesFailed: false,
      onlineSourceFailureTitle: '',
      onlineSourceFailureMessage: '',
      onlineSourceRetryLabel: snapshot.localFailed ? '重试' : '重新搜索',
      taskActionLabel: snapshot.localFailed ? '重试' : '重新搜索',
      taskActionKind: snapshot.localFailed ? 'retry' : 'research',
      hasFailureOrSkipped: snapshot.localFailed,
    };
  }
  if (hasOnlineFailure) {
    const issueParts: string[] = [];
    if (snapshot.failedSourceCount > 0) issueParts.push(`失败 ${snapshot.failedSourceCount}`);
    if (snapshot.skippedSourceCount > 0) issueParts.push(`跳过 ${snapshot.skippedSourceCount}`);
    const issueText = issueParts.join('，');
    const summaryText = displayedCount > 0
      ? (hasLocalOnly
        ? `找到 ${displayedCount} 本本地书籍 · 在线书源失败（${issueText}）`
        : `找到 ${displayedCount} 本 · 已搜索 ${snapshot.scanned}/${snapshot.total} 个书源（${issueText}）`)
      : `搜索未完成 · ${issueText}`;
    return {
      summaryText,
      taskSummaryText: `已搜索 ${snapshot.scanned} / ${snapshot.total} 个书源 · ${issueText}`,
      onlineSourcesFailed: false,
      onlineSourceFailureTitle: '',
      onlineSourceFailureMessage: '',
      onlineSourceRetryLabel: '重试',
      taskActionLabel: '重试',
      taskActionKind: 'retry',
      hasFailureOrSkipped: true,
    };
  }
  if (displayedCount === 0) {
    return {
      summaryText: snapshot.localFailed
        ? `本地书架读取失败 · 已搜索 ${snapshot.scanned}/${snapshot.total} 个在线书源无命中`
        : `搜索无命中 · 已搜索 ${snapshot.scanned}/${snapshot.total} 个书源`,
      taskSummaryText: `已搜索 ${snapshot.scanned} / ${snapshot.total} 个书源`,
      onlineSourcesFailed: false,
      onlineSourceFailureTitle: '',
      onlineSourceFailureMessage: '',
      onlineSourceRetryLabel: snapshot.localFailed || snapshot.hasMore ? '重试' : '重新搜索',
      taskActionLabel: snapshot.localFailed || snapshot.hasMore ? '重试' : '重新搜索',
      taskActionKind: snapshot.localFailed || snapshot.hasMore ? 'retry' : 'research',
      hasFailureOrSkipped,
    };
  }
  return {
    summaryText: snapshot.localFailed
      ? `找到 ${displayedCount} 本 · 本地书架读取失败`
      : `找到 ${displayedCount} 本 · 已搜索 ${snapshot.scanned}/${snapshot.total} 个书源`,
    taskSummaryText: `已搜索 ${snapshot.scanned} / ${snapshot.total} 个书源`,
    onlineSourcesFailed: false,
    onlineSourceFailureTitle: '',
    onlineSourceFailureMessage: '',
    onlineSourceRetryLabel: hasFailureOrSkipped ? '重试' : '重新搜索',
    taskActionLabel: hasFailureOrSkipped ? '重试' : '重新搜索',
    taskActionKind: hasFailureOrSkipped ? 'retry' : 'research',
    hasFailureOrSkipped,
  };
}

interface SearchVerification {
  enabled: () => boolean;
  emit: (kind: string, channel: ReaderUIVerificationChannel, payload: Object) => void;
}
interface ShelfMore { id: string; navigation: number; mounting: number; open: () => void; }
interface ContinueCard { key: string; navigation: number; mounting: number; }
interface CardCoverage { identity: number; navigation: number; mounting: number; }

export interface LibrarySearchSelectionPorts {
  beginShelfRead: () => (() => boolean);
  loadShelfBook: (sourceId: string, bookId: string) => Promise<ShelfBook | undefined>;
  refreshMembership: () => void;
  failure: (title: string, message: string) => void;
  sourceName: (sourceId: string) => string;
  local: (book: ShelfBook) => boolean;
  remote: (input: RemoteReadingEntryInput) => boolean;
}

class LibrarySearchInput {
  verification: SearchVerification | undefined = undefined;
  keyboardBack: (() => boolean) | undefined = undefined;
  temporaryBack: (() => boolean) | undefined = undefined;
  card: ContinueCard | undefined;
  private owner: number = 0;

  claim(): number { return ++this.owner; }
  currentOwner(): number { return this.owner; }
}

@Observed
export class LibrarySearchPresentation {
  readonly model: LibrarySearchInput = new LibrarySearchInput();
  readonly host: SearchHost;
  mode: LibrarySearchMode = 'idle';
  identity: number = 0;
  headerBottom: number = APP_FLOATING_HEADER_BAR_HEIGHT + APP_FLOATING_HEADER_TOP_GAP;
  animateOnAppear: boolean = false;
  publicationRevision: number = 0;
  private shelfMore: ShelfMore | undefined;
  private coverage: CardCoverage | undefined;
  private detailCandidates: SearchBook[] = [];
  private namedSourcesCache: BookshelfNamedSource[] = [];
  private selection = 0;
  private mounted = false;
  private acquisitionRelease: (() => void) | undefined;
  private returnToResultsOnBack: boolean = false;
  private lastScope: string[] | undefined = undefined;
  private onPublication: () => void = (): void => {};

  private readonly visible: () => boolean;
  private readonly detailCurrent: () => boolean;

  constructor(visible: () => boolean, detailCurrent: () => boolean) {
    this.visible = visible;
    this.detailCurrent = detailCurrent;
    this.host = new SearchHost((): SearchCore => ReaderRuntimeOwner.current(), this.visible,
      (): void => this.onPublication(), (event: string, facts: SearchFacts): void => this.observe(event, facts),
      (): boolean => this.model.verification?.enabled() === true, this.detailCurrent);
  }

  private observe(event: string, facts: SearchFacts): void {
    const probe = this.model.verification;
    if (probe?.enabled() !== true) return;
    facts.queryRevision = this.host.viewState.revision;
    facts.page = this.host.viewState.pageRevision;
    facts.owner = this.model.currentOwner();
    facts.publicationRevision = this.publicationRevision;
    probe.emit(event, 'business', facts);
  }

  private publish(): void {
    if (!this.mounted) return;
    this.publicationRevision += 1;
    const anchor = this.detailCandidates[0];
    if (anchor === undefined || !this.detailCurrent()) return;
    const group = searchWorkKey(anchor), candidates = new Map<string, SearchBook>();
    for (const book of this.detailCandidates) candidates.set(searchBookKey(book.sourceId, book.bookId), book);
    for (const book of this.host.presentation().results) {
      if (searchWorkKey(book) === group) candidates.set(searchBookKey(book.sourceId, book.bookId), book);
    }
    this.detailCandidates = Array.from(candidates.values());
  }

  mount(): void {
    this.mounted = true;
    // Bind through the @Observed proxy receiver; constructor closures capture the raw instance.
    this.onPublication = (): void => this.publish();
  }
  dispose(): void {
    this.close();
    this.shelfMore = undefined;
    this.model.card = undefined;
    this.mounted = false;
    this.onPublication = (): void => {};
    this.host.clearShelfMembership();
  }
  prepareEntry(): void {
    this.identity += 1;
    this.coverage = undefined;
    this.animateOnAppear = true;
    this.returnToResultsOnBack = false;
    this.lastScope = undefined;
    this.host.prepareEntry();
  }
  open(refreshMembership: () => void): void {
    this.mode = 'input';
    refreshMembership();
    this.acquisitionRelease?.();
    this.host.open();
    this.acquisitionRelease = ReaderRuntimeOwner.current().bookAcquisitions().subscribe(
      (change: BookAcquisitionChange): void => this.host.refreshCandidates(change));
  }

  inputOpening(): SearchInputOpening {
    return new SearchInputOpening(this.identity, this.model.currentOwner(), this.selection);
  }

  acceptsInput(opening: SearchInputOpening | undefined): boolean {
    return opening !== undefined && opening.accepts(this.mounted && this.mode === 'input' &&
      this.visible() && !this.detailCurrent(), this.inputOpening());
  }

  search(keyword: string, scope?: string[]): void {
    if (keyword.trim().length === 0) return;
    this.selection += 1;
    this.animateOnAppear = true;
    this.returnToResultsOnBack = false;
    this.lastScope = scope?.slice();
    this.mode = 'results';
    this.host.search(keyword, scope);
  }
  retrySources(): void {
    if (this.mode !== 'idle') this.host.retrySources();
  }
  retrySearch(): void {
    if (this.mode === 'results') this.host.retry();
  }
  retryOrResearch(): void {
    if (this.mode !== 'results') return;
    const snap = this.host.presentation();
    const status = projectSearchResultsStatus(snap, snap.results.length);
    if (status.taskActionKind === 'research') {
      this.search(snap.keyword, this.lastScope);
    } else if (status.taskActionKind === 'retry') {
      this.host.retry();
    }
  }
  resultsStatus(displayedCount: number): SearchResultsStatusProjection {
    return projectSearchResultsStatus(this.host.presentation(), displayedCount);
  }
  sourceManagementKeyword(): string { return this.host.viewState.keywordDraft.trim(); }
  returnFromSourceManagement(searchAgain?: string): void {
    if (searchAgain !== undefined && searchAgain.trim().length > 0) { this.host.refreshSources(); this.search(searchAgain); return; }
    const selection = this.selection;
    void this.host.refreshSources().then((): void => {
      if (this.mode !== 'idle' && this.selection === selection) this.host.resume();
    });
  }
  prepareReturnFromDetail(): void { this.animateOnAppear = false; this.host.viewState.returnFromDetail(); }
  resumeAfterDetail(): void { this.host.resume(); }

  back(observe?: (consumer: LibrarySearchBackConsumer) => void): boolean {
    if (this.model.keyboardBack?.() === true) { observe?.('keyboard'); return false; }
    if (this.model.temporaryBack?.() === true) { observe?.('temporary'); return false; }
    if (this.mode === 'input' && this.returnToResultsOnBack && this.host.presentation().keyword.length > 0) {
      this.returnToResultsOnBack = false;
      this.host.viewState.keywordDraft = this.host.presentation().keyword;
      this.animateOnAppear = false;
      this.mode = 'results';
      observe?.('temporary');
      return false;
    }
    observe?.('route');
    return true;
  }

  edit(): void {
    if (this.mode !== 'results') return;
    this.selection += 1;
    this.host.stop();
    this.returnToResultsOnBack = this.host.presentation().keyword.length > 0;
    this.animateOnAppear = true;
    this.mode = 'input';
    this.host.refreshHistory();
  }

  close(): void {
    this.selection += 1;
    this.mode = 'idle';
    this.animateOnAppear = false;
    this.returnToResultsOnBack = false;
    this.lastScope = undefined;
    this.coverage = undefined;
    this.detailCandidates = [];
    this.acquisitionRelease?.();
    this.acquisitionRelease = undefined;
    this.host.close();
  }

  candidates(): SearchBook[] { return this.detailCandidates; }
  /** Named sources seen by switch/discover flows; a fallback pool for shelf name projection. */
  rememberNamedSources(sources: readonly BookshelfNamedSource[]): void {
    if (sources.length === 0) return;
    let changed = false;
    let rows = this.namedSourcesCache;
    for (const source of sources) {
      const sourceId = source.sourceId.trim();
      const name = source.name.trim();
      if (sourceId.length === 0 || name.length === 0) continue;
      const existing = rows.find((row: BookshelfNamedSource): boolean => row.sourceId === sourceId);
      if (existing !== undefined) {
        if (existing.name === name) continue;
        rows = rows.map((row: BookshelfNamedSource): BookshelfNamedSource =>
          row.sourceId === sourceId ? { sourceId, name } : row);
      } else {
        rows = [...rows, { sourceId, name }];
      }
      changed = true;
    }
    if (!changed) return;
    this.namedSourcesCache = rows.length > 512 ? rows.slice(rows.length - 512) : rows;
  }
  namedSources(): BookshelfNamedSource[] { return this.namedSourcesCache; }
  bindShelfMore(id: string, navigation: number, mounting: number, open?: () => void): void {
    if (id.length === 0) return;
    if (open !== undefined) this.shelfMore = { id, navigation, mounting, open };
    else if (this.shelfMoreIdentity(navigation, mounting) === id) this.shelfMore = undefined;
  }
  shelfMoreIdentity(navigation: number, mounting: number): string {
    const binding = this.shelfMore;
    return binding?.navigation === navigation && binding.mounting === mounting ? binding.id : '';
  }
  openShelfMore(id: string, navigation: number, mounting: number): void {
    if (id.length > 0 && id === this.shelfMoreIdentity(navigation, mounting)) this.shelfMore?.open();
  }

  measureContinueCard(rect: ReaderSurfaceRect | undefined, navigation: number, mounting: number, key: string,
    book: ShelfBook | undefined): void {
    if (key !== this.cardKey(book) || (rect !== undefined && !readerSurfaceRectValid(rect))) return;
    this.model.card = rect === undefined ? undefined : { key, navigation, mounting };
  }
  hasContinueCard(navigation: number, mounting: number, book: ShelfBook | undefined): boolean {
    const card = this.model.card;
    return card !== undefined && card.navigation === navigation && card.mounting === mounting && card.key === this.cardKey(book);
  }
  setContinueCardCoverage(suppressed: boolean, identity: number, navigation: number, mounting: number): void {
    if (identity === this.identity) this.coverage = suppressed ? { identity, navigation, mounting } : undefined;
  }
  continueCardSuppressed(navigation: number, mounting: number): boolean {
    const coverage = this.coverage;
    return coverage?.identity === this.identity && coverage.navigation === navigation && coverage.mounting === mounting;
  }
  private cardKey(book: ShelfBook | undefined): string {
    return book === undefined ? '' : searchBookKey(book.sourceId, book.bookId);
  }

  prepareGroups(coordinator: BookAcquisitionCoordinator, groups: SearchBook[][], visible: boolean): void {
    coordinator.setPreparationVisible(visible);
    coordinator.prepareGroups(groups.slice(0, 6).map((books: SearchBook[]): BookAcquisitionCandidate[] => books
      .filter((book: SearchBook): boolean => book.sourceId !== 'local' && readerSourceCategoryIsText(book.category))
      .map((book: SearchBook): BookAcquisitionCandidate => this.acquisitionCandidate(book))));
  }

  admissionCandidates(seed: RemoteReadingBookSeed, fallbacks: RemoteReadingBookSeed[]): BookAcquisitionCandidate[] {
    const result: BookAcquisitionCandidate[] = [];
    for (const input of [seed, ...fallbacks]) {
      const book = this.detailCandidates.find((candidate: SearchBook): boolean =>
        candidate.sourceId === input.sourceId && candidate.bookId === input.bookId);
      if (book !== undefined) result.push(this.acquisitionCandidate(book));
    }
    return result;
  }

  private acquisitionCandidate(book: SearchBook): BookAcquisitionCandidate {
    const rank = searchCandidateRank(book);
    return { seed: this.remoteSeed(book), catalogReady: rank < 2, failed: rank === 3 };
  }
  private remoteSeed(book: SearchBook): RemoteReadingBookSeed {
    return { contentKind: book.category === 'comic' ? 'manga' : 'text', sourceId: book.sourceId,
      sourceVersion: book.sourceRuleVersion, bookId: book.bookId, detailUrl: book.detailUrl, title: book.title,
      author: book.author, authorIdentity: book.authorIdentity, coverUrl: book.coverUrl, intro: book.intro,
      kind: book.kind, lastChapter: book.latestChapterTitle, searchVariables: book.variables };
  }

  selectResult(book: SearchBook, variants: SearchBook[], shelf: ShelfBook[], ports: LibrarySearchSelectionPorts,
    displayCoverUrl?: string, focusKey?: string): void {
    if (this.mode !== 'results') return;
    const selection = ++this.selection, view = this.host.viewState, category = view.category, type = view.contentType;
    const group = searchWorkKey(book);
    this.detailCandidates = [book];
    const keys = new Set<string>([searchBookKey(book.sourceId, book.bookId)]);
    for (const candidate of variants) {
      const key = searchBookKey(candidate.sourceId, candidate.bookId);
      if (searchWorkKey(candidate) !== group || keys.has(key)) continue;
      keys.add(key);
      this.detailCandidates.push(candidate);
    }
    const valid = (): boolean => this.selection === selection && this.mode === 'results' && view.category === category && view.contentType === type;
    const accept = (open: () => boolean): void => {
      if (valid() && open() && focusKey !== undefined) view.rememberDetailResult(focusKey);
    };
    const remote = (match: BookshelfBookMatch): void => {
      accept((): boolean => this.openRemote(book, match, ports, displayCoverUrl));
    };
    const membership = this.host.shelfMembership() ?? shelf;
    if (book.sourceId === 'local') {
      const present = membership.some((item: ShelfBook): boolean => item.sourceId === 'local' && item.bookId === book.bookId);
      const cached = present ? shelf.find((item: ShelfBook): boolean => item.sourceId === 'local' && item.bookId === book.bookId) : undefined;
      if (cached !== undefined) { accept((): boolean => ports.local(cached)); return; }
      const route = ports.beginShelfRead();
      void ports.loadShelfBook('local', book.bookId).then((stored: ShelfBook | undefined): void => {
        if (!route() || !valid()) return;
        if (stored !== undefined) accept((): boolean => ports.local(stored));
        else { ports.refreshMembership(); ports.failure('本地书籍已移除', '这本书已不在书架中，请重新搜索。'); }
      }).catch((error: Error): void => {
        if (route() && valid()) ports.failure('打开本地书籍失败',
          readingFailureHint(diagnosticCodeOf(errorMessageOf(error)), remoteReadingFailureKindOf(error),
            remoteReadingPublicationFailureOf(error), remoteReadingRecoveryHintOf(error)));
      });
      return;
    }
    const match = resolveBookshelfBook(book, variants, membership);
    // An untyped shelf match opens the detail route immediately; kind confirmation runs after the route commits.
    remote(match);
  }

  private openRemote(book: SearchBook, match: BookshelfBookMatch, ports: LibrarySearchSelectionPorts, displayCoverUrl?: string): boolean {
    if (match.kind === 'ambiguous') {
      ports.failure('书架中有多个版本', '请从书架选择要阅读或换源的版本，已有书籍不会自动合并。');
      return false;
    }
    if (match.kind === 'matched') {
      const saved = match.book;
      const seed: RemoteReadingBookSeed = { sourceId: saved.sourceId, bookId: saved.bookId, contentKind: saved.contentKind,
        detailUrl: saved.bookId, title: saved.title, author: saved.author, coverUrl: saved.coverUrl, intro: saved.intro,
        kind: saved.kind, lastChapter: saved.lastChapter };
      const sourceName = this.detailCandidates.find((candidate: SearchBook): boolean =>
        candidate.sourceId === saved.sourceId && candidate.sourceName.trim().length > 0)?.sourceName ?? ports.sourceName(saved.sourceId);
      return ports.remote(readingEntryInputForShelfSnapshot({ seed, sourceName, fallbackSeeds: [], fallbackSourceNames: [], displayCoverUrl }, saved));
    }
    const fallbacks = this.detailCandidates.slice(1);
    return ports.remote({ seed: this.remoteSeed(book), sourceName: book.sourceName, displayCoverUrl,
      fallbackSeeds: fallbacks.map((candidate: SearchBook): RemoteReadingBookSeed => this.remoteSeed(candidate)),
      fallbackSourceNames: fallbacks.map((candidate: SearchBook): string => candidate.sourceName) });
  }
}
