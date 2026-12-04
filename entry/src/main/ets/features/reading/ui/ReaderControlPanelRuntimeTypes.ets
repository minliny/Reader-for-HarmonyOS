import type { UIContext } from '@ohos.arkui.UIContext';
import { FrameCallback } from '@kit.ArkUI';
import type { ReaderControlBackdropRect } from './ReaderControlBackdropTouch';
import { READER_CONTROL_MR1_DOCK_TRANSLATE_Y, READER_CONTROL_MR1_TOP_BAR_TRANSLATE_Y } from './ReaderControlMotionGeometry';
import type { ReaderControlPanelFacts, ReaderControlIntentHandler } from './ReaderControlPanelNativeContract';
import type { ReaderControlAlignment } from '../../../common/reading/ReaderControlPlacement';
import type { ReaderControlLocation, ReaderControlSessionState } from './ReaderControlSessionState';
import type { ReaderControlLayoutSnapshot } from './ReaderLayoutGeometry';

export interface ReaderControlMotionEnvironment {
  readonly editingOffset: () => number;
  readonly setEditingOffset: (offset: number) => void;
  readonly alignmentPreference: () => string;
  readonly foreground: () => boolean;
}

export interface ReaderControlMotionMinimum {
  readonly layout: () => ReaderControlLayoutSnapshot;
  readonly baseLayout: () => ReaderControlLayoutSnapshot;
  readonly directSheetLayout: () => ReaderControlLayoutSnapshot;
  readonly hasBasePresentation: () => boolean;
  readonly currentIdentity: () => string;
  readonly committedIdentity: () => string;
  readonly presentationAvailable: () => boolean;
  readonly inputReady: () => boolean;
  readonly availabilityChanged: () => void;
  readonly publishPlaybackProfile: () => void;
  readonly registerFonts: () => void;
  readonly warmFonts: () => void;
  readonly retireDirectSheetReceipt: () => void;
  readonly retire: () => void;
}

export interface ReaderControlMotionQuickHome {
  readonly holdsPlacement: () => boolean;
  readonly syncProgress: () => void;
  readonly invalidateProgress: () => void;
  readonly cancelBrightness: () => void;
  readonly retirePress: () => void;
  readonly admitInitialBookmark: () => void;
  readonly canStepChapter: (direction: number) => boolean;
}

export interface ReaderControlMotionTopBar {
  readonly menuVisible: () => boolean;
  readonly dismiss: () => void;
  readonly rectangle: () => ReaderControlBackdropRect;
  readonly retireTrace: () => void;
}

export interface ReaderControlPanelRuntimeEnvironment {
  readonly facts: () => ReaderControlPanelFacts;
  readonly paint: () => ReaderControlPanelMotionPaint;
  readonly context: () => UIContext;
  readonly linkedSession: () => ReaderControlSessionState;
  readonly publishSession: (session: ReaderControlSessionState) => void;
  readonly intent: ReaderControlIntentHandler;
  readonly hasIntent: () => boolean;
  readonly environment: ReaderControlMotionEnvironment;
  readonly minimum: ReaderControlMotionMinimum;
  readonly quickHome: ReaderControlMotionQuickHome;
  readonly topBar: ReaderControlMotionTopBar;
}

@Observed
export class ReaderControlPanelMotionPaint {
  @Track dockAlignment: ReaderControlAlignment = 'center';
  @Track visualExpansionProgress: number = 0;
  @Track visualVisibilityProgress: number = 0;
  @Track controlActorsRetained: boolean = false;
  @Track visualHeldPointerId: number = -1;
  @Track visualTransitionKind: string = '';
  @Track motionOffsetY: number = 0;
  @Track contentMotionProgress: number = 0;
  @Track contentMotionWidth: number = 286;
  @Track contentMotionHeight: number = 190;
  @Track moduleMotionX: number = 0;
  @Track moduleMotionY: number = 0;
  @Track moduleMotionOpacity: number = 1;
  @Track visualDirectSheet: boolean = false;
  @Track directSheetClosing: boolean = false;
  @Track controlPresented: boolean = false;
  @Track visibilityAnimating: boolean = false;
  @Track topBarTranslateY: number = READER_CONTROL_MR1_TOP_BAR_TRANSLATE_Y;
  @Track topBarOpacity: number = 0;
  @Track dockTranslateY: number = READER_CONTROL_MR1_DOCK_TRANSLATE_Y;
  @Track dockOpacity: number = 0;
  @Track directSheetTranslateX: number = 0;
  @Track directSheetTranslateY: number = 0;
  @Track directSheetScrimOpacity: number = 0;
  @Track directSheetOpacity: number = 0;
  @Track lastVisibleContentLocation: ReaderControlLocation = {
    level: 'home', module: 'directory', directoryTab: 'directory', form: 'quick',
  };
  @Track lastBaseContentLocation: ReaderControlLocation = {
    level: 'home', module: 'directory', directoryTab: 'directory', form: 'quick',
  };
}

export class ReaderControlFrameCallback extends FrameCallback {
  private callback: (time: number) => void;
  constructor(callback: (time: number) => void) { super(); this.callback = callback; }
  onFrame(time: number): void { this.callback(time); }
  onIdle(_remaining: number): void {}
}
