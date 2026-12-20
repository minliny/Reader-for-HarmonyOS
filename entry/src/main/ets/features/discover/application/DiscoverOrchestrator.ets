import { hilog } from '@kit.PerformanceAnalysisKit';
import { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import { registerLibraryActivationCacheReset } from '../../../common/ReaderLibraryActivationRegistry';
import { projectOperationFacts, type OperationFacts } from '../../../app/ReaderOperationFacts';
import { errorMessageOf } from '../../../common/ErrorMessage';
import { SourceGateway, type BookSource } from '../../source/application/SourceGateway';
import { DiscoverGateway, type DiscoverBook, type DiscoverKind, type DiscoverSource } from './DiscoverGateway';
import { readerSourceCategoryIsReadable } from '../../../common/ReaderSourceCategory';
import { registerReaderSourceActionHandler } from '../../../ui/feedback/ReaderTransientFeedback';

const DOMAIN = 0x5244;
let discoverReadGeneration: number = 0;

export interface DiscoverPresentation {
  sources: DiscoverSource[];
  activeSourceIndex: number;
  kinds: DiscoverKind[];
  activeKindIndex: number;
  books: DiscoverBook[];
  scrollResetGeneration: number;
  page: number;
  hasPrevious: boolean;
  hasNext: boolean;
  loading: boolean;
  statusMessage: string;
  operation?: OperationFacts<DiscoverBook[]>;
}
export const EMPTY_DISCOVER_PRESENTATION: DiscoverPresentation = {
  sources: [], activeSourceIndex: 0, kinds: [], activeKindIndex: 0,
  books: [], scrollResetGeneration: 0, page: 1, hasPrevious: false, hasNext: false, loading: false, statusMessage: '',
};
interface DiscoverPatch {
  sources?: DiscoverSource[];
  activeSourceIndex?: number;
  kinds?: DiscoverKind[];
  activeKindIndex?: number;
  books?: DiscoverBook[];
  scrollResetGeneration?: number;
  page?: number;
  hasPrevious?: boolean;
  hasNext?: boolean;
  loading?: boolean;
  statusMessage?: string;
  operation?: OperationFacts<DiscoverBook[]>;
}
interface DiscoverSourceCandidate { sources: DiscoverSource[]; sourceIndex: number; kinds: DiscoverKind[]; }
interface DiscoverSourcesRead { kind: 'sources'; }
interface DiscoverSourceRead { kind: 'source'; sources: DiscoverSource[]; sourceIndex: number; sourceId: string; }
type DiscoverPageIntent = 'source' | 'category' | 'refresh' | 'next-page' | 'previous-page';
interface DiscoverPageRead { kind: 'page'; sourceId: string; kindIndex: number; url: string; page: number; intent: DiscoverPageIntent; }
type DiscoverPendingRead = DiscoverSourcesRead | DiscoverSourceRead | DiscoverPageRead;

interface DiscoverPresentationLease {
  identity: string;
  emit: (presentation: DiscoverPresentation) => void;
  current: () => boolean;
}

/** Domain-local serialized reads; old canonical content retains its source/category identity. */
export class DiscoverOrchestrator {
  private static readonly owners: WeakMap<ReaderRuntimeOwner, DiscoverOrchestrator> = new WeakMap();
  private presentationLease: DiscoverPresentationLease | undefined;
  static forRuntime(owner: ReaderRuntimeOwner): DiscoverOrchestrator | undefined {
    if (!ReaderRuntimeOwner.isCurrent(owner)) return undefined;
    let host = DiscoverOrchestrator.owners.get(owner);
    if (host === undefined) {
      host = new DiscoverOrchestrator((): void => {}, (): boolean => false, owner);
      DiscoverOrchestrator.owners.set(owner, host);
    }
    return host;
  }
  attachPresentation(identity: string, emit: (presentation: DiscoverPresentation) => void, current: () => boolean): boolean {
    try { if (!ReaderRuntimeOwner.isCurrent(this.owner) || !current()) return false; } catch (_) { return false; }
    if (this.presentationLease?.identity !== identity) this.session += 1;
    this.presentationLease = { identity, emit, current };
    this.sourceActionUnregister?.();
    this.sourceActionUnregister = registerReaderSourceActionHandler((action: string, sourceId: string | undefined): boolean => {
      if (action !== 'refreshExplore' || !this.currentPresentation()) return false;
      const source = this.currentSource();
      if (sourceId !== undefined && source?.sourceId !== sourceId) return false;
      this.refresh();
      return true;
    });
    try { emit(this.copy(this.presentation)); } catch (_) { /* Projection cannot rewrite read truth. */ }
    return true;
  }
  detachPresentation(identity: string): void {
    if (this.presentationLease?.identity !== identity) return;
    this.sourceActionUnregister?.(); this.sourceActionUnregister = undefined;
    this.presentationLease = undefined; this.session += 1;
    this.pendingSourceIndex = undefined;
    const settled = this.copy(this.presentation);
    settled.loading = false;
    this.presentation = settled;
  }
  isPresentationCurrent(identity: string): boolean {
    return this.presentationLease?.identity === identity && ReaderRuntimeOwner.isCurrent(this.owner) && this.currentPresentation();
  }
  private currentPresentation(): boolean {
    try { return this.presentationLease?.current() ?? this.isCurrent(); } catch (_) { return false; }
  }
  private readonly gateway: DiscoverGateway;
  private readonly sourceGateway: SourceGateway;
  private readonly owner: ReaderRuntimeOwner;
  private readonly emit: (presentation: DiscoverPresentation) => void;
  private readonly isCurrent: () => boolean;
  private presentation: DiscoverPresentation = EMPTY_DISCOVER_PRESENTATION;
  private operationTail: Promise<void> = Promise.resolve();
  private session: number = 0;
  private pendingRead: DiscoverPendingRead | undefined;
  private pendingSourceIndex: number | undefined;
  private retryQueued: boolean = false;
  private sourceActionUnregister: (() => void) | undefined;

  constructor(emit: (presentation: DiscoverPresentation) => void,
    isCurrent: () => boolean, owner: ReaderRuntimeOwner = ReaderRuntimeOwner.current()) {
    this.owner = owner;
    this.gateway = new DiscoverGateway(owner);
    this.sourceGateway = new SourceGateway(owner);
    this.emit = emit;
    this.isCurrent = isCurrent;
    registerLibraryActivationCacheReset((): void => {
      this.presentation = EMPTY_DISCOVER_PRESENTATION;
      this.pendingRead = undefined;
      this.pendingSourceIndex = undefined;
      this.retryQueued = false;
      this.session += 1;
      this.publish({});
    }, owner);
  }
  owns(owner: ReaderRuntimeOwner): boolean { return this.owner === owner; }

  open(): void {
    if (!ReaderRuntimeOwner.isCurrent(this.owner) || !this.currentPresentation()) return;
    this.session += 1;
    this.pendingSourceIndex = undefined;
    this.retryQueued = false;
    const session = this.session;
    this.beginRead({ kind: 'sources' } as DiscoverSourcesRead, '正在读取发现书源…');
    this.enqueue(async (): Promise<void> => this.loadSources(session));
  }

  cycleSource(): void {
    if (!this.admitsIntent() || this.presentation.sources.length < 2) return;
    const baseIndex = this.pendingSourceIndex ?? this.presentation.activeSourceIndex;
    this.selectSource((baseIndex + 1) % this.presentation.sources.length);
  }
  selectSource(index: number): void {
    if (!this.admitsIntent() || !Number.isSafeInteger(index) || index < 0 || index >= this.presentation.sources.length) return;
    const session = this.session;
    this.pendingSourceIndex = index;
    this.publish({ loading: true });
    this.enqueue(async (): Promise<void> => this.loadSource(session, index));
  }
  selectKind(index: number): void {
    if (!this.admitsIntent() || !Number.isSafeInteger(index) || index < 0 || index >= this.presentation.kinds.length) return;
    const session = this.session;
    this.pendingSourceIndex = undefined;
    this.publish({ loading: true });
    this.enqueue(async (): Promise<void> => this.loadPage(session, index, 1, 'category'));
  }
  refresh(): void {
    if (!this.admitsIntent()) return;
    if (this.presentation.operation?.canRetry === true) { this.retryRead(this.presentation.operation.generation); return; }
    if (this.currentSource() === undefined || this.currentKind() === undefined) { this.open(); return; }
    const session = this.session;
    this.pendingSourceIndex = undefined;
    this.publish({ loading: true });
    this.enqueue(async (): Promise<void> => this.loadPage(session, this.presentation.activeKindIndex, this.presentation.page, 'refresh'));
  }
  nextPage(): void {
    if (!this.admitsIntent() || !this.presentation.hasNext ||
      this.currentSource() === undefined || this.currentKind() === undefined) return;
    const session = this.session;
    this.pendingSourceIndex = undefined;
    this.publish({ loading: true });
    this.enqueue(async (): Promise<void> => this.loadPage(session, this.presentation.activeKindIndex, this.presentation.page + 1, 'next-page'));
  }
  previousPage(): void {
    if (!this.admitsIntent() || !this.presentation.hasPrevious ||
      this.currentSource() === undefined || this.currentKind() === undefined) return;
    const session = this.session;
    this.pendingSourceIndex = undefined;
    this.publish({ loading: true });
    this.enqueue(async (): Promise<void> => this.loadPage(session, this.presentation.activeKindIndex, this.presentation.page - 1, 'previous-page'));
  }

  retryRead(generation: number): void {
    const read = this.pendingRead;
    const operation = this.presentation.operation;
    if (!this.admitsIntent() || read === undefined || operation?.canRetry !== true ||
      generation !== operation.generation || this.retryQueued) return;
    const session = this.session;
    this.retryQueued = true;
    this.publish({ loading: true, operation: this.copyFacts(operation, false) });
    this.enqueue(async (): Promise<void> => {
      try {
        if (!this.isCurrentSession(session)) {
          if (this.presentation.loading) this.publish({ loading: false });
          return;
        }
        if (read.kind === 'sources') await this.loadSources(session);
        else if (read.kind === 'source') {
          if (read.sources[read.sourceIndex]?.sourceId !== read.sourceId) {
            this.publish({ loading: false });
            return;
          }
          await this.loadSource(session, read.sourceIndex, read.sources);
        } else {
          if (this.currentSource()?.sourceId !== read.sourceId ||
            this.presentation.kinds[read.kindIndex]?.url !== read.url) {
            this.publish({ loading: false });
            return;
          }
          await this.loadPage(session, read.kindIndex, read.page, read.intent);
        }
      } finally { if (session === this.session) this.retryQueued = false; }
    });
  }

  private async loadSources(session: number): Promise<void> {
    if (!this.isCurrentSession(session)) return;
    const generation = this.beginRead({ kind: 'sources' } as DiscoverSourcesRead, '正在读取发现书源…');
    try {
      const stored = await this.sourceGateway.loadSources(undefined, false, (): boolean => this.isCurrentRead(session, generation));
      const sources: DiscoverSource[] = stored.filter((source: BookSource): boolean =>
        source.enabled && source.enabledExplore && readerSourceCategoryIsReadable(source.category))
        .map((source: BookSource): DiscoverSource => ({ sourceId: source.sourceId, name: source.name, category: source.category }));
      if (!this.isCurrentRead(session, generation)) return;
      if (sources.length === 0) {
        this.pendingSourceIndex = undefined;
        this.publish({ sources, activeSourceIndex: 0, books: [], scrollResetGeneration: generation, kinds: [], activeKindIndex: 0,
          page: 1, hasPrevious: false, hasNext: false, loading: false, statusMessage: '没有已启用且支持发现的书源',
          operation: projectOperationFacts({ phase: 'empty', generation, value: [] }) });
        return;
      }
      const previousId = this.currentSource()?.sourceId;
      const previousIndex = sources.findIndex((source: DiscoverSource): boolean => source.sourceId === previousId);
      const activeSourceIndex = previousIndex < 0 ? 0 : previousIndex;
      if (this.presentation.books.length === 0) {
        this.publish({ sources, activeSourceIndex, kinds: [], activeKindIndex: 0 });
      }
      await this.loadSource(session, activeSourceIndex, sources);
    } catch (error) { this.fail(session, generation, '发现书源读取失败', error as Error); }
  }

  private async loadSource(session: number, sourceIndex: number,
    sources: DiscoverSource[] = this.presentation.sources): Promise<void> {
    const source = sources[sourceIndex];
    if (source === undefined || !this.isCurrentSession(session)) return;
    if (this.presentation.books.length === 0) {
      this.publish({ sources, activeSourceIndex: sourceIndex, kinds: [], activeKindIndex: 0 });
    }
    const generation = this.beginRead({ kind: 'source', sourceIndex, sourceId: source.sourceId, sources } as DiscoverSourceRead,
      `正在读取 ${source.name} 的分类…`);
    try {
      let invalidKinds = 0;
      const kinds = await this.gateway.loadExploreKinds(source.sourceId, (count: number): void => { invalidKinds = count; },
        (): boolean => this.isCurrentRead(session, generation));
      if (!this.isCurrentRead(session, generation)) return;
      if (kinds.length === 0) {
        if (invalidKinds > 0) {
          this.publish({ loading: false, statusMessage: '发现分类返回部分无效数据，保留当前结果',
            operation: projectOperationFacts({ phase: 'partial', value: this.retainedBooks(), generation, canRetry: true,
              message: '发现分类返回部分无效数据，保留当前结果' }) });
        } else {
          this.pendingSourceIndex = undefined;
          this.publish({ sources, activeSourceIndex: sourceIndex, kinds, books: [], scrollResetGeneration: generation, page: 1,
            activeKindIndex: 0, hasPrevious: false, hasNext: false, loading: false,
            statusMessage: `${source.name} 没有可执行分类`, operation: projectOperationFacts({ phase: 'empty', generation, value: [] }) });
        }
        return;
      }
      if (this.presentation.books.length === 0) {
        this.publish({ sources, activeSourceIndex: sourceIndex, kinds, activeKindIndex: 0 });
      }
      await this.loadPage(session, 0, 1, 'source', { sources, sourceIndex, kinds }, generation, invalidKinds);
    } catch (error) { this.fail(session, generation, '发现分类读取失败', error as Error); }
  }

  private async loadPage(session: number, kindIndex: number, page: number, intent: DiscoverPageIntent,
    candidate?: DiscoverSourceCandidate, sourceGeneration?: number, invalidKinds: number = 0): Promise<void> {
    const source = candidate === undefined ? this.currentSource() : candidate.sources[candidate.sourceIndex];
    const kinds = candidate?.kinds ?? this.presentation.kinds;
    const kind = kinds[kindIndex];
    if (source === undefined || kind === undefined || !this.isCurrentSession(session)) return;
    const generation = sourceGeneration ?? this.beginRead({ kind: 'page', sourceId: source.sourceId,
      kindIndex, url: kind.url, page, intent } as DiscoverPageRead, `正在加载第 ${page} 页…`);
    this.publish({ loading: true, statusMessage: `正在加载第 ${page} 页…` });
    try {
      let invalidBooks = 0;
      const books = await this.gateway.loadExplore(source.sourceId, kind.url, page, source.category,
        (count: number): void => { invalidBooks = count; }, (): boolean => this.isCurrentRead(session, generation));
      if (!this.isCurrentRead(session, generation)) return;
      if (invalidBooks > 0 && books.length === 0) {
        const message = '发现页返回部分无效数据，保留当前结果';
        this.publish({ loading: false, statusMessage: message,
          operation: projectOperationFacts({ phase: 'partial', value: this.retainedBooks(), generation, canRetry: true, message }) });
        return;
      }
      if (intent === 'next-page' && books.length === 0) {
        this.pendingSourceIndex = undefined;
        this.publish({ loading: false, hasNext: false, statusMessage: '没有更多内容',
          operation: projectOperationFacts({ phase: 'succeeded', value: this.presentation.books, generation }) });
        return;
      }
      const partial = invalidBooks + invalidKinds;
      const message = `${source.name} · ${kind.title} · 第 ${page} 页 · ${books.length} 本` +
        (partial > 0 ? `；${partial} 项无效数据，已保留有效结果` : '');
      const viewChanged = candidate !== undefined || kindIndex !== this.presentation.activeKindIndex ||
        page !== this.presentation.page;
      this.pendingSourceIndex = undefined;
      this.publish({ sources: candidate?.sources, activeSourceIndex: candidate?.sourceIndex,
        kinds, activeKindIndex: kindIndex, books, scrollResetGeneration: viewChanged ? generation : undefined,
        page, hasPrevious: page > 1, hasNext: books.length > 0,
        loading: false, statusMessage: message,
        operation: projectOperationFacts({ phase: partial > 0 ? 'partial' : books.length === 0 ? 'empty' : 'succeeded',
          value: books, generation, canRetry: partial > 0, message }) });
    } catch (error) { this.fail(session, generation, '发现页加载失败', error as Error); }
  }

  private currentSource(): DiscoverSource | undefined { return this.presentation.sources[this.presentation.activeSourceIndex]; }
  private currentKind(): DiscoverKind | undefined { return this.presentation.kinds[this.presentation.activeKindIndex]; }
  private retainedBooks(): DiscoverBook[] | undefined { return this.presentation.books.length === 0 ? undefined : this.presentation.books; }
  private admitsIntent(): boolean { return ReaderRuntimeOwner.isCurrent(this.owner) && this.currentPresentation() && !this.presentation.loading; }
  private isCurrentSession(session: number): boolean { return ReaderRuntimeOwner.isCurrent(this.owner) && this.currentPresentation() && session === this.session; }
  private isCurrentRead(session: number, generation: number): boolean {
    return this.isCurrentSession(session) && this.presentation.operation?.generation === generation;
  }
  private beginRead(read: DiscoverPendingRead, message: string): number {
    const generation = ++discoverReadGeneration;
    this.pendingRead = read;
    this.publish({ loading: true, statusMessage: message,
      operation: projectOperationFacts({ phase: 'loading', value: this.retainedBooks(), generation, message }) });
    return generation;
  }
  private enqueue(operation: () => Promise<void>): void {
    this.operationTail = this.operationTail.then(operation).catch((error: Error): void => {
      hilog.error(DOMAIN, 'Reader', 'Discover operation failed: %{private}s', errorMessageOf(error));
    });
  }
  private publish(patch: DiscoverPatch): void {
    this.presentation = {
      sources: patch.sources ?? this.presentation.sources, activeSourceIndex: patch.activeSourceIndex ?? this.presentation.activeSourceIndex,
      kinds: patch.kinds ?? this.presentation.kinds, activeKindIndex: patch.activeKindIndex ?? this.presentation.activeKindIndex,
      books: patch.books ?? this.presentation.books, scrollResetGeneration: patch.scrollResetGeneration ?? this.presentation.scrollResetGeneration,
      page: patch.page ?? this.presentation.page,
      hasPrevious: patch.hasPrevious ?? this.presentation.hasPrevious, hasNext: patch.hasNext ?? this.presentation.hasNext,
      loading: patch.loading ?? this.presentation.loading, statusMessage: patch.statusMessage ?? this.presentation.statusMessage,
      operation: patch.operation ?? this.presentation.operation,
    };
    if (ReaderRuntimeOwner.isCurrent(this.owner) && this.currentPresentation()) {
      try { (this.presentationLease?.emit ?? this.emit)(this.copy(this.presentation)); }
      catch (_) { /* A failed observer cannot turn a read result into a domain failure. */ }
    }
  }
  private fail(session: number, generation: number, label: string, error: Error): void {
    const message = `${label}：${errorMessageOf(error)}`;
    if (this.isCurrentRead(session, generation)) this.publish({ loading: false, statusMessage: message,
      operation: projectOperationFacts({ phase: 'failed', value: this.retainedBooks(), generation, canRetry: true, message }) });
    hilog.error(DOMAIN, 'Reader', '%{private}s: %{private}s', label, errorMessageOf(error));
  }
  private copy(source: DiscoverPresentation): DiscoverPresentation {
    return { sources: source.sources.slice(), activeSourceIndex: source.activeSourceIndex,
      kinds: source.kinds.slice(), activeKindIndex: source.activeKindIndex, books: source.books.slice(),
      scrollResetGeneration: source.scrollResetGeneration,
      page: source.page, hasPrevious: source.hasPrevious, hasNext: source.hasNext,
      loading: source.loading, statusMessage: source.statusMessage,
      operation: source.operation === undefined ? undefined : this.copyFacts(source.operation, source.operation.canRetry) };
  }
  private copyFacts(source: OperationFacts<DiscoverBook[]>, canRetry: boolean): OperationFacts<DiscoverBook[]> {
    return { fact: source.fact, value: source.value?.slice(), hasValue: source.hasValue,
      stale: source.stale, blocked: source.blocked, canRetry, canCancel: source.canCancel,
      generation: source.generation, message: source.message, blockedReason: source.blockedReason };
  }

}
