import type { ReaderControlMoreSheetMode, ReaderControlTemporaryInputKind } from './ReaderControlState';
import type { ReaderAutoPageStatus } from '../ui/ReaderAutoPageState';

export interface AutoPageMountEffect {
  readonly markMounted: boolean;
  readonly prepareFonts: boolean;
}

export interface AutoPagePulseInput {
  readonly mounted: boolean;
  readonly moreSheetMode: boolean;
  readonly pulsingVisible: boolean;
  readonly foreground: boolean;
  readonly reducedMotion: boolean;
  readonly sourceDetached: boolean;
  readonly status: ReaderAutoPageStatus;
  readonly actionable: boolean;
}

export interface MoreSheetTemporaryLayerDispatch {
  readonly accept: boolean;
  readonly moreEditorOpen: boolean;
  readonly intent?: { readonly kind: 'temporaryLayerChange'; readonly active: boolean; readonly layer: ReaderControlTemporaryInputKind };
}

export interface MoreSheetClosePlanInput {
  readonly generation: number;
  readonly activeGeneration: number;
  readonly visible: boolean;
  readonly mode: ReaderControlMoreSheetMode;
  readonly editorOpen: boolean;
}

export interface MoreSheetClosePlan {
  readonly close: boolean;
  readonly stopTtsAudition: boolean;
  readonly dismissEditor: boolean;
  readonly nextVisible: boolean;
  readonly nextEditorOpen: boolean;
}

export function resolveAutoPageMountEffect(
  sourceOnly: 'none' | 'quick' | 'full',
  moreSheetMode: boolean,
): AutoPageMountEffect {
  if (sourceOnly !== 'none') {
    return { markMounted: false, prepareFonts: false };
  }
  return { markMounted: true, prepareFonts: !moreSheetMode };
}

export function shouldRunAutoPagePulse(input: AutoPagePulseInput): boolean {
  return input.mounted &&
    !input.moreSheetMode &&
    input.pulsingVisible &&
    input.foreground &&
    !input.reducedMotion &&
    !input.sourceDetached &&
    input.status === 'running' &&
    input.actionable;
}

export function resolveMoreSheetTemporaryLayerDispatch(
  activeSurface: boolean,
  currentMode: ReaderControlMoreSheetMode,
  module: string,
  active: boolean,
): MoreSheetTemporaryLayerDispatch {
  if (currentMode !== module) {
    return { accept: false, moreEditorOpen: false };
  }
  if (!activeSurface) {
    // Reject late editor opens once the sheet starts closing, but allow an active editor teardown to clear.
    if (active) {
      return { accept: false, moreEditorOpen: false };
    }
    return {
      accept: true,
      moreEditorOpen: false,
      intent: { kind: 'temporaryLayerChange', active: false, layer: '' },
    };
  }
  // While the modal sheet itself remains open, closing a nested editor keeps 'modal' active for System Back.
  return {
    accept: true,
    moreEditorOpen: active,
    intent: {
      kind: 'temporaryLayerChange',
      active: true,
      layer: 'modal',
    },
  };
}

export function resolveMoreSheetClosePlan(input: MoreSheetClosePlanInput): MoreSheetClosePlan {
  if (input.generation !== input.activeGeneration || !input.visible) {
    return {
      close: false,
      stopTtsAudition: false,
      dismissEditor: false,
      nextVisible: input.visible,
      nextEditorOpen: input.editorOpen,
    };
  }
  return {
    close: true,
    stopTtsAudition: input.mode === 'tts' && input.editorOpen,
    dismissEditor: input.editorOpen,
    nextVisible: false,
    nextEditorOpen: false,
  };
}
