import type { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import type { ReadingCommit } from '../application/ReadingCommit';
import type { LocalReadingTocEntry } from '../../../common/reading/LocalReadingFlowTypes';
import type { RemoteReadingSession } from '../../../common/reading/ReadingFlowTypes';
import type { ReadingEntryPresentation } from './ReadingEntryPresentation';
import { sameRemoteSessionEvidence } from '../application/RemoteReadingEvidence';
import { ReadingPrefetchHost, type ReadingPrefetchActivity, type ReadingPrefetchLease, type ReadingPrefetchSessionToken } from '../application/ReadingPrefetchHost';
import type { SourceSwitchPendingTransaction } from '../../source/application/SourceSwitchHost';
import { SourceSwitchCompletionPresentation } from '../../../common/SourceSwitchCompletionPresentation';

export interface ReadingCommitScene {
  owner: ReaderRuntimeOwner | undefined;
  retired: boolean;
  navigation: number;
  mounting: number;
  active: boolean;
  readyGeneration: number;
}

export interface ReadingCommitPorts {
  entry: () => ReadingEntryPresentation;
  scene: () => ReadingCommitScene;
  ownsRuntime: (owner: ReaderRuntimeOwner) => boolean;
  readerSwitchPresentationOwns: (sourceId: string, bookId: string, transactionId: string) => boolean;
  finalize: (sourceId: string, bookId: string, transactionId: string) => SourceSwitchPendingTransaction | undefined;
  cleanup: (sourceId: string, bookId: string) => void;
  sourceName: (sourceId: string, name: string) => string;
  applyRefreshedSession: (session: RemoteReadingSession) => void;
  refreshShelf: () => void;
  notifyFileNavigation: () => void;
  diagnostic: (stage: 'window' | 'catalog', message: string) => void;
}

/** Handles effects of an accepted progress receipt. The reader and Core keep
 * all progress writes; the existing Runtime host owns cache and catalog work. */
@Observed
export class ReadingCommitPresentation {
  completion: SourceSwitchCompletionPresentation | undefined;
  private readonly ports: ReadingCommitPorts;
  private prefetchSessionHost: ReadingPrefetchHost | undefined;
  private prefetchSessionToken: ReadingPrefetchSessionToken | undefined;

  constructor(ports: ReadingCommitPorts) { this.ports = ports; }

  private activePrefetchToken(host: ReadingPrefetchHost): ReadingPrefetchSessionToken {
    if (this.prefetchSessionHost !== host || this.prefetchSessionToken === undefined || !this.prefetchSessionToken.isActive()) {
      const previousHost = this.prefetchSessionHost;
      const previousToken = this.prefetchSessionToken;
      if (previousToken !== undefined && previousHost !== host) {
        if (previousHost !== undefined) previousHost.retireSession(previousToken);
        else previousToken.cancel();
      }
      this.prefetchSessionHost = host;
      this.prefetchSessionToken = host.createSessionToken();
    }
    return this.prefetchSessionToken;
  }

  accept(commit: ReadingCommit): void {
    const entry = this.ports.entry();
    if (commit.sourceId.trim().length === 0 || commit.bookId.trim().length === 0 ||
      entry.book?.sourceId !== commit.sourceId || entry.book?.bookId !== commit.bookId) return;
    if (entry.contentKind === 'text' && entry.directoryCurrentChapterIndex === commit.chapterIndex) {
      entry.directoryCurrentChapterOffsetScalar = Number.isFinite(commit.chapterOffset)
        ? Math.max(0, Math.floor(commit.chapterOffset))
        : 0;
    }
    const transactionId = commit.sourceSwitchTransactionId;
    if (transactionId !== undefined) {
      const showReaderCompletion = this.ports.readerSwitchPresentationOwns(commit.sourceId, commit.bookId, transactionId);
      const finalized = this.ports.finalize(commit.sourceId, commit.bookId, transactionId);
      if (finalized !== undefined) {
        this.ports.cleanup(finalized.fromSourceId, finalized.fromBookId);
        const scene = this.ports.scene();
        if (entry.contentKind === 'text' && scene.active && showReaderCompletion) {
          this.completion = new SourceSwitchCompletionPresentation(transactionId, commit.sourceId, commit.bookId,
            scene.readyGeneration, this.ports.sourceName(commit.sourceId, entry.book?.sourceName ?? ''),
            commit.chapterIndex, commit.chapterOffset);
        }
      }
    }
    const session = entry.session;
    if (session?.identity.sourceId === commit.sourceId && session.identity.bookId === commit.bookId) {
      void this.prefetch(session, commit.chapterIndex)
        .catch((error: Error): void => this.ports.diagnostic('window', error.message));
      const owner = this.ports.scene().owner;
      if (owner !== undefined && this.ports.ownsRuntime(owner)) {
        ReadingPrefetchHost.forRuntime(owner).noteReadingProgress(session, commit.chapterIndex, commit.chapterOffset);
      }
      this.refreshNearEnd(session, commit.chapterIndex);
    }
    this.ports.notifyFileNavigation();
  }

  retire(): void {
    this.completion = undefined;
    const host = this.prefetchSessionHost;
    const token = this.prefetchSessionToken;
    this.prefetchSessionHost = undefined;
    this.prefetchSessionToken = undefined;
    if (token !== undefined) {
      if (host !== undefined) host.retireSession(token);
      else token.cancel();
    }
  }

  observeReading(sourceId: string, bookId: string, activity: ReadingPrefetchActivity): void {
    const entry = this.ports.entry(), owner = this.ports.scene().owner;
    const session = entry.session;
    if (owner === undefined || !this.ports.ownsRuntime(owner) || session === undefined ||
      session.identity.sourceId !== sourceId || session.identity.bookId !== bookId) return;
    const lease = this.lease(session, owner, true);
    const host = ReadingPrefetchHost.forRuntime(owner);
    host.observeReading(session, activity, lease,
      (): boolean => this.ports.entry().inBookshelf, this.activePrefetchToken(host));
  }

  async prefetch(session: RemoteReadingSession, preferredChapterIndex?: number,
    shelfCurrent?: () => boolean, capturedOwner?: ReaderRuntimeOwner, canDispatch?: () => boolean): Promise<void> {
    const scene = this.ports.scene();
    const owner = capturedOwner ?? scene.owner;
    if (owner === undefined || !this.ports.ownsRuntime(owner) || scene.retired) return;
    const readerOwned = shelfCurrent === undefined && preferredChapterIndex !== undefined;
    const lease = this.lease(session, owner, readerOwned, shelfCurrent);
    if (!lease.isCurrent()) return;
    const host = ReadingPrefetchHost.forRuntime(owner);
    const token = readerOwned ? this.activePrefetchToken(host) : undefined;
    await host.prefetch(session, preferredChapterIndex, lease,
      shelfCurrent !== undefined ? 'shelf' : readerOwned ? 'reader' : 'opportunistic', canDispatch, token);
  }

  refreshNearEnd(session: RemoteReadingSession, chapterIndex: number): void {
    const scene = this.ports.scene(), entry = this.ports.entry(), book = entry.book;
    const owner = scene.owner;
    if (owner === undefined || !this.ports.ownsRuntime(owner) || !scene.active ||
      book?.sourceId !== session.identity.sourceId || book?.bookId !== session.identity.bookId ||
      !sameRemoteSessionEvidence(entry.session, session)) return;
    const host = ReadingPrefetchHost.forRuntime(owner);
    if (host.nearEnd(session, chapterIndex)) {
      void host.refreshNearEnd(session, this.lease(session, owner, true), this.activePrefetchToken(host));
    }
  }

  private lease(session: RemoteReadingSession, owner: ReaderRuntimeOwner,
    readerOwned: boolean, shelfCurrent?: () => boolean): ReadingPrefetchLease {
    const bound = this.ports.scene();
    const sessionGeneration = this.ports.entry().sessionGeneration;
    const current = (): boolean => {
      const scene = this.ports.scene(), entry = this.ports.entry();
      return !scene.retired && scene.owner === owner && scene.mounting === bound.mounting && this.ports.ownsRuntime(owner) &&
        scene.navigation === bound.navigation && shelfCurrent?.() !== false && (!readerOwned ||
          (sessionGeneration === entry.sessionGeneration && scene.active && entry.book?.sourceId === session.identity.sourceId &&
            entry.book?.bookId === session.identity.bookId && sameRemoteSessionEvidence(entry.session, session)));
    };
    return { isCurrent: current,
      displayedSession: (): RemoteReadingSession | undefined => this.ports.entry().session,
      directory: (): LocalReadingTocEntry[] => this.ports.entry().toc,
      manualBusy: (): boolean => this.ports.entry().offlineOperationActive,
      projected: (entries: LocalReadingTocEntry[]): void => { if (current()) this.ports.entry().toc = entries; },
      refreshed: (refreshed: RemoteReadingSession): void => {
        if (!current()) return;
        this.ports.applyRefreshedSession(refreshed);
        this.ports.refreshShelf();
      },
      diagnostic: (stage: 'window' | 'catalog', message: string): void => {
        if (current()) this.ports.diagnostic(stage, message);
      },
    };
  }
}
