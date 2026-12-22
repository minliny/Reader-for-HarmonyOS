import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { STRICT_ARKTS_UTIL_STUB, STRICT_HILOG_STUB, STRICT_PERFORMANCE_KIT_STUB, registerStrictHarmonyHooks } from '../helpers/strict-harmony-hooks.ts';

const fontProbeState = {
  access: (_path: string): boolean => false,
  loadError: undefined as Error | undefined,
};
(globalThis as Record<string, unknown>).__b4cFontProbe = fontProbeState;

registerStrictHarmonyHooks({
  specifiers: {
    '@kit.ArkTS': STRICT_ARKTS_UTIL_STUB,
    '@ohos.arkui.UIContext': 'export class Font {}',
    '@ohos.graphics.text': `
      export default {
        FontCollection: {
          getGlobalInstance() {
            return {
              loadFontWithCheck: async () => {
                const err = globalThis.__b4cFontProbe?.loadError;
                if (err) throw err;
              },
            };
          },
        },
      };
    `,
    '@kit.ArkUI': 'export const LengthMetrics = { vp: (v) => v, fp: (v) => v };',
    '@kit.CoreFileKit': 'export const fileIo = { access: async (path) => Boolean(globalThis.__b4cFontProbe?.access(path)) };',
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    '@ohos.hilog': STRICT_HILOG_STUB,
    '@ohos.inputMethod': 'export default { getController: () => ({ hideTextInput: async () => {} }) };',
  },
  suffixes: {
    '/ReaderOverlayChromePort': `
      export function acquireAppOverlayChrome() { return { isActive: () => false, updateStyle() {}, release() {} }; }
      export class ReaderOverlayChromeLease {}
    `,
    '/ReaderOverlayChromeHelper': 'export function readerUiScrimmedStatusChrome() { return {}; }',
    '/ReaderLayoutInvariantSignals': `
      export const READER_LAYOUT_DEBUG_BUILD = false;
      export class ReaderLayoutOverlayRoot { static diagnostic() { return undefined; } }
      export function newReaderLayoutModalId() { return 1; }
      export function publishReaderLayoutModal() {}
    `,
    '/ReaderTransitionSignals': 'export function readerBeginTransition() {} export function readerTransitionsEnabled() { return false; } export function readerTransitionFrameSamplingEnabled() { return false; }',
    '/ReaderMotionPolicy': 'export function readerMotionAnimateParam() { return {}; } export function readerMotionReducedFadeParam() { return {}; }',
    '/ReaderWindowEnvironment': 'export function readerWindowMetrics() { return { windowRect: { left: 0, top: 0, width: 390, height: 844 } }; }',
    '/ReaderOverlayGeometry': 'export function readerBottomSheetBottomPadding(b, v) { return Math.max(b, v); } export function readerBottomSheetViewport() { return { viewport: { left: 0, top: 0, width: 390, height: 844 }, bottomSafeInset: 0 }; }',
    '/ReaderSurfaceSpecs': `
      export const READER_EFFECT_SYS_OPTIONS = {};
      export function readerFloatingHudShadow() { return {}; }
      export function readerFrostedSheetBorder() { return {}; }
      export function readerFrostedSheetMaterial() { return {}; }
      export function readerSurfaceElevation() { return {}; }
      export function readerSurfaceLayerSpec() { return { fill: '#fff', outlineWidth: 1, outline: '#000' }; }
      export function resolveSheetSpec() { return { maxWidth: 480, borderRadius: 16, contentBottom: 16, hostMaskRole: 'TOK_SCRIM', hostElevation: 'sheet' }; }
    `,
    '/ReaderSurfaceMaterial': `
      export function applyReaderSheetMaterial() { return false; }
      export function defaultNavigationPreferences() { return {}; }
      export function readerCustomSurfacePaint() { return { frosted: false }; }
      export class ReaderModalScrimModifier {}
      export function readerNativeHostMaterial() { return { native: false, frosted: false }; }
    `,
    '/ReaderTransientToast': 'export function ReaderTransientToast() {}',
    '/ReaderReadingPanelPaint': 'export function readerNativeSheetSurfacePaint() { return { material: "solid" }; }',
    '/HarmonyCapabilityPolicy': `
      export function canUseReaderNativeHostSurface() { return false; }
      export function resolveReaderModalScrimColor() { return '#000'; }
      export function isReaderNativeChromeStyle() { return false; }
      export function isReaderRealtimeBlurEnabled() { return false; }
    `,
    '/ReaderBottomSheetFallback': `
      export function resolveReaderBottomSheetChromeScrimNative() { return false; }
      export function resolveReaderBottomSheetMaterialAndScrim() { return { effectiveMaterial: { native: false, frosted: false }, useNativeScrim: false }; }
    `,
    '/ReaderPressFeedback': 'export class ReaderPressFeedback {}',
    '/ReaderControlQuickModuleFrame': 'export const READER_ISLAND_ROW_DIVIDER_HEIGHT = 0.5; export function ReaderControlQuickModuleFrame() {} export function readerIslandRowSpacing() { return 0; }',
    '/ReaderPressMotion': `
      export function readerPressOpacity() { return 1; }
      export function readerPressScale() { return { x: 1, y: 1 }; }
      export function readerAnimatePress() {}
      export function readerPressAnimation() { return {}; }
      export function readerPressTarget() { return undefined; }
      export class ReaderPressTarget {}
      export class ReaderDelayedRowPress { cancel() {} observe() { return false; } }
    `,
    '/ReaderActionAccessibility': 'export class ReaderActionAccessibility {} export function readerActionTouchRegion() { return {}; } export function readerUnionTouchRegion() { return {}; }',
    '/ReaderSurfaceResolvers': 'export function readerScaledBarHeight(b) { return b; } export function readerReadableFontScale(s) { return s; } export function readerScaledControlHeight(b) { return b; } export function resolveSourceControlHeight() { return 44; } export const SOURCE_FILTER_CHIP_MIN_WIDTH = 48; export const SOURCE_FORM_INPUT_RADIUS = 10;',
    '/ReaderToggle': 'export function ReaderToggle() {}',
    '/ReaderSymbolStepButton': 'export function ReaderSymbolStepButton() {}',
    '/ReaderFormField': 'export function ReaderFormField() {}',
    '/ReaderEditingScrollBinding': 'export class ReaderEditingScrollBinding { mount() {} unmount() {} }',
    '/ReaderEditingVisibility': 'export class ReaderEditingVisibility { refresh() {} unmount() {} }',
    '/ReaderPageState': 'export function ReaderPageState() {}',
    '/ReaderRecoveryNotice': 'export function ReaderRecoveryNotice() {}',
    '/ReaderAppColors': 'export function readerAppColor(role, scheme) { return role + "@" + scheme; }',
    '/ReaderKeyedListDiffArkUI': 'export class ReaderArrayDataSource { syncRows() {} renderKey() { return ""; } }',
    '/ReaderKeyboardBack': 'export function consumeReaderControlKeyboardBack() { return false; } export function readerControlKeyboardVisible() { return false; }',
    '/ReaderDialogHost': 'export function ReaderDialogHost() {}',
    '/ReaderDialogSurface': 'export class DialogActionView {} export function ReaderDialogSurface() {} export function readerDialogCardTransition() { return {}; } export function readerDialogScrimTransition() { return {}; }',
    '/ReaderActionIconResources': 'export function readerUiSymbol(n) { return n; } export function readerMoreSymbol() { return "more"; }',
    '/ReaderSymbolIcon': 'export function ReaderSymbolIcon() {}',
    '/ReaderTokens': 'export const TOK_BORDER_W = 1;',
    '/ReaderIslandRefinedControls': 'export const READER_ISLAND_C1_STRIP_HEIGHT = 48; export const READER_ISLAND_REFINED_ROW_HEIGHT = 50; export function ReaderIslandC1PlaybackStrip() {} export function ReaderIslandTealSliderRow() {} export function ReaderIslandTimerMoreRow() {}',
    '/ReaderSessionMorphState': 'export function readerSessionMorphActorId() { return "actor"; }',
    '/ReaderPostLayoutFrame': 'export class ReaderPostLayoutFrame {}',
    '/ReaderTtsCardLayout': 'export function resolveReaderTtsConfigCardLayout() { return {}; }',
    '/ReaderControlLayout': 'export function readerControlPlaybackSourceKind() { return "tts"; } export function resolveReaderPanelControlMetrics() { return { choiceVisualMinHeight: 36, switchRowMinHeight: 44, metricValueMinWidth: 44 }; }',
    '/ReaderScrollLayout': 'export const READER_TOP_BAR_HEIGHT_VP = 56; export const READER_TOP_FEATHER_VP = 12; export function readerFloatingFooterVeilPaint() { return {}; } export function readerNativeSecondaryContentStartInset() { return 0; } export function readerTopFadeProgress() { return 0; } export function readerTopGradientBlurOptions() { return {}; } export class ReaderScrollLayout {} export function readerScrollDistanceFromTop() { return 0; } export function readerScrollEndOffset() { return 0; } export function readerScrollStartOffset() { return 0; }',
    '/ReaderRecoveryAction': 'export function ReaderRecoveryAction() {}',
    '/ReaderTransientFeedback': 'export class ReaderTransientFeedback { show() {} reset() {} } export const READER_FEEDBACK_EXTENDED_MS = 3000;',
    '/ReaderRuntimeOwner': 'export class ReaderRuntimeOwner { static current() { return undefined; } static directoryStateOwner() { return undefined; } }',
    '/ReaderDirectoryNavigation': `
      const sharedDirectoryPages = new Map();
      export class ReaderDirectoryLocalPreparation {}
      export class ReaderDirectoryNavigationGateway {}
      export async function backfillRetainedReaderDirectoryNavigation() {}
      export function isReaderDirectoryTargetRetryable() { return false; }
      export function isReaderDirectoryViewStale() { return false; }
      export async function openReaderDirectoryNavigation() { return undefined; }
      export async function readerDirectoryNoteMissingNavigation() { return undefined; }
      export function readerDirectoryObserveScrollCommand() { return () => {}; }
      export function readerDirectoryObserveScrollIntent() { return () => {}; }
      export function readerDirectoryPages(create) {
        if (!sharedDirectoryPages.has('cache')) sharedDirectoryPages.set('cache', create());
        return sharedDirectoryPages.get('cache');
      }
      export function allocateReaderDirectorySurfaceId() { return 'surface:1'; }
      export function retainReaderDirectoryPagePrefix() {}
      export function releaseReaderDirectoryPagePrefix() { return 0; }
      export function readerDirectorySaveViewportAnchor() {}
      export function readerDirectoryDeleteViewportAnchor() {}
      export function readerDirectoryScopeKey(s, b) { return s + ':' + b; }
      export function readerDirectoryToggleCollapsed() {}
      export function readerDirectoryViewportAnchor() { return undefined; }
      export function withReaderDirectoryViewId(view, viewId) { return { ...view, viewId }; }
    `,
    '/ReaderDirectoryProjection': 'export function readerDirectoryNavigationRowKey() { return ""; } export function resolveReaderDirectoryNavigationRowMetrics() { return { rowHeight: 44, titleMaxLines: 1 }; }',
    '/ReaderBookmarkProjection': 'export function readerDirectoryBookmarkMarkerState() { return { kind: "empty" }; }',
    '/ReaderDirectoryNavigationDataSource': 'export const DIRECTORY_PAGE_SIZE = 256; export function ReaderDirectoryMangaEmptyState() {} export class ReaderDirectoryNavigationDataSource {} export function cacheReaderDirectoryNavigationPage() {} export function cachedDirectoryPage() {} export function collectChapterEntriesDiff() { return { next: new Map(), changed: new Set() }; } export function computeMangaAccessoryWidth() { return 0; } export function createMangaGridProjectionState() { return {}; } export function createMangaNodeDisplayCache() { return new WeakMap(); } export function formatMangaRowAccessibility() { return ""; } export function formatMangaStatusText() { return ""; } export function isDownloadStateVisualAllowed() { return false; } export function isMangaGridRowPlacement() { return false; } export function mangaGridPlacementForNode() { return undefined; } export function resetMangaGridProjectionState() {} export function resolveDirectoryPositionPlan() { return undefined; } export function resolveMangaCellBottom() { return 0; } export function resolveMangaCellLabelNumber() { return ""; } export function resolveMangaCellPartText() { return ""; } export function resolveMangaCellTop() { return 0; } export function resolveMangaContextTitle() { return ""; } export function resolveMangaDisplayProjection() { return { title: "" }; } export function resolveMangaGridIrregularIndexes() { return []; } export function resolveMangaGridSpanAt() { return 12; } export function resolvePositionStartExtraOffset() { return 0; } export function updateMangaGridProjection() {}',
    '/MangaDirectoryVisual': 'export const MANGA_DIRECTORY_VISUAL = {}; export function mangaDirectoryColor() { return "#000"; } export function mangaDirectoryScale() { return 1; }',
    '/ReaderDirectoryChapterRow': 'export function ReaderDirectoryChapterRow() {}',
    '/ReaderButton': 'export function ReaderButton() {}',
    '/ReaderNativeAlertOwner': 'export class ReaderNativeAlertOwner {}',
    '/ReaderPageShell': 'export function readerPageAreaLength() { return 0; }',
    '/ReaderPageGeometry': 'export class ReaderPageFooterGeometry {}',
    '/ReaderPageNativeAttributes': 'export function readerLayoutCarrierResponseRegion() {} export class ReaderTopBlurAttachment {} export class ReaderTopBlurModifier {}',
    '/ReaderKeyboardGeometry': 'export function readerKeyboardViewport() { return { rect: { left: 0, top: 0, width: 390, height: 844 }, occluded: false, known: true }; }',
    '/MotionSpec': 'export function motionAnimateParam() { return {}; } export function motionSpecGet() { return {}; } export function readerMotionStandardCurve() { return {}; }',
    '/ReaderWindowCoordinator': 'export class ReaderWindowCoordinator { static metrics() { return {}; } }',
    '/ReaderActionMenuSurface': 'export function ReaderActionMenuSurface() {} export class ReaderMenuActionView {}',
    '/ReaderBoundedSurface': 'export function ReaderBoundedSurface() {}',
    '/ReaderBoundedSurfaceHeader': 'export function ReaderBoundedSurfaceHeader() {}',
    '/ReaderInlineSelect': 'export function ReaderInlineSelect() {}',
    '/ReaderSegmentedControl': 'export function ReaderSegmentedControl() {}',
    '/StatusBadge': 'export function StatusBadge() {}',
    '/SourceActionDock': 'export function SourceActionDock() {} export function sourceActionDockHeight() { return 0; } export class SourceBatchDockAction {} export function SourceBatchFloatingDock() {}',
    '/SourceCatalogRow': 'export function SourceCatalogRow() {} export function SourceSelectionMark() {} export function SourceSelectionRow() {}',
    '/SourceCheckReportsView': 'export function SourceCheckReportsView() {}',
    '/SourceCheckSheet': 'export function SourceCheckSheet() {}',
    '/SourceLoginOverlay': 'export function SourceLoginOverlay() {}',
    '/SourceJourneyPageChrome': 'export function SourceJourneyPageChrome() {}',
    '/SourceJourneyPresentation': 'export const EMPTY_SOURCE_JOURNEY = {}; export class SourceJourneyPresentation {}',
    '/SourceCheckPanelPresentation': 'export class SourceCheckPanelPresentation {}',
    '/SourceGroupingPresentation': 'export class SourceGroupingPresentation {}',
    '/SourceImportFlow': 'export class SourceImportFlow {}',
    '/SourceRecoveryPresentation': 'export class SourceRecoveryPresentation {}',
    '/SourceSubscriptionsPresentation': 'export class SourceSubscriptionListPresentation {} export class SourceSubscriptionReviewSelection {} export class SourceSubscriptionsPresentation {}',
    '/SourceOrchestrator': 'export function resolveSourceSubscriptionsPaneLoadState() {} export function sourceSubscriptionChanged() { return false; } export class SourceOrchestrator {}',
    '/SourceBatchPolicy': 'export function formatSourceStatusChipCount() { return ""; } export function sourceStatusChipAccessibilityText() { return ""; }',
    '/ReaderHttpTtsGateway': 'export class ReaderHttpTtsGateway {}',
    '/ReadingChapterWindow': 'export async function readReadingWindowChapter() { return undefined; }',
  },
  load(url) {
    const parsed = new URL(url);
    if (parsed.protocol !== 'file:') return undefined;
    const path = parsed.pathname;
    if (path.endsWith('/ReaderFonts.ets')) {
      const src = readFileSync(fileURLToPath(parsed), 'utf8').replace(/\$rawfile\([^)]*\)/g, '""');
      return {
        format: 'module',
        source: stripTypeScriptTypes(src, { mode: 'strip', sourceUrl: parsed.href }),
        shortCircuit: true,
      };
    }
    if (path.endsWith('/ReaderBottomSheet.ets')) {
      const full = readFileSync(fileURLToPath(parsed), 'utf8');
      const marker = '\n/** The cover owns native modal isolation';
      const idx = full.indexOf(marker);
      assert.ok(idx > 0, `missing marker ${marker}`);
      const prefix = full.slice(0, idx);
      return {
        format: 'module',
        source: `${stripTypeScriptTypes(prefix, { mode: 'strip', sourceUrl: parsed.href })}\nexport function ReaderBottomSheet() {}\n`,
        shortCircuit: true,
      };
    }
    if (path.endsWith('/ReaderDirectoryNavigationSurface.ets')) {
      const full = readFileSync(fileURLToPath(parsed), 'utf8');
      const marker = '\ninterface MangaCatalogRowPaint';
      const idx = full.indexOf(marker);
      assert.ok(idx > 0, `missing marker ${marker}`);
      const prefix = full.slice(0, idx);
      return {
        format: 'module',
        source: stripTypeScriptTypes(prefix, { mode: 'strip', sourceUrl: parsed.href }),
        shortCircuit: true,
      };
    }
    if (path.endsWith('/ReaderControlTtsContent.ets')) {
      const full = readFileSync(fileURLToPath(parsed), 'utf8');
      const marker = '\nconst EMPTY_PANEL:';
      const idx = full.indexOf(marker);
      assert.ok(idx > 0, `missing marker ${marker}`);
      const prefix = full.slice(0, idx);
      return {
        format: 'module',
        source: stripTypeScriptTypes(prefix, { mode: 'strip', sourceUrl: parsed.href }),
        shortCircuit: true,
      };
    }
    if (path.endsWith('/SourceJourneySurface.ets')) {
      const full = readFileSync(fileURLToPath(parsed), 'utf8');
      const marker = '\n@Component\nstruct SourceActionButton';
      const idx = full.indexOf(marker);
      assert.ok(idx > 0, `missing marker ${marker}`);
      const prefix = full.slice(0, idx);
      return {
        format: 'module',
        source: stripTypeScriptTypes(prefix, { mode: 'strip', sourceUrl: parsed.href }),
        shortCircuit: true,
      };
    }
    return undefined;
  },
});

const fontLoadHost = await import('../../entry/src/main/ets/ui/platform/ReaderFontLoadHost.ts');
const readerFonts = await import('../../entry/src/main/ets/ui/foundation/ReaderFonts.ets');
const fontFamilies = await import('../../foundation-contracts/src/main/ets/contracts/ReaderFontFamilies.ts');
const appearanceState = await import('../../entry/src/main/ets/features/reading/application/ReaderAppearanceState.ts');
const renderStyle = await import('../../entry/src/main/ets/features/reading/ui/ReaderAppearanceRenderStyle.ts');
const bottomSheet = await import('../../entry/src/main/ets/ui/surfaces/ReaderBottomSheet.ets');
const directorySurface = await import('../../entry/src/main/ets/features/reading/ui/ReaderDirectoryNavigationSurface.ets');
const ttsContent = await import('../../entry/src/main/ets/features/reading/ui/ReaderControlTtsContent.ets');
const sourceSurface = await import('../../entry/src/main/ets/features/source/ui/SourceJourneySurface.ets');
const { ReaderTtsSessionCoordinator } = await import('../../entry/src/main/ets/features/reading/application/ReaderTtsSessionCoordinator.ts');

test('U-P0-1: distinguishes missing fallback fonts from loaded fonts and discloses system substitution', async () => {
  readerFonts.configureReaderFontsRoot('/sandbox/files');
  fontProbeState.access = (): boolean => false;
  fontProbeState.loadError = undefined;

  const family = fontFamilies.READER_FONT_NOTO_SERIF_SC_REGULAR;
  assert.equal((readerFonts as Record<string, unknown>).readerFontFamilyStatus(family), 'pending');

  // Missing external font file triggers fallback marker, never real load.
  await readerFonts.prepareReaderFontFamily(family);
  assert.equal(readerFonts.readerFontFamilyReady(family), true);
  assert.equal(readerFonts.readerFontFamilyLoaded(family), false);
  assert.equal((fontLoadHost as Record<string, unknown>).readerFontLoadStatus(family), 'fallback');
  assert.equal((readerFonts as Record<string, unknown>).readerFontFamilyStatus(family), 'fallback');
  assert.equal((readerFonts as Record<string, unknown>).readerFontFamilyStatus(fontFamilies.READER_FONT_HARMONYOS_SANS), 'loaded');

  // Present external font whose native check resolves transitions to loaded.
  const loadedFamily = fontFamilies.READER_FONT_LXGW_WENKAI_LITE;
  readerFonts.configureReaderFontsRoot('/sandbox/files');
  fontProbeState.access = (path: string): boolean => path.endsWith('LXGWWenKaiLite-Regular.ttf');
  fontProbeState.loadError = undefined;
  await readerFonts.prepareReaderFontFamily(loadedFamily);
  assert.equal((readerFonts as Record<string, unknown>).readerFontFamilyStatus(loadedFamily), 'loaded');
  assert.equal(readerFonts.readerFontFamilyLoaded(loadedFamily), true);

  // Present external font whose native check rejects catches cleanly and falls back.
  const failingFamily = fontFamilies.READER_FONT_ZHUQUE_FANGSONG;
  readerFonts.configureReaderFontsRoot('/sandbox/files');
  fontProbeState.access = (path: string): boolean => path.endsWith('ZhuqueFangsong-Regular.ttf');
  fontProbeState.loadError = new Error('corrupt sfnt');
  await readerFonts.prepareReaderFontFamily(failingFamily);
  assert.equal((readerFonts as Record<string, unknown>).readerFontFamilyStatus(failingFamily), 'fallback');
  assert.equal(readerFonts.readerFontFamilyLoaded(failingFamily), false);
  fontProbeState.loadError = undefined;

  // Previously fallback external font clears fallback once a checked native load succeeds.
  await (fontLoadHost as Record<string, unknown>).loadReaderFontChecked(family, 'file:///sandbox/files/fonts/NotoSerifSC-Regular.ttf');
  assert.equal((readerFonts as Record<string, unknown>).readerFontFamilyStatus(family), 'loaded');
  assert.equal(readerFonts.readerFontFamilyLoaded(family), true);

  // Reset status check semantics for notice assertions using a still-fallback font.
  const serifSnap = appearanceState.setReaderAppearanceFont(appearanceState.createDefaultReaderAppearanceSnapshot(), 'serif');
  assert.equal((renderStyle as Record<string, unknown>).readerAppearanceRenderFontFamily(failingFamily, false), fontFamilies.READER_FONT_HARMONYOS_SANS);
  assert.equal((renderStyle as Record<string, unknown>).readerAppearanceRenderFontFamily(failingFamily, true), failingFamily);
  assert.equal((renderStyle as Record<string, unknown>).readerAppearanceFontSlotDisplayStatus('import', 'fallback'), 'action');
  assert.equal((renderStyle as Record<string, unknown>).readerAppearanceFontSlotDisplayStatus('serif', 'fallback'), 'fallback');
  const notice = (renderStyle as Record<string, unknown>).readerAppearanceFontFallbackNotice(serifSnap, 'fallback', 1) as string;
  assert.match(notice, /宋体/);
  assert.match(notice, /系统字体/);
  assert.match(notice, /\.ttf|\.otf/);

  // Cold-start race guard: prepareReaderFontFamily must leave ReaderCustom_* pending
  // until ReaderCustomFontHost.registerPersisted runs (EntryAbility checks it afterwards).
  const customFamily = 'ReaderCustom_deadbeef01234567';
  assert.equal((readerFonts as Record<string, unknown>).readerFontFamilyStatus(customFamily), 'pending');
  await readerFonts.prepareReaderFontFamily(customFamily);
  assert.equal((readerFonts as Record<string, unknown>).readerFontFamilyStatus(customFamily), 'pending');
  assert.equal((fontLoadHost as Record<string, unknown>).readerFontLoadStatus(customFamily), 'pending');
  assert.equal(readerFonts.readerFontFamilyLoaded(customFamily), false);
});

test('X-P1-5: directory open scroll does not lock flat mode, novel search starts at top, and novel scrollbar is enabled', () => {
  assert.equal((directorySurface as Record<string, unknown>).shouldStartDirectoryFilterAtTop(false, false, '主角', '["",true]', '["主角",true]'), true);
  assert.equal((directorySurface as Record<string, unknown>).shouldStartDirectoryFilterAtTop(false, false, '', '["主角",true]', '["",true]'), false);
  assert.equal((directorySurface as Record<string, unknown>).shouldStartDirectoryFilterAtTop(false, true, '主角', '["",true]', '["主角",true]'), false);
  assert.equal((directorySurface as Record<string, unknown>).shouldStartDirectoryFilterAtTop(true, false, '', '["主角",true]', '["",true]'), true);
});

test('X-P1-11: ReaderBottomSheet unifies cover drag dismiss, nestedScroll, and clamped toast; SourceJourneySurface avoids IME clipping', () => {
  assert.equal((bottomSheet as Record<string, unknown>).shouldDismissSheetPullDown(80, 0), true);
  assert.equal((bottomSheet as Record<string, unknown>).shouldDismissSheetPullDown(20, 700), true);
  assert.equal((bottomSheet as Record<string, unknown>).shouldDismissSheetPullDown(20, 100), false);
  assert.equal((bottomSheet as Record<string, unknown>).shouldDismissSheetPullDown(0, 900), false);
  assert.equal((bottomSheet as Record<string, unknown>).clampSheetToastBottomOffset(220, 180), 132);
  assert.equal((bottomSheet as Record<string, unknown>).clampSheetToastBottomOffset(40, 400), 40);

  const compactEditorH = (sourceSurface as Record<string, unknown>).resolveSourceEditorAreaHeight(220, 1, true) as number;
  const largeFontEditorH = (sourceSurface as Record<string, unknown>).resolveSourceEditorAreaHeight(260, 1.4, true) as number;
  const tallEditorH = (sourceSurface as Record<string, unknown>).resolveSourceEditorAreaHeight(800, 1, false) as number;
  assert.equal(tallEditorH, 340);
  assert.ok(compactEditorH >= 120 && compactEditorH < 200, `expected compact height in [120,200), got ${compactEditorH}`);
  assert.ok(largeFontEditorH >= 120 && largeFontEditorH <= compactEditorH + 10);
});

test('X-P1-6: TTS displays live remaining countdown with honest pause/call semantics and replays chapter start on previous', async () => {
  assert.equal((ttsContent as Record<string, unknown>).readerControlTtsRemainingSeconds(100_000, 35_200), 65);
  assert.equal((ttsContent as Record<string, unknown>).readerControlTtsRemainingSeconds(100_000, 120_000), 0);
  assert.equal(
    (ttsContent as Record<string, unknown>).readerControlTtsTimerDisplay('duration', 25, 0, 125_000 + 1000, 'playing', 1000),
    '剩余 02:05',
  );
  assert.equal(
    (ttsContent as Record<string, unknown>).readerControlTtsTimerDisplay('duration', 25, 0, undefined, 'paused', 1000, true, 125_000),
    '剩余 02:05 · 已暂停',
  );
  assert.equal(
    (ttsContent as Record<string, unknown>).readerControlTtsTimerDisplay('duration', 25, 0, 125_000 + 1000, 'paused', 1000),
    '剩余 02:05 · 已暂停',
  );
  const note = (ttsContent as Record<string, unknown>).readerControlTtsTimerSemanticNote('duration', undefined, 'interrupted', true, 125_000) as string;
  assert.match(note, /同步暂停/);
  assert.match(note, /恢复朗读/);
  assert.match(note, /暂停|中断/);

  // Real ReaderTtsSessionCoordinator behavior at chapter start (slice 0):
  let listener: ((event: Record<string, unknown>) => void) | undefined;
  const spoken: Array<Record<string, unknown>> = [];
  const seeks: number[] = [];
  const plan = {
    slices: [
      { index: 0, text: '第一句', charStart: 0, charEnd: 3 },
      { index: 1, text: '第二句', charStart: 3, charEnd: 6 },
    ],
  };
  let queue = { state: 'playing', currentSliceIndex: 0, totalSlices: 2, consecutiveFailures: 0, failureLimit: 3, drainBehavior: 'stop' };
  const gateway = {
    getConfig: async () => ({ engine: 'system' }),
    slice: async () => plan,
    play: async (_p: unknown, idx: number) => { queue = { ...queue, state: 'playing', currentSliceIndex: idx }; return queue; },
    pause: async () => { queue = { ...queue, state: 'paused' }; return queue; },
    resume: async () => { queue = { ...queue, state: 'playing' }; return queue; },
    stop: async () => { queue = { ...queue, state: 'stopped' }; return queue; },
    previous: async () => { throw new Error('must not call core previous at slice 0'); },
    skip: async () => { queue = { ...queue, currentSliceIndex: 1 }; return queue; },
    seek: async (_c: unknown, idx: number) => { seeks.push(idx); queue = { ...queue, currentSliceIndex: idx }; return queue; },
    setRate: async () => queue,
    chapterPlan: async () => ({ next: undefined, drainBehavior: 'stop' }),
    reportCallback: async (_c: unknown, idx: number, status: string) => ({
      callbackDisposition: 'applied',
      failureAction: 'stop',
      snapshot: { ...queue, currentSliceIndex: idx, state: status === 'done' ? 'playing' : queue.state },
    }),
  };
  const host = {
    setEventListener(cb: (event: Record<string, unknown>) => void) { listener = cb; },
    clearEventListener() { listener = undefined; },
    selectEngine: async () => true,
    probe: async () => ({ available: true }),
    activateAudioSession: async () => {},
    deactivateAudioSession: async () => {},
    setBackgroundPlaybackEnabled() {},
    updateMediaMetadata() {},
    publishPlaybackState() {},
    stop: async () => {},
    speak: async (req: Record<string, unknown>) => { spoken.push(req); },
  };
  const coordinator = new ReaderTtsSessionCoordinator(gateway as never, host as never);
  try {
    await coordinator.start({
      chapter: { sourceId: 's', bookId: 'b', chapterIndex: 0, chapterTitle: '第一章' },
      content: '第一句第二句',
      contentVersion: 'v1',
      scalarPosition: 0,
    });
    listener?.({ type: 'start', requestId: spoken[0].requestId });
    await coordinator.whenSettled();
    assert.equal(coordinator.getState().sliceIndex, 0);

    // Must replay slice 0 instead of rejecting '朗读段落位置不可用'.
    await coordinator.previous();
    assert.equal(spoken.length, 2, 'previous at slice 0 must replay the first sentence');
    assert.equal(spoken[1].text, '第一句');
    assert.deepEqual(seeks, [0]);
    assert.equal(coordinator.getState().errorMessage, undefined);

    // Paused previous at slice 0 keeps cursor at 0 without throwing.
    await coordinator.pause();
    await coordinator.previous();
    assert.equal(coordinator.getState().status, 'paused');
    assert.equal(coordinator.getState().sliceIndex, 0);

    // Out-of-bounds seek still rejects (negative control).
    await assert.rejects(() => coordinator.seek(-1), /朗读段落位置不可用/);
    await assert.rejects(() => coordinator.seek(99), /朗读段落位置不可用/);
  } finally {
    await coordinator.dispose();
  }
});
