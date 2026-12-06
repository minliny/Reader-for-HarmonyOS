import type common from '@ohos.app.ability.common';
import type { image } from '@kit.ImageKit';
import type { JsonObject, ReaderCoreResultEvent } from '@reader/core-harmony';
import type { BookRequestOptions } from '../common/BookRequestTypes';
import type { SystemSharePort } from '../platform/contracts/ReaderShareHostContract';
import type { ReaderTtsHostSpeakRequest } from '../platform/contracts/ReaderTtsHostContract';
import type { ReaderBrightnessResult } from './ReaderBrightnessWriter';
import { ReaderWindowCoordinator } from './ReaderWindowCoordinator';
import { ReaderTtsPrivacyPreferences } from './ReaderTtsPrivacyPreferences';
import { ReaderSystemShareHost } from '../platform/share/ReaderSystemShareHost';
import { copyReaderShareText } from '../platform/clipboard/ReaderClipboardHost';
import { ReadingBodyImageHost, type ReadingBodyImagePayload } from '../platform/reading-resources/ReadingBodyImageHost';
import type { ReadingRecordIntent } from '../features/reading/application/ReadingRecordGateway';
import {
  copyReaderAppearanceSnapshot,
  createDefaultReaderAppearanceSnapshot,
  normalizeReaderAppearanceSnapshot,
  setReaderAppearanceFont,
  type ReaderAppearanceFont,
  type ReaderAppearanceSnapshot,
} from '../features/reading/application/ReaderAppearanceState';
import type {
  ReaderAppearanceChange,
  ReaderAppearanceChangeGuard,
  ReaderAppearanceCommit,
} from '../features/reading/application/ReaderAppearanceStore';
import {
  createReadingHostDeps,
  type ReadingAppearancePreferencesSnapshot,
  type ReadingBrightnessPort,
  type ReadingCorePort,
  type ReadingFontDescriptor,
  type ReadingFontsPort,
  type ReadingHostDeps,
  type ReadingImageHandle,
  type ReadingImagesPort,
  type ReadingPreferencesPort,
  type ReadingShareAndRecordsPort,
  type ReadingThemePort,
  type ReadingThemeSnapshot,
  type ReadingTtsPlaybackState,
  type ReadingTtsPort,
  type ReadingWindowInteractionPort,
  type ReadingWindowViewport,
} from '../features/reading/application/ReadingHostDeps';
import type { ReadingTurnMode } from '../features/reading/application/ReadingSessionContractsV2';
import {
  READER_THEME_DEFINITIONS,
  findReaderTheme,
  type ReaderThemeDefinition,
} from '../ui/foundation/ReaderThemeRegistry';
import {
  READER_FONT_HARMONYOS_SANS,
  READER_FONT_LXGW_WENKAI_GB_LITE,
  READER_FONT_LXGW_WENKAI_LITE,
  READER_FONT_NOTO_SANS_SC,
  READER_FONT_NOTO_SERIF_SC_REGULAR,
  READER_FONT_SARASA_MONO_SC,
  READER_FONT_SOURCE_HAN_SERIF,
  READER_FONT_ZHUQUE_FANGSONG,
} from '../ui/foundation/ReaderFontFamilies';
import {
  readerStableVisualSafeBottom,
  readerStableVisualSafeTop,
  type ReaderWindowMetricsSnapshot,
} from '../ui/foundation/ReaderWindowMetrics';
import { readerWidthClass } from '../ui/foundation/ReaderWidthClass';

export interface ProductionAppearanceStorePort {
  current(): ReaderAppearanceSnapshot;
  change(change: ReaderAppearanceChange, guard?: ReaderAppearanceChangeGuard): Promise<ReaderAppearanceCommit | undefined>;
  subscribe(listener: (snapshot: ReaderAppearanceSnapshot, revision: number) => void): () => void;
}

export interface ProductionTurnModePort {
  getTurnMode(): ReadingTurnMode;
  setTurnMode(mode: ReadingTurnMode): Promise<void>;
  subscribe?(listener: (mode: ReadingTurnMode) => void): () => void;
}

export interface ProductionTtsHostPort {
  isAvailable(): Promise<boolean>;
  activateAudioSession(allowMixing: boolean): Promise<void>;
  deactivateAudioSession(intent?: 'pause'): Promise<void>;
  speak(request: ReaderTtsHostSpeakRequest): Promise<void>;
  stop(): Promise<void>;
  publishPlaybackState(state: 'preparing' | 'playing' | 'paused' | 'completed' | 'stopped' | 'error', rate?: number): void;
}

export interface ProductionTtsPrivacyPort {
  isHidden(): boolean;
}

export interface ProductionBrightnessWriterPort {
  claim(): number;
  isCurrent(owner: number): boolean;
  read(owner: number): Promise<ReaderBrightnessResult>;
  request(owner: number, value: number): Promise<ReaderBrightnessResult>;
  release(owner: number): Promise<ReaderBrightnessResult>;
}

export interface ProductionWindowMetricsPort {
  metrics(): ReaderWindowMetricsSnapshot;
  subscribeMetrics(listener: (snapshot: ReaderWindowMetricsSnapshot) => void): () => void;
  setKeepScreenOn(keepOn: boolean): Promise<void>;
  subscribeKeyEvents(handler: (keyCode: string) => boolean): () => void;
}

export interface ProductionImagePayload {
  readonly fileUri: string;
  readonly pixelMap?: image.PixelMap;
}

export interface ProductionImageHostPort {
  loadDataUri(value: string, isCurrent?: () => boolean): Promise<ProductionImagePayload>;
  release(uri: string, map?: image.PixelMap): void;
}

export interface ProductionRecordGatewayPort {
  createIntent(bookName: string, elapsedMillis: number, readAt: number): ReadingRecordIntent;
  handoff(intent: ReadingRecordIntent): void;
}

export interface ProductionReadingRuntimePort {
  request(method: string, params?: JsonObject, options?: BookRequestOptions): Promise<ReaderCoreResultEvent>;
  supportsCoreCapability(capability: string): boolean;
  notifyBackgroundReadingProgressConfirmed(sourceId: string, bookId: string): void;
  captureReadingContentValidity(sourceId: string, bookId: string): () => boolean;
  getUIAbilityContext(): common.UIAbilityContext;
  getAppearanceStore(): ProductionAppearanceStorePort;
  getTtsHost(): ProductionTtsHostPort;
  getReadingRecordGateway(): ProductionRecordGatewayPort;
  loadReadingImage?(
    sourceId: string,
    bookId: string,
    chapterIndex: number,
    contentVersion: string,
    imageUrl: string,
    baseUrl: string | undefined,
    allowNetwork: boolean,
    isCurrent?: () => boolean,
  ): Promise<ReadingBodyImagePayload>;
  releaseReadingImage?(fileUri: string, pixelMap?: image.PixelMap): void;
}

export interface ProductionReadingHostDepsOptions {
  readonly runtime: ProductionReadingRuntimePort;
  readonly isCurrent?: () => boolean;
  readonly appearanceStore?: ProductionAppearanceStorePort;
  readonly turnModePort?: ProductionTurnModePort;
  readonly windowMetrics?: ProductionWindowMetricsPort;
  readonly brightnessWriter?: ProductionBrightnessWriterPort;
  readonly imageHost?: ProductionImageHostPort;
  readonly loadImagePayload?: (uri: string, maxWidth: number, maxHeight: number, isCurrent: () => boolean) => Promise<ProductionImagePayload | undefined>;
  readonly ttsHost?: ProductionTtsHostPort;
  readonly ttsPrivacy?: ProductionTtsPrivacyPort;
  readonly admitTtsPrivacy?: () => Promise<boolean> | boolean;
  readonly shareHost?: SystemSharePort;
  readonly copyText?: (text: string) => void;
  readonly recordGateway?: ProductionRecordGatewayPort;
  readonly now?: () => number;
}

interface RetainedImageEntry {
  readonly resourceKey: string;
  readonly fileUri: string;
  readonly pixelMap?: image.PixelMap;
  disposed: boolean;
}

const BUILTIN_FONT_DESCRIPTORS: ReadonlyArray<ReadingFontDescriptor> = [
  { id: 'system', displayName: '系统', familyName: READER_FONT_HARMONYOS_SANS },
  { id: 'serif', displayName: '宋体', familyName: READER_FONT_NOTO_SERIF_SC_REGULAR },
  { id: 'sans', displayName: '黑体', familyName: READER_FONT_NOTO_SANS_SC },
  { id: 'kai', displayName: '楷体', familyName: READER_FONT_LXGW_WENKAI_GB_LITE },
  { id: 'fangSong', displayName: '仿宋', familyName: READER_FONT_ZHUQUE_FANGSONG },
  { id: 'mono', displayName: '等宽', familyName: READER_FONT_SARASA_MONO_SC },
  { id: 'sourceHanSerif', displayName: '思源宋体', familyName: READER_FONT_SOURCE_HAN_SERIF },
  { id: 'lxgwWenKai', displayName: '霞鹜文楷', familyName: READER_FONT_LXGW_WENKAI_LITE },
];

function findBuiltinFontDescriptor(id: string): ReadingFontDescriptor | undefined {
  for (const descriptor of BUILTIN_FONT_DESCRIPTORS) {
    if (descriptor.id === id) return descriptor;
  }
  return undefined;
}

function readAppearanceSafely(store: ProductionAppearanceStorePort): ReaderAppearanceSnapshot {
  try {
    return store.current();
  } catch (_) {
    // Before the first Preferences load completes, expose the normalized default snapshot.
    return createDefaultReaderAppearanceSnapshot();
  }
}

function toViewport(metrics: ReaderWindowMetricsSnapshot): ReadingWindowViewport {
  const width = Number.isFinite(metrics.windowRect.width) ? Math.max(0, metrics.windowRect.width) : 0;
  const height = Number.isFinite(metrics.windowRect.height) ? Math.max(0, metrics.windowRect.height) : 0;
  return {
    width,
    height,
    topInset: readerStableVisualSafeTop(metrics),
    bottomInset: readerStableVisualSafeBottom(metrics),
    isCompactWidth: readerWidthClass(width) === 'compact',
  };
}

function sameViewport(left: ReadingWindowViewport, right: ReadingWindowViewport): boolean {
  return left.width === right.width &&
    left.height === right.height &&
    left.topInset === right.topInset &&
    left.bottomInset === right.bottomInset &&
    left.isCompactWidth === right.isCompactWidth;
}

function toThemeSnapshot(appearance: ReaderAppearanceSnapshot): ReadingThemeSnapshot {
  const def: ReaderThemeDefinition = findReaderTheme(appearance.activeTheme) ?? READER_THEME_DEFINITIONS[0];
  return {
    themeId: def.id,
    backgroundColor: def.paperStart,
    textColor: def.ink,
    isDark: def.scheme === 'night',
  };
}

function sameThemeSnapshot(left: ReadingThemeSnapshot, right: ReadingThemeSnapshot): boolean {
  return left.themeId === right.themeId &&
    left.backgroundColor === right.backgroundColor &&
    left.textColor === right.textColor &&
    left.isDark === right.isDark;
}

function sameAppearancePreferences(
  left: ReadingAppearancePreferencesSnapshot,
  right: ReadingAppearancePreferencesSnapshot,
): boolean {
  return left.fontSize === right.fontSize &&
    left.lineHeight === right.lineHeight &&
    left.fontScale === right.fontScale &&
    left.paragraphSpacing === right.paragraphSpacing &&
    left.turnMode === right.turnMode;
}

function systemFontScaleOf(metrics: ReaderWindowMetricsSnapshot): number {
  const value = metrics.systemFontScale;
  return Number.isFinite(value) && value > 0 ? value : 1;
}

function defaultWindowMetricsPort(): ProductionWindowMetricsPort {
  return {
    metrics(): ReaderWindowMetricsSnapshot {
      return ReaderWindowCoordinator.metrics();
    },
    subscribeMetrics(listener: (snapshot: ReaderWindowMetricsSnapshot) => void): () => void {
      return ReaderWindowCoordinator.subscribeMetrics(listener);
    },
    setKeepScreenOn(keepOn: boolean): Promise<void> {
      return ReaderWindowCoordinator.setKeepScreenOn(keepOn);
    },
    subscribeKeyEvents(handler: (keyCode: string) => boolean): () => void {
      return ReaderWindowCoordinator.subscribeKeyEvents(handler);
    },
  };
}

function createCorePortAdapter(
  runtime: ProductionReadingRuntimePort,
  isCurrent: () => boolean,
): ReadingCorePort {
  return {
    request(method: string, params?: JsonObject, options?: BookRequestOptions): Promise<ReaderCoreResultEvent> {
      return runtime.request(method, params, options);
    },
    supportsCapability(capability: string): boolean {
      return runtime.supportsCoreCapability(capability);
    },
    notifyBackgroundProgressConfirmed(sourceId: string, bookId: string): void {
      if (!isCurrent()) return;
      runtime.notifyBackgroundReadingProgressConfirmed(sourceId, bookId);
    },
    captureContentValidity(sourceId: string, bookId: string): () => boolean {
      const valid = runtime.captureReadingContentValidity(sourceId, bookId);
      return (): boolean => isCurrent() && valid();
    },
  };
}

function createImagesPortAdapter(
  runtime: ProductionReadingRuntimePort,
  imageHost: ProductionImageHostPort,
  loadOverride: ProductionReadingHostDepsOptions['loadImagePayload'],
  isCurrent: () => boolean,
): ReadingImagesPort {
  const retainedHandles: Map<string, RetainedImageEntry> = new Map();
  let nextHandleSeq = 0;

  const releasePayload = (fileUri: string, pixelMap?: image.PixelMap): void => {
    try {
      if (runtime.releaseReadingImage !== undefined) {
        runtime.releaseReadingImage(fileUri, pixelMap);
      } else {
        imageHost.release(fileUri, pixelMap);
      }
    } catch (_) {
      // Native image lease release during teardown must stay non-fatal.
    }
  };

  const releaseEntry = (entry: RetainedImageEntry): void => {
    if (entry.disposed) return;
    entry.disposed = true;
    retainedHandles.delete(entry.resourceKey);
    releasePayload(entry.fileUri, entry.pixelMap);
  };

  return {
    async loadImage(uri: string, maxWidth: number, maxHeight: number): Promise<ReadingImageHandle | undefined> {
      const trimmed = uri.trim();
      if (!isCurrent() || trimmed.length === 0 ||
        !Number.isFinite(maxWidth) || maxWidth <= 0 ||
        !Number.isFinite(maxHeight) || maxHeight <= 0) {
        return undefined;
      }
      let payload: ProductionImagePayload | undefined;
      if (loadOverride !== undefined) {
        payload = await loadOverride(trimmed, maxWidth, maxHeight, isCurrent);
      } else if (trimmed.toLowerCase().startsWith('data:image/')) {
        payload = await imageHost.loadDataUri(trimmed, isCurrent);
      } else if (runtime.loadReadingImage !== undefined &&
        (trimmed.startsWith('reader-local-epub://') || trimmed.startsWith('reader-local-mobi://'))) {
        payload = await runtime.loadReadingImage('local', '', 0, '', trimmed, undefined, false, isCurrent);
      } else {
        return undefined;
      }
      if (payload === undefined) return undefined;
      if (!isCurrent()) {
        releasePayload(payload.fileUri, payload.pixelMap);
        return undefined;
      }
      nextHandleSeq += 1;
      const resourceKey = payload.fileUri.length > 0 ? `${payload.fileUri}#${nextHandleSeq}` : `img-${nextHandleSeq}`;
      const entry: RetainedImageEntry = {
        resourceKey,
        fileUri: payload.fileUri,
        pixelMap: payload.pixelMap,
        disposed: false,
      };
      retainedHandles.set(resourceKey, entry);
      return {
        resourceKey,
        dispose(): void {
          releaseEntry(entry);
        },
      };
    },
    async releaseUnretained(): Promise<void> {
      const entries = Array.from(retainedHandles.values());
      for (const entry of entries) {
        releaseEntry(entry);
      }
    },
  };
}

function createWindowInteractionPortAdapter(
  windowMetrics: ProductionWindowMetricsPort,
  isCurrent: () => boolean,
): ReadingWindowInteractionPort {
  return {
    getViewport(): ReadingWindowViewport {
      return toViewport(windowMetrics.metrics());
    },
    subscribeViewport(listener: (viewport: ReadingWindowViewport) => void): () => void {
      let lastViewport = toViewport(windowMetrics.metrics());
      let active = true;
      const unsubscribe = windowMetrics.subscribeMetrics((snapshot: ReaderWindowMetricsSnapshot): void => {
        if (!active) return;
        const next = toViewport(snapshot);
        if (sameViewport(lastViewport, next)) return;
        lastViewport = next;
        try {
          listener(next);
        } catch (_) {
          // Viewport subscriber errors must stay isolated from window broadcasts.
        }
      });
      return (): void => {
        if (!active) return;
        active = false;
        unsubscribe();
      };
    },
    async setKeepScreenOn(keepOn: boolean): Promise<void> {
      if (!isCurrent()) return;
      await windowMetrics.setKeepScreenOn(keepOn);
    },
    subscribeKeyEvents(handler: (keyCode: string) => boolean): () => void {
      let active = true;
      const unsubscribe = windowMetrics.subscribeKeyEvents((keyCode: string): boolean => {
        if (!active || !isCurrent()) return false;
        return handler(keyCode);
      });
      return (): void => {
        if (!active) return;
        active = false;
        unsubscribe();
      };
    },
  };
}

function createPreferencesPortAdapter(
  appearanceStore: ProductionAppearanceStorePort,
  windowMetrics: ProductionWindowMetricsPort,
  turnModePort: ProductionTurnModePort | undefined,
  isCurrent: () => boolean,
): ReadingPreferencesPort {
  let fallbackTurnMode: ReadingTurnMode = 'flat';
  let fontScaleOverride: number | undefined = undefined;
  const localListeners: Set<() => void> = new Set();

  const readSnapshot = (): ReadingAppearancePreferencesSnapshot => {
    const appearance = readAppearanceSafely(appearanceStore);
    const scale = fontScaleOverride ?? systemFontScaleOf(windowMetrics.metrics());
    const turnMode = turnModePort !== undefined ? turnModePort.getTurnMode() : fallbackTurnMode;
    return {
      fontSize: appearance.fontSize,
      lineHeight: appearance.lineHeightMultiplier,
      fontScale: scale,
      paragraphSpacing: appearance.paragraphSpacing,
      turnMode,
    };
  };

  const notifyLocal = (): void => {
    for (const listener of Array.from(localListeners)) {
      try {
        listener();
      } catch (_) {
        // Local preference subscriber errors must remain isolated.
      }
    }
  };

  return {
    getAppearance(): ReadingAppearancePreferencesSnapshot {
      return readSnapshot();
    },
    async updateAppearance(patch: Partial<ReadingAppearancePreferencesSnapshot>): Promise<void> {
      if (!isCurrent()) return;
      const hasAppearanceChange = patch.fontSize !== undefined ||
        patch.lineHeight !== undefined ||
        patch.paragraphSpacing !== undefined;
      if (hasAppearanceChange) {
        const commit = await appearanceStore.change((current: ReaderAppearanceSnapshot): ReaderAppearanceSnapshot => {
          const next = copyReaderAppearanceSnapshot(current);
          if (patch.fontSize !== undefined && Number.isFinite(patch.fontSize)) {
            next.fontSize = patch.fontSize;
          }
          if (patch.lineHeight !== undefined && Number.isFinite(patch.lineHeight)) {
            next.lineHeightMultiplier = patch.lineHeight;
          }
          if (patch.paragraphSpacing !== undefined && Number.isFinite(patch.paragraphSpacing)) {
            next.paragraphSpacing = patch.paragraphSpacing;
          }
          return normalizeReaderAppearanceSnapshot(next);
        }, (): boolean => isCurrent());
        await commit?.saved;
      }
      let localChanged = false;
      if (patch.fontScale !== undefined && Number.isFinite(patch.fontScale) && patch.fontScale > 0) {
        fontScaleOverride = patch.fontScale;
        localChanged = true;
      }
      if (patch.turnMode !== undefined) {
        if (turnModePort !== undefined) {
          await turnModePort.setTurnMode(patch.turnMode);
        } else {
          fallbackTurnMode = patch.turnMode;
          localChanged = true;
        }
      }
      if (localChanged) {
        notifyLocal();
      }
    },
    subscribeAppearance(listener: (next: ReadingAppearancePreferencesSnapshot) => void): () => void {
      let active = true;
      let last = readSnapshot();
      const emitIfChanged = (): void => {
        if (!active) return;
        const current = readSnapshot();
        if (sameAppearancePreferences(last, current)) return;
        last = current;
        try {
          listener(current);
        } catch (_) {
          // Appearance preference subscriber errors must stay isolated.
        }
      };
      const unsubStore = appearanceStore.subscribe((): void => {
        emitIfChanged();
      });
      const unsubMetrics = windowMetrics.subscribeMetrics((): void => {
        if (fontScaleOverride === undefined) emitIfChanged();
      });
      const unsubTurnMode = turnModePort?.subscribe?.((): void => {
        emitIfChanged();
      });
      localListeners.add(emitIfChanged);
      return (): void => {
        if (!active) return;
        active = false;
        localListeners.delete(emitIfChanged);
        unsubStore();
        unsubMetrics();
        unsubTurnMode?.();
      };
    },
  };
}

function createThemePortAdapter(appearanceStore: ProductionAppearanceStorePort): ReadingThemePort {
  return {
    getTheme(): ReadingThemeSnapshot {
      return toThemeSnapshot(readAppearanceSafely(appearanceStore));
    },
    subscribeTheme(listener: (theme: ReadingThemeSnapshot) => void): () => void {
      let active = true;
      let last = toThemeSnapshot(readAppearanceSafely(appearanceStore));
      const unsubscribe = appearanceStore.subscribe((snapshot: ReaderAppearanceSnapshot): void => {
        if (!active) return;
        const next = toThemeSnapshot(snapshot);
        if (sameThemeSnapshot(last, next)) return;
        last = next;
        try {
          listener(next);
        } catch (_) {
          // Theme subscriber errors must remain isolated from store publication.
        }
      });
      return (): void => {
        if (!active) return;
        active = false;
        unsubscribe();
      };
    },
  };
}

function createFontsPortAdapter(
  appearanceStore: ProductionAppearanceStorePort,
  isCurrent: () => boolean,
): ReadingFontsPort {
  return {
    listFonts(): ReadonlyArray<ReadingFontDescriptor> {
      const snapshot = readAppearanceSafely(appearanceStore);
      const descriptors: ReadingFontDescriptor[] = [];
      const seen: Set<string> = new Set();
      for (const slot of snapshot.fontOrder) {
        if (slot === 'import' || seen.has(slot)) continue;
        if (slot === 'custom') {
          if (snapshot.customFont !== undefined) {
            seen.add('custom');
            descriptors.push({
              id: 'custom',
              displayName: snapshot.customFont.displayName,
              familyName: snapshot.customFont.familyName,
            });
          }
          continue;
        }
        const builtin = findBuiltinFontDescriptor(slot);
        if (builtin !== undefined) {
          seen.add(slot);
          descriptors.push(builtin);
        }
      }
      if (snapshot.customFont !== undefined && !seen.has('custom')) {
        descriptors.push({
          id: 'custom',
          displayName: snapshot.customFont.displayName,
          familyName: snapshot.customFont.familyName,
        });
      }
      return descriptors;
    },
    getActiveFontId(): string {
      return readAppearanceSafely(appearanceStore).font;
    },
    async setActiveFontId(fontId: string): Promise<void> {
      if (!isCurrent()) return;
      const isBuiltin = findBuiltinFontDescriptor(fontId) !== undefined;
      if (!isBuiltin && fontId !== 'custom') {
        throw new Error(`UNSUPPORTED_FONT_ID: ${fontId}`);
      }
      const snapshot = readAppearanceSafely(appearanceStore);
      if (fontId === 'custom' && snapshot.customFont === undefined) {
        throw new Error('CUSTOM_FONT_NOT_CONFIGURED');
      }
      const commit = await appearanceStore.change(
        (current: ReaderAppearanceSnapshot): ReaderAppearanceSnapshot => {
          if (fontId === 'custom' && current.customFont === undefined) {
            throw new Error('CUSTOM_FONT_NOT_CONFIGURED');
          }
          return setReaderAppearanceFont(current, fontId as ReaderAppearanceFont);
        },
        (): boolean => isCurrent(),
      );
      await commit?.saved;
    },
  };
}

function createTtsPortAdapter(
  resolveHost: () => ProductionTtsHostPort | undefined,
  ttsPrivacy: ProductionTtsPrivacyPort,
  admitPrivacy: (() => Promise<boolean> | boolean) | undefined,
  isCurrent: () => boolean,
): ReadingTtsPort {
  let status: ReadingTtsPlaybackState['status'] = 'idle';
  let rate = 1;
  let audioSessionActive = false;
  let requestSeq = 0;

  return {
    async isPrivacyAdmitted(): Promise<boolean> {
      if (!isCurrent()) return false;
      if (admitPrivacy !== undefined) {
        const allowed = await admitPrivacy();
        if (!allowed) return false;
      }
      // Lock-screen title hiding is an AVSession metadata policy (`ttsPrivacy.isHidden()`),
      // while host availability gates whether speech synthesis can be started.
      void ttsPrivacy.isHidden();
      const host = resolveHost();
      if (host === undefined) return false;
      try {
        return await host.isAvailable();
      } catch (_) {
        return false;
      }
    },
    async speak(text: string, nextRate: number): Promise<void> {
      if (!isCurrent()) throw new Error('TTS_HOST_RETIRED');
      if (text.trim().length === 0) return;
      const safeRate = Number.isFinite(nextRate) && nextRate > 0 ? nextRate : 1;
      const host = resolveHost();
      if (host === undefined) throw new Error('TTS_HOST_UNAVAILABLE');
      rate = safeRate;
      if (!audioSessionActive) {
        await host.activateAudioSession(false);
        audioSessionActive = true;
      }
      status = 'playing';
      requestSeq += 1;
      const request: ReaderTtsHostSpeakRequest = {
        requestId: `tts-port-${requestSeq}`,
        text,
        rate: safeRate,
        pitch: 1,
        language: 'zh-CN',
        person: 0,
      };
      try {
        host.publishPlaybackState('playing', safeRate);
        await host.speak(request);
      } catch (error) {
        status = 'stopped';
        host.publishPlaybackState('stopped', safeRate);
        throw error;
      }
    },
    async pause(): Promise<void> {
      const host = resolveHost();
      status = 'paused';
      if (host === undefined) {
        audioSessionActive = false;
        return;
      }
      try {
        await host.stop();
        if (audioSessionActive) {
          await host.deactivateAudioSession('pause');
          audioSessionActive = false;
        }
        host.publishPlaybackState('paused', rate);
      } catch (_) {
        audioSessionActive = false;
      }
    },
    async stopAndReleaseSession(): Promise<void> {
      const host = resolveHost();
      status = 'stopped';
      if (host === undefined) {
        audioSessionActive = false;
        return;
      }
      try {
        await host.stop();
      } catch (_) {
        // Teardown may race with host router close; continue releasing the audio lease.
      }
      try {
        await host.deactivateAudioSession();
      } catch (_) {
        // Ignore duplicate/teardown audio-session deactivation errors.
      } finally {
        audioSessionActive = false;
      }
      try {
        host.publishPlaybackState('stopped', rate);
      } catch (_) {
        // Ignore media-session publication errors after router teardown.
      }
    },
    getPlaybackState(): ReadingTtsPlaybackState {
      return { status, rate };
    },
  };
}

function createBrightnessPortAdapter(
  writer: ProductionBrightnessWriterPort,
  isCurrent: () => boolean,
): ReadingBrightnessPort {
  let owner = 0;

  const ensureOwner = (): number => {
    if (owner === 0 || !writer.isCurrent(owner)) {
      owner = writer.claim();
    }
    return owner;
  };

  return {
    async getBrightness(): Promise<number> {
      if (!isCurrent()) return -1;
      try {
        let result = await writer.read(ensureOwner());
        if (!result.applied && isCurrent()) {
          owner = writer.claim();
          result = await writer.read(owner);
        }
        return result.applied ? result.value : -1;
      } catch (_) {
        return -1;
      }
    },
    async setBrightness(value: number): Promise<void> {
      if (!Number.isFinite(value)) {
        throw new Error('INVALID_BRIGHTNESS');
      }
      if (!isCurrent()) return;
      await writer.request(ensureOwner(), value);
    },
    async restoreSystemBrightness(): Promise<void> {
      const leaseOwner = owner !== 0 ? owner : writer.claim();
      owner = 0;
      try {
        await writer.release(leaseOwner);
      } catch (_) {
        // Window teardown may precede brightness release; avoid throwing on exit.
      }
    },
  };
}

function createShareAndRecordsPortAdapter(
  shareHost: SystemSharePort,
  copyTextFn: (text: string) => void,
  resolveRecordGateway: () => ProductionRecordGatewayPort,
  now: () => number,
  isCurrent: () => boolean,
): ReadingShareAndRecordsPort {
  return {
    async shareText(title: string, content: string): Promise<void> {
      if (!isCurrent() || content.trim().length === 0) return;
      const result = await shareHost.show({ kind: 'text', text: content, title }, isCurrent);
      if (result === 'unavailable' && isCurrent()) {
        copyTextFn(content);
      }
    },
    async copyText(text: string): Promise<void> {
      if (!isCurrent() || text.length === 0) return;
      copyTextFn(text);
    },
    async recordReadingTime(
      sourceId: string,
      bookId: string,
      chapterIndex: number,
      deltaMillis: number,
    ): Promise<void> {
      if (sourceId.trim().length === 0 || bookId.trim().length === 0) return;
      if (!Number.isSafeInteger(chapterIndex) || chapterIndex < 0) return;
      if (!Number.isFinite(deltaMillis)) return;
      const safeDelta = Math.floor(deltaMillis);
      if (safeDelta <= 0) return;
      const safeReadAt = Math.max(0, Math.floor(now()));
      const recordGateway = resolveRecordGateway();
      const intent = recordGateway.createIntent(bookId.trim(), safeDelta, safeReadAt);
      recordGateway.handoff(intent);
    },
  };
}

/**
 * Concrete production 9-port adapter bridging `ReaderRuntimeOwner`, `ReaderWindowCoordinator`,
 * `ReaderAppearanceStore`, `ReaderBrightnessWriter`, `HarmonyTtsHostRouter`, `ReaderTtsPrivacyPreferences`,
 * `ReaderSystemShareHost`, `ReaderClipboardHost`, `ReadingRecordGateway`, and `ReadingBodyImageHost`
 * into the `ReadingHostDeps` boundary consumed by `features/reading/`.
 */
export function createProductionReadingHostDeps(options: ProductionReadingHostDepsOptions): ReadingHostDeps {
  const runtime = options.runtime;
  const isCurrent = options.isCurrent ?? ((): boolean => true);
  const appearanceStore = options.appearanceStore ?? runtime.getAppearanceStore();
  const windowMetrics = options.windowMetrics ?? defaultWindowMetricsPort();
  const brightnessWriter = options.brightnessWriter ?? ReaderWindowCoordinator.brightness();
  const imageHost: ProductionImageHostPort = options.imageHost ?? ReadingBodyImageHost.instance;
  const ttsPrivacy: ProductionTtsPrivacyPort = options.ttsPrivacy ?? {
    isHidden(): boolean {
      return ReaderTtsPrivacyPreferences.isHidden();
    },
  };
  const resolveTtsHost = (): ProductionTtsHostPort | undefined => {
    if (options.ttsHost !== undefined) return options.ttsHost;
    try {
      return runtime.getTtsHost();
    } catch (_) {
      return undefined;
    }
  };
  const shareHost: SystemSharePort = options.shareHost ??
    new ReaderSystemShareHost((): common.UIAbilityContext | undefined => {
      try {
        return runtime.getUIAbilityContext();
      } catch (_) {
        return undefined;
      }
    });
  const copyTextFn = options.copyText ?? copyReaderShareText;
  const resolveRecordGateway = (): ProductionRecordGatewayPort =>
    options.recordGateway ?? runtime.getReadingRecordGateway();
  const now = options.now ?? ((): number => Date.now());

  return createReadingHostDeps({
    core: createCorePortAdapter(runtime, isCurrent),
    images: createImagesPortAdapter(runtime, imageHost, options.loadImagePayload, isCurrent),
    windowAndInteraction: createWindowInteractionPortAdapter(windowMetrics, isCurrent),
    preferences: createPreferencesPortAdapter(appearanceStore, windowMetrics, options.turnModePort, isCurrent),
    theme: createThemePortAdapter(appearanceStore),
    fonts: createFontsPortAdapter(appearanceStore, isCurrent),
    tts: createTtsPortAdapter(resolveTtsHost, ttsPrivacy, options.admitTtsPrivacy, isCurrent),
    brightness: createBrightnessPortAdapter(brightnessWriter, isCurrent),
    shareAndRecords: createShareAndRecordsPortAdapter(shareHost, copyTextFn, resolveRecordGateway, now, isCurrent),
  });
}
