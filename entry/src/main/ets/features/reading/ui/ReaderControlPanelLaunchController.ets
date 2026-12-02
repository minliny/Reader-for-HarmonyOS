import { readerTtsWaveformSnapshot } from './ReaderTtsWaveform';
import {
  readerControlPlaybackProfileMatches,
  readerControlPlaybackSourceKindMatches,
  type ReaderControlPlaybackProfileReceipt,
} from './ReaderControlPlaybackProfile';
import {
  ReaderSessionMorphSourceMeasurement,
  readerSessionMorphActorId,
  type ReaderSessionMorphSourceKind,
} from './ReaderSessionMorphState';
import {
  ReaderControlMotionFrameCache,
  readerControlMotionBounds,
  sampleReaderControlMotionComposition,
  type ReaderControlMotionBounds,
  type ReaderControlMotionFrame,
} from './ReaderControlMotionGeometry';
import type {
  ReaderControlIntentHandler,
  ReaderControlLaunchSource,
  ReaderControlPanelFacts,
} from './ReaderControlPanelNativeContract';
import type {
  ReaderControlMotionMinimum,
  ReaderControlMotionQuickHome,
  ReaderControlPanelMotionPaint,
} from './ReaderControlPanelRuntimeTypes';

export interface ReaderControlLaunchControllerHost {
  readonly facts: () => ReaderControlPanelFacts;
  readonly paint: () => ReaderControlPanelMotionPaint;
  readonly minimum: () => ReaderControlMotionMinimum;
  readonly quickHome: () => ReaderControlMotionQuickHome;
  readonly intent: ReaderControlIntentHandler;
  readonly mounted: () => boolean;
  readonly rootScreenX: () => number;
  readonly rootScreenY: () => number;
  readonly dockLeft: () => number;
  readonly presentedDockTop: () => number;
  readonly controlPanelHeight: () => number;
  readonly controlQuickHeight: () => number;
  readonly contentEndpointHeight: (full: boolean) => number;
  readonly frame: () => ReaderControlMotionFrame;
  readonly refreshDockPlacement: () => void;
}

class ReaderControlCapturedLaunchSource {
  kind: ReaderSessionMorphSourceKind = 'quickAutoPage';
  minimum: ReaderControlPlaybackProfileReceipt | undefined = undefined;
  progress: number = 0;
}

export class ReaderControlPanelLaunchController {
  private readonly host: ReaderControlLaunchControllerHost;
  private readonly launchCapture: ReaderControlCapturedLaunchSource = new ReaderControlCapturedLaunchSource();
  private launchSourceVisibleGeneration: number = 0;
  private launchSourceVisibleKind: ReaderSessionMorphSourceKind | undefined = undefined;
  private launchSourceReadyGeneration: number = 0;
  private capturedLaunchGeneration: number = 0;
  private launchMotionBounds: ReaderControlMotionBounds | undefined = undefined;
  private launchFrameCache: ReaderControlMotionFrameCache = new ReaderControlMotionFrameCache();
  private sessionMorphMeasurementRevision: number = 0;

  constructor(host: ReaderControlLaunchControllerHost) {
    this.host = host;
  }

  resetOnUnmount(): void {
    this.launchCapture.minimum = undefined;
    this.launchMotionBounds = undefined;
  }

  sampleLaunchFrame(): ReaderControlMotionFrame {
    const heldBounds = this.capturedLaunchGeneration === this.host.facts().launch.generation ? this.launchMotionBounds : undefined;
    const bounds = heldBounds ?? readerControlMotionBounds(this.host.minimum().layout().fullPanelWidth,
      this.host.controlPanelHeight(), this.host.minimum().layout().dockBottomGap,
      this.host.controlQuickHeight(), this.host.minimum().layout().contentBudget);
    const frame = this.launchFrameCache.sample(1, this.launchCapture.progress,
      bounds.width, bounds.fullHeight, bounds.bottomGap, bounds.quickHeight, 0, bounds.contentBudget,
      this.host.facts().geometry.fixedIsland ? 'module' : 'legacy', this.host.facts().geometry.reduceMotion);
    // Recovery shares the existing control Runtime clock. Rebase the actual
    // outgoing offsets rather than flashing at its unrelated hidden endpoint.
    const remainder = this.host.facts().launch.recovering ? 1 - this.host.paint().visualVisibilityProgress : 1;
    frame.topBar.translateY = this.host.facts().geometry.reduceMotion ? 0 : this.host.facts().launch.topBarOffsetY * remainder;
    frame.dock.translateY = this.host.facts().geometry.reduceMotion ? 0 : this.host.facts().launch.dockOffsetY * remainder;
    return frame;
  }

  onLaunchSampleChanged(): void {
    this.host.refreshDockPlacement();
    const sample = this.host.facts().launch.sample;
    if (sample === undefined) {
      this.launchCapture.minimum = undefined;
      this.launchMotionBounds = undefined;
      this.launchSourceVisibleGeneration = 0;
      this.launchSourceVisibleKind = undefined;
      return;
    }
    if (this.capturedLaunchGeneration === this.host.facts().launch.generation) return;
    const bundleRequired = this.host.facts().geometry.minimum.identity.length > 0;
    const source = this.host.facts().launch.sourceMinimum;
    if (bundleRequired && (source === undefined || source.generation !== this.host.facts().launch.generation ||
      !readerControlPlaybackSourceKindMatches(source.kind, sample.type))) return;
    const receipt = bundleRequired ? source?.receipt : undefined;
    const naturalContract = bundleRequired && source?.requiresNaturalProfile === true;
    if (bundleRequired && source?.requiresNaturalProfile === false && receipt !== undefined) return;
    if (naturalContract && (receipt === undefined || receipt.metricsRevision !== this.host.facts().geometry.minimum.metricsRevision ||
      !readerControlPlaybackProfileMatches(receipt, sample.type,
        receipt.identity, receipt.key, receipt.metricsRevision))) return;
    this.capturedLaunchGeneration = this.host.facts().launch.generation;
    if (this.launchSourceVisibleGeneration !== this.host.facts().launch.generation) {
      this.launchSourceVisibleGeneration = 0;
      this.launchSourceVisibleKind = undefined;
    }
    this.launchCapture.minimum = naturalContract ? receipt : undefined;
    this.launchCapture.kind = bundleRequired && source !== undefined ? source.kind : this.host.facts().launch.sourceKind;
    this.launchCapture.progress = naturalContract && source !== undefined ?
      (source.kind === 'fullTtsPlayback' || source.kind === 'fullAutoPagePlayback' ? 1 : 0) : this.host.paint().contentMotionProgress;
    const measuredBounds = this.host.facts().geometry.fixedIsland ? undefined : this.launchCapture.minimum?.bounds;
    this.launchMotionBounds = measuredBounds ?? readerControlMotionBounds(this.host.minimum().layout().fullPanelWidth,
      this.host.controlPanelHeight(), this.host.minimum().layout().dockBottomGap,
      this.host.controlQuickHeight(), this.host.minimum().layout().contentBudget);
    const endpoint = sampleReaderControlMotionComposition({
      visibilityProgress: 1,
      expansionProgress: this.launchCapture.progress,
    }, this.launchMotionBounds);
    const width = this.host.facts().geometry.fixedIsland ? sample.sourceWidth :
      this.launchCapture.minimum === undefined ? this.host.paint().contentMotionWidth : endpoint.content.width;
    const height = this.host.facts().geometry.fixedIsland ? sample.sourceHeight :
      this.launchCapture.minimum === undefined ? this.host.paint().contentMotionHeight : endpoint.content.height;
    const generation = this.host.facts().launch.generation;
    const launchSource: ReaderControlLaunchSource = {
      generation, kind: this.launchCapture.kind, minimum: this.launchCapture.minimum,
      motionProgress: this.launchCapture.progress, width, height,
      fullHeight: this.launchCapture.minimum?.fullContentHeightVp ?? this.host.contentEndpointHeight(true),
      waveform: readerTtsWaveformSnapshot(), canPrevious: this.host.quickHome().canStepChapter(-1),
      canNext: this.host.quickHome().canStepChapter(1),
      current: (): boolean => this.host.facts().launch.generation === generation && this.launchSourceCurrent(),
    };
    this.host.intent({ kind: 'launchSource', source: launchSource });
    this.confirmLaunchSourceReady();
  }

  onLaunchSourceVisible(kind: ReaderSessionMorphSourceKind): void {
    if (!this.host.facts().launch.recovering) return;
    const source = this.host.facts().launch.sourceMinimum;
    const expected = source?.generation === this.host.facts().launch.generation ? source.kind :
      this.capturedLaunchGeneration === this.host.facts().launch.generation ? this.launchCapture.kind : undefined;
    if (expected !== undefined && kind !== expected) return;
    this.launchSourceVisibleGeneration = this.host.facts().launch.generation;
    this.launchSourceVisibleKind = kind;
    this.confirmLaunchSourceReady();
  }

  confirmLaunchSourceReady(): void {
    if (!this.host.facts().launch.recovering || (this.host.facts().geometry.fixedIsland && (this.launchSourceVisibleGeneration !== this.host.facts().launch.generation ||
      this.launchSourceVisibleKind !== this.launchCapture.kind)) ||
      this.launchSourceReadyGeneration === this.host.facts().launch.generation || this.host.paint().visualVisibilityProgress < 1 ||
      !this.launchSourceCurrent()) return;
    this.launchSourceReadyGeneration = this.host.facts().launch.generation;
    this.host.intent({ kind: 'launchSourceReady', generation: this.host.facts().launch.generation });
  }

  launchSourceCurrent(): boolean {
    if (!this.host.mounted()) return false;
    const sample = this.host.facts().launch.sample;
    if (sample === undefined || this.capturedLaunchGeneration !== this.host.facts().launch.generation) return false;
    if (this.host.facts().geometry.minimum.identity.length === 0) return true;
    const source = this.host.facts().launch.sourceMinimum;
    const receipt = this.launchCapture.minimum;
    if (source === undefined || source.generation !== this.host.facts().launch.generation || source.kind !== this.launchCapture.kind ||
      !readerControlPlaybackSourceKindMatches(source.kind, sample.type)) return false;
    if (!source.requiresNaturalProfile) return receipt === undefined && source.receipt === undefined;
    return receipt !== undefined && source.receipt !== undefined &&
      receipt.module === sample.type && receipt.metricsRevision === this.host.facts().geometry.minimum.metricsRevision &&
      readerControlPlaybackProfileMatches(receipt, receipt.module, receipt.identity, receipt.key, receipt.metricsRevision) &&
      readerControlPlaybackProfileMatches(source.receipt, receipt.module, receipt.identity, receipt.key, receipt.metricsRevision);
  }

  reportSessionMorphSource(
    kind: ReaderSessionMorphSourceKind,
    left: number,
    top: number,
    width: number,
    height: number,
  ): void {
    if (!Number.isFinite(left) || !Number.isFinite(top) || !Number.isFinite(width) ||
      !Number.isFinite(height) || width <= 0 || height <= 0) {
      return;
    }
    if (this.host.facts().launch.ownsControls || this.host.facts().launch.recovering) return;
    this.host.intent({
      kind: 'sessionLaunchShellMeasured',
      topExit: this.host.minimum().layout().topBarTop + this.host.minimum().layout().topBarHeight,
      dockExit: this.host.minimum().layout().viewportHeight - this.host.presentedDockTop() - this.host.frame().shell.y,
    });
    const frame = this.host.frame();
    const localLeft = left - this.host.rootScreenX();
    const localTop = top - this.host.rootScreenY();
    const clipLeft = this.host.dockLeft() + frame.content.x;
    const clipTop = this.host.presentedDockTop() + frame.content.y + frame.dock.translateY;
    const visibleLeft = Math.max(0, clipLeft - localLeft);
    const visibleTop = Math.max(0, clipTop - localTop);
    const visibleRight = Math.min(width, clipLeft + frame.content.width - localLeft);
    const visibleBottom = Math.min(height, clipTop + frame.content.height - localTop);
    if (visibleRight <= visibleLeft || visibleBottom <= visibleTop) return;
    this.sessionMorphMeasurementRevision += 1;
    this.host.intent({
      kind: 'sessionMorphSourceMeasured',
      measurement: new ReaderSessionMorphSourceMeasurement(
        kind,
        readerSessionMorphActorId(kind),
        left - this.host.rootScreenX(),
        top - this.host.rootScreenY(),
        width,
        height,
        this.sessionMorphMeasurementRevision, visibleLeft, visibleTop, visibleRight, visibleBottom,
        this.host.facts().geometry.fixedIsland || kind === 'quickAutoPage' ? 12 : kind === 'fullTtsPlayback' ? 14 : 8,
      ),
    });
  }
}
