import type { UIContext } from '@ohos.arkui.UIContext';
import type { PullDirection } from '../vendor/pulltorefresh/PullToRefresh';
import type { ReaderInsetsVp } from '../../../ui/foundation/ReaderWindowMetrics';
import type {
  ReaderSurfaceMaterialDecision,
  ReaderSurfaceMaterialRole,
} from '../../../app/HarmonyCapabilityPolicy';
import type { MangaManifest } from '../application/MangaContract';
import type { MangaSessionController } from '../application/MangaSessionController';
import type { RemoteReadingTocEntry } from '../../reading/application/ReadingFlowContracts';
import type { MangaStripRow } from './MangaStripProjection';

export interface MangaRetainedPixel { key: string; uri: string; x: number; y: number; width: number; height: number; }
export type MangaBoundaryPaintResult = 'waiting' | 'painted' | 'tile-budget' | 'image-required';

export interface MangaBoundaryLayoutSample {
  readonly first: number;
  readonly last: number;
  ordinal: number;
  end: boolean;
  generation: number;
  applied: number;
  restoring: boolean;
}

export interface MangaViewportAnchor { readonly ordinal: number; readonly y: number; readonly x?: number; }
export interface MangaConfirmedPosition {
  readonly controller: MangaSessionController;
  readonly manifest: MangaManifest;
  readonly identity: string;
  readonly anchor: MangaViewportAnchor;
}

export interface MangaBoundaryChromeControls {
  readerPanelForeground(): boolean;
  performPanelAction(action: () => void | Promise<void>, requireProgressSave?: () => boolean): Promise<boolean>;
  readonly phase: string;
  chromeScheme(): 'day' | 'night';
  paperColor(): string;
}

export interface MangaBoundaryViewportPort {
  pageOrdinal(): number;
  confirmedBoundaryOrigin(): MangaConfirmedPosition | undefined;
  terminalPageConfirmed(controller: MangaSessionController | undefined, ordinal: number, confirmed: MangaConfirmedPosition | undefined, vertical: boolean): boolean;
  canPullBoundary(): boolean;
  readonly anchorRestoring: boolean;
  clearPageSliderPreview(): void;
  flushViewportObservation(): void;
  queueViewportObservation(): void;
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  effectiveFit(): 'width' | 'contain';
  captureChapterPixels(): MangaRetainedPixel[];
  publish(): void;
  invalidateBoundaryManifest(): void;
  landBoundaryPage(ordinal: number, y: number, x: number): void;
  displayChapterTitle(index: number, title: string): string;
  saveVisible(): Promise<boolean>;
  resetBoundaryZoom(): number;
  restoreBoundaryZoom(zoom: number): void;
  readonly pinching: boolean;
  readonly pinchRestorePending: boolean;
  stageBoundaryOrigin(confirmed: MangaConfirmedPosition | undefined): void;
  paintBoundaryOrigin(confirmed: MangaConfirmedPosition | undefined, paintGeneration: number): void;
  clearBoundaryRestore(paintGeneration?: number): void;
  rowRenderKey(row: MangaStripRow): string;
  reportNativeTileFailure(row: MangaStripRow, uri: string): void;
  sampleBoundaryTrace(): MangaBoundaryLayoutSample;
  checkRestoredBoundaryFrame(controller: MangaSessionController, decoded: (key: string) => boolean): boolean;
  checkCandidateBoundaryFrame(controller: MangaSessionController, decoded: (key: string) => boolean, landing: 'first' | 'last', target: number, landingTileIndex: number): MangaBoundaryPaintResult;
}

export interface MangaDirectorySheetControls {
  openPanel(panel: string, returnFocusTarget?: string, focusSearch?: boolean): Promise<void>;
  readonly phase: string;
  performPanelAction(action: () => void | Promise<void>, requireProgressSave?: () => boolean): Promise<boolean>;
  readerPanelForeground(): boolean;
  sheetScheme(): 'day' | 'night';
  widePanel(): boolean;
  panelInsets(revision: number): ReaderInsetsVp;
  panelContentInset(): number;
  panelWidth(): number | string;
  panelContentHeight(): number;
  readonly panelFontsReady: boolean;
  inkColor(scheme?: 'day' | 'night'): string;
  mutedColor(scheme?: 'day' | 'night'): string;
  lineColor(scheme?: 'day' | 'night'): string;
  readonly panelFontsLoading: boolean;
  readonly panelFontsFailed: boolean;
  readonly panelFontGeneration: number;
  retryPanelFonts(generation: number): void;
  chromeScheme(): 'day' | 'night';
  preparePanelFonts(): Promise<boolean>;
  panelCloseFocusId(opening: number): string;
  panelInputCurrent(opening: number): boolean;
  closePanel(restoreFocus?: boolean): Promise<boolean>;
  surfaceMaterial(role: ReaderSurfaceMaterialRole): ReaderSurfaceMaterialDecision;
  panelHeight(): number;
  readonly panelOffset: number;
  readonly panelOpacity: number;
  panelTitle(): string;
  beginPanelDrag(): void;
  updatePanelDrag(offset: number): void;
  finishPanelDrag(offset: number, velocity: number): void;
  readonly actionPanelPresentationGeneration: number;
  greenColor(scheme?: 'day' | 'night'): string;
  accentColor(scheme: 'day' | 'night'): string;
  openDownloadActions(chapterIndex?: number): Promise<void>;
}

export interface MangaDirectoryPosition {
  pageOrdinal(): number;
  readonly viewportWidth: number;
  readonly manifestRevision: string;
}

export interface MangaDirectoryChapterNavigation {
  catalogChapterIndex(active: MangaSessionController | undefined): number | undefined;
  adjacentChapter(direction: number): RemoteReadingTocEntry | undefined;
  selectAdjacentChapter(direction: number, fromDirectory?: boolean): Promise<void>;
}

export interface MangaChromeDirectory {
  beginSheetOpening(): void;
  persistentDirectory(): boolean;
  settleSheetOpening(): void;
  directoryOuterIdentity(): string;
}

export interface MangaChromeReaderControls {
  clearPageSliderPreview(): void;
  saveVisible(preserveConfirmed?: boolean): Promise<boolean>;
  readonly horizontal: boolean;
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  toggleDirection(persist?: boolean): void;
  changeFit(requestedFit?: 'source' | 'width' | 'contain', persist?: boolean): Promise<void>;
  pageOrdinal(): number;
  presentedPage(): number;
  readonly pageCount: number;
  stepPage(direction: number): Promise<void>;
  selectorTouchCancelled(): void;
  changePageSlider(value: number, mode: SliderChangeMode): void;
  readonly fit: 'source' | 'width' | 'contain';
}

export interface MangaChromeChapterNavigation {
  readonly busy: boolean;
  cancelBoundaryChapter(): Promise<void>;
  readonly boundaryDragging: boolean;
  readonly presentingCandidate: boolean;
  adjacentLabel(): string;
  finalBoundaryConfirmed(): boolean;
  chapterEndLabel(): string;
  adjacentChapter(direction: number): RemoteReadingTocEntry | undefined;
  resumeFromChapterEnd(): void;
  selectAdjacentChapter(direction: number, fromDirectory?: boolean): Promise<void>;
}

export interface MangaViewportChromeInput {
  phonePanelBackgroundEnabled(): boolean;
  readerPanelForeground(): boolean;
  readonly phase: string;
  toggleControls(): void;
  lineColor(scheme?: 'day' | 'night'): string;
  mutedColor(scheme?: 'day' | 'night'): string;
}

export interface MangaViewportDirectory {
  openDirectory(focusSearch?: boolean): Promise<void>;
}

export interface MangaViewportBoundaryAdmission {
  readonly boundaryDragging: boolean;
  readonly busy: boolean;
  cancelBoundaryChapter(): Promise<void>;
  traceBoundary(stage: string): void;
  readonly settlingPaint: boolean;
  confirmBoundaryFrame(): void;
  readonly presentingCandidate: boolean;
  rejectPendingPaint(code: string): void;
  readonly tilePaintGeneration: number;
  readonly rollbackPainting: boolean;
  readonly fixedViewport: boolean;
  retireRollbackPaint(paintGeneration: number): void;
  readonly holdingRollback: boolean;
  heldOriginOrdinal(): number | undefined;
  openChapterEnd(fromVerticalBoundary?: boolean): Promise<void>;
  boundaryEnabled(): boolean;
  adjacentChapter(direction: number): RemoteReadingTocEntry | undefined;
  finalBoundaryConfirmed(): boolean;
  readonly pullResetToken: number;
  onBoundaryPull(direction: PullDirection, distance: number, armed: boolean): void;
  onBoundaryActivity(active: boolean): void;
  turnBoundaryChapter(direction: number): Promise<string>;
  releaseNextBoundary(): Promise<string>;
  onChapterImageComplete(row: MangaStripRow, uri: string, renderKey: string, owner: MangaSessionController | undefined, manifest: MangaManifest | undefined): void;
  onChapterImageError(row: MangaStripRow, uri: string, renderKey: string, owner: MangaSessionController | undefined, manifest: MangaManifest | undefined): void;
}
