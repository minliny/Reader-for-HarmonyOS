import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  readerControlCanSeekProgress as realCanSeekProgress,
  readerControlCanStepChapter as realCanStepChapter,
  readerControlHostVisible as realHostVisible,
} from '../../entry/src/main/ets/features/reading/presentation/ReaderControlState.ts';
import { registerStrictHarmonyHooks } from '../helpers/strict-harmony-hooks.ts';

const state: {
  canStepCalls: Array<{ document: unknown; entries: unknown; delta: number }>;
  canSeekCalls: Array<{ document: unknown; entries: unknown }>;
} = {
  canStepCalls: [],
  canSeekCalls: [],
};

globalThis['__portsCanStep'] = (document: unknown, entries: unknown, delta: number): boolean => {
  state.canStepCalls.push({ document, entries, delta });
  return realCanStepChapter(document as never, entries as never, delta);
};
globalThis['__portsCanSeek'] = (document: unknown, entries: unknown): boolean => {
  state.canSeekCalls.push({ document, entries });
  return realCanSeekProgress(document as never, entries as never);
};
globalThis['SliderChangeMode'] = { Begin: 0, Moving: 1, End: 2, Click: 3 };
globalThis['TouchType'] = { Down: 0, Up: 1, Cancel: 2 };
globalThis['Curve'] = { EaseOut: 0, FastOutSlowIn: 1 };

function logicPrefix(source: string, marker: string): string {
  const index = source.indexOf(marker);
  assert.ok(index > 0, `missing logic boundary ${marker}`);
  return source.slice(0, index);
}

function stripEtsDecorators(source: string): string {
  return source.replace(
    /@(?:Observed|Track|State|Prop|Link|Provide|Consume|Watch|StorageLink|StorageProp|Local|Param|Once|Event)\b(?:\([^)\n]*\))?[ \t]*(?:\r?\n)?/g,
    '',
  );
}

globalThis['__portsHostVisible'] = realHostVisible;

const PORTS_STUBS: Record<string, string> = {
  '/ReaderPressMotion': `
    export function readerPressAnimation() { return {}; }
    export function readerPressOpacity() { return 1; }
    export function readerPressPointer() { return -1; }
    export function readerPressScale() { return 1; }
    export function readerPressTarget(_event, _current, key, enabled) { return enabled ? { key } : undefined; }
    export class ReaderPressTarget {}
    export function readerAnimatePress(context, reducedMotion, action) {
      globalThis.__portsPressAnimations.push({ context, reducedMotion });
      action();
    }
    export class ReaderDelayedRowPress {
      constructor(action) { this.action = action; this.lastObserve = undefined; }
      observe(event, key, enabled) {
        this.lastObserve = { event, key, enabled };
        if (enabled) this.action(key);
      }
      cancel() { this.cancelled = true; }
    }
  `,
  '/HarmonyCapabilityPolicy': `
    export function isReaderNativeChromeStyle() { return false; }
  `,
  '/ReaderReadingTopBar': 'export function ReaderReadingTopBar() {}',
  '/ReaderActionAccessibility': 'export class ReaderActionAccessibility {}',
  '/ReaderActionMenuSurface': `
    export class ReaderMenuActionView {
      constructor(action, label, enabled = true, symbol = undefined, accessibilityLabel = label,
        section = '', secondary = '', trailing = '', tone = 'default', showChevron = false, busy = false) {
        this.action = action;
        this.id = action;
        this.label = label;
        this.enabled = enabled;
        this.symbol = symbol;
        this.accessibilityLabel = accessibilityLabel;
        this.section = section;
        this.secondary = secondary;
        this.trailing = trailing;
        this.tone = tone;
        this.showChevron = showChevron;
        this.busy = busy;
      }
    }
  `,
  '/ReaderPressFeedback': 'export class ReaderPressFeedback {}',
  '/ReaderThemeRegistry': 'export function readerAppColor(name, scheme) { return name + "@" + scheme; }',
  '/ReaderAppColors': 'export function readerAppColor(name, scheme) { return name + "@" + scheme; }',
  '/ReaderActionIconResources': `
    export function readerMoreSymbol() { return "more"; }
    export function readerUiSymbol(name) { return "sym:" + name; }
  `,
  '/ReaderUiSymbolCatalog': 'export function readerMorePresentation() { return {}; }',
  '/ReaderSymbolIcon': 'export function ReaderSymbolIcon() {}',
  '/ReaderTypography': `
    export const TYPE_READER_CONTROL_SOURCE_ACTION = { fontFamily: "", fontWeight: 500, fontSizeFp: 13 };
    export const TYPE_READER_CONTROL_CHAPTER_TITLE = { lineHeightFp: 20, fontSizeFp: 16 };
    export const TYPE_READER_CONTROLS_RETAINED_QUICK_ACTION_LABEL = { fontFamily: "", fontWeight: 500, fontSizeFp: 12, lineHeightFp: 16 };
  `,
  '/SourceSwitchSurfaceLifecycle': `
    export function sourceSwitchTriggerFocusId(sourceId, bookId, prefix) {
      return prefix + "-source-" + sourceId + "-" + bookId;
    }
  `,
  '/ReaderSurfaceMaterial': 'export function defaultNavigationPreferences() { return {}; }',
  '/ReaderAccessibilityActions': 'export class ReaderAccessibilityActions { constructor() {} }',
  '/ReaderTouchHaptic': `
    export function triggerReaderHaptic(kind, reducedMotion) {
      globalThis.__portsHaptics.push({ kind, reducedMotion });
    }
  `,
  '/ReaderSurfaceSpecs': `
    export function readerFrostedInnerSurfaceColor(kind, scheme) { return "frosted:" + kind + ":" + scheme; }
    export function readerSurfaceLayerSpec(layer, scheme, mode) {
      return { fill: "fill:" + layer + ":" + scheme + ":" + mode, outline: "outline:" + layer };
    }
  `,
  '/ReaderLayoutInvariantSignals': 'export const READER_LAYOUT_DEBUG_BUILD = false; export const READER_LAYOUT_INPUT_SUBTREE_BLOCKED = "readerLayoutInputSubtreeBlocked";',
  '/ReaderPanelFrame': 'export class ReaderPanelFrame { constructor() {} }',
  '/ReaderPostLayoutFrame': 'export class ReaderPostLayoutFrame { constructor(context, callback) { this.context = context; this.callback = callback; } }',
  '/ReaderTokens': 'export const TOK_BORDER_W = 1;',
  '/ReaderControlState': `
    export function readerControlCanSeekProgress(document, entries) {
      return globalThis.__portsCanSeek(document, entries);
    }
    export function readerControlCanStepChapter(document, entries, delta) {
      return globalThis.__portsCanStep(document, entries, delta);
    }
    export function readerControlHostVisible(session) {
      return globalThis.__portsHostVisible(session);
    }
  `,
  '/ReaderControlSelectionRouting': `
    export function createReaderControlProgressSliderState() { return { previewPercent: -1 }; }
    export function effectiveReaderControlProgressPercent(preview, fallback, percent, min, max) {
      const value = preview >= 0 ? preview : (fallback >= 0 ? fallback : percent);
      return Math.min(max, Math.max(min, value));
    }
    export function reduceReaderControlProgressSlider(slider, value, _mode, min, max) {
      const clamped = Math.min(max, Math.max(min, value));
      return { state: { ...slider, previewPercent: clamped }, inputActivity: true, commitPercent: clamped };
    }
  `,
};

registerStrictHarmonyHooks({
  specifiers: {
    '@ohos.curves':
      'export default { cubicBezierCurve: () => ({ interpolate: (p) => p }), initCurve: () => ({ interpolate: (p) => p }), springMotion: () => ({}), responsiveSpringMotion: () => ({}) };',
  },
  suffixes: PORTS_STUBS,
  load(url) {
    const parsed = new URL(url);
    if (parsed.protocol !== 'file:') return undefined;
    const pathname = parsed.pathname;
    const isTopBar = pathname.endsWith('/ReaderControlTopBar.ets');
    const isQuickHome = pathname.endsWith('/ReaderControlQuickHome.ets');
    if (!isTopBar && !isQuickHome) return undefined;
    const raw = readFileSync(fileURLToPath(parsed), 'utf8');
    const logic = isTopBar
      ? logicPrefix(raw, '\nexport interface ReaderControlTopBarSlot')
      : logicPrefix(raw, '\ninterface ReaderQuickHomeProps');
    return {
      format: 'module',
      source: stripTypeScriptTypes(stripEtsDecorators(logic), { mode: 'strip', sourceUrl: parsed.href }),
      shortCircuit: true,
    };
  },
});

globalThis['__portsPressAnimations'] = [];
globalThis['__portsHaptics'] = [];

const { ReaderControlTopBarOwner, ReaderControlTopBarPaint } = await import(
  '../../entry/src/main/ets/features/reading/ui/ReaderControlTopBar.ets'
);
const { ReaderControlQuickHomeOwner, ReaderControlQuickHomePaint } = await import(
  '../../entry/src/main/ets/features/reading/ui/ReaderControlQuickHome.ets'
);

function topBarHarness(overrides: Record<string, unknown> = {}) {
  const paint = new ReaderControlTopBarPaint();
  const geometry = {
    reduceMotion: false,
    inputEnabled: true,
    obscured: false,
    temporary: { layer: '', dismissRevision: 0, retireRevision: 0 },
    layout: { topBarVisible: true, topBarHeight: 54, topBarWidth: 300, viewportWidth: 390, topBarTop: 0 },
  };
  const document = {
    bookTitle: '书名',
    chapterTitle: '  第一章  ',
    source: { id: 'online', bookId: 'book-1', name: '在线源' },
    allowChapterRefresh: false,
    inBookshelf: true,
    chapterIndex: 1,
    download: { chapterEnabled: false, bookEnabled: false, bookActive: false },
    recovery: { available: false, identity: '' },
  };
  const calls = {
    intents: [] as Array<Record<string, unknown>>,
    sync: 0,
    refresh: 0,
    report: 0,
    focus: [] as string[],
    leading: 0,
    trailing: 0,
  };
  const mutable = {
    mounted: true,
    presented: true,
    animating: false,
    shortHomeContentInput: true,
    scope: 'scope-a',
    contentWidth: 321,
    inputCurrent: undefined as boolean | undefined,
  };
  const view = {
    paint: () => paint,
    geometry: () => geometry,
    document: () => document,
    contentWidth: () => mutable.contentWidth,
    runtimeMounted: () => mutable.mounted,
    scheme: () => 'day',
    buildLeading: () => { calls.leading += 1; },
    buildTrailing: () => { calls.trailing += 1; },
    uiContext: () => ({
      getFocusController: () => ({ requestFocus: (id: string) => { calls.focus.push(id); } }),
    }),
    popupMaterial: () => ({}),
    directSheetVisible: () => false,
    shortHomeContentInput: () => mutable.shortHomeContentInput,
    currentOwnerScope: () => mutable.scope,
    topBarTranslateY: () => 12,
    topBarOpacity: () => 0.75,
    topBarPresented: () => mutable.presented,
    topBarAnimating: () => mutable.animating,
    guardAction: (action: () => void) => action,
    onIntent: (intent: Record<string, unknown>) => {
      if (intent.kind === 'inputCurrent') return mutable.inputCurrent;
      calls.intents.push(intent);
      return undefined;
    },
    syncProgressInput: () => { calls.sync += 1; },
    refreshDockPlacement: () => { calls.refresh += 1; },
    reportBackdropRegions: () => { calls.report += 1; },
    ...overrides,
  };
  const owner = new ReaderControlTopBarOwner(view);
  return { owner, view, paint, geometry, document, calls, mutable };
}

function quickHomeHarness(overrides: {
  geometry?: Record<string, unknown>;
  reading?: Record<string, unknown>;
  input?: Record<string, unknown>;
  effects?: Record<string, unknown>;
} = {}) {
  const paint = new ReaderControlQuickHomePaint();
  const geometry = {
    topBarVisible: () => true,
    brightnessFrame: () => ({ height: 180, opacity: 1 }),
    scheme: () => 'day',
    reducedMotion: () => false,
    fontScale: () => 1,
    frosted: () => false,
    ...overrides.geometry,
  };
  const document = {
    progressPercent: 42,
    chapterIndex: 1,
    readableChapterPosition: 1,
    totalChapters: 3,
  };
  const entries = Object.freeze([
    Object.freeze({ index: 0, navigable: true }),
    Object.freeze({ index: 1, navigable: false }),
    Object.freeze({ index: 2, navigable: true }),
  ]);
  const brightness = { percent: 60, automatic: false };
  const reading = {
    document: () => document,
    directoryEntries: () => entries,
    brightness: () => brightness,
    ...overrides.reading,
  };
  const mutable = {
    mounted: true,
    canUseContent: true,
    menuVisible: false,
    temporaryLayer: '',
    openRevision: 1,
    lifecycle: 1,
    runtimeTicket: 1,
    pressed: '',
    location: { level: 'home', module: 'directory', directoryTab: 'directory', form: 'quick' },
    guardCurrent: true,
  };
  const input = {
    openRevision: () => mutable.openRevision,
    lifecycle: () => mutable.lifecycle,
    runtimeTicket: () => mutable.runtimeTicket,
    temporaryLayer: () => mutable.temporaryLayer,
    mounted: () => mutable.mounted,
    canUseContent: () => mutable.canUseContent,
    menuVisible: () => mutable.menuVisible,
    pressed: () => mutable.pressed,
    location: () => mutable.location,
    ...overrides.input,
  };
  const calls = {
    intents: [] as Array<Record<string, unknown>>,
    placement: 0,
    directory: 0,
    search: 0,
    animate: [] as unknown[],
    postFrame: [] as unknown[],
  };
  const effects = {
    uiContext: () => ({
      animateTo: (param: unknown, action?: () => void) => {
        calls.animate.push(param);
        if (action) action();
      },
      postFrameCallback: (frame: unknown) => { calls.postFrame.push(frame); },
    }),
    observePress: () => {},
    captureAction: () => () => mutable.guardCurrent,
    placementChanged: () => { calls.placement += 1; },
    navigateDirectory: () => { calls.directory += 1; },
    navigateSearch: () => { calls.search += 1; },
    intent: (intent: Record<string, unknown>) => { calls.intents.push(intent); return undefined; },
    ...overrides.effects,
  };
  const owner = new ReaderControlQuickHomeOwner({
    paint: () => paint,
    geometry,
    reading,
    input,
    effects,
  });
  return { owner, paint, geometry, reading, input, mutable, calls, document, entries, brightness };
}

test('TopBar owner drives the More menu through the narrowed view with latest presentationId and stale callback isolation', () => {
  const { owner, paint, document, calls, mutable, geometry } = topBarHarness();

  assert.equal(owner.contentWidth(), 321);
  assert.equal(owner.layout().topBarWidth, 300);
  assert.equal(owner.isLocalBook(), false);
  assert.equal(owner.topBarChapterTitle(), '第一章');
  assert.equal(owner.topBarSourceLabel(), '在线源');
  assert.equal(owner.sourceFocusId(false), 'reader-control-source-online-book-1');
  assert.equal(owner.sourceFocusId(true), 'reader-control-short-source-online-book-1');
  assert.equal(owner.sourceActionHeight(), 44);
  assert.equal(owner.topBarInputEnabled(), true);
  assert.equal(owner.shortWindowActionInput(), false);
  assert.equal(owner.topBarTranslateY(), 12);
  assert.equal(owner.topBarOpacity(), 0.75);

  owner.toggleMoreMenu();
  assert.equal(paint.visible, true);
  assert.equal(paint.presentationId, 'reader-control-more:1');
  assert.equal(calls.sync, 1);
  assert.equal(calls.refresh, 1);
  assert.deepEqual(calls.intents.at(-1), { kind: 'temporaryLayerChange', active: true, layer: 'moreMenu' });

  owner.requestCloseMoreSheet('reader-control-more:0');
  assert.equal(paint.visible, true);
  owner.performMoreAction('info', 'reader-control-more:0');
  assert.equal(calls.intents.length, 1);
  owner.finishMoreSheet('reader-control-more:0');
  assert.equal(paint.presentationId, 'reader-control-more:1');

  owner.requestCloseMoreSheet('reader-control-more:1');
  assert.equal(paint.visible, false);
  assert.equal(paint.presentationId, 'reader-control-more:1');
  owner.finishMoreSheet('reader-control-more:1');
  assert.equal(paint.presentationId, '');
  assert.deepEqual(calls.intents.at(-1), { kind: 'temporaryLayerChange', active: false, layer: 'moreMenu' });
  assert.equal(calls.sync, 2);
  assert.equal(calls.refresh, 2);
  assert.equal(calls.focus.at(-1), 'reader-control-more');

  owner.toggleMoreMenu();
  assert.equal(paint.visible, true);
  assert.equal(paint.presentationId, 'reader-control-more:2');
  owner.finishMoreSheet('reader-control-more:1');
  assert.equal(paint.visible, true);
  assert.equal(paint.presentationId, 'reader-control-more:2');

  owner.performMoreAction('refresh', 'reader-control-more:2');
  assert.equal(paint.visible, true);
  document.allowChapterRefresh = true;
  owner.performMoreAction('refresh', 'reader-control-more:2');
  assert.equal(paint.visible, false);
  const intentsBeforeFinish = calls.intents.length;
  owner.finishMoreSheet('reader-control-more:2');
  assert.deepEqual(calls.intents.at(-1), { kind: 'refreshChapter' });
  assert.equal(calls.intents.length, intentsBeforeFinish + 2);
  assert.equal(calls.focus.length, 1);

  document.download.chapterEnabled = true;
  document.download.bookEnabled = true;
  document.download.bookActive = true;
  document.recovery = { available: true, identity: 'recovery-a' };
  document.allowChapterRefresh = false;
  owner.toggleMoreMenu();
  const menuId = paint.presentationId;
  const actions = owner.readerMoreActions().map((action: Record<string, unknown>) => ({
    action: action.action, label: action.label, enabled: action.enabled,
    symbol: action.symbol, accessibilityLabel: action.accessibilityLabel,
    section: action.section, secondary: action.secondary, trailing: action.trailing,
    tone: action.tone, showChevron: action.showChevron,
  }));
  assert.deepEqual(actions, [
    { action: 'info', label: '书籍信息', enabled: true, symbol: 'sym:info', accessibilityLabel: '书籍信息',
      section: '', secondary: '', trailing: '', tone: 'default', showChevron: true },
    { action: 'group', label: '编辑书籍分组', enabled: true, symbol: 'sym:folder', accessibilityLabel: '编辑书籍分组',
      section: '', secondary: '', trailing: '', tone: 'default', showChevron: true },
    { action: 'refresh', label: '刷新本章', enabled: false, symbol: 'sym:refresh', accessibilityLabel: '刷新本章',
      section: '', secondary: '', trailing: '当前暂不可刷新', tone: 'default', showChevron: false },
    { action: 'downloadChapter', label: '下载本章', enabled: true, symbol: 'sym:download', accessibilityLabel: '下载本章',
      section: '', secondary: '', trailing: '', tone: 'default', showChevron: false },
    { action: 'download', label: '正在下载章节…', enabled: true, symbol: 'sym:storage', accessibilityLabel: '正在下载章节…',
      section: '', secondary: '', trailing: '正在下载', tone: 'default', showChevron: false },
    { action: 'downloads', label: '下载管理', enabled: true, symbol: 'sym:more', accessibilityLabel: '下载管理',
      section: '', secondary: '', trailing: '', tone: 'default', showChevron: true },
    { action: 'shelf', label: '移出书架', enabled: true, symbol: 'sym:trash', accessibilityLabel: '移出书架',
      section: '', secondary: '', trailing: '', tone: 'danger', showChevron: true },
    { action: 'recovery', label: '待处理事项', enabled: true, symbol: 'sym:refresh', accessibilityLabel: '待处理事项',
      section: '', secondary: '', trailing: '', tone: 'default', showChevron: true },
  ]);
  // Counterexamples: off-shelf book, local book, unopened chapter and disabled download.
  document.inBookshelf = false;
  const offShelf = owner.readerMoreActions();
  assert.deepEqual({ action: offShelf[1].action, label: offShelf[1].label, enabled: offShelf[1].enabled,
    trailing: offShelf[1].trailing, tone: offShelf[1].tone }, {
    action: 'group', label: '编辑书籍分组', enabled: false, trailing: '加入书架后可分组', tone: 'default',
  });
  assert.deepEqual({ action: offShelf[6].action, label: offShelf[6].label, enabled: offShelf[6].enabled,
    symbol: offShelf[6].symbol, tone: offShelf[6].tone, showChevron: offShelf[6].showChevron }, {
    action: 'shelf', label: '加入书架', enabled: true, symbol: 'sym:import', tone: 'default', showChevron: false,
  });
  document.chapterIndex = -1;
  document.download.chapterEnabled = false;
  const unavailable = owner.readerMoreActions();
  assert.deepEqual({ action: unavailable[3].action, enabled: unavailable[3].enabled, trailing: unavailable[3].trailing },
    { action: 'downloadChapter', enabled: false, trailing: '章节尚未打开' });
  document.chapterIndex = 1;
  document.download.chapterEnabled = true;
  document.source = { id: 'local', bookId: 'local-1', name: '' };
  const localActions = owner.readerMoreActions();
  assert.deepEqual({ enabled: localActions[3].enabled, trailing: localActions[3].trailing },
    { enabled: false, trailing: '本地书籍无需下载' });
  assert.deepEqual({ enabled: localActions[4].enabled, trailing: localActions[4].trailing },
    { enabled: true, trailing: '本地书籍无需下载' });
  document.source = { id: 'online', bookId: 'book-1', name: '在线源' };
  document.inBookshelf = true;

  // Stale recovery identity still closes the sheet but suppresses the intent.
  document.recovery.identity = 'recovery-b';
  const beforeRecovery = calls.intents.length;
  owner.performMoreAction('recovery', menuId);
  assert.equal(paint.visible, false);
  assert.equal(calls.intents.length, beforeRecovery);
  owner.finishMoreSheet(menuId);
  assert.equal(paint.presentationId, '');
  assert.equal(calls.intents.some((intent) => intent.kind === 'openRecovery'), false);
  document.recovery.identity = 'recovery-a';

  // Stale owner scope rejects admission and a queued action from a retired scope.
  owner.toggleMoreMenu();
  const scopedId = paint.presentationId;
  mutable.scope = 'scope-b';
  const beforeScopeMismatch = calls.intents.length;
  owner.performMoreAction('download', scopedId);
  assert.equal(calls.intents.length, beforeScopeMismatch);
  assert.equal(paint.visible, true);
  mutable.scope = 'scope-a';
  owner.performMoreAction('download', scopedId);
  assert.equal(paint.visible, false);
  mutable.scope = 'scope-b';
  owner.finishMoreSheet(scopedId);
  assert.equal(paint.presentationId, '');
  assert.equal(calls.intents.some((intent) => intent.kind === 'downloadBook'), false);

  // Each restored More action crosses both layers with its own payload.
  mutable.scope = 'scope-a';
  const runMore = (action: string): void => {
    owner.toggleMoreMenu();
    const id = paint.presentationId;
    owner.performMoreAction(action, id);
    assert.equal(paint.visible, false);
    owner.finishMoreSheet(id);
    assert.equal(paint.presentationId, '');
  };
  runMore('group');
  assert.deepEqual(calls.intents.at(-1), { kind: 'openGroup', focusId: 'reader-control-more' });
  runMore('downloadChapter');
  assert.deepEqual(calls.intents.at(-1), { kind: 'downloadChapter', chapterIndex: 1 });
  runMore('downloads');
  assert.deepEqual(calls.intents.at(-1), { kind: 'openDownloads' });
  runMore('shelf');
  assert.deepEqual(calls.intents.at(-1), { kind: 'toggleShelf' });
  runMore('recovery');
  assert.deepEqual(calls.intents.at(-1), { kind: 'openRecovery', identity: 'recovery-a' });

  // Group stays disabled for an off-shelf book even when the menu is open.
  document.inBookshelf = false;
  owner.toggleMoreMenu();
  const offShelfId = paint.presentationId;
  owner.performMoreAction('group', offShelfId);
  assert.equal(paint.visible, true);
  owner.requestCloseMoreSheet(offShelfId);
  owner.finishMoreSheet(offShelfId);
  document.inBookshelf = true;

  owner.measureTopBar({ globalPosition: { x: 10, y: 20 }, width: 300, height: 54 });
  assert.deepEqual(owner.topBarRect(), { x: 10, y: 20, width: 300, height: 54 });
  assert.equal(calls.report, 1);
  geometry.layout.topBarVisible = false;
  owner.measureTopBar({ globalPosition: { x: 10, y: 20 }, width: 300, height: 54 });
  assert.deepEqual(owner.topBarRect(), { x: 0, y: 0, width: 0, height: 0 });
  assert.equal(owner.shortWindowActionInput(), true);
  assert.equal(owner.topBarInputEnabled(), false);
  owner.observePress({ type: 'down' } as never, 'short-more', true);
  assert.equal(paint.pressedKey, 'short-more');
  owner.clearPress();
  assert.equal(paint.pressedKey, '');

  mutable.presented = false;
  geometry.layout.topBarVisible = true;
  assert.equal(owner.topBarInputEnabled(), false);
  owner.toggleMoreMenu();
  assert.equal(paint.visible, false);
  mutable.presented = true;
  owner.toggleMoreMenu();
  assert.equal(paint.visible, true);

  document.source = { id: 'local', bookId: 'local-1', name: '' };
  assert.equal(owner.isLocalBook(), true);
  assert.equal(owner.topBarSourceLabel(), '本地书籍');
  document.source = { id: 'online', bookId: 'book-1', name: 'online' };
  assert.equal(owner.topBarSourceLabel(), '在线书源');

  owner.recoveryIdentityChanged();
  assert.equal(paint.visible, false);
  assert.equal(owner.menuVisible(), true);
  owner.dismissMoreMenu(999);
  assert.equal(owner.menuVisible(), true);
});

test('legacy TopBar view shape with full facts, frame, visual session and blur flag cannot drive the real owner', () => {
  const paint = new ReaderControlTopBarPaint();
  const legacyView = {
    paint: () => paint,
    facts: () => ({ geometry: {}, document: {}, preferences: {}, playback: {}, launch: {} }),
    layout: () => ({ topBarVisible: true }),
    frame: () => ({ content: { width: 300 }, brightness: { height: 180, opacity: 1 } }),
    visualSession: () => ({ epoch: 1 }),
    runtimeMounted: () => true,
    scheme: () => 'day',
    buildLeading: () => {},
    buildTrailing: () => {},
    uiContext: () => ({}),
    popupMaterial: () => ({}),
    directSheetVisible: () => false,
    shortHomeContentInput: () => true,
    currentOwnerScope: () => 'scope-a',
    topBarTranslateY: () => 0,
    topBarOpacity: () => 1,
    topBarPresented: () => true,
    topBarAnimating: () => false,
    topBarBlurEnabled: () => true,
    guardAction: (action: () => void) => action,
    onIntent: () => undefined,
    syncProgressInput: () => {},
    refreshDockPlacement: () => {},
    reportBackdropRegions: () => {},
  };
  const owner = new ReaderControlTopBarOwner(legacyView);
  assert.throws(() => owner.toggleMoreMenu(), TypeError);
  assert.equal(paint.visible, false);
});

test('QuickHome consumes narrowed document, directory entries and brightness frame through real chapter/progress decisions', () => {
  state.canStepCalls.length = 0;
  state.canSeekCalls.length = 0;
  const { owner, document, entries, brightness, paint, mutable, calls, geometry } = quickHomeHarness();

  assert.equal(owner.canSeekProgress(), true);
  assert.equal(state.canSeekCalls.length, 1);
  assert.equal(state.canSeekCalls[0].document, document);
  assert.equal(state.canSeekCalls[0].entries, entries);
  assert.equal(owner.canStepChapter(-1), true);
  assert.equal(owner.canStepChapter(1), true);
  assert.equal(owner.canStepChapter(2), false);
  assert.equal(owner.canStepChapter(0), false);
  assert.equal(owner.canStepChapter(0.5), false);
  assert.equal(state.canStepCalls.length, 5);
  assert.equal(state.canStepCalls[0].document, document);
  assert.equal(state.canStepCalls[0].entries, entries);
  assert.deepEqual(entries, [
    { index: 0, navigable: true },
    { index: 1, navigable: false },
    { index: 2, navigable: true },
  ]);

  document.totalChapters = 0;
  document.readableChapterPosition = -1;
  document.chapterIndex = 0;
  assert.equal(owner.canSeekProgress(), true);
  assert.equal(owner.canStepChapter(1), true);
  document.chapterIndex = 1;
  assert.equal(owner.canStepChapter(1), true);
  document.chapterIndex = 2;
  assert.equal(owner.canStepChapter(1), false);

  document.progressPercent = 42;
  assert.equal(owner.effectiveProgressPercent(), 42);
  paint.progressPreviewPercent = 77;
  assert.equal(owner.effectiveProgressPercent(), 77);
  paint.progressPreviewPercent = -1;

  assert.equal(owner.brightnessContentHeight(), 180);
  assert.equal(owner.brightnessTrackHeight(), 98);
  geometry.brightnessFrame = () => ({ height: 140, opacity: 1 });
  assert.equal(owner.brightnessContentHeight(), 140);
  geometry.brightnessFrame = () => ({ height: -5, opacity: 0 });
  assert.equal(owner.brightnessContentHeight(), 0);
  assert.equal(owner.brightnessInputEnabled(), false);
  geometry.brightnessFrame = () => ({ height: 180, opacity: 1 });
  assert.equal(owner.brightnessInputEnabled(), true);

  brightness.percent = 60;
  brightness.automatic = false;
  assert.equal(owner.effectiveBrightnessPercent(), 60);
  assert.equal(owner.brightnessAutoInkColor(), 'TOK_READ_INK@day');
  brightness.automatic = true;
  assert.equal(owner.brightnessAutoInkColor(), 'TOK_READ_PRIMARY@day');
  assert.equal(owner.brightnessAutoSurfaceColor(), 'TOK_READ_CIRCLE@day');
  assert.equal(owner.brightnessAutoBorderColor(), 'TOK_READ_PRIMARY@day');

  paint.brightnessPreviewPercent = 88;
  assert.equal(owner.effectiveBrightnessPercent(), 88);
  paint.brightnessPreviewPercent = -1;
  brightness.automatic = false;
  owner.toggleAutomaticBrightness();
  assert.deepEqual(calls.intents.at(-1), { kind: 'brightnessAuto' });
  assert.ok(calls.animate.length >= 1);
  assert.equal(calls.postFrame.length, 1);
  brightness.automatic = true;

  const minHeight = owner.homeContentMinimumHeight();
  assert.equal(minHeight, 194);
  geometry.topBarVisible = () => false;
  // Hidden top bar adds the 44vp short-action + 10vp gap allowance while the chapter card keeps its 108vp floor (194 -> 248).
  assert.equal(owner.homeContentMinimumHeight(), minHeight + 54);
  geometry.topBarVisible = () => true;

  assert.equal(owner.menuOccludesActions(), false);
  mutable.menuVisible = true;
  assert.equal(owner.menuOccludesActions(), true);
  assert.equal(owner.brightnessInputEnabled(), false);
  mutable.menuVisible = false;
  mutable.temporaryLayer = 'moreMenu';
  assert.equal(owner.menuOccludesActions(), true);
  assert.equal(owner.progressInputEnabled(), false);
  assert.equal(owner.progressInputEnabled(true), true);
  mutable.temporaryLayer = '';
  assert.equal(owner.progressInputEnabled(), true);
  mutable.location = { level: 'secondary', module: 'directory', directoryTab: 'directory', form: 'full' };
  assert.equal(owner.progressInputEnabled(), false);
  mutable.location = { level: 'home', module: 'directory', directoryTab: 'directory', form: 'quick' };
  assert.equal(owner.progressInputEnabled(), true);

  mutable.guardCurrent = false;
  let guardedRuns = 0;
  owner.guardedAction(() => { guardedRuns += 1; })();
  assert.equal(guardedRuns, 0);
  mutable.guardCurrent = true;
  owner.guardedAction(() => { guardedRuns += 1; })();
  assert.equal(guardedRuns, 1);

  owner.activateQuickAction('directory');
  owner.activateQuickAction('search');
  owner.activateQuickAction('replace');
  assert.equal(calls.directory, 1);
  assert.equal(calls.search, 1);
  assert.deepEqual(calls.intents.slice(-2), [{ kind: 'inputActivity' }, { kind: 'openReplace' }]);

  paint.progressInputRevision = 5;
  paint.progressPreviewPercent = 50;
  paint.brightnessAutoPressed = true;
  mutable.menuVisible = true;
  const revision = paint.progressInputRevision;
  owner.syncProgressInput();
  assert.equal(paint.progressInputRevision, revision + 1);
  assert.equal(paint.progressPreviewPercent, -1);
  assert.equal(paint.brightnessAutoPressed, false);
  const afterFirstSync = paint.progressInputRevision;
  owner.syncProgressInput();
  assert.equal(paint.progressInputRevision, afterFirstSync);
  mutable.menuVisible = false;
  owner.syncProgressInput();
  assert.equal(paint.progressInputRevision, afterFirstSync + 1);
  const afterResumeSync = paint.progressInputRevision;

  mutable.mounted = false;
  assert.equal(owner.progressInputEnabled(), false);
  assert.equal(owner.brightnessInputEnabled(), false);
  owner.syncProgressInput();
  assert.equal(paint.progressInputRevision, afterResumeSync + 1);
  const afterPauseSync = paint.progressInputRevision;
  mutable.mounted = true;
  assert.equal(owner.progressInputEnabled(), true);
  assert.equal(owner.brightnessInputEnabled(), true);
  owner.syncProgressInput();
  assert.equal(paint.progressInputRevision, afterPauseSync + 1);
  const afterResumed = paint.progressInputRevision;
  mutable.runtimeTicket = 2;
  owner.syncProgressInput();
  assert.equal(paint.progressInputRevision, afterResumed + 1);
});

test('QuickHome brightness rejects input when the retained rail is effectively invisible', () => {
  const { owner, geometry, calls, mutable } = quickHomeHarness();
  for (const opacity of [0, 0.005, 0.01]) {
    geometry.brightnessFrame = () => ({ height: 180, opacity });
    assert.equal(owner.brightnessInputEnabled(), false, `rail opacity ${opacity}`);
    owner.toggleAutomaticBrightness();
  }
  assert.deepEqual(calls.intents, []);

  geometry.brightnessFrame = () => ({ height: 180, opacity: 1 });
  mutable.location = { level: 'secondary', module: 'autoPage', directoryTab: 'directory', form: 'quick' };
  assert.equal(owner.brightnessInputEnabled(), false);
  owner.toggleAutomaticBrightness();
  assert.deepEqual(calls.intents, []);

  mutable.location = { level: 'home', module: 'directory', directoryTab: 'directory', form: 'quick' };
  assert.equal(owner.brightnessInputEnabled(), true);
  owner.toggleAutomaticBrightness();
  assert.deepEqual(calls.intents, [{ kind: 'brightnessAuto' }]);
});

test('QuickHome gates native seek and quick actions while the reading menu covers the home controls', () => {
  const { owner, mutable, calls } = quickHomeHarness();
  assert.equal(owner.canSeekProgress(), true);

  mutable.menuVisible = true;
  assert.equal(owner.canSeekProgress(), false);
  assert.equal(owner.progressSeekAvailable(), true);
  owner.activateQuickAction('directory');
  owner.activateQuickAction('search');
  owner.activateQuickAction('replace');
  assert.equal(calls.directory, 0);
  assert.equal(calls.search, 0);
  assert.deepEqual(calls.intents, []);

  mutable.menuVisible = false;
  mutable.temporaryLayer = 'moreMenu';
  assert.equal(owner.canSeekProgress(), false);
  assert.equal(owner.progressSeekAvailable(), true);
  mutable.temporaryLayer = '';
  assert.equal(owner.canSeekProgress(), true);
  owner.activateQuickAction('directory');
  assert.equal(calls.directory, 1);
});

test('legacy QuickHome environment with full layout/frame and mutable directory entries cannot drive the real owner', () => {
  const paint = new ReaderControlQuickHomePaint();
  const legacyEnvironment = {
    paint: () => paint,
    geometry: {
      layout: () => ({ topBarVisible: true }),
      frame: () => ({ brightness: { height: 180, opacity: 1 } }),
      scheme: () => 'day',
      reducedMotion: () => true,
      fontScale: () => 1,
      frosted: () => false,
    },
    reading: {
      document: () => ({ progressPercent: 42, chapterIndex: 1, readableChapterPosition: 1, totalChapters: 3 }),
      directoryEntries: () => [{ index: 0, navigable: true, title: '一', downloadState: 'cached' }],
      brightness: () => ({ percent: 60, automatic: false, revision: 2 }),
    },
    input: {
      openRevision: () => 1,
      lifecycle: () => 1,
      runtimeTicket: () => 1,
      temporaryLayer: () => '',
      mounted: () => true,
      canUseContent: () => true,
      menuVisible: () => false,
      pressed: () => '',
      location: () => ({ level: 'home', module: 'directory', directoryTab: 'directory', form: 'quick' }),
    },
    effects: {
      uiContext: () => ({}),
      observePress: () => {},
      captureAction: () => () => true,
      placementChanged: () => {},
      navigateDirectory: () => {},
      navigateSearch: () => {},
      intent: () => undefined,
    },
  };
  const owner = new ReaderControlQuickHomeOwner(legacyEnvironment);
  assert.throws(() => owner.homeContentMinimumHeight(), TypeError);
  assert.throws(() => owner.brightnessInputEnabled(), TypeError);
});
