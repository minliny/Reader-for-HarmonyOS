import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks, stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { JsonObject, ReaderCoreResultEvent } from '@reader/core-harmony';
import type { LocalReadingChapter, LocalReadingLayout } from '../../entry/src/main/ets/common/reading/LocalReadingFlowTypes.ts';
import type { ReadingTurnMode } from '../../entry/src/main/ets/features/reading/application/ReadingSessionContractsV2.ts';
import { createAppScope } from '../../entry/src/main/ets/app/AppScope.ts';
import {
  ReaderAppearanceStore,
  type ReaderAppearancePersistence,
} from '../../entry/src/main/ets/features/reading/application/ReaderAppearanceStore.ts';
import {
  createDefaultReaderAppearanceSnapshot,
  ReaderCustomFontDescriptor,
  setReaderAppearanceTheme,
  type ReaderAppearanceSnapshot,
} from '../../entry/src/main/ets/features/reading/application/ReaderAppearanceState.ts';
import {
  ReaderBrightnessWriter,
  type ReaderBrightnessWindow,
} from '../../entry/src/main/ets/app/ReaderBrightnessWriter.ts';
import { ReadingLayoutEngine } from '../../entry/src/main/ets/features/reading/application/ReadingLayoutEngine.ts';
import {
  createReadingSessionCoordinatorFromHostDeps,
} from '../../entry/src/main/ets/features/reading/application/ReadingSessionCoordinator.ts';
import { ReadingTurnStageController } from '../../entry/src/main/ets/features/reading/application/ReadingTurnStageController.ts';
import { createReadingTtsControllerFromHostDeps } from '../../entry/src/main/ets/features/reading/application/ReadingTtsControllerV2.ts';
import { createBookmarkCoordinatorFromHostDeps } from '../../entry/src/main/ets/features/reading/application/BookmarkCoordinator.ts';
import { ReadingPositionGateway } from '../../entry/src/main/ets/features/reading/application/ReadingPositionGateway.ts';
import { createReaderShareActionsFromPort } from '../../entry/src/main/ets/features/reading/application/ReaderShareActions.ts';
import {
  ReaderInsetsVp,
  ReaderRectVp,
  ReaderWindowMetricsSnapshot,
} from '../../foundation-contracts/src/main/ets/contracts/ReaderWindowMetrics.ts';
import type { SystemSharePort, ReaderShareRecord } from '../../foundation-contracts/src/main/ets/contracts/ReaderShareHostContract.ts';

class MockLRUCache {
  private readonly store = new Map<unknown, unknown>();
  private readonly cap: number;
  constructor(cap = 128) { this.cap = cap; }
  get(key: unknown): unknown { return this.store.get(key); }
  put(key: unknown, value: unknown): void {
    this.store.set(key, value);
    if (this.store.size > this.cap) {
      const oldest = this.store.keys().next().value;
      if (oldest !== undefined) this.store.delete(oldest);
    }
  }
}

const utilMockSource = `
export default {
  LRUCache: ${MockLRUCache.toString()},
  TextEncoder: class { encodeInto(v) { return new globalThis.TextEncoder().encode(v); } },
  TextDecoder: {
    create(enc = 'utf-8', opts = {}) {
      const d = new globalThis.TextDecoder(enc, opts);
      return { decodeToString(b) { return d.decode(b); } };
    }
  },
  Base64Helper: class { decodeSync() { return new Uint8Array(); } },
  Type: { MIME: 0, BASIC_URL_SAFE: 1 },
  generateRandomUUID: () => '00000000-0000-4000-8000-000000000001'
};
`;

const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '@kit.PerformanceAnalysisKit') {
      return { url: `data:text/javascript,${encodeURIComponent('export const hilog = { info() {}, warn() {}, error() {}, debug() {} };')}`, shortCircuit: true };
    }
    if (specifier === '@kit.ArkUI') {
      return {
        url: `data:text/javascript,${encodeURIComponent('export const display = { off() {}, getDefaultDisplaySync() { return {}; } }; export const window = { AvoidAreaType: { TYPE_SYSTEM: 0, TYPE_CUTOUT: 1, TYPE_SYSTEM_GESTURE: 2, TYPE_NAVIGATION_INDICATOR: 3 }, Orientation: { UNSPECIFIED: 0 } }; export const KeyboardAvoidMode = { NONE: 1 };')}`,
        shortCircuit: true,
      };
    }
    if (specifier === '@kit.BasicServicesKit') {
      return {
        url: `data:text/javascript,${encodeURIComponent('export const deviceInfo = { deviceType: "phone" }; export const pasteboard = { MIMETYPE_TEXT_PLAIN: "text/plain", ShareOption: { LOCALDEVICE: 1 }, createData() { return { getProperty() { return {}; }, setProperty() {} }; }, getSystemPasteboard() { return { setDataSync() {} }; } };')}`,
        shortCircuit: true,
      };
    }
    if (specifier === '@kit.AbilityKit') {
      return { url: `data:text/javascript,${encodeURIComponent('export const common = {}; export default {};')}`, shortCircuit: true };
    }
    if (specifier === '@kit.ArkData') {
      return { url: `data:text/javascript,${encodeURIComponent('export const uniformTypeDescriptor = { UniformDataType: { HYPERLINK: "link", PLAIN_TEXT: "text" } };')}`, shortCircuit: true };
    }
    if (specifier === '@kit.ArkTS') {
      return { url: `data:text/javascript,${encodeURIComponent('export const url = { URL: { parseURL(v) { return new globalThis.URL(v); } } };')}`, shortCircuit: true };
    }
    if (specifier === '@kit.CoreFileKit') {
      return { url: `data:text/javascript,${encodeURIComponent('export const fileIo = {}; export const fileUri = {};')}`, shortCircuit: true };
    }
    if (specifier === '@kit.ShareKit') {
      return { url: `data:text/javascript,${encodeURIComponent('export const systemShare = {};')}`, shortCircuit: true };
    }
    if (specifier === '@kit.ImageKit') {
      return { url: `data:text/javascript,${encodeURIComponent('export const image = {};')}`, shortCircuit: true };
    }
    if (specifier === '@ohos.util') {
      return { url: `data:text/javascript,${encodeURIComponent(utilMockSource)}`, shortCircuit: true };
    }
    if (specifier.startsWith('@ohos.') || specifier.startsWith('@kit.')) {
      return { url: `data:text/javascript,${encodeURIComponent('export default {};')}`, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.endsWith('/ReaderSystemShareHost.ts')) {
      const source = readFileSync(fileURLToPath(url), 'utf8').replace(/\bimport\s+lazy\s+\{/g, 'import {');
      const stripped = stripTypeScriptTypes(source, { mode: 'strip', sourceUrl: url });
      return { format: 'module', source: stripped, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

const { createProductionReadingHostDeps } = await import('../../entry/src/main/ets/app/ReadingHostDepsAdapter.ts');
const { ReaderWindowCoordinator } = await import('../../entry/src/main/ets/app/ReaderWindowCoordinator.ts');
const { ReadingRecordIntent } = await import('../../entry/src/main/ets/features/reading/application/ReadingRecordGateway.ts');
const { ReaderReadingRecordHost, createReadingRecordDriverFromHostPort } =
  await import('../../entry/src/main/ets/features/reading/application/ReaderReadingRecordHost.ts');
hooks.deregister();

function makeMemoryAppearanceStore(initial?: ReaderAppearanceSnapshot): {
  store: ReaderAppearanceStore;
  getSavedCount: () => number;
  getPersisted: () => ReaderAppearanceSnapshot;
} {
  let persisted = initial ?? createDefaultReaderAppearanceSnapshot();
  let savedCount = 0;
  const persistence: ReaderAppearancePersistence = {
    async load(): Promise<ReaderAppearanceSnapshot> {
      return persisted;
    },
    async save(snapshot: ReaderAppearanceSnapshot): Promise<void> {
      savedCount += 1;
      persisted = snapshot;
    },
  };
  return {
    store: new ReaderAppearanceStore(persistence),
    getSavedCount: (): number => savedCount,
    getPersisted: (): ReaderAppearanceSnapshot => persisted,
  };
}

function makeMetrics(
  width: number,
  height: number,
  topInset: number,
  bottomInset: number,
  systemFontScale: number = 1,
): ReaderWindowMetricsSnapshot {
  return new ReaderWindowMetricsSnapshot(
    new ReaderRectVp(0, 0, width, height),
    new ReaderRectVp(0, 0, width, height),
    new ReaderInsetsVp(0, topInset, 0, bottomInset),
    new ReaderInsetsVp(),
    new ReaderInsetsVp(),
    new ReaderInsetsVp(),
    new ReaderInsetsVp(),
    3,
    systemFontScale,
    1,
    true,
    topInset,
    new ReaderRectVp(0, 0, width, topInset),
    new ReaderRectVp(),
    undefined,
    undefined,
    undefined,
    bottomInset,
    bottomInset,
    topInset,
    topInset,
  );
}

function createAdapterHarness(overrides?: {
  initialAppearance?: ReaderAppearanceSnapshot;
  isCurrent?: () => boolean;
  windowBrightnessAvailable?: boolean;
  ttsAvailable?: boolean;
  admitTtsPrivacy?: () => boolean;
  shareResult?: 'shown' | 'dismissed' | 'unavailable' | 'unsafe';
}) {
  const { store: appearanceStore } = makeMemoryAppearanceStore(overrides?.initialAppearance);
  let active = true;
  const isCurrent = overrides?.isCurrent ?? ((): boolean => active);

  const coreRequests: Array<{ method: string; params?: JsonObject }> = [];
  const bgProgressConfirmed: Array<{ sourceId: string; bookId: string }> = [];
  let coreValidity = true;

  const releasedImages: Array<{ fileUri: string }> = [];
  let loadedLocalUris: string[] = [];
  let loadedDataUris: string[] = [];

  let metrics = makeMetrics(390, 844, 24, 16, 1);
  const metricsListeners = new Set<(snapshot: ReaderWindowMetricsSnapshot) => void>();
  const keyHandlers = new Set<(keyCode: string) => boolean>();
  const keepScreenOnCalls: boolean[] = [];

  let turnMode: ReadingTurnMode = 'flat';
  const turnModeListeners = new Set<(mode: ReadingTurnMode) => void>();

  let currentBrightness = 0.45;
  const brightnessWindow: ReaderBrightnessWindow = {
    getWindowProperties() {
      return { brightness: currentBrightness };
    },
    async setWindowBrightness(value: number): Promise<void> {
      currentBrightness = value;
    },
  };
  let windowAvailable = overrides?.windowBrightnessAvailable ?? true;
  const brightnessWriter = new ReaderBrightnessWriter(async () => {
    if (!windowAvailable) throw new Error('Reader main window is unavailable');
    return brightnessWindow;
  });

  const ttsCalls: string[] = [];
  const spokenTexts: Array<{ text: string; rate: number }> = [];
  let ttsAvailable = overrides?.ttsAvailable ?? true;
  let ttsHostClosed = false;

  const shareCalls: ReaderShareRecord[] = [];
  const copiedTexts: string[] = [];
  const handedOffRecords: Array<{ bookName: string; elapsedMillis: number; readAt: number }> = [];

  const deps = createProductionReadingHostDeps({
    runtime: {
      async request(method: string, params?: JsonObject): Promise<ReaderCoreResultEvent> {
        coreRequests.push({ method, params });
        return { type: 'result', protocolVersion: 1, requestId: coreRequests.length, data: { ok: true } };
      },
      supportsCoreCapability(capability: string): boolean {
        return capability === 'reading.progress.compareAndSet.v1';
      },
      notifyBackgroundReadingProgressConfirmed(sourceId: string, bookId: string): void {
        bgProgressConfirmed.push({ sourceId, bookId });
      },
      captureReadingContentValidity(): () => boolean {
        return (): boolean => coreValidity;
      },
      getUIAbilityContext() {
        return {} as never;
      },
      getAppearanceStore() {
        return appearanceStore;
      },
      getTtsHost() {
        if (ttsHostClosed) throw new Error('Reader system TTS Host is no longer available after teardown');
        return {
          async isAvailable(): Promise<boolean> {
            return ttsAvailable;
          },
          async activateAudioSession(allowMixing: boolean): Promise<void> {
            ttsCalls.push(`activate:${String(allowMixing)}`);
          },
          async deactivateAudioSession(intent?: 'pause'): Promise<void> {
            ttsCalls.push(`deactivate:${intent ?? 'stop'}`);
          },
          async speak(req): Promise<void> {
            if (ttsHostClosed) throw new Error('Reader TTS Host router is closed');
            spokenTexts.push({ text: req.text, rate: req.rate });
            ttsCalls.push(`speak:${req.text}`);
          },
          async stop(): Promise<void> {
            ttsCalls.push('stop');
          },
          publishPlaybackState(state, rate): void {
            ttsCalls.push(`publish:${state}:${String(rate ?? '')}`);
          },
        };
      },
      getReadingRecordGateway() {
        return {
          createIntent(bookName: string, elapsedMillis: number, readAt: number) {
            return new ReadingRecordIntent(`acc-${readAt}`, bookName, elapsedMillis, readAt);
          },
          handoff(intent): void {
            handedOffRecords.push({
              bookName: intent.bookName,
              elapsedMillis: intent.elapsedMillis,
              readAt: intent.readAt,
            });
          },
        };
      },
      async loadReadingImage(_sourceId, _bookId, _chapterIndex, _contentVersion, imageUrl) {
        loadedLocalUris.push(imageUrl);
        return {
          pixelMap: undefined,
          fileUri: `file:///cache/${encodeURIComponent(imageUrl)}`,
          width: 120,
          height: 200,
          intrinsicWidth: 120,
          intrinsicHeight: 200,
          revision: 'v1',
        };
      },
      releaseReadingImage(fileUri: string): void {
        releasedImages.push({ fileUri });
      },
    },
    isCurrent,
    appearanceStore,
    turnModePort: {
      getTurnMode: (): ReadingTurnMode => turnMode,
      setTurnMode: async (next: ReadingTurnMode): Promise<void> => {
        turnMode = next;
        for (const l of turnModeListeners) l(next);
      },
      subscribe: (listener): (() => void) => {
        turnModeListeners.add(listener);
        return (): void => { turnModeListeners.delete(listener); };
      },
    },
    windowMetrics: {
      metrics: (): ReaderWindowMetricsSnapshot => metrics,
      subscribeMetrics: (listener): (() => void) => {
        metricsListeners.add(listener);
        return (): void => { metricsListeners.delete(listener); };
      },
      setKeepScreenOn: async (keepOn: boolean): Promise<void> => {
        keepScreenOnCalls.push(keepOn);
      },
      subscribeKeyEvents: (handler): (() => void) => {
        keyHandlers.add(handler);
        return (): void => { keyHandlers.delete(handler); };
      },
    },
    brightnessWriter,
    imageHost: {
      async loadDataUri(value: string) {
        loadedDataUris.push(value);
        return { fileUri: `file:///data/${loadedDataUris.length}.png` };
      },
      release(uri: string): void {
        releasedImages.push({ fileUri: uri });
      },
    },
    ttsPrivacy: {
      isHidden: (): boolean => false,
    },
    admitTtsPrivacy: overrides?.admitTtsPrivacy,
    shareHost: {
      publicLink: (v: string): string | undefined => v,
      show: async (record): Promise<'shown' | 'dismissed' | 'unavailable' | 'unsafe'> => {
        shareCalls.push(record);
        return overrides?.shareResult ?? 'shown';
      },
    } as SystemSharePort,
    copyText: (text: string): void => {
      copiedTexts.push(text);
    },
    now: (): number => 1700000000000,
  });

  return {
    deps,
    appearanceStore,
    coreRequests,
    bgProgressConfirmed,
    releasedImages,
    loadedLocalUris,
    loadedDataUris,
    keepScreenOnCalls,
    ttsCalls,
    spokenTexts,
    shareCalls,
    copiedTexts,
    handedOffRecords,
    setActive(next: boolean): void { active = next; },
    setCoreValidity(next: boolean): void { coreValidity = next; },
    setTtsAvailable(next: boolean): void { ttsAvailable = next; },
    setTtsClosed(next: boolean): void { ttsHostClosed = next; },
    setWindowAvailable(next: boolean): void { windowAvailable = next; },
    getWindowBrightness: (): number => currentBrightness,
    emitMetrics(next: ReaderWindowMetricsSnapshot): void {
      metrics = next;
      for (const l of Array.from(metricsListeners)) l(next);
    },
    dispatchKey(code: string): boolean {
      for (const h of Array.from(keyHandlers)) {
        if (h(code)) return true;
      }
      return false;
    },
  };
}

test('ReadingHostDepsAdapter: core, images, and disposal/error safety', async () => {
  const h = createAdapterHarness();

  const res = await h.deps.core.request('book.info', { id: 'b1' });
  assert.equal(res.data['ok'], true);
  assert.equal(h.deps.core.supportsCapability?.('reading.progress.compareAndSet.v1'), true);
  assert.equal(h.deps.core.supportsCapability?.('unknown'), false);

  h.deps.core.notifyBackgroundProgressConfirmed?.('src', 'b1');
  assert.deepEqual(h.bgProgressConfirmed, [{ sourceId: 'src', bookId: 'b1' }]);

  const validity = h.deps.core.captureContentValidity?.('src', 'b1');
  assert.equal(validity?.(), true);
  h.setCoreValidity(false);
  assert.equal(validity?.(), false);
  h.setCoreValidity(true);

  // Images: invalid inputs return undefined
  assert.equal(await h.deps.images.loadImage('   ', 100, 100), undefined);
  assert.equal(await h.deps.images.loadImage('data:image/png;base64,AA==', 0, 100), undefined);
  assert.equal(await h.deps.images.loadImage('data:image/png;base64,AA==', 100, Number.NaN), undefined);
  assert.equal(await h.deps.images.loadImage('https://unsupported.example/a.png', 100, 100), undefined);

  // Images: data URI & local EPUB URI load, idempotent dispose, and releaseUnretained
  const dataHandle = await h.deps.images.loadImage('data:image/png;base64,AA==', 200, 300);
  const localHandle = await h.deps.images.loadImage('reader-local-epub://book/img1.png', 200, 300);
  assert.ok(dataHandle);
  assert.ok(localHandle);
  dataHandle.dispose();
  dataHandle.dispose();
  assert.equal(h.releasedImages.length, 1);

  await h.deps.images.releaseUnretained();
  await h.deps.images.releaseUnretained();
  assert.equal(h.releasedImages.length, 2);

  // Retired owner drops late requests cleanly
  h.setActive(false);
  h.deps.core.notifyBackgroundProgressConfirmed?.('src', 'b2');
  assert.equal(h.bgProgressConfirmed.length, 1);
  assert.equal(validity?.(), false);
  assert.equal(await h.deps.images.loadImage('data:image/png;base64,BB==', 100, 100), undefined);
});

test('ReadingHostDepsAdapter: mid-flight image retirement releases leaked payload', async () => {
  let active = true;
  const released: string[] = [];
  let resolveLoad!: (payload: { fileUri: string }) => void;

  const deps = createProductionReadingHostDeps({
    runtime: {
      request: async () => ({ type: 'result', protocolVersion: 1, requestId: 1, data: {} }),
      supportsCoreCapability: () => false,
      notifyBackgroundReadingProgressConfirmed: () => {},
      captureReadingContentValidity: () => () => true,
      getUIAbilityContext: () => ({} as never),
      getAppearanceStore: () => makeMemoryAppearanceStore().store,
      getTtsHost: () => { throw new Error('unused'); },
      getReadingRecordGateway: () => { throw new Error('unused'); },
      releaseReadingImage: (uri: string) => { released.push(uri); },
    },
    isCurrent: () => active,
    loadImagePayload: () => new Promise((resolve) => { resolveLoad = resolve; }),
  });

  const pending = deps.images.loadImage('https://example.test/cover.png', 100, 100);
  active = false;
  resolveLoad({ fileUri: 'file:///leaked.png' });
  const handle = await pending;
  assert.equal(handle, undefined);
  assert.deepEqual(released, ['file:///leaked.png']);
});

test('ReadingHostDepsAdapter: windowAndInteraction, preferences, theme, and fonts ports', async () => {
  const h = createAdapterHarness();

  // Viewport & metrics subscription (deduplication + error isolation)
  const initialVp = h.deps.windowAndInteraction.getViewport();
  assert.deepEqual(initialVp, { width: 390, height: 844, topInset: 24, bottomInset: 16, isCompactWidth: true });

  const seenViewports: Array<{ width: number; isCompactWidth: boolean }> = [];
  const unsubVp = h.deps.windowAndInteraction.subscribeViewport((vp) => {
    seenViewports.push({ width: vp.width, isCompactWidth: vp.isCompactWidth });
  });
  const unsubThrowingVp = h.deps.windowAndInteraction.subscribeViewport(() => {
    throw new Error('listener boom');
  });

  h.emitMetrics(makeMetrics(390, 844, 24, 16, 1)); // duplicate -> ignored
  h.emitMetrics(makeMetrics(720, 1024, 20, 12, 1.1));
  assert.deepEqual(seenViewports, [{ width: 720, isCompactWidth: false }]);
  unsubVp();
  unsubVp();
  unsubThrowingVp();
  h.emitMetrics(makeMetrics(400, 800, 20, 12, 1));
  assert.equal(seenViewports.length, 1);

  await h.deps.windowAndInteraction.setKeepScreenOn?.(true);
  assert.deepEqual(h.keepScreenOnCalls, [true]);

  const unsubKey = h.deps.windowAndInteraction.subscribeKeyEvents?.((code) => code === 'PageDown');
  assert.equal(h.dispatchKey('PageDown'), true);
  assert.equal(h.dispatchKey('Other'), false);
  unsubKey?.();
  assert.equal(h.dispatchKey('PageDown'), false);

  // Preferences before load -> safe defaults
  const preLoad = h.deps.preferences.getAppearance();
  assert.equal(preLoad.fontSize, 18);
  assert.equal(preLoad.turnMode, 'flat');

  const appearanceEvents: ReadingTurnMode[] = [];
  const unsubPref = h.deps.preferences.subscribeAppearance((next) => {
    appearanceEvents.push(next.turnMode);
  });

  await h.appearanceStore.load();
  await h.deps.preferences.updateAppearance({ fontSize: 22, lineHeight: 1.9, paragraphSpacing: 16, turnMode: 'bookTurn' });
  const updated = h.deps.preferences.getAppearance();
  assert.equal(updated.fontSize, 22);
  assert.equal(updated.lineHeight, 1.9);
  assert.equal(updated.paragraphSpacing, 16);
  assert.equal(updated.turnMode, 'bookTurn');
  assert.ok(appearanceEvents.includes('bookTurn'));
  unsubPref();

  // Theme port
  assert.equal(h.deps.theme.getTheme().themeId, 'day');
  assert.equal(h.deps.theme.getTheme().isDark, false);
  const themeIds: string[] = [];
  const unsubTheme = h.deps.theme.subscribeTheme((t) => { themeIds.push(t.themeId); });
  await h.appearanceStore.change((cur) => setReaderAppearanceTheme(cur, 'night', 'night'));
  assert.equal(h.deps.theme.getTheme().themeId, 'night');
  assert.equal(h.deps.theme.getTheme().isDark, true);
  assert.deepEqual(themeIds, ['night']);
  unsubTheme();

  // Fonts port (including custom font)
  const fonts = h.deps.fonts.listFonts();
  assert.ok(fonts.length >= 8);
  assert.equal(fonts.some((f) => f.id === 'serif'), true);
  assert.equal(fonts.some((f) => f.id === 'import'), false);
  assert.equal(h.deps.fonts.getActiveFontId(), 'serif');
  await h.deps.fonts.setActiveFontId('lxgwWenKai');
  assert.equal(h.deps.fonts.getActiveFontId(), 'lxgwWenKai');
  await assert.rejects(() => h.deps.fonts.setActiveFontId('non-existent'), /UNSUPPORTED_FONT_ID/);
  await assert.rejects(() => h.deps.fonts.setActiveFontId('custom'), /CUSTOM_FONT_NOT_CONFIGURED/);

  const fingerprint = '0123456789abcdef'.repeat(4);
  const customFamily = 'ReaderCustom_0123456789abcdef';
  const customHarness = createAdapterHarness({
    initialAppearance: {
      ...createDefaultReaderAppearanceSnapshot(),
      customFont: new ReaderCustomFontDescriptor('My Custom', customFamily, '/data/font.ttf', fingerprint),
    },
  });
  await customHarness.appearanceStore.load();
  assert.equal(customHarness.deps.fonts.listFonts().some((f) => f.id === 'custom' && f.familyName === customFamily), true);
  await customHarness.deps.fonts.setActiveFontId('custom');
  assert.equal(customHarness.deps.fonts.getActiveFontId(), 'custom');
  await customHarness.deps.preferences.updateAppearance({ fontScale: 1.25 });
  assert.equal(customHarness.deps.preferences.getAppearance().fontScale, 1.25);
});

test('ReadingHostDepsAdapter: ReaderWindowCoordinator metrics, key events, and keepScreenOn hooks', async () => {
  const received: number[] = [];
  const unsub = ReaderWindowCoordinator.subscribeMetrics((snapshot) => {
    received.push(snapshot.revision);
  });
  const unsubKey = ReaderWindowCoordinator.subscribeKeyEvents((key) => key === 'ArrowRight');
  assert.equal(ReaderWindowCoordinator.dispatchKeyEvent('ArrowRight'), true);
  assert.equal(ReaderWindowCoordinator.dispatchKeyEvent('Escape'), false);
  // Safe no-op when mainWindow is not attached
  await ReaderWindowCoordinator.setKeepScreenOn(true);
  unsub();
  unsub();
  unsubKey();
  assert.equal(ReaderWindowCoordinator.dispatchKeyEvent('ArrowRight'), false);
  assert.deepEqual(received, []);
});

test('ReadingHostDepsAdapter: tts, brightness, and shareAndRecords ports', async () => {
  const h = createAdapterHarness();

  // TTS lifecycle
  assert.equal(await h.deps.tts.isPrivacyAdmitted(), true);
  assert.deepEqual(h.deps.tts.getPlaybackState(), { status: 'idle', rate: 1 });
  await h.deps.tts.speak('第一段朗读内容', 1.25);
  assert.deepEqual(h.deps.tts.getPlaybackState(), { status: 'playing', rate: 1.25 });
  assert.deepEqual(h.spokenTexts, [{ text: '第一段朗读内容', rate: 1.25 }]);
  await h.deps.tts.pause();
  assert.deepEqual(h.deps.tts.getPlaybackState(), { status: 'paused', rate: 1.25 });
  await h.deps.tts.stopAndReleaseSession();
  await h.deps.tts.stopAndReleaseSession();
  assert.deepEqual(h.deps.tts.getPlaybackState(), { status: 'stopped', rate: 1.25 });

  // TTS closed teardown safety
  h.setTtsClosed(true);
  assert.equal(await h.deps.tts.isPrivacyAdmitted(), false);
  await h.deps.tts.pause();
  await h.deps.tts.stopAndReleaseSession();

  // Brightness
  assert.equal(await h.deps.brightness.getBrightness(), 0.45);
  await h.deps.brightness.setBrightness(0.8);
  assert.equal(h.getWindowBrightness(), 0.8);
  await assert.rejects(() => h.deps.brightness.setBrightness(Number.NaN), /INVALID_BRIGHTNESS/);
  await h.deps.brightness.restoreSystemBrightness();
  assert.equal(h.getWindowBrightness(), 0.45);

  // Detached window brightness safety
  h.setWindowAvailable(false);
  assert.equal(await h.deps.brightness.getBrightness(), -1);
  await h.deps.brightness.restoreSystemBrightness();

  // Share & records
  await h.deps.shareAndRecords.shareText('Book Title', 'Excerpt');
  assert.equal(h.shareCalls.length, 1);
  await h.deps.shareAndRecords.copyText('Copied excerpt');
  assert.deepEqual(h.copiedTexts, ['Copied excerpt']);

  await h.deps.shareAndRecords.recordReadingTime('local', 'book-1', 2, 0);
  await h.deps.shareAndRecords.recordReadingTime('local', 'book-1', -1, 5000);
  await h.deps.shareAndRecords.recordReadingTime('local', 'book-1', 2, 4200.9);
  assert.deepEqual(h.handedOffRecords, [{ bookName: 'book-1', elapsedMillis: 4200, readAt: 1700000000000 }]);

  // Share fallback to clipboard when system share is unavailable
  const fallbackHarness = createAdapterHarness({ shareResult: 'unavailable' });
  await fallbackHarness.deps.shareAndRecords.shareText('T', 'Fallback text');
  assert.deepEqual(fallbackHarness.copiedTexts, ['Fallback text']);
});

test('AppScope.getReadingHostDeps and reading module factories wire all 9 ports cleanly', async () => {
  const h = createAdapterHarness();

  const scope = createAppScope({
    coreHost: { core: h.deps.core },
    platform: {
      images: h.deps.images,
      windowAndInteraction: h.deps.windowAndInteraction,
      theme: h.deps.theme,
      fonts: h.deps.fonts,
      tts: h.deps.tts,
      brightness: h.deps.brightness,
      shareAndRecords: h.deps.shareAndRecords,
    },
    preferences: {
      readingPreferences: h.deps.preferences,
      getBookshelfViewMode: async () => 'list',
      setBookshelfViewMode: async () => {},
    },
  });

  const scopedDeps = scope.getReadingHostDeps();
  assert.equal(scopedDeps.theme.getTheme().themeId, 'day');

  // ReadingLayoutEngine host port pagination
  const engine = new ReadingLayoutEngine();
  const sampleChapter: LocalReadingChapter = {
    bookId: 'b1',
    chapterIndex: 0,
    chapterTitle: 'Chapter 1',
    content: 'A'.repeat(2000),
    bodyVersion: 'bv1',
    processingVersion: 'pv1',
  };
  const paged = engine.paginateChapterForHostPorts(
    sampleChapter,
    scopedDeps.windowAndInteraction,
    scopedDeps.preferences,
  );
  assert.ok(paged.totalPages >= 1);

  // ReadingTurnStageController wired to preferencesPort & windowPort
  const presentedTriggers: string[] = [];
  const stage = new ReadingTurnStageController({
    sink: {
      onNativeFramePresented(event): void { presentedTriggers.push(event.trigger); },
      onTurnCancelled(): void {},
      requestAdjacentChapter: async () => undefined,
    },
    layoutProvider: (): LocalReadingLayout => ({ viewportWidth: 390, viewportHeight: 844, fontScale: 1, lineHeight: 1.76 }),
    preferencesPort: scopedDeps.preferences,
    windowPort: scopedDeps.windowAndInteraction,
  });
  stage.bindChapterPages(0, {
    chapterIndex: 0,
    chapterTitle: 'Ch 0',
    content: 'Hello',
    pages: [
      { pageIndex: 0, startOffset: 0, endOffset: 2, chapterProgress: 0.5 },
      { pageIndex: 1, startOffset: 2, endOffset: 5, chapterProgress: 1 },
    ],
    totalPages: 2,
  }, 0);
  await scopedDeps.preferences.updateAppearance({ turnMode: 'bookTurn' });
  assert.equal(stage.getMode(), 'bookTurn');
  assert.equal(h.dispatchKey('ArrowRight'), true);
  assert.deepEqual(presentedTriggers, ['shortcut']);

  // ReadingSessionCoordinator factory from ReadingHostDeps
  const posGateway = new ReadingPositionGateway(scopedDeps.core);
  assert.ok(posGateway);

  const coordinator = createReadingSessionCoordinatorFromHostDeps({
    hostDeps: scopedDeps,
    positionGateway: {
      read: async () => ({ kind: 'missing' }),
      write: async (identity, update) => ({
        bookId: identity.bookId,
        chapterIndex: update.chapterIndex,
        chapterOffset: update.chapterOffset,
        chapterProgress: update.chapterProgress,
        updatedAt: 100,
        progressRevision: 'rev-1',
        operationId: update.operationId,
      }),
      queryOperation: async () => ({ status: 'not_found' }),
    },
    chapterLoader: async () => sampleChapter,
    stage,
  });

  await scopedDeps.images.loadImage('data:image/png;base64,CC==', 100, 100);
  await coordinator.openSession({ sourceId: 'local', bookId: 'b1' });
  assert.equal(coordinator.getSnapshot().phase, 'ready');

  // TTS controller factory from ReadingHostDeps
  const ttsController = createReadingTtsControllerFromHostDeps({
    coordinator,
    hostDeps: scopedDeps,
    layoutProvider: (): LocalReadingLayout => ({ viewportWidth: 390, viewportHeight: 844, fontScale: 1, lineHeight: 1.76 }),
  });
  await ttsController.start(1.1);
  assert.equal(ttsController.isPlaying(), true);
  assert.ok(h.keepScreenOnCalls.includes(true));
  await ttsController.pauseAndDispose();
  assert.ok(h.keepScreenOnCalls.includes(false));

  // BookmarkCoordinator factory from ReadingHostDeps
  const bookmarkCoordinator = createBookmarkCoordinatorFromHostDeps({
    ...scopedDeps,
    core: {
      request: async (method) => {
        if (method === 'bookmark.list') {
          return {
            type: 'result',
            protocolVersion: 1,
            requestId: 1,
            data: {
              bookmarks: [
                {
                  bookName: 'Book 1',
                  bookAuthor: 'Author 1',
                  time: 101,
                  chapterIndex: 0,
                  chapterPos: 0,
                  chapterName: 'Ch 0',
                  content: 'note',
                  bookText: 'text',
                },
              ],
            },
          };
        }
        return { type: 'result', protocolVersion: 1, requestId: 2, data: { time: 101, deleted: true } };
      },
    },
  });
  await bookmarkCoordinator.load('Book 1', 'Author 1');
  assert.equal(bookmarkCoordinator.getState().bookmarks.length, 1);

  // Leaf adapters for ShareActions and ReadingRecordHost
  const shareActions = createReaderShareActionsFromPort(scopedDeps.shareAndRecords);
  assert.equal(await shareActions.shareSelection('Selected passage', () => true), 'shown');

  const recordHost = new ReaderReadingRecordHost(
    createReadingRecordDriverFromHostPort(scopedDeps.shareAndRecords, 'local', 'b1', () => 0),
    () => 'Book 1',
    () => {},
    () => 1700000000000,
  );
  recordHost.pendingMillis = 2500;
  recordHost.handoff();
  assert.equal(h.handedOffRecords.some((r) => r.elapsedMillis === 2500), true);

  await coordinator.dispose();
  assert.equal(coordinator.getSnapshot().phase, 'disposed');
  assert.ok(h.releasedImages.length >= 1);
  await scope.dispose();
});
