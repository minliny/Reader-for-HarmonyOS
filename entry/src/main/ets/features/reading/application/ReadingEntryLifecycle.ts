import hilog from '@ohos.hilog';
import type { JsonObject } from '@reader/core-harmony';
import { bookCoverDisplayUrl } from '../../../app/library/BookCoverDisplay';
import { ReaderCoreGateway, type ShelfBook } from '../../../app/ReaderCoreGateway';
import { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import { BookshelfFlowGateway } from '../../../app/services/BookshelfFlowService';
import { LocalBookImportGateway } from '../../../app/services/LocalBookImportService';
import { MangaAdmissionGateway } from '../../../app/services/MangaAdmissionService';
import { SourceGateway } from '../../../app/services/SourceService';
import { bookshelfSourceDisplayName, bookshelfSourceNameNeedsLookup } from '../../../common/BookshelfSourceNameProjection';
import { errorMessageOf } from '../../../common/ErrorMessage';
import { localBookRematerializeFailureMessage } from '../../../common/LocalBookImportContracts';
import { MangaBookPresentation } from '../../../common/MangaBookPresentation';
import {
  LOCAL_SOURCE_ID,
  type LocalReadingAnchor,
  type LocalReadingProgress,
  type LocalReadingProgressState,
  type LocalReadingToc,
  type LocalReadingTocEntry,
} from '../../../common/reading/LocalReadingFlowTypes';
import type { ReaderNavigationMode, ReaderScreenDirection } from '../../../common/reading/ReaderSettingsState';
import {
  remoteReadingEntryKind,
  remoteReadingSeedForSession,
  remoteReadingSeedForShelf,
  type ReadingBookDetail,
} from '../../../common/reading/ReadingBookDetail';
import type {
  BookAcquisitionCandidate,
  RemoteReadingBookSeed,
  RemoteReadingEntryInput,
  RemoteReadingSession,
  RemoteReadingTocEntry,
} from '../../../common/reading/ReadingFlowTypes';
import { RemoteReadingGatewayError } from '../../../common/reading/RemoteReadingContract';
import { RemoteChapterCacheRefreshError } from '../../../common/reading/RemoteReadingErrors';
import {
  captureRemotePositionContext,
  createRequestedRemoteReadingPositionContext,
  type RemoteReadingPositionContext,
} from '../../../common/reading/RemoteReadingPositionMigration';
import { registerReaderSourceActionHandler } from '../../../ui/feedback/ReaderTransientFeedback';
import type { ReaderBookmarkAnchorRequest } from '../presentation/ReaderBookmarkAnchorRequest';
import { ReaderDirectoryHost, type ReaderDirectoryOperation } from './ReaderDirectoryHost';
import {
  findReusableReadingWindowChapter,
  hasKnownReadingImageGeometry,
  readReadingWindowChapter,
  readingChapterMatchesDirectoryProof,
  type ReadingChapterWindow,
  type ReadingSessionChapter,
  type ReadingSessionImage,
} from './ReadingChapterWindow';
export { findReusableReadingWindowChapter, readReadingWindowChapter };
import type { PreparedReadingEntrySnapshot, ReadingEntrySeed } from './ReadingEntryPreparation';
import { readingEntryToc, type ReadingEntrySnapshot } from './ReadingEntrySnapshot';
import type { CoreReadingLayout, ParagraphRange } from './ReadingMeasurementFacts';
import {
  completeReadingEntryWindow,
  prepareReadingChapterMeasurement,
  type ReadingChapterMeasurementProjection,
} from './ReadingMeasurementPipeline';
import { ReadingOfflineGateway } from './ReadingOfflineGateway';
import { BookmarkOperationIntentStore } from './ReadingOperationIntents';
import type { ReadingParagraphBoundaryMode } from './ReadingParagraphProjection';
import { ReadingPositionGateway } from './ReadingPositionGateway';
import { ReadingPrefetchHost } from './ReadingPrefetchHost';
import type { ReaderProgressProducerHost, ReaderProgressProducerIntent } from './ReadingProgressCoordinator';
import { requireObject, optionalString } from './ReadingRpcCodec';
import type { ReadingSessionCommittedProgress } from './ReadingSessionContracts';
import { ReadingSessionGateway, type ReadingInitialEntryGateway } from './ReadingSessionGateway';
import { readingChapterLayoutMap, type ReadingSurfaceLayoutMap } from './ReadingSurfaceLayoutMap';
import {
  isLocalBookUnmaterializedError,
  remoteReadingFailureKindOf,
  RemoteReadingSourceError,
  verdictForFailureKind,
  type RemoteContentVerdict,
} from './RemoteContentAdmission';
import {
  preparedRemoteChapterMatches,
  preparedRemoteChapterPositionMatches,
  remoteReadingDirectoryRow,
  sameRemoteSessionEvidence,
  withPreparedRemoteChapter,
} from './RemoteReadingEvidence';

export { readingChapterMatchesDirectoryProof } from './ReadingChapterWindow';
export { readingEntryToc } from './ReadingEntrySnapshot';
export type { RemoteReadingEntryInput } from '../../../common/reading/ReadingFlowTypes';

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

function entryCount(row: JsonObject, field: string): number | undefined {
  const value = row[field];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 ||
    (field === 'schemaVersion' && !Number.isInteger(value))) {
    throw new Error(`Invalid cached book ${field}`);
  }
  return value;
}

function entryFlag(row: JsonObject, field: string): boolean | undefined {
  const value = row[field];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'boolean') throw new Error(`Invalid cached book ${field}`);
  return value;
}

export interface ReadingEntryLifecycleSnapshot {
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
  changed: (snapshot: ReadingEntryLifecycleSnapshot) => void;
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
type DetailReplay = { kind: 'local'; selection: ShelfBook } | { kind: 'remote'; input: RemoteReadingEntryInput };
interface CatalogUpdate {
  seed?: RemoteReadingBookSeed;
  toc?: LocalReadingTocEntry[];
  inBookshelf?: boolean;
  verdict?: RemoteContentVerdict;
  backgroundError?: string;
}

/** One finite entry owner for catalog/body admission and optional freshness.
 * Core/coordinator retain canonical storage/acquisition; the mounted reader
 * and page retain navigation, physical lifecycle, native dialogs and layout. */
export class ReadingEntryHost {
  private static readonly hosts: WeakMap<ReaderRuntimeOwner, ReadingEntryHost> = new WeakMap();
  private static readonly activeHosts: Set<ReadingEntryHost> = new Set();
  private readonly runtime: ReaderRuntimeOwner;
  private lease: ReadingEntryLease | undefined;
  private state: ReadingEntryLifecycleSnapshot = {
    scopeId: 0,
    sessionGeneration: 0,
    toc: [],
    inBookshelf: false,
    loadingMessage: '',
    catalogLoading: false,
    verdict: 'verifying',
    candidateAdmissionActive: false,
    candidateAdmissionFailed: false,
  };
  private probeGeneration: number = 0;
  private readableRevision: number = -1;
  private projectionActive: DetailProjectionIntent | undefined;
  private projectionPending: DetailProjectionIntent | undefined;
  private preparationGeneration: number = 0;
  private membershipGeneration: number | string = 0;
  private mangaDisplayRefreshTask: Promise<void> | undefined;
  private mangaDisplayRefreshSession: RemoteReadingSession | undefined;
  private mangaDisplayRefreshedSession: RemoteReadingSession | undefined;
  private replay: DetailReplay | undefined;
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
  snapshot(): ReadingEntryLifecycleSnapshot { return { ...this.state }; }

  retire(retireShelfPreparation: boolean = true): void {
    this.sourceActionUnregister?.();
    this.sourceActionUnregister = undefined;
    this.lease = undefined;
    this.state = {
      ...this.state,
      scopeId: this.state.scopeId + 1,
      candidateAdmissionActive: false,
      catalogLoading: false,
    };
    this.probeGeneration += 1;
    if (retireShelfPreparation) this.preparationGeneration += 1;
    this.projectionPending = undefined;
    this.mangaDisplayRefreshTask = undefined;
    this.mangaDisplayRefreshSession = undefined;
    this.mangaDisplayRefreshedSession = undefined;
    this.replay = undefined;
    this.displayCoverUrl = undefined;
    this.directoryProjectionStarted = false;
  }

  private handleSourceAction(action: string, sourceId: string | undefined): boolean {
    if (!ReaderRuntimeOwner.isCurrent(this.runtime) || (action !== 'refreshTocUrl' && action !== 'reGetBook')) return false;
    const lease = this.lease;
    const session = this.state.session;
    const seed = this.replay?.kind === 'remote' ? this.replay.input.seed : undefined;
    if (lease === undefined || session === undefined || seed === undefined ||
      (sourceId !== undefined && sourceId !== session.identity.sourceId) || !this.sameBook(session, seed)) return false;
    void this.refreshInBackground(seed, this.state.book?.sourceName ?? session.identity.sourceId,
      session, this.state.scopeId, lease);
    return true;
  }

  async openLocal(selection: ShelfBook, lease: ReadingEntryLease, resumeImmediately: boolean = false): Promise<void> {
    if (selection.sourceId !== LOCAL_SOURCE_ID) throw new Error('LOCAL_DETAIL_SOURCE_MISMATCH');
    this.replay = { kind: 'local', selection: { ...selection } };
    const scope = this.begin(lease, {
      sourceId: selection.sourceId,
      sourceName: '本地书籍',
      bookId: selection.bookId,
      title: selection.title,
      author: selection.author,
      kind: selection.kind,
      coverUrl: selection.coverUrl,
      intro: selection.intro,
      lastChapter: selection.lastChapter,
      contentKind: selection.contentKind,
    }, true, '正在读取本地目录…', undefined, undefined, [], undefined, !resumeImmediately);
    if (resumeImmediately) return;
    const current = this.current(scope, lease);
    let attemptedRematerialize = false;
    const attemptRematerialize = async (): Promise<boolean> => {
      if (attemptedRematerialize) return false;
      attemptedRematerialize = true;
      return new LocalBookImportGateway(this.runtime).rematerializeRetainedLocalBook(selection.bookId, selection.title);
    };
    const loadLocal = async (): Promise<void> => {
      while (current()) {
        const shelf = await new ReaderCoreGateway(this.runtime).loadShelfBook(LOCAL_SOURCE_ID, selection.bookId, current)
          .catch((): undefined => undefined);
        if (!current()) return;
        const missing = shelf?.localOriginalMissing === true;
        const toc = missing ? [] : (await ReadingSessionGateway.loadLocalToc(this.runtime, selection.bookId, current)).entries;
        if (!current()) return;
        if (toc.length === 0 && await attemptRematerialize()) continue;
        if (!current()) return;
        this.state = {
          ...this.state,
          toc,
          catalogLoading: false,
          loadingMessage: missing ? '待取得原书' : '',
          verdict: missing ? 'contentUnavailable' : 'readable',
        };
        this.publish(scope, lease);
        if (!missing) await this.projectDirectory(scope);
        return;
      }
    };
    try { await loadLocal(); }
    catch (error) {
      if (!current()) return;
      const unavailable = isLocalBookUnmaterializedError(error);
      if (unavailable) {
        try { if (await attemptRematerialize()) { await loadLocal(); return; } }
        catch (retryError) { if (current()) this.diagnostic(lease, 'local-detail', retryError); }
      }
      if (!current()) return;
      this.state = {
        ...this.state,
        toc: [],
        loadingMessage: unavailable ? LocalBookImportGateway.rematerializeFailureMessage(selection.bookId) : errorMessageOf(error),
        catalogLoading: false,
        verdict: 'contentUnavailable',
      };
      this.publish(scope, lease);
      this.diagnostic(lease, 'local-detail', error);
    }
  }

  async openRemote(input: RemoteReadingEntryInput, lease: ReadingEntryLease): Promise<void> {
    const captured: RemoteReadingEntryInput = {
      ...input,
      seed: { ...input.seed },
      fallbackSeeds: input.fallbackSeeds?.map((seed): RemoteReadingBookSeed => ({ ...seed })),
      fallbackSourceNames: input.fallbackSourceNames?.slice(),
      candidates: input.candidates?.map((candidate): BookAcquisitionCandidate => ({ ...candidate, seed: { ...candidate.seed } })),
    };
    this.replay = { kind: 'remote', input: captured };
    const untypedShelf = input.shelfSnapshot !== undefined && input.shelfSnapshot.contentKind === undefined;
    const declared: RemoteReadingBookSeed = {
      ...input.seed,
      contentKind: untypedShelf ? undefined : remoteReadingEntryKind(input.seed, input.shelfSnapshot, input.validatedSession),
    };
    let seed: RemoteReadingBookSeed = {
      ...declared,
      contentKind: untypedShelf ? undefined : this.runtime.bookAcquisitions().presentationContentKind?.(declared) ?? declared.contentKind,
    };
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
        this.install(input.validatedSession);
        this.state = { ...this.state, toc: this.catalog(input.validatedSession!), catalogLoading: false };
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
    let shelf = input.shelfSnapshot;
    let group = false;
    const coordinator = this.runtime.bookAcquisitions();
    try {
      if (untypedShelf || (input.fromSearch && shelf === undefined)) {
        const membership = lease.membership();
        shelf = await new ReaderCoreGateway(this.runtime).loadShelfBook(seed.sourceId, seed.bookId, current);
        if (!current()) return;
        if (!untypedShelf) this.reconcileMembership(shelf !== undefined, membership, scope, lease);
        if ((untypedShelf || shelf !== undefined) && shelf?.contentKind === undefined) {
          throw new Error('书籍类型尚未确认，请重试读取书架信息。');
        }
        if (shelf !== undefined) {
          seed = { ...seed, contentKind: shelf.contentKind, kind: shelf.kind ?? seed.kind };
          seeds[0] = seed;
          this.replay = { kind: 'remote', input: { ...captured, seed, shelfSnapshot: shelf } };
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
        await coordinator.acquireCandidateGroup(candidates, {
          isCurrent: admissionCurrent,
          requireReadable: true,
          onCatalog: (session): void => { if (admissionCurrent()) this.admitCatalog(session, seeds, names, scope, lease); },
        }) :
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
      if (suppliedShelf?.contentKind !== undefined && suppliedShelf.contentKind !== (session.contentKind ?? 'text')) {
        throw new Error('书籍类型与书架记录不一致，请重新打开书籍。');
      }
      this.installCatalog(session, sourceName, group, { seed: seeds[index], inBookshelf: suppliedShelf !== undefined });
      this.publish(scope, lease);
      const probe = this.probe(scope);
      if (suppliedShelf === undefined) void this.readMembership(session, scope, lease);
      void this.resolveSourceName(session, scope, lease);
      void this.projectDirectory(scope);
      if (admission.backgroundRefresh !== undefined) {
        void this.refreshInBackground(seeds[index], sourceName, session, scope, lease, admission.backgroundRefresh);
      }
      if (input.retainAdmissionThroughProbe) {
        const probedIndex = await probe;
        if (current() && probedIndex === undefined) this.state = { ...this.state, candidateAdmissionFailed: true };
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
        this.install(undefined);
        this.state = { ...this.state, book: this.displayDetail(this.detail(seed, input.sourceName), retainCover), toc: [] };
      }
      this.state = {
        ...this.state,
        loadingMessage: errorMessageOf(error),
        verdict: verdictForFailureKind(remoteReadingFailureKindOf(error)),
        candidateAdmissionFailed: group || input.retainAdmissionThroughProbe === true,
      };
      this.publish(scope, lease);
      this.diagnostic(lease, 'remote-detail', error);
    } finally {
      if (current()) {
        this.state = { ...this.state, candidateAdmissionActive: false, catalogLoading: false };
        this.publish(scope, lease);
      }
    }
  }

  async retryCatalog(): Promise<void> {
    const lease = this.lease;
    const replay = this.replay;
    if (lease === undefined || replay === undefined || !this.current(this.state.scopeId, lease)()) return;
    if (replay.kind === 'local') {
      await this.openLocal({ ...replay.selection }, lease);
      return;
    }
    const input = replay.input;
    await this.openRemote({
      ...input,
      resumeImmediately: false,
      validatedSession: undefined,
      retainedSession: undefined,
      candidates: input.candidates?.map((candidate): BookAcquisitionCandidate => ({ ...candidate, failed: false })),
    }, lease);
  }

  bindReader(book: ReadingBookDetail, session: RemoteReadingSession | undefined, toc: LocalReadingTocEntry[],
    inBookshelf: boolean, lease: ReadingEntryLease): void {
    if (session !== undefined && !this.sameBook(session, book)) throw new Error('READING_ENTRY_SESSION_IDENTITY_MISMATCH');
    const seed: RemoteReadingBookSeed | undefined = session !== undefined ? remoteReadingSeedForSession(session) :
      (book.sourceId !== LOCAL_SOURCE_ID ? {
        sourceId: book.sourceId,
        bookId: book.bookId,
        detailUrl: book.sourcePageUrl ?? book.bookId,
        title: book.title,
        author: book.author,
        authorIdentity: book.authorIdentity,
        kind: book.kind,
        contentKind: book.contentKind,
        coverUrl: book.coverUrl,
        intro: book.intro,
        lastChapter: book.lastChapter,
        sourceVersion: book.sourceVersion,
      } : undefined);
    const scope = this.begin(lease, book, inBookshelf, '', seed, session, toc, undefined, false);
    const runtimeCurrent = (): boolean => ReaderRuntimeOwner.isCurrent(this.runtime);
    const directory = ReaderDirectoryHost.forRuntime(this.runtime, runtimeCurrent, undefined,
      new BookmarkOperationIntentStore(this.runtime, runtimeCurrent));
    if (this.current(scope, lease)()) lease.bookmarkAdmission?.(directory?.bookmarkWriteEnabled() ?? false);
  }

  async loadDirectoryChapterIndex(sourceId: string, bookId: string, isCurrent: () => boolean): Promise<number | undefined> {
    const lease = this.lease;
    const scope = this.state.scopeId;
    if (lease === undefined) return undefined;
    const owns = this.current(scope, lease);
    const current = (): boolean => owns() && isCurrent() && this.state.book?.sourceId === sourceId &&
      this.state.book?.bookId === bookId && (this.state.book.contentKind === undefined || this.state.book.contentKind === 'text');
    if (!current()) return undefined;
    const state = await new ReadingPositionGateway(this.runtime).read({ sourceId, bookId }, current);
    return current() ? (state.kind === 'restored' ? state.progress.chapterIndex : -1) : undefined;
  }

  acceptSession(session: RemoteReadingSession | undefined, readableRevision?: number,
    projection?: BookAcquisitionDetailProjection): void {
    const lease = this.lease;
    const scope = this.state.scopeId;
    if (lease === undefined || !this.current(scope, lease)()) return;
    if (session !== undefined && this.state.book !== undefined && !this.sameBook(session, this.state.book)) return;
    this.install(session, readableRevision, projection);
    this.publish(scope, lease);
  }

  readerSessionReady(session: RemoteReadingSession, refreshDirectoryDisplay: boolean = false): boolean {
    const lease = this.lease;
    const scope = this.state.scopeId;
    const book = this.state.book;
    if (lease === undefined || book === undefined || !this.current(scope, lease)() || !this.sameBook(session, book)) return false;
    const toc = session.contentKind === 'manga' ? this.mangaDirectoryProjection(session, this.state.toc) : undefined;
    this.installCatalog(session, book.sourceName, false, { toc });
    this.publish(scope, lease);
    if (session.contentKind === 'manga') void this.refreshMangaDirectoryDisplay(refreshDirectoryDisplay, false);
    return true;
  }

  refreshMangaDirectoryDisplay(forceRead: boolean = false, allowCatalogNetwork: boolean = true): Promise<void> {
    const lease = this.lease;
    const scope = this.state.scopeId;
    const session = this.state.session;
    if (lease === undefined || session?.contentKind !== 'manga' || !this.current(scope, lease)()) return Promise.resolve();
    if (this.mangaDisplayRefreshSession === session && this.mangaDisplayRefreshTask !== undefined) return this.mangaDisplayRefreshTask;
    if (!forceRead && this.mangaDisplayRefreshedSession === session) return Promise.resolve();
    const generation = this.state.sessionGeneration;
    const current = (): boolean => this.current(scope, lease)() && generation === this.state.sessionGeneration && this.state.session === session;
    const allowNetwork = allowCatalogNetwork && session.acquisitionMode !== 'offline' &&
      this.runtime.mangaOfflineProbeFor?.(session.identity.sourceId, session.identity.bookId) !== true;
    this.mangaDisplayRefreshSession = session;
    const task: Promise<void> = ReadingSessionGateway.refreshMangaDirectoryDisplaySession(this.runtime, session, current, allowNetwork)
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
          this.mangaDisplayRefreshTask = undefined;
          this.mangaDisplayRefreshSession = undefined;
        }
      });
    this.mangaDisplayRefreshTask = task;
    return task;
  }

  deferredDirectoryProjection(): (() => void) | undefined {
    const lease = this.lease;
    const scope = this.state.scopeId;
    const generation = this.state.sessionGeneration;
    if (lease === undefined || this.directoryProjectionStarted || !this.current(scope, lease)()) return undefined;
    return (): void => {
      if (this.current(scope, lease)() && generation === this.state.sessionGeneration && !this.directoryProjectionStarted) {
        void this.projectDirectory(scope);
      }
    };
  }

  async probe(scope: number, preferredChapterIndex?: number, positionContext?: RemoteReadingPositionContext): Promise<number | undefined> {
    const lease = this.lease;
    const session = this.state.session;
    if (lease === undefined || session === undefined) return undefined;
    const current = this.current(scope, lease);
    if (!current()) return undefined;
    positionContext = captureRemotePositionContext(positionContext);
    const generation = ++this.probeGeneration;
    const coordinator = this.runtime.bookAcquisitions();
    const revision = coordinator.readingProjectionRevision();
    const ownerCurrent = (): boolean => current() && generation === this.probeGeneration &&
      (this.state.session?.contentKind ?? 'text') === (session.contentKind ?? 'text') &&
      sameRemoteSessionEvidence(this.state.session, session);
    const probeCurrent = (): boolean => ownerCurrent() && revision === coordinator.readingProjectionRevision();
    if (session.contentKind === 'manga') {
      this.setVerdict('verifying', scope, lease);
      const entry = session.entries.find(row => row.navigable !== false && row.url.trim().length > 0);
      if (entry === undefined || (preferredChapterIndex !== undefined && preferredChapterIndex !== entry.index)) {
        this.setVerdict('contentUnavailable', scope, lease);
        return undefined;
      }
      try {
        await new MangaAdmissionGateway(this.runtime).verify(session, probeCurrent);
        if (!probeCurrent()) return undefined;
        this.readableRevision = revision;
        this.setVerdict('readable', scope, lease);
        return entry.index;
      } catch (error) {
        if (probeCurrent()) this.setVerdict(verdictForFailureKind(remoteReadingFailureKindOf(error)), scope, lease);
        return undefined;
      }
    }
    const prepared = this.state.session?.preparedChapter;
    if (preparedRemoteChapterMatches(prepared, session, preferredChapterIndex, revision) &&
      preparedRemoteChapterPositionMatches(prepared, positionContext)) {
      this.setVerdict('readable', scope, lease);
      return prepared?.chapter.chapterIndex;
    }
    this.setVerdict('verifying', scope, lease);
    const entries = session.entries.filter(entry => entry.navigable !== false && entry.url.trim().length > 0);
    let start = 0;
    let limit = Math.min(3, entries.length);
    if (preferredChapterIndex !== undefined) {
      start = entries.findIndex(entry => entry.index === preferredChapterIndex);
      if (start < 0) { this.setVerdict('contentUnavailable', scope, lease); return undefined; }
      limit = start + 1;
    }
    for (let attempt = start; attempt < limit; attempt += 1) {
      try {
        const chapter = await ReadingSessionGateway.loadRemoteChapter(
          this.runtime, session, entries[attempt].index, probeCurrent, false, positionContext);
        if (!probeCurrent()) return undefined;
        this.install(withPreparedRemoteChapter(this.state.session ?? session, chapter, revision, positionContext));
        this.setVerdict('readable', scope, lease);
        return entries[attempt].index;
      } catch (error) {
        if (!probeCurrent()) return undefined;
        if (error instanceof RemoteChapterCacheRefreshError) return this.refreshCachedChapter(error, scope, lease, ownerCurrent);
        const kind = remoteReadingFailureKindOf(error);
        if (preferredChapterIndex === undefined && kind === 'SOURCE_CONTENT_EMPTY' && attempt + 1 < limit) continue;
        this.setVerdict(verdictForFailureKind(kind), scope, lease);
        return undefined;
      }
    }
    if (probeCurrent()) this.setVerdict('contentUnavailable', scope, lease);
    return undefined;
  }

  replaceDirectory(scope: number, entries: LocalReadingTocEntry[]): void {
    const lease = this.lease;
    if (lease === undefined || !this.current(scope, lease)()) return;
    const seen = new Set<number>();
    for (const entry of entries) {
      if (!Number.isSafeInteger(entry.index) || entry.index < 0 || seen.has(entry.index)) return;
      seen.add(entry.index);
    }
    this.state = { ...this.state, toc: entries };
    this.publish(scope, lease);
  }

  async recoverCachedChapter(scope: number, error: RemoteChapterCacheRefreshError,
    admitted: () => boolean): Promise<number | undefined> {
    const lease = this.lease;
    if (lease === undefined) return undefined;
    return this.refreshCachedChapter(error, scope, lease, (): boolean => this.current(scope, lease)() && admitted());
  }

  async projectDirectory(scope: number): Promise<void> {
    const lease = this.lease;
    const book = this.state.book;
    const session = this.state.session;
    if (lease === undefined || book === undefined) return;
    this.directoryProjectionStarted = true;
    const generation = this.state.sessionGeneration;
    const offline = lease.offlineGeneration();
    const current = (): boolean => this.current(scope, lease)() && generation === this.state.sessionGeneration &&
      offline === lease.offlineGeneration() && (session === undefined || sameRemoteSessionEvidence(this.state.session, session));
    if (!current()) return;
    if (book.sourceId === LOCAL_SOURCE_ID || session !== undefined) {
      try {
        const initialDirectory = lease.currentDirectory();
        const initiallyEmpty = initialDirectory.length === 0;
        const entries = session === undefined ?
          await ReadingSessionGateway.loadLocalDownloadProjection(this.runtime, book.bookId, initialDirectory, current) :
          await new ReadingOfflineGateway(this.runtime).loadDirectoryProjection(session, current);
        if (!current()) return;
        const latest = lease.currentDirectory();
        const toc = initiallyEmpty && latest === initialDirectory && latest.length === 0 ? entries : mergeReadingDownloadStates(latest, entries);
        this.state = { ...this.state, toc };
        this.publish(scope, lease);
      } catch (error) { if (current()) this.diagnostic(lease, 'directory-download', error); }
    }
    if (!current()) return;
    const runtimeCurrent = (): boolean => ReaderRuntimeOwner.isCurrent(this.runtime);
    const directory = ReaderDirectoryHost.forRuntime(this.runtime, runtimeCurrent, undefined,
      new BookmarkOperationIntentStore(this.runtime, runtimeCurrent));
    if (directory === undefined) return;
    let reportedFailure: Error | undefined;
    try {
      await directory.load({
        book,
        current,
        currentEntries: lease.currentDirectory,
        emitEntries: (entries): void => { if (current()) { this.state = { ...this.state, toc: entries }; this.publish(scope, lease); } },
        emitWriteAdmission: (enabled): void => { if (current()) lease.bookmarkAdmission?.(enabled); },
        emitOperation: (operation): void => { if (current()) lease.bookmarkOperation?.(operation); },
        failed: (error): void => {
          if (current()) { reportedFailure = error; this.diagnostic(lease, 'directory-bookmarks', error); }
        },
      });
    } catch (error) {
      if (!current()) return;
      if (error !== reportedFailure) throw error;
    }
  }

  private async readAcquisitionProjection(sourceId: string, bookId: string,
    isCurrent: () => boolean): Promise<BookAcquisitionDetailProjection | undefined> {
    if (!isCurrent()) return undefined;
    const result = await this.runtime.request('search-book.get', { origin: sourceId, bookUrl: bookId },
      { canDispatch: isCurrent, canContinue: isCurrent });
    if (!isCurrent()) return undefined;
    const raw = result.data['book'];
    if (raw === undefined || raw === null) return undefined;
    const row = requireObject(raw, 'Cached book row');
    if (row['origin'] !== sourceId || row['bookUrl'] !== bookId) throw new Error('Cached book identity mismatch');
    const projection: BookAcquisitionDetailProjection = {
      origin: sourceId,
      bookUrl: bookId,
      name: optionalString(row, 'name', 'Cached book row'),
      author: optionalString(row, 'author', 'Cached book row'),
      intro: optionalString(row, 'intro', 'Cached book row'),
      coverUrl: optionalString(row, 'coverUrl', 'Cached book row'),
      kind: optionalString(row, 'kind', 'Cached book row'),
      latestChapterTitle: optionalString(row, 'latestChapterTitle', 'Cached book row'),
    };
    if (row['acquisition'] !== undefined && row['acquisition'] !== null) {
      const facts = requireObject(row['acquisition'], 'Cached book acquisition');
      projection.acquisition = {
        schemaVersion: entryCount(facts, 'schemaVersion'),
        sourceVersion: optionalString(facts, 'sourceVersion', 'Cached book acquisition'),
        catalogVersion: optionalString(facts, 'catalogVersion', 'Cached book acquisition'),
        contextVersion: optionalString(facts, 'contextVersion', 'Cached book acquisition'),
        catalogAt: entryCount(facts, 'catalogAt'),
        verificationCurrent: entryFlag(facts, 'verificationCurrent'),
        stale: entryFlag(facts, 'stale'),
      };
    }
    return projection;
  }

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
      const facts = row.acquisition;
      const previous = this.state.session;
      if (facts.stale === true) {
        if (previous !== undefined && preparedRemoteChapterMatches(previous.preparedChapter, previous, undefined, revision) &&
          (previous.acquisitionMode === 'offline' || previous.sourceVersion !== facts.sourceVersion)) return;
        const snapshot = await new ReaderCoreGateway(this.runtime).loadShelfBook(book.sourceId, book.bookId);
        if (!current()) return;
        await this.openRemote({
          seed: {
            sourceId: book.sourceId,
            bookId: book.bookId,
            detailUrl: book.bookId,
            title: book.title,
            author: book.author,
            intro: book.intro,
            coverUrl: book.coverUrl,
            kind: book.kind,
            lastChapter: book.lastChapter,
            contentKind: book.contentKind,
          },
          sourceName: book.sourceName,
          displayCoverUrl: book.displayCoverUrl,
          shelfSnapshot: snapshot,
          retainAdmissionThroughProbe: true,
        }, lease);
        return;
      }
      const contentKind = book.contentKind;
      const detail: ReadingBookDetail = {
        ...book,
        title: row.name ?? book.title,
        author: row.author ?? book.author,
        intro: row.intro ?? book.intro,
        coverUrl: row.coverUrl ?? book.coverUrl,
        kind: row.kind ?? book.kind,
        lastChapter: row.latestChapterTitle ?? book.lastChapter,
        contentKind,
        mangaPosition: contentKind === 'manga' ? MangaBookPresentation.get(book.sourceId, book.bookId) : undefined,
      };
      const metadataChanged = detail.title !== book.title || detail.author !== book.author || detail.intro !== book.intro ||
        detail.coverUrl !== book.coverUrl || detail.kind !== book.kind || detail.lastChapter !== book.lastChapter ||
        detail.mangaPosition !== book.mangaPosition;
      this.state = { ...this.state, book: metadataChanged ? this.displayDetail(detail, true) : book };
      const wasReadable = this.state.verdict === 'readable';
      if (previous !== undefined && previous.catalogVersion !== undefined && previous.contextVersion !== undefined &&
        facts.catalogVersion === previous.catalogVersion && facts.contextVersion === previous.contextVersion &&
        facts.sourceVersion === previous.sourceVersion) {
        const merged: RemoteReadingSession = metadataChanged ? {
          ...previous,
          book: this.remoteDetail(detail),
          contentKind: detail.contentKind ?? previous.contentKind,
        } : previous;
        this.install(merged, wasReadable && facts.schemaVersion === 2 && facts.verificationCurrent === true ? revision : undefined, row);
        this.publish(intent.scopeId, lease);
        if (wasReadable && this.state.verdict === 'verifying') await this.probe(intent.scopeId);
        return;
      }
      if (typeof facts.catalogAt !== 'number') { this.publish(intent.scopeId, lease); return; }
      const session = await ReadingSessionGateway.openCachedCatalogSession(this.runtime, {
        sourceId: book.sourceId,
        bookId: book.bookId,
        detailUrl: book.bookId,
        title: detail.title,
        author: detail.author,
        sourceVersion: facts.sourceVersion,
        contentKind: detail.contentKind,
      }, current, true);
      if (!current()) return;
      if (revision !== this.runtime.bookAcquisitions().readingProjectionRevision()) { this.projectionPending ??= intent; return; }
      const merged: RemoteReadingSession = { ...session, book: this.remoteDetail(detail) };
      this.install(merged, wasReadable ? revision : undefined, row);
      this.state = { ...this.state, toc: this.catalog(merged), loadingMessage: '', catalogLoading: false };
      this.publish(intent.scopeId, lease);
      void this.projectDirectory(intent.scopeId);
      if (this.state.verdict !== 'readable') await this.probe(intent.scopeId);
    } catch (error) {
      if (current()) this.backgroundFailure(intent.scopeId, lease, 'detail-projection', error);
    } finally {
      if (this.projectionActive === intent) {
        this.projectionActive = undefined;
        const pending = this.projectionPending;
        this.projectionPending = undefined;
        if (pending !== undefined && this.projectionCurrent(pending)) void this.refreshProjection();
      }
    }
  }

  preparePersisted(context: ReadingPreparationContext, shared?: ReadingSharedShelfSeeds): void {
    if (!this.runtimeCurrent() || !context.isCurrent()) return;
    this.runtime.setReadingPreparationContext(context.foreground(), !context.readingActive() && context.shelfVisible());
    const revision = context.revision();
    const generation = this.preparationGeneration;
    if (revision === undefined || revision.length === 0) return;
    const allowed = (): boolean => this.runtimeCurrent() && generation === this.preparationGeneration && context.isCurrent() &&
      context.shelfVisible() && !context.readingActive() && context.foreground() && context.settingsAvailable() &&
      revision === context.revision();
    if (!allowed()) return;
    void this.runtime.readingEntryPreparations().preparePersistedShelf(revision, async (current): Promise<ReadingEntrySeed[] | undefined> => {
      if (shared !== undefined && shared.runtime === this.runtime && shared.revision === revision) {
        const seeds = await shared.seeds;
        if (!current()) return undefined;
        if (seeds !== undefined) return seeds;
      }
      const shelf = await new BookshelfFlowGateway(this.runtime, { readingState: 'all', sourceKind: 'all' }, true).loadAll(current);
      if (!current() || (shelf !== undefined && shelf.projectionRevision !== revision)) return undefined;
      return shelf?.books.filter((book: ShelfBook): boolean => book.contentKind === undefined || book.contentKind === 'text')
        .map((book: ShelfBook): ReadingEntrySeed => ({
          sourceId: book.sourceId,
          bookId: book.bookId,
          ...(book.contentKind === undefined ? {} : { contentKind: book.contentKind }),
        }));
    }, allowed).catch(error => {
      if (allowed()) {
        try { context.diagnostic(errorMessageOf(error)); } catch (_diagError) { /* Best-effort diagnostic emission must not reject caller. */ }
      }
    });
  }

  preparationVisibilityChanged(context: ReadingPreparationContext, shared?: ReadingSharedShelfSeeds): void {
    if (!this.runtimeCurrent() || !context.isCurrent()) return;
    this.runtime.setReadingPreparationContext(context.foreground(), !context.readingActive() && context.shelfVisible());
    this.runtime.readingEntryPreparations().setPaused(!context.shelfVisible() || !context.foreground());
    this.preparePersisted(context, shared);
  }

  prepareVisible(books: ShelfBook[], context: ReadingPreparationContext, shared?: ReadingSharedShelfSeeds): void {
    if (!this.runtimeCurrent() || !context.isCurrent() || !context.shelfVisible() || context.readingActive() || !context.foreground()) return;
    const entries: ReadingEntrySeed[] = books.filter(book => book.contentKind === undefined || book.contentKind === 'text')
      .map(book => ({
        sourceId: book.sourceId,
        bookId: book.bookId,
        bookKind: book.kind,
        contentKind: book.contentKind,
        remoteBookSeed: book.sourceId === LOCAL_SOURCE_ID ? undefined : remoteReadingSeedForShelf(book),
      }));
    this.runtime.readingEntryPreparations().setVisibleBooks(entries);
    this.runtime.readingEntryPreparations().setPaused(false);
    this.preparePersisted(context, shared);
    void this.runtime.getAppearanceStore().load().catch((): void => {
      // Warmup preload errors surface on explicit reader entry.
    });
    void this.runtime.getReadingProgressJournal().all().catch((): void => {
      // Warmup preload errors surface on explicit reader entry.
    });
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
    const scope = this.state.scopeId + 1;
    this.lease = lease;
    this.probeGeneration += 1;
    this.projectionPending = undefined;
    this.directoryProjectionStarted = false;
    this.membershipGeneration = lease.membership().generation;
    this.mangaDisplayRefreshTask = undefined;
    this.mangaDisplayRefreshSession = undefined;
    this.mangaDisplayRefreshedSession = undefined;
    this.state = {
      scopeId: scope,
      sessionGeneration: this.state.sessionGeneration,
      book: displayedBook,
      seed,
      toc,
      inBookshelf,
      loadingMessage,
      catalogLoading,
      verdict: book.sourceId === LOCAL_SOURCE_ID && !catalogLoading ? 'readable' : 'verifying',
      candidateAdmissionActive: false,
      candidateAdmissionFailed: false,
    };
    this.readableRevision = -1;
    this.install(session);
    this.runtime.bookAcquisitions().setPreparationVisible(false);
    this.publish(scope, lease);
    return scope;
  }

  private install(session: RemoteReadingSession | undefined, readableRevision?: number, projection?: BookAcquisitionDetailProjection): void {
    const previous = this.state.session;
    const same = sameRemoteSessionEvidence(previous, session) && (previous?.contentKind ?? 'text') === (session?.contentKind ?? 'text');
    if (!same) {
      this.state = { ...this.state, sessionGeneration: this.state.sessionGeneration + 1 };
      this.probeGeneration += 1;
    }
    if (session === undefined) {
      this.state = { ...this.state, session: undefined };
      this.readableRevision = -1;
      return;
    }
    const revision = this.runtime.bookAcquisitions().readingProjectionRevision();
    const prepared = session.contentKind === 'manga' ? undefined : session.preparedChapter ?? (same ? previous?.preparedChapter : undefined);
    const valid = preparedRemoteChapterMatches(prepared, session, undefined, revision);
    const installed = prepared === session.preparedChapter && (valid || session.preparedChapter === undefined) ? session :
      { ...session, preparedChapter: valid ? prepared : undefined };
    this.state = { ...this.state, session: installed };
    const facts = projection?.acquisition;
    const confirmed = session.contentKind !== 'manga' && readableRevision === revision &&
      facts?.schemaVersion === 2 && facts.verificationCurrent === true && facts.stale !== true &&
      projection?.origin === session.identity.sourceId && projection.bookUrl === session.identity.bookId &&
      session.sourceVersion !== undefined && session.catalogVersion !== undefined && session.contextVersion !== undefined &&
      facts.sourceVersion === session.sourceVersion && facts.catalogVersion === session.catalogVersion &&
      facts.contextVersion === session.contextVersion && session.requiresContextRefresh !== true;
    if (valid || confirmed) {
      this.readableRevision = revision;
      this.state = { ...this.state, verdict: 'readable' };
    } else if (!same || previous?.preparedChapter !== undefined || (this.readableRevision >= 0 && this.readableRevision !== revision)) {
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
    try { accepted = await lease.cacheDecision(error, current); } catch (_decisionErr) { return undefined; }
    if (!accepted || !current()) return undefined;
    this.setVerdict('verifying', scope, lease);
    try {
      const coordinator = this.runtime.bookAcquisitions();
      const revision = coordinator.readingProjectionRevision();
      const chapter = await ReadingSessionGateway.loadRemoteChapter(this.runtime, error.session, error.chapterIndex,
        (): boolean => current() && coordinator.readingProjectionRevision() <= revision + 2, true, error.positionContext);
      if (!current()) return undefined;
      const completed = coordinator.readingProjectionRevision();
      if (completed !== revision + 2) throw new Error('正文配置已变化，请重新读取本章');
      this.install(withPreparedRemoteChapter(error.session, chapter, completed));
      this.state = { ...this.state, verdict: 'readable', loadingMessage: '', catalogLoading: false };
      this.publish(scope, lease);
      return chapter.chapterIndex;
    } catch (failure) {
      if (current()) {
        this.setVerdict(verdictForFailureKind(remoteReadingFailureKindOf(failure)), scope, lease);
        this.notice(lease, '正文未更新', errorMessageOf(failure));
      }
      return undefined;
    }
  }

  private installCatalog(session: RemoteReadingSession, sourceName: string, confirmedCandidate: boolean,
    update: CatalogUpdate): void {
    this.install(session);
    this.state = {
      ...this.state,
      ...update,
      book: this.sessionDetail(session, sourceName, confirmedCandidate),
      toc: update.toc ?? this.catalog(session),
      loadingMessage: '',
      catalogLoading: false,
    };
  }

  private admitCatalog(session: RemoteReadingSession, seeds: RemoteReadingBookSeed[], names: string[], scope: number, lease: ReadingEntryLease): void {
    const index = seeds.findIndex(seed => this.sameBook(session, seed));
    if (index < 0) return;
    this.installCatalog(session, names[index] || session.identity.sourceId, true, { seed: seeds[index], verdict: 'verifying' });
    this.publish(scope, lease);
  }

  private async refreshInBackground(seed: RemoteReadingBookSeed, name: string, cached: RemoteReadingSession,
    scope: number, lease: ReadingEntryLease, refresh?: Promise<RemoteReadingSession>): Promise<void> {
    let displayed = cached;
    const current = (): boolean => this.current(scope, lease)() && lease.projectionAllowed() && !lease.membership().blocked &&
      sameRemoteSessionEvidence(this.state.session, displayed);
    try {
      const refreshed = await (refresh ?? this.runtime.bookAcquisitions().acquireBook(seed, { forceRefresh: true, isCurrent: current }));
      if (!current() || !this.sameBook(refreshed, cached.identity)) return;
      const changed = !sameRemoteSessionEvidence(this.state.session, refreshed);
      const currentName = this.state.book?.sourceName ?? name;
      this.installCatalog(refreshed, currentName.trim() || refreshed.identity.sourceId, false, { backgroundError: undefined });
      displayed = refreshed;
      this.publish(scope, lease);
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
      if (this.current(scope, lease)() && sameRemoteSessionEvidence(this.state.session, session)) {
        this.reconcileMembership(book !== undefined, member, scope, lease);
      }
    } catch (error) { if (this.current(scope, lease)()) this.diagnostic(lease, 'detail-membership', error); }
  }

  private reconcileMembership(value: boolean, captured: ReadingEntryMembership, scope: number, lease: ReadingEntryLease): void {
    const current = lease.membership();
    if (!this.current(scope, lease)() || current.blocked || captured.generation !== current.generation ||
      captured.value !== current.value) return;
    this.state = { ...this.state, inBookshelf: value };
    this.publish(scope, lease);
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
    } catch (_lookupErr) { /* An optional name cannot gate readiness or invent source absence. */ }
  }

  private projectionCurrent(intent: DetailProjectionIntent): boolean {
    return this.current(intent.scopeId, intent.lease)() && intent.sessionGeneration === this.state.sessionGeneration &&
      intent.lease.projectionAllowed() && this.state.book !== undefined && this.state.book.sourceId !== LOCAL_SOURCE_ID &&
      !intent.lease.membership().blocked && !this.state.candidateAdmissionActive && !this.state.candidateAdmissionFailed;
  }

  private current(scope: number, lease: ReadingEntryLease): () => boolean {
    return (): boolean => this.runtimeCurrent() && this.lease === lease && scope === this.state.scopeId && lease.isCurrent();
  }

  private runtimeCurrent(): boolean { return ReaderRuntimeOwner.isCurrent(this.runtime); }

  private publish(scope: number, lease: ReadingEntryLease): void {
    if (!this.current(scope, lease)()) return;
    const membership = lease.membership();
    if (membership.generation !== this.membershipGeneration) {
      this.state = { ...this.state, inBookshelf: membership.value };
    }
    try { lease.changed(this.snapshot()); } catch (error) {
      hilog.warn(0x5244, 'Reader', 'Reading entry snapshot listener failed: %{private}s', errorMessageOf(error));
    }
  }

  private setVerdict(verdict: RemoteContentVerdict, scope: number, lease: ReadingEntryLease): void {
    if (!this.current(scope, lease)()) return;
    this.state = { ...this.state, verdict };
    this.publish(scope, lease);
  }

  private backgroundFailure(scope: number, lease: ReadingEntryLease, stage: string, error: unknown): void {
    this.state = { ...this.state, backgroundError: errorMessageOf(error) };
    this.publish(scope, lease);
    this.diagnostic(lease, stage, error);
  }

  private diagnostic(lease: ReadingEntryLease, stage: string, error: unknown): void {
    try { lease.diagnostic(stage, errorMessageOf(error)); } catch (_diagErr) { /* Diagnostic emission cannot fail entry recovery. */ }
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
    } catch (_perfErr) { /* Diagnostics cannot change acquired catalog/body facts. */ }
  }

  private notice(lease: ReadingEntryLease, title: string, message: string): void {
    try { lease.notice(title, message); } catch (_noticeErr) { /* Detached notice listener must not throw into state machine. */ }
  }

  private sameBook(session: RemoteReadingSession | undefined, book: { sourceId: string; bookId: string }): boolean {
    return session?.identity.sourceId === book.sourceId && session.identity.bookId === book.bookId;
  }

  private catalog(session: RemoteReadingSession): LocalReadingTocEntry[] {
    return session.entries.map(entry => remoteReadingDirectoryRow(entry));
  }

  private mangaDirectoryProjection(session: RemoteReadingSession, previous: LocalReadingTocEntry[]): LocalReadingTocEntry[] {
    const byIndex: Map<number, LocalReadingTocEntry> = new Map();
    for (const row of previous) byIndex.set(row.index, row);
    return this.catalog(session).map((entry: LocalReadingTocEntry): LocalReadingTocEntry => {
      const retained = byIndex.get(entry.index);
      return {
        ...entry,
        downloadState: retained?.title === entry.title ? retained.downloadState : 'unknown',
        bookmarks: retained?.title === entry.title ? retained.bookmarks : undefined,
      };
    });
  }

  private detail(seed: RemoteReadingBookSeed, name: string): ReadingBookDetail {
    return {
      sourceId: seed.sourceId,
      sourceName: name.trim() || seed.sourceId,
      bookId: seed.bookId,
      sourcePageUrl: seed.detailUrl,
      title: seed.title,
      author: seed.author,
      authorIdentity: seed.authorIdentity,
      sourceVersion: seed.sourceVersion,
      kind: seed.kind,
      coverUrl: seed.coverUrl,
      intro: seed.intro,
      lastChapter: seed.lastChapter,
      contentKind: seed.contentKind,
      mangaPosition: seed.contentKind === 'manga' ? MangaBookPresentation.get(seed.sourceId, seed.bookId) : undefined,
    };
  }

  private sessionDetail(session: RemoteReadingSession, name: string, confirmedCandidate: boolean = false): ReadingBookDetail {
    const previous = this.state.book;
    const retain = previous !== undefined && (previous.contentKind ?? 'text') === (session.contentKind ?? 'text') &&
      (this.sameBook(session, previous) || confirmedCandidate);
    return this.displayDetail({
      sourceId: session.identity.sourceId,
      sourceName: name,
      bookId: session.identity.bookId,
      sourcePageUrl: session.detailUrl,
      ...this.remoteDetail(session.book),
      contentKind: session.contentKind ?? 'text',
      authorIdentity: session.book.authorIdentity,
      sourceVersion: session.sourceVersion,
      mangaPosition: session.contentKind === 'manga' ? MangaBookPresentation.get(session.identity.sourceId, session.identity.bookId) : undefined,
    }, retain);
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

/* ---------------- First-Page Admission ---------------- */

export interface ReaderFirstPageMeasurementLease {
  isCurrent: () => boolean;
  liveLayoutSignature: () => string;
  resumeSuperseded: (measuredLayoutSignature: string) => boolean;
  hasCurrentControlCandidate: () => boolean;
  fail: (error: Error) => void;
}

interface ReaderOrdinaryFirstPage {
  readonly kind: 'ordinary';
  present: () => Promise<void>;
}

interface ReaderDurableFirstPage {
  readonly kind: 'durable';
  persist: (isAdmitted: () => boolean) => Promise<ReadingSessionCommittedProgress>;
  matchesAnchor: (stored: ReadingSessionCommittedProgress) => boolean;
  admitSavedProgress: (stored: ReadingSessionCommittedProgress) => void;
  present: (stored: ReadingSessionCommittedProgress) => void;
}

export type ReaderFirstPagePlan = ReaderOrdinaryFirstPage | ReaderDurableFirstPage;

const INITIAL_ANCHOR_MISMATCH = 'READING_INITIAL_PROGRESS_ANCHOR_MISMATCH';

export async function completeReaderFirstPage(
  lease: ReaderFirstPageMeasurementLease,
  prepare: (measuredLayoutSignature: string) => ReaderFirstPagePlan,
): Promise<void> {
  let measuredLayoutSignature = '';
  try {
    if (!lease.isCurrent()) return;
    measuredLayoutSignature = lease.liveLayoutSignature();
    const plan = prepare(measuredLayoutSignature);
    if (plan.kind === 'ordinary') {
      await plan.present();
      return;
    }
    if (!lease.isCurrent() || lease.resumeSuperseded(measuredLayoutSignature)) return;
    const stored = await plan.persist((): boolean =>
      lease.isCurrent() && measuredLayoutSignature === lease.liveLayoutSignature());
    if (!lease.isCurrent()) return;
    if (!plan.matchesAnchor(stored)) throw new Error(INITIAL_ANCHOR_MISMATCH);
    if (measuredLayoutSignature !== lease.liveLayoutSignature()) {
      plan.admitSavedProgress(stored);
      lease.resumeSuperseded(measuredLayoutSignature);
      return;
    }
    plan.present(stored);
  } catch (error) {
    if ((error as Error).message !== INITIAL_ANCHOR_MISMATCH && lease.resumeSuperseded(measuredLayoutSignature)) return;
    if (lease.isCurrent() || lease.hasCurrentControlCandidate()) lease.fail(error as Error);
  }
}

export interface ReaderMeasuredProgressGateway {
  hasPendingSourceSwitch(): boolean;
  persistPresentedProgress(bookId: string, title: string | undefined, anchor: LocalReadingAnchor,
    layout: CoreReadingLayout, isAdmitted: () => boolean): Promise<ReadingSessionCommittedProgress>;
  persistCanonicalProgress(bookId: string, title: string | undefined, anchor: LocalReadingAnchor,
    layout: CoreReadingLayout, isAdmitted: () => boolean): Promise<ReadingSessionCommittedProgress>;
}

export async function persistReaderMeasuredProgress(
  currentGateway: () => ReaderMeasuredProgressGateway,
  bookId: string,
  title: string | undefined,
  anchor: LocalReadingAnchor,
  layout: CoreReadingLayout,
  isAdmitted: () => boolean,
): Promise<ReadingSessionCommittedProgress> {
  const gateway = currentGateway();
  if (!gateway.hasPendingSourceSwitch()) {
    return gateway.persistPresentedProgress(bookId, title, anchor, layout, isAdmitted);
  }
  return gateway.persistCanonicalProgress(bookId, title, anchor, layout, isAdmitted);
}

export interface ReaderOrdinaryFirstPageReceipt {
  traceIfReaderCurrent: () => boolean;
  isPresentationCurrent: () => boolean;
  layoutIsCurrent: () => boolean;
  requestRemeasurement: () => void;
  ready: () => void;
  failed: (error: Error) => void;
}

export class ReaderOrdinaryFirstPagePersistence {
  private operation: Promise<void> | undefined = undefined;

  pending(): Promise<void> | undefined { return this.operation; }
  release(): void { this.operation = undefined; }

  async persist(
    producer: ReaderProgressProducerHost,
    capture: () => ReaderProgressProducerIntent,
    presentedTurn: boolean,
    receipt: ReaderOrdinaryFirstPageReceipt,
  ): Promise<void> {
    const intent = capture();
    const operation = producer.persistPresented(intent, INITIAL_ANCHOR_MISMATCH).then((): void => {
      if (!receipt.traceIfReaderCurrent()) return;
      if (!receipt.isPresentationCurrent()) return;
      if (!receipt.isPresentationCurrent() || presentedTurn) return;
      if (!receipt.layoutIsCurrent()) {
        receipt.requestRemeasurement();
        return;
      }
      receipt.ready();
    });
    this.operation = operation;
    try {
      await operation;
    } catch (error) {
      receipt.failed(error as Error);
    }
  }
}

/* ---------------- Chapter Opening ---------------- */

export interface ReadingChapterOpeningRequest {
  chapterIndex: number;
  refreshContent: boolean;
  restored: LocalReadingProgress | undefined;
  explicitContext: RemoteReadingPositionContext | undefined;
  prepared: ReadingPreparedChapterBody | undefined;
  layoutReady: Promise<void[]> | undefined;
}

export interface ReadingPreparedChapterBody {
  chapter: ReadingSessionChapter;
  isCurrent: () => boolean;
}

export interface ReadingChapterOpeningLease {
  isCurrent: () => boolean;
  contentCurrent: () => boolean;
  restartPreparedEntry: () => Promise<void>;
}

export type ReadingChapterPositionUpdate =
  | { kind: 'requested'; offset: number }
  | { kind: 'restored'; progress: LocalReadingProgressState };

export interface ReadingChapterOpeningHost {
  loadChapter: (context: RemoteReadingPositionContext | undefined) => Promise<ReadingSessionChapter>;
  chapterReady?: () => void;
  boundaryMode: () => ReadingParagraphBoundaryMode;
  confirmContentMetrics: (chapter: ReadingSessionChapter, map: ReadingSurfaceLayoutMap,
    current: () => boolean) => Promise<boolean>;
  applyPosition: (update: ReadingChapterPositionUpdate) => void;
  admit: (chapter: ReadingSessionChapter, layout: ReadingChapterMeasurementProjection) => void;
  fail: (error: Error) => Promise<void>;
}

export type { ReadingChapterOpeningRequest, ReadingPreparedChapterBody, ReadingChapterOpeningLease, ReadingChapterPositionUpdate, ReadingChapterOpeningHost };

export async function prepareReadingChapterOpening(
  request: ReadingChapterOpeningRequest,
  window: ReadingChapterWindow,
  lease: ReadingChapterOpeningLease,
  host: ReadingChapterOpeningHost,
): Promise<void> {
  try {
    const restored = request.restored;
    const context: RemoteReadingPositionContext | undefined = request.explicitContext ??
      (restored?.bodyVersion !== undefined && restored.processingVersion !== undefined ?
        { bodyVersion: restored.bodyVersion, processingVersion: restored.processingVersion,
          anchors: [{ id: 'restored', offset: restored.chapterOffset }] } : undefined);
    const [chapter] = await Promise.all([
      (request.prepared === undefined ? readReadingWindowChapter(window, request.chapterIndex,
        (): Promise<ReadingSessionChapter> => host.loadChapter(context), request.refreshContent, context) :
        Promise.resolve(request.prepared.chapter))
        .then((loaded: ReadingSessionChapter): ReadingSessionChapter => {
          if (host.chapterReady !== undefined && lease.isCurrent()) host.chapterReady();
          return loaded;
        }),
      request.layoutReady,
    ]);
    if (!lease.isCurrent()) return;
    if (!lease.contentCurrent()) throw new Error('READING_CONTENT_EPOCH_CHANGED');
    if (request.prepared !== undefined && !request.prepared.isCurrent()) {
      await lease.restartPreparedEntry();
      return;
    }
    applyChapterPositionMigration(chapter, context, restored, host.applyPosition);
    const projection = await prepareReadingChapterMeasurement(chapter, host.boundaryMode,
      (): boolean => lease.isCurrent() && lease.contentCurrent());
    if (projection.map.scalarCount() === 0) throw new Error('READING_CONTENT_EMPTY');
    if (!await host.confirmContentMetrics(chapter, projection.map, lease.isCurrent)) return;
    if (!lease.isCurrent()) return;
    if (!lease.contentCurrent()) throw new Error('READING_CONTENT_EPOCH_CHANGED');
    if (request.prepared !== undefined && !request.prepared.isCurrent()) {
      await lease.restartPreparedEntry();
      return;
    }
    host.admit(chapter, projection);
  } catch (error) {
    await host.fail(error as Error);
  }
}

function applyChapterPositionMigration(
  chapter: ReadingSessionChapter,
  context: RemoteReadingPositionContext | undefined,
  restored: LocalReadingProgress | undefined,
  apply: (update: ReadingChapterPositionUpdate) => void,
): void {
  const migration = chapter.positionMigration;
  if (migration === undefined && context?.bodyVersion !== undefined &&
    (chapter.bodyVersion !== context.bodyVersion || chapter.processingVersion !== context.processingVersion)) {
    throw new Error('READING_POSITION_CONTEXT_STALE');
  }
  if (migration?.status !== 'committed' || context?.bodyVersion === undefined) return;
  if (migration.previousBodyVersion !== context.bodyVersion || migration.previousProcessingVersion !== context.processingVersion ||
    migration.bodyVersion !== chapter.bodyVersion || migration.processingVersion !== chapter.processingVersion) {
    throw new Error('READING_POSITION_MIGRATION_IDENTITY_MISMATCH');
  }
  for (const anchor of context.anchors) {
    const mapped = migration.anchors.find((item): boolean => item.id === anchor.id && item.previousOffset === anchor.offset);
    if (mapped === undefined) throw new Error('READING_POSITION_MIGRATION_ANCHOR_MISSING');
    if (anchor.id === 'requested') apply({ kind: 'requested', offset: mapped.offset });
    if (anchor.id === 'restored' && restored !== undefined) {
      apply({
        kind: 'restored',
        progress: {
          kind: 'restored',
          progress: {
            bookId: restored.bookId,
            chapterIndex: restored.chapterIndex,
            chapterOffset: mapped.offset,
            chapterProgress: restored.chapterProgress,
            updatedAt: restored.updatedAt,
            locationRevision: restored.locationRevision,
            bodyVersion: chapter.bodyVersion,
            processingVersion: chapter.processingVersion,
          },
        },
      });
    }
  }
}

export interface ReadingChapterOpeningAnchor {
  offset: number;
  progress: number;
}

export function resolveReadingChapterOpeningAnchor(
  chapter: ReadingSessionChapter,
  map: ReadingSurfaceLayoutMap,
  progressState: LocalReadingProgressState | undefined,
  requestedOffset?: number,
  requestedProgress?: number,
): ReadingChapterOpeningAnchor {
  const restored = progressState?.kind === 'restored' && progressState.progress.chapterIndex === chapter.chapterIndex ?
    progressState.progress : undefined;
  if (requestedOffset === undefined && requestedProgress === undefined && restored === undefined) {
    return { offset: 0, progress: 0 };
  }
  const scalarCount = map.scalarCount();
  let requested = requestedOffset;
  if (requested === undefined && requestedProgress !== undefined) {
    requested = Math.round(normalizeReadingProgressRatio(requestedProgress) * scalarCount);
  }
  if (requested === undefined && restored !== undefined) {
    requested = restored.chapterOffset <= scalarCount ? restored.chapterOffset :
      Math.round(restored.chapterProgress * scalarCount);
  }
  const offset = Math.max(0, Math.min(lastVisibleReadingScalar(chapter.content, map), requested ?? 0));
  return { offset, progress: scalarCount === 0 ? 0 : offset / scalarCount };
}

export function normalizeReadingProgressRatio(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
}

export function lastVisibleReadingScalar(content: string, map: ReadingSurfaceLayoutMap): number {
  const scalarCount = map.scalarCount();
  if (map.residentEnd() < scalarCount) return scalarCount - 1;
  for (let scalar = map.residentEnd() - 1; scalar >= map.residentStart(); scalar -= 1) {
    const startUtf16 = map.utf16ForScalar(scalar);
    const endUtf16 = map.utf16ForScalar(scalar + 1);
    if (content.substring(startUtf16, endUtf16).trim().length > 0) return scalar;
  }
  return 0;
}

/* ---------------- Initial Chapter Orchestration ---------------- */

export type InitialReadingSnapshot = ReadingEntrySnapshot | PreparedReadingEntrySnapshot;

export interface InitialReadingSelection {
  chapterIndex: number | undefined;
  bookmark: ReaderBookmarkAnchorRequest | undefined;
}

export interface InitialReadingOpenRequest {
  chapterIndex: number;
  lifecycleToken: number;
  selectionToken: number;
  offset: number | undefined;
  positionContext: RemoteReadingPositionContext | undefined;
  layoutReady: Promise<void[]>;
  unreadCandidates?: number[];
}

export interface ReadingInitialChapterSelectionPort {
  readonly token: () => number;
  readonly isActive: (lifecycleToken: number, selectionToken: number) => boolean;
  readonly hasFailed: () => boolean;
  readonly target: () => InitialReadingSelection;
  readonly positionContext: (bookmark: ReaderBookmarkAnchorRequest) => RemoteReadingPositionContext | undefined;
}

export interface ReadingInitialChapterSessionPort {
  readonly bookId: () => string;
  readonly isLocal: () => boolean;
  readonly sourceSwitchRequested: () => boolean;
  readonly hasPendingSourceSwitch: () => boolean;
  readonly remoteSession: () => RemoteReadingSession | undefined;
  readonly activeGateway: () => ReadingInitialEntryGateway;
  readonly ensureSession: (lifecycleToken: number, selectionToken: number, discardPreparedSession?: boolean) => Promise<void>;
  readonly retirePreparedSession: () => void;
  readonly waitForContentIdle: () => Promise<void>;
  readonly rematerializeLocalBook?: (isCurrent: () => boolean) => Promise<boolean>;
}

export interface ReadingInitialChapterLayoutPort {
  readonly loadAppearance: (lifecycleToken: number) => Promise<void>;
  readonly loadSettings: (lifecycleToken: number) => Promise<void>;
  readonly paragraphBoundaryMode: () => ReadingParagraphBoundaryMode;
  readonly startTrace: (lifecycleToken: number) => void;
  readonly trace: (phase: string, lifecycleToken: number) => void;
}

export interface ReadingInitialChapterCatalogPort {
  readonly preparedEntry: () => PreparedReadingEntrySnapshot | undefined;
  readonly discardPreparedEntry: () => void;
  readonly clearChapterWindow: () => void;
  readonly loadToc: (isCurrent: () => boolean) => Promise<LocalReadingToc>;
  readonly admitFullToc: (entries: LocalReadingTocEntry[]) => void;
  readonly admitSnapshotToc: (snapshot: InitialReadingSnapshot) => boolean;
  readonly configureChapterWindow: () => void;
  readonly readableToc: () => LocalReadingTocEntry[];
  readonly requireKnownChapter: (chapterIndex: number | undefined) => number;
}

export interface ReadingInitialChapterOpeningPort {
  readonly restoreProgress: (progress: LocalReadingProgressState | undefined, consumedBookmark: ReaderBookmarkAnchorRequest | undefined) => void;
  readonly openInitialChapter: (request: InitialReadingOpenRequest) => Promise<void>;
  readonly fail: (error: Error, lifecycleToken: number) => void;
}

/** Cohesive port groups replacing the 34-method ReadingInitialChapterHost callback bag. */
export interface ReadingInitialChapterPorts {
  readonly selection: ReadingInitialChapterSelectionPort;
  readonly session: ReadingInitialChapterSessionPort;
  readonly layout: ReadingInitialChapterLayoutPort;
  readonly catalog: ReadingInitialChapterCatalogPort;
  readonly opening: ReadingInitialChapterOpeningPort;
}

export async function loadInitialReading(lifecycleToken: number, ports: ReadingInitialChapterPorts): Promise<void> {
  const selectionToken = ports.selection.token();
  ports.layout.startTrace(lifecycleToken);
  const layoutReady = Promise.all([ports.layout.loadAppearance(lifecycleToken), ports.layout.loadSettings(lifecycleToken)])
    .then((loaded: void[]): void[] => {
      ports.layout.trace('layout-ready', lifecycleToken);
      return loaded;
    });
  void layoutReady.catch((): void => {
    // Rejection is observed once inside loadInitialChapter / openInitialChapter.
  });
  try {
    await ports.session.ensureSession(lifecycleToken, selectionToken);
    if (!ports.selection.isActive(lifecycleToken, selectionToken) || ports.selection.hasFailed()) return;
    await loadInitialChapter(lifecycleToken, layoutReady, ports);
  } catch (error) {
    if (ports.selection.isActive(lifecycleToken, selectionToken)) ports.opening.fail(error as Error, lifecycleToken);
  }
}

export async function restartPreparedReadingEntry(
  lifecycleToken: number,
  selectionToken: number,
  layoutReady: Promise<void[]>,
  ports: ReadingInitialChapterPorts,
): Promise<void> {
  ports.session.retirePreparedSession();
  await ports.session.ensureSession(lifecycleToken, selectionToken, true);
  if (ports.selection.isActive(lifecycleToken, selectionToken)) {
    await loadInitialChapter(lifecycleToken, layoutReady, ports);
  }
}

async function loadInitialChapter(
  lifecycleToken: number,
  layoutReady: Promise<void[]>,
  ports: ReadingInitialChapterPorts,
  contentRetryCount: number = 0,
  rematerializeRetried: boolean = false,
): Promise<void> {
  void layoutReady.catch((): void => {
    // Preserved for openInitialChapter while Core/TOC reads run in parallel.
  });
  const selectionToken = ports.selection.token();
  const isCurrent = (): boolean => ports.selection.isActive(lifecycleToken, selectionToken);
  const contentCurrent = ports.session.activeGateway().captureEntryContentValidity?.() ?? ((): boolean => true);
  let attemptedRematerialize = rematerializeRetried;
  const attemptRematerialize = async (): Promise<boolean> => {
    if (attemptedRematerialize || ports.session.rematerializeLocalBook === undefined) return false;
    attemptedRematerialize = true;
    return await ports.session.rematerializeLocalBook(isCurrent) === true;
  };
  const unmaterializedFailure = (): RemoteReadingSourceError => new RemoteReadingSourceError(
    'LOCAL_BOOK_UNMATERIALIZED', localBookRematerializeFailureMessage(ports.session.bookId()));
  try {
    const previous = ports.catalog.preparedEntry();
    if (previous !== undefined && !previous.isCurrent()) {
      await restartPreparedReadingEntry(lifecycleToken, selectionToken, layoutReady, ports);
      return;
    }
    let prepared = ports.catalog.preparedEntry()?.isCurrent() === true ? ports.catalog.preparedEntry() : undefined;
    if ((prepared === undefined || prepared.catalogPending === true) &&
      ports.session.activeGateway().loadEntrySnapshot !== undefined &&
      await tryInitialEntrySnapshot(lifecycleToken, selectionToken, layoutReady, ports)) return;
    if (!isCurrent()) return;
    if (prepared?.catalogPending === true) {
      prepared = undefined;
      ports.catalog.discardPreparedEntry();
    }
    const loadTocWithRecovery = async (): Promise<LocalReadingToc> => {
      let toc: LocalReadingToc | undefined;
      try { toc = await ports.catalog.loadToc(isCurrent); }
      catch (error) { if (!ports.session.isLocal() || !isLocalBookUnmaterializedError(error)) throw error; }
      if (toc !== undefined && (!ports.session.isLocal() || toc.entries.length !== 0)) return toc;
      if (await attemptRematerialize() && isCurrent()) {
        try {
          const restored = await ports.catalog.loadToc(isCurrent);
          if (restored.entries.length > 0) return restored;
        } catch (error) { if (!isLocalBookUnmaterializedError(error)) throw error; }
        throw unmaterializedFailure();
      }
      if (toc === undefined) throw unmaterializedFailure();
      return toc;
    };
    const initialLoad = await Promise.all([
      prepared === undefined ? loadTocWithRecovery() : Promise.resolve(prepared.toc),
      (prepared === undefined ? ports.session.activeGateway().loadProgress(ports.session.bookId(), isCurrent) :
        Promise.resolve(prepared.progress))
        .then((progress: LocalReadingProgressState): LocalReadingProgressState => {
          if (isCurrent()) ports.layout.trace('initial-progress', lifecycleToken);
          return progress;
        }),
    ]);
    if (!isCurrent()) return;
    if (prepared !== undefined && !prepared.isCurrent()) {
      await restartPreparedReadingEntry(lifecycleToken, selectionToken, layoutReady, ports);
      return;
    }
    const pendingPresentation = ports.session.activeGateway().pendingPresentedProgress?.();
    const progress = pendingPresentation ?? initialLoad[1];
    if (pendingPresentation !== undefined) ports.catalog.discardPreparedEntry();
    ports.catalog.admitFullToc(initialLoad[0].entries);
    if (!isCurrent()) return;
    ports.catalog.configureChapterWindow();
    const selection = ports.selection.target();
    const requested = selection.chapterIndex;
    const bookmark = selection.bookmark;
    const context = bookmark === undefined ? undefined : initialBookmarkContext(bookmark, requested, ports);
    const restored = progress.kind === 'restored' ? progress.progress : undefined;
    const target = bookmark?.chapterIndex ?? (requested === undefined ? restored?.chapterIndex : requested);
    const remoteSession = ports.session.remoteSession();
    const tryLeadingEmpty = !ports.session.isLocal() && remoteSession !== undefined &&
      progress.kind === 'missing' && requested === undefined && bookmark === undefined &&
      !ports.session.sourceSwitchRequested() && !ports.session.hasPendingSourceSwitch();
    const unreadCandidates = tryLeadingEmpty && remoteSession !== undefined ?
      readerUnreadDirectoryCandidates(ports.catalog.readableToc(), remoteSession.entries) : [];
    if (tryLeadingEmpty && unreadCandidates.length === 0) {
      throw new RemoteReadingSourceError('SOURCE_TOC_EMPTY', '目录没有可阅读的章节');
    }
    const chapterIndex = ports.catalog.requireKnownChapter(tryLeadingEmpty ? unreadCandidates[0] : target);
    ports.opening.restoreProgress(bookmark !== undefined || requested !== undefined ? undefined : progress, bookmark);
    await ports.opening.openInitialChapter({
      chapterIndex,
      lifecycleToken,
      selectionToken,
      offset: bookmark?.chapterOffset,
      positionContext: context,
      layoutReady,
      unreadCandidates: unreadCandidates.slice(1),
    });
  } catch (error) {
    if (!isCurrent()) return;
    const failure = error as Error;
    if (ports.session.isLocal() && isLocalBookUnmaterializedError(failure)) {
      if (await attemptRematerialize() && isCurrent()) {
        ports.catalog.discardPreparedEntry();
        ports.catalog.clearChapterWindow();
        await loadInitialChapter(lifecycleToken, layoutReady, ports, contentRetryCount, true);
        return;
      }
      ports.opening.fail(failure instanceof RemoteReadingSourceError && failure.kind === 'LOCAL_BOOK_UNMATERIALIZED' ?
        failure : unmaterializedFailure(), lifecycleToken);
      return;
    }
    if (!contentCurrent() && contentRetryCount < 2 &&
      !(failure instanceof RemoteReadingGatewayError && (failure.code === 'storageFailure' || failure.code === 'identityMismatch'))) {
      if (ports.selection.target().bookmark?.directoryTargetProof !== undefined) {
        ports.opening.fail(failure instanceof RemoteReadingGatewayError && failure.code === 'positionContextStale' ?
          failure : new RemoteReadingGatewayError('positionContextStale', 'READING_DIRECTORY_TARGET_STALE'), lifecycleToken);
        return;
      }
      await ports.session.waitForContentIdle();
      if (!isCurrent()) return;
      ports.catalog.discardPreparedEntry();
      ports.catalog.clearChapterWindow();
      await loadInitialChapter(lifecycleToken, layoutReady, ports, contentRetryCount + 1, attemptedRematerialize);
      return;
    }
    ports.opening.fail(failure, lifecycleToken);
  }
}

async function tryInitialEntrySnapshot(
  lifecycleToken: number,
  selectionToken: number,
  layoutReady: Promise<void[]>,
  ports: ReadingInitialChapterPorts,
): Promise<boolean> {
  const gateway = ports.session.activeGateway();
  if (gateway.loadEntrySnapshot === undefined || gateway.hasPendingSourceSwitch()) return false;
  const isCurrent = (): boolean => ports.selection.isActive(lifecycleToken, selectionToken);
  const selection = ports.selection.target();
  const requested = selection.chapterIndex;
  const bookmark = selection.bookmark;
  let pending = gateway.pendingPresentedProgress?.();
  const pendingPosition = pending?.kind === 'restored' ? pending.progress : undefined;
  let context: RemoteReadingPositionContext | undefined;
  if (bookmark !== undefined) {
    context = initialBookmarkContext(bookmark, requested, ports);
  } else if (requested === undefined && pendingPosition?.bodyVersion !== undefined && pendingPosition.processingVersion !== undefined) {
    context = {
      bodyVersion: pendingPosition.bodyVersion,
      processingVersion: pendingPosition.processingVersion,
      anchors: [{ id: 'presented', offset: pendingPosition.chapterOffset }],
    };
  }
  const target = bookmark?.chapterIndex ?? requested ?? pendingPosition?.chapterIndex;
  const prepared = ports.catalog.preparedEntry();
  const usePrepared = prepared?.catalogPending === true && prepared.isCurrent() &&
    bookmark === undefined && requested === undefined && pending === undefined;
  ports.layout.trace(usePrepared ? 'entry-prepared' : 'entry-core-read', lifecycleToken);
  if (!usePrepared) ports.catalog.discardPreparedEntry();
  const readSnapshot = async (chapterIndex?: number, scope?: RemoteReadingPositionContext): Promise<ReadingEntrySnapshot | undefined> => {
    try { return await gateway.loadEntrySnapshot!(chapterIndex, isCurrent, scope, ports.layout.paragraphBoundaryMode()); }
    catch (error) {
      const failure = error as Error;
      if (failure instanceof RemoteReadingGatewayError && failure.code === 'cacheDerivedCorrupt') return undefined;
      throw error;
    }
  };
  let snapshot: InitialReadingSnapshot | undefined = usePrepared ? prepared : await readSnapshot(target, context);
  if (!isCurrent()) return true;
  if (snapshot === undefined && requested === undefined && bookmark === undefined &&
    !ports.session.sourceSwitchRequested() && !gateway.hasPendingSourceSwitch() &&
    pending?.kind === 'restored' && pending.presentationPending === true && pendingPosition?.bodyVersion !== undefined &&
    pendingPosition.processingVersion !== undefined && gateway.awaitPresentedProgressPersistence !== undefined) {
    if (JSON.stringify(gateway.pendingPresentedProgress?.()) !== JSON.stringify(pending)) return false;
    const confirmed = await gateway.awaitPresentedProgressPersistence() ?? pendingPosition;
    if (!isCurrent()) return true;
    if (gateway.pendingPresentedProgress?.() !== undefined || confirmed.chapterIndex !== pendingPosition.chapterIndex ||
      confirmed.chapterOffset !== pendingPosition.chapterOffset || confirmed.bodyVersion !== pendingPosition.bodyVersion ||
      confirmed.processingVersion !== pendingPosition.processingVersion) return false;
    snapshot = await readSnapshot();
    if (!isCurrent()) return true;
    if (snapshot?.resumeOnly !== true || snapshot.progress.kind !== 'restored' ||
      snapshot.chapter.chapterIndex !== confirmed.chapterIndex) return false;
    const restored = snapshot.progress.progress;
    const migration = snapshot.chapter.positionMigration;
    const samePosition = restored.bodyVersion === confirmed.bodyVersion && restored.processingVersion === confirmed.processingVersion &&
      restored.chapterOffset === confirmed.chapterOffset;
    const correctedPosition = migration?.status === 'committed' && migration.previousBodyVersion === confirmed.bodyVersion &&
      migration.previousProcessingVersion === confirmed.processingVersion && migration.progress?.chapterIndex === confirmed.chapterIndex &&
      migration.progress.bodyVersion === restored.bodyVersion && migration.progress.processingVersion === restored.processingVersion &&
      migration.progress.chapterOffset === restored.chapterOffset;
    if (!samePosition && !correctedPosition) return false;
    pending = undefined;
    context = undefined;
  }
  if (snapshot === undefined || !snapshot.isCurrent()) return false;
  if (JSON.stringify(gateway.pendingPresentedProgress?.()) !== JSON.stringify(pending)) return false;
  if (!ports.catalog.admitSnapshotToc(snapshot)) return false;
  ports.catalog.configureChapterWindow();
  ports.opening.restoreProgress(bookmark !== undefined || requested !== undefined ? undefined : pending ?? snapshot.progress, bookmark);
  ports.layout.trace('entry-snapshot', lifecycleToken);
  await ports.opening.openInitialChapter({
    chapterIndex: snapshot.chapter.chapterIndex,
    lifecycleToken,
    selectionToken,
    offset: bookmark?.chapterOffset ?? (snapshot.chapter.documentRange === undefined ? undefined : snapshot.requestedScalar),
    positionContext: context,
    layoutReady,
  });
  return true;
}

function initialBookmarkContext(
  bookmark: ReaderBookmarkAnchorRequest,
  requested: number | undefined,
  ports: ReadingInitialChapterPorts,
): RemoteReadingPositionContext | undefined {
  if (!Number.isSafeInteger(bookmark.chapterOffset) || bookmark.chapterOffset < 0 ||
    (requested !== undefined && requested !== bookmark.chapterIndex)) {
    throw new Error('READING_POSITION_SCOPE_MISMATCH');
  }
  if (!ports.session.isLocal() && bookmark.chapterOffset > 0 && bookmark.positionScope === undefined) {
    throw new Error('READING_POSITION_SCOPE_UNAVAILABLE');
  }
  return ports.selection.positionContext(bookmark);
}

/** Remote unread entry tries at most three readable chapters, in session order. */
export function readerUnreadDirectoryCandidates(
  readableEntries: LocalReadingTocEntry[],
  remoteEntries: RemoteReadingTocEntry[],
): number[] {
  const navigable = new Set<number>(readableEntries.map((entry: LocalReadingTocEntry): number => entry.index));
  const candidates: number[] = [];
  for (const entry of remoteEntries) {
    if (!navigable.has(entry.index) || entry.url.trim().length === 0) continue;
    candidates.push(entry.index);
    if (candidates.length === 3) break;
  }
  return candidates;
}

/* ---------------- Hydration Coordinator ---------------- */

export type ReadingFirstBuild = 'unavailable' | 'ready' | 'deferred' | 'failed';
export type ReadingEntryWindowLane = 'background' | 'foreground';

export interface ReadingCatalogRequest {
  isCurrent: () => boolean;
  load: () => Promise<LocalReadingToc>;
}

interface ReadingEntryWindowOperation {
  chapter: ReadingSessionChapter;
  result: Promise<void>;
}

interface ReadingEntryMount {
  readonly lifecycle: number;
  readonly startupTraceId: number;
}

export interface ReadingFirstFrameReadiness {
  readonly appearanceReady: boolean;
  readonly settingsReady: boolean;
  readonly viewportReady: boolean;
  readonly fontReady: () => boolean;
  readonly sourceSwitchPending: boolean;
  readonly supportsPreparedEntry: () => boolean;
  readonly screenDirection: ReaderScreenDirection;
  readonly width: number;
  readonly height: number;
}

export interface ReadingFirstFrameRead {
  readonly sourceId: string;
  readonly bookId: string;
  readonly requestedChapter: number | undefined;
  readonly bookmark: ReaderBookmarkAnchorRequest | undefined;
  readonly pendingProgress: LocalReadingProgressState | undefined;
  readonly navigationMode: ReaderNavigationMode;
  isCurrent(): boolean;
  windowIsCurrent(): boolean;
  read(chapterIndex: number | undefined, isCurrent: () => boolean,
    context: RemoteReadingPositionContext | undefined): ReadingEntrySnapshot | undefined;
  install(snapshot: ReadingEntrySnapshot): boolean;
  publish(entry: ReadingFirstFrameEntry): void;
  measure(): 'ready' | 'deferred' | 'failed';
  fail(error: Error): void;
}

export interface ReadingFirstFrameEntry {
  readonly snapshot: ReadingEntrySnapshot;
  readonly map: ReadingSurfaceLayoutMap;
  readonly entries: LocalReadingTocEntry[];
  readonly progress: LocalReadingProgressState | undefined;
  readonly requestedScalar: number | undefined;
  readonly bookmarkRequestId: number | undefined;
}

interface ReadingFirstFrameTarget {
  readonly chapterIndex: number | undefined;
  readonly context: RemoteReadingPositionContext | undefined;
}

export interface ReadingEntryCatalogPort {
  pending(): boolean;
  startRequest(): ReadingCatalogRequest;
  currentChapter(): ReadingSessionChapter | undefined;
  resumeOnlyChapterIndex(): number | undefined;
  installCatalog(entries: LocalReadingTocEntry[], current: ReadingSessionChapter): void;
  afterAdmitted(entries: LocalReadingTocEntry[]): void;
  fail(isCurrent: () => boolean): void;
  finish(): void;
  resumePaging(): void;
  reportDeferredFailure(error: Error): void;
}

export interface ReadingEntryWindowPortRequest {
  isCurrent(): boolean;
  complete(isCurrent: () => boolean): Promise<ReadingSessionChapter>;
  boundaryMode(): ReadingParagraphBoundaryMode;
  admit(chapter: ReadingSessionChapter, ranges: ParagraphRange[], map: ReadingSurfaceLayoutMap): void;
}

export interface ReadingEntryHydrationHost {
  isSessionActive(lifecycle: number): boolean;
  readonly chapterWindow: ReadingChapterWindow;
  readonly catalog: ReadingEntryCatalogPort;
  captureWindowSelection(chapter: ReadingSessionChapter): () => boolean;
  captureWindowRequest(chapter: ReadingSessionChapter, lane: ReadingEntryWindowLane): ReadingEntryWindowPortRequest;
  postFrame(run: () => void): void;
  reportWindowFailure(error: Error): void;
}

export interface ReadingEntryDiagnostics {
  now(): number;
  mark(entryId: number, phase: string, status: string): void;
  phase(phase: string, lifecycle: number, elapsedMs: number): void;
  firstBuild(outcome: ReadingFirstBuild, elapsedMs: number): void;
}

const FIRST_PAGE_READY_TIMEOUT_MS = 30_000;
const FIRST_PAGE_COMPLETION_DEADLINE_MS = 10_000;
const FIRST_PAGE_COMPLETION_MAX_RETRIES = 3;

export interface ReadingEntryDeadlineHost {
  set(delay: number, callback: () => void): number;
  clear(handle: number): void;
  visibleBody(): boolean;
  ready(): boolean;
  activeSelection(lifecycle: number, selection: number): boolean;
  completing(): boolean;
  restartMeasurement(): void;
  fail(error: Error, lifecycle: number): void;
}

function preparedEntryUnavailable(input: ReadingFirstFrameReadiness): string {
  if (!input.appearanceReady) return 'appearanceNotReady';
  if (!input.settingsReady) return 'settingsNotReady';
  if (!input.viewportReady) return 'viewportNotReady';
  if (!input.fontReady()) return 'fontNotReady';
  if (input.sourceSwitchPending) return 'sourceSwitchPending';
  if (!input.supportsPreparedEntry()) return 'capabilityUnavailable';
  if ((input.screenDirection === 'portrait' && input.width > input.height) ||
    (input.screenDirection === 'landscape' && input.height > input.width)) return 'orientationNotReady';
  return '';
}

function firstFrameTarget(input: ReadingFirstFrameRead): ReadingFirstFrameTarget | undefined {
  const bookmark = input.bookmark;
  const requested = input.requestedChapter;
  if (bookmark !== undefined) {
    if (!Number.isSafeInteger(bookmark.chapterOffset) || bookmark.chapterOffset < 0 ||
      (requested !== undefined && requested !== bookmark.chapterIndex) ||
      (bookmark.chapterOffset > 0 && bookmark.positionScope === undefined)) return undefined;
    return {
      chapterIndex: bookmark.chapterIndex,
      context: createRequestedRemoteReadingPositionContext(
        input.sourceId, input.bookId, bookmark.chapterIndex, bookmark.chapterOffset, bookmark.positionScope,
        bookmark.directoryTargetProof),
    };
  }
  if (requested !== undefined) return { chapterIndex: requested, context: undefined };
  const position = input.pendingProgress?.kind === 'restored' ? input.pendingProgress.progress : undefined;
  if (position === undefined) return { chapterIndex: undefined, context: undefined };
  if (position.bodyVersion === undefined || position.processingVersion === undefined) return undefined;
  return {
    chapterIndex: position.chapterIndex,
    context: {
      bodyVersion: position.bodyVersion,
      processingVersion: position.processingVersion,
      anchors: [{ id: 'presented', offset: position.chapterOffset }],
    },
  };
}

class ReaderEntryDeadline {
  private readonly host: ReadingEntryDeadlineHost;
  private pending: { handle: number } | undefined;

  constructor(host: ReadingEntryDeadlineHost) { this.host = host; }

  armed(): boolean { return this.pending !== undefined; }

  arm(delay: number, callback: () => void): void {
    this.cancel();
    const next = { handle: -1 };
    this.pending = next;
    next.handle = this.host.set(delay, (): void => {
      if (this.pending !== next) return;
      this.pending = undefined;
      callback();
    });
  }

  cancel(): void {
    const pending = this.pending;
    this.pending = undefined;
    if (pending !== undefined) this.host.clear(pending.handle);
  }
}

export class ReadingEntryHydrationCoordinator {
  private mount: ReadingEntryMount | undefined = undefined;
  private traceStartedAt: number = -1;
  private traceDelivered: boolean = false;
  private catalogTask: Promise<void> | undefined = undefined;
  private catalogFrameQueued: boolean = false;
  private readonly persistence: ReaderOrdinaryFirstPagePersistence = new ReaderOrdinaryFirstPagePersistence();
  private queuedWindow: ReadingSessionChapter | undefined;
  private activeWindow: ReadingEntryWindowOperation | undefined;
  private readonly readyDeadline: ReaderEntryDeadline;
  private readonly completionDeadline: ReaderEntryDeadline;
  private completionRetries: number = 0;
  private readonly host: ReadingEntryHydrationHost;
  private readonly deadlines: ReadingEntryDeadlineHost;
  private readonly diagnostics: ReadingEntryDiagnostics;

  constructor(host: ReadingEntryHydrationHost, diagnostics: ReadingEntryDiagnostics, deadlines: ReadingEntryDeadlineHost) {
    this.host = host;
    this.diagnostics = diagnostics;
    this.deadlines = deadlines;
    this.readyDeadline = new ReaderEntryDeadline(deadlines);
    this.completionDeadline = new ReaderEntryDeadline(deadlines);
  }

  beginMount(lifecycle: number, startupTraceId: number): void {
    this.retireMount();
    this.mount = { lifecycle, startupTraceId };
  }

  retireMount(): void {
    this.mount = undefined;
    this.traceStartedAt = -1;
    this.traceDelivered = false;
    this.catalogFrameQueued = false;
    this.catalogTask = undefined;
    this.queuedWindow = undefined;
    this.activeWindow = undefined;
    this.cancelReadyDeadline();
    this.cancelCompletionDeadline();
    this.resetCompletionRetries();
  }

  startAsyncEntry(lifecycle: number, ports: ReadingInitialChapterPorts): Promise<void> {
    if (this.mount?.lifecycle !== lifecycle) return Promise.resolve();
    return loadInitialReading(lifecycle, ports);
  }

  restartPreparedEntry(lifecycle: number, selection: number, layoutReady: Promise<void[]>,
    ports: ReadingInitialChapterPorts): Promise<void> {
    if (this.mount?.lifecycle !== lifecycle) return Promise.resolve();
    return restartPreparedReadingEntry(lifecycle, selection, layoutReady, ports);
  }

  ensureReadyDeadline(lifecycle: number, selection: number): void {
    if (!this.deadlines.visibleBody() && !this.deadlines.ready() && !this.readyDeadline.armed()) {
      this.armReadyDeadline(lifecycle, selection);
    }
  }

  armReadyDeadline(lifecycle: number, selection: number): void {
    const mount = this.mount;
    if (mount?.lifecycle !== lifecycle || this.deadlines.visibleBody()) return;
    this.readyDeadline.arm(FIRST_PAGE_READY_TIMEOUT_MS, (): void => {
      if (!this.isMounted(mount)) return;
      if (!this.deadlines.activeSelection(lifecycle, selection) || this.deadlines.ready() || this.deadlines.visibleBody()) return;
      this.deadlines.fail(new Error('PAGINATION_FIRST_PAGE_READY_TIMEOUT'), lifecycle);
    });
  }

  cancelReadyDeadline(): void { this.readyDeadline.cancel(); }

  armCompletionDeadline(): void {
    const mount = this.mount;
    if (mount === undefined) return;
    this.completionDeadline.arm(FIRST_PAGE_COMPLETION_DEADLINE_MS, (): void => {
      if (!this.isMounted(mount)) return;
      if (!this.deadlines.completing()) return;
      if (this.completionRetries >= FIRST_PAGE_COMPLETION_MAX_RETRIES) {
        this.resetCompletionRetries();
        this.deadlines.fail(new Error('READING_FIRST_PAGE_COMPLETION_TIMEOUT'), mount.lifecycle);
        return;
      }
      this.completionRetries += 1;
      this.deadlines.restartMeasurement();
      this.armCompletionDeadline();
    });
  }

  cancelCompletionDeadline(): void { this.completionDeadline.cancel(); }
  resetCompletionRetries(): void { this.completionRetries = 0; }

  startTrace(lifecycle: number): void {
    if (this.mount?.lifecycle !== lifecycle) return;
    this.traceStartedAt = this.diagnostics.now();
    this.traceDelivered = false;
  }

  trace(lifecycle: number, phase: string): void {
    try {
      if (this.mount?.lifecycle !== lifecycle || this.traceStartedAt < 0 || this.traceDelivered) return;
      this.mark(phase, 'event');
      this.diagnostics.phase(phase, lifecycle, this.elapsed());
    } catch (_traceErr) { /* Diagnostics must not release a first-page admission barrier. */ }
  }

  finishTrace(lifecycle: number): void {
    if (this.mount?.lifecycle === lifecycle) this.traceDelivered = true;
  }

  restoreFirstFrame(lifecycle: number, readiness: ReadingFirstFrameReadiness,
    capture: () => ReadingFirstFrameRead): ReadingFirstBuild {
    const mount = this.mount;
    if (mount?.lifecycle !== lifecycle) return 'unavailable';
    const unavailable = preparedEntryUnavailable(readiness);
    if (unavailable.length > 0) {
      this.mark('prepared-admission', unavailable);
      return 'unavailable';
    }
    let accepted: ReadingFirstFrameRead | undefined;
    try {
      const request = capture();
      const target = firstFrameTarget(request);
      if (target === undefined) return 'unavailable';
      const isCurrent = (): boolean => this.isMounted(mount) && request.isCurrent();
      this.startTrace(lifecycle);
      this.trace(lifecycle, 'persisted-entry-read');
      const snapshot = request.read(target.chapterIndex, isCurrent, target.context);
      if (snapshot === undefined || !snapshot.isCurrent() || !isCurrent() || !request.windowIsCurrent()) return 'unavailable';
      const chapter = snapshot.chapter;
      const map = readingChapterLayoutMap(chapter);
      if (map.scalarCount() === 0 || (request.navigationMode === 'continuous' &&
        chapter.images.some((image: ReadingSessionImage): boolean => !hasKnownReadingImageGeometry(image)))) return 'unavailable';
      const entries = readingEntryToc(snapshot);
      if (!request.install(snapshot)) return 'unavailable';
      accepted = request;
      const bookmark = request.bookmark;
      request.publish({
        snapshot,
        map,
        entries,
        progress: bookmark !== undefined || request.requestedChapter !== undefined ?
          undefined : request.pendingProgress ?? snapshot.progress,
        requestedScalar: bookmark?.chapterOffset ?? snapshot.requestedScalar,
        bookmarkRequestId: bookmark?.requestId,
      });
      this.trace(lifecycle, 'persisted-entry-decoded');
      const outcome = request.measure();
      if (this.isMounted(mount)) {
        this.mark('first-build', outcome);
        this.diagnostics.firstBuild(outcome, this.elapsed());
      }
      return outcome;
    } catch (error) {
      if (accepted !== undefined) {
        if (this.isMounted(mount)) accepted.fail(error as Error);
        return 'failed';
      }
      this.trace(lifecycle, 'persisted-entry-rejected');
      return 'unavailable';
    }
  }

  completeFirstPage(lifecycle: number, lease: ReaderFirstPageMeasurementLease,
    prepare: (layoutSignature: string) => ReaderFirstPagePlan): Promise<void> {
    if (this.mount?.lifecycle !== lifecycle) return Promise.resolve();
    return completeReaderFirstPage(lease, prepare);
  }

  firstPageRoute(hasPresentation: boolean, directSelection: boolean, sourceSwitch: boolean,
    pendingSourceSwitch: () => boolean, ordinaryPage: () => boolean): 'cold' | 'ordinaryTurn' | 'durable' {
    if (!hasPresentation && !directSelection && !sourceSwitch && !pendingSourceSwitch()) return 'cold';
    return ordinaryPage() ? 'ordinaryTurn' : 'durable';
  }

  persistFirstPage(lifecycle: number, producer: ReaderProgressProducerHost,
    capture: () => ReaderProgressProducerIntent, presentedTurn: boolean,
    receipt: ReaderOrdinaryFirstPageReceipt): Promise<void> {
    const mount = this.mount;
    return this.persistence.persist(producer, capture, presentedTurn, {
      traceIfReaderCurrent: (): boolean => {
        if (mount === undefined || mount.lifecycle !== lifecycle || !this.isMounted(mount) || !receipt.traceIfReaderCurrent()) {
          return false;
        }
        this.trace(lifecycle, 'first-persist');
        return true;
      },
      isPresentationCurrent: receipt.isPresentationCurrent,
      layoutIsCurrent: receipt.layoutIsCurrent,
      requestRemeasurement: receipt.requestRemeasurement,
      ready: receipt.ready,
      failed: receipt.failed,
    });
  }

  releaseFirstPagePersistence(): void { this.persistence.release(); }

  scheduleWindow(chapter: ReadingSessionChapter | undefined, navigation: ReaderNavigationMode,
    continuousPositionReady: boolean): void {
    const mount = this.mount;
    if (mount === undefined || chapter?.documentRange === undefined || this.activeWindow?.chapter === chapter ||
      this.queuedWindow === chapter || (navigation === 'continuous' && !continuousPositionReady)) return;
    this.queuedWindow = chapter;
    const current = this.host.captureWindowSelection(chapter);
    this.host.postFrame((): void => {
      if (!this.isMounted(mount)) return;
      if (this.queuedWindow === chapter) this.queuedWindow = undefined;
      if (current()) void this.expandWindow(chapter, 'background').catch((error: Error): void =>
        this.host.reportWindowFailure(error));
    });
  }

  async expandWindow(chapter: ReadingSessionChapter, lane: ReadingEntryWindowLane = 'foreground'): Promise<void> {
    const mount = this.mount;
    if (mount === undefined || chapter.documentRange === undefined) return;
    const active = this.activeWindow;
    if (active !== undefined && active.chapter === chapter) return active.result;
    const request = this.host.captureWindowRequest(chapter, lane);
    const current = (): boolean => this.isMounted(mount) && request.isCurrent();
    const result = completeReadingEntryWindow(request.complete(current), chapter, current, {
      firstPagePersistence: (): Promise<void> | undefined => this.persistence.pending(),
      boundaryMode: (): ReadingParagraphBoundaryMode => request.boundaryMode(),
      admit: (expanded: ReadingSessionChapter, ranges: ParagraphRange[], map: ReadingSurfaceLayoutMap): void =>
        request.admit(expanded, ranges, map),
    });
    const operation: ReadingEntryWindowOperation = { chapter, result };
    this.activeWindow = operation;
    try { await result; }
    finally { if (this.activeWindow === operation) this.activeWindow = undefined; }
  }

  catalogInFlight(): boolean { return this.catalogTask !== undefined; }

  scheduleCatalog(): void {
    const mount = this.mount;
    const catalog = this.host.catalog;
    if (mount === undefined || !catalog.pending() || this.catalogInFlight() || this.catalogFrameQueued) return;
    this.catalogFrameQueued = true;
    this.host.postFrame((): void => {
      if (!this.isMounted(mount)) return;
      this.catalogFrameQueued = false;
      if (!this.host.isSessionActive(mount.lifecycle)) return;
      void this.hydrateCatalog().catch((error: Error): void => catalog.reportDeferredFailure(error));
    });
  }

  async hydrateCatalog(): Promise<void> {
    const mount = this.mount;
    const catalog = this.host.catalog;
    if (mount === undefined || !catalog.pending()) return;
    if (this.catalogTask !== undefined) return this.catalogTask;
    const window = this.host.chapterWindow;
    const request = catalog.startRequest();
    const isCurrent = (): boolean => this.isMounted(mount) && request.isCurrent();
    const operation = request.load().then((toc: LocalReadingToc): void => {
      if (!isCurrent()) return;
      const current = catalog.currentChapter();
      if (current === undefined || !toc.entries.some((entry: LocalReadingTocEntry): boolean =>
        entry.index === current.chapterIndex &&
        (entry.navigable !== false || entry.index === catalog.resumeOnlyChapterIndex()))) {
        throw new Error('READING_CATALOG_CURRENT_CHAPTER_MISSING');
      }
      const retained = retainedChapterBodies(window, undefined);
      catalog.installCatalog(toc.entries, current);
      readmitNeighbours(window, retained, current.chapterIndex);
      catalog.afterAdmitted(toc.entries);
    });
    this.catalogTask = operation;
    try { await operation; }
    catch (error) {
      catalog.fail(isCurrent);
      if (error instanceof Error) throw error;
      throw new Error(errorMessageOf(error));
    } finally {
      if (this.catalogTask === operation) {
        this.catalogTask = undefined;
        catalog.finish();
      }
    }
    if (isCurrent()) catalog.resumePaging();
  }

  private isMounted(mount: ReadingEntryMount | undefined): boolean {
    return mount !== undefined && this.mount === mount;
  }

  private mark(phase: string, status: string): void {
    const entryId = this.mount?.startupTraceId ?? 0;
    if (entryId > 0) this.diagnostics.mark(entryId, phase, status);
  }

  private elapsed(): number { return Math.max(0, this.diagnostics.now() - this.traceStartedAt); }
}

export interface ReadingCatalogProtectedWindow {
  bodies: (ReadingSessionChapter | undefined)[];
  discardUnprotectedPreparations(): void;
}

export interface ReadingObservedCatalogHost {
  catalogPending(): boolean;
  currentToc(): LocalReadingTocEntry[];
  protectedWindow(): ReadingCatalogProtectedWindow;
  admitSession(): boolean;
  beginCatalogUpdate(): void;
  installCatalog(entries: LocalReadingTocEntry[], current: ReadingSessionChapter): void;
  afterAdmitted(): void;
}

export function admitObservedReadingCatalog(
  session: RemoteReadingSession,
  ownerSession: RemoteReadingSession | undefined,
  current: ReadingSessionChapter,
  sourceId: string,
  bookId: string,
  window: ReadingChapterWindow,
  host: ReadingObservedCatalogHost,
): void {
  const alreadyInstalled = sameRemoteSessionEvidence(ownerSession, session);
  if (alreadyInstalled && !host.catalogPending() && host.currentToc().length === session.entries.length) return;
  if (alreadyInstalled) {
    if (host.currentToc().length > session.entries.length) return;
    for (let position = 0; position < host.currentToc().length; position += 1) {
      const before = host.currentToc()[position];
      const after = host.catalogPending() ? session.entries.find((item): boolean => item.index === before.index) : session.entries[position];
      if (after === undefined || before.index !== after.index || before.title !== after.title ||
        (before.navigable !== false) !== (after.url.trim().length > 0)) return;
    }
  }
  const protection = host.protectedWindow();
  const protectedIndexes = new Set<number>();
  for (const body of protection.bodies) {
    if (body === undefined) continue;
    const entry = session.entries.find((item): boolean => item.index === body.chapterIndex);
    if (body.sourceId !== sourceId || body.bookId !== bookId || entry === undefined ||
      entry.url.trim().length === 0 || body.chapterUrl !== entry.url ||
      (alreadyInstalled && body.chapterTitle !== entry.title)) return;
    protectedIndexes.add(body.chapterIndex);
  }
  if (!host.admitSession()) return;
  const retained = retainedChapterBodies(window, alreadyInstalled ? protectedIndexes : undefined);
  if (alreadyInstalled) protection.discardUnprotectedPreparations();
  host.beginCatalogUpdate();
  host.installCatalog(session.entries.map((item): LocalReadingTocEntry => ({
    index: item.index,
    title: item.title,
    displayTitle: item.displayTitle,
    isVip: item.isVip,
    isPay: item.isPay,
    contextTitle: item.contextTitle,
    level: item.level,
    navigable: item.navigable !== false && item.url.trim().length > 0,
    downloadState: 'unknown',
  })), current);
  readmitNeighbours(window, retained, current.chapterIndex);
  host.afterAdmitted();
}

function retainedChapterBodies(
  window: ReadingChapterWindow,
  protectedIndexes: ReadonlySet<number> | undefined,
): (ReadingSessionChapter | undefined)[] {
  const indexes = window.retainedChapterIndexes();
  const retained = protectedIndexes === undefined ? indexes : indexes.filter((index: number): boolean => protectedIndexes.has(index));
  return retained.map((index: number): ReadingSessionChapter | undefined => window.get(index));
}

function readmitNeighbours(
  window: ReadingChapterWindow,
  retained: (ReadingSessionChapter | undefined)[],
  currentChapterIndex: number,
): void {
  for (const chapter of retained) {
    if (chapter !== undefined && chapter.chapterIndex !== currentChapterIndex) window.admitNeighbour(chapter);
  }
}
