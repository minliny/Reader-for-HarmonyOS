import { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import hilog from '@ohos.hilog';
import { ReaderCoreGateway, type ShelfBook } from '../../../app/ReaderCoreGateway';
import type { JsonObject } from '@reader/core-harmony';
import type { BookAcquisitionCandidate, RemoteReadingEntryInput } from '../../../common/reading/ReadingFlowTypes';
export type { RemoteReadingEntryInput } from '../../../common/reading/ReadingFlowTypes';
import { errorMessageOf } from '../../../common/ErrorMessage';
import { BookshelfFlowGateway } from '../../../app/services/BookshelfFlowService';
import { bookshelfSourceDisplayName, bookshelfSourceNameNeedsLookup } from '../../../common/BookshelfSourceNameProjection';
import { SourceGateway } from '../../../app/services/SourceService';
import { LocalReadingFlowGateway, LOCAL_SOURCE_ID, type LocalReadingTocEntry } from './LocalReadingFlowGateway';
import { LocalBookImportGateway } from '../../../app/services/LocalBookImportService';
import { RemoteReadingFlowGateway, RemoteChapterCacheRefreshError, type RemoteReadingBookSeed, type RemoteReadingSession } from './RemoteReadingFlowGateway';
import { isLocalBookUnmaterializedError, remoteReadingFailureKindOf, verdictForFailureKind, type RemoteContentVerdict } from './RemoteContentAdmission';
import { sameRemoteSessionEvidence, copyRemoteReadingSession, preparedRemoteChapterMatches,
  preparedRemoteChapterPositionMatches, withPreparedRemoteChapter } from './RemoteReadingEvidence';
import { captureRemotePositionContext, type RemoteReadingPositionContext } from '../../../common/reading/RemoteReadingPositionMigration';
import { ReadingOfflineGateway } from './ReadingOfflineGateway';
import { ReaderDirectoryHost, type ReaderDirectoryOperation } from './ReaderDirectoryHost';
import { BookmarkOperationIntentStore } from './ReadingOperationIntents';
import { ReadingPrefetchHost } from './ReadingPrefetchHost';
import { remoteReadingEntryKind, remoteReadingSeedForSession, type ReadingBookDetail } from '../../../common/reading/ReadingBookDetail';
import type { ReadingEntrySeed } from './ReadingEntryPreparation';
import { MangaAdmissionGateway } from '../../../app/services/MangaAdmissionService';
import { MangaBookPresentation } from '../../../common/MangaBookPresentation';
import { bookCoverDisplayUrl } from '../../../app/library/BookCoverDisplay';
import { registerReaderSourceActionHandler } from '../../../ui/feedback/ReaderTransientFeedback';

/** Read-only, exact-identity Core projection. No source/network acquisition. */
export interface BookAcquisitionDetailFacts {
  schemaVersion?: number;
  sourceVersion?: string;
  catalogVersion?: string;
  contextVersion?: string;
  catalogAt?: number;
  verificationCurrent?: boolean;
  stale?: boolean;
}

export interface BookAcquisitionDetailProjection {
  origin: string;
  bookUrl: string;
  name?: string;
  author?: string;
  intro?: string;
  coverUrl?: string;
  kind?: string;
  latestChapterTitle?: string;
  acquisition?: BookAcquisitionDetailFacts;
}

function record(value: unknown, field: string): JsonObject {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`Invalid cached book ${field}`);
  }
  return value as JsonObject;
}

function text(row: JsonObject, field: string): string | undefined {
  const value = row[field];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') throw new Error(`Invalid cached book ${field}`);
  return value;
}

function count(row: JsonObject, field: string): number | undefined {
  const value = row[field];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 ||
    (field === 'schemaVersion' && !Number.isInteger(value))) throw new Error(`Invalid cached book ${field}`);
  return value;
}

function flag(row: JsonObject, field: string): boolean | undefined {
  const value = row[field];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'boolean') throw new Error(`Invalid cached book ${field}`);
  return value;
}

export interface ReadingEntrySnapshot {
  scopeId: number;
  sessionGeneration: number;
  book?: ReadingBookDetail;
  seed?: RemoteReadingBookSeed;
  toc: LocalReadingTocEntry[];
  session?: RemoteReadingSession;
  inBookshelf: boolean;
  loadingMessage: string;
  /** Catalog acquisition activity, independent of its user-visible wording. */
  catalogLoading?: boolean;
  verdict: RemoteContentVerdict;
  candidateAdmissionActive: boolean;
  candidateAdmissionFailed: boolean;
  backgroundError?: string;
}
export interface ReadingEntryMembership {
  generation: number | string;
  blocked: boolean;
  value: boolean;
}
/** Page/reader facts and effects only. None of these callbacks selects a
 * candidate, validates a body or executes an acquisition/projection. */
export interface ReadingEntryLease {
  isCurrent: () => boolean;
  projectionAllowed: () => boolean;
  currentDirectory: () => LocalReadingTocEntry[];
  offlineGeneration: () => number;
  membership: () => ReadingEntryMembership;
  changed: (snapshot: ReadingEntrySnapshot) => void;
  bookmarkAdmission?: (enabled: boolean) => void;
  bookmarkOperation?: (operation: ReaderDirectoryOperation) => void;
  cacheDecision: (error: RemoteChapterCacheRefreshError, current: () => boolean) => Promise<boolean>;
  notice: (title: string, message: string) => void;
  refreshShelf: () => void;
  diagnostic: (stage: string, message: string) => void;
}
export interface ReadingPreparationContext {
  isCurrent: () => boolean;
  foreground: () => boolean;
  shelfVisible: () => boolean;
  readingActive: () => boolean;
  settingsAvailable: () => boolean;
  revision: () => string | undefined;
  diagnostic: (message: string) => void;
}
export interface ReadingSharedShelfSeeds {
  runtime: ReaderRuntimeOwner;
  revision: string;
  seeds: Promise<ReadingEntrySeed[] | undefined>;
}
interface DetailProjectionIntent { scopeId: number; sessionGeneration: number; lease: ReadingEntryLease; }

/** One finite entry owner for catalog/body admission and optional freshness.
 * Core/coordinator retain canonical storage/acquisition; the mounted reader
 * and page retain navigation, physical lifecycle, native dialogs and layout. */
export class ReadingEntryHost {
  private static readonly hosts: WeakMap<ReaderRuntimeOwner, ReadingEntryHost> = new WeakMap();
  private static readonly activeHosts: Set<ReadingEntryHost> = new Set();
  private readonly runtime: ReaderRuntimeOwner;
  private lease: ReadingEntryLease | undefined;
  private state: ReadingEntrySnapshot = { scopeId: 0, sessionGeneration: 0, toc: [], inBookshelf: false,
    loadingMessage: '', catalogLoading: false, verdict: 'verifying', candidateAdmissionActive: false, candidateAdmissionFailed: false };
  private probeGeneration: number = 0;
  private readableRevision: number = -1;
  private projectionActive: DetailProjectionIntent | undefined;
  private projectionPending: DetailProjectionIntent | undefined;
  private preparationGeneration: number = 0;
  private membershipGeneration: number | string = 0;
  private mangaDisplayRefreshTask: Promise<void> | undefined;
  private mangaDisplayRefreshSession: RemoteReadingSession | undefined;
  private mangaDisplayRefreshedSession: RemoteReadingSession | undefined;
  /** Last detail admission input is retained only for an explicit, in-place
   * directory retry. It is cleared when the owner retires and is never used
   * as a background refresh trigger. */
  private lastRemoteInput: RemoteReadingEntryInput | undefined;
  private lastLocalSelection: ShelfBook | undefined;
  private displayCoverUrl: string | undefined;
  private sourceActionUnregister: (() => void) | undefined;
  private directoryProjectionStarted: boolean = false;

  constructor(runtime: ReaderRuntimeOwner = ReaderRuntimeOwner.current()) {
    this.runtime = runtime;
    this.sourceActionUnregister = registerReaderSourceActionHandler((action: string, sourceId: string | undefined): boolean =>
      this.handleSourceAction(action, sourceId));
  }
  static forRuntime(runtime: ReaderRuntimeOwner = ReaderRuntimeOwner.current()): ReadingEntryHost {
    if (!ReaderRuntimeOwner.isCurrent(runtime)) throw new Error('READING_ENTRY_OWNER_RETIRED');
    let host = ReadingEntryHost.hosts.get(runtime);
    if (host === undefined) {
      for (const previous of Array.from(ReadingEntryHost.activeHosts)) {
        previous.retire();
        ReadingEntryHost.activeHosts.delete(previous);
      }
      host = new ReadingEntryHost(runtime);
      ReadingEntryHost.hosts.set(runtime, host);
      ReadingEntryHost.activeHosts.add(host);
    }
    if (host.sourceActionUnregister === undefined) {
      const target = host;
      target.sourceActionUnregister = registerReaderSourceActionHandler(
        (action: string, sourceId: string | undefined): boolean => target.handleSourceAction(action, sourceId) === true);
    }
    return host;
  }
  owns(runtime: ReaderRuntimeOwner): boolean { return this.runtime === runtime; }
  snapshot(): ReadingEntrySnapshot { return { ...this.state }; }
  retire(retireShelfPreparation: boolean = true): void {
    this.sourceActionUnregister?.(); this.sourceActionUnregister = undefined;
    this.lease = undefined; this.state = { ...this.state, scopeId: this.state.scopeId + 1,
      candidateAdmissionActive: false, catalogLoading: false }; this.probeGeneration += 1;
    if (retireShelfPreparation) this.preparationGeneration += 1;
    this.projectionPending = undefined;
    this.mangaDisplayRefreshTask = undefined; this.mangaDisplayRefreshSession = undefined; this.mangaDisplayRefreshedSession = undefined;
    this.lastRemoteInput = undefined;
    this.lastLocalSelection = undefined;
    this.displayCoverUrl = undefined;
    this.directoryProjectionStarted = false;
  }

  private handleSourceAction(action: string, sourceId: string | undefined): boolean {
    if (!ReaderRuntimeOwner.isCurrent(this.runtime) || (action !== 'refreshTocUrl' && action !== 'reGetBook')) return false;
    const lease = this.lease, session = this.state.session, seed = this.lastRemoteInput?.seed;
    if (lease === undefined || session === undefined || seed === undefined ||
      (sourceId !== undefined && sourceId !== session.identity.sourceId) || !this.sameBook(session, seed)) return false;
    void this.refreshInBackground(seed, this.state.book?.sourceName ?? session.identity.sourceId,
      session, this.state.scopeId, lease);
    return true;
  }

  async openLocal(selection: ShelfBook, lease: ReadingEntryLease, resumeImmediately: boolean = false): Promise<void> {
    if (selection.sourceId !== LOCAL_SOURCE_ID) throw new Error('LOCAL_DETAIL_SOURCE_MISMATCH');
    this.lastLocalSelection = { ...selection };
    this.lastRemoteInput = undefined;
    const scope = this.begin(lease, { sourceId: selection.sourceId, sourceName: '本地书籍', bookId: selection.bookId,
      title: selection.title, author: selection.author, kind: selection.kind, coverUrl: selection.coverUrl,
      intro: selection.intro, lastChapter: selection.lastChapter, contentKind: selection.contentKind }, true, '正在读取本地目录…',
      undefined, undefined, [], undefined, !resumeImmediately);
    if (resumeImmediately) return;
    const current = this.current(scope, lease);
    let attemptedRematerialize = false;
    const attemptRematerialize = async (): Promise<boolean> => {
      if (attemptedRematerialize) return false;
      attemptedRematerialize = true;
      return new LocalBookImportGateway(this.runtime).rematerializeRetainedLocalBook(selection.bookId, selection.title);
    };
    const loadLocal = async (allowRematerialize: boolean): Promise<void> => {
      const shelf = await new ReaderCoreGateway(this.runtime).loadShelfBook(LOCAL_SOURCE_ID, selection.bookId, current)
        .catch((): undefined => undefined);
      if (!current()) return;
      if (shelf?.localOriginalMissing === true) {
        if (allowRematerialize && await attemptRematerialize()) {
          if (!current()) return;
          await loadLocal(false);
          return;
        }
        this.state = { ...this.state, loadingMessage: '待取得原书', catalogLoading: false, verdict: 'contentUnavailable' };
        this.publish(scope, lease);
        return;
      }
      const toc = await new LocalReadingFlowGateway(this.runtime).loadToc(selection.bookId);
      if (!current()) return;
      if (toc.entries.length === 0 && allowRematerialize && await attemptRematerialize()) {
        if (!current()) return;
        await loadLocal(false);
        return;
      }
      this.state = { ...this.state, toc: toc.entries, loadingMessage: '', catalogLoading: false, verdict: 'readable' };
      this.publish(scope, lease);
      await this.projectDirectory(scope);
    };
    try {
      await loadLocal(true);
    } catch (error) {
      if (!current()) return;
      const msg = errorMessageOf(error);
      if (isLocalBookUnmaterializedError(error)) {
        try {
          if (await attemptRematerialize()) {
            if (!current()) return;
            await loadLocal(false);
            return;
          }
        } catch (retryError) {
          if (!current()) return;
          this.diagnostic(lease, 'local-detail', retryError);
        }
        if (!current()) return;
        this.state = {
          ...this.state,
          toc: [],
          loadingMessage: LocalBookImportGateway.rematerializeFailureMessage(selection.bookId),
          catalogLoading: false,
          verdict: 'contentUnavailable',
        };
        this.publish(scope, lease);
        this.diagnostic(lease, 'local-detail', error);
        return;
      }
      this.state = { ...this.state, toc: [], loadingMessage: msg, catalogLoading: false, verdict: 'contentUnavailable' };
      this.publish(scope, lease);
      this.diagnostic(lease, 'local-detail', error);
    }
  }

  async openRemote(input: RemoteReadingEntryInput, lease: ReadingEntryLease): Promise<void> {
    this.lastRemoteInput = { ...input,
      seed: { ...input.seed },
      fallbackSeeds: input.fallbackSeeds?.map((seed): RemoteReadingBookSeed => ({ ...seed })),
      fallbackSourceNames: input.fallbackSourceNames?.slice(),
      candidates: input.candidates?.map((candidate): BookAcquisitionCandidate => ({ ...candidate, seed: { ...candidate.seed } })) };
    this.lastLocalSelection = undefined;
    const untypedShelf = input.shelfSnapshot !== undefined && input.shelfSnapshot.contentKind === undefined;
    const declared: RemoteReadingBookSeed = { ...input.seed,
      contentKind: untypedShelf ? undefined : remoteReadingEntryKind(input.seed, input.shelfSnapshot, input.validatedSession) };
    let seed: RemoteReadingBookSeed = { ...declared,
      contentKind: untypedShelf ? undefined : this.runtime.bookAcquisitions().presentationContentKind?.(declared) ?? declared.contentKind };
    if (seed.contentKind === 'audio') {
      if (this.runtimeCurrent() && lease.isCurrent()) lease.notice('暂不支持此类阅读', '当前版本未接入此类阅读器，书籍和已下载内容仍保留。');
      return;
    }
    const retained = !untypedShelf && input.shelfSnapshot !== undefined && this.sameBook(input.retainedSession, seed) &&
      (input.retainedSession?.contentKind ?? 'text') === (seed.contentKind ?? 'text') ? input.retainedSession : undefined;
    const scope = this.begin(lease, this.detail(seed, input.sourceName), input.shelfSnapshot !== undefined,
      input.shelfSnapshot === undefined ? '正在获取在线目录…' : '正在读取本地目录…', seed, retained, [], input.displayCoverUrl);
    const current = this.current(scope, lease);
    if (input.resumeImmediately && !untypedShelf) {
      // The Host owns the intent for every resume entry, including committed
      // source and download paths. An offline probe must never authorize work.
      if (input.shelfSnapshot !== undefined && this.runtime.mangaOfflineProbeFor?.(seed.sourceId, seed.bookId) !== true) {
        setTimeout((): void => {
          if (this.runtimeCurrent() && current()) {
            this.runtime.noteReadingPreparationIntent(seed.sourceId, seed.bookId);
          }
        }, 0);
      }
      if (this.sameBook(input.validatedSession, seed) &&
        (input.validatedSession?.contentKind ?? 'text') === (seed.contentKind ?? 'text') &&
        this.runtime.bookAcquisitions().hasCurrentCatalogProjection(input.validatedSession!)) {
        this.install(input.validatedSession); this.state = { ...this.state, toc: this.catalog(input.validatedSession!), catalogLoading: false };
        this.publish(scope, lease);
      }
      return;
    }
    const admissionStartedAt = Date.now();
    let admissionMeasured = false;
    ReadingPrefetchHost.forRuntime(this.runtime).noteCatalogRefresh(seed, input.shelfSnapshot?.lastCheckAt);
    const seeds: RemoteReadingBookSeed[] = [seed, ...(input.fallbackSeeds ?? [])];
    const names: string[] = [input.sourceName, ...(input.fallbackSourceNames ?? [])];
    const candidates = seeds.map((candidate): BookAcquisitionCandidate => input.candidates?.find(row =>
      row.seed.sourceId === candidate.sourceId && row.seed.bookId === candidate.bookId) ??
      { seed: candidate, catalogReady: false, failed: false });
    let shelf = input.shelfSnapshot, group = false;
    const coordinator = this.runtime.bookAcquisitions();
    try {
      if (untypedShelf || (input.fromSearch && shelf === undefined)) {
        const membership = lease.membership();
        shelf = await new ReaderCoreGateway(this.runtime).loadShelfBook(seed.sourceId, seed.bookId, current);
        if (!current()) return;
        if (!untypedShelf) this.reconcileMembership(shelf !== undefined, membership, scope, lease);
        if ((untypedShelf || shelf !== undefined) && shelf?.contentKind === undefined)
          throw new Error('书籍类型尚未确认，请重试读取书架信息。');
        if (shelf !== undefined) {
          seed = { ...seed, contentKind: shelf.contentKind, kind: shelf.kind ?? seed.kind };
          seeds[0] = seed;
          this.lastRemoteInput = { ...this.lastRemoteInput!, seed, shelfSnapshot: shelf };
          this.state = { ...this.state, seed, book: this.displayDetail(this.detail(seed, input.sourceName), true) };
          this.publish(scope, lease);
          if (seed.contentKind === 'audio') throw new Error('暂不支持此类阅读');
        }
      }
      if (!current()) return;
      const membership = lease.membership();
      group = shelf === undefined && input.fromSearch === true && input.sourceSwitchPending !== true &&
        !membership.blocked && !membership.value;
      this.state = { ...this.state, candidateAdmissionActive: group || input.retainAdmissionThroughProbe === true };
      this.publish(scope, lease);
      const choiceGeneration = lease.membership().generation;
      const admissionCurrent = (): boolean => current() && (!group || choiceGeneration === lease.membership().generation);
      const supplied = input.validatedSession?.contentKind !== 'manga' && this.sameBook(input.validatedSession, seed) &&
        (input.validatedSession?.contentKind ?? 'text') === (seed.contentKind ?? 'text') &&
        coordinator.hasCurrentCatalogProjection(input.validatedSession!) && preparedRemoteChapterMatches(
        input.validatedSession?.preparedChapter, input.validatedSession!, undefined, coordinator.readingProjectionRevision());
      const admission = supplied ? { session: input.validatedSession!, backgroundRefresh: undefined } : group ?
        await coordinator.acquireCandidateGroup(candidates, { isCurrent: admissionCurrent, requireReadable: true,
          onCatalog: (session): void => { if (admissionCurrent()) this.admitCatalog(session, seeds, names, scope, lease); } }) :
        await coordinator.acquireBookWithBackgroundRefresh(seed, { isCurrent: current });
      if (!admissionCurrent()) return;
      const session = admission.session;
      const index = seeds.findIndex(candidate => this.sameBook(session, candidate));
      if (index < 0 || (!group && index !== 0)) throw new Error('REMOTE_DETAIL_ADMISSION_IDENTITY_MISMATCH');
      this.admissionDiagnostic(scope, lease, session.identity, admissionStartedAt, session.acquisitionMode);
      admissionMeasured = true;
      const sourceName = names[index]?.trim() || session.identity.sourceId;
      const suppliedShelf = shelf?.sourceId === session.identity.sourceId && shelf.bookId === session.identity.bookId ? shelf :
        input.shelfBooks?.find(book => book.sourceId === session.identity.sourceId && book.bookId === session.identity.bookId);
      if (suppliedShelf?.contentKind !== undefined && suppliedShelf.contentKind !== (session.contentKind ?? 'text'))
        throw new Error('书籍类型与书架记录不一致，请重新打开书籍。');
      this.install(session);
      this.state = { ...this.state, seed: seeds[index], book: this.sessionDetail(session, sourceName, group),
        toc: this.catalog(session), inBookshelf: suppliedShelf !== undefined, loadingMessage: '', catalogLoading: false };
      this.publish(scope, lease);
      const probe = this.probe(scope);
      if (suppliedShelf === undefined) void this.readMembership(session, scope, lease);
      void this.resolveSourceName(session, scope, lease);
      void this.projectDirectory(scope);
      if (admission.backgroundRefresh !== undefined) void this.refreshInBackground(seeds[index], sourceName,
        session, scope, lease, admission.backgroundRefresh);
      if (input.retainAdmissionThroughProbe) {
        const index = await probe;
        if (current() && index === undefined) this.state = { ...this.state, candidateAdmissionFailed: true };
      }
    } catch (error) {
      if (!current()) return;
      this.state = { ...this.state, catalogLoading: false };
      if (error instanceof RemoteChapterCacheRefreshError) { await this.refreshCachedChapter(error, scope, lease, current); return; }
      if (!admissionMeasured) this.admissionDiagnostic(scope, lease, seed, admissionStartedAt);
      const catalogAvailable = group && this.state.session !== undefined && this.state.toc.length > 0;
      if (!catalogAvailable) {
        const previous = this.state.book;
        const retainCover = previous !== undefined && (previous.contentKind ?? 'text') === (seed.contentKind ?? 'text') &&
          (group || previous.sourceId === seed.sourceId && previous.bookId === seed.bookId);
        this.install(undefined); this.state = { ...this.state,
          book: this.displayDetail(this.detail(seed, input.sourceName), retainCover), toc: [] };
      }
      this.state = { ...this.state, loadingMessage: errorMessageOf(error), verdict: verdictForFailureKind(remoteReadingFailureKindOf(error)),
        candidateAdmissionFailed: group || input.retainAdmissionThroughProbe === true };
      this.publish(scope, lease); this.diagnostic(lease, 'remote-detail', error);
    } finally {
      if (current()) { this.state = { ...this.state, candidateAdmissionActive: false, catalogLoading: false }; this.publish(scope, lease); }
    }
  }

  /** Re-run the current detail catalog admission in place. The page keeps its
   * route and identity; this only replaces the failed/empty catalog state and
   * publishes through the existing lease generation checks. */
  async retryCatalog(): Promise<void> {
    const lease = this.lease;
    if (lease === undefined || !this.current(this.state.scopeId, lease)()) return;
    if (this.lastLocalSelection !== undefined) {
      await this.openLocal({ ...this.lastLocalSelection }, lease, false);
      return;
    }
    const input = this.lastRemoteInput;
    if (input === undefined) return;
    await this.openRemote({ ...input, resumeImmediately: false, validatedSession: undefined, retainedSession: undefined,
      candidates: input.candidates?.map((candidate): BookAcquisitionCandidate => ({ ...candidate, failed: false })) }, lease);
  }

  /** A real reader/source-switch admission replaces only this presentation
   * lease. It does not run a detail acquisition or reconstruct the reader. */
  bindReader(book: ReadingBookDetail, session: RemoteReadingSession | undefined, toc: LocalReadingTocEntry[],
    inBookshelf: boolean, lease: ReadingEntryLease): void {
    if (session !== undefined && !this.sameBook(session, book)) throw new Error('READING_ENTRY_SESSION_IDENTITY_MISMATCH');
    const seed: RemoteReadingBookSeed | undefined = session !== undefined ? remoteReadingSeedForSession(session) :
      (book.sourceId !== LOCAL_SOURCE_ID ? { sourceId: book.sourceId, bookId: book.bookId,
        detailUrl: book.sourcePageUrl ?? book.bookId, title: book.title, author: book.author,
        authorIdentity: book.authorIdentity, kind: book.kind, contentKind: book.contentKind,
        coverUrl: book.coverUrl, intro: book.intro, lastChapter: book.lastChapter, sourceVersion: book.sourceVersion } : undefined);
    const scope = this.begin(lease, book, inBookshelf, '', seed, session, toc, undefined, false);
    const runtimeCurrent = (): boolean => ReaderRuntimeOwner.isCurrent(this.runtime);
    const directory = ReaderDirectoryHost.forRuntime(this.runtime, runtimeCurrent, undefined,
      new BookmarkOperationIntentStore(this.runtime, runtimeCurrent));
    if (this.current(scope, lease)()) lease.bookmarkAdmission?.(directory?.bookmarkWriteEnabled() ?? false);
  }

  /** Read-only display anchor for a standalone text directory. Canonical
   * progress decoding stays in the gateways; this never prepares or saves. */
  async loadDirectoryChapterIndex(sourceId: string, bookId: string, isCurrent: () => boolean): Promise<number | undefined> {
    const lease = this.lease, scope = this.state.scopeId;
    if (lease === undefined) return undefined;
    const owns = this.current(scope, lease);
    const current = (): boolean => owns() && isCurrent() && this.state.book?.sourceId === sourceId &&
      this.state.book?.bookId === bookId && (this.state.book.contentKind === undefined || this.state.book.contentKind === 'text');
    if (!current()) return undefined;
    const state = sourceId === LOCAL_SOURCE_ID ? await new LocalReadingFlowGateway(this.runtime).loadProgress(bookId, current) :
      await new RemoteReadingFlowGateway(this.runtime).loadProgress({ sourceId, bookId }, current);
    return current() ? (state.kind === 'restored' ? state.progress.chapterIndex : -1) : undefined;
  }

  acceptSession(session: RemoteReadingSession | undefined, readableRevision?: number,
    projection?: BookAcquisitionDetailProjection): void {
    const lease = this.lease, scope = this.state.scopeId;
    if (lease === undefined || !this.current(scope, lease)()) return;
    if (session !== undefined && this.state.book !== undefined && !this.sameBook(session, this.state.book)) return;
    this.install(session, readableRevision, projection); this.publish(scope, lease);
  }

  /** Existing reader session-ready event owns catalog/book projection here;
   * the page only publishes its physical chapter/ready milestones. */
  readerSessionReady(session: RemoteReadingSession, refreshDirectoryDisplay: boolean = false): boolean {
    const lease = this.lease, scope = this.state.scopeId, book = this.state.book;
    if (lease === undefined || book === undefined || !this.current(scope, lease)() || !this.sameBook(session, book)) return false;
    const previous = this.state.toc;
    this.install(session);
    const toc = session.contentKind === 'manga' ? this.mangaDirectoryProjection(session, previous) : this.catalog(session);
    this.state = { ...this.state, book: this.sessionDetail(session, book.sourceName), toc, loadingMessage: '', catalogLoading: false };
    this.publish(scope, lease);
    if (session.contentKind === 'manga') void this.refreshMangaDirectoryDisplay(refreshDirectoryDisplay, false);
    return true;
  }

  /** One directory-only request for this owner. Prepared-pixel reuse and
   * explicit directory opening join the same task; page turns do not call it. */
  refreshMangaDirectoryDisplay(forceRead: boolean = false, allowCatalogNetwork: boolean = true): Promise<void> {
    const lease = this.lease, scope = this.state.scopeId, session = this.state.session;
    if (lease === undefined || session?.contentKind !== 'manga' || !this.current(scope, lease)()) return Promise.resolve();
    if (this.mangaDisplayRefreshSession === session && this.mangaDisplayRefreshTask !== undefined) return this.mangaDisplayRefreshTask;
    if (!forceRead && this.mangaDisplayRefreshedSession === session) return Promise.resolve();
    const generation = this.state.sessionGeneration;
    const current = (): boolean => this.current(scope, lease)() && generation === this.state.sessionGeneration && this.state.session === session;
    const allowNetwork = allowCatalogNetwork && session.acquisitionMode !== 'offline' &&
      this.runtime.mangaOfflineProbeFor?.(session.identity.sourceId, session.identity.bookId) !== true;
    this.mangaDisplayRefreshSession = session;
    const task: Promise<void> = new RemoteReadingFlowGateway(this.runtime).refreshMangaDirectoryDisplaySession(session, current, allowNetwork)
      .then((refreshed: RemoteReadingSession): void => {
        if (!current()) return;
        const previous = lease.currentDirectory();
        this.install(refreshed);
        const toc = this.mangaDirectoryProjection(refreshed, previous);
        this.state = { ...this.state, toc };
        this.mangaDisplayRefreshedSession = this.state.session;
        this.publish(scope, lease);
      }).catch((error: Error): void => {
        if (current()) {
          this.mangaDisplayRefreshedSession = session;
          this.diagnostic(lease, 'manga-directory-display', error);
        }
      }).finally((): void => {
        if (this.mangaDisplayRefreshTask === task) {
          this.mangaDisplayRefreshTask = undefined; this.mangaDisplayRefreshSession = undefined;
        }
      });
    this.mangaDisplayRefreshTask = task;
    return task;
  }
  /** Captured by the real reader-ready boundary; a later invocation cannot
   * borrow a replacement reader/session. No native work before invocation. */
  deferredDirectoryProjection(): (() => void) | undefined {
    const lease = this.lease, scope = this.state.scopeId, generation = this.state.sessionGeneration;
    if (lease === undefined || this.directoryProjectionStarted || !this.current(scope, lease)()) return undefined;
    return (): void => { if (this.current(scope, lease)() && generation === this.state.sessionGeneration && !this.directoryProjectionStarted) void this.projectDirectory(scope); };
  }

  async probe(scope: number, preferredChapterIndex?: number, positionContext?: RemoteReadingPositionContext): Promise<number | undefined> {
    const lease = this.lease, session = this.state.session;
    if (lease === undefined || session === undefined) return undefined;
    const current = this.current(scope, lease);
    if (!current()) return undefined;
    positionContext = captureRemotePositionContext(positionContext);
    const generation = ++this.probeGeneration, coordinator = this.runtime.bookAcquisitions();
    const revision = coordinator.readingProjectionRevision();
    const ownerCurrent = (): boolean => current() && generation === this.probeGeneration && (this.state.session?.contentKind ?? 'text') === (session.contentKind ?? 'text') &&
      sameRemoteSessionEvidence(this.state.session, session);
    const probeCurrent = (): boolean => ownerCurrent() && revision === coordinator.readingProjectionRevision();
    if (session.contentKind === 'manga') {
      this.setVerdict('verifying', scope, lease);
      // First-image admission proves this exact leading chapter. Manga resume
      // is owned by MangaSessionGate, never a novel chapter/offset probe.
      const entry = session.entries.find(row => row.navigable !== false && row.url.trim().length > 0);
      if (entry === undefined || (preferredChapterIndex !== undefined && preferredChapterIndex !== entry.index)) {
        this.setVerdict('contentUnavailable', scope, lease); return undefined;
      }
      try {
        await new MangaAdmissionGateway(this.runtime).verify(session, probeCurrent);
        if (!probeCurrent()) return undefined;
        this.readableRevision = revision; this.setVerdict('readable', scope, lease);
        return entry.index;
      } catch (error) {
        if (probeCurrent()) this.setVerdict(verdictForFailureKind(remoteReadingFailureKindOf(error)), scope, lease);
        return undefined;
      }
    }
    const prepared = this.state.session?.preparedChapter;
    if (preparedRemoteChapterMatches(prepared, session, preferredChapterIndex, revision) &&
      preparedRemoteChapterPositionMatches(prepared, positionContext)) {
      this.setVerdict('readable', scope, lease); return prepared?.chapter.chapterIndex;
    }
    this.setVerdict('verifying', scope, lease);
    const entries = session.entries.filter(entry => entry.navigable !== false && entry.url.trim().length > 0);
    let start = 0, limit = Math.min(3, entries.length);
    if (preferredChapterIndex !== undefined) {
      start = entries.findIndex(entry => entry.index === preferredChapterIndex);
      if (start < 0) { this.setVerdict('contentUnavailable', scope, lease); return undefined; }
      limit = start + 1;
    }
    for (let attempt = start; attempt < limit; attempt += 1) {
      try {
        const chapter = await new RemoteReadingFlowGateway(this.runtime).loadChapter(session, entries[attempt].index, probeCurrent, false, positionContext);
        if (!probeCurrent()) return undefined;
        this.install(withPreparedRemoteChapter(this.state.session ?? session, chapter, revision, positionContext));
        this.setVerdict('readable', scope, lease); return entries[attempt].index;
      } catch (error) {
        if (!probeCurrent()) return undefined;
        if (error instanceof RemoteChapterCacheRefreshError) return this.refreshCachedChapter(error, scope, lease, ownerCurrent);
        const kind = remoteReadingFailureKindOf(error);
        if (preferredChapterIndex === undefined && kind === 'SOURCE_CONTENT_EMPTY' && attempt + 1 < limit) continue;
        this.setVerdict(verdictForFailureKind(kind), scope, lease); return undefined;
      }
    }
    if (probeCurrent()) this.setVerdict('contentUnavailable', scope, lease);
    return undefined;
  }

  /** Native first-frame TOC is a displayed DTO. Updating it neither starts
   * another acquisition nor changes the persistent reader's scope/session. */
  replaceDirectory(scope: number, entries: LocalReadingTocEntry[]): void {
    const lease = this.lease;
    if (lease === undefined || !this.current(scope, lease)()) return;
    const seen = new Set<number>();
    for (const entry of entries) {
      if (!Number.isSafeInteger(entry.index) || entry.index < 0 || seen.has(entry.index)) return;
      seen.add(entry.index);
    }
    this.state = { ...this.state, toc: entries }; this.publish(scope, lease);
  }

  async recoverCachedChapter(scope: number, error: RemoteChapterCacheRefreshError,
    admitted: () => boolean): Promise<number | undefined> {
    const lease = this.lease;
    if (lease === undefined) return undefined;
    return this.refreshCachedChapter(error, scope, lease, (): boolean => this.current(scope, lease)() && admitted());
  }

  async projectDirectory(scope: number): Promise<void> {
    const lease = this.lease, book = this.state.book, session = this.state.session;
    if (lease === undefined || book === undefined) return;
    this.directoryProjectionStarted = true;
    const generation = this.state.sessionGeneration, offline = lease.offlineGeneration();
    const current = (): boolean => this.current(scope, lease)() && generation === this.state.sessionGeneration &&
      offline === lease.offlineGeneration() && (session === undefined || sameRemoteSessionEvidence(this.state.session, session));
    if (!current()) return;
    // Cached remote reading can own a complete durable catalog without a
    // network-capable session. Only offline projection needs that session;
    // the shared canonical bookmark list is source-independent.
    if (book.sourceId === LOCAL_SOURCE_ID || session !== undefined) try {
      const initialDirectory = lease.currentDirectory();
      const initiallyEmpty = initialDirectory.length === 0;
      let entries = session === undefined ? await new LocalReadingFlowGateway(this.runtime).loadDownloadProjection(
        book.bookId, initialDirectory, current) :
        await new ReadingOfflineGateway(this.runtime).loadDirectoryProjection(session, current);
      if (!current()) return;
      // This read owns download facts. A same-session display refresh or
      // bookmark mutation may publish while it waits; keep those current facts.
      const latest = lease.currentDirectory();
      const downloads = new Map(entries.map(entry => [entry.index, entry.downloadState]));
      // Seed an unchanged empty opening once. A later catalog publication owns
      // its whole collection, including additions, removals and an empty result.
      const directory = initiallyEmpty && latest === initialDirectory && latest.length === 0 ? entries : latest;
      entries = directory.map(entry => {
        const downloadState = downloads.get(entry.index);
        return downloadState === undefined ? entry : { ...entry, downloadState };
      });
      this.state = { ...this.state, toc: entries }; this.publish(scope, lease);
    } catch (error) { if (current()) this.diagnostic(lease, 'directory-download', error); }
    if (!current()) return;
    const runtimeCurrent = (): boolean => ReaderRuntimeOwner.isCurrent(this.runtime);
    const directory = ReaderDirectoryHost.forRuntime(this.runtime, runtimeCurrent, undefined,
      new BookmarkOperationIntentStore(this.runtime, runtimeCurrent));
    if (directory === undefined) return;
    let reportedFailure: Error | undefined;
    try {
      await directory.load({ book, current, currentEntries: lease.currentDirectory,
        emitEntries: (entries): void => { if (current()) { this.state = { ...this.state, toc: entries }; this.publish(scope, lease); } },
        emitWriteAdmission: (enabled): void => { if (current()) lease.bookmarkAdmission?.(enabled); },
        emitOperation: (operation): void => { if (current()) lease.bookmarkOperation?.(operation); },
        failed: (error): void => {
          if (current()) { reportedFailure = error; this.diagnostic(lease, 'directory-bookmarks', error); }
        } });
    } catch (error) {
      // This optional projection is also launched by the first-page boundary.
      // Its already-delivered read failure cannot reject the readable chapter.
      if (!current()) return;
      if (error !== reportedFailure) throw error;
    }
  }

  private async readAcquisitionProjection(sourceId: string, bookId: string,
    isCurrent: () => boolean): Promise<BookAcquisitionDetailProjection | undefined> {
    if (!isCurrent()) return undefined;
    const result = await this.runtime.request('search-book.get', { origin: sourceId, bookUrl: bookId }, { canDispatch: isCurrent, canContinue: isCurrent });
    if (!isCurrent()) return undefined;
    const raw = result.data['book'];
    if (raw === undefined || raw === null) return undefined;
    const row = record(raw, 'row');
    // A missing legacy identity is insufficient evidence to replace an admitted
    // detail. Never borrow metadata or readable facts from a same-title row.
    if (row['origin'] !== sourceId || row['bookUrl'] !== bookId) throw new Error('Cached book identity mismatch');
    const projection: BookAcquisitionDetailProjection = { origin: sourceId, bookUrl: bookId,
      name: text(row, 'name'), author: text(row, 'author'), intro: text(row, 'intro'),
      coverUrl: text(row, 'coverUrl'), kind: text(row, 'kind'), latestChapterTitle: text(row, 'latestChapterTitle') };
    if (row['acquisition'] !== undefined && row['acquisition'] !== null) {
      const facts = record(row['acquisition'], 'acquisition');
      projection.acquisition = { schemaVersion: count(facts, 'schemaVersion'),
        sourceVersion: text(facts, 'sourceVersion'), catalogVersion: text(facts, 'catalogVersion'),
        contextVersion: text(facts, 'contextVersion'), catalogAt: count(facts, 'catalogAt'),
        verificationCurrent: flag(facts, 'verificationCurrent'), stale: flag(facts, 'stale') };
    }
    return projection;
  }

  /** Actual semantic detail projection queue; old intent finally never
   * releases or reacquires a new owner's operation. */
  async refreshProjection(): Promise<void> {
    const lease = this.lease;
    if (lease === undefined) return;
    const intent: DetailProjectionIntent = { scopeId: this.state.scopeId, sessionGeneration: this.state.sessionGeneration, lease };
    if (!this.projectionCurrent(intent)) return;
    if (this.projectionActive !== undefined) { this.projectionPending = intent; return; }
    this.projectionActive = intent;
    const current = (): boolean => this.projectionCurrent(intent);
    const book = this.state.book!;
    try {
      const revision = this.runtime.bookAcquisitions().readingProjectionRevision();
      const row = await this.readAcquisitionProjection(book.sourceId, book.bookId, current);
      if (!current() || row?.acquisition === undefined) return;
      if (revision !== this.runtime.bookAcquisitions().readingProjectionRevision()) { this.projectionPending ??= intent; return; }
      const facts = row.acquisition, previous = this.state.session;
      if (facts.stale === true) {
        if (previous !== undefined && preparedRemoteChapterMatches(previous.preparedChapter, previous, undefined, revision) &&
          (previous.acquisitionMode === 'offline' || previous.sourceVersion !== facts.sourceVersion)) return;
        const snapshot = await new ReaderCoreGateway(this.runtime).loadShelfBook(book.sourceId, book.bookId);
        if (!current()) return;
        await this.openRemote({ seed: { sourceId: book.sourceId, bookId: book.bookId, detailUrl: book.bookId,
          title: book.title, author: book.author, intro: book.intro, coverUrl: book.coverUrl, kind: book.kind, lastChapter: book.lastChapter, contentKind: book.contentKind },
          sourceName: book.sourceName, displayCoverUrl: book.displayCoverUrl, shelfSnapshot: snapshot, retainAdmissionThroughProbe: true }, lease);
        return;
      }
      // Cached metadata cannot change the content type admitted by this owner.
      const contentKind = book.contentKind;
      const detail: ReadingBookDetail = { ...book, title: row.name ?? book.title, author: row.author ?? book.author,
        intro: row.intro ?? book.intro, coverUrl: row.coverUrl ?? book.coverUrl, kind: row.kind ?? book.kind,
        lastChapter: row.latestChapterTitle ?? book.lastChapter, contentKind,
        mangaPosition: contentKind === 'manga' ? MangaBookPresentation.get(book.sourceId, book.bookId) : undefined };
      const metadataChanged = detail.title !== book.title || detail.author !== book.author || detail.intro !== book.intro ||
        detail.coverUrl !== book.coverUrl || detail.kind !== book.kind || detail.lastChapter !== book.lastChapter ||
        detail.mangaPosition !== book.mangaPosition;
      // Shelf-only acquisition events do not replace the displayed metadata,
      // session or directory when their admitted evidence is unchanged.
      this.state = { ...this.state, book: metadataChanged ? this.displayDetail(detail, true) : book };
      const wasReadable = this.state.verdict === 'readable';
      if (previous !== undefined && previous.catalogVersion !== undefined && previous.contextVersion !== undefined &&
        facts.catalogVersion === previous.catalogVersion && facts.contextVersion === previous.contextVersion && facts.sourceVersion === previous.sourceVersion) {
        const merged = metadataChanged ? copyRemoteReadingSession(previous) : previous;
        if (metadataChanged) { merged.book = this.remoteDetail(detail); merged.contentKind = detail.contentKind ?? previous.contentKind; }
        this.install(merged, wasReadable && facts.schemaVersion === 2 && facts.verificationCurrent === true ? revision : undefined, row);
        this.publish(intent.scopeId, lease);
        if (wasReadable && this.state.verdict === 'verifying') await this.probe(intent.scopeId);
        return;
      }
      if (typeof facts.catalogAt !== 'number') { this.publish(intent.scopeId, lease); return; }
      const session = await new RemoteReadingFlowGateway(this.runtime).openCachedCatalogSession({ sourceId: book.sourceId,
        bookId: book.bookId, detailUrl: book.bookId, title: detail.title, author: detail.author, sourceVersion: facts.sourceVersion, contentKind: detail.contentKind }, current, true);
      if (!current()) return;
      if (revision !== this.runtime.bookAcquisitions().readingProjectionRevision()) { this.projectionPending ??= intent; return; }
      const merged = copyRemoteReadingSession(session); merged.book = this.remoteDetail(detail);
      this.install(merged, wasReadable ? revision : undefined, row);
      this.state = { ...this.state, toc: this.catalog(merged), loadingMessage: '', catalogLoading: false }; this.publish(intent.scopeId, lease);
      void this.projectDirectory(intent.scopeId);
      if (this.state.verdict !== 'readable') await this.probe(intent.scopeId);
    } catch (error) { if (current()) this.backgroundFailure(intent.scopeId, lease, 'detail-projection', error); }
    finally {
      if (this.projectionActive === intent) {
        this.projectionActive = undefined; const pending = this.projectionPending; this.projectionPending = undefined;
        if (pending !== undefined && this.projectionCurrent(pending)) void this.refreshProjection();
      }
    }
  }

  preparePersisted(context: ReadingPreparationContext, shared?: ReadingSharedShelfSeeds): void {
    if (!this.runtimeCurrent() || !context.isCurrent()) return;
    this.runtime.setReadingPreparationContext(context.foreground(), !context.readingActive() && context.shelfVisible());
    const revision = context.revision(), generation = this.preparationGeneration;
    if (revision === undefined || revision.length === 0) return;
    const allowed = (): boolean => this.runtimeCurrent() && generation === this.preparationGeneration && context.isCurrent() &&
      context.shelfVisible() && !context.readingActive() && context.foreground() && context.settingsAvailable() && revision === context.revision();
    if (!allowed()) return;
    void this.runtime.readingEntryPreparations().preparePersistedShelf(revision, async (current): Promise<ReadingEntrySeed[] | undefined> => {
      if (shared !== undefined && shared.runtime === this.runtime && shared.revision === revision) {
        const seeds = await shared.seeds; if (!current()) return undefined; if (seeds !== undefined) return seeds;
      }
      const shelf = await new BookshelfFlowGateway(this.runtime, { readingState: 'all', sourceKind: 'all' }, true).loadAll(current);
      if (!current() || (shelf !== undefined && shelf.projectionRevision !== revision)) return undefined;
      return shelf?.books.filter(book => book.contentKind === undefined || book.contentKind === 'text').map(book =>
        ({ sourceId: book.sourceId, bookId: book.bookId, ...(book.contentKind === undefined ? {} : { contentKind: book.contentKind }) }));
    }, allowed).catch(error => { if (allowed()) { try { context.diagnostic(errorMessageOf(error)); } catch (_) { /* Best-effort diagnostic emission must not reject caller. */ } } });
  }
  preparationVisibilityChanged(context: ReadingPreparationContext, shared?: ReadingSharedShelfSeeds): void {
    if (!this.runtimeCurrent() || !context.isCurrent()) return;
    this.runtime.setReadingPreparationContext(context.foreground(), !context.readingActive() && context.shelfVisible());
    this.runtime.readingEntryPreparations().setPaused(!context.shelfVisible() || !context.foreground());
    this.preparePersisted(context, shared);
  }
  prepareVisible(books: ShelfBook[], context: ReadingPreparationContext, shared?: ReadingSharedShelfSeeds): void {
    if (!this.runtimeCurrent() || !context.isCurrent() || !context.shelfVisible() || context.readingActive() || !context.foreground()) return;
    const entries: ReadingEntrySeed[] = books.filter(book => book.contentKind === undefined || book.contentKind === 'text').map(book => book.sourceId === LOCAL_SOURCE_ID ?
      { sourceId: book.sourceId, bookId: book.bookId, bookKind: book.kind, contentKind: book.contentKind } :
      { sourceId: book.sourceId, bookId: book.bookId, bookKind: book.kind, contentKind: book.contentKind, remoteBookSeed: {
        sourceId: book.sourceId, bookId: book.bookId, detailUrl: book.bookId, title: book.title, author: book.author,
        coverUrl: book.coverUrl, intro: book.intro, lastChapter: book.lastChapter, contentKind: book.contentKind } });
    this.runtime.readingEntryPreparations().setVisibleBooks(entries); this.runtime.readingEntryPreparations().setPaused(false);
    this.preparePersisted(context, shared);
    void this.runtime.getAppearanceStore().load().catch((): void => {});
    void this.runtime.getReadingProgressJournal().all().catch((): void => {});
  }

  private begin(lease: ReadingEntryLease, book: ReadingBookDetail, inBookshelf: boolean, loadingMessage: string,
    seed?: RemoteReadingBookSeed, session?: RemoteReadingSession, toc: LocalReadingTocEntry[] = [], displayCoverUrl?: string,
    catalogLoading: boolean = true): number {
    if (!this.runtimeCurrent() || !lease.isCurrent()) throw new Error('READING_ENTRY_OWNER_RETIRED');
    this.runtime.readingEntryPreparations().setPaused(true);
    const previous = this.state.book;
    const sameDisplayIdentity = this.lease !== undefined && previous !== undefined && previous.sourceId === book.sourceId &&
      previous.bookId === book.bookId && (previous.contentKind ?? 'text') === (book.contentKind ?? 'text');
    const inheritedCover = sameDisplayIdentity ? bookCoverDisplayUrl(book.displayCoverUrl) ?? bookCoverDisplayUrl(previous?.displayCoverUrl) : undefined;
    this.displayCoverUrl = undefined;
    const displayedBook = this.displayDetail(book, false, bookCoverDisplayUrl(displayCoverUrl) ?? bookCoverDisplayUrl(book.coverUrl) ?? inheritedCover);
    const scope = this.state.scopeId + 1; this.lease = lease; this.probeGeneration += 1; this.projectionPending = undefined;
    this.directoryProjectionStarted = false;
    this.membershipGeneration = lease.membership().generation;
    this.mangaDisplayRefreshTask = undefined; this.mangaDisplayRefreshSession = undefined; this.mangaDisplayRefreshedSession = undefined;
    this.state = { scopeId: scope, sessionGeneration: this.state.sessionGeneration, book: displayedBook, seed, toc, inBookshelf,
      loadingMessage, catalogLoading, verdict: book.sourceId === LOCAL_SOURCE_ID && !catalogLoading ? 'readable' : 'verifying',
      candidateAdmissionActive: false, candidateAdmissionFailed: false };
    this.readableRevision = -1; this.install(session); this.runtime.bookAcquisitions().setPreparationVisible(false);
    this.publish(scope, lease); return scope;
  }
  private install(session: RemoteReadingSession | undefined, readableRevision?: number, projection?: BookAcquisitionDetailProjection): void {
    const previous = this.state.session, same = sameRemoteSessionEvidence(previous, session) && (previous?.contentKind ?? 'text') === (session?.contentKind ?? 'text');
    if (!same) { this.state = { ...this.state, sessionGeneration: this.state.sessionGeneration + 1 }; this.probeGeneration += 1; }
    if (session === undefined) { this.state = { ...this.state, session: undefined }; this.readableRevision = -1; return; }
    const revision = this.runtime.bookAcquisitions().readingProjectionRevision();
    const prepared = session.contentKind === 'manga' ? undefined : session.preparedChapter ?? (same ? previous?.preparedChapter : undefined);
    const valid = preparedRemoteChapterMatches(prepared, session, undefined, revision);
    let installed = session;
    if (prepared !== session.preparedChapter || (!valid && session.preparedChapter !== undefined)) {
      installed = copyRemoteReadingSession(session); installed.preparedChapter = valid ? prepared : undefined;
    }
    this.state = { ...this.state, session: installed };
    const facts = projection?.acquisition;
    const confirmed = session.contentKind !== 'manga' && readableRevision === revision && facts?.schemaVersion === 2 && facts.verificationCurrent === true && facts.stale !== true &&
      projection?.origin === session.identity.sourceId && projection.bookUrl === session.identity.bookId &&
      session.sourceVersion !== undefined && session.catalogVersion !== undefined && session.contextVersion !== undefined &&
      facts.sourceVersion === session.sourceVersion && facts.catalogVersion === session.catalogVersion && facts.contextVersion === session.contextVersion &&
      session.requiresContextRefresh !== true;
    if (valid || confirmed) { this.readableRevision = revision; this.state = { ...this.state, verdict: 'readable' }; }
    else if (!same || previous?.preparedChapter !== undefined || (this.readableRevision >= 0 && this.readableRevision !== revision)) {
      this.state = { ...this.state, verdict: 'verifying' };
    }
  }
  private async refreshCachedChapter(error: RemoteChapterCacheRefreshError, scope: number, lease: ReadingEntryLease,
    isCurrent: () => boolean): Promise<number | undefined> {
    if (!isCurrent()) return undefined;
    this.setVerdict('contentUnavailable', scope, lease);
    if (error.refreshPreserved) { this.notice(lease, '正文未更新', error.message); return undefined; }
    const sessionGeneration = this.state.sessionGeneration;
    const current = (): boolean => isCurrent() && this.current(scope, lease)() && sessionGeneration === this.state.sessionGeneration;
    let accepted = false;
    try { accepted = await lease.cacheDecision(error, current); } catch (_) { return undefined; }
    if (!accepted || !current()) return undefined;
    this.setVerdict('verifying', scope, lease);
    try {
      const coordinator = this.runtime.bookAcquisitions(), revision = coordinator.readingProjectionRevision();
      const chapter = await new RemoteReadingFlowGateway(this.runtime).loadChapter(error.session, error.chapterIndex,
        (): boolean => current() && coordinator.readingProjectionRevision() <= revision + 2, true, error.positionContext);
      if (!current()) return undefined;
      const completed = coordinator.readingProjectionRevision();
      if (completed !== revision + 2) throw new Error('正文配置已变化，请重新读取本章');
      this.install(withPreparedRemoteChapter(error.session, chapter, completed));
      this.state = { ...this.state, verdict: 'readable', loadingMessage: '', catalogLoading: false }; this.publish(scope, lease); return chapter.chapterIndex;
    } catch (failure) {
      if (current()) { this.setVerdict(verdictForFailureKind(remoteReadingFailureKindOf(failure)), scope, lease);
        this.notice(lease, '正文未更新', errorMessageOf(failure)); }
      return undefined;
    }
  }
  private admitCatalog(session: RemoteReadingSession, seeds: RemoteReadingBookSeed[], names: string[], scope: number, lease: ReadingEntryLease): void {
    const index = seeds.findIndex(seed => this.sameBook(session, seed)); if (index < 0) return;
    this.install(session); this.state = { ...this.state, seed: seeds[index], book: this.sessionDetail(session, names[index] || session.identity.sourceId, true),
      toc: this.catalog(session), loadingMessage: '', catalogLoading: false, verdict: 'verifying' }; this.publish(scope, lease);
  }
  private async refreshInBackground(seed: RemoteReadingBookSeed, name: string, cached: RemoteReadingSession,
    scope: number, lease: ReadingEntryLease, refresh?: Promise<RemoteReadingSession>): Promise<void> {
    let displayed = cached;
    const current = (): boolean => this.current(scope, lease)() && lease.projectionAllowed() && !lease.membership().blocked &&
      sameRemoteSessionEvidence(this.state.session, displayed);
    try {
      const refreshed = await (refresh ?? this.runtime.bookAcquisitions().acquireBook(seed, { forceRefresh: true, isCurrent: current }));
      if (!current() || !this.sameBook(refreshed, cached.identity)) return;
      const changed = !sameRemoteSessionEvidence(this.state.session, refreshed); this.install(refreshed); displayed = refreshed;
      const currentName = this.state.book?.sourceName ?? name;
      this.state = { ...this.state, book: this.sessionDetail(refreshed, currentName.trim() || refreshed.identity.sourceId),
        toc: this.catalog(refreshed), loadingMessage: '', catalogLoading: false, backgroundError: undefined }; this.publish(scope, lease);
      if (changed || this.state.verdict !== 'readable') void this.probe(scope);
      void this.projectDirectory(scope);
      void this.resolveSourceName(refreshed, scope, lease);
      if (this.state.inBookshelf) {
        try { lease.refreshShelf(); } catch (error) {
          hilog.warn(0x5244, 'Reader', 'Reading entry shelf refresh callback failed: %{private}s', errorMessageOf(error));
        }
      }
    } catch (error) { if (current()) this.backgroundFailure(scope, lease, 'detail-refresh', error); }
  }
  private async readMembership(session: RemoteReadingSession, scope: number, lease: ReadingEntryLease): Promise<void> {
    const member = lease.membership();
    try {
      const book = await new ReaderCoreGateway(this.runtime).loadShelfBook(session.identity.sourceId, session.identity.bookId);
      if (this.current(scope, lease)() && sameRemoteSessionEvidence(this.state.session, session)) this.reconcileMembership(book !== undefined, member, scope, lease);
    } catch (error) { if (this.current(scope, lease)()) this.diagnostic(lease, 'detail-membership', error); }
  }
  private reconcileMembership(value: boolean, captured: ReadingEntryMembership, scope: number, lease: ReadingEntryLease): void {
    const current = lease.membership();
    if (!this.current(scope, lease)() || current.blocked || captured.generation !== current.generation || captured.value !== current.value) return;
    this.state = { ...this.state, inBookshelf: value }; this.publish(scope, lease);
  }
  private async resolveSourceName(session: RemoteReadingSession, scope: number, lease: ReadingEntryLease): Promise<void> {
    const sourceId = session.identity.sourceId;
    const entryCurrent = this.current(scope, lease);
    const current = (): boolean => {
      const book = this.state.book;
      return entryCurrent() && this.sameBook(this.state.session, session.identity) &&
        book !== undefined && book.sourceId === sourceId && book.bookId === session.identity.bookId &&
        bookshelfSourceNameNeedsLookup(sourceId, book.sourceName);
    };
    if (!current()) return;
    try {
      const sources = await new SourceGateway(this.runtime).loadSources(sourceId, false, current);
      const book = this.state.book;
      if (!current() || book === undefined) return;
      const sourceName = bookshelfSourceDisplayName(sourceId, book.sourceName, [sources]);
      if (bookshelfSourceNameNeedsLookup(sourceId, sourceName)) return;
      this.state = { ...this.state, book: { ...book, sourceName } };
      this.publish(scope, lease);
    } catch (_) { /* An optional name cannot gate readiness or invent source absence. */ }
  }
  private projectionCurrent(intent: DetailProjectionIntent): boolean {
    return this.current(intent.scopeId, intent.lease)() && intent.sessionGeneration === this.state.sessionGeneration &&
      intent.lease.projectionAllowed() && this.state.book !== undefined && this.state.book.sourceId !== LOCAL_SOURCE_ID &&
      !intent.lease.membership().blocked &&
      !this.state.candidateAdmissionActive && !this.state.candidateAdmissionFailed;
  }
  private current(scope: number, lease: ReadingEntryLease): () => boolean {
    return (): boolean => this.runtimeCurrent() && this.lease === lease && scope === this.state.scopeId && lease.isCurrent();
  }
  private runtimeCurrent(): boolean { return ReaderRuntimeOwner.isCurrent(this.runtime); }
  private publish(scope: number, lease: ReadingEntryLease): void {
    if (!this.current(scope, lease)()) return;
    const membership = lease.membership();
    // A later explicit shelf mutation owns its newer presence even when this
    // entry's independent body/name/catalog work is still publishing.
    if (membership.generation !== this.membershipGeneration) {
      this.state = { ...this.state, inBookshelf: membership.value };
    }
    try { lease.changed(this.snapshot()); } catch (error) {
      hilog.warn(0x5244, 'Reader', 'Reading entry snapshot listener failed: %{private}s', errorMessageOf(error));
    }
  }
  private setVerdict(verdict: RemoteContentVerdict, scope: number, lease: ReadingEntryLease): void {
    if (!this.current(scope, lease)()) return; this.state = { ...this.state, verdict }; this.publish(scope, lease);
  }
  private backgroundFailure(scope: number, lease: ReadingEntryLease, stage: string, error: unknown): void {
    this.state = { ...this.state, backgroundError: errorMessageOf(error) }; this.publish(scope, lease); this.diagnostic(lease, stage, error);
  }
  private diagnostic(lease: ReadingEntryLease, stage: string, error: unknown): void {
    try { lease.diagnostic(stage, errorMessageOf(error)); } catch (_) { /* Diagnostic emission cannot fail entry recovery. */ }
  }
  private admissionDiagnostic(scope: number, lease: ReadingEntryLease,
    identity: { sourceId: string; bookId: string }, startedAt: number, mode?: string): void {
    if (!this.current(scope, lease)()) return;
    try {
      if (mode === undefined) {
        hilog.warn(0x5244, 'Reader',
          'PERF search-detail-admission-failed source=%{private}s book=%{private}s durationMs=%{public}d scope=%{public}d',
          identity.sourceId, identity.bookId, Date.now() - startedAt, scope);
      } else {
        hilog.info(0x5244, 'Reader',
          'PERF search-detail-admission source=%{private}s book=%{private}s mode=%{private}s durationMs=%{public}d scope=%{public}d',
          identity.sourceId, identity.bookId, mode, Date.now() - startedAt, scope);
      }
    } catch (_) { /* Diagnostics cannot change acquired catalog/body facts. */ }
  }
  private notice(lease: ReadingEntryLease, title: string, message: string): void {
    try { lease.notice(title, message); } catch (_) { /* Detached notice listener must not throw into state machine. */ }
  }
  private sameBook(session: RemoteReadingSession | undefined, book: { sourceId: string; bookId: string }): boolean {
    return session?.identity.sourceId === book.sourceId && session.identity.bookId === book.bookId;
  }
  private catalog(session: RemoteReadingSession): LocalReadingTocEntry[] {
    return session.entries.map(entry => ({ index: entry.index, title: entry.title, level: entry.level,
      displayTitle: entry.displayTitle, isVip: entry.isVip, isPay: entry.isPay, contextTitle: entry.contextTitle,
      navigable: entry.navigable !== false && entry.url.trim().length > 0, downloadState: 'unknown' }));
  }
  private mangaDirectoryProjection(session: RemoteReadingSession, previous: LocalReadingTocEntry[]): LocalReadingTocEntry[] {
    const byIndex: Map<number, LocalReadingTocEntry> = new Map();
    for (const row of previous) byIndex.set(row.index, row);
    return this.catalog(session).map((entry: LocalReadingTocEntry): LocalReadingTocEntry => {
      const retained = byIndex.get(entry.index);
      return { ...entry, downloadState: retained?.title === entry.title ? retained.downloadState : 'unknown',
        bookmarks: retained?.title === entry.title ? retained.bookmarks : undefined };
    });
  }
  private detail(seed: RemoteReadingBookSeed, name: string): ReadingBookDetail {
    return { sourceId: seed.sourceId, sourceName: name.trim() || seed.sourceId, bookId: seed.bookId, sourcePageUrl: seed.detailUrl, title: seed.title,
      author: seed.author, authorIdentity: seed.authorIdentity, sourceVersion: seed.sourceVersion,
      kind: seed.kind, coverUrl: seed.coverUrl, intro: seed.intro, lastChapter: seed.lastChapter,
      contentKind: seed.contentKind, mangaPosition: seed.contentKind === 'manga' ? MangaBookPresentation.get(seed.sourceId, seed.bookId) : undefined };
  }
  private sessionDetail(session: RemoteReadingSession, name: string, confirmedCandidate: boolean = false): ReadingBookDetail {
    const previous = this.state.book;
    const retain = previous !== undefined && (previous.contentKind ?? 'text') === (session.contentKind ?? 'text') &&
      (this.sameBook(session, previous) || confirmedCandidate);
    return this.displayDetail({ sourceId: session.identity.sourceId, sourceName: name, bookId: session.identity.bookId, sourcePageUrl: session.detailUrl,
      ...this.remoteDetail(session.book), contentKind: session.contentKind ?? 'text',
      authorIdentity: session.book.authorIdentity, sourceVersion: session.sourceVersion,
      mangaPosition: session.contentKind === 'manga' ? MangaBookPresentation.get(session.identity.sourceId, session.identity.bookId) : undefined }, retain);
  }
  private displayDetail(book: ReadingBookDetail, retain: boolean, preferred?: string): ReadingBookDetail {
    const next = bookCoverDisplayUrl(preferred) ?? bookCoverDisplayUrl(book.coverUrl);
    this.displayCoverUrl = next ?? (retain ? this.displayCoverUrl : undefined);
    return book.displayCoverUrl === this.displayCoverUrl ? book : { ...book, displayCoverUrl: this.displayCoverUrl };
  }
  private remoteDetail(book: { title: string; author: string; intro?: string; coverUrl?: string; kind?: string; lastChapter?: string }):
    { title: string; author: string; intro?: string; coverUrl?: string; kind?: string; lastChapter?: string } {
    return { title: book.title, author: book.author, intro: book.intro, coverUrl: book.coverUrl, kind: book.kind, lastChapter: book.lastChapter };
  }
}
