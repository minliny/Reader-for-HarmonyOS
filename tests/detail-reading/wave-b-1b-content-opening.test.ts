// Node pre-check for Wave B sub-batch 1B (A1-2, A1-3, A1-10, A1-14).
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  READING_COMMON_SPECIFIERS,
  READING_COMMON_SUFFIXES,
  STRICT_ABILITY_KIT_STUB,
  STRICT_ARKUI_FRAME_CALLBACK_STUB,
  STRICT_ARKUI_WINDOW_METRICS_STUB,
  STRICT_BASIC_SERVICES_DEVICE_STUB,
  STRICT_HILOG_STUB,
  createStrictOhosUtilStub,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  loadEts: true,
  stripEtsDecorators: true,
  suffixes: READING_COMMON_SUFFIXES,
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '@ohos.util': createStrictOhosUtilStub({ uuidMode: 'sequence' }),
    '@kit.ArkUI': `${STRICT_ARKUI_FRAME_CALLBACK_STUB}\n${STRICT_ARKUI_WINDOW_METRICS_STUB}`,
    '@kit.BasicServicesKit': STRICT_BASIC_SERVICES_DEVICE_STUB,
    '@kit.AbilityKit': STRICT_ABILITY_KIT_STUB,
    '@ohos.hilog': STRICT_HILOG_STUB,
    '@ohos.curves': 'export default { cubicBezierCurve: () => ({ interpolate: (p) => p }) };',
    '@ohos.arkui.node': 'export const typeNode = {}; export const LengthMetrics = { vp: (v) => v, fp: (v) => v, px: (v) => v };',
    '@ohos.arkui.UIContext': 'export class UIContext {}',
    '@ohos.vibrator': 'export default { startVibration() {} };',
    'libreader_bookturn_napi.so': 'export default {};',
    '../../../ui/foundation/MotionSpec': 'export function motionAnimateParam() { return {}; } export function readerMotionStandardCurve() { return {}; }',
    '../../../ui/foundation/ReaderMotionClock': 'export function readerMotionNowMs() { return 0; }',
    '../../../ui/foundation/ReaderMotionPolicy': 'export function readerMotionReducedFadeParam(fn) { fn?.(); return {}; }',
    '../../../ui/foundation/ReaderThemeRegistry': 'export function readerAppColor() { return "#000"; } export function readerThemeDefinition() { return { scheme: "day", paperStart: "#fff", ink: "#000" }; }',
    '../../../ui/foundation/ReaderKeyboardBack': 'export function readerControlKeyboardVisible() { return false; }',
    '../../../ui/foundation/ReaderTransitionSignals': 'export function readerBeginTransition() {} export function readerTransitionsEnabled() { return false; }',
    '../../../ui/foundation/ReaderFonts': 'export function readerRegisteredFontFamily(_f, family) { return family; }',
    '../../../ui/platform/ReaderNativeAlertWindow': 'export class ReaderNativeAlertWindow { static isPresented() { return false; } }',
    '../application/ReadingPlatformBridge': 'export function readerHardwareKeyboardShortcut() { return undefined; }',
  },
  load(url) {
    if (url.endsWith('/HarmonyCapabilityProbe.ets')) {
      return { format: 'module', shortCircuit: true, source: 'export function readerSupportsNativeMaterial() { return false; } export function readerNativeMaterialPreset() { return undefined; } export function harmonyApiVersion() { return 12; }\n' };
    }
    if (url.endsWith('/ReaderSharePresentation.ets')) {
      return { format: 'module', shortCircuit: true, source: 'export function readerQuoteCard() {}\nexport class ReaderQuoteCardModel {}\n' };
    }
    if (url.endsWith('/ReaderNativeTextMeasurement.ets')) {
      return { format: 'module', shortCircuit: true, source: 'export const READER_CHAPTER_TITLE_FONT_SIZE_FP = 24;\nexport class ReaderNativeTextMeasurement {}\n' };
    }
    if (url.endsWith('/ReaderReadingMeasurementNative.ets')) {
      return { format: 'module', shortCircuit: true, source: 'export class ReaderReadingMeasurementNative {}\nexport function readerMeasureNativePage() {}\nexport function readerMeasureNativeLineMetrics() {}\nexport function readerMeasureNativeParagraphHeight() {}\n' };
    }
    if (url.endsWith('/ReaderNativeParagraph.ets')) {
      return { format: 'module', shortCircuit: true, source: 'export class ReaderNativeParagraphResources {}\nexport class ReaderNativeParagraphController {}\n' };
    }
    return undefined;
  },
});

const { ReaderChapterSessionController } =
  await import('../../entry/src/main/ets/features/reading/ui/ReaderChapterSessionController.ets');
const { ReaderPaginationController } =
  await import('../../entry/src/main/ets/features/reading/ui/ReaderPaginationController.ets');
hooks.deregister();

test('A1-2: reloadCurrentChapter defers during settlement via deferReplaceReload and re-samples scope after settlement', () => {
  let scopedCall: unknown[] | undefined;
  let openCall: unknown[] | undefined;
  let deferredReloads = 0;

  const ctrl = Object.create(ReaderChapterSessionController.prototype) as Record<string, unknown>;
  ctrl.mountedState = true;
  ctrl.exitingState = false;
  ctrl.activeChapterIndex = () => 3;
  ctrl.currentAnchorScalar = () => 420;
  ctrl.openChapterByIndex = (...args: unknown[]) => { openCall = args; };
  ctrl.effects = {
    deferReplaceReload: () => { deferredReloads += 1; },
  };
  ctrl.ctx = {
    renderState: {
      pageTurn: { pageTurnSettlementActive: true },
      published: {
        currentChapter: {
          sourceId: 's1',
          bookId: 'b1',
          chapterIndex: 3,
          bodyVersion: 'body-v2',
          processingVersion: 'proc-v1',
          directoryTargetProof: { token: 'proof-1' },
        },
      },
    },
    route: {
      positionContextForScope: (...args: unknown[]) => {
        scopedCall = args;
        return { kind: 'requested', scope: args[0], proof: args[3] };
      },
    },
  };

  (ctrl as { reloadCurrentChapter: (r: string) => void }).reloadCurrentChapter('conversion');
  assert.equal(deferredReloads, 1);
  assert.equal(openCall, undefined);

  // After settlement finishes, re-sample current chapter/offset and open with scope + refreshContent.
  const rs = ctrl.ctx as {
    renderState: {
      pageTurn: { pageTurnSettlementActive: boolean };
      published: { currentChapter: { chapterIndex: number } };
    };
  };
  rs.renderState.pageTurn.pageTurnSettlementActive = false;
  rs.renderState.published.currentChapter.chapterIndex = 4;
  ctrl.activeChapterIndex = () => 4;
  ctrl.currentAnchorScalar = () => 18;
  (ctrl as { reloadCurrentChapter: (r: string) => void }).reloadCurrentChapter('conversion');
  assert.deepEqual(scopedCall?.[0], {
    sourceId: 's1',
    bookId: 'b1',
    chapterIndex: 4,
    bodyVersion: 'body-v2',
    processingVersion: 'proc-v1',
  });
  assert.equal(openCall?.[0], 4);
  assert.equal(openCall?.[1], 18);
  assert.equal(openCall?.[2], 'conversion');
  assert.equal(openCall?.[6], true);
});

test('A1-3: restoreDisplayedChapterSelection restores published & materialized tokens for displayed chapter', () => {
  const published = {
    currentChapter: { chapterIndex: 2 },
    currentPage: { startScalar: 10 },
    publishedSelectionToken: 4,
    materializedSelectionToken: 4,
  };
  const ctrl = Object.create(ReaderChapterSessionController.prototype) as Record<string, unknown>;
  ctrl.continuousEntryChapter = { chapterIndex: 5 };
  ctrl.ctx = {
    renderState: {
      published,
      session: { loadingChapterIndex: 5 },
    },
  };

  const restored = (ctrl as { restoreDisplayedChapterSelection: (s: number) => boolean }).restoreDisplayedChapterSelection(5);
  assert.equal(restored, true);
  assert.equal(published.publishedSelectionToken, 5);
  assert.equal(published.materializedSelectionToken, 5);
  assert.equal((ctrl.ctx as { renderState: { session: { loadingChapterIndex: unknown } } }).renderState.session.loadingChapterIndex, undefined);
  assert.equal(ctrl.continuousEntryChapter, undefined);
});

test('A1-10: hot bookmark observer forwards positionScope and directoryTargetProof', () => {
  const anchor = {
    chapterIndex: 7,
    chapterOffset: 123,
    positionScope: { sourceId: 's1', bookId: 'b1', chapterIndex: 7, bodyVersion: 'bv', processingVersion: 'pv' },
    directoryTargetProof: { token: 'dir-proof' },
  };
  let scopedArgs: unknown[] | undefined;
  let openArgs: unknown[] | undefined;

  const ctrl = Object.create(ReaderChapterSessionController.prototype) as Record<string, unknown>;
  ctrl.mountedState = true;
  ctrl.readyState = true;
  ctrl.lastRequestedBookmark = undefined;
  ctrl.openChapterByIndex = (...args: unknown[]) => { openArgs = args; };
  ctrl.ctx = {
    route: {
      requestedBookmarkAnchor: () => anchor,
      positionContextForScope: (...args: unknown[]) => {
        scopedArgs = args;
        return { built: true, args };
      },
    },
  };

  (ctrl as { onRequestedBookmarkAnchorChanged: () => void }).onRequestedBookmarkAnchorChanged();
  assert.deepEqual(scopedArgs, [anchor.positionScope, 7, 123, anchor.directoryTargetProof]);
  assert.equal(openArgs?.[0], 7);
  assert.equal(openArgs?.[1], 123);
  assert.equal(openArgs?.[2], 'bookmark');
  assert.deepEqual(openArgs?.[5], { built: true, args: scopedArgs });
});

test('A1-14: publishPageRenderState clears stale continuousProjection in paged mode', () => {
  let cleared = 0;
  const published = {
    currentPage: undefined,
    currentChapter: undefined,
    publishedSelectionToken: 1,
    renderedBookId: 'b1',
    renderedChapterIndex: 0,
    renderedPageStartScalar: 0,
    currentLayoutMap: undefined,
    continuousProjection: { clear: () => { cleared += 1; } },
    chapterStartsAt: () => false,
  };
  const ctrl = Object.create(ReaderPaginationController.prototype) as Record<string, unknown>;
  ctrl.published = published;
  ctrl.physicalPagination = { index: { retainChapterWindow: () => 0 } };
  ctrl.syncPublishedState = () => {};
  ctrl.retainNativeParagraphResources = () => {};
  ctrl.resolvePageImagePixels = () => {};
  ctrl.effects = { onPagePublished: () => {} };
  ctrl.ctx = {
    route: { reduceMotion: () => false, bookId: () => 'b1' },
    renderState: {
      pageTurn: { pageTurnSettlementActive: false, visibleFragments: [], pageTurnRenderRevision: 0 },
      chrome: { chapterTitle: '', showChapterTitle: false },
      noAnimationPageTurn: () => false,
      continuousActive: () => false,
    },
  };

  (ctrl as { publishPageRenderState: (p: unknown, c: unknown, s: number) => void }).publishPageRenderState(
    { startScalar: 0, fragments: [] },
    { sourceId: 's1', bookId: 'b1', chapterIndex: 1, chapterTitle: 'Ch 2' },
    2,
  );
  assert.equal(cleared, 1);
});
