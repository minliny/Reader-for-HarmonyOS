import { hilog } from '@kit.PerformanceAnalysisKit';
import curves from '@ohos.curves';
import { MotionPointTrack } from '../../../ui/foundation/MotionPointTrack';
import { readerMotionNowMs } from '../../../ui/foundation/ReaderMotionClock';
import { readerTransitionFrameSamplingEnabled } from '../../../ui/foundation/ReaderTransitionSignals';
import { motionSpecGet } from '../../../ui/foundation/MotionSpec';
import { prepareReaderFontFamily, readerFontFamilyReady } from '../../../ui/foundation/ReaderFonts';
import { TOK_BORDER_W } from '../../../ui/foundation/ReaderTokens';
import {
  normalizeReaderAppearanceFontOrder,
  type ReaderAppearanceFontSlot,
  type ReaderAppearanceSnapshot,
} from '../application/ReaderAppearanceState';
import { readerAppearanceFontSlotFamily } from './ReaderAppearanceRenderStyle';
import {
  readerControlAppearanceFontActor,
  readerControlIslandFontAutoScrollDelta,
  readerControlIslandFontGrid,
  type ReaderControlAppearanceActor,
  type ReaderControlAppearanceFrame,
  type ReaderControlAppearanceImportLayout,
} from './ReaderControlAppearanceGeometry';
import {
  ReaderFontMotionFrameCallback,
  type ReaderControlAppearancePoint,
  type ReaderControlFontDragRelease,
  type ReaderControlFontDragStart,
  type ReaderControlPendingFontOrder,
} from './ReaderControlAppearanceHelpers';
import { computeAppearanceNextFontOrder } from './ReaderControlAppearanceMotionLogic';
import type { ReaderControlFontOrderPresentation } from './ReaderControlPresentationCoordinator';
import {
  ReaderControlFontVerificationTrack,
  ReaderControlVerificationFontTrace,
} from './ReaderControlVerificationFontTrace';
import type { ReaderControlVerificationSession } from './ReaderControlVerificationSession';

export interface AppearanceFontHostCallbacks {
  getUIContext: () => UIContext;
  isFeedbackMounted: () => boolean;
  isFixedIsland: () => boolean;
  isMoreSheetMode: () => boolean;
  isReduceMotion: () => boolean;
  isFullInput: () => boolean;
  isFontInput: (font: ReaderAppearanceFontSlot) => boolean;
  getAvailableWidth: () => number;
  getImportLayout: () => ReaderControlAppearanceImportLayout;
  getDisplaySnapshot: () => ReaderAppearanceSnapshot;
  getFrame: () => ReaderControlAppearanceFrame;
  getIslandScroller: () => Scroller;
  getActorPosition: (actor: ReaderControlAppearanceActor, shared: boolean) => ReaderControlAppearancePoint;
  getDraggedFontId: () => string;
  setDraggedFontId: (id: string) => void;
  getDraggedOffsetX: () => number;
  setDraggedOffsetX: (x: number) => void;
  getDraggedOffsetY: () => number;
  setDraggedOffsetY: (y: number) => void;
  getPreviewFontOrder: () => ReaderAppearanceFontSlot[];
  setPreviewFontOrder: (order: ReaderAppearanceFontSlot[]) => void;
  getNativeSettlingOrder: () => ReaderAppearanceFontSlot[];
  setNativeSettlingOrder: (order: ReaderAppearanceFontSlot[]) => void;
  getFontMotionTimeMs: () => number;
  setFontMotionTimeMs: (ms: number) => void;
  getReadyPreviewFamilies: () => string[];
  setReadyPreviewFamilies: (families: string[]) => void;
  getFontIds: () => ReaderAppearanceFontSlot[];
  getVerificationSession: () => ReaderControlVerificationSession | undefined;
  onFontOrderChange: (order: ReaderAppearanceFontSlot[]) => ReaderControlFontOrderPresentation;
  onFontReorderActivityChange: (active: boolean) => void;
  onSnapshotChanged: () => void;
  onPublishMinimumMeasurer: () => void;
}

export class ReaderControlAppearanceFontController {
  private readonly host: AppearanceFontHostCallbacks;
  private readonly previewQueue: string[] = [];
  private readonly requestedPreviewFamilies: Set<string> = new Set();
  private previewLoadActive: boolean = false;
  previewLifecycle: number = 0;

  private islandScrollTop: number = 0;
  private islandScrollHeight: number = 0;
  private islandFontScrollStart: number = 0;
  private islandFontDragX: number = 0;
  private islandFontDragY: number = 0;
  private islandFontScrollRunning: boolean = false;
  private islandFontScrollGeneration: number = 0;

  fontPointerId: number = -1;
  private fontDownX: number = 0;
  private fontDownY: number = 0;
  private fontOriginalIndex: number = -1;
  private fontOriginalOrder: ReaderAppearanceFontSlot[] = [];
  private fontOrigin: ReaderControlAppearancePoint = { x: 0, y: 0 };
  suppressFontClick: boolean = false;
  private readonly fontVerification: ReaderControlVerificationFontTrace = new ReaderControlVerificationFontTrace();
  private fontMotionGeneration: number = 0;
  pendingFontOrder: ReaderControlPendingFontOrder | undefined = undefined;
  readonly fontTracks: Map<string, MotionPointTrack> = new Map();
  private readonly fontMotionCurve = curves.cubicBezierCurve(0, 0, .58, 1);

  constructor(host: AppearanceFontHostCallbacks) {
    this.host = host;
  }

  dispose(): void {
    this.previewLifecycle += 1;
    this.previewQueue.length = 0;
    this.requestedPreviewFamilies.clear();
    this.cancelDrag();
  }

  requestVisiblePreview(font: ReaderAppearanceFontSlot): void {
    if (font === 'custom' || font === 'import') return;
    const saved = readerAppearanceFontSlotFamily(this.host.getDisplaySnapshot(), font);
    const family = saved === 'ReaderNotoSansSC' ? 'ReaderNotoSansSCUIRegular' : saved;
    if (readerFontFamilyReady(family) || this.requestedPreviewFamilies.has(family)) return;
    this.requestedPreviewFamilies.add(family);
    this.previewQueue.push(family);
    this.loadNextPreview();
  }

  private loadNextPreview(): void {
    if (this.previewLoadActive || this.previewQueue.length === 0) return;
    const family = this.previewQueue.shift()!;
    const lifecycle = this.previewLifecycle;
    this.previewLoadActive = true;
    void prepareReaderFontFamily(family).then((): void => {
      const current = this.host.getReadyPreviewFamilies();
      if (lifecycle === this.previewLifecycle && !current.includes(family)) {
        this.host.setReadyPreviewFamilies([...current, family]);
        this.host.onPublishMinimumMeasurer();
      }
    }).catch((error: Error): void => {
      hilog.warn(0x5244, 'Reader', 'Font preview preparation failed: %{private}s', error.message);
    }).finally((): void => {
      this.previewLoadActive = false;
      this.requestedPreviewFamilies.delete(family);
      this.loadNextPreview();
    });
  }

  beginDrag(font: ReaderAppearanceFontSlot): void {
    if (!this.host.isFullInput() || !this.host.isFontInput(font) ||
      this.fontPointerId < 0 || this.host.getDraggedFontId() !== '') return;
    const visible = this.cellPosition(font);
    this.fontOriginalOrder = normalizeReaderAppearanceFontOrder(this.host.getDisplaySnapshot().fontOrder);
    this.host.setPreviewFontOrder(this.fontOriginalOrder.slice());
    this.fontOriginalIndex = this.fontOriginalOrder.indexOf(font);
    this.fontOrigin = visible;
    this.host.setDraggedFontId(font);
    this.host.setDraggedOffsetX(0);
    this.host.setDraggedOffsetY(0);
    if (this.host.isFixedIsland()) {
      this.islandFontScrollStart = this.host.getIslandScroller().currentOffset()?.yOffset ?? 0;
      this.islandFontDragX = 0;
      this.islandFontDragY = this.fontDownY;
    }
    this.suppressFontClick = true;
    this.host.onFontReorderActivityChange(true);
    const facts: ReaderControlFontDragStart = {
      font: font, order: this.fontOriginalOrder.slice(), generation: this.fontMotionGeneration,
    };
    this.host.getVerificationSession()?.effect('font-reorder', 'drag-started', facts);
  }

  handleTouch(font: ReaderAppearanceFontSlot, event: TouchEvent): void {
    if (!this.host.isFullInput() || !this.host.isFontInput(font)) return;
    if (event.type === TouchType.Cancel) {
      this.settleDrag(false);
      return;
    }
    const touches = event.type === TouchType.Up ? event.changedTouches : event.touches;
    if (event.type === TouchType.Down) {
      if (this.fontPointerId >= 0) return;
      const pointer = event.changedTouches.length > 0 ? event.changedTouches[0] : touches[0];
      if (pointer === undefined) return;
      this.retireOrderPresentation();
      this.suppressFontClick = false;
      this.fontPointerId = pointer.id;
      this.fontDownX = pointer.windowX;
      this.fontDownY = pointer.windowY;
      const track = this.fontTracks.get(font);
      if (track !== undefined) {
        const visible = this.cellPosition(font);
        this.fontTracks.set(font, new MotionPointTrack(visible, visible, readerMotionNowMs(), 0));
      }
      return;
    }
    for (let index = 0; index < touches.length; index += 1) {
      const pointer = touches[index];
      if (pointer.id !== this.fontPointerId) continue;
      if (this.host.getDraggedFontId() === font) {
        event.stopPropagation();
        if (this.host.isFixedIsland()) {
          this.islandFontDragX = pointer.windowX - this.fontDownX;
          this.islandFontDragY = pointer.windowY;
          this.syncIslandDrag();
        } else {
          this.updateDrag(pointer.windowX - this.fontDownX, pointer.windowY - this.fontDownY);
        }
        if (event.type === TouchType.Up) {
          this.settleDrag(true);
          return;
        }
        if (this.host.isFixedIsland()) this.updateIslandAutoScroll();
      }
      if (event.type === TouchType.Up) {
        this.fontPointerId = -1;
        if (this.host.getDraggedFontId() === '') {
          this.animatePositions(this.capturePositions(), motionSpecGet('reader.font.reorder.settle')!.durationMs);
        }
      }
      return;
    }
  }

  private syncIslandDrag(): void {
    if (this.host.getDraggedFontId() === '') return;
    const scroll = this.host.getIslandScroller().currentOffset()?.yOffset ?? this.islandFontScrollStart;
    this.updateDrag(this.islandFontDragX, this.islandFontDragY - this.fontDownY + scroll - this.islandFontScrollStart);
  }

  private islandAutoScrollDelta(): number {
    if (this.host.getDraggedFontId() === '') return 0;
    return readerControlIslandFontAutoScrollDelta(
      this.islandFontDragY - this.islandScrollTop,
      this.islandScrollHeight,
      this.islandFontDragY - this.fontDownY,
    );
  }

  private usesNativeReorder(): boolean {
    return this.host.getVerificationSession()?.observing() !== true &&
      !readerTransitionFrameSamplingEnabled() && !this.host.isReduceMotion() && this.host.isFullInput();
  }

  private updateIslandAutoScroll(): void {
    if (this.islandFontScrollRunning || this.islandAutoScrollDelta() === 0) return;
    this.islandFontScrollRunning = true;
    const generation = ++this.islandFontScrollGeneration;
    this.scheduleIslandAutoScrollFrame(generation);
  }

  private scheduleIslandAutoScrollFrame(generation: number): void {
    try {
      this.host.getUIContext().postFrameCallback(new ReaderFontMotionFrameCallback((): void => {
        if (!this.host.isFeedbackMounted() || generation !== this.islandFontScrollGeneration ||
          !this.islandFontScrollRunning) return;
        const delta = this.islandAutoScrollDelta();
        const scroller = this.host.getIslandScroller();
        const offset = scroller.currentOffset()?.yOffset ?? 0;
        if (delta === 0 || (delta < 0 && offset <= 0) || (delta > 0 && scroller.isAtEnd())) {
          this.stopIslandAutoScroll();
        } else {
          scroller.scrollBy(0, delta);
          this.scheduleIslandAutoScrollFrame(generation);
        }
      }));
    } catch (_) {
      this.stopIslandAutoScroll();
    }
  }

  private stopIslandAutoScroll(): void {
    this.islandFontScrollGeneration += 1;
    this.islandFontScrollRunning = false;
  }

  private updateDrag(x: number, y: number): void {
    if (this.fontOriginalIndex < 0) return;
    const useNative = this.usesNativeReorder();
    const positions = useNative ? undefined : this.capturePositions();
    const previous = this.host.getPreviewFontOrder().join('|');
    this.host.setDraggedOffsetX(x);
    this.host.setDraggedOffsetY(y);
    const nextOrder = computeAppearanceNextFontOrder(
      this.host.isFixedIsland(), this.host.getAvailableWidth(), this.host.isMoreSheetMode(),
      this.host.getFrame(), this.fontOrigin, this.fontOriginalOrder, this.fontOriginalIndex,
      this.host.getDraggedFontId(), this.host.getImportLayout(), x, y,
    );
    if (previous !== nextOrder.join('|')) {
      if (useNative) {
        const duration = motionSpecGet('reader.font.reorder.shift')!.durationMs;
        try {
          this.host.getUIContext().animateTo({ duration, curve: this.fontMotionCurve }, (): void => {
            this.host.setPreviewFontOrder(nextOrder);
          });
        } catch (_) {
          this.host.setPreviewFontOrder(nextOrder);
        }
      } else {
        this.host.setPreviewFontOrder(nextOrder);
        this.animatePositions(positions!, motionSpecGet('reader.font.reorder.shift')!.durationMs, 'shift');
      }
    }
  }

  cancelDrag(): void {
    this.stopIslandAutoScroll();
    this.retireOrderPresentation();
    const active = this.host.getDraggedFontId() !== '';
    this.host.setDraggedFontId('');
    this.host.setDraggedOffsetX(0);
    this.host.setDraggedOffsetY(0);
    this.host.setPreviewFontOrder([]);
    this.host.setNativeSettlingOrder([]);
    this.fontOriginalIndex = -1;
    this.fontPointerId = -1;
    this.fontVerification.finish(this.host.getVerificationSession(), 'interrupted');
    this.fontMotionGeneration += 1;
    this.fontTracks.clear();
    this.host.setFontMotionTimeMs(readerMotionNowMs());
    if (active) this.host.onFontReorderActivityChange(false);
  }

  cellPosition(font: ReaderAppearanceFontSlot): ReaderControlAppearancePoint {
    if (this.host.getDraggedFontId() === font) {
      return {
        x: this.fontOrigin.x + this.host.getDraggedOffsetX(),
        y: this.fontOrigin.y + this.host.getDraggedOffsetY(),
      };
    }
    const track = this.fontTracks.get(font);
    return track === undefined ? this.slotPosition(font, this.host.getFrame(), this.host.getFontIds()) :
      track.sample(this.host.getFontMotionTimeMs(), (p: number): number => this.fontMotionCurve.interpolate(p));
  }

  private slotPosition(
    font: ReaderAppearanceFontSlot,
    frame: ReaderControlAppearanceFrame,
    order: ReaderAppearanceFontSlot[],
  ): ReaderControlAppearancePoint {
    if (!this.host.isFixedIsland()) {
      const quick = order.filter((slot: ReaderAppearanceFontSlot): boolean => slot !== 'import');
      const actor = readerControlAppearanceFontActor(
        frame, quick.indexOf(font), order.indexOf(font), font === 'import', this.host.getImportLayout(),
      );
      return this.host.getActorPosition(actor, font !== 'import');
    }
    const inset = this.host.isMoreSheetMode() ? 60 : 16;
    const grid = readerControlIslandFontGrid(Math.max(0, this.host.getAvailableWidth() - inset - TOK_BORDER_W * 2));
    const index = Math.max(0, order.indexOf(font));
    return { x: index % grid.columns * grid.columnStride, y: Math.floor(index / grid.columns) * grid.rowStride };
  }

  private capturePositions(): Map<string, ReaderControlAppearancePoint> {
    const positions: Map<string, ReaderControlAppearancePoint> = new Map();
    for (const font of this.host.getFontIds()) positions.set(font, this.cellPosition(font));
    return positions;
  }

  private animatePositions(
    positions: Map<string, ReaderControlAppearancePoint>,
    duration: number,
    verificationType: 'shift' | 'settle' = 'settle',
    destination?: ReaderAppearanceFontSlot[],
  ): void {
    const now = readerMotionNowMs();
    this.host.setFontMotionTimeMs(now);
    const generation = ++this.fontMotionGeneration;
    this.fontTracks.clear();
    if (this.host.isReduceMotion() || !this.host.isFullInput()) return;
    const session = this.host.getVerificationSession();
    const observing = session?.observing() === true;
    const observedTracks: ReaderControlFontVerificationTrack[] = [];
    const targetOrder = destination ?? this.host.getFontIds();
    const frame = this.host.getFrame();
    for (const font of targetOrder) {
      if (font === this.host.getDraggedFontId()) continue;
      const from = positions.get(font);
      if (from === undefined) continue;
      const to = this.slotPosition(font, frame, targetOrder);
      this.fontTracks.set(font, new MotionPointTrack(from, to, now, duration));
      if (observing) {
        observedTracks.push(new ReaderControlFontVerificationTrack(
          'reader-control-font-' + font, from.x, from.y, to.x, to.y,
        ));
      }
    }
    if (observing) {
      this.fontVerification.begin(session, generation, verificationType, now, duration, targetOrder.slice(), observedTracks);
    }
    this.scheduleFontFrame(generation);
  }

  private scheduleFontFrame(generation: number): void {
    const context = this.host.getUIContext();
    context.postFrameCallback(new ReaderFontMotionFrameCallback((timeNs: number): void => {
      if (generation !== this.fontMotionGeneration) return;
      const session = this.host.getVerificationSession();
      this.fontVerification.observe(session, context, generation, timeNs, this.host.getFontMotionTimeMs(), false);
      this.host.setFontMotionTimeMs(readerMotionNowMs());
      let running = false;
      this.fontTracks.forEach((track: MotionPointTrack): void => {
        if (track.running(this.host.getFontMotionTimeMs())) running = true;
      });
      if (running) {
        this.scheduleFontFrame(generation);
      } else {
        if (this.fontPointerId < 0 && this.pendingFontOrder === undefined) {
          this.fontTracks.clear();
          this.host.onSnapshotChanged();
        }
        if (session?.observing() === true) {
          context.postFrameCallback(new ReaderFontMotionFrameCallback((endpointNs: number): void => {
            if (generation !== this.fontMotionGeneration) return;
            this.fontVerification.observe(session, context, generation, endpointNs, this.host.getFontMotionTimeMs(), true);
            this.fontVerification.finish(session, 'completed');
          }));
        }
      }
    }));
  }

  retireOrderPresentation(): void {
    const pending = this.pendingFontOrder;
    this.pendingFontOrder = undefined;
    pending?.presentation.retire();
  }

  reconcileOrderPresentation(): void {
    const pending = this.pendingFontOrder;
    if (pending?.admitted !== true) return;
    if (!pending.presentation.current()) {
      this.restoreAdmittedPositions();
      return;
    }
    if (this.host.getFontIds().join('|') !== pending.order ||
      normalizeReaderAppearanceFontOrder(this.host.getDisplaySnapshot().fontOrder).join('|') !== pending.order) return;
    this.pendingFontOrder = undefined;
    this.host.setNativeSettlingOrder([]);
    for (const track of this.fontTracks.values()) {
      if (track.running(this.host.getFontMotionTimeMs())) return;
    }
    this.fontTracks.clear();
  }

  private restoreAdmittedPositions(): void {
    this.retireOrderPresentation();
    this.host.setNativeSettlingOrder([]);
    if (this.host.isFeedbackMounted() && this.host.isFullInput() && this.fontTracks.size > 0) {
      this.animatePositions(this.capturePositions(), motionSpecGet('reader.font.reorder.settle')!.durationMs);
    } else {
      this.fontTracks.clear();
    }
  }

  private observeOrderPresentation(order: ReaderAppearanceFontSlot[]): void {
    const presentation = this.host.onFontOrderChange(order);
    const pending: ReaderControlPendingFontOrder = { presentation: presentation, order: order.join('|'), admitted: false };
    this.pendingFontOrder = pending;
    void presentation.displayed.then((displayed: boolean): void => {
      if (this.pendingFontOrder !== pending) return;
      if (displayed) {
        pending.admitted = true;
        this.reconcileOrderPresentation();
        return;
      }
      this.restoreAdmittedPositions();
    });
  }

  settleDrag(commit: boolean): void {
    if (this.host.getDraggedFontId() === '') {
      this.cancelDrag();
      return;
    }
    const next = this.host.getPreviewFontOrder().slice();
    const changed = next.join('|') !==
      normalizeReaderAppearanceFontOrder(this.host.getDisplaySnapshot().fontOrder).join('|');
    if (this.usesNativeReorder()) {
      this.stopIslandAutoScroll();
      this.retireOrderPresentation();
      this.fontMotionGeneration += 1;
      this.fontTracks.clear();
      this.host.onFontReorderActivityChange(false);
      const facts: ReaderControlFontDragRelease = { commit: commit, changed: changed, order: next };
      this.host.getVerificationSession()?.effect('font-reorder', 'drag-released', facts);
      const duration = motionSpecGet('reader.font.reorder.settle')!.durationMs;
      const applySettle = (): void => {
        this.host.setDraggedFontId('');
        this.host.setDraggedOffsetX(0);
        this.host.setDraggedOffsetY(0);
        this.host.setPreviewFontOrder([]);
        this.fontOriginalIndex = -1;
        this.fontPointerId = -1;
        this.host.setNativeSettlingOrder(commit && changed ? next : []);
      };
      try {
        this.host.getUIContext().animateTo({
          duration,
          curve: this.fontMotionCurve,
          onFinish: (): void => {
            if (this.pendingFontOrder === undefined) this.host.setNativeSettlingOrder([]);
          },
        }, applySettle);
      } catch (_) {
        applySettle();
      }
      if (commit && changed) this.observeOrderPresentation(next);
      return;
    }
    const positions = this.capturePositions();
    this.cancelDrag();
    const facts: ReaderControlFontDragRelease = { commit: commit, changed: changed, order: next };
    this.host.getVerificationSession()?.effect('font-reorder', 'drag-released', facts);
    this.animatePositions(positions, motionSpecGet('reader.font.reorder.settle')!.durationMs, 'settle',
      commit ? next : undefined);
    if (commit && changed) this.observeOrderPresentation(next);
  }
}
