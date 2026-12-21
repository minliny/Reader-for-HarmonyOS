import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';
import { setImmediate as drainTasks } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import {
  registerStrictHarmonyHooks,
  READING_COMMON_SPECIFIERS,
  STRICT_BASIC_SERVICES_DEVICE_STUB,
} from '../helpers/strict-harmony-hooks.ts';
import { readerBrightnessWindowValue } from '../../entry/src/main/ets/common/reading/ReaderBrightnessCurve.ts';

function resolveRelativeTs(specifier: string, context: unknown): { url: string; shortCircuit: true } | undefined {
  if (!specifier.startsWith('./') && !specifier.startsWith('../')) return undefined;
  const parentURL = (context as { parentURL?: string } | undefined)?.parentURL;
  if (typeof parentURL !== 'string') return undefined;
  for (const ext of ['.ts', '.ets', '/index.ts']) {
    const candidate = new URL(`${specifier}${ext}`, parentURL);
    if (candidate.protocol === 'file:' && existsSync(fileURLToPath(candidate))) {
      return { url: candidate.href, shortCircuit: true };
    }
  }
  return undefined;
}

interface FakeDisplayState {
  foldable: boolean;
  foldStatus: number;
  displayInfo: {
    id: number;
    width: number;
    height: number;
    rotation: number;
    densityPixels: number;
    scaledDensity: number;
    x: number;
    y: number;
  };
  listeners: Map<string, Set<(...args: unknown[]) => void>>;
}

const displayState: FakeDisplayState = {
  foldable: true,
  foldStatus: 1,
  displayInfo: {
    id: 0,
    width: 2400,
    height: 1600,
    rotation: 0,
    densityPixels: 2,
    scaledDensity: 2,
    x: 0,
    y: 0,
  },
  listeners: new Map(),
};

(globalThis as Record<string, unknown>).__l0WindowDisplay = displayState;

const hooks = registerStrictHarmonyHooks({
  loadEts: true,
  resolve(specifier, context) {
    return resolveRelativeTs(specifier, context);
  },
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '@kit.BasicServicesKit': STRICT_BASIC_SERVICES_DEVICE_STUB,
    '@kit.ArkUI': `
      export const KeyboardAvoidMode = { OFFSET: 0, RESIZE: 1, NONE: 4 };
      export const display = {
        FoldStatus: {
          FOLD_STATUS_UNKNOWN: 0,
          FOLD_STATUS_EXPANDED: 1,
          FOLD_STATUS_FOLDED: 2,
          FOLD_STATUS_HALF_FOLDED: 3,
          FOLD_STATUS_EXPANDED_WITH_SECOND_EXPANDED: 4,
        },
        CornerType: { TOP_LEFT: 0, TOP_RIGHT: 1 },
        isFoldable() { return globalThis.__l0WindowDisplay.foldable; },
        getFoldStatus() { return globalThis.__l0WindowDisplay.foldStatus; },
        getDefaultDisplaySync() { return { ...globalThis.__l0WindowDisplay.displayInfo }; },
        getDisplayByIdSync() { return { ...globalThis.__l0WindowDisplay.displayInfo }; },
        on(event, fn) {
          const map = globalThis.__l0WindowDisplay.listeners;
          if (!map.has(event)) map.set(event, new Set());
          map.get(event).add(fn);
        },
        off(event, fn) {
          globalThis.__l0WindowDisplay.listeners.get(event)?.delete(fn);
        },
      };
      export const window = {
        Orientation: { UNSPECIFIED: 0, PORTRAIT: 1, LANDSCAPE: 2, AUTO_ROTATION_UNSPECIFIED: 3 },
        AvoidAreaType: {
          TYPE_SYSTEM: 0,
          TYPE_CUTOUT: 1,
          TYPE_SYSTEM_GESTURE: 2,
          TYPE_KEYBOARD: 3,
          TYPE_NAVIGATION_INDICATOR: 4,
        },
        WindowStatusType: {
          UNDEFINED: 0,
          FULL_SCREEN: 1,
          MAXIMIZE: 2,
          MINIMIZE: 3,
          FLOATING: 4,
          SPLIT_SCREEN: 5,
        },
      };
    `,
  },
});

const { ReaderWindowCoordinator, ReaderWindowChromeStyle, ReaderWindowPolicy } = await import(
  '../../entry/src/main/ets/app/ReaderWindowCoordinator.ts'
);
const { ReaderBrightnessSession } = await import(
  '../../entry/src/main/ets/features/reading/ui/ReaderBrightnessSession.ts'
);
const { ReaderBrightnessWriter } = await import(
  '../../entry/src/main/ets/app/ReaderBrightnessWriter.ts'
);
const { ReaderNativeAlertWindow } = await import(
  '../../entry/src/main/ets/ui/platform/ReaderNativeAlertWindow.ts'
);
const { ReaderDocumentPickerActivity } = await import(
  '../../entry/src/main/ets/platform/ReaderDocumentPickerActivity.ts'
);
hooks.deregister();

function installMockAppStorage(): () => void {
  const prev = (globalThis as Record<string, unknown>)['AppStorage'];
  const map = new Map<string, unknown>();
  (globalThis as Record<string, unknown>)['AppStorage'] = {
    get: (k: string) => map.get(k),
    setOrCreate: (k: string, v: unknown) => { map.set(k, v); },
  };
  return () => {
    if (prev === undefined) delete (globalThis as Record<string, unknown>)['AppStorage'];
    else (globalThis as Record<string, unknown>)['AppStorage'] = prev;
  };
}

function emptyRect() {
  return { left: 0, top: 0, width: 0, height: 0 };
}

function makeFakeWindow(options: {
  id: number;
  windowStatus?: number;
  windowRect?: { left: number; top: number; width: number; height: number };
  globalDisplayRect?: { left: number; top: number; width: number; height: number };
  statusTopPx?: number;
  ignoringVisibilityStatusTopPx?: number;
  keyboardMode?: number;
  throwOnSetKeyboard?: () => boolean;
  onSystemBarProps?: (props: Record<string, string>) => Promise<void>;
  onOrientation?: (orientation: number) => Promise<void>;
  brightness?: number;
}) {
  const listeners = new Map<string, Set<(...args: unknown[]) => void>>();
  const chromeWrites: Array<Record<string, string>> = [];
  const orientationWrites: number[] = [];
  const keyboardWrites: number[] = [];
  const brightnessWrites: number[] = [];
  const offEvents: string[] = [];
  const state = {
    windowStatus: options.windowStatus ?? 1,
    windowRect: options.windowRect ?? { left: 0, top: 0, width: 2400, height: 1600 },
    globalDisplayRect: options.globalDisplayRect ?? options.windowRect ?? { left: 0, top: 0, width: 2400, height: 1600 },
    statusTopPx: options.statusTopPx ?? 0,
    ignoringVisibilityStatusTopPx: options.ignoringVisibilityStatusTopPx ?? 0,
    keyboardMode: options.keyboardMode ?? 0,
    brightness: options.brightness ?? 0.4,
  };
  const win = {
    state,
    listeners,
    chromeWrites,
    orientationWrites,
    keyboardWrites,
    brightnessWrites,
    offEvents,
    emit(event: string, payload?: unknown) {
      for (const fn of Array.from(listeners.get(event) ?? [])) fn(payload);
    },
    getWindowProperties() {
      return {
        id: options.id,
        displayId: displayState.displayInfo.id,
        isKeepScreenOn: false,
        brightness: state.brightness,
        windowRect: state.windowRect,
        globalDisplayRect: state.globalDisplayRect,
      };
    },
    getWindowStatus() { return state.windowStatus; },
    getPreferredOrientation() { return 0; },
    async setPreferredOrientation(o: number) {
      orientationWrites.push(o);
      if (options.onOrientation !== undefined) await options.onOrientation(o);
    },
    async setWindowLayoutFullScreen() {},
    async setWindowSystemBarEnable() {},
    async setSpecificSystemBarEnabled() {},
    async setWindowKeepScreenOn() {},
    async setWindowSystemBarProperties(props: Record<string, string>) {
      chromeWrites.push(props);
      if (options.onSystemBarProps !== undefined) await options.onSystemBarProps(props);
    },
    getWindowSystemBarProperties() {
      return chromeWrites.at(-1) ?? {};
    },
    async setWindowBrightness(v: number) {
      brightnessWrites.push(v);
      state.brightness = v;
    },
    getWindowAvoidArea(type: number) {
      if (type === 0) {
        return {
          visible: state.statusTopPx > 0,
          leftRect: emptyRect(),
          topRect: { left: 0, top: 0, width: state.windowRect.width, height: state.statusTopPx },
          rightRect: emptyRect(),
          bottomRect: emptyRect(),
        };
      }
      return { visible: false, leftRect: emptyRect(), topRect: emptyRect(), rightRect: emptyRect(), bottomRect: emptyRect() };
    },
    getWindowAvoidAreaIgnoringVisibility(type: number) {
      if (type === 0) {
        return {
          visible: true,
          leftRect: emptyRect(),
          topRect: { left: 0, top: 0, width: state.windowRect.width, height: state.ignoringVisibilityStatusTopPx },
          rightRect: emptyRect(),
          bottomRect: emptyRect(),
        };
      }
      return { visible: false, leftRect: emptyRect(), topRect: emptyRect(), rightRect: emptyRect(), bottomRect: emptyRect() };
    },
    getUIContext() {
      return {
        getKeyboardAvoidMode: () => state.keyboardMode,
        setKeyboardAvoidMode: (mode: number) => {
          keyboardWrites.push(mode);
          if (options.throwOnSetKeyboard?.() === true) throw new Error('KEYBOARD_MODE_TEMP_UNAVAILABLE');
          state.keyboardMode = mode;
        },
      };
    },
    on(event: string, fn: (...args: unknown[]) => void) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)!.add(fn);
    },
    off(event: string, fn: (...args: unknown[]) => void) {
      offEvents.push(event);
      listeners.get(event)?.delete(fn);
    },
  };
  return win;
}

function emitDisplayEvent(event: string, payload?: unknown) {
  for (const fn of Array.from(displayState.listeners.get(event) ?? [])) fn(payload);
}

async function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`TIMED_OUT:${label}`)), ms);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

test('D4-2a: ReaderWindowCoordinator.destroyWindow enforces windowId and ignores stale/argless destroy', async () => {
  const restore = installMockAppStorage();
  const win2 = makeFakeWindow({ id: 2 });
  try {
    const win1 = makeFakeWindow({ id: 1 });
    await ReaderWindowCoordinator.install(win1 as never);
    assert.equal(ReaderNativeAlertWindow.hasWindow(), true);
    assert.equal(ReaderDocumentPickerActivity.hasWindow(), true);

    await ReaderWindowCoordinator.install(win2 as never);
    const offBefore = win2.offEvents.length;

    // Stale windowId 1 must not tear down window 2.
    (ReaderWindowCoordinator.destroyWindow as (windowId?: number) => void)(1);
    assert.equal(ReaderNativeAlertWindow.hasWindow(), true);
    assert.equal(ReaderDocumentPickerActivity.hasWindow(), true);
    assert.equal(win2.offEvents.length, offBefore);

    // Argless global destroyWindow() must not tear down window 2.
    (ReaderWindowCoordinator.destroyWindow as (windowId?: number) => void)();
    assert.equal(ReaderNativeAlertWindow.hasWindow(), true, 'argless destroyWindow() must not destroy live window 2');
    assert.equal(ReaderDocumentPickerActivity.hasWindow(), true);
    assert.equal(win2.offEvents.length, offBefore);

    // Matching windowId 2 tears down window 2 cleanly.
    (ReaderWindowCoordinator.destroyWindow as (windowId?: number) => void)(2);
    assert.equal(ReaderNativeAlertWindow.hasWindow(), false);
    assert.equal(ReaderDocumentPickerActivity.hasWindow(), false);
    assert.ok(win2.offEvents.includes('windowSizeChange'));
  } finally {
    ReaderWindowCoordinator.detach();
    restore();
  }
});

test('D4-5a: hung Window 1 setWindowSystemBarProperties and windowPolicyTail cannot block Window 2', async () => {
  const restore = installMockAppStorage();
  const win1ChromeGate = Promise.withResolvers<void>();
  const win1PolicyGate = Promise.withResolvers<void>();
  const win1 = makeFakeWindow({
    id: 1,
    onSystemBarProps: () => win1ChromeGate.promise,
    onOrientation: () => win1PolicyGate.promise,
  });
  const win2 = makeFakeWindow({ id: 2 });
  try {
    await ReaderWindowCoordinator.install(win1 as never);
    await drainTasks();
    assert.equal(win1.chromeWrites.length, 1, 'win1 chrome write should be in flight and hung');

    const win1PolicyPromise = ReaderWindowCoordinator.requestReaderWindowPolicy(
      new ReaderWindowPolicy('landscape', false, false, false, false, 'system'),
    );
    await drainTasks();
    assert.equal(win1.orientationWrites.length, 1, 'win1 policy write should be in flight and hung');

    // Installing Window 2 must switch to fresh per-window chromeFlushRunning and windowPolicyTail.
    await ReaderWindowCoordinator.install(win2 as never);
    await drainTasks();
    assert.ok(win2.chromeWrites.length >= 1, 'Window 2 initial chrome write must not be blocked by hung Window 1 flush');

    await withTimeout(
      ReaderWindowCoordinator.requestReaderWindowPolicy(
        new ReaderWindowPolicy('portrait', true, false, false, false, 'system'),
      ),
      300,
      'win2-first-policy',
    );
    assert.deepEqual(win2.orientationWrites, [1], 'Window 2 policy must execute without awaiting hung Window 1 tail');

    // Late resolution of Window 1 promises must not clobber Window 2 chrome/policy state.
    win1ChromeGate.resolve();
    win1PolicyGate.resolve();
    await win1PolicyPromise;
    await drainTasks();

    const win2WritesBefore = win2.chromeWrites.length;
    ReaderWindowCoordinator.requestReaderChrome(
      new ReaderWindowChromeStyle('#FF101010', 'light', '#FFFFFFFF', '', true),
    );
    await drainTasks();
    assert.equal(win2.chromeWrites.length, win2WritesBefore + 1);
    assert.equal(win2.chromeWrites.at(-1)?.statusBarContentColor, '#FFFFFFFF');
  } finally {
    win1ChromeGate.resolve();
    win1PolicyGate.resolve();
    ReaderWindowCoordinator.detach();
    restore();
  }
});

test('D4-5a (late reject): rejected Window 1 chrome/policy promises after Window 2 install stay isolated', async () => {
  const restore = installMockAppStorage();
  const win1ChromeGate = Promise.withResolvers<void>();
  const win1PolicyGate = Promise.withResolvers<void>();
  const win1 = makeFakeWindow({
    id: 1,
    onSystemBarProps: () => win1ChromeGate.promise,
    onOrientation: () => win1PolicyGate.promise,
  });
  const win2 = makeFakeWindow({ id: 2 });
  try {
    await ReaderWindowCoordinator.install(win1 as never);
    await drainTasks();
    const win1PolicyPromise = ReaderWindowCoordinator.requestReaderWindowPolicy(
      new ReaderWindowPolicy('landscape', false, false, false, false, 'system'),
    );
    await drainTasks();

    await ReaderWindowCoordinator.install(win2 as never);
    await drainTasks();
    assert.ok(win2.chromeWrites.length >= 1);

    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => { unhandled.push(reason); };
    process.on('unhandledRejection', onUnhandled);
    try {
      win1ChromeGate.reject(new Error('WIN1_CHROME_LATE_REJECT'));
      win1PolicyGate.reject(new Error('WIN1_POLICY_LATE_REJECT'));
      const win1PolicySettled = await win1PolicyPromise;
      assert.equal(win1PolicySettled, undefined);
      await drainTasks();
      assert.deepEqual(unhandled, [], 'late Window 1 rejections must not leak unhandled rejections');
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }

    const win2WritesBefore = win2.chromeWrites.length;
    ReaderWindowCoordinator.requestReaderChrome(
      new ReaderWindowChromeStyle('#FF202020', 'light', '#FFEEEEEE', '', true),
    );
    await drainTasks();
    assert.equal(win2.chromeWrites.length, win2WritesBefore + 1);
    assert.equal(win2.chromeWrites.at(-1)?.statusBarContentColor, '#FFEEEEEE');

    await withTimeout(
      ReaderWindowCoordinator.requestReaderWindowPolicy(
        new ReaderWindowPolicy('portrait', true, false, false, false, 'system'),
      ),
      300,
      'win2-policy-after-win1-reject',
    );
    assert.deepEqual(win2.orientationWrites, [1]);
  } finally {
    win1ChromeGate.resolve();
    win1PolicyGate.resolve();
    ReaderWindowCoordinator.detach();
    restore();
  }
});

test('D4-5b: translucent sheet over dark-cover detail derives status ink solely from chromeCoordinator stack', async () => {
  const restore = installMockAppStorage();
  const win = makeFakeWindow({ id: 3 });
  try {
    await ReaderWindowCoordinator.install(win as never);
    await drainTasks();
    win.chromeWrites.length = 0;

    let detailAccepted = true;
    const detailLease = ReaderWindowCoordinator.acquireAppOverlayChrome(
      'book-detail:b1',
      {
        underlayColor: '#FF111111',
        tone: 'light',
        contentColor: '#FFECE8E0',
        paperThemeId: '',
        transparentSystemBars: true,
      },
      { owner: 'book-detail', mountId: 'b1', accepts: () => detailAccepted },
    );
    await drainTasks();
    assert.equal(win.chromeWrites.at(-1)?.statusBarContentColor, '#FFECE8E0');

    win.chromeWrites.length = 0;
    const sheetLease = ReaderWindowCoordinator.acquireAppOverlayChrome(
      'bottom-sheet:s1',
      {
        underlayColor: '#99FFFFFF',
        tone: 'dark',
        contentColor: '#FF1D1B18',
        paperThemeId: '',
        transparentSystemBars: true,
      },
      { owner: 'bottom-sheet', mountId: 's1', accepts: () => true },
    );
    await drainTasks();
    assert.equal(win.chromeWrites.length, 1, 'first write on acquiring translucent sheet must already use derived ink');
    assert.equal(win.chromeWrites[0]?.statusBarContentColor, '#FFECE8E0');

    // Invalidate detail without releasing it manually, then prune.
    detailAccepted = false;
    ReaderWindowCoordinator.pruneStaleAppOverlayChrome();
    await drainTasks();
    assert.equal(ReaderWindowCoordinator.isAppOverlayChromeActive(detailLease.token, detailLease.leaseId), false);
    assert.equal(win.chromeWrites.at(-1)?.statusBarContentColor, '#FF1D1B18');

    sheetLease.release();
    detailLease.release();
  } finally {
    ReaderWindowCoordinator.detach();
    restore();
  }
});

test('D4-5c: split-screen and foldDisplayModeChange refresh metrics and invalidate stale statusBarMeasurement', async () => {
  const restore = installMockAppStorage();
  displayState.foldable = true;
  displayState.foldStatus = 1;
  displayState.displayInfo = {
    id: 0,
    width: 2400,
    height: 1600,
    rotation: 0,
    densityPixels: 2,
    scaledDensity: 2,
    x: 0,
    y: 0,
  };
  displayState.listeners.clear();
  const win = makeFakeWindow({
    id: 4,
    windowStatus: 1,
    windowRect: { left: 0, top: 0, width: 2400, height: 1600 },
    globalDisplayRect: { left: 0, top: 0, width: 2400, height: 1600 },
    statusTopPx: 64,
    ignoringVisibilityStatusTopPx: 64,
  });
  try {
    await ReaderWindowCoordinator.install(win as never);
    await drainTasks();
    assert.equal(win.listeners.has('windowStatusChange'), true, 'must listen to windowStatusChange');
    assert.equal(displayState.listeners.has('foldDisplayModeChange'), true, 'must listen to foldDisplayModeChange');
    assert.equal(ReaderWindowCoordinator.metrics().statusBarHeight, 32);

    // Full-screen immersive hide retains the cached 32vp height on the same physical display.
    await ReaderWindowCoordinator.requestReaderWindowPolicy(
      new ReaderWindowPolicy('system', false, true, false, false, 'system'),
    );
    win.state.statusTopPx = 0;
    win.state.ignoringVisibilityStatusTopPx = 0;
    win.state.windowRect = { left: 0, top: 0, width: 2400, height: 1580 };
    win.emit('windowSizeChange', { width: 2400, height: 1580 });
    assert.equal(ReaderWindowCoordinator.metrics().statusBarHeight, 32);

    // Move to lower SPLIT_SCREEN window (portrait aspect ratio on landscape display, same display id/density/rotation).
    win.state.windowStatus = 5;
    win.state.windowRect = { left: 0, top: 0, width: 1000, height: 1400 };
    win.state.globalDisplayRect = { left: 0, top: 200, width: 1000, height: 1400 };
    win.emit('windowStatusChange', 5);
    assert.equal(
      ReaderWindowCoordinator.metrics().statusBarHeight,
      0,
      'split-screen window away from top edge must not replay stale FULL_SCREEN status bar height',
    );

    // Verify foldDisplayModeChange triggers metrics refresh.
    win.state.statusTopPx = 48;
    win.state.ignoringVisibilityStatusTopPx = 48;
    displayState.displayInfo = { ...displayState.displayInfo, width: 1100, height: 2200 };
    emitDisplayEvent('foldDisplayModeChange', 2);
    assert.equal(ReaderWindowCoordinator.metrics().statusBarHeight, 24);

    ReaderWindowCoordinator.detach();
    assert.ok(win.offEvents.includes('windowStatusChange'), 'detach must remove windowStatusChange');
    assert.equal(displayState.listeners.get('foldDisplayModeChange')?.size ?? 0, 0, 'detach must remove foldDisplayModeChange');
  } finally {
    ReaderWindowCoordinator.detach();
    restore();
  }
});

test('D4-5d: ReaderBrightnessSession reclaims owner after writer.reset() on window replacement', async () => {
  const win1Writes: number[] = [];
  const win2Writes: number[] = [];
  let activeWin = 1;
  let win1Brightness = 0.3;
  let win2Brightness = 0.5;
  const writer = new ReaderBrightnessWriter(async () => ({
    getWindowProperties: () => ({ brightness: activeWin === 1 ? win1Brightness : win2Brightness }),
    setWindowBrightness: async (value: number) => {
      if (activeWin === 1) { win1Brightness = value; win1Writes.push(value); }
      else { win2Brightness = value; win2Writes.push(value); }
    },
  }));
  let automatic = false;
  let percent = 50;
  const failures: string[] = [];
  const session = new ReaderBrightnessSession({
    writer: () => writer,
    isMounted: () => true,
    observeSystemBrightness: () => undefined,
    readAutomatic: () => automatic,
    readPercent: () => percent,
    publishAutomatic: (next: boolean) => { automatic = next; },
    publishPercent: (next: number) => { percent = next; },
    publishRevision: () => {},
    reportFailure: (op: string, err: Error) => { failures.push(`${op}:${err.message}`); },
  });

  session.setManual(80);
  await drainTasks();
  assert.deepEqual(win1Writes, [readerBrightnessWindowValue(80)]);

  // Simulate Window 1 -> Window 2 replacement (ReaderWindowCoordinator.detach calls writer.reset()).
  activeWin = 2;
  writer.reset();

  session.setManual(60);
  await drainTasks();
  assert.deepEqual(win2Writes, [readerBrightnessWindowValue(60)], 'session must reclaim brightness owner after reset()');
  assert.deepEqual(failures, []);

  // Cancel after a second writer.reset() must clear stale owner/intent without touching the new window.
  let win3Writes = 0;
  let win3Reads = 0;
  const win3Writer = new ReaderBrightnessWriter(async () => ({
    getWindowProperties: () => { win3Reads += 1; return { brightness: 0.4 }; },
    setWindowBrightness: async () => { win3Writes += 1; },
  }));
  const session2 = new ReaderBrightnessSession({
    writer: () => win3Writer,
    isMounted: () => true,
    observeSystemBrightness: () => undefined,
    readAutomatic: () => true,
    readPercent: () => 50,
    publishAutomatic: () => {},
    publishPercent: () => {},
    publishRevision: () => {},
    reportFailure: (op: string, err: Error) => { failures.push(`${op}:${err.message}`); },
  });
  session2.setManual(70);
  assert.equal(session2.automatic(), false);
  await drainTasks();
  assert.equal(win3Writes, 1);

  win3Writer.reset();
  const writesBeforeCancel = win3Writes;
  const readsBeforeCancel = win3Reads;
  session2.cancel();
  await drainTasks();
  assert.equal((session2 as unknown as { brightnessOwner: number }).brightnessOwner, 0, 'cancel() after reset() must clear stale brightnessOwner');
  assert.equal(session2.automatic(), true, 'cancel() after reset() must clear stale manual intent');
  assert.equal(win3Writes, writesBeforeCancel);
  assert.equal(win3Reads, readsBeforeCancel);
  assert.deepEqual(failures, []);
});

test('D4-5e: failed keyboardAvoidMode restore during detach() preserves baseline for same window without polluting another window', async () => {
  const restore = installMockAppStorage();
  let throwKeyboard = false;
  const win1 = makeFakeWindow({
    id: 10,
    keyboardMode: 0, // OFFSET
    throwOnSetKeyboard: () => throwKeyboard,
  });
  const win2 = makeFakeWindow({
    id: 11,
    keyboardMode: 1, // RESIZE
  });
  try {
    await ReaderWindowCoordinator.install(win1 as never);
    await ReaderWindowCoordinator.requestReaderWindowPolicy(
      new ReaderWindowPolicy('system', false, false, false, false, 'local'),
    );
    assert.equal(win1.state.keyboardMode, 4, 'local avoidance must switch window 1 to KeyboardAvoidMode.NONE');

    // Detach throws while restoring OFFSET (0); baseline must survive for win1.
    throwKeyboard = true;
    ReaderWindowCoordinator.detach();
    assert.equal(win1.state.keyboardMode, 4);

    // Installing a distinct window 2 must NOT inherit win1's retained baseline (0).
    await ReaderWindowCoordinator.install(win2 as never);
    await ReaderWindowCoordinator.requestReaderWindowPolicy(
      new ReaderWindowPolicy('system', false, false, false, false, 'local'),
    );
    assert.equal(win2.state.keyboardMode, 4);
    ReaderWindowCoordinator.detach();
    assert.equal(win2.state.keyboardMode, 1, 'win2 must restore its own baseline RESIZE (1)');

    // Reinstalling win1 (still stuck in NONE) must recover win1's original OFFSET (0) baseline.
    throwKeyboard = false;
    await ReaderWindowCoordinator.install(win1 as never);
    await ReaderWindowCoordinator.requestAppWindowPolicy();
    assert.equal(win1.state.keyboardMode, 0, 'reinstalled win1 must restore preserved OFFSET (0), not NONE (4)');
  } finally {
    ReaderWindowCoordinator.detach();
    restore();
  }
});

test('dual-order A->B teardown keeps surviving window Alert and Picker scopes intact', async () => {
  const restore = installMockAppStorage();
  try {
    const winA = makeFakeWindow({ id: 501 });
    const winB = makeFakeWindow({ id: 502 });

    // Order 1: A -> B, destroy B first -> A survives with its Alert attachment and Picker ticket intact.
    await ReaderWindowCoordinator.install(winA as never);
    const alertA = ReaderNativeAlertWindow.reserve();
    assert.ok(alertA?.isCurrent(), 'Alert reserved on A must be current');
    const pickerTicketA = ReaderDocumentPickerActivity.begin();
    assert.equal(ReaderDocumentPickerActivity.isPending(), true);

    await ReaderWindowCoordinator.install(winB as never);
    const alertB = ReaderNativeAlertWindow.reserve();
    assert.ok(alertB?.isCurrent(), 'Alert reserved on B must be current');
    assert.equal(alertA?.isCurrent(), true, 'Installing B must NOT retire surviving window A Alert scope');

    ReaderWindowCoordinator.destroyWindow(502);
    await drainTasks();
    assert.equal(alertB?.isCurrent(), false, 'Destroyed B Alert must retire');
    assert.equal(alertA?.isCurrent(), true, 'Surviving A Alert must remain current after B dies first');
    assert.equal(ReaderNativeAlertWindow.hasWindow(), true, 'Surviving A Alert window must stay active');
    assert.equal(ReaderDocumentPickerActivity.hasWindow(), true, 'Surviving A Picker window must stay active');
    assert.equal(ReaderDocumentPickerActivity.isPending(), true, 'Surviving A Picker pending ticket must survive B destruction');
    pickerTicketA.finish();
    assert.equal(ReaderDocumentPickerActivity.isPending(), false);

    // Order 2: A -> B, destroy A first -> B survives with its Alert and Picker scopes intact.
    await ReaderWindowCoordinator.install(winB as never);
    const alertB2 = ReaderNativeAlertWindow.reserve();
    const pickerTicketB2 = ReaderDocumentPickerActivity.begin();
    assert.ok(alertB2?.isCurrent());
    assert.equal(ReaderDocumentPickerActivity.isPending(), true);

    ReaderWindowCoordinator.destroyWindow(501);
    await drainTasks();
    assert.equal(alertA?.isCurrent(), false, 'Destroyed A Alert must retire');
    assert.equal(alertB2?.isCurrent(), true, 'Surviving B Alert must remain current after A dies first');
    assert.equal(ReaderNativeAlertWindow.hasWindow(), true);
    assert.equal(ReaderDocumentPickerActivity.hasWindow(), true);
    assert.equal(ReaderDocumentPickerActivity.isPending(), true, 'Surviving B Picker ticket must survive A destruction');
    pickerTicketB2.finish();
    ReaderWindowCoordinator.destroyWindow(502);
  } finally {
    ReaderWindowCoordinator.detach();
    restore();
  }
});
