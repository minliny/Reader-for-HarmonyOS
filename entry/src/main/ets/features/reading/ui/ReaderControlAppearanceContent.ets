import type { ReaderControlFontOrderPresentation } from './ReaderControlPresentationCoordinator';
import { readerControlAppearanceThemeSummary, readerControlAppearanceThemeActionLabel, measureReaderControlAppearanceMinimum, type ReaderControlAppearanceMinimumInput, type ReaderControlAppearanceMeasuredMinimum } from './ReaderControlAppearanceMinimum';

import { readerControlModuleProfileMatches, readerControlModuleFactsMatch, type ReaderControlPreparedModuleProfile, type ReaderControlModuleFacts } from './ReaderControlMinimumMeasurement';
import { ReaderTransientFeedback } from '../../../ui/feedback/ReaderTransientFeedback';
import { readerFontFamilyReady, registerReaderFonts } from '../../../ui/foundation/ReaderFonts';
import { readerAppColor } from '../../../ui/foundation/ReaderThemeRegistry';
import { PathShape } from '@ohos.arkui.shape';
import { sampleReaderControlMotionPresentation, ReaderControlMotionPathCache,
  type ReaderControlMotionPresentation } from './ReaderControlMotionPresentation';
import { createReaderControlMorphScroll, advanceReaderControlMorphScroll, observeReaderControlMorphScroll,
  readerControlMorphScrollTranslation, readerControlMorphScrollExtent, readerControlMorphScrollAllowsNative,
  readerControlMorphScrollPath, sampleReaderControlMorphScrollPath,
  type ReaderControlMorphScrollPath, type ReaderControlMorphScrollState } from './ReaderControlMorphScroll';
import type { ReaderControlVerificationSession } from './ReaderControlVerificationSession';
import type { ReaderControlCandidateWidths, ReaderControlModuleMeasurer,
  ReaderControlModuleMinimum } from './ReaderLayoutGeometry';
import {
  READER_CONTROL_APPEARANCE_THEMES,
  readerControlAppearanceThemeScheme,
} from './ReaderControlAppearanceStyle';
import {
  createDefaultReaderAppearanceSnapshot, normalizeReaderAppearanceFontOrder,
  type ReaderAppearanceAlignment, type ReaderAppearanceFont,
  type ReaderAppearanceFontSlot, type ReaderAppearanceIndent, type ReaderAppearanceMetric,
  type ReaderAppearanceSnapshot, type ReaderAppearanceStepDirection, type ReaderAppearanceTheme,
} from '../application/ReaderAppearanceState';
import { readerAppearanceFontSlotFamily, readerAppearanceFontSlotLabel } from './ReaderAppearanceRenderStyle';
import type { ReaderChineseConversionMode } from '../../../common/reading/ReaderChineseConversionTypes';
import type { ReaderPageTurnStyle } from '../../../common/reading/ReaderSettingsState';
import {
  readerControlAppearanceEndpoint, readerControlAppearanceFontActor,
  readerControlAppearanceFontInput, sampleReaderControlAppearance,
  type ReaderControlAppearanceActor, type ReaderControlAppearanceFrame,
  type ReaderControlAppearanceImportLayout,
  type ReaderControlAppearanceMinimumProfile,
} from './ReaderControlAppearanceGeometry';
import {
  applyReaderAppearanceSelect,
  computeAppearanceLayoutMetrics,
  nextReaderAppearanceSelectFocusId,
  readerAppearanceSelectDisplayValue,
  readerAppearanceSelectOptions,
  ReaderFontMotionFrameCallback,
  type ReaderControlAppearanceLayoutMetrics,
  type ReaderControlAppearancePoint,
} from './ReaderControlAppearanceHelpers';
import {
  buildAppearanceClipRects,
  buildAppearanceMinimumInput,
  computeAppearanceRestoreScrollTarget,
  computeAppearanceSelectAnchor,
  runAppearanceSelectMotionTrace,
} from './ReaderControlAppearanceMotionLogic';
import { ReaderControlAppearanceFontController } from './ReaderControlAppearanceFontDragController';
import { ReaderControlAppearanceMoreSheet } from './ReaderControlAppearanceMoreSheet';
import {
  ReaderControlAppearanceFontCell,
  ReaderControlAppearanceFontHeaders,
  ReaderControlAppearanceThemeActionButton,
  ReaderControlAppearanceThemeHeaders,
  ReaderControlAppearanceThemeShell,
  ReaderControlAppearanceThemeSwatch,
} from './ReaderControlAppearanceThemeFontCards';
import {
  ReaderControlAppearanceLayoutSection,
  ReaderControlAppearanceSelectOverlay,
} from './ReaderControlAppearanceLayoutSection';

export type { ReaderControlFontOrderPresentation } from './ReaderControlPresentationCoordinator';

/**
 * Restored Appearance 1691:20749: viewport content ONLY. The common Stage owns
 * shell, brightness, module navigation, Full header, handle, gesture and clock.
 * Registry swatches and font cells keep one semantic identity for the whole
 * morph. There is no Quick tree / Full tree cross-fade or actor-local animation.
 */
@Component
export struct ReaderControlAppearanceContent {
  private adoptedPrepared: ReaderControlPreparedModuleProfile | undefined = undefined;
  private presentationPrepared(): ReaderControlPreparedModuleProfile | undefined {
    const current = this.preparedMinimum;
    if (current !== undefined && current.identity === this.minimumIdentity && current.key === this.minimumKey &&
      readerControlModuleProfileMatches(current.moduleData, 'appearance') && readerControlModuleFactsMatch(current.facts, 'appearance')) return current;
    const adopted = this.adoptedPrepared;
    return this.preparedMinimumRequired && adopted !== undefined &&
      readerControlModuleProfileMatches(adopted.moduleData, 'appearance') && readerControlModuleFactsMatch(adopted.facts, 'appearance') ? adopted : undefined;
  }
  private preparedProfile(): ReaderControlAppearanceMinimumProfile | undefined {
    return this.presentationPrepared()?.moduleData.appearance;
  }
  private displaySnapshot(): ReaderAppearanceSnapshot {
    return this.displayedFacts()?.readViewSnapshot() ?? this.snapshot;
  }
  private displayedFacts(): ReaderControlAppearanceMinimumInput | undefined {
    return this.preparedMinimumRequired && this.preparedProfile() !== undefined ? this.presentationPrepared()?.facts.appearance : undefined;
  }
  private adoptedPreparedKey: string = '';
  private onPreparedMinimumChanged(): void {
    if (!this.preparedMinimumRequired) { this.onMinimumKeyChanged(); return; }
    const prepared = this.preparedMinimum;
    if (prepared === undefined || prepared.identity !== this.minimumIdentity || prepared.key !== this.minimumKey ||
      !readerControlModuleProfileMatches(prepared.moduleData, 'appearance') || !readerControlModuleFactsMatch(prepared.facts, 'appearance')) return;
    this.adoptedPrepared = prepared;
    const adopted = `${prepared.identity}|${prepared.key}`;
    if (adopted === this.adoptedPreparedKey) {
      this.fontController.reconcileOrderPresentation();
      return;
    }
    this.adoptedPreparedKey = adopted;
    this.onMinimumKeyChanged();
  }
  private feedbackMounted: boolean = false;
  private readonly transientFeedback: ReaderTransientFeedback = new ReaderTransientFeedback();
  @StorageLink('readerAppScheme') private appThemeScheme: string = 'day';
  @StorageLink('readerWindowMetricsRevision') @Watch('publishMinimumMeasurer') private minimumMetricsRevision: number = 0;

  @Prop moreSheetMode: boolean = false;
  @Prop fontScale: number = 1;
  onOpenMore: () => void = (): void => {};
  @Prop fixedIsland: boolean = false;
  @Prop @Watch('onPreparedMinimumChanged') preparedMinimum: ReaderControlPreparedModuleProfile | undefined = undefined;
  @Prop preparedMinimumRequired: boolean = false;
  onMinimumFactsChanged: (identity: string, facts: ReaderControlModuleFacts) => void =
    (_identity: string, _facts: ReaderControlModuleFacts): void => {};
  @Prop @Watch('onMotionChanged') motionProgress: number = 0;
  @Prop availableWidth: number = 286;
  @Prop availableHeight: number = 190;
  @Prop fullContentHeight: number = 666;
  @Prop expandedLayout: boolean = false;
  @Prop reduceMotion: boolean = false;
  @Prop @Watch('onInputChanged') interactionEnabled: boolean = true;
  inputCurrent?: () => boolean;
  @Prop importLayout: ReaderControlAppearanceImportLayout = 'ordered-slot-approved';
  @Prop @Watch('requestSelectClose') dismissTemporaryRevision: number = 0;
  @Prop @Watch('onSnapshotChanged') snapshot: ReaderAppearanceSnapshot = createDefaultReaderAppearanceSnapshot();
  @Prop @Watch('publishMinimumMeasurer') minimumIdentity: string = '';
  @Prop @Watch('onPreparedMinimumChanged') minimumKey: string = '';
  onMinimumMeasurerReady: (identity: string, measurer: ReaderControlModuleMeasurer | undefined) => void =
    (_identity: string, _measurer: ReaderControlModuleMeasurer | undefined): void => {};
  @Prop chineseConversionIdentity: string = '';
  @Prop @Watch('publishMinimumMeasurer') chineseConversionMode: ReaderChineseConversionMode = 'none';
  @Prop pageTurnStyle: ReaderPageTurnStyle = 'slide';
  @Prop pageTurnSimulationAvailable: boolean = true;
  onThemeChange: (theme: ReaderAppearanceTheme) => void = (_theme: ReaderAppearanceTheme): void => {};
  onSetDayTheme: (theme: ReaderAppearanceTheme) => void = (_theme: ReaderAppearanceTheme): void => {};
  onSetNightTheme: (theme: ReaderAppearanceTheme) => void = (_theme: ReaderAppearanceTheme): void => {};
  onFontChange: (font: ReaderAppearanceFont) => void = (_font: ReaderAppearanceFont): void => {};
  onFontOrderChange: (order: ReaderAppearanceFontSlot[]) => ReaderControlFontOrderPresentation =
    (_order: ReaderAppearanceFontSlot[]): ReaderControlFontOrderPresentation =>
      ({ displayed: Promise.resolve(false), current: (): boolean => false, retire: (): void => {} });
  onCustomFontImport: () => void = (): void => {};
  onIndentRequest: (indent: ReaderAppearanceIndent) => void = (_indent: ReaderAppearanceIndent): void => {};
  onAlignmentRequest: (current: ReaderAppearanceAlignment) => void = (_current: ReaderAppearanceAlignment): void => {};
  onMetricStep: (metric: ReaderAppearanceMetric, direction: ReaderAppearanceStepDirection) => void =
    (_metric: ReaderAppearanceMetric, _direction: ReaderAppearanceStepDirection): void => {};
  onChineseConversionChange: (mode: ReaderChineseConversionMode, identity?: string) => void = (_mode: ReaderChineseConversionMode): void => {};
  onPageTurnStyleChange: (style: ReaderPageTurnStyle) => void = (_style: ReaderPageTurnStyle): void => {};
  onFontReorderActivityChange: (active: boolean) => void = (_active: boolean): void => {};
  onTemporaryLayerChange: (active: boolean) => void = (_active: boolean): void => {};

  @State private openSelect: string = '';
  @State private selectClosing: boolean = false;
  @State private selectIdentity: string = '';
  private selectGeneration: number = 0;
  private readonly selectFocusId: string = nextReaderAppearanceSelectFocusId();
  private selectInputRevision: number = 0;
  private selectCloseInputRevision: number = -1;
  @State private selectAnchorX: number = 0;
  @State private selectAnchorY: number = 0;
  @State private selectAnchorHeight: number = 0;
  @State private scrollMotion: ReaderControlMorphScrollState = createReaderControlMorphScroll();
  @State private draggedFontId: string = '';
  @State private draggedFontOffsetX: number = 0;
  @State private draggedFontOffsetY: number = 0;
  @State private previewFontOrder: ReaderAppearanceFontSlot[] = [];
  @State private readyPreviewFamilies: string[] = [];
  private readonly scroller: Scroller = new Scroller();
  private readonly islandScroller: Scroller = new Scroller();
  @State private nativeSettlingOrder: ReaderAppearanceFontSlot[] = [];
  @State private fontMotionTimeMs: number = 0;
  verificationSession: ReaderControlVerificationSession | undefined = undefined;

  private readonly fontController: ReaderControlAppearanceFontController = new ReaderControlAppearanceFontController({
    getUIContext: (): UIContext => this.getUIContext(),
    isFeedbackMounted: (): boolean => this.feedbackMounted,
    isFixedIsland: (): boolean => this.fixedIsland,
    isMoreSheetMode: (): boolean => this.moreSheetMode,
    isReduceMotion: (): boolean => this.reduceMotion,
    isFullInput: (): boolean => this.fullInput(),
    isFontInput: (font: ReaderAppearanceFontSlot): boolean => this.fontInput(font),
    getAvailableWidth: (): number => this.availableWidth,
    getImportLayout: (): ReaderControlAppearanceImportLayout => this.importLayout,
    getDisplaySnapshot: (): ReaderAppearanceSnapshot => this.displaySnapshot(),
    getFrame: (): ReaderControlAppearanceFrame => this.frame(),
    getIslandScroller: (): Scroller => this.islandScroller,
    getActorPosition: (actor: ReaderControlAppearanceActor, shared: boolean): ReaderControlAppearancePoint =>
      this.actorPosition(actor, shared),
    getDraggedFontId: (): string => this.draggedFontId,
    setDraggedFontId: (id: string): void => { this.draggedFontId = id; },
    getDraggedOffsetX: (): number => this.draggedFontOffsetX,
    setDraggedOffsetX: (x: number): void => { this.draggedFontOffsetX = x; },
    getDraggedOffsetY: (): number => this.draggedFontOffsetY,
    setDraggedOffsetY: (y: number): void => { this.draggedFontOffsetY = y; },
    getPreviewFontOrder: (): ReaderAppearanceFontSlot[] => this.previewFontOrder,
    setPreviewFontOrder: (order: ReaderAppearanceFontSlot[]): void => { this.previewFontOrder = order; },
    getNativeSettlingOrder: (): ReaderAppearanceFontSlot[] => this.nativeSettlingOrder,
    setNativeSettlingOrder: (order: ReaderAppearanceFontSlot[]): void => { this.nativeSettlingOrder = order; },
    getFontMotionTimeMs: (): number => this.fontMotionTimeMs,
    setFontMotionTimeMs: (ms: number): void => { this.fontMotionTimeMs = ms; },
    getReadyPreviewFamilies: (): string[] => this.readyPreviewFamilies,
    setReadyPreviewFamilies: (families: string[]): void => { this.readyPreviewFamilies = families; },
    getFontIds: (): ReaderAppearanceFontSlot[] => this.fontIds(),
    getVerificationSession: (): ReaderControlVerificationSession | undefined => this.verificationSession,
    onFontOrderChange: (order: ReaderAppearanceFontSlot[]): ReaderControlFontOrderPresentation => this.onFontOrderChange(order),
    onFontReorderActivityChange: (active: boolean): void => this.onFontReorderActivityChange(active),
    onSnapshotChanged: (): void => this.onSnapshotChanged(),
    onPublishMinimumMeasurer: (): void => this.publishMinimumMeasurer(),
  });

  private cachedFrame: ReaderControlAppearanceFrame = sampleReaderControlAppearance(0, 286, 666);
  private cachedProgress: number = 0;
  private cachedWidth: number = 286;
  private cachedFullHeight: number = 666;
  private cachedThemeCount: number = -1;
  private cachedFontCount: number = -1;
  private cachedMinimum: ReaderControlAppearanceMinimumProfile | undefined = undefined;
  private endpointMinimum: ReaderControlAppearanceMinimumProfile | undefined = undefined;
  private minimumPublishedIdentity: string = '';
  private minimumMeasurerGeneration: number = 0;
  private minimumCandidateTicket: string = '';
  private readonly minimumProfiles: Map<string, ReaderControlAppearanceMeasuredMinimum> = new Map();
  private acceptedMinimum: ReaderControlAppearanceMinimumProfile | undefined = undefined;
  private acceptedMinimumFonts: ReaderAppearanceFontSlot[] = [];

  private endpointWidth: number = -1;
  private endpointHeight: number = -1;
  private endpointThemeCount: number = -1;
  private endpointFontCount: number = -1;
  private quickEndpoint: ReaderControlAppearanceFrame | undefined = undefined;
  private fullEndpoint: ReaderControlAppearanceFrame | undefined = undefined;
  private paintProgress: number = -1;
  private cachedPaint: ReaderControlMotionPresentation | undefined = undefined;
  private fontOrderKey: string = '';
  private cachedFontIds: ReaderAppearanceFontSlot[] = [];
  @State private extendedScrollOffset: number = 0;
  private extendedScrollPath: ReaderControlMorphScrollPath = readerControlMorphScrollPath(0, 0);
  private extendedScrollInMotion: boolean = false;
  private extendedScrollEndpoint: number = 0;

  aboutToAppear(): void {
    this.feedbackMounted = true;
    registerReaderFonts(this.getUIContext().getFont());
    this.publishMinimumMeasurer();
    if (this.preparedMinimumRequired) this.onPreparedMinimumChanged();
  }

  aboutToDisappear(): void {
    this.adoptedPrepared = undefined;
    this.adoptedPreparedKey = '';
    this.feedbackMounted = false;
    this.transientFeedback.reset();
    if (this.minimumPublishedIdentity.length > 0)
      this.onMinimumMeasurerReady(this.minimumPublishedIdentity, undefined);
    this.minimumPublishedIdentity = '';
    this.minimumMeasurerGeneration += 1;
    this.minimumProfiles.clear();
    this.minimumCandidateTicket = '';
    this.selectInputRevision += 1;
    this.dismissTemporaryLayer();
    this.fontController.dispose();
  }

  private currentInputEnabled(): boolean {
    return (!this.preparedMinimumRequired || this.presentationPrepared()?.ownerCurrent?.() === true) &&
      this.interactionEnabled && (this.inputCurrent?.() ?? true);
  }

  private minimumInput(): ReaderControlAppearanceMinimumInput {
    const order = this.draggedFontId === '' ? normalizeReaderAppearanceFontOrder(this.snapshot.fontOrder) : this.previewFontOrder.slice();
    return buildAppearanceMinimumInput(this.snapshot, order, this.readyPreviewFamilies, this.chineseConversionMode);
  }

  private publishMinimumMeasurer(): void {
    if (!this.feedbackMounted) return;
    if (this.preparedMinimumRequired) {
      if (this.minimumIdentity.length > 0) this.onMinimumFactsChanged(this.minimumIdentity, { module: 'appearance', appearance: this.minimumInput() });
      return;
    }
    const generation = ++this.minimumMeasurerGeneration;
    const identity = this.minimumIdentity;
    if (this.minimumPublishedIdentity.length > 0 && this.minimumPublishedIdentity !== identity)
      this.onMinimumMeasurerReady(this.minimumPublishedIdentity, undefined);
    this.minimumPublishedIdentity = identity;
    if (identity.length === 0) return;
    const measurer: ReaderControlModuleMeasurer = (widths: ReaderControlCandidateWidths,
      key: string): ReaderControlModuleMinimum | undefined => {
      if (!this.feedbackMounted || this.minimumIdentity !== identity ||
        generation !== this.minimumMeasurerGeneration) return undefined;
      const separator = key.lastIndexOf('|');
      const ticket = separator >= 0 ? key.slice(0, separator) : key;
      if (ticket !== this.minimumCandidateTicket) {
        const selected = this.minimumProfiles.get(this.minimumKey);
        this.minimumProfiles.clear();
        if (selected !== undefined) this.minimumProfiles.set(this.minimumKey, selected);
        this.minimumCandidateTicket = ticket;
      }
      const cached = this.minimumProfiles.get(key);
      if (cached !== undefined) return cached.minimum;
      const measured = measureReaderControlAppearanceMinimum(this.getUIContext(), widths, this.minimumInput());
      if (measured === undefined) return undefined;
      this.minimumProfiles.set(key, measured);
      return measured.minimum;
    };
    this.onMinimumMeasurerReady(identity, measurer);
  }

  private minimumProfile(): ReaderControlAppearanceMinimumProfile | undefined {
    if (this.preparedMinimumRequired) return this.preparedProfile();
    const measured = this.minimumProfiles.get(this.minimumKey);
    return this.preparedProfile() ?? measured?.profile ?? this.acceptedMinimum;
  }

  private hasPendingFontReorder(): boolean {
    return this.draggedFontId !== '' || this.fontController.fontPointerId >= 0 ||
      this.fontController.fontTracks.size > 0 || this.fontController.pendingFontOrder !== undefined;
  }

  private onMinimumKeyChanged(): void {
    const measured = this.preparedMinimumRequired ? undefined : this.minimumProfiles.get(this.minimumKey);
    const profile = this.preparedProfile() ?? measured?.profile;
    if (profile !== undefined) {
      const previous = this.acceptedMinimum;
      const previousFonts = this.acceptedMinimumFonts;
      this.acceptedMinimum = profile;
      this.acceptedMinimumFonts = this.fontIds().slice();
      if (previous !== undefined) this.restoreMinimumScroll(previous, profile, previousFonts);
    }
    if (this.hasPendingFontReorder()) this.fontController.cancelDrag();
    if (this.openSelect !== '' && !this.selectClosing) this.positionSelect(this.openSelect);
  }

  private restoreMinimumScroll(previous: ReaderControlAppearanceMinimumProfile,
    next: ReaderControlAppearanceMinimumProfile, previousFonts: ReaderAppearanceFontSlot[]): void {
    const offset = this.scroller.currentOffset()?.yOffset;
    if (!this.sharedInput() || offset === undefined || !Number.isFinite(offset) || offset <= 0) return;
    const target = computeAppearanceRestoreScrollTarget(
      offset, this.motionProgress, this.availableWidth, this.availableHeight, this.fullContentHeight,
      this.themeIds().length, previousFonts, this.fontIds().slice(), previous, next,
      this.fullInput(), this.importLayout,
    );
    const identity = this.minimumIdentity, key = this.minimumKey, lifecycle = this.fontController.previewLifecycle;
    const inputRevision = this.selectInputRevision;
    this.getUIContext().postFrameCallback(new ReaderFontMotionFrameCallback((): void => {
      if (!this.feedbackMounted || !this.sharedInput() || identity !== this.minimumIdentity || key !== this.minimumKey ||
        lifecycle !== this.fontController.previewLifecycle || inputRevision !== this.selectInputRevision) return;
      const current = this.scroller.currentOffset()?.yOffset;
      if (current === undefined || !Number.isFinite(current) || Math.abs(current - offset) > .1) return;
      this.scroller.scrollTo({ xOffset: 0, yOffset: target, animation: false });
      this.onFullDidScroll();
      if (this.openSelect !== '' && !this.selectClosing) this.positionSelect(this.openSelect);
    }));
  }

  private layoutMetrics(): ReaderControlAppearanceLayoutMetrics {
    return computeAppearanceLayoutMetrics(this.frame().sectionWidth, this.minimumProfile());
  }

  private frame(): ReaderControlAppearanceFrame {
    const count = this.themeIds().length;
    const fonts = this.fontIds().length - 1;
    const minimum = this.minimumProfile();
    if (this.cachedProgress !== this.motionProgress || this.cachedWidth !== this.availableWidth ||
      this.cachedFullHeight !== this.fullContentHeight || this.cachedThemeCount !== count || this.cachedFontCount !== fonts ||
      this.cachedMinimum !== minimum) {
      this.cachedProgress = this.motionProgress;
      this.cachedWidth = this.availableWidth;
      this.cachedFullHeight = this.fullContentHeight;
      this.cachedThemeCount = count;
      this.cachedFontCount = fonts;
      this.cachedMinimum = minimum;
      this.cachedFrame = sampleReaderControlAppearance(this.motionProgress, this.availableWidth,
        this.fullContentHeight, count, fonts, minimum);
    }
    return this.cachedFrame;
  }

  private endpointFrame(full: boolean): ReaderControlAppearanceFrame {
    const count = this.themeIds().length;
    const fonts = this.fontIds().length - 1;
    const minimum = this.minimumProfile();
    if (this.endpointWidth !== this.availableWidth || this.endpointHeight !== this.fullContentHeight ||
      this.endpointThemeCount !== count || this.endpointFontCount !== fonts || this.quickEndpoint === undefined || this.fullEndpoint === undefined ||
      this.endpointMinimum !== minimum) {
      this.endpointWidth = this.availableWidth;
      this.endpointHeight = this.fullContentHeight;
      this.endpointThemeCount = count;
      this.endpointFontCount = fonts;
      this.endpointMinimum = minimum;
      this.quickEndpoint = sampleReaderControlAppearance(0, minimum === undefined ? this.availableWidth :
        this.availableWidth + 52 * (1 - this.motionProgress) - 52,
        this.fullContentHeight, count, fonts, minimum);
      this.fullEndpoint = sampleReaderControlAppearance(1, minimum === undefined ? this.availableWidth :
        this.availableWidth + 52 * (1 - this.motionProgress),
        this.fullContentHeight, count, fonts, minimum);
    }
    return full ? this.fullEndpoint! : this.quickEndpoint!;
  }

  private fullInput(): boolean {
    return this.fixedIsland ? this.currentInputEnabled() : readerControlAppearanceEndpoint(this.motionProgress, this.currentInputEnabled()) === 'full';
  }
  private sharedInput(): boolean {
    return readerControlAppearanceEndpoint(this.motionProgress, this.currentInputEnabled()) !== 'none';
  }
  private extendedThemes(): boolean {
    const minimum = this.minimumProfile();
    return this.themeIds().length > 8 || this.fontIds().length > 9 || (minimum !== undefined &&
      (Math.ceil(this.themeIds().length / minimum.quickThemeColumns) > 2 ||
        Math.ceil((this.fontIds().length - 1) / minimum.quickFontColumns) > 2 ||
        this.frame().quickContentHeight > this.availableHeight));
  }
  private scrollInput(): boolean { return this.extendedThemes() ? this.sharedInput() : this.fullInput(); }
  private scrollContentHeight(): number {
    if (!this.extendedThemes()) return Math.max(this.frame().contentHeight,
      this.availableHeight + readerControlMorphScrollExtent(this.scrollMotion));
    const frame = this.frame();
    return Math.max(this.availableHeight, frame.quickContentHeight +
      (frame.contentHeight - frame.quickContentHeight) * frame.progress,
      this.availableHeight + this.extendedScrollOffset);
  }
  private presentation(): ReaderControlMotionPresentation {
    if (this.cachedPaint === undefined || this.paintProgress !== this.motionProgress) {
      this.paintProgress = this.motionProgress;
      this.cachedPaint = sampleReaderControlMotionPresentation(this.motionProgress, this.reduceMotion);
    }
    return this.cachedPaint;
  }

  private pathCache: ReaderControlMotionPathCache<PathShape> = new ReaderControlMotionPathCache<PathShape>(
    (path: string): PathShape => new PathShape().commands(path));

  private sharedClip(kind: 'theme' | 'font', index: number, font: ReaderAppearanceFontSlot = 'system'): PathShape {
    const full = this.endpointFrame(true);
    const quick = this.endpointFrame(false);
    const a = kind === 'theme' ? full.themeSwatches[index] : this.fontActorAt(font, full);
    const b = kind === 'theme' ? this.frame().themeSwatches[index] : this.fontActor(font);
    const c = kind === 'theme' ? quick.themeSwatches[index] : this.fontActorAt(font, quick);
    const currentOffset = this.extendedScrollInMotion ?
      sampleReaderControlMorphScrollPath(this.extendedScrollPath, this.motionProgress) : this.extendedScrollOffset;
    const fullOffset = this.extendedScrollInMotion ? this.extendedScrollPath.fullOffset :
      this.motionProgress === 1 ? this.extendedScrollOffset : 0;
    const quickOffset = this.extendedScrollInMotion ? this.extendedScrollPath.quickOffset :
      this.motionProgress === 0 ? this.extendedScrollOffset : 0;
    return this.pathCache.fromPath(
      `${kind}:${index}:${font}`,
      buildAppearanceClipRects(
        this.motionProgress, this.extendedThemes(), a, b, c, this.fullContentHeight,
        this.scrollMotion.fullScrollOffset, currentOffset, fullOffset, quickOffset,
        font === 'import' && kind === 'font', this.getUIContext().vp2px(1),
      ),
    );
  }

  private actorPosition(actor: ReaderControlAppearanceActor, shared: boolean = false): ReaderControlAppearancePoint {
    return { x: actor.x, y: actor.y + (shared ? this.sharedScrollTranslation() : this.fullOnlyScrollTranslation()) };
  }

  private syncMorphScroll(): void {
    if (this.extendedThemes()) { this.syncExtendedThemeScroll(); return; }
    const offset = this.scroller.currentOffset()?.yOffset;
    if (offset === undefined || !Number.isFinite(offset)) return;
    const update = advanceReaderControlMorphScroll(this.scrollMotion, this.motionProgress,
      this.currentInputEnabled(), offset);
    this.scrollMotion = update.state;
    if (update.targetOffset !== undefined) {
      this.scroller.scrollTo({ xOffset: 0, yOffset: update.targetOffset, animation: false });
      this.onFullDidScroll();
    }
  }
  private onFullDidScroll(): void {
    const offset = this.scroller.currentOffset()?.yOffset;
    if (offset === undefined || !Number.isFinite(offset)) return;
    if (this.extendedThemes()) {
      this.extendedScrollOffset = Math.max(0, offset);
      return;
    }
    this.scrollMotion = observeReaderControlMorphScroll(this.scrollMotion,
      offset, this.fullInput());
  }
  private nativeScrollDelta(y: number, source: ScrollSource): OffsetResult {
    if (this.extendedThemes()) return { xOffset: 0,
      yOffset: this.scrollInput() || source === ScrollSource.SCROLLER ? y : 0 };
    return { xOffset: 0, yOffset: readerControlMorphScrollAllowsNative(this.scrollMotion,
      this.fullInput(), source === ScrollSource.SCROLLER) ? y : 0 };
  }
  private sharedScrollTranslation(): number {
    if (this.extendedThemes()) return this.extendedScrollInMotion ? this.extendedScrollOffset -
      sampleReaderControlMorphScrollPath(this.extendedScrollPath, this.motionProgress) : 0;
    return readerControlMorphScrollTranslation(this.scrollMotion, this.motionProgress);
  }
  private fullOnlyScrollTranslation(): number {
    if (this.extendedThemes()) return this.extendedScrollInMotion ?
      this.extendedScrollOffset - this.extendedScrollPath.fullOffset : 0;
    return readerControlMorphScrollTranslation(this.scrollMotion, this.motionProgress, 'fullOnly');
  }

  private syncExtendedThemeScroll(): void {
    const current = this.scroller.currentOffset()?.yOffset;
    if (current === undefined || !Number.isFinite(current)) return;
    const offset = Math.max(0, current);
    this.extendedScrollOffset = offset;
    if (!this.sharedInput()) {
      if (!this.extendedScrollInMotion) {
        this.extendedScrollPath = readerControlMorphScrollPath(this.extendedScrollEndpoint, offset);
        this.extendedScrollInMotion = true;
        this.scroller.scrollTo({ xOffset: 0, yOffset: offset, animation: false });
      }
      return;
    }
    if (this.extendedScrollInMotion) {
      const target = sampleReaderControlMorphScrollPath(this.extendedScrollPath, this.motionProgress);
      this.scroller.scrollTo({ xOffset: 0, yOffset: target, animation: false });
      this.extendedScrollOffset = target;
      this.extendedScrollInMotion = false;
    }
    this.extendedScrollEndpoint = this.motionProgress;
  }

  private onMotionChanged(): void {
    this.syncMorphScroll();
    if (!this.fullInput()) {
      this.selectInputRevision += 1;
      if (this.openSelect !== '') this.dismissTemporaryLayer();
      if (this.hasPendingFontReorder()) this.fontController.cancelDrag();
    }
  }
  private onInputChanged(): void {
    this.syncMorphScroll();
    if (!this.currentInputEnabled()) {
      this.selectInputRevision += 1;
      if (this.openSelect !== '') this.dismissTemporaryLayer();
      if (this.hasPendingFontReorder()) this.fontController.cancelDrag();
    }
  }
  private dismissTemporaryLayer(returnFocus: boolean = false): void {
    if (this.openSelect === '') return;
    const kind = this.openSelect, identity = this.selectionActorIdentity();
    const inputRevision = this.selectCloseInputRevision;
    this.openSelect = '';
    this.selectClosing = false;
    this.selectIdentity = '';
    this.selectCloseInputRevision = -1;
    const generation = ++this.selectGeneration;
    this.onTemporaryLayerChange(false);
    if (returnFocus && inputRevision >= 0) this.scheduleSelectFocus(kind, identity, false, generation, inputRevision);
  }

  private inspectSelectMotion(opening: boolean, kind: string, generation: number): void {
    const inputRevision = this.selectInputRevision;
    runAppearanceSelectMotionTrace(
      this.getUIContext(), this.verificationSession, opening, kind, generation,
      this.reduceMotion, this.selectFocusId, inputRevision,
      (): boolean => this.feedbackMounted &&
        !(opening && (this.selectGeneration !== generation || this.selectClosing)) &&
        !(!opening && this.selectGeneration > generation + 1),
      (): boolean => this.feedbackMounted && this.selectInputRevision === inputRevision &&
        ((this.selectGeneration === generation && this.openSelect === kind && this.selectClosing !== opening) ||
          (!opening && this.selectGeneration === generation + 1 && this.openSelect === '')),
    );
  }

  private requestSelectClose(): void {
    if (this.openSelect === '' || this.selectClosing) return;
    if (this.selectCloseInputRevision < 0) this.selectCloseInputRevision = this.selectInputRevision;
    this.selectClosing = true;
    this.inspectSelectMotion(false, this.openSelect, this.selectGeneration);
  }

  private selectTriggerFocusId(kind: string): string { return `${this.selectFocusId}:${kind}`; }
  private selectPanelFocusPrefix(identity: string): string { return `${this.selectFocusId}:menu:${identity}`; }

  private scheduleSelectFocus(kind: string, identity: string, opening: boolean,
    generation: number, inputRevision: number): void {
    const context = this.getUIContext();
    context.postFrameCallback(new ReaderFontMotionFrameCallback((): void => {
      if (!this.feedbackMounted || !this.fullInput() || generation !== this.selectGeneration ||
        inputRevision !== this.selectInputRevision) return;
      if (opening ? identity !== this.selectionActorIdentity() || this.selectClosing : this.openSelect !== '') return;
      const option = readerAppearanceSelectOptions(kind)[0];
      if (opening && option === undefined) return;
      const target = opening ? `${this.selectPanelFocusPrefix(identity)}:${option === this.selectValue(kind) ?
        'selected' : `option:${option}`}` : this.selectTriggerFocusId(kind);
      try { context.getFocusController().requestFocus(target); }
      catch (_) { /* The native focus scope can retire before this frame. */ }
    }));
  }

  private onSnapshotChanged(): void {
    this.fontController.reconcileOrderPresentation();
    this.publishMinimumMeasurer();
  }

  private selectionActorIdentity(): string {
    return `${this.selectIdentity}:${this.openSelect === 'language' ? this.chineseConversionIdentity : ''}`;
  }
  private selectionCloseAction(): () => void {
    const identity = this.selectionActorIdentity();
    return (): void => { if (identity === this.selectionActorIdentity()) this.requestSelectClose(); };
  }
  private conversionSelectionCommit(): (value: string, identity: string) => void {
    const kind = this.openSelect, conversionIdentity = this.chineseConversionIdentity;
    return (value: string, identity: string): void => {
      if (kind === 'language' && conversionIdentity !== this.chineseConversionIdentity) return;
      this.commitSelect(value, identity, conversionIdentity);
    };
  }

  private commitSelect(value: string, identity: string, conversionIdentity: string = this.chineseConversionIdentity): void {
    if (identity !== this.selectionActorIdentity() || this.openSelect === '' || this.selectClosing || !this.fullInput()) return;
    const kind = this.openSelect;
    if (!readerAppearanceSelectOptions(kind).includes(value)) return;
    if (this.selectCloseInputRevision < 0) this.selectCloseInputRevision = this.selectInputRevision;
    this.applySelect(kind, value, conversionIdentity);
  }

  build() {
    if (this.moreSheetMode || (this.fixedIsland && (!this.preparedMinimumRequired || this.presentationPrepared() !== undefined))) {
      ReaderControlAppearanceMoreSheet({
        moreSheetMode: this.moreSheetMode,
        fontScale: this.fontScale,
        availableWidth: this.availableWidth,
        availableHeight: this.availableHeight,
        reduceMotion: this.reduceMotion,
        inputEnabled: this.currentInputEnabled(),
        displaySnapshot: this.displaySnapshot(),
        chineseConversionMode: this.chineseConversionMode,
        chineseConversionIdentity: this.chineseConversionIdentity,
        indentValue: this.selectValue('indent'),
        languageValue: this.selectValue('language'),
        fontOrder: this.fontIds(),
        draggedFontId: this.draggedFontId,
        draggedFontOffsetX: this.draggedFontOffsetX,
        draggedFontOffsetY: this.draggedFontOffsetY,
        fontMotionTimeMs: this.fontMotionTimeMs,
        readyPreviewFamilies: this.readyPreviewFamilies,
        islandScroller: this.islandScroller,
        onOpenMore: this.onOpenMore,
        onThemeChange: this.onThemeChange,
        onRequestDefaultTheme: (day: boolean): void => this.requestDefaultTheme(day),
        onFontChange: this.onFontChange,
        onCustomFontImport: this.onCustomFontImport,
        onMetricStep: this.onMetricStep,
        onApplySelect: (kind: string, value: string, conversionIdentity: string): void =>
          this.applySelect(kind, value, conversionIdentity),
        onAlignmentRequest: this.onAlignmentRequest,
        onRequestVisibleFontPreview: (font: ReaderAppearanceFontSlot): void => this.fontController.requestVisiblePreview(font),
        onFontTouch: (font: ReaderAppearanceFontSlot, event: TouchEvent): void => this.fontController.handleTouch(font, event),
        onBeginFontDrag: (font: ReaderAppearanceFontSlot): void => this.fontController.beginDrag(font),
        onCancelFontDrag: (): void => this.fontController.settleDrag(false),
        isFontInputEnabled: (font: ReaderAppearanceFontSlot): boolean => this.fontInput(font),
        isSuppressFontClick: (): boolean => this.fontController.suppressFontClick,
        computeFontCellPosition: (font: ReaderAppearanceFontSlot): ReaderControlAppearancePoint => this.fontController.cellPosition(font),
        resolveVisiblePreviewFamily: (font: ReaderAppearanceFontSlot): string => this.visiblePreviewFamily(font),
      });
    } else if (!this.preparedMinimumRequired || this.presentationPrepared() !== undefined) {
      Stack({ alignContent: Alignment.TopStart }) {
        Scroll(this.scroller) {
          Stack({ alignContent: Alignment.TopStart }) {
            ReaderControlAppearanceThemeHeaders({
              quickWidth: this.frame().quickThemeHeader.width,
              quickHeight: this.frame().quickThemeHeader.height,
              quickX: this.actorPosition(this.frame().quickThemeHeader, true).x,
              quickY: this.actorPosition(this.frame().quickThemeHeader, true).y,
              quickOpacity: this.frame().quickThemeHeader.opacity,
              fullWidth: this.frame().fullThemeHeader.width,
              fullHeight: this.frame().fullThemeHeader.height,
              fullX: this.actorPosition(this.frame().fullThemeHeader).x,
              fullY: this.actorPosition(this.frame().fullThemeHeader).y,
              fullOpacity: this.frame().fullThemeHeader.opacity,
              contentOpacity: this.presentation().contentOpacity,
              contentBlur: this.presentation().contentBlur,
              hasMinimumProfile: this.minimumProfile() !== undefined,
              motionProgress: this.motionProgress,
              fullInputReady: this.fullInput(),
              themeSummary: readerControlAppearanceThemeSummary(this.displaySnapshot()),
            });
            ForEach(this.themeIds(), (theme: ReaderAppearanceTheme, index: number) => {
              ReaderControlAppearanceThemeShell({
                theme: theme,
                active: this.displaySnapshot().activeTheme === theme,
                shellWidth: this.frame().themeShells[index].width,
                shellHeight: this.frame().themeShells[index].height,
                shellOpacity: this.frame().themeShells[index].opacity,
                contentOpacity: this.presentation().contentOpacity,
                contentBlur: this.presentation().contentBlur,
                themeLabelHeight: this.minimumProfile()?.themeLabelHeight ?? 13,
              }).position(this.actorPosition(this.frame().themeShells[index]));
              ReaderControlAppearanceThemeSwatch({
                theme: theme,
                active: this.displaySnapshot().activeTheme === theme,
                swatchHeight: this.frame().themeSwatches[index].height,
                shellWidth: this.frame().themeShells[index].width,
                shellHeight: this.frame().themeShells[index].height,
                quickThemeHitWidth: this.minimumProfile()?.quickThemeHitWidth ?? 62.5,
                fullInputReady: this.fullInput(),
                sharedInputReady: this.sharedInput(),
                contentOpacity: this.presentation().contentOpacity,
                contentBlur: this.presentation().contentBlur,
                swatchClipShape: this.sharedClip('theme', index),
                onSelectTheme: this.onThemeChange,
              }).position(this.actorPosition(this.frame().themeSwatches[index], true));
            }, (theme: ReaderAppearanceTheme): string => `control-appearance-theme-${theme}`);
            ReaderControlAppearanceThemeActionButton({
              label: readerControlAppearanceThemeActionLabel(this.displaySnapshot(), true),
              actionHeight: this.minimumProfile()?.themeActionHeight ?? 28,
              motionProgress: this.motionProgress,
              contentOpacity: this.presentation().contentOpacity,
              contentBlur: this.presentation().contentBlur,
              fullInputReady: this.fullInput(),
              onRequestAction: (): void => this.requestDefaultTheme(true),
            }).position(this.actorPosition(this.frame().themeDayAction));
            ReaderControlAppearanceThemeActionButton({
              label: readerControlAppearanceThemeActionLabel(this.displaySnapshot(), false),
              actionHeight: this.minimumProfile()?.themeActionHeight ?? 28,
              motionProgress: this.motionProgress,
              contentOpacity: this.presentation().contentOpacity,
              contentBlur: this.presentation().contentBlur,
              fullInputReady: this.fullInput(),
              onRequestAction: (): void => this.requestDefaultTheme(false),
            }).position(this.actorPosition(this.frame().themeNightAction));
            Row().width(this.frame().divider.width).height(1).backgroundColor(readerAppColor('TOK_LINE', this.appThemeScheme))
              .position(this.actorPosition(this.frame().divider)).opacity(this.frame().divider.opacity)
              .hitTestBehavior(HitTestMode.None);
            ReaderControlAppearanceFontHeaders({
              quickWidth: this.frame().quickFontHeader.width,
              quickHeight: this.frame().quickFontHeader.height,
              quickX: this.actorPosition(this.frame().quickFontHeader, true).x,
              quickY: this.actorPosition(this.frame().quickFontHeader, true).y,
              quickOpacity: this.frame().quickFontHeader.opacity,
              fullWidth: this.frame().fullFontHeader.width,
              fullHeight: this.frame().fullFontHeader.height,
              fullX: this.actorPosition(this.frame().fullFontHeader).x,
              fullY: this.actorPosition(this.frame().fullFontHeader).y,
              fullOpacity: this.frame().fullFontHeader.opacity,
              contentOpacity: this.presentation().contentOpacity,
              contentBlur: this.presentation().contentBlur,
              hasMinimumProfile: this.minimumProfile() !== undefined,
              motionProgress: this.motionProgress,
              fullInputReady: this.fullInput(),
            });
            ForEach(this.fontIds(), (font: ReaderAppearanceFontSlot) => {
              ReaderControlAppearanceFontCell({
                font: font,
                label: readerAppearanceFontSlotLabel(this.displaySnapshot(), font),
                active: this.activeFont(font),
                previewFamily: this.visiblePreviewFamily(font),
                previewReady: this.fontPreviewReady(font),
                actorWidth: this.fontActor(font).width,
                actorHeight: this.fontActor(font).height,
                actorOpacity: this.fontActor(font).opacity,
                contentOpacity: this.presentation().contentOpacity,
                contentBlur: this.presentation().contentBlur,
                fixedIsland: this.fixedIsland,
                motionProgress: this.motionProgress,
                fontInputReady: this.fontInput(font),
                isDragging: this.draggedFontId === font,
                hasAnyDrag: this.draggedFontId !== '',
                fontClipShape: this.sharedClip('font', 0, font),
                isSuppressFontClick: (): boolean => this.fontController.suppressFontClick,
                onRequestPreview: (item: ReaderAppearanceFontSlot): void => this.fontController.requestVisiblePreview(item),
                onCustomFontImport: this.onCustomFontImport,
                onSelectFont: this.onFontChange,
                onFontTouch: (item: ReaderAppearanceFontSlot, event: TouchEvent): void => this.fontController.handleTouch(item, event),
                onBeginDrag: (item: ReaderAppearanceFontSlot): void => this.fontController.beginDrag(item),
                onCancelDrag: (): void => this.fontController.settleDrag(false),
              })
                .position(this.fontController.cellPosition(font))
                .zIndex(this.draggedFontId === font ? 3 : 1);
            }, (font: ReaderAppearanceFontSlot): string => `control-appearance-font-${font}`);
            ReaderControlAppearanceLayoutSection({
              layoutWidth: this.frame().layout.width,
              layoutHeight: this.frame().layout.height,
              layoutOpacity: this.frame().layout.opacity,
              contentOpacity: this.presentation().contentOpacity,
              contentBlur: this.presentation().contentBlur,
              sectionWidth: this.frame().sectionWidth,
              fullInputReady: this.fullInput(),
              reduceMotion: this.reduceMotion,
              openSelect: this.openSelect,
              selectClosing: this.selectClosing,
              selectFocusId: this.selectFocusId,
              displaySnapshot: this.displaySnapshot(),
              indentValue: this.selectValue('indent'),
              languageValue: this.selectValue('language'),
              hasMinimumProfile: this.minimumProfile() !== undefined,
              layoutHeaderHeight: this.layoutMetrics().layoutHeaderHeight,
              selectRowHeight: this.layoutMetrics().selectRowHeight,
              stepperRowHeight: this.layoutMetrics().stepperRowHeight,
              selectStacked: this.minimumProfile()?.selectStacked ?? false,
              selectLabelHeight: this.minimumProfile()?.selectLabelHeight ?? 18,
              stepperStacked: this.minimumProfile()?.stepperStacked ?? false,
              stepperLabelHeight: this.minimumProfile()?.stepperLabelHeight ?? 18,
              stepperValueWidth: this.minimumProfile()?.stepperValueWidth ?? 44,
              stepperValueHeight: this.minimumProfile()?.stepperValueHeight ?? 25,
              stepButtonWidth: this.minimumProfile()?.stepButtonWidth ?? 44,
              stepButtonTextWidth: this.minimumProfile()?.stepButtonTextWidth ?? 26,
              stepButtonTextHeight: this.minimumProfile()?.stepButtonTextHeight ?? 25,
              stepperOffset: this.layoutMetrics().stepperOffset,
              stepperLabelTop: this.layoutMetrics().stepperLabelTop,
              stepperValueTop: this.layoutMetrics().stepperValueTop,
              stepperBgTop: this.layoutMetrics().stepperBgTop,
              stepperPlusX: this.layoutMetrics().stepperPlusX,
              stepperValueX: this.layoutMetrics().stepperValueX,
              stepperMinusX: this.layoutMetrics().stepperMinusX,
              onToggleSelect: (kind: string, localY: number): void => this.toggleSelect(kind, localY),
              onMetricStep: this.onMetricStep,
            }).position(this.actorPosition(this.frame().layout));
          }
          .id('reader-control-font-grid')
          .width(this.availableWidth).height(this.scrollContentHeight())
          .translate({ x: this.frame().contentTranslateX });
        }
        .width(this.availableWidth).height(this.availableHeight).scrollBar(BarState.Off)
        .enableScrollInteraction(this.scrollInput() && this.draggedFontId === '' && this.openSelect === '')
        .hitTestBehavior(this.openSelect === '' ? HitTestMode.Default : HitTestMode.None)
        .accessibilityLevel(this.openSelect === '' ? 'auto' : 'no-hide-descendants')
        .edgeEffect(EdgeEffect.None)
        .onWillScroll((_x: number, y: number, _state: ScrollState, source: ScrollSource): OffsetResult =>
          this.nativeScrollDelta(y, source))
        .onAppear((): void => this.syncMorphScroll())
        .onDidScroll((): void => this.onFullDidScroll());
        ReaderControlAppearanceSelectOverlay({
          openSelect: this.openSelect,
          selectClosing: this.selectClosing,
          actorIdentity: this.selectionActorIdentity(),
          selectValue: this.openSelect === '' ? '' : this.selectValue(this.openSelect),
          selectAnchorX: this.selectAnchorX,
          selectAnchorY: this.selectAnchorY,
          selectAnchorHeight: this.selectAnchorHeight,
          availableWidth: this.availableWidth,
          availableHeight: this.availableHeight,
          reduceMotion: this.reduceMotion,
          selectFocusId: this.selectFocusId,
          onClose: this.selectionCloseAction(),
          onCommit: this.conversionSelectionCommit(),
          onDismiss: (identity: string): void => {
            if (identity === this.selectionActorIdentity()) this.dismissTemporaryLayer(true);
          },
        });
      }
      .id('reader-control-module-appearance')
      .width(this.availableWidth).height(this.availableHeight).clip(true)
      .onTouch((event: TouchEvent): void => {
        if (event.type === TouchType.Down) this.selectInputRevision += 1;
      })
      .onKeyEvent((event: KeyEvent): void => {
        if (event.type === KeyType.Down) this.selectInputRevision += 1;
      });
    }
  }

  private requestDefaultTheme(day: boolean): void {
    if (!this.fullInput()) return;
    const scheme = day ? 'day' : 'night';
    if (readerControlAppearanceThemeScheme(this.displaySnapshot().activeTheme) !== scheme) {
      this.transientFeedback.show(() => this.getUIContext(), { message: day ? '请先选择日间阅读主题' : '请先选择夜间阅读主题' }, (): boolean => this.feedbackMounted && this.fullInput());
      return;
    }
    if (day) this.onSetDayTheme(this.displaySnapshot().activeTheme);
    else this.onSetNightTheme(this.displaySnapshot().activeTheme);
  }

  private fontIds(): ReaderAppearanceFontSlot[] {
    if (this.draggedFontId === '' && this.nativeSettlingOrder.length > 0) {
      return this.nativeSettlingOrder;
    }
    const displayed = this.displayedFacts();
    if (this.draggedFontId === '' && displayed !== undefined) return displayed.readViewFontOrder();
    const key = this.draggedFontId === '' ? `saved:${this.displaySnapshot().fontOrder.join(',')}` :
      `drag:${this.draggedFontId}:${this.previewFontOrder.join(',')}`;
    if (key !== this.fontOrderKey) {
      this.fontOrderKey = key;
      this.cachedFontIds = this.draggedFontId === '' ? normalizeReaderAppearanceFontOrder(this.displaySnapshot().fontOrder) :
        this.previewFontOrder.slice();
    }
    return this.cachedFontIds;
  }
  private fontActor(font: ReaderAppearanceFontSlot): ReaderControlAppearanceActor {
    return this.fontActorAt(font, this.frame());
  }
  private fontActorAt(font: ReaderAppearanceFontSlot, frame: ReaderControlAppearanceFrame,
    full: ReaderAppearanceFontSlot[] = this.fontIds()): ReaderControlAppearanceActor {
    const quick = full.filter((slot: ReaderAppearanceFontSlot): boolean => slot !== 'import');
    return readerControlAppearanceFontActor(frame, quick.indexOf(font), full.indexOf(font),
      font === 'import', this.importLayout);
  }
  private fontInput(font: ReaderAppearanceFontSlot): boolean {
    const progress = this.fixedIsland ? 1 : this.motionProgress;
    return !this.openSelect && readerControlAppearanceFontInput(progress, this.currentInputEnabled(),
      font === 'import', this.importLayout);
  }
  private activeFont(font: ReaderAppearanceFontSlot): boolean {
    return font !== 'import' && this.displaySnapshot().font === font;
  }

  private previewFamily(font: ReaderAppearanceFontSlot): string {
    const family = readerAppearanceFontSlotFamily(this.displaySnapshot(), font);
    return family === 'ReaderNotoSansSC' ? 'ReaderNotoSansSCUIRegular' : family;
  }

  private fontPreviewReady(font: ReaderAppearanceFontSlot): boolean {
    const family = this.previewFamily(font);
    return this.readyPreviewFamilies.includes(family) || readerFontFamilyReady(family);
  }

  private visiblePreviewFamily(font: ReaderAppearanceFontSlot): string {
    const displayed = this.displayedFacts();
    const index = displayed?.readViewFontOrder().indexOf(font) ?? -1;
    if (displayed !== undefined && index >= 0) return displayed.fonts[index]?.family ?? 'HarmonyOS Sans';
    return this.fontPreviewReady(font) ? this.previewFamily(font) : 'HarmonyOS Sans';
  }

  private toggleSelect(kind: string, _localY: number): void {
    if (!this.fullInput() || (kind !== 'indent' && kind !== 'language')) return;
    if (this.openSelect !== '') {
      if (this.openSelect === kind) this.requestSelectClose();
      return;
    }
    if (this.draggedFontId) return;
    this.fontController.fontPointerId = -1;
    this.openSelect = kind;
    this.positionSelect(kind);
    this.selectClosing = false;
    this.selectCloseInputRevision = -1;
    this.selectIdentity = `${kind}:${++this.selectGeneration}`;
    const identity = this.selectionActorIdentity(), generation = this.selectGeneration, inputRevision = this.selectInputRevision;
    this.onTemporaryLayerChange(true);
    this.inspectSelectMotion(true, kind, generation);
    this.scheduleSelectFocus(kind, identity, true, generation, inputRevision);
  }

  private positionSelect(kind: string): void {
    const metrics = this.layoutMetrics();
    const anchor = computeAppearanceSelectAnchor(
      kind,
      this.minimumProfile(),
      this.frame(),
      kind === 'language' ? metrics.languageRowTop : metrics.indentRowTop,
      metrics.selectRowHeight,
      this.availableWidth,
      this.availableHeight,
      this.scroller.currentOffset()?.yOffset,
      this.extendedThemes(),
      this.extendedScrollOffset,
      this.scrollMotion.nativeScrollOffset,
    );
    this.selectAnchorX = anchor.x;
    this.selectAnchorY = anchor.y;
    this.selectAnchorHeight = anchor.height;
  }

  private selectValue(kind: string): string {
    return readerAppearanceSelectDisplayValue(this.displayedFacts(), this.snapshot, this.chineseConversionMode, kind);
  }

  private applySelect(kind: string, value: string, conversionIdentity: string = this.chineseConversionIdentity): void {
    applyReaderAppearanceSelect(
      kind,
      value,
      this.displaySnapshot().indent,
      conversionIdentity,
      this.onIndentRequest,
      this.onChineseConversionChange,
    );
  }

  private themeIds(): ReaderAppearanceTheme[] {
    return READER_CONTROL_APPEARANCE_THEMES;
  }
}
