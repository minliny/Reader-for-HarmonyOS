import type { ReaderRuntimeRequestPort } from '../../../app/ReaderRuntimePort';
import type { ReaderRoute } from '../../../app/navigation/ReaderNavigation';
import { MangaBookPresentation } from '../../../common/MangaBookPresentation';
import { SourceGateway } from '../../source/application/SourceGateway';
import type { ReaderDirectoryTargetProof } from '../../../common/reading/ReaderDirectoryTargetProof';
import type { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import type { ShelfBook } from '../../../app/ReaderCoreGatewayTypes';
import { errorMessageOf } from '../../../common/ErrorMessage';
import type { SourceSwitchPresentation } from '../../source/presentation/SourceSwitchPresentation';
import type { SourceSwitchCandidatesState } from '../../../common/SourceSwitchPresentationState';
import type { SourceSwitchHost } from '../../source/application/SourceSwitchHost';
import { sourceSwitchCandidateKey, type SourceSwitchCandidate, type SourceSwitchProbeQuery,
  type DiscoverySkippedSource } from '../../source/application/SourceSwitchGateway';
import { ReadingSessionGateway } from '../../reading/application/ReadingSessionGateway';
import type { RemoteReadingBookSeed, RemoteReadingSession, RemoteReadingTocEntry } from '../../../common/reading/ReadingFlowTypes';
import type { LocalReadingTocEntry } from '../../../common/reading/LocalReadingFlowTypes';
import { remoteReadingSeedForSession, type ReadingBookDetail } from '../../../common/reading/ReadingBookDetail';
import type { ReadingEntryPresentation } from '../../reading/presentation/ReadingEntryPresentation';
import type { RemoteReadingIdentity } from '../../../common/reading/RemoteReadingContract';
import type { RemoteReadingPositionScope } from '../../../common/reading/RemoteReadingPositionMigration';
import { MangaSessionGateway } from '../application/MangaSession';
import { MangaSourceSwitchGateway, MangaSwitchChapterSelectionRequired, MangaSwitchRecoveryError, type MangaSwitchProposal } from '../application/MangaSourceSwitchGateway';
import type { MangaProgressToken } from '../../../common/MangaContracts';

export interface MangaSourceSwitchScene {
  owner?: ReaderRuntimeOwner;
  book?: ReadingBookDetail;
  session?: RemoteReadingSession;
  mounting: number;
  navigation: number;
  route: string;
  reading: boolean;
  inBookshelf: boolean;
  retired: boolean;
}

export interface MangaSourceSwitchPorts {
  scene: () => MangaSourceSwitchScene;
  entry: () => ReadingEntryPresentation;
  source: () => SourceSwitchPresentation;
  sourceHost: () => SourceSwitchHost | undefined;
  query: () => SourceSwitchProbeQuery;
  ownsRuntime: (owner: ReaderRuntimeOwner) => boolean;
  preview: (seed: RemoteReadingBookSeed, sourceName: string, session: RemoteReadingSession, shelfSnapshot: ShelfBook | undefined) => void;
  committed: (book: ShelfBook, session: RemoteReadingSession, chapterIndex: number) => void;
  chapterStartFeedback: (current: () => boolean) => void;
  refreshShelf: () => void;
  showReaderFailure: () => void;
  savedRecovery: (message: string, current: () => boolean) => void;
  recovery: (message: string, label: string, retry: (() => void) | undefined, current: () => boolean) => void;
  consumeFileOpen: () => void;
}

/** The target catalog is a temporary selection owner, never the active reader. */
export interface MangaSourceSwitchSelection {
  original: ReadingBookDetail;
  candidate: SourceSwitchCandidate;
  target: RemoteReadingSession;
  expectedFrom: MangaProgressToken;
  entries: LocalReadingTocEntry[];
  current: () => boolean;
  assertQualified: () => void;
  commitStarted: boolean;
}

interface MangaSwitchFailure {
  opening: MangaSourceSwitchScene;
  candidate: SourceSwitchCandidate;
}

interface MangaSelectionBackLease {
  selection: MangaSourceSwitchSelection;
  identity: string;
  handler: () => boolean;
}

/** Owns one candidate preparation and its temporary catalog. The existing
 * gateways still own evidence, the atomic commit and any unconfirmed write. */
@Observed
export class MangaSourceSwitchPresentation {
  selectionVisible: boolean = false;
  selection: MangaSourceSwitchSelection | undefined;
  private selectionBusy: boolean = false;
  private selectionBack: MangaSelectionBackLease | undefined;
  private commitGeneration: number = -1;
  private preparationGeneration: number = 0;
  private failure: MangaSwitchFailure | undefined;
  private savedCandidates: SourceSwitchCandidate[] | undefined;
  private savedAllowCachedLatency: boolean | undefined;
  private savedSkippedSources: DiscoverySkippedSource[] | undefined;
  private readonly ports: MangaSourceSwitchPorts;
  constructor(ports: MangaSourceSwitchPorts) { this.ports = ports; }

  private ownsOpening(opening: MangaSourceSwitchScene): boolean {
    const scene = this.ports.scene(), owner = opening.owner;
    return owner !== undefined && !opening.retired && scene.owner === owner && !scene.retired && this.ports.ownsRuntime(owner) &&
      scene.mounting === opening.mounting && scene.navigation === opening.navigation && scene.route === opening.route &&
      scene.book?.sourceId === opening.book?.sourceId && scene.book?.bookId === opening.book?.bookId;
  }

  private async switchMangaSource(candidate: SourceSwitchCandidate, isCurrent: () => boolean,
    rawQuery: SourceSwitchProbeQuery): Promise<void> {
    const opening = this.ports.scene();
    const original = opening.book, owner = opening.owner, session = opening.session;
    if (original === undefined || owner === undefined || !isCurrent()) return;
    const current = (): boolean => isCurrent() && this.ownsOpening(opening);
    const host = this.ports.sourceHost();
    if (host === undefined) return;
    let previous = session?.identity.sourceId === original.sourceId &&
      session.identity.bookId === original.bookId ? session : undefined;
    const registryRevision = owner.bookAcquisitions?.().sourceRegistryRevision?.();
    let observedToken: MangaProgressToken | undefined = undefined;
    let assertQualified: () => void = (): void => {};
    try {
      if (candidate.category !== 'comic') throw new Error('漫画只能切换至漫画书源');
      const sourceGateway = host.mangaPreparationGateway();
      // Qualification belongs to this click, including cold Core-only proof.
      // Keep the same resolved query after retiring the discovery overlay.
      const query = await sourceGateway.resolveProbeQueryIdentity(rawQuery, current, candidate);
      if (!current()) return;
      assertQualified = (): void => {
        if (registryRevision !== owner.bookAcquisitions?.().sourceRegistryRevision?.()) {
          throw new Error('书源配置已变更，请重新查找书源');
        }
        const book = this.ports.scene().book;
        if (query.sourceId !== original.sourceId || query.bookId !== original.bookId ||
          query.bookName !== rawQuery.bookName || query.author !== rawQuery.author ||
          book?.title !== rawQuery.bookName || book?.author !== rawQuery.author ||
          !sourceGateway.admitsCandidate(candidate, query)) {
          throw new Error('书籍身份已变更，请重新查找书源');
        }
      };
      const qualifiedCurrent = (): boolean => {
        if (!current()) return false;
        try { assertQualified(); return true; } catch (_) { return false; }
      };
      assertQualified();
      if (!this.ports.scene().inBookshelf && !this.ports.scene().reading) {
        const target = await host.prepareMangaPreview(candidate, qualifiedCurrent, query);
        if (!current()) return;
        assertQualified();
        const first = target.entries.find(row => row.navigable !== false && row.url.trim().length > 0);
        if (first === undefined) throw new Error('漫画目标目录没有可读章节');
        await this.performMangaPreviewSourceSwitch(candidate, target, first.index, host, qualifiedCurrent);
        return;
      }
      if (previous === undefined) {
        previous = await ReadingSessionGateway.openCachedCatalogSession(owner, { contentKind: 'manga',
          sourceId: original.sourceId, bookId: original.bookId, detailUrl: original.bookId,
          title: original.title, author: original.author, authorIdentity: query.authorIdentity,
          sourceVersion: query.sourceVersion, coverUrl: original.coverUrl, intro: original.intro }, qualifiedCurrent);
        if (!current()) return;
        assertQualified();
      }
      if (previous.contentKind !== 'manga' || previous.identity.sourceId !== original.sourceId ||
        previous.identity.bookId !== original.bookId) throw new Error('当前漫画目录尚未就绪，请打开章节后重试');
      const saved = await new MangaSessionGateway(owner).progress(original.sourceId, original.bookId, qualifiedCurrent);
      if (!current()) return;
      assertQualified();
      observedToken = saved.token;
      const entry = previous.entries.find(row => row.url === saved.location?.chapter.chapterId);
      if (entry === undefined) throw new Error('当前漫画阅读位置尚未保存，请先打开对应章节后重试');
      const toc = await sourceGateway.fetchTargetToc(candidate.sourceId, candidate.bookUrl, qualifiedCurrent, candidate);
      if (!current()) return;
      assertQualified();
      const target = toc.readingSession;
      sourceGateway.assertAcquiredBook(candidate, target, query);
      const gateway = new MangaSourceSwitchGateway(owner);
      const proposal = await gateway.prepare(original.sourceId, original.bookId, target, entry.title, entry.index, qualifiedCurrent);
      if (!current()) return;
      assertQualified();
      if (proposal.expectedFrom.epoch !== saved.token.epoch || proposal.expectedFrom.revision !== saved.token.revision) {
        throw new Error('阅读位置已变化，请重新选择书源');
      }
      await this.commitMangaSourceSwitch(original, candidate, target, proposal, current, undefined, assertQualified);
    } catch (error) {
      if (!current()) return;
      if (registryRevision !== owner.bookAcquisitions?.().sourceRegistryRevision?.()) {
        this.presentMangaSourceSwitchAcquisitionFailure(original, candidate, '书源配置已变更，请重新查找书源');
        return;
      }
      if (error instanceof MangaSwitchChapterSelectionRequired) {
        if (observedToken?.epoch !== error.expectedFrom.epoch ||
          observedToken?.revision !== error.expectedFrom.revision) {
          this.presentMangaSourceSwitchAcquisitionFailure(original, candidate, '阅读位置已变化，请重新选择书源');
        } else {
          this.presentMangaSourceSwitchSelection(original, candidate, error, current, assertQualified);
        }
        return;
      }
      this.presentMangaSourceSwitchAcquisitionFailure(original, candidate, this.failureMessage(error));
    }
  }

  private presentMangaSourceSwitchSelection(original: ReadingBookDetail, candidate: SourceSwitchCandidate,
    selection: MangaSwitchChapterSelectionRequired, current: () => boolean, assertQualified: () => void): void {
    if (!current()) return;
    const target = selection.targetSession;
    if (selection.fromSourceId !== original.sourceId || selection.fromBookId !== original.bookId ||
      target.contentKind !== 'manga' || target.identity.sourceId !== candidate.sourceId ||
      target.identity.bookId !== candidate.bookUrl) {
      this.presentMangaSourceSwitchAcquisitionFailure(original, candidate, '漫画目标目录已变化，请重新选择书源');
      return;
    }
    // The target's Core-derived readability and volume levels remain separate
    // from the original detail TOC, current chapter and active reading session.
    this.selection = {
      original, candidate, target, expectedFrom: {
        epoch: selection.expectedFrom.epoch, revision: selection.expectedFrom.revision,
      },
      entries: target.entries.map((entry: RemoteReadingTocEntry): LocalReadingTocEntry => ({
        index: entry.index, title: entry.title, level: entry.level,
        displayTitle: entry.displayTitle, isVip: entry.isVip, isPay: entry.isPay, contextTitle: entry.contextTitle,
        navigable: entry.navigable !== false && entry.url.trim().length > 0, downloadState: 'unknown',
      })),
      current, assertQualified, commitStarted: false,
    };
    this.selectionBusy = false;
    this.selectionVisible = true;
  }

  private failureMessage(error: Object): string {
    const code = errorMessageOf(error);
    if (code === 'MANGA_SWITCH_PROGRESS_CHANGED') return '阅读位置已变化，请重新选择书源';
    if (code === 'MANGA_SWITCH_SOURCE_CHANGED') return '目标书源已更新，请重新选择书源';
    if (['MANGA_SWITCH_SELECTED_CHAPTER_INVALID', 'MANGA_SWITCH_CATALOG_CHANGED', 'MANGA_SWITCH_LANDING_INVALID'].includes(code))
      return '目标章节或位置已变化，请重新选择章节';
    return code.startsWith('MANGA_') ? '漫画换源失败，请重试' : code;
  }

  private isMangaSourceSwitchSelectionCurrent(selection: MangaSourceSwitchSelection): boolean {
    return this.selectionVisible && this.selection === selection &&
      selection.current() && this.ports.scene().book?.sourceId === selection.original.sourceId &&
      this.ports.scene().book?.bookId === selection.original.bookId;
  }

  directoryOpening(selection: MangaSourceSwitchSelection): () => boolean {
    return (): boolean => this.isMangaSourceSwitchSelectionCurrent(selection);
  }

  directorySelectionBusy(selection: MangaSourceSwitchSelection): boolean {
    return this.isMangaSourceSwitchSelectionCurrent(selection) && this.selectionBusy;
  }

  directorySelection(selection: MangaSourceSwitchSelection):
    (chapterIndex: number, chapterOffsetScalar?: number, positionScope?: RemoteReadingPositionScope,
      directoryTargetProof?: ReaderDirectoryTargetProof) => void {
    // Bind to this exact target catalog owner, including legacy flat rows. A
    // late event from an old directory cannot select a new target's same index.
    return (chapterIndex: number, _chapterOffsetScalar?: number, _positionScope?: RemoteReadingPositionScope,
      directoryTargetProof?: ReaderDirectoryTargetProof): void => {
      if (!this.isMangaSourceSwitchSelectionCurrent(selection)) return;
      // A source change always starts at the chosen chapter's first image.
      void this.selectMangaSourceSwitchChapter(chapterIndex, directoryTargetProof);
    };
  }

  directoryBack(selection: MangaSourceSwitchSelection): () => void {
    return (): void => {
      if (this.selection === selection) this.cancelSelection();
    };
  }

  directoryTemporaryBack(selection: MangaSourceSwitchSelection): (handler: (() => boolean) | undefined, identity: string) => void {
    return (handler: (() => boolean) | undefined, identity: string): void => {
      if (handler === undefined) {
        const lease = this.selectionBack;
        if (lease?.selection === selection && lease.identity === identity) this.selectionBack = undefined;
      } else if (identity.length > 0 && this.isMangaSourceSwitchSelectionCurrent(selection)) {
        this.selectionBack = { selection, identity, handler };
      }
    };
  }

  backFromSelection(): void {
    const selection = this.selection;
    if (!this.selectionVisible || selection === undefined) return;
    const lease = this.selectionBack;
    if (lease?.selection === selection && this.isMangaSourceSwitchSelectionCurrent(selection) && lease.handler()) return;
    if (this.selection === selection) this.cancelSelection();
  }

  private clear(): void {
    this.selectionBack = undefined;
    this.selectionVisible = false;
    this.selectionBusy = false;
    this.selection = undefined;
  }

  retire(): void {
    this.preparationGeneration += 1;
    this.clear();
    this.savedCandidates = undefined;
    this.savedAllowCachedLatency = undefined;
    this.savedSkippedSources = undefined;
    this.ports.source().namedCandidate = undefined;
    this.failure = undefined;
  }

  cancelSelection(): void {
    const selection = this.selection;
    if (selection === undefined || selection.commitStarted) return;
    const current = selection.current();
    const candidates = this.savedCandidates ?? [selection.candidate];
    const allowCachedLatency = this.savedAllowCachedLatency;
    const skippedSources = this.savedSkippedSources;
    this.clear();
    // Cancel only this catalog choice, keeping the source picker and the
    // original reading context. A late first-image load no longer owns it.
    if (current) {
      this.ports.source().namedCandidate = undefined;
      const state: SourceSwitchCandidatesState = { kind: 'candidates', candidates, allowCachedLatency };
      if (skippedSources !== undefined) state.skippedSources = skippedSources;
      this.ports.source().state = state;
    }
  }

  private async selectMangaSourceSwitchChapter(chapterIndex: number, directoryTargetProof?: ReaderDirectoryTargetProof): Promise<void> {
    const selection = this.selection;
    const owner = this.ports.scene().owner;
    if (owner === undefined || selection === undefined || this.selectionBusy ||
      !this.isMangaSourceSwitchSelectionCurrent(selection)) return;
    this.selectionBusy = true;
    const current = (): boolean => this.isMangaSourceSwitchSelectionCurrent(selection);
    const qualifiedCurrent = (): boolean => {
      if (!current()) return false;
      try { selection.assertQualified(); return true; } catch (_) { return false; }
    };
    try {
      selection.assertQualified();
      const gateway = new MangaSourceSwitchGateway(owner);
      const proposal = await gateway.prepareSelected(selection.original.sourceId, selection.original.bookId,
        selection.target, chapterIndex, qualifiedCurrent, selection.expectedFrom, directoryTargetProof);
      if (!current()) return;
      selection.assertQualified();
      await this.commitMangaSourceSwitch(selection.original, selection.candidate, selection.target,
        proposal, current, selection);
    } catch (error) {
      if (current()) {
        let failure: Object = error;
        try { selection.assertQualified(); } catch (qualifiedError) { failure = qualifiedError; }
        this.presentMangaSourceSwitchAcquisitionFailure(selection.original,
          selection.candidate, this.failureMessage(failure));
      }
    } finally {
      if (this.selection === selection) {
        this.selectionBusy = false;
        if (!selection.current()) this.clear();
      }
    }
  }

  private async commitMangaSourceSwitch(original: ReadingBookDetail, candidate: SourceSwitchCandidate,
    target: RemoteReadingSession, proposal: MangaSwitchProposal, current: () => boolean,
    selection?: MangaSourceSwitchSelection, assertQualified?: () => void): Promise<void> {
    if (!current()) return;
    const qualify = selection?.assertQualified ?? assertQualified;
    qualify?.();
    const qualifiedCurrent = (): boolean => {
      if (!current()) return false;
      try { qualify?.(); return true; } catch (_) { return false; }
    };
    const host = this.ports.sourceHost();
    if (host === undefined) throw new Error('MANGA_SESSION_CANCELLED');
    if (!this.ports.scene().inBookshelf) {
      // Preparation already validated the explicitly selected first image.
      // Transfer a one-entry chapter-start intent. Progress is saved only by
      // the reader after actual visibility, never speculatively in this switch.
      await this.performMangaPreviewSourceSwitch(candidate, target, proposal.firstImage.chapterIndex, host, qualifiedCurrent);
      return;
    }
    const chapterIndex = proposal.firstImage.chapterIndex;
    // Candidate or explicit target chapter selection supplies the intent. Core
    // verifies first-image evidence and both progress CAS tokens atomically.
    if (selection !== undefined) selection.commitStarted = true;
    const commitGeneration = this.ports.scene().navigation;
    this.commitGeneration = commitGeneration;
    let confirmed = false;
    try {
      await host.commitMangaSwitch(proposal, qualifiedCurrent);
      confirmed = true;
      this.ports.refreshShelf();
      if (!current()) return;
      const committed = await host.readMangaShelf(candidate.sourceId, candidate.bookUrl, current);
      if (!current()) return;
      if (committed?.contentKind !== 'manga') throw new Error('漫画换源已提交，书架状态需要重新读取');
      this.ports.committed(committed, target, chapterIndex);
      this.showChapterStart(target);
    } catch (error) {
      if (!confirmed && host.mangaWriteWasNotDispatched(error)) {
        let failure: Object = error;
        try { qualify?.(); } catch (qualifiedError) { failure = qualifiedError; }
        if (current()) this.presentMangaSourceSwitchAcquisitionFailure(original, candidate, this.failureMessage(failure));
        return;
      }
      this.ports.refreshShelf();
      if (current()) this.presentMangaSourceSwitchCommitRecovery(original, candidate, host, confirmed, error);
    } finally {
      if (this.commitGeneration === commitGeneration) {
        this.commitGeneration = -1;
      }
    }
  }

  private presentMangaSourceSwitchCommitRecovery(original: ReadingBookDetail, candidate: SourceSwitchCandidate,
    host: SourceSwitchHost, confirmed: boolean, error?: Object): void {
    this.closePicker(host);
    this.failure = undefined; this.ports.source().failureMessage = '';
    const opening = this.ports.scene();
    const current = (): boolean => this.ownsOpening(opening) && this.ports.source().host() === host &&
      opening.book?.sourceId === original.sourceId && opening.book?.bookId === original.bookId;
    const target: RemoteReadingIdentity = { sourceId: candidate.sourceId, bookId: candidate.bookUrl };
    if (confirmed) {
      this.offerConfirmedMangaReadback(target, host, current);
      return;
    }
    const retryReceipt = error instanceof MangaSwitchRecoveryError ? error.reconcile : undefined;
    const reconcile = (): void => {
      if (!current()) return;
      const receipt = retryReceipt !== undefined ? retryReceipt() : host.reconcileMangaSwitch(original, target);
      void receipt.then((saved: boolean): void => {
        if (!current()) return;
        this.ports.refreshShelf();
        this.ports.savedRecovery(saved ? '漫画换源已确认，请从书架重新打开。' :
          '当前书籍与目标书源之间没有待核对的换源记录。', current);
      }).catch((failure: Error): void => {
        if (current()) this.ports.recovery(this.mangaRecoveryMessage(failure), '核对原操作', reconcile, current);
      });
    };
    this.ports.recovery(this.mangaRecoveryMessage(error), '核对原操作', reconcile, current);
  }

  private offerConfirmedMangaReadback(target: RemoteReadingIdentity, host: SourceSwitchHost, current: () => boolean): void {
    // The original commit already has a strict ACK. Recover the current shelf
    // projection through a read, and let a normal open restore its position.
    const retry = (): void => {
      if (!current()) return;
      void host.readMangaShelf(target.sourceId, target.bookId, current).then((book: ShelfBook | undefined): void => {
        if (!current()) return;
        this.ports.refreshShelf();
        this.ports.savedRecovery(book?.contentKind === 'manga' ? '漫画换源已保存，请从书架重新打开。' :
          '漫画换源已保存，当前书架中没有该目标漫画。', current);
      }).catch((): void => {
        if (current()) this.offerConfirmedMangaReadback(target, host, current);
      });
    };
    this.ports.recovery('漫画换源已保存，书架信息读取失败。', '刷新书架', retry, current);
  }

  private mangaRecoveryMessage(error?: Object): string {
    return error instanceof MangaSwitchRecoveryError ? error.message : '漫画换源结果暂无法核对，原操作已保留。';
  }

  private async performMangaPreviewSourceSwitch(candidate: SourceSwitchCandidate,
    session: RemoteReadingSession, chapterIndex: number, host: SourceSwitchHost, current: () => boolean): Promise<void> {
    const shelfSnapshot = await host.readPreviewShelf(session, current);
    if (!current()) throw new Error('MANGA_SESSION_CANCELLED');
    this.closePicker(host);
    this.failure = undefined;
    this.ports.preview(remoteReadingSeedForSession(session), candidate.sourceName ?? candidate.sourceId, session, shelfSnapshot);
    if (this.ports.entry().requestMangaPreviewBeginning(session, chapterIndex)) this.showChapterStart(session);
  }

  private closePicker(host?: SourceSwitchHost): void {
    this.clear(); host?.retire();
    this.savedCandidates = undefined;
    this.savedAllowCachedLatency = undefined;
    this.savedSkippedSources = undefined;
    const picker = this.ports.source();
    picker.namedCandidate = undefined;
    picker.visible = false; picker.state = { kind: 'discovering' };
  }

  private showChapterStart(session: RemoteReadingSession): void {
    const opening = this.ports.scene();
    if (!opening.reading || opening.book?.sourceId !== session.identity.sourceId || opening.book?.bookId !== session.identity.bookId) return;
    this.ports.chapterStartFeedback((): boolean => this.ownsOpening(opening) && this.ports.scene().reading);
  }

  canCancelPreparation(): boolean {
    return this.ports.source().state.kind === 'switching' && this.ports.scene().book?.contentKind === 'manga' &&
      this.commitGeneration !== this.ports.scene().navigation;
  }

  private presentMangaSourceSwitchAcquisitionFailure(book: ReadingBookDetail,
    candidate: SourceSwitchCandidate, message: string): void {
    if (this.ports.scene().book?.sourceId !== book.sourceId || this.ports.scene().book?.bookId !== book.bookId) return;
    if (book.contentKind === 'manga' && !this.ports.scene().reading) {
      // An unread detail must remain a detail on failed or cancelled target
      // preparation. Reuse the picker error/row action rather than starting
      // the old reader merely to display a source-switch failure.
      const candidates = this.savedCandidates ?? [candidate];
      const allowCachedLatency = this.savedAllowCachedLatency;
      const skippedSources = this.savedSkippedSources;
      this.clear();
      this.ports.source().host()?.retire();
      this.ports.source().namedCandidate = undefined;
      const state: SourceSwitchCandidatesState = {
        kind: 'candidates', candidates, allowCachedLatency, stopped: true, refreshError: message,
      };
      if (skippedSources !== undefined) state.skippedSources = skippedSources;
      this.ports.source().state = state;
      return;
    }
    this.closePicker(this.ports.source().host());
    this.ports.showReaderFailure();
    this.failure = { candidate, opening: this.ports.scene() };
    this.ports.source().failureMessage = message;
  }

  pick(candidate: SourceSwitchCandidate): void {
    const opening = this.ports.scene();
    const book = opening.book, owner = opening.owner;
    if (book === undefined || book.contentKind !== 'manga') return;
    const picker = this.ports.source();
    const state = picker.state;
    if (owner === undefined || !this.ownsOpening(opening) || !picker.visible ||
      state.kind !== 'candidates' || this.selectionVisible ||
      sourceSwitchCandidateKey(candidate.sourceId, candidate.bookUrl) === sourceSwitchCandidateKey(book.sourceId, book.bookId)) return;
    const canonical = state.candidates.find((value: SourceSwitchCandidate): boolean =>
      sourceSwitchCandidateKey(value.sourceId, value.bookUrl) === sourceSwitchCandidateKey(candidate.sourceId, candidate.bookUrl) &&
      value.sourceVersion === candidate.sourceVersion);
    if (canonical === undefined) return;
    candidate = canonical;
    this.savedCandidates = state.candidates;
    this.savedAllowCachedLatency = state.allowCachedLatency;
    this.savedSkippedSources = state.skippedSources === undefined ? undefined : state.skippedSources.slice();
    const query = this.ports.query();
    const preparation = ++this.preparationGeneration;
    this.ports.source().host()?.retire();
    this.ports.source().namedCandidate = candidate;
    this.ports.source().state = { kind: 'switching', targetSourceId: candidate.sourceId };
    const current = (): boolean => picker.visible && this.ownsOpening(opening) && this.preparationGeneration === preparation;
    void this.switchMangaSource(candidate, current, query);
  }

  retryFailure(): boolean {
    const failure = this.failure;
    if (failure === undefined || !this.ownsOpening(failure.opening) || this.ports.source().visible) return false;
    const candidate = failure.candidate;
    this.ports.source().visible = true;
    this.ports.source().state = { kind: 'candidates', candidates: [candidate] };
    this.pick(candidate);
    return true;
  }

  dismissFailure(): void {
    this.ports.source().failureMessage = '';
    this.failure = undefined;
  }

  close(): void {
    if (this.selectionVisible) { this.cancelSelection(); return; }
    if (!this.ports.source().visible ||
      (this.ports.source().state.kind === 'switching' && !this.canCancelPreparation())) return;
    this.preparationGeneration += 1;
    this.savedCandidates = undefined;
    this.savedAllowCachedLatency = undefined;
    this.savedSkippedSources = undefined;
    this.ports.source().namedCandidate = undefined;
    this.ports.source().host()?.retire();
    this.ports.source().hidePicker();
    this.ports.source().state = { kind: 'discovering' };
    this.ports.consumeFileOpen();
  }
}

export interface MangaSourceLoginScene {
  owner?: ReaderRuntimeOwner; sourceId?: string; navigation: number; mounting: number; readerIdentity: string;
  chapterRequest: number; foreground: boolean; route: string; sessionActive: boolean; contentKind: string;
  sourceSwitchVisible: boolean; candidateVisible: boolean;
}

export class MangaSourceLogin {
  private opening: boolean = false;

  openCurrent(read: () => MangaSourceLoginScene): Promise<void> {
    const opening = read(), owner = opening.owner, sourceId = opening.sourceId;
    if (owner === undefined || sourceId === undefined || !opening.foreground) {
      return Promise.reject(new Error('MANGA_SESSION_CANCELLED'));
    }
    // Keep the login session alive across temporary external-app backgrounding
    // (e.g. OAuth/SMS/2FA verification), cancelling only on real reading exit.
    return this.open(owner, sourceId, (): boolean => {
      const current = read();
      return current.owner === owner && current.sourceId === sourceId && current.navigation === opening.navigation &&
        current.mounting === opening.mounting && current.readerIdentity === opening.readerIdentity &&
        current.chapterRequest === opening.chapterRequest && current.route === 'reading' &&
        current.sessionActive && current.contentKind === 'manga' && !current.sourceSwitchVisible && !current.candidateVisible;
    });
  }

  async open(owner: ReaderRuntimeOwner, sourceId: string, current: () => boolean): Promise<void> {
    ensureMangaInput(current);
    if (this.opening) throw new Error('MANGA_LOGIN_IN_PROGRESS');
    this.opening = true;
    try {
      const gateway = new SourceGateway(owner);
      const source = (await gateway.loadSourcesForIds([sourceId], current)).find(item => item.sourceId === sourceId);
      ensureMangaInput(current);
      if (source?.enabled !== true) throw new Error('MANGA_SOURCE_LOGIN_UNAVAILABLE');
      const inspection = await gateway.inspectLogin(sourceId, current);
      ensureMangaInput(current);
      if (inspection.mode === 'form') throw new Error('MANGA_SOURCE_LOGIN_FORM_REQUIRED');
      const inspectedUrl = inspection.loginUrl?.trim() ?? '';
      const url = inspectedUrl.length > 0 ? inspectedUrl : source.loginUrl;
      if (inspection.mode !== 'webview' || url === undefined || url.trim().length === 0) throw new Error('MANGA_SOURCE_LOGIN_UNAVAILABLE');
      await owner.sourceHost.openSourceLogin(sourceId, url, source.name, current, async (): Promise<boolean> =>
        (await gateway.clearSourceCheckReports([sourceId], current)).supported);
      ensureMangaInput(current);
    } finally { this.opening = false; }
  }
}

function ensureMangaInput(current: () => boolean): void { if (!current()) throw new Error('MANGA_SESSION_CANCELLED'); }

interface MangaBookIdentity { sourceId: string; bookId: string; }
export interface MangaPositionCandidate extends MangaBookIdentity { contentKind?: string; }
export interface MangaPositionScene {
  owner?: ReaderRuntimeRequestPort; mounting: number; navigation: number; route: ReaderRoute; shelfGeneration: number;
  shelfBooks: MangaBookIdentity[]; continueReading?: MangaPositionCandidate; detail?: MangaPositionCandidate; covered: boolean;
}
interface MangaPositionWork { key: string; current: () => boolean; run: () => Promise<boolean>; }

export class MangaPositionHydrator {
  private signature: string = '';
  private generation: number = 0;
  private workers: number = 0;
  private queue: MangaPositionWork[] = [];
  private readonly admitted: Set<string> = new Set<string>();
  retire(): void { this.generation++; this.signature = ''; this.queue = []; this.admitted.clear(); }

  hydrateVisible(books: MangaPositionCandidate[], scene: () => MangaPositionScene, project: () => void): void {
    const opening = scene(), owner = opening.owner;
    if (owner === undefined || opening.covered || !['bookshelf', 'detail', 'directory'].includes(opening.route)) return;
    const candidates = books.filter(book => book.contentKind === 'manga').slice(0, 24);
    const signature = JSON.stringify([opening.mounting, opening.navigation, opening.shelfGeneration, opening.route,
      opening.detail?.sourceId, opening.detail?.bookId, candidates.map(book => [book.sourceId, book.bookId])]);
    const revision = MangaBookPresentation.revision;
    MangaBookPresentation.useOwner(owner);
    if (signature !== this.signature || revision !== MangaBookPresentation.revision) { this.retire(); this.signature = signature; }
    const retained = opening.shelfBooks.slice(0, 144);
    for (const book of [opening.continueReading, opening.detail]) if (book?.contentKind === 'manga') retained.push(book);
    MangaBookPresentation.retainIdentities(retained);
    this.publish(revision); project();
    const generation = this.generation;
    const current = (): boolean => {
      const actual = scene();
      return generation === this.generation && owner === actual.owner && !actual.covered && opening.mounting === actual.mounting &&
        opening.navigation === actual.navigation && opening.shelfGeneration === actual.shelfGeneration && opening.route === actual.route &&
        opening.detail?.sourceId === actual.detail?.sourceId && opening.detail?.bookId === actual.detail?.bookId;
    };
    const gateway = new MangaSessionGateway(owner);
    for (const book of candidates) {
      const key = JSON.stringify([book.sourceId, book.bookId]);
      if (this.admitted.has(key)) continue;
      this.admitted.add(key);
      const run = async (): Promise<boolean> => {
        this.publish(this.begin(book));
        try {
          const entry = await gateway.entry(book.sourceId, book.bookId, undefined, current);
          if (!current()) return false;
          const before = MangaBookPresentation.revision;
          if (!MangaBookPresentation.admitEntry(book.sourceId, book.bookId, entry)) {
            const progress = await gateway.progress(book.sourceId, book.bookId, current);
            if (!current()) return false;
            MangaBookPresentation.admitProgress(book.sourceId, book.bookId, progress);
          }
          const outcome = MangaBookPresentation.outcome(book.sourceId, book.bookId);
          if (outcome !== 'confirmed-position' && outcome !== 'confirmed-none') throw new Error('MANGA_POSITION_UNCONFIRMED');
          this.publish(before); project();
          return true;
        } catch (_) {
          if (current()) {
            const before = MangaBookPresentation.revision;
            MangaBookPresentation.hydrationFailed(book.sourceId, book.bookId);
            this.publish(before);
          }
          return false;
        }
      };
      this.queue.push({ key, current, run });
    }
    this.pump();
  }

  private begin(book: MangaBookIdentity): number {
    const before = MangaBookPresentation.revision;
    MangaBookPresentation.beginHydration(book.sourceId, book.bookId);
    return before;
  }
  private publish(before: number): void {
    if (before === MangaBookPresentation.revision) return;
    publishMangaPresentationRevision();
  }
  private pump(): void {
    while (this.workers < 2 && this.queue.length > 0) {
      const work = this.queue.shift();
      if (work === undefined || !work.current()) continue;
      this.workers++;
      void work.run().then(confirmed => {
        if (!confirmed && work.current()) this.admitted.delete(work.key);
      }).finally((): void => { this.workers--; this.pump(); });
    }
  }
}

export function publishMangaPresentationRevision(): void {
  try { AppStorage.setOrCreate('readerMangaPresentationRevision', MangaBookPresentation.revision); }
  catch (_) { /* Optional UI publication cannot change the saved position. */ }
}
