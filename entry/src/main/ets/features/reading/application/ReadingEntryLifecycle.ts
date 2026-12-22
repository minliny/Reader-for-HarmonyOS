import { readerForegroundWork } from '../../../common/ReaderForegroundWork';
import { registerLibraryActivationCacheReset } from '../../../common/ReaderLibraryActivationRegistry';
import type { ChapterPayDecision } from '../../../common/reading/ChapterPayActionPolicy';
import hilog from '@ohos.hilog';
import type { JsonObject } from '@reader/core-harmony';
import { bookCoverDisplayUrl } from '../../../app/library/BookCoverDisplay';
import type { CoverResolveResult } from '../../../app/library/CoverDecodeGateway';
import { ReaderCoreGateway, type ShelfBook } from '../../../app/ReaderCoreGateway';
import { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import { BookshelfFlowGateway, bookshelfLibraryClock } from '../../bookshelf/application/BookshelfFlowGateway';
import { LocalBookImportGateway } from '../../bookshelf/application/LocalBookImportGateway';
import { MangaAdmissionGateway } from '../../manga/application/MangaAdmissionGateway';
import { SourceGateway } from '../../source/application/SourceGateway';
import { bookshelfSourceDisplayName, bookshelfSourceNameNeedsLookup } from '../../../common/BookshelfSourceNameProjection';
import { errorMessageOf } from '../../../common/ErrorMessage';
import { MangaBookPresentation } from '../../../common/MangaBookPresentation';
import { LOCAL_SOURCE_ID, type LocalReadingTocEntry } from '../../../common/reading/LocalReadingFlowTypes';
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
} from '../../../common/reading/ReadingFlowTypes';
import { ChapterPayDeclinedError, RemoteChapterCacheRefreshError } from '../../../common/reading/RemoteReadingErrors';
import {
  captureRemotePositionContext,
  type RemoteReadingPositionContext,
} from '../../../common/reading/RemoteReadingPositionMigration';
import { registerReaderSourceActionHandler } from '../../../ui/feedback/ReaderTransientFeedback';
import { isDefaultCoverUrl, resolveEffectiveCover } from '../../../common/reading/CoverChangePolicy';
import type { CoverCommitReceipt } from './CoverChangeGateway';
import { ReaderDirectoryHost, type ReaderDirectoryOperation } from './ReaderDirectoryHost';
import type { ReadingEntrySeed } from './ReadingEntryPreparation';
import { ReadingOfflineGateway } from './ReadingOfflineGateway';
import { BookmarkOperationIntentStore } from './ReadingLegacyOperationDrain';
import { ReadingPositionGateway } from './ReadingPositionGateway';
import { ReadingPrefetchHost } from './ReadingPrefetchHost';
import { requireObject, optionalString } from '../../../common/reading/ReadingRpcCodec';
import { ReadingSessionGateway } from './ReadingSessionGateway';
import {
  isLocalBookUnmaterializedError,
  remoteReadingFailureKindOf,
  verdictForFailureKind,
  type RemoteContentVerdict,
} from '../../../common/reading/RemoteContentAdmission';
import {
  mergeReadingDownloadStates,
  preparedRemoteChapterMatches,
  preparedRemoteChapterPositionMatches,
  remoteReadingDirectoryRow,
  sameRemoteSessionEvidence,
  withPreparedRemoteChapter,
} from './RemoteReadingEvidence';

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
export interface DirectoryPositionProjection {
  chapterIndex: number;
  chapterProgress: number;
  chapterOffset: number;
}

export interface ReadingEntryLease {
  afterDetailLayout: () => Promise<void>;
  isCurrent: () => boolean;
  projectionAllowed: () => boolean;
  currentDirectory: () => LocalReadingTocEntry[];
  offlineGeneration: () => number;
  membership: () => ReadingEntryMembership;
  changed: (snapshot: ReadingEntryLifecycleSnapshot) => void;
  bookmarkAdmission?: (enabled: boolean) => void;
  bookmarkOperation?: (operation: ReaderDirectoryOperation) => void;
  confirmChapterPay?: ChapterPayDecision;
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
interface ReadingDetailCoverRequest {
  readonly key: string;
}

interface ReadingDetailDecodedCover {
  readonly assetKey: string;
  readonly imageUrl: string;
  readonly fileUri: string;
  readonly transferId: string;
}

export class ReadingEntryHost {
  static recoverRetainedLocalBook(runtime: ReaderRuntimeOwner, bookId: string,
    current: () => boolean, title?: string): Promise<boolean> {
    if (!current()) return Promise.resolve(false);
    return new LocalBookImportGateway(runtime).rematerializeRetainedLocalBook(bookId, title);
  }

  private static readonly hosts: WeakMap<ReaderRuntimeOwner, ReadingEntryHost> = new WeakMap();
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
  private bypassedPrimaryCoverUrl: string | undefined;
  private fallbackCoverUrl: string | undefined;
  private decodedCover: ReadingDetailDecodedCover | undefined;
  private coverRequest: ReadingDetailCoverRequest | undefined;
  private sourceActionUnregister: (() => void) | undefined;
  private directoryProjectionStarted: boolean = false;

  constructor(runtime: ReaderRuntimeOwner = ReaderRuntimeOwner.current()) {
    this.runtime = runtime;
    this.registerSourceActions();
  }

  static forRuntime(runtime: ReaderRuntimeOwner = ReaderRuntimeOwner.current()): ReadingEntryHost {
    if (!ReaderRuntimeOwner.isCurrent(runtime)) throw new Error('READING_ENTRY_OWNER_RETIRED');
    let host = ReadingEntryHost.hosts.get(runtime);
    if (host === undefined) {
      host = new ReadingEntryHost(runtime);
      ReadingEntryHost.hosts.set(runtime, host);
      const owned = host;
      registerLibraryActivationCacheReset((): void => owned.retire(), runtime);
      readerForegroundWork(runtime).onClose((): void => owned.retire());
    }
    host.registerSourceActions();
    return host;
  }

  private registerSourceActions(): void {
    this.sourceActionUnregister ??= registerReaderSourceActionHandler(
      (action: string, sourceId: string | undefined): boolean => this.handleSourceAction(action, sourceId));
  }

  snapshot(): ReadingEntryLifecycleSnapshot { return { ...this.state }; }

  // Only the live entry owns the decoded transfer. Navigation retains its input URL,
  // including a search fallback chosen after the primary cover failed.
  retainedBook(book: ReadingBookDetail | undefined): ReadingBookDetail | undefined {
    const decoded = this.decodedCover;
    return book !== undefined && decoded !== undefined && book.displayCoverUrl === decoded.fileUri
      ? { ...book, displayCoverUrl: decoded.imageUrl } : book;
  }

  retire(retireShelfPreparation: boolean = true): void {
    this.sourceActionUnregister?.();
    this.sourceActionUnregister = undefined;
    this.lease = undefined;
    this.state = {
      ...this.state,
      book: this.retainedBook(this.state.book),
      scopeId: this.state.scopeId + 1,
      candidateAdmissionActive: false,
      catalogLoading: false,
    };
    this.probeGeneration += 1;
    if (retireShelfPreparation) this.preparationGeneration += 1;
    this.resetEntryProjections();
    this.replay = undefined;
    this.displayCoverUrl = undefined;
    this.bypassedPrimaryCoverUrl = undefined;
    this.fallbackCoverUrl = undefined;
    this.releaseDecodedCover();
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
      ...this.bookMetadata(selection),
      contentKind: selection.contentKind,
    }, true, '正在读取本地目录…', undefined, undefined, [], undefined, !resumeImmediately);
    if (resumeImmediately) return;
    const activation = this.runtime.currentLibraryActivationChecker();
    const current = (): boolean => activation() && this.runtime.admitsDirectoryState() && this.isCurrent(scope, lease);
    let attemptedRematerialize = false;
    const attemptRematerialize = async (): Promise<boolean> => {
      if (attemptedRematerialize) return false;
      attemptedRematerialize = true;
      return ReadingEntryHost.recoverRetainedLocalBook(this.runtime, selection.bookId, current, selection.title);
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
          loadingMessage: toc.length === 0 ? LocalBookImportGateway.rematerializeFailureMessage(selection.bookId) : '',
          verdict: toc.length === 0 ? 'contentUnavailable' : 'readable',
        };
        this.publish(scope, lease);
        if (toc.length > 0) await this.projectDirectory(scope);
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
    const current = (): boolean => this.isCurrent(scope, lease);
    const coordinator = this.runtime.bookAcquisitions();
    const suppliedSession = async (): Promise<RemoteReadingSession | undefined> => {
      const session = input.validatedSession;
      return session !== undefined && this.sameBook(session, seed) &&
        (session.contentKind ?? 'text') === (seed.contentKind ?? 'text') &&
        await coordinator.hasCurrentCatalogProjection(session, current) ? session : undefined;
    };
    if (input.resumeImmediately && !untypedShelf) {
      if (input.shelfSnapshot !== undefined && this.runtime.mangaProbes?.network?.matches(seed.sourceId, seed.bookId) !== true) {
        void Promise.resolve().then((): void => {
          if (current()) {
            this.runtime.readingEntryPreparations().noteReadingPreparationIntent(seed.sourceId, seed.bookId);
          }
        });
      }
      const session = await suppliedSession();
      if (session !== undefined) {
        this.install(session);
        this.state = { ...this.state, toc: this.catalog(session), catalogLoading: false };
        this.publish(scope, lease);
      }
      return;
    }
    const admissionStartedAt = Date.now();
    let admissionMeasured = false;
    const seeds: RemoteReadingBookSeed[] = [seed, ...(input.fallbackSeeds ?? [])];
    const names: string[] = [input.sourceName, ...(input.fallbackSourceNames ?? [])];
    const candidates = seeds.map((candidate): BookAcquisitionCandidate => input.candidates?.find(row =>
      row.seed.sourceId === candidate.sourceId && row.seed.bookId === candidate.bookId) ??
      { seed: candidate, catalogReady: false, failed: false });
    let shelf = input.shelfSnapshot;
    let group = false;
    try {
      // Search has already published the selected book. Wait for its route layout,
      // then recheck ownership before dispatching any membership or catalog work.
      if (input.fromSearch) await lease.afterDetailLayout();
      else await Promise.resolve();
      if (!current()) return;
      ReadingPrefetchHost.forRuntime(this.runtime).noteCatalogRefresh(seed, input.shelfSnapshot?.lastCheckAt);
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
      const supplied = input.validatedSession?.contentKind === 'manga' ? undefined : await suppliedSession();
      const admission = supplied !== undefined && preparedRemoteChapterMatches(
        supplied.preparedChapter, supplied, undefined, coordinator.readingProjectionRevision(supplied.identity.sourceId, supplied.identity.bookId)) ?
        { session: supplied, backgroundRefresh: undefined } : group ?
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
    if (lease === undefined || replay === undefined || !this.isCurrent(this.state.scopeId, lease)) return;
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
        ...this.bookMetadata(book),
        authorIdentity: book.authorIdentity,
        contentKind: book.contentKind,
        sourceVersion: book.sourceVersion,
      } : undefined);
    const scope = this.begin(lease, book, inBookshelf, '', seed, session, toc, undefined, false);
    if (book.sourceId !== LOCAL_SOURCE_ID && bookshelfSourceNameNeedsLookup(book.sourceId, book.sourceName)) {
      void this.resolveSourceName(session, scope, lease);
    }
    const directory = this.directoryHost();
    if (this.isCurrent(scope, lease)) lease.bookmarkAdmission?.(directory?.bookmarkWriteEnabled() ?? false);
  }

  async loadDirectoryPosition(
    sourceId: string,
    bookId: string,
    isCurrent: () => boolean,
  ): Promise<DirectoryPositionProjection | undefined> {
    const lease = this.lease;
    const scope = this.state.scopeId;
    if (lease === undefined) return undefined;
    const current = (): boolean => this.isCurrent(scope, lease) && isCurrent() && this.state.book?.sourceId === sourceId &&
      this.state.book?.bookId === bookId && (this.state.book.contentKind === undefined || this.state.book.contentKind === 'text');
    if (!current()) return undefined;
    const state = await new ReadingPositionGateway(this.runtime).read({ sourceId, bookId }, current);
    if (!current()) return undefined;
    return state.kind === 'restored'
      ? {
          chapterIndex: state.progress.chapterIndex,
          chapterProgress: state.progress.chapterProgress,
          chapterOffset: Number.isFinite(state.progress.chapterOffset)
            ? Math.max(0, Math.floor(state.progress.chapterOffset))
            : 0,
        }
      : { chapterIndex: -1, chapterProgress: -1, chapterOffset: 0 };
  }

  acceptSession(session: RemoteReadingSession | undefined, readableRevision?: number,
    projection?: BookAcquisitionDetailProjection): void {
    const lease = this.lease;
    const scope = this.state.scopeId;
    if (lease === undefined || !this.isCurrent(scope, lease)) return;
    if (session !== undefined && this.state.book !== undefined && !this.sameBook(session, this.state.book)) return;
    this.install(session, readableRevision, projection);
    this.publish(scope, lease);
  }

  readerSessionReady(session: RemoteReadingSession, refreshDirectoryDisplay: boolean = false): boolean {
    const lease = this.lease;
    const scope = this.state.scopeId;
    const book = this.state.book;
    if (lease === undefined || book === undefined || !this.isCurrent(scope, lease) || !this.sameBook(session, book)) return false;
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
    if (lease === undefined || session?.contentKind !== 'manga' || !this.isCurrent(scope, lease)) return Promise.resolve();
    if (this.mangaDisplayRefreshSession === session && this.mangaDisplayRefreshTask !== undefined) return this.mangaDisplayRefreshTask;
    if (!forceRead && this.mangaDisplayRefreshedSession === session) return Promise.resolve();
    const generation = this.state.sessionGeneration;
    const current = (): boolean => this.isCurrent(scope, lease) && generation === this.state.sessionGeneration && this.state.session === session;
    const allowNetwork = allowCatalogNetwork && session.acquisitionMode !== 'offline' &&
      this.runtime.mangaProbes?.network?.matches(session.identity.sourceId, session.identity.bookId) !== true;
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
    if (lease === undefined || this.directoryProjectionStarted || !this.isCurrent(scope, lease)) return undefined;
    return (): void => {
      if (this.isCurrent(scope, lease) && generation === this.state.sessionGeneration && !this.directoryProjectionStarted) {
        void this.projectDirectory(scope);
      }
    };
  }

  async probe(scope: number, preferredChapterIndex?: number, positionContext?: RemoteReadingPositionContext): Promise<number | undefined> {
    const lease = this.lease;
    const session = this.state.session;
    if (lease === undefined || session === undefined) return undefined;
    const current = (): boolean => this.isCurrent(scope, lease);
    if (!current()) return undefined;
    positionContext = captureRemotePositionContext(positionContext);
    const generation = ++this.probeGeneration;
    const coordinator = this.runtime.bookAcquisitions();
    const revision = coordinator.readingProjectionRevision(session.identity.sourceId, session.identity.bookId);
    const ownerCurrent = (): boolean => current() && generation === this.probeGeneration &&
      (this.state.session?.contentKind ?? 'text') === (session.contentKind ?? 'text') &&
      sameRemoteSessionEvidence(this.state.session, session);
    const probeCurrent = (): boolean => ownerCurrent() && revision === coordinator.readingProjectionRevision(session.identity.sourceId, session.identity.bookId);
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
    if (lease === undefined || !this.isCurrent(scope, lease)) return;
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
    return this.refreshCachedChapter(error, scope, lease, (): boolean => this.isCurrent(scope, lease) && admitted());
  }

  async projectDirectory(scope: number): Promise<void> {
    const lease = this.lease;
    const book = this.state.book;
    const session = this.state.session;
    if (lease === undefined || book === undefined) return;
    this.directoryProjectionStarted = true;
    const generation = this.state.sessionGeneration;
    const offline = lease.offlineGeneration();
    const current = (): boolean => this.isCurrent(scope, lease) && generation === this.state.sessionGeneration &&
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
    const directory = this.directoryHost();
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

  private directoryHost(): ReaderDirectoryHost | undefined {
    const runtimeCurrent = (): boolean => this.runtimeCurrent();
    return ReaderDirectoryHost.forRuntime(this.runtime, runtimeCurrent, undefined,
      new BookmarkOperationIntentStore(this.runtime, runtimeCurrent));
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
      const revision = this.runtime.bookAcquisitions().readingProjectionRevision(book.sourceId, book.bookId);
      const row = await this.readAcquisitionProjection(book.sourceId, book.bookId, current);
      if (!current() || row?.acquisition === undefined) return;
      if (revision !== this.runtime.bookAcquisitions().readingProjectionRevision(book.sourceId, book.bookId)) { this.projectionPending ??= intent; return; }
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
            ...this.bookMetadata(book),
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
      const detailEffective = resolveEffectiveCover(
        book.sourceId,
        row.coverUrl ?? book.coverUrl,
        book.customCoverUrl,
        book.customCoverSourceId,
      );
      const detail: ReadingBookDetail = {
        ...book,
        title: row.name ?? book.title,
        author: row.author ?? book.author,
        intro: row.intro ?? book.intro,
        coverUrl: row.coverUrl ?? book.coverUrl,
        customCoverUrl: book.customCoverUrl,
        customCoverSourceId: book.customCoverSourceId,
        effectiveCoverUrl: detailEffective.effectiveCoverUrl,
        effectiveCoverSourceId: detailEffective.effectiveCoverSourceId,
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
          book: this.bookMetadata(detail),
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
      if (revision !== this.runtime.bookAcquisitions().readingProjectionRevision(book.sourceId, book.bookId)) { this.projectionPending ??= intent; return; }
      const merged: RemoteReadingSession = { ...session, book: this.bookMetadata(detail) };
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

  preparePersisted(context: ReadingPreparationContext, shared?: ReadingSharedShelfSeeds, syncContext: boolean = true): void {
    if (!this.runtimeCurrent() || !context.isCurrent()) return;
    if (syncContext) {
      this.runtime.readingEntryPreparations().setForeground(context.foreground(), !context.readingActive() && context.shelfVisible());
    }
    const revision = context.revision();
    const generation = this.preparationGeneration;
    if (revision === undefined || revision.length === 0) return;
    const clock = bookshelfLibraryClock(revision);
    if (clock.length === 0) return;
    const allowed = (): boolean => {
      if (!this.runtimeCurrent() || generation !== this.preparationGeneration || !context.isCurrent() ||
        !context.shelfVisible() || context.readingActive() || !context.foreground() || !context.settingsAvailable()) {
        return false;
      }
      const currentRevision = context.revision();
      return currentRevision !== undefined && bookshelfLibraryClock(currentRevision) === clock;
    };
    if (!allowed()) return;
    void this.runtime.readingEntryPreparations().preparePersistedShelf(revision, async (current): Promise<ReadingEntrySeed[] | undefined> => {
      if (shared !== undefined && shared.runtime === this.runtime &&
        (shared.revision === revision || bookshelfLibraryClock(shared.revision) === clock)) {
        const seeds = await shared.seeds;
        if (!current()) return undefined;
        if (seeds !== undefined) return seeds;
      }
      const shelf = await new BookshelfFlowGateway(this.runtime, { readingState: 'all', sourceKind: 'all' }, true).loadAll(current);
      if (!current() || (shelf !== undefined &&
        (shelf.projectionRevision === undefined || bookshelfLibraryClock(shelf.projectionRevision) !== clock))) {
        return undefined;
      }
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
    this.runtime.readingEntryPreparations().setForeground(context.foreground(), !context.readingActive() && context.shelfVisible());
    this.runtime.readingEntryPreparations().setPaused(!context.shelfVisible() || !context.foreground());
    this.preparePersisted(context, shared, false);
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
  }

  private begin(lease: ReadingEntryLease, book: ReadingBookDetail, inBookshelf: boolean, loadingMessage: string,
    seed?: RemoteReadingBookSeed, session?: RemoteReadingSession, toc: LocalReadingTocEntry[] = [], displayCoverUrl?: string,
    catalogLoading: boolean = true): number {
    if (!this.runtimeCurrent() || !lease.isCurrent()) throw new Error('READING_ENTRY_OWNER_RETIRED');
    this.runtime.readingEntryPreparations().setPaused(true);
    const previous = this.state.book;
    const sameDisplayIdentity = this.lease !== undefined && previous !== undefined && previous.sourceId === book.sourceId &&
      previous.bookId === book.bookId && (previous.contentKind ?? 'text') === (book.contentKind ?? 'text');
    if (!sameDisplayIdentity) this.releaseDecodedCover();
    const inheritedCover = sameDisplayIdentity ?
      this.coverSourceUrl(book.displayCoverUrl) ?? this.coverSourceUrl(previous?.displayCoverUrl) : undefined;
    const explicitCover = this.coverSourceUrl(displayCoverUrl);
    const primaryCover = bookCoverDisplayUrl(book.coverUrl);
    this.fallbackCoverUrl = explicitCover !== undefined && explicitCover !== primaryCover ? explicitCover : undefined;
    this.bypassedPrimaryCoverUrl = this.fallbackCoverUrl !== undefined ? primaryCover : undefined;
    this.displayCoverUrl = undefined;
    this.coverRequest = undefined;
    const displayedBook = this.displayDetail(book, false, explicitCover ?? primaryCover ?? inheritedCover);
    const scope = this.state.scopeId + 1;
    this.lease = lease;
    this.probeGeneration += 1;
    this.resetEntryProjections();
    this.membershipGeneration = lease.membership().generation;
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

  private resetEntryProjections(): void {
    this.projectionPending = undefined;
    this.directoryProjectionStarted = false;
    this.mangaDisplayRefreshTask = undefined;
    this.mangaDisplayRefreshSession = undefined;
    this.mangaDisplayRefreshedSession = undefined;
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
    const revision = this.runtime.bookAcquisitions().readingProjectionRevision(session.identity.sourceId, session.identity.bookId);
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
    const current = (): boolean => isCurrent() && sessionGeneration === this.state.sessionGeneration;
    let accepted = false;
    try { accepted = await lease.cacheDecision(error, current); } catch (_decisionErr) { return undefined; }
    if (!accepted || !current()) return undefined;
    this.setVerdict('verifying', scope, lease);
    try {
      let session = error.session;
      const chapter = await ReadingSessionGateway.loadRemoteChapter(this.runtime, session, error.chapterIndex,
        current, true, error.positionContext,
        (fresh: RemoteReadingSession): void => { session = fresh; }, lease.confirmChapterPay);
      if (!current()) return undefined;
      const revision = this.runtime.bookAcquisitions().readingProjectionRevision(session.identity.sourceId, session.identity.bookId);
      this.install(withPreparedRemoteChapter(session, chapter, revision, error.positionContext));
      this.state = { ...this.state, verdict: 'readable', loadingMessage: '', catalogLoading: false };
      this.publish(scope, lease);
      return chapter.chapterIndex;
    } catch (failure) {
      if (current() && failure instanceof ChapterPayDeclinedError) {
        this.setVerdict('contentUnavailable', scope, lease);
      } else if (current()) {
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
    const current = (): boolean => this.isCurrent(scope, lease) && lease.projectionAllowed() && !lease.membership().blocked &&
      sameRemoteSessionEvidence(this.state.session, displayed);
    try {
      const refreshed = await (refresh ?? this.runtime.bookAcquisitions().acquireBook(seed, { forceRefresh: true, isCurrent: current }));
      if (!current() || !this.sameBook(refreshed, cached.identity)) return;
      const changed = !sameRemoteSessionEvidence(this.state.session, refreshed);
      const currentName = this.state.book?.sourceName ?? name;
      const liveBook = this.state.book;
      const preservedSession: RemoteReadingSession = liveBook !== undefined && this.sameBook(refreshed, liveBook)
        ? this.withCustomCover(refreshed, liveBook.customCoverUrl, liveBook.customCoverSourceId)
        : refreshed;
      this.installCatalog(preservedSession, currentName.trim() || refreshed.identity.sourceId, false, { backgroundError: undefined });
      displayed = preservedSession;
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
      if (this.isCurrent(scope, lease) && sameRemoteSessionEvidence(this.state.session, session)) {
        this.reconcileMembership(book !== undefined, member, scope, lease);
      }
    } catch (error) { if (this.isCurrent(scope, lease)) this.diagnostic(lease, 'detail-membership', error); }
  }

  private reconcileMembership(value: boolean, captured: ReadingEntryMembership, scope: number, lease: ReadingEntryLease): void {
    const current = lease.membership();
    if (!this.isCurrent(scope, lease) || current.blocked || captured.generation !== current.generation ||
      captured.value !== current.value) return;
    this.state = { ...this.state, inBookshelf: value };
    this.publish(scope, lease);
  }

  private async resolveSourceName(session: RemoteReadingSession | undefined, scope: number, lease: ReadingEntryLease): Promise<void> {
    const sourceId = session?.identity.sourceId ?? this.state.book?.sourceId;
    const bookId = session?.identity.bookId ?? this.state.book?.bookId;
    if (sourceId === undefined || bookId === undefined || sourceId === LOCAL_SOURCE_ID) return;
    const entryCurrent = (): boolean => this.isCurrent(scope, lease);
    const sessionMatches = (): boolean => session === undefined || this.sameBook(this.state.session, session.identity);
    const current = (): boolean => {
      const book = this.state.book;
      return entryCurrent() && sessionMatches() &&
        book !== undefined && book.sourceId === sourceId && book.bookId === bookId &&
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
    return this.isCurrent(intent.scopeId, intent.lease) && intent.sessionGeneration === this.state.sessionGeneration &&
      intent.lease.projectionAllowed() && this.state.book !== undefined && this.state.book.sourceId !== LOCAL_SOURCE_ID &&
      !intent.lease.membership().blocked && !this.state.candidateAdmissionActive && !this.state.candidateAdmissionFailed;
  }

  private isCurrent(scope: number, lease: ReadingEntryLease): boolean {
    return this.runtimeCurrent() && this.lease === lease && scope === this.state.scopeId && lease.isCurrent();
  }

  private runtimeCurrent(): boolean { return ReaderRuntimeOwner.isCurrent(this.runtime); }

  private publish(scope: number, lease: ReadingEntryLease): void {
    if (!this.isCurrent(scope, lease)) return;
    const membership = lease.membership();
    if (membership.generation !== this.membershipGeneration) {
      this.state = { ...this.state, inBookshelf: membership.value };
    }
    try { lease.changed(this.snapshot()); } catch (error) {
      hilog.warn(0x5244, 'Reader', 'Reading entry snapshot listener failed: %{private}s', errorMessageOf(error));
    }
    if (this.isCurrent(scope, lease)) {
      this.resolveRemoteDisplayCover(this.state.book, scope, lease);
    }
  }

  applyUpdatedCover(receipt: CoverCommitReceipt): void {
    const book = this.state.book;
    const lease = this.lease;
    if (book === undefined || lease === undefined || !this.isCurrent(this.state.scopeId, lease)) return;
    const nextCoverUrl = receipt.coverUrl ?? book.coverUrl;
    const nextEffective = resolveEffectiveCover(
      book.sourceId,
      nextCoverUrl,
      receipt.customCoverUrl,
      receipt.customCoverSourceId,
      receipt.effectiveCoverUrl,
      receipt.effectiveCoverSourceId,
    );
    this.coverRequest = undefined;
    this.displayCoverUrl = undefined;
    this.fallbackCoverUrl = undefined;
    this.bypassedPrimaryCoverUrl = undefined;
    const updated: ReadingBookDetail = {
      ...book,
      coverUrl: nextCoverUrl,
      customCoverUrl: receipt.customCoverUrl,
      customCoverSourceId: receipt.customCoverSourceId,
      effectiveCoverUrl: nextEffective.effectiveCoverUrl,
      effectiveCoverSourceId: nextEffective.effectiveCoverSourceId,
    };
    const displayed = this.displayDetail(updated, false, nextEffective.effectiveCoverUrl);
    if (this.decodedCover !== undefined && (
      isDefaultCoverUrl(receipt.customCoverUrl) ||
      this.coverAssetKey(updated, bookCoverDisplayUrl(nextEffective.effectiveCoverUrl), nextEffective.effectiveCoverSourceId) !==
        this.decodedCover.assetKey
    )) {
      this.releaseDecodedCover();
    }
    const nextSession = this.state.session !== undefined && this.sameBook(this.state.session, updated)
      ? this.withCustomCover(this.state.session, receipt.customCoverUrl, receipt.customCoverSourceId, nextCoverUrl)
      : this.state.session;
    const nextSeed = this.state.seed !== undefined && this.state.seed.sourceId === updated.sourceId &&
      this.state.seed.bookId === updated.bookId
      ? {
        ...this.state.seed,
        coverUrl: nextCoverUrl,
        customCoverUrl: receipt.customCoverUrl,
        customCoverSourceId: receipt.customCoverSourceId,
        effectiveCoverUrl: nextEffective.effectiveCoverUrl,
        effectiveCoverSourceId: nextEffective.effectiveCoverSourceId,
      }
      : this.state.seed;
    if (this.replay?.kind === 'remote' && this.replay.input.seed.sourceId === updated.sourceId &&
      this.replay.input.seed.bookId === updated.bookId) {
      this.replay = {
        kind: 'remote',
        input: {
          ...this.replay.input,
          seed: {
            ...this.replay.input.seed,
            coverUrl: nextCoverUrl,
            customCoverUrl: receipt.customCoverUrl,
            customCoverSourceId: receipt.customCoverSourceId,
            effectiveCoverUrl: nextEffective.effectiveCoverUrl,
            effectiveCoverSourceId: nextEffective.effectiveCoverSourceId,
          },
        },
      };
    }
    this.state = { ...this.state, book: displayed, session: nextSession, seed: nextSeed };
    this.publish(this.state.scopeId, lease);
  }

  private withCustomCover(
    session: RemoteReadingSession,
    customCoverUrl: string | undefined,
    customCoverSourceId: string | undefined,
    coverUrlOverride?: string,
  ): RemoteReadingSession {
    const nextCoverUrl = coverUrlOverride ?? session.book.coverUrl;
    const nextEffective = resolveEffectiveCover(
      session.identity.sourceId,
      nextCoverUrl,
      customCoverUrl,
      customCoverSourceId,
    );
    return {
      ...session,
      book: {
        ...session.book,
        coverUrl: nextCoverUrl,
        customCoverUrl,
        customCoverSourceId,
        effectiveCoverUrl: nextEffective.effectiveCoverUrl,
        effectiveCoverSourceId: nextEffective.effectiveCoverSourceId,
      },
    };
  }

  private coverSourceUrl(displayUrl: string | undefined): string | undefined {
    const url = bookCoverDisplayUrl(displayUrl);
    const current = this.decodedCover;
    return current !== undefined && url === current.fileUri ? current.imageUrl : url;
  }

  private coverAssetKey(book: ReadingBookDetail, imageUrl: string | undefined, coverSourceId: string | undefined): string | undefined {
    if (coverSourceId === undefined || coverSourceId === LOCAL_SOURCE_ID || imageUrl === undefined || !/^https?:\/\//i.test(imageUrl)) {
      return undefined;
    }
    return `${book.sourceId}\0${book.bookId}\0${coverSourceId}\0${imageUrl}`;
  }

  private releaseCoverTransfer(transferId: string): void {
    void this.runtime.coverDecodeGateway?.release(transferId).catch((error: Object): void => {
      hilog.warn(0x5244, 'Reader', 'Reading entry cover release failed: %{private}s', errorMessageOf(error));
    });
  }

  private releaseDecodedCover(): void {
    const previous = this.decodedCover;
    this.decodedCover = undefined;
    this.coverRequest = undefined;
    if (previous !== undefined) this.releaseCoverTransfer(previous.transferId);
  }

  private resolveRemoteDisplayCover(book: ReadingBookDetail | undefined, scope: number, lease: ReadingEntryLease): void {
    if (book === undefined || isDefaultCoverUrl(book.customCoverUrl)) {
      this.releaseDecodedCover();
      return;
    }
    const effective = resolveEffectiveCover(
      book.sourceId, book.coverUrl, book.customCoverUrl, book.customCoverSourceId,
      book.effectiveCoverUrl, book.effectiveCoverSourceId,
    );
    const decoded = this.decodedCover;
    const admittedImage = this.coverSourceUrl(book.displayCoverUrl);
    const effectiveUrl = bookCoverDisplayUrl(effective.effectiveCoverUrl);
    const imageUrl = book.customCoverUrl !== undefined ? effectiveUrl : (admittedImage ?? effectiveUrl);
    const coverSourceId = effective.effectiveCoverSourceId;
    const assetKey = this.coverAssetKey(book, imageUrl, coverSourceId);
    if (decoded !== undefined && assetKey !== decoded.assetKey) this.releaseDecodedCover();
    if (imageUrl === undefined || coverSourceId === undefined || assetKey === undefined) {
      this.coverRequest = undefined;
      return;
    }
    if (this.runtime.coverDecodeGateway === undefined || this.runtime.supportsCoreCapability?.('cover.decode.transfer.v1') !== true) return;
    const sameOriginSource = coverSourceId === book.sourceId;
    const sourceVersion = sameOriginSource ? book.sourceVersion : undefined;
    const baseUrl = sameOriginSource ? book.sourcePageUrl : undefined;
    const key = `${assetKey}\0${sourceVersion ?? ''}\0${baseUrl ?? ''}`;
    if (key === this.coverRequest?.key) return;
    const request: ReadingDetailCoverRequest = { key };
    this.coverRequest = request;
    void this.decodeRemoteDisplayCover(book, imageUrl, coverSourceId, assetKey, request, scope, lease);
  }

  private async decodeRemoteDisplayCover(
    book: ReadingBookDetail,
    imageUrl: string,
    coverSourceId: string,
    assetKey: string,
    request: ReadingDetailCoverRequest,
    scope: number,
    lease: ReadingEntryLease,
  ): Promise<void> {
    const gateway = this.runtime.coverDecodeGateway;
    if (gateway === undefined) return;
    const current = (): boolean => this.isCurrent(scope, lease) && this.coverRequest === request;
    const sameOriginSource = coverSourceId === book.sourceId;
    try {
      const result: CoverResolveResult = await gateway.resolveCover({
        sourceId: coverSourceId,
        imageUrl,
        baseUrl: sameOriginSource ? book.sourcePageUrl : undefined,
        bookId: book.bookId,
        expectedSourceVersion: sameOriginSource ? book.sourceVersion : undefined,
      }, current);
      if (!current() || this.state.book === undefined) {
        if (result.kind === 'decoded') this.releaseCoverTransfer(result.transferId);
        return;
      }
      this.publishDecodedCover(result.kind === 'decoded' ?
        { assetKey, imageUrl, fileUri: result.fileUri, transferId: result.transferId } : undefined, imageUrl, scope, lease);
    } catch (error) {
      if (current() && this.decodedCover !== undefined) this.publishDecodedCover(undefined, imageUrl, scope, lease);
      hilog.warn(0x5244, 'Reader', 'Reading entry cover decode failed: %{private}s', errorMessageOf(error));
    }
  }

  private publishDecodedCover(decoded: ReadingDetailDecodedCover | undefined, imageUrl: string,
    scope: number, lease: ReadingEntryLease): void {
    const book = this.state.book;
    if (book === undefined) return;
    const previous = this.decodedCover;
    this.decodedCover = decoded;
    const next = decoded?.fileUri ?? imageUrl;
    this.displayCoverUrl = next;
    if (book.displayCoverUrl !== next) {
      this.state = { ...this.state, book: { ...book, displayCoverUrl: next } };
      this.publish(scope, lease);
    }
    if (previous !== undefined && previous.transferId !== decoded?.transferId) this.releaseCoverTransfer(previous.transferId);
  }

  private setVerdict(verdict: RemoteContentVerdict, scope: number, lease: ReadingEntryLease): void {
    if (!this.isCurrent(scope, lease)) return;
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
    if (!this.isCurrent(scope, lease)) return;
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
      ...this.bookMetadata(seed),
      authorIdentity: seed.authorIdentity,
      sourceVersion: seed.sourceVersion,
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
      ...this.bookMetadata(session.book),
      contentKind: session.contentKind ?? 'text',
      authorIdentity: session.book.authorIdentity,
      sourceVersion: session.sourceVersion,
      mangaPosition: session.contentKind === 'manga' ? MangaBookPresentation.get(session.identity.sourceId, session.identity.bookId) : undefined,
    }, retain);
  }

  private displayDetail(book: ReadingBookDetail, retain: boolean, preferred?: string): ReadingBookDetail {
    if (isDefaultCoverUrl(book.customCoverUrl)) {
      this.displayCoverUrl = undefined;
      return book.displayCoverUrl === undefined ? book : { ...book, displayCoverUrl: undefined };
    }
    const effective = resolveEffectiveCover(
      book.sourceId, book.coverUrl, book.customCoverUrl, book.customCoverSourceId,
      book.effectiveCoverUrl, book.effectiveCoverSourceId,
    );
    const bookCover = bookCoverDisplayUrl(effective.effectiveCoverUrl) ?? bookCoverDisplayUrl(book.coverUrl);
    const bypassed = retain && this.bypassedPrimaryCoverUrl !== undefined && bookCover === this.bypassedPrimaryCoverUrl;
    const candidate = bookCoverDisplayUrl(book.customCoverUrl) ?? bookCoverDisplayUrl(preferred) ?? (bypassed ? this.fallbackCoverUrl : bookCover);
    const decoded = this.decodedCover;
    const sameDecodedAsset = decoded !== undefined &&
      this.coverAssetKey(book, candidate, effective.effectiveCoverSourceId) === decoded.assetKey;
    const retained = retain && this.displayCoverUrl !== decoded?.fileUri ? this.displayCoverUrl : undefined;
    this.displayCoverUrl = sameDecodedAsset ? decoded.fileUri : (candidate ?? retained);
    return book.displayCoverUrl === this.displayCoverUrl ? book : { ...book, displayCoverUrl: this.displayCoverUrl };
  }

  private bookMetadata(book: { title: string; author: string; intro?: string; coverUrl?: string; kind?: string; lastChapter?: string;
    customCoverUrl?: string; customCoverSourceId?: string; effectiveCoverUrl?: string; effectiveCoverSourceId?: string }):
    { title: string; author: string; intro?: string; coverUrl?: string; kind?: string; lastChapter?: string;
      customCoverUrl?: string; customCoverSourceId?: string; effectiveCoverUrl?: string; effectiveCoverSourceId?: string } {
    return {
      title: book.title, author: book.author, intro: book.intro, coverUrl: book.coverUrl, kind: book.kind, lastChapter: book.lastChapter,
      customCoverUrl: book.customCoverUrl, customCoverSourceId: book.customCoverSourceId,
      effectiveCoverUrl: book.effectiveCoverUrl, effectiveCoverSourceId: book.effectiveCoverSourceId,
    };
  }
}
