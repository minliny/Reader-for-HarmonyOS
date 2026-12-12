import type { LocalReadingTocEntry } from '../../../common/reading/LocalReadingFlowTypes';
import type { ReadingEntryNavigation } from '../application/ReadingEntrySnapshot';
import { createReaderTtsState, type ReaderTtsState } from '../application/ReaderTtsState';
import type { ReaderContentSearchPublication } from './ReaderContentSearchPublication';
import type { ReaderControlReplacePanel } from './ReaderControlReplacePanel';
import { readableTocCount, readableTocPosition } from './ReaderDirectoryProjection';
import {
  copyReaderControlSessionState,
  createReaderControlSessionState,
  readerControlContentLocation,
  readerControlHostCloseCommitted,
  readerControlHostClosing,
  readerControlHostPage,
  readerControlHostVisible,
  type ReaderControlPage,
  type ReaderControlSessionState,
} from './ReaderControlState';
import type { ReaderControlGeometryHost } from '../ui/ReaderControlLayout';
import type { ReaderControlPanelFrame } from '../ui/ReaderControlPanelHost';
import type { ReadingSessionResources } from '../ui/ReadingSessionContext';

export interface ReaderControlDirectoryPreparationPort {
  readonly suspend: () => void;
  readonly drain: () => void;
}

export interface ReaderControlDirectoryLifecycle {
  readonly publish: (session: ReaderControlSessionState) => void;
  readonly applyWindowPolicy: () => void;
  readonly geometry: () => ReaderControlGeometryHost;
  readonly cancelAutomaticStart: () => void;
  readonly scheduleSpeechFollow: () => void;
  readonly publishClosing: (closing: boolean) => void;
  readonly windowOwnedByControl: () => boolean;
  readonly preparation: () => ReaderControlDirectoryPreparationPort;
  readonly search: () => ReaderContentSearchPublication;
  readonly bumpSearchRevision: () => void;
  readonly replace: () => ReaderControlReplacePanel;
  readonly preparePage: (page: ReaderControlPage) => void;
  readonly resetSearch: () => void;
  readonly canResumeReading: () => boolean;
  readonly resumeAutomatic: () => void;
}

export interface ReaderControlCatalogDocumentFacts {
  readonly totalChapters: number;
  readonly readableChapterPosition: number;
  readonly catalogChapterCount: number;
  readonly catalogPosition: number;
}

/**
 * Separate full catalog facts from local loaded-window fallbacks.
 * When `catalog` is defined, `readableChapterPosition` stays `catalogReadablePosition`
 * (`-1` if absent or on a non-navigable volume header) instead of mixing local-window ranks
 * with full-catalog `totalChapters`.
 */
export function resolveReaderControlCatalogDocumentFacts(
  catalog: ReadingEntryNavigation | undefined,
  tocEntries: LocalReadingTocEntry[],
  chapterIndex: number,
  catalogPosition: number,
  catalogReadablePosition: number,
): ReaderControlCatalogDocumentFacts {
  if (catalog !== undefined) {
    return {
      totalChapters: catalog.readableChapterCount,
      readableChapterPosition: catalogReadablePosition,
      catalogChapterCount: catalog.chapterCount,
      catalogPosition,
    };
  }
  return {
    totalChapters: readableTocCount(tocEntries),
    readableChapterPosition: readableTocPosition(tocEntries, chapterIndex),
    catalogChapterCount: tocEntries.length,
    catalogPosition,
  };
}

export type ReaderControlPanelFrameBuilder = (
  resources: ReadingSessionResources,
  previous: ReaderControlPanelFrame | undefined,
  hiddenTtsState: ReaderTtsState,
) => ReaderControlPanelFrame;

export class ReaderControlDirectorySession {
  private session: ReaderControlSessionState;
  private visual: ReaderControlSessionState = createReaderControlSessionState();
  private nativeWrite: ((session: ReaderControlSessionState) => void) | undefined = undefined;
  private observedPage: ReaderControlPage = 'home';
  private observedModule: string = 'home';
  private closeRevision: number = 0;
  private visit: number = 0;
  private hasAdmitted: boolean = false;
  private admitting: boolean = false;
  private readonly lifecycle: ReaderControlDirectoryLifecycle;
  private readonly buildFrame: ReaderControlPanelFrameBuilder | undefined;
  private controlPanelFrame: ReaderControlPanelFrame | undefined = undefined;
  private controlPanelFrameEpoch: number = 0;
  private readonly hiddenTtsState: ReaderTtsState = createReaderTtsState(false);

  constructor(
    initial: ReaderControlSessionState,
    lifecycle: ReaderControlDirectoryLifecycle,
    buildFrame?: ReaderControlPanelFrameBuilder,
  ) {
    this.session = initial;
    this.lifecycle = lifecycle;
    this.buildFrame = buildFrame;
  }

  read(): ReaderControlSessionState { return this.session; }
  visualSession(): ReaderControlSessionState { return this.visual; }
  visitRevision(): number { return this.visit; }

  panelFrame(resources: ReadingSessionResources): ReaderControlPanelFrame {
    if (this.buildFrame === undefined) {
      throw new Error('ReaderControlDirectorySession frame builder not configured');
    }
    const frame = this.buildFrame(resources, this.controlPanelFrame, this.hiddenTtsState);
    if (frame !== this.controlPanelFrame) this.controlPanelFrameEpoch += 1;
    this.controlPanelFrame = frame;
    return frame;
  }

  syncPanelFrame(resources: ReadingSessionResources): number {
    this.panelFrame(resources);
    return this.controlPanelFrameEpoch;
  }

  currentPanelFrame(): ReaderControlPanelFrame | undefined { return this.controlPanelFrame; }

  beginMount(): void {
    this.controlPanelFrame = undefined;
    this.copyVisual(this.session);
    this.closeRevision = 0;
    this.observedPage = 'home';
    this.observedModule = 'home';
  }

  copyVisual(session: ReaderControlSessionState): void {
    this.visual = copyReaderControlSessionState(session);
  }

  admitVisual(session: ReaderControlSessionState): void {
    const wasPresented = this.lifecycle.windowOwnedByControl();
    this.copyVisual(session);
    this.lifecycle.publishClosing(readerControlHostClosing(session));
    if (wasPresented !== this.lifecycle.windowOwnedByControl()) {
      this.lifecycle.applyWindowPolicy();
    }
  }

  connect(write: (session: ReaderControlSessionState) => void): () => void {
    this.nativeWrite = write;
    return (): void => {
      if (this.nativeWrite === write) this.nativeWrite = undefined;
    };
  }

  request(session: ReaderControlSessionState): void {
    if (!this.hasAdmitted || this.session !== session) this.admit(session);
    if (this.nativeWrite !== undefined) this.nativeWrite(session);
  }

  admit(session: ReaderControlSessionState): void {
    if ((this.hasAdmitted && this.session === session) || this.admitting) return;
    this.admitting = true;
    try {
      this.hasAdmitted = true;
      this.session = session;
      this.lifecycle.publish(session);
      this.applySession();
    } finally {
      this.admitting = false;
    }
  }

  private applySession(): void {
    const host = this.lifecycle;
    const geometry = host.geometry();
    if (readerControlHostVisible(this.session)) host.cancelAutomaticStart();
    else host.scheduleSpeechFollow();
    this.copyVisual(this.session);
    host.publishClosing(readerControlHostClosing(this.session));
    host.applyWindowPolicy();
    if (readerControlHostVisible(this.session)) host.preparation().suspend();
    const page = readerControlHostPage(this.session);
    const previous = this.observedPage;
    if (page !== previous) {
      this.observedPage = page;
      if ((previous === 'quickSearch' || previous === 'fullSearch') &&
        page !== 'quickSearch' && page !== 'fullSearch' && host.search().retirePresentation()) {
        host.bumpSearchRevision();
      }
      if (previous === 'quickReplace' && page !== 'quickReplace') host.replace().advancePanel();
    }
    const location = readerControlContentLocation(this.session);
    const module = location.level === 'secondary' ? location.module : 'home';
    if (module !== this.observedModule) {
      this.visit += 1;
      this.observedModule = module;
      host.preparePage(page);
    }
    if (!readerControlHostCloseCommitted(this.session, this.closeRevision)) return;
    this.closeRevision = this.session.closeRevision;
    geometry.invalidateBackdrop();
    geometry.hideKeyboardIfVisible();
    geometry.dismissTemporaryLayers();
    host.search().cancel();
    host.replace().advancePanel();
    host.resetSearch();
    if (host.canResumeReading()) {
      host.preparation().drain();
      host.resumeAutomatic();
    }
  }
}
