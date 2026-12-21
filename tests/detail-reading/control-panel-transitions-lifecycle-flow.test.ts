import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  READING_COMMON_SPECIFIERS,
  STRICT_ARKUI_FRAME_CALLBACK_STUB,
  STRICT_ARKUI_WINDOW_METRICS_STUB,
  STRICT_BASIC_SERVICES_DEVICE_STUB,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

// Only the view declarations use ArkUI's trailing-closure syntax. Leave the
// typed lifecycle methods, their imports, and the transition owners executable.
function hostLogic(source: string): string {
  if (!source.includes('export struct ')) {
    return source.split(/^@\w+\r?\n(?=(?:export )?function )/m, 1)[0];
  }
  return source
    .replace(/^  (?:@\w+\r?\n  (?:private )?\w+\([^\r\n)]*\)|build\(\)) \{(?:[^\r\n]*\}|\r?\n[\s\S]*?^  \})\r?$/gm, '')
    .replace(/\bimport\s+lazy\s+/g, 'import ')
    .replace(/@Component\s+export\s+struct\s+(\w+)/g, 'export class $1')
    .replace(/^([ \t]*)(?:@\w+(?:\([^)\n]*\))?[ \t]*)+/gm, '$1');
}

const CONTROL_PANEL_SURFACE_STUB = `
export class ReaderControlPanelMotionPaint {
  constructor() {
    this.directSheetClosing = false;
    this.visualVisibilityProgress = 0;
    this.visualHeldPointerId = -1;
    this.directSheetScrimOpacity = 0;
    this.topBarOpacity = 0;
    this.dockOpacity = 0;
  }
}
export class ReaderControlPanelRuntimeHost {
  constructor(env) {
    this.env = env;
    this.retireTemporaryInputCalls = 0;
    this.mountCalls = 0;
    this.unmountCalls = 0;
    this.sessionChangedCalls = 0;
    this.layoutGeometry = {
      directSheetVisible: () => false,
      directSheetBottom: () => 0,
      directSheetLayoutFrame: () => ({ content: { width: 0, height: 0 }, progress: 1 }),
      baseLayoutFrame: () => ({ content: { width: 0, height: 0 }, shell: {}, header: {}, navigation: { opacity: 1 }, progress: 1 }),
      baseContentEditingHeight: () => 0,
      directSheetContentEditingHeight: () => 0,
    };
  }
  onControlSessionChanged() { this.sessionChangedCalls += 1; }
  mount() { this.mountCalls += 1; }
  unmount() { this.unmountCalls += 1; }
  mounted() { return true; }
  mountGeneration() { return 1; }
  contentInputEnabled() { return true; }
  contentLocation() { return { level: 'home', module: 'directory', directoryTab: 'directory', form: 'quick' }; }
  baseContentLocation() { return { level: 'home', module: 'directory', directoryTab: 'directory', form: 'quick' }; }
  secondaryModuleInputEnabled() { return true; }
  retireTemporaryInput() { this.retireTemporaryInputCalls += 1; }
  refreshDockPlacement() {}
  onLaunchSampleChanged() {}
  onRuntimeEnabledChanged() {}
  onLayoutChanged() {}
  reportBackdropRegions() {}
  onEditingWindowChanged() {}
  visualState() { return { epoch: 1 }; }
  hasCurrentModalInput() { return false; }
  navigationInputEnabled() { return true; }
  controlActionInputEnabled() { return true; }
  controlActionHandler(action) { return action; }
  controlCallbackGuard() { return () => true; }
  controlActionScope() { return 'scope'; }
  collapseControl() {}
  requestPage() {}
  promoteSearch() {}
  requestDirectoryTab() {}
  expandReplace() {}
  setAppearanceFontReorderActivity() {}
  moduleTemporaryLayerHandler() { return () => {}; }
  editingVisibility() { return {}; }
  panelAreaChanged() {}
  onLaunchSourceVisible() {}
  reportSessionMorphSource() {}
}
export function ReaderControlPanelScrim() {}
`;

const CONTROL_PANEL_HOST_STUBS: Record<string, string> = {
  '/HarmonyCapabilityPolicy': `
    export function canUseReaderNativeHostSurface() { return false; }
    export function resolveReaderCustomSurfacePaint() { return {}; }
    export function readerCustomSurfacePaint() { return {}; }
    export function normalizeReaderNavigationPreferences(value) { return value ?? {}; }
    export function defaultNavigationPreferences() { return {}; }
    export function isReaderNativeChromeStyle() { return false; }
    export function isReaderRealtimeBlurEnabled() { return false; }
    export function resolveReaderAppearanceTransitionTiming(reduceMotion) {
      return { totalMs: 0, outgoingDurationMs: 0, incomingDelayMs: 0, incomingDurationMs: 0, reducedMotion: reduceMotion };
    }
  `,
  '/HarmonyCapabilityProbe': 'export const readerHarmonyCapabilities = {};',
  '/ReaderAppColors': 'export function readerAppColor() { return "#000000"; }',
  '/ReaderLayoutInvariantSignals': 'export const READER_LAYOUT_DEBUG_BUILD = false; export const READER_LAYOUT_INVARIANT_PROPERTY = ""; export const READER_LAYOUT_INPUT_SUBTREE_BLOCKED = "readerLayoutInputSubtreeBlocked";',
  '/ReaderMotionPolicy': `
    export function readerMotionAnimateParam() { return { duration: 0, curve: {} }; }
    export function readerMotionReducedFadeParam() { return { duration: 0, curve: {} }; }
    export function motionAnimateParam() { return { duration: 0, curve: {} }; }
    export function motionAnimateParamDelayed() { return { duration: 0, curve: {} }; }
  `,
  '/ReaderPressMotion': `
    export function readerAnimatePress() {}
    export function readerPressPointer() { return -1; }
    export function readerPressOpacity() { return 1; }
    export function readerPressScale() { return 1; }
    export class ReaderDelayedRowPress { constructor(action) { this.action = action; } cancel() {} observe() {} }
  `,
  '/ReaderTokens': 'export const TOK_RADIUS_XL = 16; export const TOK_BORDER_W = 1;',
  '/ReaderWindowEnvironment': `
    export function readerWindowMetrics() { return { fontScale: 1, viewportWidth: 360, viewportHeight: 800 }; }
    export class ReaderRectVp {}
  `,
  '/ReaderActionMenuSurface': 'export function ReaderActionMenuSurface() {}',
  '/ReaderBottomSheet': 'export function ReaderBottomSheet() {}',
  '/ReaderBoundedSurface': 'export function ReaderBoundedSurface() {}',
  '/ReaderBoundedSurfaceHeader': 'export function ReaderBoundedSurfaceHeader() {}',
  '/ReaderPanelFrame': 'export function ReaderPanelFrame() {}',
  '/ReaderSurfaceMaterial': `
    export function defaultNavigationPreferences() { return {}; }
    export class ReaderFrostedSurfaceModifier {}
    export class ReaderModalScrimModifier {}
    export function readerCustomSurfacePaint() { return {}; }
  `,
  '/ReaderSurfaceSpecs': `
    export function readerFrostedPanelMaterial() { return {}; }
    export function readerSurfaceDensityBucket() { return ''; }
    export function readerSurfaceLayerSpec() { return {}; }
    export function readerSurfaceShadowOptions() { return {}; }
    export function resolveSheetSpec() {
      return { horizontalInset: 0, maxWidth: 360, handleTop: 0, handleHeight: 0, handleBottom: 0,
        titleHeight: 0, titleLineHeight: 0, titleBottom: 0, contentBottom: 0 };
    }
  `,
  '/ReaderReadingPanelPaint': 'export function readerControlPanelLayerPaint() { return {}; }',
  '/ReaderControlChapterProgressCard': 'export function ReaderControlChapterProgressCard() {}',
  '/ReaderControlHeaderChrome': `
    export const READER_CONTROL_HEADER_TOUCH_SIZE = 44;
    export function headerTitle() { return ''; }
    export function ReaderControlHeaderChrome() {}
    export class ReaderControlHeaderScene { constructor() {} }
  `,
  '/ReaderControlLayout': `
    export { readerControlActorVisible } from '${new URL('../../entry/src/main/ets/features/reading/ui/ReaderControlLayout.ts?actor-visibility', import.meta.url).href}';
    export const READER_CONTROL_HOME_SECTION_GAP = 0;
    export const READER_CONTROL_MOTION_NAVIGATION_HEIGHT = 0;
    export function readerControlHasFullContentSurface() { return false; }
    export function readerControlHasQuickContentSurface() { return false; }
    export function resolveReaderControlMoreSheetBudget() {
      return { surfaceWidth: 320, maxSurfaceHeight: 600, initialNetWidth: 300, initialNetHeight: 400 };
    }
    export function readerControlPlaybackSourceKind(module, form) {
      if (module === 'tts') return form === 'quick' ? 'quickTts' : 'fullTtsPlayback';
      return form === 'quick' ? 'quickAutoPage' : 'fullAutoPagePlayback';
    }
    export function resolveReaderPanelControlMetrics() {
      return { metricValueMinWidth: 32, switchRowMinHeight: 44 };
    }
  `,
  '/ReaderControlModuleNavigation': 'export function ReaderControlModuleNavigation() {}',
  '/ReaderControlQuickHome': `
    export function ReaderControlBrightnessRail() {}
    export function ReaderControlQuickHomeActions() {}
    export class ReaderControlQuickHomeOwner {
      holdingPlacement() { return false; }
      syncProgressInput() {}
      canStepChapter() { return true; }
      onBrightnessConfirmed() {}
    }
    export class ReaderControlQuickHomePaint {}
  `,
  '/ReaderControlTopBar': `
    export function ReaderControlTopBar() {}
    export function ReaderControlTopBarActions() {}
    export function ReaderControlTopBarBack() {}
    export class ReaderControlTopBarOwner {
      menuVisible() { return false; }
      dismissMoreMenu() {}
      topBarRect() { return { x: 0, y: 0, width: 0, height: 0 }; }
      clearPress() {}
      effectiveScheme() { return 'day'; }
      requestCloseMoreSheet() {}
      readerMoreActions() { return []; }
      performMoreAction() {}
      recoveryIdentityChanged() {}
      finishMoreSheet() {}
    }
    export class ReaderControlTopBarPaint {
      constructor() { this.presentationId = ''; this.visible = false; }
    }
    export function ReaderControlShortWindowActions() {}
  `,
  '/ReaderControlPanelSurface': CONTROL_PANEL_SURFACE_STUB,
  '/ReaderControlAppearanceContent': 'export function ReaderControlAppearanceContent() {}',
  '/ReaderControlDirectoryContent': 'export function ReaderControlDirectoryContent() {}',
  '/ReaderControlReplaceContent': 'export function ReaderControlReplaceContent() {}',
  '/ReaderControlSearchContent': 'export function ReaderControlSearchContent() {}',
  '/ReaderControlSettingsContent': 'export function ReaderControlSettingsContent() {}',
  '/ReaderControlTtsContent': 'export function ReaderControlTtsContent() {}',
  '/ReaderActionAccessibility': `
    export function readerActionTouchRegion() { return {}; }
    export function readerUnionTouchRegion() { return {}; }
  `,
  '/ReaderTransientToast': 'export function ReaderTransientToast() {}',
  '/ReaderPressFeedback': 'export class ReaderPressFeedback {}',
  '/ReaderToggle': 'export function ReaderToggle() {}',
  '/ReaderSymbolStepButton': 'export function ReaderSymbolStepButton() {}',
  '/ReaderActionIconResources': 'export function readerUiSymbol() { return ""; }',
  '/ReaderFonts': `
    export function prepareReaderFontFamily(family) {
      const calls = globalThis.__autoPageFontCalls;
      if (Array.isArray(calls)) calls.push(family);
      return Promise.resolve();
    }
    export function readerFontFamilyReady() { return true; }
  `,
  '/ReaderFontFamilies': `
    export const READER_FONT_INTER = 'Inter';
    export const READER_FONT_NOTO_SANS_SC_UI_BOLD = 'NotoBold';
    export const READER_FONT_NOTO_SANS_SC_UI_MEDIUM = 'NotoMedium';
    export const READER_FONT_NOTO_SANS_SC_UI_REGULAR = 'NotoRegular';
  `,
  '/ReaderControlAutoPageIslandSection': 'export function ReaderControlAutoPageIslandSection() {}',
  '/ReaderSessionMorphState': 'export function readerSessionMorphActorId(kind) { return "reader-session-morph-" + kind; }',
};

const hooks = registerStrictHarmonyHooks({
  loadEts: true,
  stripEtsDecorators: true,
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '@kit.ArkUI': `${STRICT_ARKUI_WINDOW_METRICS_STUB}\n${STRICT_ARKUI_FRAME_CALLBACK_STUB}\nexport const LengthMetrics = { vp: (value) => value };`,
    '@kit.BasicServicesKit': STRICT_BASIC_SERVICES_DEVICE_STUB,
    '@ohos.animator': 'export class AnimatorResult {}',
    '@ohos.curves':
      'export default { cubicBezierCurve: () => ({ interpolate: (p) => p }), initCurve: () => ({ interpolate: (p) => p }), springMotion: () => ({}) };',
    '@ohos.vibrator': 'export default { startVibration: async () => {} };',
  },
  suffixes: CONTROL_PANEL_HOST_STUBS,
  load(url) {
    const parsed = new URL(url);
    if (parsed.protocol !== 'file:') return undefined;
    const pathname = parsed.pathname;
    const isHost = pathname.endsWith('/ReaderControlPanelHost.ets');
    const isAutoPage = pathname.endsWith('/ReaderControlAutoPageContent.ets');
    const isModuleContent = pathname.endsWith('/ReaderControlPanelModuleContent.ets');
    if (!isHost && !isAutoPage && !isModuleContent) return undefined;
    const raw = readFileSync(fileURLToPath(parsed), 'utf8');
    let source = hostLogic(raw);
    if (isModuleContent) source += '\nexport function ReaderControlPanelModuleContent() {}\n';
    return {
      format: 'module',
      source: stripTypeScriptTypes(source, { mode: 'strip', sourceUrl: parsed.href }),
      shortCircuit: true,
    };
  },
});

const globals = globalThis as Record<string, unknown>;
const previousCurve = globals.Curve;
globals.Curve = { Ease: 0, EaseIn: 1, EaseOut: 2, EaseInOut: 3 };
await import('../../entry/src/main/ets/ui/foundation/MotionSpec.ets');
if (previousCurve === undefined) delete globals.Curve;
else globals.Curve = previousCurve;
const { ReaderControlPanel, ReaderControlPanelFrame } =
  await import('../../entry/src/main/ets/features/reading/ui/ReaderControlPanelHost.ets');
const { ReaderControlAutoPageContent } = await import(
  '../../entry/src/main/ets/features/reading/ui/ReaderControlAutoPageContent.ets'
);
const {
  createReaderControlSessionState,
  openReaderControlSession,
  setReaderControlHostPage,
} = await import('../../entry/src/main/ets/features/reading/presentation/ReaderControlState.ts');
hooks.deregister();

const ZERO_TIMING = { showDurationMs: 0, dismissDurationMs: 0, morphDurationMs: 0, navigateDurationMs: 0, fixedIsland: true };

function createPanelFacts(temporary: { dismissRevision: number; retireRevision: number; layer: string }) {
  return new ReaderControlPanelFrame({
    geometry: { inputEnabled: true, obscured: false, temporary, layout: { isExpanded: (): boolean => false } },
    launch: {},
    document: { bookmarks: {}, catalog: {}, recovery: {} },
    preferences: { brightness: {} },
    playback: {},
  } as never);
}

function createMoreSheetHost(page: 'home' | 'moduleTts' | 'quickAutoPage') {
  const opened = openReaderControlSession(createReaderControlSessionState(), 0);
  const session = setReaderControlHostPage(opened, page, ZERO_TIMING);
  const host = new ReaderControlPanel();
  host.controlSession = session;
  const intents: Array<Record<string, unknown>> = [];
  host.onIntent = (intent: Record<string, unknown>) => {
    intents.push(intent);
    return undefined;
  };
  host.panelFrame = createPanelFacts({ dismissRevision: 0, retireRevision: 0, layer: '' });
  host.aboutToAppear();
  assert.equal(host.motion.mountCalls, 1);
  return { host, session, intents };
}

function deliverTemporaryFrame(
  host: InstanceType<typeof ReaderControlPanel>,
  temporary: { dismissRevision: number; retireRevision: number; layer: string },
) {
  host.panelFrame = createPanelFacts(temporary);
  host.onPanelFrameChanged();
}

function intentKinds(intents: Array<Record<string, unknown>>): string[] {
  return intents.map(intent => String(intent.kind));
}

test('ReaderControlPanelHost opens more configuration only for the active control module', () => {
  const fromHome = createMoreSheetHost('home');
  fromHome.host.openMoreSheet('tts');
  assert.equal(fromHome.host.moreSheetVisible, false);
  assert.deepEqual(fromHome.intents, []);

  const fromAuto = createMoreSheetHost('quickAutoPage');
  fromAuto.host.openMoreSheet('tts');
  assert.equal(fromAuto.host.moreSheetVisible, false);
  assert.deepEqual(fromAuto.intents, []);

  const fromTts = createMoreSheetHost('moduleTts');
  fromTts.host.openMoreSheet('tts');
  assert.equal(fromTts.host.moreSheetVisible, true);
  assert.deepEqual(intentKinds(fromTts.intents), ['temporaryLayerChange', 'ttsConfigurationOpen']);
});

test('ReaderControlPanelHost drives TTS MoreSheet open, nested editor ownership, close, late callbacks and reopen through the real policy', () => {
  const h = createMoreSheetHost('moduleTts');
  const preOpenScene = h.host.createModuleScene(false, 0);
  preOpenScene.input.temporaryLayer('tts')(true);
  assert.equal(h.host.moreEditorOpen, false);
  assert.equal(h.intents.length, 0);

  h.host.openMoreSheet('tts');
  assert.equal(h.host.moreSheetGeneration, 1);
  assert.equal(h.host.moreSheetVisible, true);
  assert.equal(h.host.moreSheetMode, 'tts');
  assert.equal(h.host.moreEditorOpen, false);
  assert.deepEqual(h.intents, [
    { kind: 'temporaryLayerChange', active: true, layer: 'modal' },
    { kind: 'ttsConfigurationOpen' },
  ]);

  const scene = h.host.moreSheetPresentation().scene;
  assert.equal(scene.geometry.location().module, 'tts');
  assert.equal(scene.input.active('tts'), true);

  scene.input.temporaryLayer('tts')(true);
  assert.equal(h.host.moreEditorOpen, true);
  assert.deepEqual(h.intents.at(-1), { kind: 'temporaryLayerChange', active: true, layer: 'modal' });
  const afterEditorOpenCount = h.intents.length;

  scene.input.temporaryLayer('tts')(false);
  assert.equal(h.host.moreEditorOpen, false);
  assert.equal(h.intents.length, afterEditorOpenCount + 1);
  assert.deepEqual(h.intents.at(-1), { kind: 'temporaryLayerChange', active: true, layer: 'modal' });

  const beforeUnrelated = h.intents.length;
  scene.input.temporaryLayer('autoPage')(true);
  assert.equal(h.host.moreEditorOpen, false);
  assert.equal(h.intents.length, beforeUnrelated);

  scene.input.temporaryLayer('tts')(true);
  assert.equal(h.host.moreEditorOpen, true);
  scene.input.requestHome();
  assert.equal(h.host.moreSheetVisible, false);
  assert.equal(h.host.moreEditorOpen, false);
  assert.equal(h.host.moreSheetMode, 'tts');
  assert.equal(h.host.moreEditorDismissRevision, 1);
  assert.equal(intentKinds(h.intents).filter(kind => kind === 'ttsAuditionStop').length, 1);
  assert.equal(h.intents.at(-1).kind, 'ttsAuditionStop');

  const closingIntentCount = h.intents.length;
  assert.equal(scene.input.active('tts'), false);
  scene.input.temporaryLayer('tts')(true);
  assert.equal(h.host.moreEditorOpen, false);
  assert.equal(h.intents.length, closingIntentCount);

  scene.input.temporaryLayer('tts')(false);
  assert.equal(h.host.moreEditorOpen, false);
  assert.equal(h.intents.length, closingIntentCount + 1);
  assert.deepEqual(h.intents.at(-1), { kind: 'temporaryLayerChange', active: false, layer: '' });

  h.host.finishMoreSheet(1);
  assert.equal(h.host.moreSheetMode, '');
  assert.equal(h.host.cachedMoreSheetPresentation, undefined);
  assert.equal(h.intents.length, closingIntentCount + 2);
  assert.deepEqual(h.intents.at(-1), { kind: 'temporaryLayerChange', active: false, layer: '' });

  const finishedIntentCount = h.intents.length;
  h.host.finishMoreSheet(1);
  h.host.closeMoreSheet(1);
  assert.equal(h.intents.length, finishedIntentCount);

  h.host.openMoreSheet('tts');
  assert.equal(h.host.moreSheetGeneration, 2);
  assert.equal(h.host.moreSheetVisible, true);
  assert.equal(h.host.moreSheetMode, 'tts');
  const reopenedIntents = h.intents.slice(finishedIntentCount);
  assert.deepEqual(intentKinds(reopenedIntents), ['temporaryLayerChange', 'ttsConfigurationOpen']);
  const reopenedScene = h.host.moreSheetPresentation().scene;
  assert.notEqual(reopenedScene, scene);
  assert.equal(reopenedScene.input.active('tts'), true);
  assert.equal(scene.input.active('tts'), false);

  const reopenIntentCount = h.intents.length;
  scene.input.requestHome();
  assert.equal(h.host.moreSheetVisible, true);
  assert.equal(h.host.moreSheetMode, 'tts');
  assert.equal(h.intents.length, reopenIntentCount);
  scene.input.temporaryLayer('tts')(true);
  assert.equal(h.host.moreEditorOpen, false);
  assert.equal(h.intents.length, reopenIntentCount);
  scene.dispatch({ kind: 'ttsAuditionStop' });
  assert.equal(h.intents.length, reopenIntentCount);

  reopenedScene.dispatch({ kind: 'ttsAuditionStop' });
  assert.equal(h.intents.length, reopenIntentCount + 1);
  assert.equal(h.intents.at(-1).kind, 'ttsAuditionStop');

  reopenedScene.input.temporaryLayer('tts')(true);
  assert.equal(h.host.moreEditorOpen, true);
  const generationBeforeRepeatOpen = h.host.moreSheetGeneration;
  const intentsBeforeRepeatOpen = h.intents.length;
  h.host.finishMoreSheet(1);
  assert.equal(h.host.moreEditorOpen, true);
  assert.equal(h.host.moreSheetVisible, true);
  h.host.openMoreSheet('autoPage');
  assert.equal(h.host.moreSheetGeneration, generationBeforeRepeatOpen);
  assert.equal(h.host.moreSheetMode, 'tts');
  assert.equal(h.intents.length, intentsBeforeRepeatOpen);

  reopenedScene.input.requestHome();
  assert.equal(h.host.moreSheetVisible, false);
  assert.equal(h.host.moreEditorOpen, false);
  assert.equal(h.host.moreEditorDismissRevision, 2);
  assert.equal(h.intents.at(-1).kind, 'ttsAuditionStop');
  h.host.finishMoreSheet(2);
  assert.equal(h.host.moreSheetMode, '');
  assert.deepEqual(h.intents.at(-1), { kind: 'temporaryLayerChange', active: false, layer: '' });
  h.host.aboutToDisappear();
  assert.equal(h.host.motion.unmountCalls, 1);
});

test('ReaderControlPanelHost closes a non-TTS MoreSheet without stopping TTS audition and closes on session module departure', () => {
  const autoPage = createMoreSheetHost('quickAutoPage');
  autoPage.host.openMoreSheet('autoPage');
  assert.deepEqual(autoPage.intents, [
    { kind: 'temporaryLayerChange', active: true, layer: 'modal' },
  ]);
  const autoScene = autoPage.host.moreSheetPresentation().scene;
  autoScene.input.temporaryLayer('autoPage')(true);
  assert.equal(autoPage.host.moreEditorOpen, true);
  autoPage.host.closeMoreSheet();
  assert.equal(autoPage.host.moreSheetVisible, false);
  assert.equal(autoPage.host.moreEditorOpen, false);
  assert.equal(autoPage.host.moreEditorDismissRevision, 1);
  assert.equal(autoPage.intents.some(intent => intent.kind === 'ttsAuditionStop'), false);

  const tts = createMoreSheetHost('moduleTts');
  tts.host.openMoreSheet('tts');
  const ttsScene = tts.host.moreSheetPresentation().scene;
  ttsScene.input.temporaryLayer('tts')(true);
  const intentsBeforeLeave = tts.intents.length;
  const directoryOpened = openReaderControlSession(createReaderControlSessionState(), 0);
  tts.host.controlSession = setReaderControlHostPage(directoryOpened, 'moduleDirectory', ZERO_TIMING);
  tts.host.onControlSessionChanged();
  assert.equal(tts.host.moreSheetVisible, false);
  assert.equal(tts.host.moreEditorOpen, false);
  assert.equal(tts.host.moreSheetMode, 'tts');
  assert.equal(tts.host.moreEditorDismissRevision, 1);
  assert.equal(tts.intents.length, intentsBeforeLeave + 1);
  assert.deepEqual(tts.intents.at(-1), { kind: 'ttsAuditionStop' });
});

test('ReaderControlPanelHost routes temporary dismiss and retire revisions to editor vs sheet and stops TTS only while an editor is open', () => {
  const h = createMoreSheetHost('moduleTts');
  h.host.openMoreSheet('tts');
  const scene = h.host.moreSheetPresentation().scene;
  scene.input.temporaryLayer('tts')(true);
  assert.equal(h.host.moreEditorOpen, true);

  const intentsBeforeDismiss = h.intents.length;
  deliverTemporaryFrame(h.host, { dismissRevision: 1, retireRevision: 0, layer: 'modal' });
  assert.equal(h.host.moreEditorDismissRevision, 1);
  assert.equal(h.host.moreSheetVisible, true);
  assert.equal(h.host.moreSheetMode, 'tts');
  assert.equal(h.intents.length, intentsBeforeDismiss);

  scene.input.temporaryLayer('tts')(false);
  assert.equal(h.host.moreEditorOpen, false);
  assert.equal(h.intents.length, intentsBeforeDismiss + 1);
  assert.deepEqual(h.intents.at(-1), { kind: 'temporaryLayerChange', active: true, layer: 'modal' });

  deliverTemporaryFrame(h.host, { dismissRevision: 2, retireRevision: 0, layer: 'modal' });
  assert.equal(h.host.moreSheetVisible, false);
  assert.equal(h.host.moreEditorOpen, false);
  assert.equal(h.host.moreEditorDismissRevision, 1);
  assert.equal(h.intents.length, intentsBeforeDismiss + 1);
  h.host.finishMoreSheet(1);
  assert.equal(h.host.moreSheetMode, '');

  h.host.openMoreSheet('tts');
  const reopened = h.host.moreSheetPresentation().scene;
  reopened.input.temporaryLayer('tts')(true);
  assert.equal(h.host.moreEditorOpen, true);
  const intentsBeforeRetire = h.intents.length;
  deliverTemporaryFrame(h.host, { dismissRevision: 2, retireRevision: 1, layer: 'modal' });
  assert.equal(h.host.moreSheetVisible, false);
  assert.equal(h.host.moreEditorOpen, false);
  assert.equal(h.host.moreEditorDismissRevision, 2);
  assert.equal(h.host.motion.retireTemporaryInputCalls, 1);
  assert.equal(h.intents.length, intentsBeforeRetire + 1);
  assert.deepEqual(h.intents.at(-1), { kind: 'ttsAuditionStop' });

  h.host.finishMoreSheet(2);
  const settledIntents = h.intents.length;
  deliverTemporaryFrame(h.host, { dismissRevision: 3, retireRevision: 2, layer: '' });
  assert.equal(h.host.moreSheetMode, '');
  assert.equal(h.intents.length, settledIntents);
  assert.equal(h.host.motion.retireTemporaryInputCalls, 2);
});

test('ReaderControlAutoPageContent mount effect and pulse policy follow MoreSheet, reduced motion, foreground, source detach and close/reopen', () => {
  const fontCalls: string[] = [];
  (globalThis as Record<string, unknown>).__autoPageFontCalls = fontCalls;
  (globalThis as Record<string, unknown>).Scroller = class {
    currentOffset() { return { yOffset: 0 }; }
    scrollTo() {}
  };
  (globalThis as Record<string, unknown>).PlayMode = { Alternate: 'Alternate' };
  try {
    const calls: Array<Record<string, unknown>> = [];
    const ui = {
      animateTo(param: Record<string, unknown>, apply: () => void) {
        calls.push(param);
        apply();
      },
    };
    const component = new ReaderControlAutoPageContent();
    component.sourceOnly = 'none';
    component.moreSheetMode = false;
    component.status = 'stopped';
    component.pulsingVisible = true;
    component.foreground = true;
    component.reducedMotion = false;
    component.sourceDetached = false;
    component.interactionEnabled = true;
    component.inputCurrent = () => true;
    component.getUIContext = () => ui as never;

    component.aboutToAppear();
    assert.equal(component.mounted, true);
    assert.equal(fontCalls.length, 3);
    assert.equal(calls.length, 0);
    assert.equal(component.pulse, false);

    component.status = 'running';
    component.syncPulse();
    assert.equal(component.pulse, true);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].duration, 650);
    assert.equal(calls[0].iterations, -1);
    assert.equal(calls[0].playMode, 'Alternate');
    component.syncPulse();
    assert.equal(calls.length, 1);

    const transitions: Array<[string, boolean, boolean]> = [
      ['moreSheetMode', true, false],
      ['moreSheetMode', false, true],
      ['reducedMotion', true, false],
      ['reducedMotion', false, true],
      ['foreground', false, false],
      ['foreground', true, true],
      ['sourceDetached', true, false],
      ['sourceDetached', false, true],
      ['interactionEnabled', false, false],
      ['interactionEnabled', true, true],
    ];
    for (const [field, value, expectRunning] of transitions) {
      const callsBefore = calls.length;
      (component as unknown as Record<string, unknown>)[field] = value;
      component.syncPulse();
      assert.equal(component.pulse, expectRunning, `${field}=${value}`);
      assert.equal(calls.length, callsBefore + 1, `${field}=${value}`);
      assert.equal(calls.at(-1)?.duration, expectRunning ? 650 : 0, `${field}=${value}`);
      assert.equal(calls.at(-1)?.iterations, expectRunning ? -1 : undefined, `${field}=${value}`);
    }
    assert.equal(calls.length, 11);
    assert.equal(component.pulse, true);

    component.aboutToDisappear();
    assert.equal(component.mounted, false);
    assert.equal(component.pulse, false);
    assert.equal(calls.length, 12);
    assert.equal(calls.at(-1)?.duration, 0);

    component.aboutToAppear();
    assert.equal(component.mounted, true);
    assert.equal(fontCalls.length, 6);
    assert.equal(component.pulse, false);
    component.syncPulse();
    assert.equal(component.pulse, true);
    assert.equal(calls.length, 13);
    assert.equal(calls.at(-1)?.duration, 650);

    const moreSheet = new ReaderControlAutoPageContent();
    moreSheet.sourceOnly = 'none';
    moreSheet.moreSheetMode = true;
    moreSheet.status = 'running';
    moreSheet.pulsingVisible = true;
    moreSheet.foreground = true;
    moreSheet.reducedMotion = false;
    moreSheet.sourceDetached = false;
    moreSheet.interactionEnabled = true;
    moreSheet.inputCurrent = () => true;
    moreSheet.getUIContext = () => ui as never;
    const fontCallsBeforeMoreSheet = fontCalls.length;
    moreSheet.aboutToAppear();
    assert.equal(moreSheet.mounted, true);
    assert.equal(fontCalls.length, fontCallsBeforeMoreSheet);
    moreSheet.syncPulse();
    assert.equal(moreSheet.pulse, false);
    assert.equal(calls.length, 13);
    moreSheet.moreSheetMode = false;
    moreSheet.syncPulse();
    assert.equal(moreSheet.pulse, true);
    assert.equal(calls.length, 14);
    assert.equal(calls.at(-1)?.duration, 650);

    for (const sourceOnly of ['quick', 'full'] as const) {
      const sourceOnlyComponent = new ReaderControlAutoPageContent();
      sourceOnlyComponent.sourceOnly = sourceOnly;
      sourceOnlyComponent.moreSheetMode = false;
      sourceOnlyComponent.status = 'running';
      sourceOnlyComponent.pulsingVisible = true;
      sourceOnlyComponent.foreground = true;
      sourceOnlyComponent.reducedMotion = false;
      sourceOnlyComponent.sourceDetached = false;
      sourceOnlyComponent.interactionEnabled = true;
      sourceOnlyComponent.inputCurrent = () => true;
      sourceOnlyComponent.getUIContext = () => ui as never;
      const fontCallsBefore = fontCalls.length;
      const callsBefore = calls.length;
      sourceOnlyComponent.aboutToAppear();
      assert.equal(sourceOnlyComponent.mounted, false);
      assert.equal(fontCalls.length, fontCallsBefore);
      sourceOnlyComponent.syncPulse();
      assert.equal(sourceOnlyComponent.pulse, false);
      assert.equal(calls.length, callsBefore);
    }
  } finally {
    delete (globalThis as Record<string, unknown>).__autoPageFontCalls;
    delete (globalThis as Record<string, unknown>).Scroller;
    delete (globalThis as Record<string, unknown>).PlayMode;
  }
});

test('late teardown from old scene cannot revoke a new TTS editor', () => {
  const h = createMoreSheetHost('moduleTts');
  h.host.openMoreSheet('tts');
  const first = h.host.moreSheetPresentation().scene;
  const firstLayer = first.input.temporaryLayer('tts');
  firstLayer(true);
  first.input.requestHome();
  h.host.finishMoreSheet(1);
  h.host.openMoreSheet('tts');
  const current = h.host.moreSheetPresentation().scene;
  current.input.temporaryLayer('tts')(true);
  assert.equal(h.host.moreSheetGeneration, 2);
  assert.equal(h.host.moreEditorOpen, true);
  assert.equal(first.input.active('tts'), false);
  assert.equal(current.input.active('tts'), true);
  const prior = h.intents.length;
  firstLayer(false);
  assert.equal(h.host.moreEditorOpen, true, 'old TTS teardown released the reopened editor');
  assert.equal(h.intents.length, prior);
});
