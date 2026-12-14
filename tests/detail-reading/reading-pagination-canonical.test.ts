import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createDefaultReaderAppearanceSnapshot } from '../../entry/src/main/ets/features/reading/application/ReaderAppearanceState.ts';
import { ReaderDirectoryJumpProof } from '../../entry/src/main/ets/features/reading/application/ReaderDirectoryJumpProof.ts';
import {
  ReadingChapterWindow,
  type ReadingSessionChapter,
} from '../../entry/src/main/ets/features/reading/application/ReadingChapterWindow.ts';
import { ParagraphRange } from '../../entry/src/main/ets/features/reading/application/ReadingMeasurementFacts.ts';
import {
  ReadingPaginationPrefix,
  type ReadingPaginationKey,
} from '../../entry/src/main/ets/features/reading/application/ReadingPaginationIndex.ts';
import { readingChapterLayoutMap } from '../../entry/src/main/ets/features/reading/application/ReadingSurfaceLayoutMap.ts';
import { ReaderPageChromeSnapshot } from '../../entry/src/main/ets/features/reading/presentation/ReaderPageChromeModel.ts';
import type {
  PreparedReaderPageTurn as PreparedReaderPageTurnType,
} from '../../entry/src/main/ets/features/reading/presentation/ReaderPagePresentationModels.ets';
import {
  READING_COMMON_SPECIFIERS,
  READING_COMMON_SUFFIXES,
  STRICT_ABILITY_KIT_STUB,
  STRICT_ARKUI_FRAME_CALLBACK_STUB,
  STRICT_ARKUI_WINDOW_METRICS_STUB,
  STRICT_BASIC_SERVICES_DEVICE_STUB,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const testHarness = {
  nowMs: 1000,
  charsPerLine: 27,
  lineHeightVp: 25,
  titleHeightVp: 12,
  onMeasureParagraph: undefined as ((text: string) => void) | undefined,
  onPackForward: undefined as (() => 'waiting' | undefined) | undefined,
};

const g = globalThis as unknown as {
  __paginationTestHarness: typeof testHarness;
};
g.__paginationTestHarness = testHarness;

const readingMeasurementNativeStub = `
  import { READER_MEASUREMENT_BATCH_PARAGRAPHS, READER_MEASUREMENT_BATCH_UTF16, reverseReadingBatchStart } from ${JSON.stringify(new URL('../../entry/src/main/ets/features/reading/application/ReadingMeasurementFacts.ts', import.meta.url).href)};
  import { collectForwardMeasuredLines, collectReverseMeasuredLines, ReaderNativeLineExtents } from ${JSON.stringify(new URL('../../entry/src/main/ets/features/reading/application/ReadingMeasuredLineTraversal.ts', import.meta.url).href)};
  import { ReadingSurfaceLayoutMap } from ${JSON.stringify(new URL('../../entry/src/main/ets/features/reading/application/ReadingSurfaceLayoutMap.ts', import.meta.url).href)};
  import { ReadingSurfacePageFragment } from ${JSON.stringify(new URL('../../entry/src/main/ets/features/reading/presentation/ReadingPhysicalPageModels.ets', import.meta.url).href)};

  let recipeSerial = 0;

  function buildGeometry(text, charsPerLine, lineHeightVp) {
    const lines = [];
    let offset = 0;
    let top = 0;
    while (offset < text.length) {
      const end = Math.min(text.length, offset + charsPerLine);
      lines.push({
        startIndex: offset,
        endIndex: end,
        height: lineHeightVp,
        topHeight: top,
        width: 300,
        baseline: top + lineHeightVp * 0.8,
      });
      top += lineHeightVp;
      offset = end;
    }
    return lines;
  }

  export class ReaderReadingMeasurementNative {
    constructor(surface, _resources, run) {
      this.surface = surface;
      this.run = run;
      this.chapterRanges = [];
      this.batch = [];
      this.nextRangeIndex = 0;
      this.firstRangeStartScalar = 0;
      this.titleRecipe = undefined;
      this.measuredTitleHeight = 0;
    }
    clear() {}
    get hasBatch() { return this.batch.length > 0; }
    clearBatch() { this.batch.length = 0; }
    resetTitle() { this.titleRecipe = undefined; this.measuredTitleHeight = 0; }
    title() { return this.titleRecipe; }
    titleHeight() { return this.measuredTitleHeight; }
    startForward(ranges, offset) {
      let low = 0;
      let high = Math.max(0, ranges.length - 1);
      while (low < high) {
        const mid = (low + high) >> 1;
        if (offset < ranges[mid].endScalar) high = mid;
        else low = mid + 1;
      }
      this.nextRangeIndex = low;
      this.firstRangeStartScalar = offset;
    }
    previousRangeIndex(ranges, endScalar) {
      if (ranges.length === 0 || ranges[0].startScalar >= endScalar) return -1;
      let low = 0;
      let high = ranges.length - 1;
      while (low < high) {
        const mid = (low + high + 1) >> 1;
        if (ranges[mid].startScalar < endScalar) low = mid;
        else high = mid - 1;
      }
      return low;
    }
    prepareForward(content, ranges) {
      this.clearBatch();
      let totalUtf16 = 0;
      while (this.nextRangeIndex < ranges.length && this.batch.length < READER_MEASUREMENT_BATCH_PARAGRAPHS) {
        const range = ranges[this.nextRangeIndex];
        const startScalar = Math.max(range.startScalar, this.firstRangeStartScalar);
        const utf16Length = range.endUtf16 - range.startUtf16;
        if (startScalar >= range.endScalar || utf16Length <= 0) {
          this.nextRangeIndex += 1;
          this.firstRangeStartScalar = 0;
          continue;
        }
        if (this.batch.length > 0 && totalUtf16 + utf16Length > READER_MEASUREMENT_BATCH_UTF16) break;
        const text = content.substring(range.startUtf16, range.endUtf16);
        this.batch.push({
          id: range.id + ':' + startScalar,
          rangeIndex: this.nextRangeIndex,
          text,
          chapterStartScalar: range.startScalar,
          layoutMap: new ReadingSurfaceLayoutMap(text),
          requestedStartScalar: startScalar,
          lines: undefined,
        });
        totalUtf16 += utf16Length;
        this.nextRangeIndex += 1;
        this.firstRangeStartScalar = 0;
      }
      return this.hasBatch;
    }
    preparePrevious(content, ranges, index) {
      if (index < 0) return undefined;
      this.clearBatch();
      const first = reverseReadingBatchStart(ranges, index);
      for (let i = index; i >= first; i -= 1) {
        const range = ranges[i];
        const text = content.substring(range.startUtf16, range.endUtf16);
        this.batch.push({
          id: range.id,
          rangeIndex: i,
          text,
          chapterStartScalar: range.startScalar,
          layoutMap: new ReadingSurfaceLayoutMap(text),
          requestedStartScalar: range.startScalar,
          lines: undefined,
        });
      }
      return first - 1;
    }
    beginBatch(_titleRequired, _title) {
      for (const p of this.batch) p.lines = undefined;
    }
    readUnicode() {
      return {
        count: 1,
        readLine: () => ({ startIndex: 0, endIndex: 4, height: 25, topHeight: 0, width: 100, baseline: 20 }),
      };
    }
    captureTitle(required, title, _fail) {
      if (!required) {
        this.measuredTitleHeight = 0;
        this.run.clearTitle();
        return true;
      }
      if (this.titleRecipe !== undefined) return true;
      const h = globalThis.__paginationTestHarness;
      this.measuredTitleHeight = h.titleHeightVp;
      this.titleRecipe = {
        key: 'native-title-' + (++recipeSerial),
        text: title(),
        startScalar: 0,
        firstLine: 0,
        lastLine: 0,
        style: {},
      };
      return true;
    }
    advanceBatch(page, knownEnd, consume, prepareNext) {
      return page.advanceMeasuredReadingBatch(this.batch, {
        paragraphStart: (p) => p.chapterStartScalar,
        knownEnd,
        consumeParagraph: consume,
        releaseMeasurement: () => {},
        prepareNextBatch: prepareNext,
      });
    }
    packForward(paragraph, _paragraphIndex, page, host) {
      const h = globalThis.__paginationTestHarness;
      const override = h.onPackForward?.();
      if (override === 'waiting') return 'waiting';
      if (paragraph.lines === undefined) {
        h.onMeasureParagraph?.(paragraph.text);
        paragraph.lines = buildGeometry(paragraph.text, h.charsPerLine, h.lineHeightVp);
      }
      const extents = new ReaderNativeLineExtents((idx) => ({
        top: paragraph.lines[idx].topHeight,
        bottom: paragraph.lines[idx].topHeight + paragraph.lines[idx].height,
      }));
      const requestedLocal = Math.max(0, paragraph.requestedStartScalar - paragraph.chapterStartScalar);
      const requestedUtf16 = paragraph.layoutMap.utf16ForScalar(requestedLocal);
      const lines = collectForwardMeasuredLines(paragraph.layoutMap, paragraph.chapterStartScalar, paragraph.lines.length, requestedUtf16, {
        lineEndUtf16: (idx) => paragraph.lines[idx].endIndex,
        readLine: (idx) => paragraph.lines[idx],
        exceedsCapacity: (first, last) => !host.enumeratePredecessor && extents.height(first, last) > host.bodyCapacity(),
      });
      let recipe = undefined;
      return page.admitForwardMeasuredLines(lines, {
        knownEnd: host.knownEnd,
        isParagraphStart: true,
        capacity: host.bodyCapacity,
        paragraphSpacing: () => this.surface.appearance().paragraphSpacing,
        spanHeight: (first, last) => extents.height(first, last),
        appendLine: (line, height, isParagraphStart, firstNativeLine) => {
          if (recipe === undefined) {
            recipe = {
              key: 'native-para-' + (++recipeSerial),
              text: paragraph.text,
              startScalar: paragraph.chapterStartScalar,
              firstLine: line.lineIndex,
              lastLine: line.lineIndex,
              style: {},
            };
          }
          recipe.lastLine = line.lineIndex;
          const fragment = new ReadingSurfacePageFragment(
            'chapter-' + host.chapterIndex + ':' + paragraph.id + ':' + line.startScalar + '-' + line.endScalar,
            recipe.text.substring(line.startUtf16, line.endUtf16),
            isParagraphStart, line.startScalar, line.endScalar, undefined, 0, undefined, height,
          );
          fragment.nativeParagraph = recipe;
          fragment.nativeParagraphFirst = firstNativeLine;
          page.appendFragment(fragment, line.startScalar, line.endScalar, height, isParagraphStart, this.surface.appearance().paragraphSpacing);
        },
      });
    }
    packReverse(paragraph, page, host) {
      const h = globalThis.__paginationTestHarness;
      if (paragraph.lines === undefined) {
        h.onMeasureParagraph?.(paragraph.text);
        paragraph.lines = buildGeometry(paragraph.text, h.charsPerLine, h.lineHeightVp);
      }
      const extents = new ReaderNativeLineExtents((idx) => ({
        top: paragraph.lines[idx].topHeight,
        bottom: paragraph.lines[idx].topHeight + paragraph.lines[idx].height,
      }));
      const lines = collectReverseMeasuredLines(paragraph.layoutMap, paragraph.chapterStartScalar, paragraph.lines.length, host.endScalar, {
        lineEndUtf16: (idx) => paragraph.lines[idx].endIndex,
        readLine: (idx) => paragraph.lines[idx],
      });
      const result = page.selectReverseMeasuredLines(
        lines,
        (first, last) => extents.height(first, last),
        host.capacityAt,
        () => this.surface.appearance().paragraphSpacing,
      );
      if (result.lines.length > 0) {
        const recipe = {
          key: 'native-para-' + (++recipeSerial),
          text: paragraph.text,
          startScalar: paragraph.chapterStartScalar,
          firstLine: result.lines[0].lineIndex,
          lastLine: result.lines[result.lines.length - 1].lineIndex,
          style: {},
        };
        const fragments = [];
        let prevH = 0;
        for (const line of result.lines) {
          const curH = extents.height(recipe.firstLine, line.lineIndex);
          const fragment = new ReadingSurfacePageFragment(
            'chapter-' + host.chapterIndex + ':' + paragraph.id + ':' + line.startScalar + '-' + line.endScalar,
            recipe.text.substring(line.startUtf16, line.endUtf16),
            line.lineIndex === 0, line.startScalar, line.endScalar, undefined, 0, undefined, curH - prevH,
          );
          fragment.nativeParagraph = recipe;
          fragment.nativeParagraphFirst = fragments.length === 0;
          fragments.push(fragment);
          prevH = curH;
        }
        page.prependFragments(fragments, result.lines[0].startScalar, result.height, this.surface.appearance().paragraphSpacing);
      }
      return result.full ? 'page-ready' : 'continue';
    }
  }
`;

const hooks = registerStrictHarmonyHooks({
  loadEts: true,
  stripEtsDecorators: true,
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '@kit.ArkUI': `${STRICT_ARKUI_FRAME_CALLBACK_STUB}\n${STRICT_ARKUI_WINDOW_METRICS_STUB}\nexport const GestureHandlingResolution = {}; export const NoneActionProposal = {};`,
    '@kit.BasicServicesKit': `${STRICT_BASIC_SERVICES_DEVICE_STUB}\nexport const settings = {}; export const pasteboard = {};`,
    '@kit.IMEKit': 'export const inputMethod = {};',
    '@kit.LocalizationKit': 'export const i18n = { System: { getAppPreferredLanguage: () => "en", getSystemLanguage: () => "en" } };',
    '@kit.MultimodalAwarenessKit': 'export const motion = {};',
    '@kit.CoreFileKit': 'export const fileIo = {}; export const fileUri = {}; export const picker = {};',
    '@kit.InputKit': 'export const KeyCode = {}; export const inputConsumer = {};',
    '@kit.AbilityKit': STRICT_ABILITY_KIT_STUB,
    '@kit.AssetStoreKit': 'export const asset = {};',
    '@ohos.arkui.UIContext': 'export class UIContext {}',
    '@ohos.systemDateTime': 'export default { TimeType: { ACTIVE: 1 }, getUptime: () => globalThis.__paginationTestHarness.nowMs };',
    '@ohos.animator': 'export default {};',
    '@ohos.curves': 'export default {};',
    '@ohos.vibrator': 'export default {};',
    '../../../app/ReaderRuntimeOwner': 'export class ReaderRuntimeOwner {}',
    '../../../app/ReaderTtsPrivacyPreferences': 'export class ReaderTtsPrivacyPreferences { static isLockScreenControlEnabled() { return false; } }',
    '../../../ui/foundation/ReaderMotionPolicy':
      'export function readerMotionReducedFadeParam() { return {}; } export function readerMotionAnimateParam() { return {}; } export function readerMotionValueDurationMs() { return 0; }',
    '../../../ui/foundation/MotionSpec':
      'export function motionAnimateParam() { return {}; } export function readerMotionStandardCurve() { return {}; }',
    '../../../ui/foundation/ReaderThemeRegistry':
      'export function readerThemeDefinition() { return { paper: "#ffffff", ink: "#000000", mutedInk: "#666666", accent: "#0066cc", surface: "#f5f5f5" }; } export function readerAppColor() { return "#000000"; }',
    '../../../ui/foundation/ReaderMotionDurationPolicy':
      'export function readerMotionValueDurationMs() { return 0; }',
    '../../../ui/surfaces/ReaderSurfaceMaterial':
      'export function defaultNavigationPreferences() { return {}; } export function readerCustomSurfacePaint() { return {}; }',
  },
  suffixes: {
    ...READING_COMMON_SUFFIXES,
    '/HarmonyCapabilityProbe': 'export function readerHarmonyCapabilities() { return { api26: false }; }',
    '/ReaderWindowCoordinator': 'export const ReaderWindowChromeStyle = {}; export class ReaderWindowCoordinator { static metrics() { return { width: 390, height: 844, densityPixels: 1, fontScale: 1 }; } }',
    '/ReaderReadingMeasurementNative': readingMeasurementNativeStub,
    '/ReaderNativeParagraph': `
      export class ReaderNativeParagraphResources {
        constructor() { this.entries = new Map(); this.released = []; }
        set(key, window, layoutMap) { this.entries.set(key, { window, layoutMap }); }
        release(key) { this.entries.delete(key); this.released.push(key); }
        retain(keys) { for (const key of [...this.entries.keys()]) { if (!keys.has(key)) this.release(key); } }
        close() { this.retain(new Set()); }
      }
    `,
    '/ReaderSharePresentation': 'export function readerQuoteSelection() {} export function readerShareSelectionMenu() {} export function exportReaderQuoteCard() {} export function readerSystemShareActions() { return []; }',
    '/BookTurnNativeBridge': `
      export const BOOK_TURN_PROFILE_AUTOMATIC = 1;
      export const BOOK_TURN_PROFILE_MANUAL = 0;
      export const BOOK_TURN_PROFILE_RAPID = 2;
      export function beginBookTurnMotion() {}
      export function bookTurnInput() {}
      export function stopBookTurnMotion() {}
      export function updateBookTurnMotionInPlace() {}
      export class BookTurnNativeEvent {}
      export class BookTurnNativeBridge {
        constructor() {
          this.session = { mount() {}, release() {}, isReady() { return false; }, clearCapturedTextures() {} };
          this.phase = 'idle';
          this.preferredDirection = 'next';
        }
        refreshViewport() {}
        invalidateTextures() {}
        releaseContent() {}
      }
    `,
    '/ReaderPageTurnStage': `
      export const READER_PAGE_TURN_SLOT_A = 'a';
      export const READER_PAGE_TURN_SLOT_B = 'b';
      export class ReaderPageTurnRenderPage {
        constructor(identity, textureIdentity, renderRevision, chapterTitle, showChapterTitle, fragments, bottomJustifyGap = 0, chrome = {}, appearance, bookmark, facingChapter, chapterIndex = -1) {
          this.identity = identity;
          this.textureIdentity = textureIdentity;
          this.renderRevision = renderRevision;
          this.chapterTitle = chapterTitle;
          this.showChapterTitle = showChapterTitle;
          this.fragments = fragments;
          this.bottomJustifyGap = bottomJustifyGap;
          this.chrome = chrome;
          this.appearance = appearance;
          this.bookmark = bookmark;
          this.facingChapter = facingChapter;
          this.chapterIndex = chapterIndex;
        }
      }
    `,
    '/ReaderPageTurnSurface': 'export {}',
    '/ReaderUIFrameCallback': 'export class ReaderUIFrameCallback { constructor(cb) { this.cb = cb; } onFrame(t) { this.cb(t); } }',
    '/ReadingSurface': 'export function ReadingSurface() {}',
    '/ReaderReadingSurfaceHost': 'export class ReaderMountedReadingScene {}',
    '/ReaderAuxiliarySessionHost': 'export class ReaderAuxiliarySessionHost {}',
    '/ReaderBrightnessSession': 'export class ReaderBrightnessSession {}',
    '/ReaderChapterSessionController': 'export class ReaderChapterSessionController {}',
    '/ReaderControlDirectoryHost': 'export class ReaderControlDirectorySession {} export function readerControlFrame() {} export function readerControlIntent() {}',
    '/ReaderControlDirectoryOperationsHost': 'export class ReaderControlDirectoryOperationsHost {}',
    '/ReaderControlLayout': 'export const READER_CONTROL_PROGRESS_MAX = 100; export const READER_CONTROL_PROGRESS_MIN = 0; export class ReaderControlGeometryHost {}',
    '/ReaderPageChromeAndContinuousController': 'export class ReaderPageChromeAndContinuousController {}',
    '/ReaderViewportAndPrefsController': 'export class ReaderViewportAndPrefsController {}',
    '/ReaderContinuousReadingStage': 'export class ReaderContinuousReadingStage {}',
    '/ReaderSessionLaunchPresentation': 'export class ReaderSessionLaunchPresentation {}',
    '/ReaderSystemShareHost': 'export function createReaderShareCopy() {} export const READER_QUOTE_CARD_MAX_BYTES = 1024; export class ReaderSystemShareHost {} export function removeReaderShareCopy() {}',
    '/ReaderHardwareKeyboard': 'export function readerHardwareKeyboardShortcut() { return undefined; }',
    '/RulesManagementGateway': 'export class RulesManagementGateway {} export class RulesMutationOwner {} export class RulesMutationError extends Error {}',
  },
  load(url) {
    const parsedUrl = new URL(url);
    if (parsedUrl.protocol === 'file:' && (parsedUrl.pathname.endsWith('.ets') || parsedUrl.pathname.endsWith('.ts'))) {
      let source = readFileSync(fileURLToPath(parsedUrl), 'utf8');
      let modified = false;
      if (parsedUrl.pathname.endsWith('/LocalReadingExperience.ets')) {
        const componentIdx = source.indexOf('@Component');
        if (componentIdx >= 0) {
          source = source.slice(0, componentIdx);
          modified = true;
        }
      }
      if (source.includes('import lazy ')) {
        source = source.replace(/\bimport\s+lazy\s+/g, 'import ');
        modified = true;
      }
      if (modified) {
        source = source.replace(/@(?:Observed|Track|State|Prop|Link|Provide|Consume|Watch|StorageLink|StorageProp|Local|Param|Once|Event)\b(?:\([^)\n]*\))?[ \t]*(?:\r?\n)?/g, '');
        return {
          format: 'module',
          source: stripTypeScriptTypes(source, { mode: 'strip', sourceUrl: parsedUrl.href }),
          shortCircuit: true,
        };
      }
    }
    return undefined;
  },
});

const {
  PreparedReaderPageTurn,
  ReaderMaterializedChapterContext,
  ReaderPageTurnTarget,
} = await import('../../entry/src/main/ets/features/reading/presentation/ReaderPagePresentationModels.ets');
const {
  PhysicalReadingPage,
  ReadingSurfacePageFragment,
} = await import('../../entry/src/main/ets/features/reading/presentation/ReadingPhysicalPageModels.ets');
const { ReaderPaginationController } =
  await import('../../entry/src/main/ets/features/reading/ui/ReaderPaginationController.ets');
const { ReaderPageTurnController } =
  await import('../../entry/src/main/ets/features/reading/ui/ReaderPageTurnController.ets');
const { ReaderPlaybackAndControlController } =
  await import('../../entry/src/main/ets/features/reading/ui/ReaderPlaybackAndControlController.ets');
const {
  readerPageOpensChapter,
  ReaderPhysicalPaginationOwner,
} = await import('../../entry/src/main/ets/features/reading/ui/ReaderPhysicalPaginationOwner.ts');
const { ReaderReadingLayoutSnapshot } =
  await import('../../entry/src/main/ets/features/reading/ui/ReaderLayoutGeometry.ts');
const { readerPageBottomJustifyGap } =
  await import('../../entry/src/main/ets/features/reading/ui/ReaderPageChromeLayout.ts');
const { ReadingRenderState } =
  await import('../../entry/src/main/ets/features/reading/ui/ReadingRenderState.ets');
const { registerRuntimeOwnerAccessors } =
  await import('../../entry/src/main/ets/app/ReaderRuntimeIdentity.ts');
const {
  currentReaderTurnRenderPage,
  preparedReaderTurnRenderPage,
} = await import('../../entry/src/main/ets/features/reading/ui/LocalReadingExperience.ets');

hooks.deregister();

function makeChapter(chapterIndex: number, content: string, options: {
  title?: string;
  documentRange?: { startScalar: number; endScalar: number; totalScalars: number };
} = {}): ReadingSessionChapter {
  return {
    sourceId: 'local',
    bookId: 'book-canonical',
    chapterIndex,
    chapterTitle: options.title ?? `Chapter ${chapterIndex}`,
    chapterUrl: `local://book-canonical/${chapterIndex}`,
    content,
    contentVersion: `ver-${chapterIndex}`,
    bodyVersion: 'body-v1',
    processingVersion: 'proc-v1',
    extractionVia: 'local',
    images: [],
    documentRange: options.documentRange,
  };
}

function createHarness(options: {
  bodyHeight?: number;
  paragraphSpacing?: number;
  navigationMode?: 'paged' | 'continuous';
  pageTransition?: 'none' | 'simulation' | 'cover' | 'slide';
  reduceMotion?: boolean;
  chapterOrder?: number[];
  fullChapters?: Map<number, ReadingSessionChapter>;
} = {}) {
  const bodyHeight = options.bodyHeight ?? 140;
  const paragraphSpacing = options.paragraphSpacing ?? 10;
  const renderState = new ReadingRenderState();
  renderState.published.mounted = true;
  renderState.published.ready = true;
  renderState.published.lifecycleGeneration = 1;
  renderState.session.mounted = true;
  renderState.chrome.appearanceSnapshot = {
    ...createDefaultReaderAppearanceSnapshot(),
    fontSize: 18,
    lineHeightMultiplier: 25 / 18,
    paragraphSpacing,
  };
  renderState.chrome.readerSettingsSnapshot = {
    ...renderState.chrome.readerSettingsSnapshot,
    navigationMode: options.navigationMode ?? 'paged',
    pageTransition: options.pageTransition ?? 'none',
    alignPageBottom: true,
  };

  const chapterWindow = new ReadingChapterWindow();
  const order = options.chapterOrder ?? [0];
  chapterWindow.configure('local', 'book-canonical', order);

  const layoutSnapshot = new ReaderReadingLayoutSnapshot(
    'compact',
    390,
    bodyHeight + 100,
    50,
    24,
    50,
    24,
    1,
  );

  const frameQueue: Array<() => void> = [];
  let frameCallbacksScheduled = 0;
  const route = {
    sourceId: () => 'local',
    bookId: () => 'book-canonical',
    bookKind: () => 'txt',
    chapterSelectionToken: () => 1,
    reduceMotion: () => options.reduceMotion === true,
    appForeground: () => true,
    windowChromeActive: () => true,
    interactionBlocked: () => false,
    controlObscured: () => false,
    externalInputCurrent: () => true,
    isReaderIdentityCurrent: () => true,
    matchesReaderIdentity: (s: string, b: string) => s === 'local' && b === 'book-canonical',
    bookmarkIdentity: () => undefined,
    uiContext: () => ({
      px2vp: (v: number) => v,
      vp2px: (v: number) => v,
      fp2px: (v: number) => v,
      getFont: () => ({}),
      postFrameCallback: (cb: { onFrame: (ts: number) => void }) => {
        frameCallbacksScheduled += 1;
        frameQueue.push(() => cb.onFrame(testHarness.nowMs * 1_000_000));
      },
    }),
  };

  const pageGeometry = {
    sessionViewportWidth: () => layoutSnapshot.viewportWidth,
    sessionViewportHeight: () => layoutSnapshot.viewportHeight,
    sessionLayout: () => layoutSnapshot,
    sessionPaginationLayoutSignature: () => 'sig-canonical-v1',
    progressLayout: () => ({
      viewportWidth: layoutSnapshot.viewportWidth,
      viewportHeight: layoutSnapshot.viewportHeight,
      fontScale: 1,
      lineHeight: 25,
    }),
    chapterKey: (state: typeof renderState, _r: unknown, _m: unknown, chIdx: number, contentVersion: string): ReadingPaginationKey => {
      const key: ReadingPaginationKey = {
        sourceId: 'local',
        bookId: 'book-canonical',
        chapterIndex: chIdx,
        layoutSignature: 'sig-canonical-v1',
        contentVersion,
      };
      state.published.chapterKeys.set(chIdx, key);
      return key;
    },
    existingChapterKey: (state: typeof renderState, _r: unknown, _m: unknown, chIdx: number): ReadingPaginationKey | undefined =>
      state.published.chapterKeys.get(chIdx),
  };

  const publishedPages: Array<{ chapterIndex: number; page: InstanceType<typeof PhysicalReadingPage> }> = [];
  const failures: Error[] = [];

  const shared = {
    chapterWindow,
    pageGeometry,
    directoryJumpProof: new ReaderDirectoryJumpProof(),
    directoryOps: {
      selection: { ticket: undefined as unknown },
      completeAfterCommit() {},
      notifyReadingReady() {},
    },
    exitProgress: {
      committed: undefined,
      acquireWrite: () => () => {},
    },
    progressProducers: {
      async persistPresented(intent: { anchor: { chapterIndex: number; chapterOffset: number }; publish: (s: unknown) => void }) {
        const stored = {
          bookId: 'book-canonical',
          chapterIndex: intent.anchor.chapterIndex,
          chapterOffset: intent.anchor.chapterOffset,
          chapterProgress: 0,
          updatedAt: testHarness.nowMs,
        };
        intent.publish(stored);
        return stored;
      },
    },
    transientFeedback: { show() {}, clear() {}, dispose() {} },
    autoPage: { retryTurn() {}, pageCommitted() {}, resumePendingTurn() {}, cancel() {} },
  };

  const ctx = {
    bookTurnComponentId: 'book-turn-test',
    route,
    renderState,
    shared,
  };

  let persistHandler: ((chapterOffset: number, chapterIndex: number) => Promise<void>) | undefined;
  const gateway = {
    hasPendingSourceSwitch: () => false,
    canPersistPresentedProgress: () => true,
    runProgressCommitSerial: (op: () => Promise<void>) => op(),
    loadProgress: async () => ({ kind: 'none' }),
    persistPresentedProgress: async (bookId: string, _title: string | undefined, anchor: { chapterIndex: number; chapterOffset: number; chapterProgress: number }) => {
      if (persistHandler) await persistHandler(anchor.chapterOffset, anchor.chapterIndex);
      return {
        bookId,
        chapterIndex: anchor.chapterIndex,
        chapterOffset: anchor.chapterOffset,
        chapterProgress: anchor.chapterProgress,
        updatedAt: testHarness.nowMs,
      };
    },
    persistCanonicalProgress: async () => { throw new Error('unexpected canonical switch persist'); },
    loadParagraphWindow: async (chapter: ReadingSessionChapter) => {
      const full = options.fullChapters?.get(chapter.chapterIndex);
      if (!full) throw new Error(`missing full chapter ${chapter.chapterIndex}`);
      return full;
    },
    resolveReadingImage: async (_c: unknown, img: unknown) => img,
    releaseReadingImage() {},
  };

  let pagination!: InstanceType<typeof ReaderPaginationController>;
  let pageTurn!: InstanceType<typeof ReaderPageTurnController>;

  pagination = new ReaderPaginationController(ctx as never, {
    session: () => gateway as never,
    loadAdjacent: (chIdx, _sel, _life, ready, fail) => {
      const ch = chapterWindow.get(chIdx) ?? options.fullChapters?.get(chIdx);
      if (ch) {
        chapterWindow.setCurrent(ch);
        ready(ch);
      } else {
        fail(new Error(`missing chapter ${chIdx}`));
      }
    },
    onMeasurementFailed: (err) => { failures.push(err); },
    onProgressConfirmed: () => {},
    commitVisibleProgress: () => {},
    onPagePublished: (chapter, page) => {
      publishedPages.push({ chapterIndex: chapter.chapterIndex, page });
    },
    onPreparedDestination: () => {},
    onReverseMeasurementFailed: () => {},
    onReversePrepared: () => {},
    onReverseCommitted: () => {},
    onFirstPagePublishing: () => {},
    onFirstPagePublished: () => {},
    onImageResolved: () => {},
    onPagePixelsUpdated: () => {},
  });

  pageTurn = new ReaderPageTurnController(
    ctx as never,
    () => {},
    () => {},
    () => {},
    {
      session: () => gateway as never,
      handoffPendingProgress: () => {},
      onProgressConfirmed: () => {},
      onChapterCommitted: () => {},
      requestCatalog: () => {},
      openNextChapter: () => {},
      retireChapterPlayback: () => {},
      requestExit: () => {},
      applyRequestedChapter: () => {},
      applyDeferredChapterSelection: () => {},
      renderPage: (prepared) => prepared === undefined
        ? currentReaderTurnRenderPage(renderState, route as never, () => new ReaderPageChromeSnapshot(), () => ({ status: 'empty', count: 0 } as never))
        : preparedReaderTurnRenderPage(renderState, prepared, () => new ReaderPageChromeSnapshot(), () => ({ status: 'empty', count: 0 } as never)),
      scheduleSpeechFollow: () => {},
      invalidateSpeechFollow: () => {},
      onPageTurnCommitted: () => {},
      openControl: () => {},
      stepContinuous: () => ({ kind: 'boundary', edge: 'end' }),
      discardAdjacentMeasurement: () => pagination.interruptAdjacentMeasurement(),
      publishDestination: (prepared) => pagination.publishPreparedDestination(prepared),
      prepareNeighbour: (target, direction, prep, sel, life, ready, fail) =>
        pagination.prepareAdjacentTarget(target, direction, prep, sel, life, ready, fail),
      measurePreviousChapter: (ch, origin, off, prepOnly, originCtx) =>
        pagination.discoverPreviousChapterLastPage(ch, origin, off, prepOnly, originCtx),
      measurePageAt: (chapter, scalar, playback) => pagination.measureNextSlice(chapter, scalar, playback),
      observeChapterTransition: () => {},
      flushDeferredImages: () => pagination.flushDeferredReadingImagePixels(),
      reprojectChapter: (ch) => pagination.reprojectChapter(ch),
    },
  );

  async function flushMicrotasksAndFrames(maxFrames = 64): Promise<number> {
    let executed = 0;
    for (let i = 0; i < maxFrames; i += 1) {
      await new Promise<void>(resolve => setImmediate(resolve));
      if (frameQueue.length === 0) break;
      const batch = frameQueue.splice(0, frameQueue.length);
      for (const fn of batch) {
        executed += 1;
        fn();
      }
      await new Promise<void>(resolve => setImmediate(resolve));
    }
    return executed;
  }

  return {
    renderState,
    route,
    shared,
    chapterWindow,
    ctx,
    pagination,
    pageTurn,
    publishedPages,
    failures,
    frameQueue,
    getFrameCallbacksScheduled: () => frameCallbacksScheduled,
    setPersistHandler: (fn: typeof persistHandler) => { persistHandler = fn; },
    flushMicrotasksAndFrames,
  };
}

test('1) 320+ char multi-paragraph chapter with \\n\\n restores at 90% to a full canonical page and sequential P1->P2 retains draft & completes index', async () => {
  testHarness.nowMs = 1000;
  testHarness.charsPerLine = 27;
  testHarness.lineHeightVp = 25;
  testHarness.titleHeightVp = 12;
  testHarness.onMeasureParagraph = undefined;
  testHarness.onPackForward = undefined;

  const content = ['A', 'B', 'C', 'D', 'E', 'F'].map(ch => ch.repeat(54)).join('\n\n');
  assert.equal(content.length, 334);
  const chapter = makeChapter(0, content);

  const hRestore = createHarness({ bodyHeight: 140, paragraphSpacing: 10 });
  hRestore.chapterWindow.setCurrent(chapter);
  const restoreTarget = Math.floor(content.length * 0.9);
  hRestore.pagination.measureAndPublishFirstPage(chapter, restoreTarget, 0.9, 1, 1);
  await hRestore.flushMicrotasksAndFrames();
  assert.deepEqual(hRestore.failures, []);
  const restoredPage = hRestore.renderState.published.currentPage!;
  assert.equal(restoredPage.startScalar, 224);
  assert.equal(restoredPage.endScalar, 334);
  assert.equal(restoredPage.fragments.length, 4);
  assert.equal(hRestore.renderState.published.paginationWork.requestedAnchor, restoreTarget);
  assert.equal(hRestore.renderState.published.paginationWork.progress, 0.9);

  const key = hRestore.ctx.shared.pageGeometry.chapterKey(hRestore.renderState, hRestore.route, undefined, 0, chapter.contentVersion);
  assert.equal(hRestore.renderState.published.physicalPagination.index.has(key), true);
  assert.deepEqual(
    hRestore.renderState.published.physicalPagination.index.findLastPage(key),
    { key, pageIndex: 2, startScalar: 224, endScalarExclusive: 334 },
  );

  const hSeq = createHarness({ bodyHeight: 140, paragraphSpacing: 10 });
  hSeq.chapterWindow.setCurrent(chapter);
  hSeq.pagination.measureAndPublishFirstPage(chapter, 0, 0, 1, 1);
  await hSeq.flushMicrotasksAndFrames();
  assert.equal(hSeq.renderState.published.currentPage!.startScalar, 0);
  assert.equal(hSeq.renderState.published.currentPage!.endScalar, 110);
  assert.ok(hSeq.renderState.published.physicalPagination.draft, 'P0 must create canonical draft');

  hSeq.pagination.measureNextSlice(chapter, 110);
  await hSeq.flushMicrotasksAndFrames();
  assert.equal(hSeq.renderState.published.currentPage!.startScalar, 112);
  assert.equal(hSeq.renderState.published.currentPage!.endScalar, 222);
  assert.ok(hSeq.renderState.published.physicalPagination.draft, 'P0->P1 must retain canonical draft');
  assert.equal(hSeq.renderState.published.physicalPagination.draft!.pageStartScalars().length, 2);

  hSeq.pagination.measureNextSlice(chapter, 222);
  await hSeq.flushMicrotasksAndFrames();
  assert.equal(hSeq.renderState.published.currentPage!.startScalar, 224);
  assert.equal(hSeq.renderState.published.currentPage!.endScalar, 334);
  assert.equal(hSeq.renderState.published.physicalPagination.draft, undefined);
  assert.equal(hSeq.renderState.published.physicalPagination.index.has(key), true);
});

test('2) #5B: no-animation turnNext/turnPrevious across \\n\\n boundaries never deadlocks or skips (both draft & 100% indexed)', async () => {
  testHarness.nowMs = 1000;
  testHarness.charsPerLine = 27;
  testHarness.lineHeightVp = 25;
  testHarness.onMeasureParagraph = undefined;
  testHarness.onPackForward = undefined;

  const content = ['A', 'B', 'C', 'D', 'E', 'F'].map(ch => ch.repeat(54)).join('\n\n');
  const chapter = makeChapter(0, content);
  const h = createHarness({ bodyHeight: 140, paragraphSpacing: 10, navigationMode: 'paged', pageTransition: 'none' });
  h.chapterWindow.setCurrent(chapter);

  h.pagination.measureAndPublishFirstPage(chapter, 0, 0, 1, 1);
  await h.flushMicrotasksAndFrames();
  assert.deepEqual([h.renderState.published.currentPage!.startScalar, h.renderState.published.currentPage!.endScalar], [0, 110]);

  assert.deepEqual(h.pageTurn.perform('next', 'manual'), { kind: 'preparing' });
  await h.flushMicrotasksAndFrames();
  assert.deepEqual([h.renderState.published.currentPage!.startScalar, h.renderState.published.currentPage!.endScalar], [112, 222]);

  assert.deepEqual(h.pageTurn.perform('previous', 'manual'), { kind: 'preparing' });
  await h.flushMicrotasksAndFrames();
  assert.deepEqual([h.renderState.published.currentPage!.startScalar, h.renderState.published.currentPage!.endScalar], [0, 110]);

  assert.deepEqual(h.pageTurn.perform('next', 'manual'), { kind: 'preparing' });
  await h.flushMicrotasksAndFrames();
  assert.deepEqual([h.renderState.published.currentPage!.startScalar, h.renderState.published.currentPage!.endScalar], [112, 222]);
  assert.deepEqual(h.pageTurn.perform('next', 'manual'), { kind: 'preparing' });
  await h.flushMicrotasksAndFrames();
  assert.deepEqual([h.renderState.published.currentPage!.startScalar, h.renderState.published.currentPage!.endScalar], [224, 334]);

  const key = h.ctx.shared.pageGeometry.chapterKey(h.renderState, h.route, undefined, 0, chapter.contentVersion);
  assert.equal(h.renderState.published.physicalPagination.index.has(key), true);
  assert.equal(h.renderState.published.physicalPagination.draft, undefined);

  assert.deepEqual(h.pageTurn.perform('previous', 'manual'), { kind: 'preparing' });
  await h.flushMicrotasksAndFrames();
  assert.deepEqual([h.renderState.published.currentPage!.startScalar, h.renderState.published.currentPage!.endScalar], [112, 222]);

  assert.deepEqual(h.pageTurn.perform('previous', 'manual'), { kind: 'preparing' });
  await h.flushMicrotasksAndFrames();
  assert.deepEqual([h.renderState.published.currentPage!.startScalar, h.renderState.published.currentPage!.endScalar], [0, 110]);

  assert.deepEqual(h.pageTurn.perform('next', 'manual'), { kind: 'preparing' });
  await h.flushMicrotasksAndFrames();
  assert.deepEqual([h.renderState.published.currentPage!.startScalar, h.renderState.published.currentPage!.endScalar], [112, 222]);

  assert.deepEqual(h.pageTurn.perform('next', 'manual'), { kind: 'preparing' });
  await h.flushMicrotasksAndFrames();
  assert.deepEqual([h.renderState.published.currentPage!.startScalar, h.renderState.published.currentPage!.endScalar], [224, 334]);
});

test('3) #5C: exactContainingPage / adjacentTarget(previous) hits indexed paragraph-end & trailing-whitespace pages, rejects non-whitespace, out-of-window, and overflow endScalar', () => {
  const physical = new ReaderPhysicalPaginationOwner<never>();
  const window = new ReadingChapterWindow();
  window.configure('local', 'book', [0, 1]);
  const ch1 = makeChapter(1, 'A'.repeat(160) + '\n\n' + 'B'.repeat(158) + '\n\n');
  const map = readingChapterLayoutMap(ch1);
  const key = (idx: number): ReadingPaginationKey => ({
    sourceId: 'local', bookId: 'book', chapterIndex: idx, layoutSignature: 'layout', contentVersion: `v${idx}`,
  });

  physical.index.recordChapter({ key: key(0), contentScalarLength: 40, pageStartScalars: [0, 20] });
  physical.index.recordChapter({ key: key(1), contentScalarLength: 322, pageStartScalars: [0, 162] });

  const makeEvidence = (startScalar: number, endScalar: number,
    gapText: (s: number, e: number) => string | undefined = (s, e) => map.sliceByScalar(s, e)) => ({
    chapterIndex: 1,
    startScalar,
    endScalar,
    window,
    currentKey: () => key(1),
    chapterKey: (idx: number) => key(idx),
    lastVisibleScalar: () => 319,
    gapText,
  });

  assert.equal(physical.adjacentTarget('previous', makeEvidence(162, 320))?.chapterOffset, 0);
  const prevChapter = physical.adjacentTarget('previous', makeEvidence(0, 160));
  assert.equal(prevChapter?.chapterIndex, 0);
  assert.equal(prevChapter?.chapterOffset, 20);
  assert.equal(physical.knownBoundary('previous', { ...makeEvidence(0, 160), window: (() => { const w = new ReadingChapterWindow(); w.configure('local', 'book', [1]); return w; })() }, () => undefined), 'start');

  assert.equal(physical.adjacentTarget('previous', makeEvidence(162, 320, () => 'xy')), undefined);
  assert.equal(physical.adjacentTarget('previous', makeEvidence(162, 320, () => undefined)), undefined);
  assert.equal(physical.adjacentTarget('previous', makeEvidence(162, 325)), undefined);
  assert.equal(physical.adjacentTarget('previous', {
    chapterIndex: 1, startScalar: 162, endScalar: 320, window,
    currentKey: () => key(1), chapterKey: key, lastVisibleScalar: () => 319,
  }), undefined);
});

test('3b) #5C: ReaderPageTurnController.adjacentEvidence hits indexed trailing-whitespace page and rejects partial out-of-window page', async () => {
  testHarness.nowMs = 1000;
  testHarness.charsPerLine = 27;
  testHarness.lineHeightVp = 25;
  testHarness.onMeasureParagraph = undefined;
  testHarness.onPackForward = undefined;

  const content = ['A', 'B', 'C', 'D'].map(ch => ch.repeat(54)).join('\n\n') + '\n\n';
  const ch0 = makeChapter(0, content);
  const h = createHarness({ bodyHeight: 140, paragraphSpacing: 10, navigationMode: 'paged', pageTransition: 'none' });
  h.chapterWindow.setCurrent(ch0);
  h.pagination.measureAndPublishFirstPage(ch0, 0, 0, 1, 1);
  await h.flushMicrotasksAndFrames();
  assert.deepEqual(h.pageTurn.perform('next', 'manual'), { kind: 'preparing' });
  await h.flushMicrotasksAndFrames();
  assert.deepEqual([h.renderState.published.currentPage!.startScalar, h.renderState.published.currentPage!.endScalar], [112, 222]);

  const k0 = h.ctx.shared.pageGeometry.chapterKey(h.renderState, h.route, undefined, 0, ch0.contentVersion);
  assert.equal(h.renderState.published.physicalPagination.index.has(k0), true);
  assert.deepEqual(h.pageTurn.perform('previous', 'manual'), { kind: 'preparing' });
  await h.flushMicrotasksAndFrames();
  assert.deepEqual([h.renderState.published.currentPage!.startScalar, h.renderState.published.currentPage!.endScalar], [0, 110]);

  h.renderState.published.currentPage = new PhysicalReadingPage([], 112, 222, 110, 140);
  const partialCh0 = makeChapter(0, content.slice(112, 222), {
    documentRange: { startScalar: 112, endScalar: 222, totalScalars: 224 },
  });
  h.renderState.published.currentChapter = partialCh0;
  h.renderState.published.currentLayoutMap = readingChapterLayoutMap(partialCh0);
  const turnOutcome = h.pageTurn.perform('previous', 'manual');
  assert.deepEqual(turnOutcome, { kind: 'preparing' });
  assert.ok(h.renderState.published.paginationWork.previousChapterMeasurement !== undefined);
  assert.equal(h.renderState.published.paginationWork.previousChapterMeasurement?.targetChapterIndex, 0);
});

test('4) #5/#5D/#5E: 4-way consistency on gap 160/161, reverse-prepended draft rejected as head prefix, and remeasure via startScalar preserves canonical draft', () => {
  const content = 'A'.repeat(160) + '\n\n' + 'B'.repeat(158);
  const map = readingChapterLayoutMap(makeChapter(0, content));
  const ranges = [
    new ParagraphRange('p0', 0, 160, 0, 160),
    new ParagraphRange('p1', 162, 320, 162, 320),
  ];
  const nextCovered = (scalar: number): number => {
    for (const r of ranges) {
      if (r.endScalar > scalar) return Math.max(scalar, r.startScalar);
    }
    return map.scalarCount();
  };
  const key: ReadingPaginationKey = {
    sourceId: 'local', bookId: 'book', chapterIndex: 0, layoutSignature: 'layout', contentVersion: 'v1',
  };
  const start = (): number => 0;

  const cold = new ReaderPhysicalPaginationOwner<never>();
  assert.deepEqual(cold.canonicalMeasuredPageRequest(key, start, 160, nextCovered), { offset: 0, unresolvedAnchor: 160 });
  assert.deepEqual(cold.canonicalMeasuredPageRequest(key, start, 161, nextCovered), { offset: 0, unresolvedAnchor: 161 });
  assert.ok(nextCovered(160) > 160 && nextCovered(160) > 161 && nextCovered(160) <= 162);

  const draft1 = new ReaderPhysicalPaginationOwner<never>();
  draft1.draft = new ReadingPaginationPrefix(key, { requestScalar: 0, startScalar: 0, endScalarExclusive: 160 });
  assert.deepEqual(draft1.canonicalMeasuredPageRequest(key, start, 160, nextCovered), { offset: 0, unresolvedAnchor: -1 });
  assert.deepEqual(draft1.canonicalMeasuredPageRequest(key, start, 161, nextCovered), { offset: 0, unresolvedAnchor: -1 });
  assert.deepEqual(draft1.canonicalMeasuredPageRequest(key, start, 162, nextCovered), { offset: 160, unresolvedAnchor: 162 });

  const draft2 = new ReaderPhysicalPaginationOwner<never>();
  draft2.draft = new ReadingPaginationPrefix(key, { requestScalar: 0, startScalar: 0, endScalarExclusive: 160 });
  assert.equal(draft2.draft.admit({ requestScalar: 160, startScalar: 162, endScalarExclusive: 320 }), true);
  assert.deepEqual(draft2.canonicalMeasuredPageRequest(key, start, 160, nextCovered), { offset: 0, unresolvedAnchor: -1 });
  assert.deepEqual(draft2.canonicalMeasuredPageRequest(key, start, 161, nextCovered), { offset: 0, unresolvedAnchor: -1 });
  assert.deepEqual(draft2.canonicalMeasuredPageRequest(key, start, 162, nextCovered), { offset: 162, unresolvedAnchor: -1 });

  const indexed = new ReaderPhysicalPaginationOwner<never>();
  indexed.index.recordChapter({ key, contentScalarLength: 320, pageStartScalars: [0, 162] });
  assert.deepEqual(indexed.canonicalMeasuredPageRequest(key, start, 160, nextCovered), { offset: 0, unresolvedAnchor: -1 });
  assert.deepEqual(indexed.canonicalMeasuredPageRequest(key, start, 161, nextCovered), { offset: 0, unresolvedAnchor: -1 });
  assert.deepEqual(indexed.canonicalMeasuredPageRequest(key, start, 162, nextCovered), { offset: 162, unresolvedAnchor: -1 });

  const reversed = new ReaderPhysicalPaginationOwner<never>();
  const reversePrefix = new ReadingPaginationPrefix(key, { requestScalar: 160, startScalar: 162, endScalarExclusive: 320 });
  assert.equal(reversePrefix.admit({ requestScalar: 0, startScalar: 0, endScalarExclusive: 160 }), true);
  assert.equal(reversePrefix.startsAtRequest(0), true);
  assert.equal(reversePrefix.isCanonicalPrefixForChapterStart(0), false);
  reversed.draft = reversePrefix;
  assert.deepEqual(reversed.canonicalMeasuredPageRequest(key, start, 160, nextCovered), { offset: 0, unresolvedAnchor: 160 });

  assert.equal(draft2.draft!.admit({ requestScalar: 162, startScalar: 162, endScalarExclusive: 320 }), true);
  assert.equal(draft2.draft!.isCanonicalPrefixForChapterStart(0), true);
  assert.deepEqual(draft2.draft!.pageStartScalars(), [0, 162]);
  assert.equal(draft2.draft!.admit({ requestScalar: 162, startScalar: 162, endScalarExclusive: 310 }), false);
});

test('5) #3: multi-page canonical walk yields across postFrameCallback when clock steps >= 6ms, ignores cancelled frame callbacks, and handles re-entrant capture iteratively', async () => {
  testHarness.nowMs = 1000;
  testHarness.charsPerLine = 27;
  testHarness.lineHeightVp = 25;
  testHarness.onPackForward = undefined;
  testHarness.onMeasureParagraph = () => {
    testHarness.nowMs += 7;
  };

  const content = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'].map(ch => ch.repeat(54)).join('\n\n');
  const chapter = makeChapter(0, content);
  const h = createHarness({ bodyHeight: 140, paragraphSpacing: 10 });
  h.chapterWindow.setCurrent(chapter);

  h.pagination.measureAndPublishFirstPage(chapter, 400, 0.9, 1, 1);
  const executedFrames = await h.flushMicrotasksAndFrames();
  assert.ok(executedFrames > 1, `expected >1 frame yield during 4-page >=6ms walk, got ${executedFrames}`);
  assert.ok(h.getFrameCallbacksScheduled() > 1);
  assert.equal(h.renderState.published.currentPage!.startScalar, 336);
  assert.equal(h.renderState.published.currentPage!.endScalar, 446);

  const hCancel = createHarness({ bodyHeight: 140, paragraphSpacing: 10 });
  hCancel.chapterWindow.setCurrent(chapter);
  hCancel.pagination.measureAndPublishFirstPage(chapter, 400, 0.9, 1, 1);
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.ok(hCancel.frameQueue.length > 0, 'expected yielded continuation frame in queue');
  const staleCallback = hCancel.frameQueue.shift()!;
  hCancel.pagination.invalidateMeasurements();
  const pagesBeforeStale = hCancel.publishedPages.length;
  staleCallback();
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(hCancel.publishedPages.length, pagesBeforeStale);
  assert.equal(hCancel.renderState.published.currentPage, undefined);

  // Re-entrant captureMeasurementAfterLayout driven from external ReaderReadingMeasurementNative seam (no SUT patching)
  testHarness.onMeasureParagraph = undefined;
  const hReenter = createHarness({ bodyHeight: 140, paragraphSpacing: 10 });
  hReenter.chapterWindow.setCurrent(chapter);
  let reentriesRemaining = 250;
  testHarness.onPackForward = () => {
    if (reentriesRemaining > 0) {
      reentriesRemaining -= 1;
      hReenter.pagination.captureMeasurementAfterLayout();
      return 'waiting';
    }
    return undefined;
  };
  hReenter.pagination.measureAndPublishFirstPage(chapter, 0, 0, 1, 1);
  await hReenter.flushMicrotasksAndFrames();
  testHarness.onPackForward = undefined;
  assert.equal(reentriesRemaining, 0);
  assert.equal(hReenter.renderState.published.currentPage!.startScalar, 0);
  assert.equal(hReenter.renderState.published.currentPage!.endScalar, 110);
});

test('6) #1/#2/#4: anchor/draft isolation, reverse cache on indexed chapter, expand(before)+leading newlines, empty chapterStartsAt(0)=false, and direct currentReaderTurnRenderPage/preparedReaderTurnRenderPage calls', async () => {
  testHarness.nowMs = 1000;
  testHarness.charsPerLine = 27;
  testHarness.lineHeightVp = 25;
  testHarness.onMeasureParagraph = undefined;
  testHarness.onPackForward = undefined;

  const ch0Content = ['A', 'B', 'C', 'D', 'E', 'F'].map(ch => ch.repeat(54)).join('\n\n');
  const ch0 = makeChapter(0, ch0Content, { title: 'Chapter Zero' });
  const ch1 = makeChapter(1, 'G'.repeat(54) + '\n\n' + 'H'.repeat(54), { title: 'Chapter One' });

  const h1 = createHarness({ bodyHeight: 140, paragraphSpacing: 10, chapterOrder: [0, 1] });
  h1.chapterWindow.setCurrent(ch0);
  h1.chapterWindow.setCurrent(ch1);

  testHarness.onMeasureParagraph = () => { testHarness.nowMs += 7; };
  h1.pagination.measureAndPublishFirstPage(ch0, 280, 0.84, 1, 1);
  const midWalkRestart = h1.pagination.captureEntryMeasurementRestart();
  assert.ok(midWalkRestart);
  assert.equal(h1.renderState.published.paginationWork.requestedAnchor, 280);
  assert.equal(h1.renderState.published.paginationWork.progress, 0.84);
  await h1.flushMicrotasksAndFrames();

  testHarness.onMeasureParagraph = undefined;
  let releasePersist!: () => void;
  h1.setPersistHandler(() => new Promise<void>(resolve => { releasePersist = resolve; }));
  h1.pagination.measureAndPublishFirstPage(ch0, 200, 0.6, 1, 1, () => true);
  await new Promise<void>(resolve => setImmediate(resolve));
  const prePublishRestart = h1.pagination.captureEntryMeasurementRestart();
  assert.ok(prePublishRestart);
  assert.equal(h1.renderState.published.paginationWork.requestedAnchor, 200);
  assert.equal(h1.renderState.published.paginationWork.progress, 0.6);

  let preparedOnH1!: PreparedReaderPageTurnType;
  h1.pagination.prepareAdjacentTarget(
    new ReaderPageTurnTarget(1, 0),
    'next',
    { originChapterIndex: 0, originPageStartScalar: 112, generation: 1 } as never,
    1,
    1,
    (p) => { preparedOnH1 = p; },
    (err) => { throw err; },
  );
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.ok(preparedOnH1);
  assert.equal(h1.renderState.published.paginationWork.requestedAnchor, 200);
  assert.equal(h1.renderState.published.paginationWork.progress, 0.6);

  releasePersist();
  await h1.flushMicrotasksAndFrames();
  h1.setPersistHandler(async () => {});

  h1.pagination.measureAndPublishFirstPage(ch0, 0, 0, 1, 1);
  await h1.flushMicrotasksAndFrames();
  h1.setPersistHandler(() => new Promise<void>(resolve => { releasePersist = resolve; }));
  h1.pagination.measureNextSlice(ch0, 110, () => true);
  await new Promise<void>(resolve => setImmediate(resolve));
  const sliceRestart = h1.pagination.captureEntryMeasurementRestart();
  assert.ok(sliceRestart);
  assert.equal(h1.renderState.published.paginationWork.requestedAnchor, 112);
  releasePersist();
  await h1.flushMicrotasksAndFrames();
  h1.setPersistHandler(async () => {});

  const hCross = createHarness({ bodyHeight: 140, paragraphSpacing: 10, chapterOrder: [0, 1] });
  hCross.chapterWindow.setCurrent(ch0);
  hCross.chapterWindow.setCurrent(ch1);
  hCross.pagination.measureAndPublishFirstPage(ch0, 0, 0, 1, 1);
  await hCross.flushMicrotasksAndFrames();
  const ch0DraftBefore = hCross.renderState.published.physicalPagination.draft;
  assert.equal(ch0DraftBefore?.key.chapterIndex, 0);

  let preparedCh1!: PreparedReaderPageTurnType;
  hCross.pagination.prepareAdjacentTarget(
    new ReaderPageTurnTarget(1, 0),
    'next',
    { originChapterIndex: 0, originPageStartScalar: 0, generation: 1 } as never,
    1,
    1,
    (p) => { preparedCh1 = p; },
    (err) => { throw err; },
  );
  await hCross.flushMicrotasksAndFrames();
  assert.equal(hCross.renderState.published.physicalPagination.draft, ch0DraftBefore, 'cross-chapter prepare must not overwrite ch0 draft');
  assert.equal(hCross.renderState.published.paginationWork.requestedAnchor, 0);
  assert.ok(preparedCh1);
  assert.equal(preparedCh1.key.chapterIndex, 1);
  hCross.pagination.publishPreparedDestination(preparedCh1);
  assert.equal(hCross.renderState.published.currentChapter?.chapterIndex, 1);

  const ch0Key = hCross.ctx.shared.pageGeometry.chapterKey(hCross.renderState, hCross.route, undefined, 0, ch0.contentVersion);
  hCross.renderState.published.physicalPagination.index.recordChapter({
    key: ch0Key, contentScalarLength: ch0Content.length, pageStartScalars: [0, 112, 224],
  });
  const staleCachedReverseCtx = new ReaderMaterializedChapterContext(
    ch0,
    readingChapterLayoutMap(ch0),
    ch0.contentVersion,
    [new ParagraphRange('p0', 0, 54, 0, 54)],
    ch0DraftBefore,
    224,
    0,
    224,
  );
  const reversePage = new PhysicalReadingPage([], 224, 334, 110, 140);
  hCross.pagination.restoreMaterializedChapterContext(staleCachedReverseCtx, reversePage, 1);
  assert.equal(hCross.renderState.published.physicalPagination.draft, undefined, 'cached reverse must not resurrect draft of indexed chapter');

  const leadingContent = '\n\n' + 'L'.repeat(54) + '\n\n' + 'M'.repeat(54);
  const fullLeading = makeChapter(2, leadingContent, { title: 'Leading Blanks' });
  const partialLeading = makeChapter(2, 'M'.repeat(54), {
    title: 'Leading Blanks',
    documentRange: { startScalar: 58, endScalar: 112, totalScalars: 112 },
  });
  const hExpand = createHarness({
    bodyHeight: 200,
    paragraphSpacing: 10,
    chapterOrder: [2],
    fullChapters: new Map([[2, fullLeading]]),
  });
  hExpand.chapterWindow.setCurrent(partialLeading);
  hExpand.pagination.measureAndPublishFirstPage(partialLeading, 0, 0, 1, 1);
  await hExpand.flushMicrotasksAndFrames();
  const leadKey = hExpand.ctx.shared.pageGeometry.chapterKey(hExpand.renderState, hExpand.route, undefined, 2, fullLeading.contentVersion);
  assert.equal(hExpand.renderState.published.physicalPagination.index.has(leadKey), true);
  assert.deepEqual(hExpand.renderState.published.physicalPagination.index.findContainingPage(leadKey, 0), {
    key: leadKey, pageIndex: 0, startScalar: 2, endScalarExclusive: 112,
  });
  assert.equal(hExpand.renderState.published.chapterStartsAt(2), true);

  const emptyChapter = makeChapter(3, '  \n  ', { title: 'Empty Chapter' });
  const hEmpty = createHarness({ bodyHeight: 200, paragraphSpacing: 10, chapterOrder: [3] });
  hEmpty.chapterWindow.setCurrent(emptyChapter);
  hEmpty.pagination.measureAndPublishFirstPage(emptyChapter, 0, 0, 1, 1);
  await hEmpty.flushMicrotasksAndFrames();
  assert.equal(hEmpty.renderState.published.currentParagraphRanges.length, 0);
  assert.equal(hEmpty.renderState.published.chapterStartsAt(0), false);
  assert.equal(readerPageOpensChapter(0, 0, undefined), false);

  const emptyCurrentRender = currentReaderTurnRenderPage(
    hEmpty.renderState,
    hEmpty.route as never,
    () => new ReaderPageChromeSnapshot(),
    () => ({ status: 'empty', count: 0 } as never),
  );
  assert.equal(emptyCurrentRender.showChapterTitle, false);

  const emptyPrepared = new PreparedReaderPageTurn(
    'next',
    hEmpty.renderState.published.currentPage!,
    new ReaderMaterializedChapterContext(emptyChapter, readingChapterLayoutMap(emptyChapter), emptyChapter.contentVersion, [], undefined, 0, 0, 0),
    hEmpty.ctx.shared.pageGeometry.chapterKey(hEmpty.renderState, hEmpty.route, undefined, 3, emptyChapter.contentVersion),
    0,
    0,
    1,
  );
  const emptyPreparedRender = preparedReaderTurnRenderPage(
    hEmpty.renderState,
    emptyPrepared,
    () => new ReaderPageChromeSnapshot(),
    () => ({ status: 'empty', count: 0 } as never),
  );
  assert.equal(emptyPreparedRender.showChapterTitle, false);

  const leadPage = new PhysicalReadingPage(
    [new ReadingSurfacePageFragment('f0', 'L'.repeat(54), true, 2, 56, undefined, 0, undefined, 50)],
    2,
    56,
    50,
    140,
  );
  hExpand.renderState.published.currentPage = leadPage;
  const leadCurrentRender = currentReaderTurnRenderPage(
    hExpand.renderState,
    hExpand.route as never,
    () => new ReaderPageChromeSnapshot(),
    () => ({ status: 'empty', count: 0 } as never),
  );
  assert.equal(leadCurrentRender.showChapterTitle, true);

  const leadPrepared = new PreparedReaderPageTurn(
    'next',
    leadPage,
    new ReaderMaterializedChapterContext(
      fullLeading,
      readingChapterLayoutMap(fullLeading),
      fullLeading.contentVersion,
      [new ParagraphRange('p0', 2, 56, 2, 56)],
      undefined,
      2,
      0,
      2,
    ),
    leadKey,
    0,
    0,
    1,
  );
  const leadPreparedRender = preparedReaderTurnRenderPage(
    hExpand.renderState,
    leadPrepared,
    () => new ReaderPageChromeSnapshot(),
    () => ({ status: 'empty', count: 0 } as never),
  );
  assert.equal(leadPreparedRender.showChapterTitle, true);
});

test('7) readerPageBottomJustifyGap respects paragraphSpacing (with NaN fallback) and recoveryOverlayMaxHeight() stays positive', () => {
  assert.equal(readerPageBottomJustifyGap(true, 6, 430, 500, 30, false, 0), 0);
  assert.equal(readerPageBottomJustifyGap(true, 6, 430, 500, 30, false, 12), 6);
  assert.equal(readerPageBottomJustifyGap(true, 6, 430, 500, 30, false, Number.NaN), 0);
  assert.equal(readerPageBottomJustifyGap(true, 6, 430, 500, 30, false, -5), 0);

  registerRuntimeOwnerAccessors(() => ({
    imageResources: {
      prefetchReadingImage: async () => {},
      markOfflineImageChapterComplete: async () => {},
      isOfflineImageChapterComplete: async () => false,
    },
    downloads: {},
    localBooks: {},
    supportsCoreCapability: () => false,
    request: async () => ({}),
    readingEntryPreparations: () => ({ captureContentValidity: () => () => true }),
  }), () => true);
  const renderState = new ReadingRenderState();
  const layout = new ReaderReadingLayoutSnapshot('compact', 390, 844, 72, 24, 50, 24, 1);
  const playback = new ReaderPlaybackAndControlController(
    {
      renderState,
      route: {
        sourceId: () => 'local',
        bookId: () => 'book-canonical',
        chapterSelectionToken: () => 1,
        reduceMotion: () => false,
        appForeground: () => true,
        isReaderIdentityCurrent: () => true,
      },
      shared: {
        pageGeometry: { sessionLayout: () => layout },
        autoPage: { snapshot: () => ({ status: 'stopped', remainingSeconds: 0, speedSeconds: 10 }) },
        transientFeedback: { show() {}, clear() {}, dispose() {} },
      },
    } as never,
    () => undefined,
    {
      session: () => ({} as never),
      persistSettings: async () => {},
      persistAppearance: async () => {},
      reopenChapter: async () => {},
      applyControlSession: () => {},
      openDirectory: () => {},
      openSearch: () => {},
      openReplace: () => {},
      openChapterByIndex: () => {},
      openBookInfo: () => {},
      openDownloads: () => {},
      retryEntry: () => {},
      reprojectChapter: () => {},
      turnPage: () => ({ kind: 'busy' }),
      finishAutoTurn: () => {},
      requestExit: () => {},
      onManualInteraction: () => {},
      syncPageChrome: () => {},
      scheduleBookTurnTextures: () => {},
      setBrightness: () => {},
      restoreAutoBrightness: () => {},
      commitChineseConversion: () => {},
      rollbackSourceSwitch: () => {},
    } as never,
  );
  assert.equal(playback.recoveryOverlayMaxHeight(), 722);
});
