import type { JsonObject, ReaderCoreResultEvent } from '@reader/core-harmony';
import type { BookRequestOptions } from '../../../common/BookRequestTypes';
import type { ReadingGatewayRuntime } from './ReadingGatewayRuntime';

/**
 * Explicit 9-port host dependency boundary isolating `features/reading/`
 * from direct imports across `app/` and `platform/`.
 */
export interface ReadingCorePort {
  request(method: string, params?: JsonObject, options?: BookRequestOptions): Promise<ReaderCoreResultEvent>;
  supportsCapability?(capability: string): boolean;
  notifyBackgroundProgressConfirmed?(sourceId: string, bookId: string): void;
  captureContentValidity?(sourceId: string, bookId: string): () => boolean;
}

export interface ReadingImageHandle {
  readonly resourceKey: string;
  dispose(): void;
}

export interface ReadingImagesPort {
  loadImage(uri: string, maxWidth: number, maxHeight: number): Promise<ReadingImageHandle | undefined>;
  releaseUnretained(): Promise<void>;
}

export interface ReadingWindowViewport {
  readonly width: number;
  readonly height: number;
  readonly topInset: number;
  readonly bottomInset: number;
  readonly isCompactWidth: boolean;
}

export interface ReadingWindowInteractionPort {
  getViewport(): ReadingWindowViewport;
  subscribeViewport(listener: (viewport: ReadingWindowViewport) => void): () => void;
  setKeepScreenOn?(keepOn: boolean): Promise<void>;
  subscribeKeyEvents?(handler: (keyCode: string) => boolean): () => void;
}

export interface ReadingAppearancePreferencesSnapshot {
  readonly fontSize: number;
  readonly lineHeight: number;
  readonly fontScale: number;
  readonly paragraphSpacing: number;
  readonly turnMode: 'bookTurn' | 'flat' | 'continuous' | 'none';
}

export interface ReadingPreferencesPort {
  getAppearance(): ReadingAppearancePreferencesSnapshot;
  updateAppearance(patch: Partial<ReadingAppearancePreferencesSnapshot>): Promise<void>;
  subscribeAppearance(listener: (next: ReadingAppearancePreferencesSnapshot) => void): () => void;
}

export interface ReadingThemeSnapshot {
  readonly themeId: string;
  readonly backgroundColor: string;
  readonly textColor: string;
  readonly isDark: boolean;
}

export interface ReadingThemePort {
  getTheme(): ReadingThemeSnapshot;
  subscribeTheme(listener: (theme: ReadingThemeSnapshot) => void): () => void;
}

export interface ReadingFontDescriptor {
  readonly id: string;
  readonly displayName: string;
  readonly familyName: string;
}

export interface ReadingFontsPort {
  listFonts(): ReadonlyArray<ReadingFontDescriptor>;
  getActiveFontId(): string;
  setActiveFontId(fontId: string): Promise<void>;
}

export interface ReadingTtsPlaybackState {
  readonly status: 'idle' | 'playing' | 'paused' | 'stopped';
  readonly rate: number;
}

export interface ReadingTtsPort {
  isPrivacyAdmitted(): Promise<boolean>;
  speak(text: string, rate: number): Promise<void>;
  pause(): Promise<void>;
  stopAndReleaseSession(): Promise<void>;
  getPlaybackState(): ReadingTtsPlaybackState;
}

export interface ReadingBrightnessPort {
  getBrightness(): Promise<number>;
  setBrightness(value: number): Promise<void>;
  restoreSystemBrightness(): Promise<void>;
}

export interface ReadingShareAndRecordsPort {
  shareText(title: string, content: string): Promise<void>;
  copyText(text: string): Promise<void>;
  recordReadingTime(sourceId: string, bookId: string, chapterIndex: number, deltaMillis: number): Promise<void>;
}

export interface ReadingHostDeps {
  readonly core: ReadingCorePort;
  readonly images: ReadingImagesPort;
  readonly windowAndInteraction: ReadingWindowInteractionPort;
  readonly preferences: ReadingPreferencesPort;
  readonly theme: ReadingThemePort;
  readonly fonts: ReadingFontsPort;
  readonly tts: ReadingTtsPort;
  readonly brightness: ReadingBrightnessPort;
  readonly shareAndRecords: ReadingShareAndRecordsPort;
}

export function createReadingCorePort(runtime: ReadingGatewayRuntime): ReadingCorePort {
  return {
    request(method: string, params?: JsonObject, options?: BookRequestOptions): Promise<ReaderCoreResultEvent> {
      return runtime.request(method, params, options);
    },
    supportsCapability: runtime.supportsCoreCapability
      ? (capability: string): boolean => runtime.supportsCoreCapability!(capability)
      : undefined,
    notifyBackgroundProgressConfirmed: runtime.notifyBackgroundReadingProgressConfirmed
      ? (sourceId: string, bookId: string): void => runtime.notifyBackgroundReadingProgressConfirmed!(sourceId, bookId)
      : undefined,
    captureContentValidity: runtime.captureReadingContentValidity
      ? (sourceId: string, bookId: string): () => boolean => runtime.captureReadingContentValidity!(sourceId, bookId)
      : undefined,
  };
}

export function createReadingGatewayRuntimeFromCorePort(core: ReadingCorePort): ReadingGatewayRuntime {
  return {
    request(method: string, params?: JsonObject, options?: BookRequestOptions): Promise<ReaderCoreResultEvent> {
      return core.request(method, params, options);
    },
    supportsCoreCapability: core.supportsCapability
      ? (capability: string): boolean => core.supportsCapability!(capability)
      : undefined,
    notifyBackgroundReadingProgressConfirmed: core.notifyBackgroundProgressConfirmed
      ? (sourceId: string, bookId: string): void => core.notifyBackgroundProgressConfirmed!(sourceId, bookId)
      : undefined,
    captureReadingContentValidity: core.captureContentValidity
      ? (sourceId: string, bookId: string): () => boolean => core.captureContentValidity!(sourceId, bookId)
      : undefined,
  };
}

export function createReadingHostDeps(deps: ReadingHostDeps): ReadingHostDeps {
  return deps;
}
