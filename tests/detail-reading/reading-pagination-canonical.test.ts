import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import test, { type TestContext } from 'node:test';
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
  releasedKeys: [] as string[],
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
    constructor(surface, resources, run) {
      this.surface = surface;
      this.resources = resources;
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
      const titleKey = 'native-title-' + (++recipeSerial);
      this.resources.set(titleKey, { close: () => { h.releasedKeys.push(titleKey); } });
      this.titleRecipe = {
        key: titleKey,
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
            const paraKey = 'native-para-' + (++recipeSerial);
            this.resources.set(paraKey, { close: () => { h.releasedKeys.push(paraKey); } });
            recipe = {
              key: paraKey,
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
      const reverseLocalEnd = Math.max(0, Math.min(paragraph.layoutMap.scalarCount(), host.endScalar - paragraph.chapterStartScalar));
      const reverseEndUtf16 = paragraph.layoutMap.utf16ForScalar(reverseLocalEnd);
      const reverseCapacity = host.capacityAt(paragraph.chapterStartScalar);
      const lines = collectReverseMeasuredLines(paragraph.layoutMap, paragraph.chapterStartScalar, paragraph.lines.length, reverseEndUtf16, {
        lineEndUtf16: (idx) => paragraph.lines[idx].endIndex,
        readLine: (idx) => paragraph.lines[idx],
        exceedsCapacity: (first, last) => extents.height(first, last) > reverseCapacity,
      });
      const result = page.selectReverseMeasuredLines(
        lines,
        (first, last) => extents.height(first, last),
        host.capacityAt,
        () => this.surface.appearance().paragraphSpacing,
      );
      if (result.lines.length > 0) {
        const revKey = 'native-para-' + (++recipeSerial);
        this.resources.set(revKey, { close: () => { h.releasedKeys.push(revKey); } });
        const recipe = {
          key: revKey,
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
    '../foundation/MotionSpec': 'export function motionAnimateParamDelayed() { return {}; }',
    '@kit.ArkUI': `${STRICT_ARKUI_FRAME_CALLBACK_STUB}\n${STRICT_ARKUI_WINDOW_METRICS_STUB}\nexport const GestureHandlingResolution = {}; export const NoneActionProposal = {};`,
    '@kit.BasicServicesKit': `${STRICT_BASIC_SERVICES_DEVICE_STUB}\nexport const settings = {}; export const pasteboard = {};`,
    '@kit.IMEKit': 'export const inputMethod = {};',
    '@kit.LocalizationKit': 'export const i18n = { System: { getAppPreferredLanguage: () => "en", getSystemLanguage: () => "en" } };',
    '@kit.MultimodalAwarenessKit': 'export const motion = {};',
    '@kit.CoreFileKit': 'export const fileIo = {}; export const fileUri = {}; export const picker = {};',
    '@kit.InputKit': 'export const KeyCode = {}; export const inputConsumer = {};',
    '@kit.AbilityKit': STRICT_ABILITY_KIT_STUB,
    '@kit.AssetStoreKit': 'export const asset = {};',
    '@ohos.arkui.node': 'export const typeNode = {}; export const LengthMetrics = {};',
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
        get(key) { return this.entries.get(key); }
        release(key) { this.entries.get(key)?.window?.close?.(); this.entries.delete(key); this.released.push(key); }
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
    '/ReadingSessionGateway': 'export class ReadingSessionGateway {}',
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
const { qualifyReadingEntryWindow } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingEntrySnapshot.ts');
const {
  ReaderPaginationController,
} = await import('../../entry/src/main/ets/features/reading/ui/ReaderPaginationController.ets');
const { ReaderPageTurnController } =
  await import('../../entry/src/main/ets/features/reading/ui/ReaderPageTurnController.ets');
const { ReaderChapterSessionController } =
  await import('../../entry/src/main/ets/features/reading/ui/ReaderChapterSessionController.ets');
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
  chapterWindow?: ReadingChapterWindow;
  realChapterSession?: boolean;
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

  const chapterWindow = options.chapterWindow ?? new ReadingChapterWindow();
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
  let selectionToken = 1;
  let readerIdentityCurrent = true;
  const route = {
    sourceId: () => 'local',
    bookId: () => 'book-canonical',
    bookKind: () => 'txt',
    chapterSelectionToken: () => selectionToken,
    advanceChapterSelectionToken: () => ++selectionToken,
    reduceMotion: () => options.reduceMotion === true,
    appForeground: () => true,
    windowChromeActive: () => true,
    interactionBlocked: () => false,
    controlObscured: () => false,
    externalInputCurrent: () => true,
    isReaderIdentityCurrent: () => readerIdentityCurrent,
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
  const expandedCalls: Array<{ anchor: number; direction: 'before' | 'after' }> = [];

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
        persistCalls.push({ chapterIndex: intent.anchor.chapterIndex, chapterOffset: intent.anchor.chapterOffset });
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
  let loadAdjacentHandler: ((chIdx: number, ready: (ch: ReadingSessionChapter) => void, fail: (err: Error) => void) => void) | undefined;
  let chapterLoadImpl: ((bookId: string, chapterIndex: number, isCurrent?: () => boolean) => Promise<ReadingSessionChapter>) | undefined;
  const chapterLoadCalls: Array<{ bookId: string; chapterIndex: number }> = [];
  let reverseMeasurementFailures = 0;
  let reversePreparedHandler: ((page: InstanceType<typeof PhysicalReadingPage>) => void) | undefined;
  let reverseCommittedCalls: boolean[] = [];
  let visibleCommits: Array<{ chapterIndex: number; scalar: number }> = [];
  let persistCalls: Array<{ chapterIndex: number; chapterOffset: number }> = [];
  const gateway = {
    hasPendingSourceSwitch: () => false,
    canPersistPresentedProgress: () => true,
    runProgressCommitSerial: (op: () => Promise<void>) => op(),
    loadProgress: async () => ({ kind: 'none' }),
    persistPresentedProgress: async (bookId: string, _title: string | undefined, anchor: { chapterIndex: number; chapterOffset: number; chapterProgress: number }) => {
      persistCalls.push({ chapterIndex: anchor.chapterIndex, chapterOffset: anchor.chapterOffset });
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
    loadParagraphWindow: async (chapter: ReadingSessionChapter, anchor: number, direction: 'before' | 'after') => {
      expandedCalls.push({ anchor, direction });
      const full = options.fullChapters?.get(chapter.chapterIndex);
      if (!full) throw new Error(`missing full chapter ${chapter.chapterIndex}`);
      return full;
    },
    resolveReadingImage: async (_c: unknown, img: unknown) => img,
    releaseReadingImage() {},
    loadChapter: (bookId: string, chapterIndex: number, isCurrent?: () => boolean) => {
      chapterLoadCalls.push({ bookId, chapterIndex });
      if (chapterLoadImpl !== undefined) return chapterLoadImpl(bookId, chapterIndex, isCurrent);
      const chapter = options.fullChapters?.get(chapterIndex) ?? chapterWindow.get(chapterIndex);
      return chapter === undefined ? Promise.reject(new Error(`missing chapter ${chapterIndex}`)) : Promise.resolve(chapter);
    },
  };

  let chapterSession: InstanceType<typeof ReaderChapterSessionController> | undefined;
  if (options.realChapterSession === true) {
    const unexpectedSessionWork = (): never => { throw new Error('unexpected chapter session work'); };
    chapterSession = new ReaderChapterSessionController(ctx as never, {
      admitCached: unexpectedSessionWork,
      fontReady: unexpectedSessionWork,
      loadAppearance: unexpectedSessionWork,
      loadSettings: unexpectedSessionWork,
      onChapterReady: unexpectedSessionWork,
      restartEntry: unexpectedSessionWork,
    }, unexpectedSessionWork, {
      measureEntry: unexpectedSessionWork,
      admitExpandedWindow: unexpectedSessionWork,
      invalidateChapterTurn: unexpectedSessionWork,
      indexVisibleChapterImages: unexpectedSessionWork,
      reprojectRestoredChapter: unexpectedSessionWork,
      discardCatalogPreparations: unexpectedSessionWork,
      drainTurnPreparation: unexpectedSessionWork,
      resumePaging: unexpectedSessionWork,
      onCatalogUpdated: unexpectedSessionWork,
      onChapterWindowExpanded: unexpectedSessionWork,
      finishChapterTurn: unexpectedSessionWork,
      onBookmarkDirectoryChanged: unexpectedSessionWork,
      deferRequestedChapter: unexpectedSessionWork,
      deferChapterSelection: unexpectedSessionWork,
      cancelTurnPreparationRetry: unexpectedSessionWork,
      deferExit: unexpectedSessionWork,
      releaseTurnRecoveryInput: unexpectedSessionWork,
      cancelTracking: unexpectedSessionWork,
      retireBookmarkGesture: unexpectedSessionWork,
      rollbackUncommittedTurn: unexpectedSessionWork,
      retirePointer: unexpectedSessionWork,
      retireNavigationPlayback: unexpectedSessionWork,
      retirePlaybackInput: unexpectedSessionWork,
      rebuildContinuous: unexpectedSessionWork,
      beginChapterPresentation: unexpectedSessionWork,
      chapterBodyReady: unexpectedSessionWork,
      finishChapterPresentation: unexpectedSessionWork,
      observePrefetch: unexpectedSessionWork,
      captureExitSpeech: unexpectedSessionWork,
    });
    (chapterSession as unknown as { mountedState: boolean }).mountedState = true;
    (chapterSession as unknown as { lifecycleToken: number }).lifecycleToken = renderState.published.lifecycleGeneration;
    (chapterSession as unknown as { gateway: unknown }).gateway = gateway;
  }

  let pagination!: InstanceType<typeof ReaderPaginationController>;
  let pageTurn!: InstanceType<typeof ReaderPageTurnController>;

  pagination = new ReaderPaginationController(ctx as never, {
    session: () => gateway as never,
    loadAdjacent: (chIdx, sel, life, ready, fail) => {
      if (chapterSession !== undefined) {
        chapterSession.loadChapterForPreparation(chIdx, sel, life, ready, fail);
        return;
      }
      const cached = chapterWindow.get(chIdx);
      if (cached !== undefined) {
        ready(cached);
        return;
      }
      if (loadAdjacentHandler) {
        loadAdjacentHandler(chIdx, ready, fail);
        return;
      }
      const ch = options.fullChapters?.get(chIdx);
      if (ch) {
        chapterWindow.setCurrent(ch);
        ready(ch);
      } else {
        fail(new Error(`missing chapter ${chIdx}`));
      }
    },
    onMeasurementFailed: (err) => { failures.push(err); },
    onProgressConfirmed: () => {},
    commitVisibleProgress: (chapter, scalar) => {
      visibleCommits.push({ chapterIndex: chapter.chapterIndex, scalar });
    },
    onPagePublished: (chapter, page) => {
      publishedPages.push({ chapterIndex: chapter.chapterIndex, page });
    },
    onPreparedDestination: () => {},
    onReverseMeasurementFailed: () => { reverseMeasurementFailures += 1; },
    onReversePrepared: (page) => { reversePreparedHandler?.(page); },
    onReverseCommitted: (chapterChanged) => { reverseCommittedCalls.push(chapterChanged); },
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
      measurePreviousChapter: (ch, origin, off, prepOnly, originCtx, targetOffset) =>
        pagination.discoverPreviousChapterLastPage(ch, origin, off, prepOnly, originCtx, targetOffset),
      measurePageAt: (chapter, scalar, playback) => pagination.measureNextSlice(chapter, scalar, playback),
      observeChapterTransition: () => {},
      flushDeferredImages: () => pagination.flushDeferredReadingImagePixels(),
      resumeDeferredMeasurement: () => pagination.resumeDeferredMeasurement(),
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

  // Observe at least the original 10 ms from the request, even for an early page.
  // Expansion can yield to timers before a frame is queued, so keep driving both queues.
  async function waitForSettledFirstPage(t: TestContext): Promise<InstanceType<typeof PhysicalReadingPage>> {
    const minimumObservationMs = 10;
    const maxTurns = 256;
    for (let turn = 0; turn < maxTurns; turn += 1) {
      if (turn > 0) t.mock.timers.tick(1);
      await flushMicrotasksAndFrames(1);
      if (failures.length > 0) throw failures[0];
      const first = publishedPages[0];
      if (turn < minimumObservationMs || first === undefined) continue;
      // Drain follow-up frames before checking the final page and its progress writes.
      await flushMicrotasksAndFrames(maxTurns);
      assert.equal(frameQueue.length, 0, 'Initial page left pending frames');
      const page = renderState.published.currentPage;
      assert.ok(page);
      assert.equal(first.chapterIndex, 0);
      assert.equal(first.page.startScalar, page.startScalar, 'First published page start changed');
      assert.equal(first.page.endScalar, page.endScalar, 'First published page end changed');
      return page;
    }
    assert.fail(`First page not published after ${maxTurns} timer/frame turns`);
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
    expandedCalls,
    frameQueue,
    reverseCommittedCalls,
    visibleCommits,
    persistCalls,
    chapterSession,
    chapterLoadCalls,
    getFrameCallbacksScheduled: () => frameCallbacksScheduled,
    getReverseFailureCount: () => reverseMeasurementFailures,
    setPersistHandler: (fn: typeof persistHandler) => { persistHandler = fn; },
    setLoadAdjacentHandler: (fn: typeof loadAdjacentHandler) => { loadAdjacentHandler = fn; },
    setChapterLoadImpl: (fn: typeof chapterLoadImpl) => { chapterLoadImpl = fn; },
    setReaderIdentityCurrent: (current: boolean) => { readerIdentityCurrent = current; },
    setReversePreparedHandler: (fn: typeof reversePreparedHandler) => { reversePreparedHandler = fn; },
    flushMicrotasksAndFrames,
    waitForSettledFirstPage,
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

test('8) continuous mode restores/switches at non-zero offset without canonical walk and expands partial window [0..500) for target 700', async () => {
  testHarness.nowMs = 1000;
  testHarness.charsPerLine = 27;
  testHarness.lineHeightVp = 25;
  testHarness.titleHeightVp = 12;
  testHarness.onPackForward = undefined;

  let measureParagraphCalls = 0;
  testHarness.onMeasureParagraph = () => {
    measureParagraphCalls += 1;
  };

  const fullContent = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N'].map(ch => ch.repeat(54)).join('\n\n');
  const ch0 = makeChapter(0, fullContent, { title: 'Continuous Anchor' });

  const hCont = createHarness({ bodyHeight: 140, paragraphSpacing: 10, navigationMode: 'continuous' });
  hCont.chapterWindow.setCurrent(ch0);
  hCont.pagination.measureAndPublishFirstPage(ch0, 288, 0.37, 1, 1);
  await hCont.flushMicrotasksAndFrames();
  assert.deepEqual(hCont.failures, []);
  assert.equal(hCont.renderState.published.currentPage!.startScalar, 288);
  assert.equal(hCont.renderState.published.currentPage!.endScalar, 288);
  assert.equal(measureParagraphCalls, 0);

  const hSwitch = createHarness({ bodyHeight: 140, paragraphSpacing: 10, navigationMode: 'paged' });
  hSwitch.chapterWindow.setCurrent(ch0);
  hSwitch.pagination.measureAndPublishFirstPage(ch0, 0, 0, 1, 1);
  await hSwitch.flushMicrotasksAndFrames();
  measureParagraphCalls = 0;
  hSwitch.renderState.chrome.readerSettingsSnapshot = {
    ...hSwitch.renderState.chrome.readerSettingsSnapshot,
    navigationMode: 'continuous',
  };
  hSwitch.pagination.measureAndPublishFirstPage(ch0, 288, 0.37, 1, 1);
  await hSwitch.flushMicrotasksAndFrames();
  assert.equal(hSwitch.renderState.published.currentPage!.startScalar, 288);
  assert.equal(measureParagraphCalls, 0);

  const partialCh0 = makeChapter(0, fullContent.slice(0, 500), {
    title: 'Continuous Anchor',
    documentRange: { startScalar: 0, endScalar: 500, totalScalars: fullContent.length },
  });
  const hPartialCont = createHarness({
    bodyHeight: 140,
    paragraphSpacing: 10,
    navigationMode: 'continuous',
    fullChapters: new Map([[0, ch0]]),
  });
  hPartialCont.chapterWindow.setCurrent(partialCh0);
  hPartialCont.pagination.measureAndPublishFirstPage(partialCh0, 700, 0.9, 1, 1);
  await hPartialCont.flushMicrotasksAndFrames();
  assert.deepEqual(hPartialCont.expandedCalls, [{ anchor: 500, direction: 'after' }]);
  assert.equal(hPartialCont.renderState.published.currentPage!.startScalar, 700);
  assert.equal(measureParagraphCalls, 0);
});

test('9) partial [0..500) draft preserves across expand(after) -> target 600, tail whitespace [498..500) target 499 completes canonical index, and \\n\\n draft [0..160) resumes without rewalk', async () => {
  testHarness.nowMs = 1000;
  testHarness.charsPerLine = 50;
  testHarness.lineHeightVp = 25;
  testHarness.titleHeightVp = 12;
  testHarness.onPackForward = undefined;

  const measuredTexts: string[] = [];
  testHarness.onMeasureParagraph = (text) => { measuredTexts.push(text); };

  // Subcase A: partial [0..500) with canonical draft [0..500), then target = 600 expands('after') and resumes from 500 without destroying draft
  const part0to500 = ['A', 'B', 'C', 'D'].map(ch => ch.repeat(98)).join('\n\n') + '\n\n' + 'E'.repeat(100);
  assert.equal(part0to500.length, 500);
  const fullContent = part0to500 + '\n\n' + 'F'.repeat(98) + '\n\n' + 'G'.repeat(100);
  const partialCh = makeChapter(0, part0to500, {
    title: 'Partial A',
    documentRange: { startScalar: 0, endScalar: 500, totalScalars: fullContent.length },
  });
  const fullCh = makeChapter(0, fullContent, { title: 'Partial A' });

  const hA = createHarness({
    bodyHeight: 320,
    paragraphSpacing: 10,
    fullChapters: new Map([[0, fullCh]]),
  });
  hA.chapterWindow.setCurrent(partialCh);
  const keyA = hA.ctx.shared.pageGeometry.chapterKey(hA.renderState, hA.route, undefined, 0, fullCh.contentVersion);
  hA.renderState.published.physicalPagination.draft = new ReadingPaginationPrefix(keyA, {
    requestScalar: 0,
    startScalar: 0,
    endScalarExclusive: 500,
  });

  measuredTexts.length = 0;
  hA.pagination.measureAndPublishFirstPage(partialCh, 600, 0.85, 1, 1);
  await hA.flushMicrotasksAndFrames();
  assert.deepEqual(hA.expandedCalls, [{ anchor: 500, direction: 'after' }]);
  assert.deepEqual([hA.renderState.published.currentPage!.startScalar, hA.renderState.published.currentPage!.endScalar], [502, fullContent.length]);
  assert.equal(measuredTexts.includes('A'.repeat(98)), false, 'must resume canonical walk from 500 without re-walking page 0');
  assert.equal(hA.renderState.published.physicalPagination.index.has(keyA), true);
  assert.deepEqual(
    hA.renderState.published.physicalPagination.index.findContainingPage(keyA, 0),
    { key: keyA, pageIndex: 0, startScalar: 0, endScalarExclusive: 502 },
  );
  assert.deepEqual(
    hA.renderState.published.physicalPagination.index.findLastPage(keyA),
    { key: keyA, pageIndex: 1, startScalar: 502, endScalarExclusive: fullContent.length },
  );

  // Subcase B: tail whitespace [498..500) + target = 499 clamps before canonicalForwardRequest and lands on final canonical page without destroying draft
  const tailContent = ['A', 'B', 'C', 'D', 'E'].map(ch => ch.repeat(98)).join('\n\n') + '\n\n';
  assert.equal(tailContent.length, 500);
  const tailCh = makeChapter(1, tailContent, { title: 'Tail Whitespace' });
  const hB = createHarness({ bodyHeight: 200, paragraphSpacing: 10, chapterOrder: [1] });
  hB.chapterWindow.setCurrent(tailCh);
  hB.pagination.measureAndPublishFirstPage(tailCh, 0, 0, 1, 1);
  await hB.flushMicrotasksAndFrames();
  assert.deepEqual([hB.renderState.published.currentPage!.startScalar, hB.renderState.published.currentPage!.endScalar], [0, 298]);
  assert.ok(hB.renderState.published.physicalPagination.draft);

  measuredTexts.length = 0;
  hB.pagination.measureAndPublishFirstPage(tailCh, 499, 0.99, 1, 1);
  await hB.flushMicrotasksAndFrames();
  assert.deepEqual([hB.renderState.published.currentPage!.startScalar, hB.renderState.published.currentPage!.endScalar], [300, 498]);
  assert.equal(measuredTexts.includes('A'.repeat(98)), false, 'tail restore must keep P0 draft and walk only [300..498)');
  const keyB = hB.ctx.shared.pageGeometry.chapterKey(hB.renderState, hB.route, undefined, 1, tailCh.contentVersion);
  assert.equal(hB.renderState.published.physicalPagination.index.has(keyB), true);
  assert.deepEqual(
    hB.renderState.published.physicalPagination.index.findContainingPage(keyB, 0),
    { key: keyB, pageIndex: 0, startScalar: 0, endScalarExclusive: 300 },
  );
  assert.deepEqual(
    hB.renderState.published.physicalPagination.index.findLastPage(keyB),
    { key: keyB, pageIndex: 1, startScalar: 300, endScalarExclusive: 500 },
  );

  // Subcase C: \n\n paragraph-end draft [0..160) restoring target = 288 resumes from 160 without restarting from 0
  testHarness.charsPerLine = 40;
  const gapContent = 'A'.repeat(160) + '\n\n' + 'B'.repeat(158);
  const gapCh = makeChapter(2, gapContent, { title: 'Gap Draft' });
  const hC = createHarness({ bodyHeight: 130, paragraphSpacing: 10, chapterOrder: [2] });
  hC.chapterWindow.setCurrent(gapCh);
  hC.pagination.measureAndPublishFirstPage(gapCh, 0, 0, 1, 1);
  await hC.flushMicrotasksAndFrames();
  assert.deepEqual([hC.renderState.published.currentPage!.startScalar, hC.renderState.published.currentPage!.endScalar], [0, 160]);
  assert.equal(hC.renderState.published.physicalPagination.draft?.nextRequestScalar(), 160);

  measuredTexts.length = 0;
  hC.pagination.measureAndPublishFirstPage(gapCh, 288, 0.9, 1, 1);
  await hC.flushMicrotasksAndFrames();
  assert.deepEqual(measuredTexts, ['B'.repeat(158)], 'must resume directly from 160 without re-measuring [0..160)');
  assert.deepEqual([hC.renderState.published.currentPage!.startScalar, hC.renderState.published.currentPage!.endScalar], [162, 320]);
  const keyC = hC.ctx.shared.pageGeometry.chapterKey(hC.renderState, hC.route, undefined, 2, gapCh.contentVersion);
  assert.equal(hC.renderState.published.physicalPagination.index.has(keyC), true);
});

test('10) yielding mid-walk clears batch/title/fragments, blocks external captureMeasurementAfterLayout() & captureLayout shouldRerun from bypassing drainContinuation()', async () => {
  testHarness.nowMs = 1000;
  testHarness.charsPerLine = 27;
  testHarness.lineHeightVp = 25;
  testHarness.titleHeightVp = 12;

  let measureParagraphCount = 0;
  let reentryTriggered = false;
  let reentryBlockedBatch: boolean | undefined;

  const content = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'].map(ch => ch.repeat(54)).join('\n\n');
  const chapter = makeChapter(0, content, { title: 'Yield Safety' });
  const h = createHarness({ bodyHeight: 140, paragraphSpacing: 10 });
  h.chapterWindow.setCurrent(chapter);

  testHarness.onMeasureParagraph = () => {
    testHarness.nowMs += 7;
    measureParagraphCount += 1;
  };
  testHarness.onPackForward = () => {
    // Re-entrantly request captureMeasurementAfterLayout during the overflowing 3rd paragraph of page 0
    if (!reentryTriggered && measureParagraphCount === 3) {
      reentryTriggered = true;
      h.pagination.captureMeasurementAfterLayout();
    }
    return undefined;
  };

  h.pagination.measureAndPublishFirstPage(chapter, 400, 0.9, 1, 1);
  assert.equal(reentryTriggered, true);
  // Immediately after continueCanonicalWalk yields via postFrameCallback, all pending batch/title/page buffers must be clean
  assert.equal(h.pagination.nativeMeasurement.hasBatch, false);
  assert.equal(h.pagination.nativeMeasurement.title(), undefined);
  assert.equal(h.renderState.published.physicalPagination.fragments.length, 0);
  assert.ok(h.frameQueue.length > 0, 'expected yielded continuation frame in queue');

  const scheduledBeforeExternalCapture = h.getFrameCallbacksScheduled();
  const measuredBeforeExternalCapture = measureParagraphCount;
  // External captureMeasurementAfterLayout call while continuationStep !== undefined must early-return without bypassing drainContinuation
  h.pagination.captureMeasurementAfterLayout();
  reentryBlockedBatch = h.pagination.nativeMeasurement.hasBatch;
  assert.equal(reentryBlockedBatch, false);
  assert.equal(h.getFrameCallbacksScheduled(), scheduledBeforeExternalCapture);
  assert.equal(measureParagraphCount, measuredBeforeExternalCapture);

  testHarness.onPackForward = undefined;
  await h.flushMicrotasksAndFrames();
  assert.equal(h.renderState.published.currentPage!.startScalar, 336);
  assert.equal(h.renderState.published.currentPage!.endScalar, 446);

  // Subcase B: 'next-batch' yield (18 paragraphs = 8 + 8 + 2 on 1 page) keeps hasBatch === true, blocks shouldRerun at batch 2 paragraph 8 & external captureMeasurementAfterLayout() during yield
  testHarness.nowMs = 1000;
  testHarness.charsPerLine = 54;
  testHarness.lineHeightVp = 10;
  testHarness.titleHeightVp = 12;
  const multiBatchContent = Array.from({ length: 18 }, (_, idx) => String.fromCharCode(65 + idx).repeat(20)).join('\n\n');
  const multiBatchChapter = makeChapter(0, multiBatchContent, { title: 'Next Batch Yield' });
  const hNextBatch = createHarness({ bodyHeight: 600, paragraphSpacing: 5 });
  hNextBatch.chapterWindow.setCurrent(multiBatchChapter);

  let batchMeasureCount = 0;
  let batch2ReentryTriggered = false;
  testHarness.onMeasureParagraph = () => {
    testHarness.nowMs += 7;
    batchMeasureCount += 1;
  };
  testHarness.onPackForward = () => {
    // onPackForward fires right before onMeasureParagraph for the 16th paragraph (batch 2 paragraph 8)
    if (!batch2ReentryTriggered && batchMeasureCount === 15) {
      batch2ReentryTriggered = true;
      hNextBatch.pagination.captureMeasurementAfterLayout();
    }
    return undefined;
  };

  hNextBatch.pagination.measureAndPublishFirstPage(multiBatchChapter, 0, 0, 1, 1);
  assert.equal(batch2ReentryTriggered, true);
  assert.equal(batchMeasureCount, 16);
  assert.equal(hNextBatch.pagination.nativeMeasurement.hasBatch, true);
  assert.equal(hNextBatch.frameQueue.length, 1);

  const scheduledBeforeYieldCapture = hNextBatch.getFrameCallbacksScheduled();
  hNextBatch.pagination.captureMeasurementAfterLayout();
  assert.equal(batchMeasureCount, 16);
  assert.equal(hNextBatch.getFrameCallbacksScheduled(), scheduledBeforeYieldCapture);

  testHarness.onPackForward = undefined;
  await hNextBatch.flushMicrotasksAndFrames();
  testHarness.onMeasureParagraph = undefined;
  assert.equal(batchMeasureCount, 18);
  assert.equal(hNextBatch.renderState.published.currentPage!.fragments.length, 18);
});

test('11) measureNextSlice with offset < residentStart preserves work.requestedAnchor === offset before expand(before)', async () => {
  testHarness.nowMs = 1000;
  testHarness.charsPerLine = 27;
  testHarness.lineHeightVp = 25;
  testHarness.titleHeightVp = 12;
  testHarness.onMeasureParagraph = undefined;
  testHarness.onPackForward = undefined;

  const p0 = 'A'.repeat(160);
  const p1 = 'B'.repeat(160);
  const fullContent = p0 + '\n\n' + p1;
  const fullCh = makeChapter(0, fullContent, { title: 'Before Resident' });
  const partialCh = makeChapter(0, p1, {
    title: 'Before Resident',
    documentRange: { startScalar: 162, endScalar: 322, totalScalars: 322 },
  });

  const h = createHarness({
    bodyHeight: 140,
    paragraphSpacing: 10,
    fullChapters: new Map([[0, fullCh]]),
  });
  h.chapterWindow.setCurrent(partialCh);

  h.pagination.measureNextSlice(partialCh, 80);
  assert.equal(h.renderState.published.paginationWork.requestedAnchor, 80);

  await h.flushMicrotasksAndFrames();
  assert.deepEqual(h.expandedCalls, [{ anchor: 162, direction: 'before' }]);
  assert.equal(h.renderState.published.paginationWork.requestedAnchor, 80);
  assert.ok(h.renderState.published.currentPage!.startScalar <= 80 && h.renderState.published.currentPage!.endScalar > 80);
});

test('12) ordinary/adjacent/reverse failures during queued continuation bump measurementGeneration, ignore stale callbacks, unblock later multi-batch runs, and preserve visibleFragments resources', async (t) => {
  testHarness.nowMs = 1000;
  testHarness.charsPerLine = 54;
  testHarness.lineHeightVp = 10;
  testHarness.titleHeightVp = 12;
  testHarness.onPackForward = undefined;

  // 18 paragraphs -> 3 batches (8 + 8 + 2) fitting on 1 page -> drainContinuation yields before batch 3 with deadline still armed
  const multiBatchContent = Array.from({ length: 18 }, (_, idx) => String.fromCharCode(65 + idx).repeat(20)).join('\n\n');
  const chMultiBatch = makeChapter(0, multiBatchContent, { title: 'Multi Batch 0' });

  // A) Ordinary failure while next-batch continuation frame callback is queued
  t.mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const hOrd = createHarness({ bodyHeight: 600, paragraphSpacing: 10 });
    hOrd.chapterWindow.setCurrent(chMultiBatch);
    testHarness.releasedKeys.length = 0;
    testHarness.onMeasureParagraph = () => { testHarness.nowMs += 7; };
    hOrd.pagination.measureAndPublishFirstPage(chMultiBatch, 0, 0, 1, 1);
    assert.ok(hOrd.frameQueue.length > 0, 'expected next-batch continuation callback in frameQueue');
    const trialKeysBeforeFail = hOrd.renderState.published.physicalPagination.fragments
      .map(f => f.nativeParagraph?.key)
      .filter((k): k is string => k !== undefined);
    assert.ok(trialKeysBeforeFail.length > 0);
    const genOrdBefore = hOrd.pagination.measurementGeneration();

    t.mock.timers.tick(6000);
    assert.equal(hOrd.failures.length, 1);
    assert.equal(hOrd.failures[0].message, 'PAGINATION_LAYOUT_METRICS_UNAVAILABLE');
    assert.ok(hOrd.pagination.measurementGeneration() > genOrdBefore);
    for (const k of trialKeysBeforeFail) {
      assert.equal(testHarness.releasedKeys.includes(k), true, `aborted trial key ${k} must be released on failure`);
      assert.equal(hOrd.pagination.nativeParagraphResources.get(k), undefined);
    }

    const staleExecuted = await hOrd.flushMicrotasksAndFrames();
    assert.equal(staleExecuted, 1);
    assert.equal(hOrd.publishedPages.length, 0, 'stale queued continuation callback must be a no-op after ordinary failure');

    // Subsequent multi-batch measurement must not be blocked by stale continuationScheduled
    testHarness.onMeasureParagraph = undefined;
    hOrd.pagination.measureAndPublishFirstPage(chMultiBatch, 0, 0, 1, 1);
    await hOrd.flushMicrotasksAndFrames();
    assert.equal(hOrd.publishedPages.length, 1);
    assert.equal(hOrd.renderState.published.currentPage!.fragments.length, 18);

    // B) Pending adjacent failure while next-batch continuation frame callback is queued
    const ch1MultiBatch = makeChapter(1, multiBatchContent, { title: 'Multi Batch 1' });
    const hAdj = createHarness({ bodyHeight: 600, paragraphSpacing: 10, chapterOrder: [0, 1] });
    hAdj.chapterWindow.setCurrent(chMultiBatch);
    hAdj.chapterWindow.setCurrent(ch1MultiBatch);
    testHarness.onMeasureParagraph = () => { testHarness.nowMs += 7; };
    const adjErrors: Error[] = [];
    const adjReady: unknown[] = [];
    hAdj.pagination.prepareAdjacentTarget(
      new ReaderPageTurnTarget(1, 0),
      'next',
      { originChapterIndex: 0, originPageStartScalar: 0, generation: 1 } as never,
      1,
      1,
      (p) => { adjReady.push(p); },
      (err) => { adjErrors.push(err); },
    );
    assert.ok(hAdj.frameQueue.length > 0, 'expected adjacent next-batch continuation callback in frameQueue');
    const genAdjBefore = hAdj.pagination.measurementGeneration();

    t.mock.timers.tick(6000);
    assert.equal(adjErrors.length, 1);
    assert.ok(hAdj.pagination.measurementGeneration() > genAdjBefore);

    await hAdj.flushMicrotasksAndFrames();
    assert.equal(adjReady.length, 0, 'stale adjacent continuation callback must be a no-op');

    testHarness.onMeasureParagraph = undefined;
    hAdj.pagination.measureAndPublishFirstPage(chMultiBatch, 0, 0, 1, 1);
    await hAdj.flushMicrotasksAndFrames();
    assert.equal(hAdj.renderState.published.currentPage!.fragments.length, 18);
  } finally {
    t.mock.timers.reset();
  }

  // C) Reverse (loadAdjacent stage) failure while continuation frame queued AND preserving displayed visibleFragments native resources
  testHarness.nowMs = 1000;
  testHarness.releasedKeys.length = 0;
  testHarness.onMeasureParagraph = undefined;
  const chVisible = makeChapter(1, 'V'.repeat(54) + '\n\n' + 'W'.repeat(54), { title: 'Visible Chapter' });
  const hRev = createHarness({ bodyHeight: 600, paragraphSpacing: 10, chapterOrder: [0, 1, 2, 3] });
  hRev.chapterWindow.setCurrent(chVisible);
  hRev.pagination.measureAndPublishFirstPage(chVisible, 0, 0, 1, 1);
  await hRev.flushMicrotasksAndFrames();

  const visibleFragsBefore = hRev.renderState.pageTurn.visibleFragments.slice();
  assert.ok(visibleFragsBefore.length > 0);
  const visibleKeysBefore = new Set<string>();
  for (const frag of visibleFragsBefore) {
    if (frag.nativeParagraph?.key) visibleKeysBefore.add(frag.nativeParagraph.key);
    if (frag.nativeTitle?.key) visibleKeysBefore.add(frag.nativeTitle.key);
  }
  assert.ok(visibleKeysBefore.size > 0);
  // After completeFirstPage hands off page ownership, measurement buffers must be reset while visible keys remain retained
  assert.equal(hRev.renderState.published.physicalPagination.fragments.length, 0);
  assert.equal(hRev.pagination.nativeMeasurement.title(), undefined);
  assert.equal(hRev.pagination.nativeMeasurement.hasBatch, false);

  // 1) Verify reverse loadAdjacent failure leaves live visible keys intact
  testHarness.releasedKeys.length = 0;
  const genRevBefore = hRev.pagination.measurementGeneration();
  hRev.pagination.discoverPreviousChapterLastPage(0, 1, 0, true);
  assert.ok(hRev.pagination.measurementGeneration() > genRevBefore);
  assert.equal(hRev.renderState.published.paginationWork.busy, false);
  for (const key of visibleKeysBefore) {
    assert.equal(testHarness.releasedKeys.includes(key), false, `visible key ${key} must not be released on reverse loadAdjacent failure`);
    assert.ok(hRev.pagination.nativeParagraphResources.get(key), `visible resource ${key} must remain alive`);
  }
  assert.equal(hRev.renderState.pageTurn.visibleFragments.length, visibleFragsBefore.length);

  // 2) Verify forward expandMeasurementParagraphWindow releases aborted trial keys while preserving published visible keys
  const hExpandLive = createHarness({
    bodyHeight: 600,
    paragraphSpacing: 10,
    chapterOrder: [1],
    fullChapters: new Map([[1, chVisible]]),
  });
  hExpandLive.chapterWindow.setCurrent(chVisible);
  hExpandLive.pagination.measureAndPublishFirstPage(chVisible, 0, 0, 1, 1);
  await hExpandLive.flushMicrotasksAndFrames();
  const expandVisibleKeys = new Set<string>();
  for (const frag of hExpandLive.renderState.pageTurn.visibleFragments) {
    if (frag.nativeParagraph?.key) expandVisibleKeys.add(frag.nativeParagraph.key);
    if (frag.nativeTitle?.key) expandVisibleKeys.add(frag.nativeTitle.key);
  }
  assert.ok(expandVisibleKeys.size > 0);
  const partialForExpand = makeChapter(1, 'V'.repeat(54) + '\n\n' + 'W'.repeat(44), {
    title: 'Visible Chapter',
    documentRange: { startScalar: 0, endScalar: 100, totalScalars: 110 },
  });
  testHarness.releasedKeys.length = 0;
  hExpandLive.pagination.measureNextSlice(partialForExpand, 0);
  assert.deepEqual(hExpandLive.expandedCalls, [{ anchor: 100, direction: 'after' }]);
  assert.ok(testHarness.releasedKeys.length > 0, 'expandMeasurementParagraphWindow must release aborted trial keys');
  for (const key of expandVisibleKeys) {
    assert.equal(testHarness.releasedKeys.includes(key), false, `visible key ${key} must survive expandMeasurementParagraphWindow`);
    assert.ok(hExpandLive.pagination.nativeParagraphResources.get(key));
  }
  await hExpandLive.flushMicrotasksAndFrames();

  // Also test interrupting a yielded adjacent preparation cleans buffers & trial keys without disturbing visibleFragments
  const ch2MultiBatch = makeChapter(2, multiBatchContent, { title: 'Multi Batch 2' });
  hRev.chapterWindow.setCurrent(ch2MultiBatch);
  testHarness.releasedKeys.length = 0;
  testHarness.onMeasureParagraph = () => { testHarness.nowMs += 7; };
  hRev.pagination.prepareAdjacentTarget(
    new ReaderPageTurnTarget(2, 0),
    'next',
    { originChapterIndex: 1, originPageStartScalar: 0, generation: 1 } as never,
    1,
    1,
    () => {},
    () => {},
  );
  const intrTrialKeys = hRev.renderState.published.physicalPagination.fragments
    .map(f => f.nativeParagraph?.key)
    .filter((k): k is string => k !== undefined);
  assert.ok(intrTrialKeys.length > 0);
  hRev.pagination.interruptAdjacentMeasurement();
  assert.equal(hRev.pagination.nativeMeasurement.hasBatch, false);
  assert.equal(hRev.pagination.nativeMeasurement.title(), undefined);
  assert.equal(hRev.renderState.published.physicalPagination.fragments.length, 0);
  assert.equal(hRev.renderState.published.paginationWork.busy, false);
  for (const k of intrTrialKeys) assert.equal(testHarness.releasedKeys.includes(k), true);
  for (const k of visibleKeysBefore) assert.ok(hRev.pagination.nativeParagraphResources.get(k));
  await hRev.flushMicrotasksAndFrames();

  // Queue an adjacent next-batch continuation callback, start async reverse loadAdjacent (retiring stale forward work immediately), flush stale frame while async load is pending, then reject loadAdjacent
  const revSupersededErrors: Error[] = [];
  let triggerReverseFail!: () => void;
  hRev.setLoadAdjacentHandler((chIdx, _ready, fail) => {
    triggerReverseFail = () => fail(new Error(`async missing chapter ${chIdx}`));
  });
  hRev.pagination.prepareAdjacentTarget(
    new ReaderPageTurnTarget(2, 0),
    'next',
    { originChapterIndex: 1, originPageStartScalar: 0, generation: 1 } as never,
    1,
    1,
    () => {},
    (err) => { revSupersededErrors.push(err); },
  );
  assert.ok(hRev.frameQueue.length > 0);
  const genRevQueuedBefore = hRev.pagination.measurementGeneration();
  hRev.pagination.discoverPreviousChapterLastPage(0, 1, 0, true);
  assert.ok(hRev.pagination.measurementGeneration() > genRevQueuedBefore);
  assert.equal(revSupersededErrors.length, 1);
  assert.equal(hRev.renderState.published.paginationWork.pendingAdjacentJob, undefined);
  await hRev.flushMicrotasksAndFrames();
  triggerReverseFail();
  hRev.setLoadAdjacentHandler(undefined);
  await hRev.flushMicrotasksAndFrames();
  assert.equal(hRev.renderState.published.paginationWork.pendingAdjacentJob, undefined);
  assert.equal(hRev.renderState.published.paginationWork.previousChapterMeasurement, undefined);
  assert.equal(hRev.renderState.published.paginationWork.busy, false);
  assert.notEqual(hRev.pageTurn.perform('next', 'manual').kind, 'busy');

  testHarness.onMeasureParagraph = undefined;
  // Verify completed PreparedReaderPageTurn native resources survive a subsequent opposite-direction loadAdjacent failure
  const ch2Ready = makeChapter(2, 'N'.repeat(54) + '\n\n' + 'O'.repeat(54), { title: 'Next Ready' });
  hRev.chapterWindow.setCurrent(ch2Ready);
  let preparedNext!: PreparedReaderPageTurnType;
  hRev.pagination.prepareAdjacentTarget(
    new ReaderPageTurnTarget(2, 0),
    'next',
    { originChapterIndex: 1, originPageStartScalar: 0, generation: 1 } as never,
    1,
    1,
    (p) => { preparedNext = p; },
    (err) => { throw err; },
  );
  await hRev.flushMicrotasksAndFrames();
  assert.ok(preparedNext);
  const preparedNextKeys = new Set<string>();
  for (const f of preparedNext.page.fragments) {
    if (f.nativeParagraph?.key) preparedNextKeys.add(f.nativeParagraph.key);
    if (f.nativeTitle?.key) preparedNextKeys.add(f.nativeTitle.key);
  }
  assert.ok(preparedNextKeys.size > 0);
  testHarness.releasedKeys.length = 0;
  hRev.pagination.discoverPreviousChapterLastPage(0, 1, 0, true);
  await hRev.flushMicrotasksAndFrames();
  for (const k of preparedNextKeys) {
    assert.equal(testHarness.releasedKeys.includes(k), false, `completed prepared next key ${k} must survive failed reverse loadAdjacent`);
    assert.ok(hRev.pagination.nativeParagraphResources.get(k));
  }

  // Also verify completed prepareOnly reverse page native resources survive a subsequent forward adjacent loadAdjacent failure & interrupt, AND multi-page prepareOnly releases unused title key immediately
  const ch0MultiReverse = makeChapter(0, 'X'.repeat(54) + '\n\n' + 'Y'.repeat(54) + '\n\n' + 'Z'.repeat(54), { title: 'Prev Multi Reverse' });
  const hRevMulti = createHarness({ bodyHeight: 45, paragraphSpacing: 10, chapterOrder: [0, 1, 3] });
  hRevMulti.chapterWindow.setCurrent(ch0MultiReverse);
  let preparedMultiPrevPage!: InstanceType<typeof PhysicalReadingPage>;
  hRevMulti.setReversePreparedHandler((page) => { preparedMultiPrevPage = page; });
  testHarness.releasedKeys.length = 0;
  hRevMulti.pagination.discoverPreviousChapterLastPage(0, 1, 0, true);
  await hRevMulti.flushMicrotasksAndFrames();
  hRevMulti.setReversePreparedHandler(undefined);
  assert.ok(preparedMultiPrevPage);
  assert.ok(preparedMultiPrevPage.startScalar > 0);
  assert.equal(preparedMultiPrevPage.fragments[0]?.nativeTitle, undefined);
  const releasedTitles = testHarness.releasedKeys.filter(k => k.startsWith('native-title-'));
  assert.equal(releasedTitles.length, 1, 'multi-page prepareOnly reverse pre-layout must release unused title key immediately');
  assert.equal(hRevMulti.pagination.nativeParagraphResources.get(releasedTitles[0]), undefined);
  const preparedMultiPrevParaKey = preparedMultiPrevPage.fragments[0]!.nativeParagraph!.key;
  assert.ok(hRevMulti.pagination.nativeParagraphResources.get(preparedMultiPrevParaKey));

  const ch0Ready = makeChapter(0, 'P'.repeat(54) + '\n\n' + 'Q'.repeat(54), { title: 'Prev Ready' });
  hRev.chapterWindow.setCurrent(ch0Ready);
  let preparedPrevPage!: InstanceType<typeof PhysicalReadingPage>;
  hRev.setReversePreparedHandler((page) => { preparedPrevPage = page; });
  hRev.pagination.discoverPreviousChapterLastPage(0, 1, 0, true);
  await hRev.flushMicrotasksAndFrames();
  hRev.setReversePreparedHandler(undefined);
  assert.ok(preparedPrevPage);
  const preparedPrevKeys = new Set<string>();
  for (const f of preparedPrevPage.fragments) {
    if (f.nativeParagraph?.key) preparedPrevKeys.add(f.nativeParagraph.key);
    if (f.nativeTitle?.key) preparedPrevKeys.add(f.nativeTitle.key);
  }
  assert.ok(preparedPrevKeys.size > 0);

  // C5a: prepareAdjacentTarget loadAdjacent failure bumps measurementGeneration, keeps busy === false, and preserves preparedPrevKeys
  testHarness.releasedKeys.length = 0;
  let ch3Err: Error | undefined;
  const genBeforeSyncFail = hRev.pagination.measurementGeneration();
  hRev.pagination.prepareAdjacentTarget(
    new ReaderPageTurnTarget(3, 0),
    'next',
    { originChapterIndex: 1, originPageStartScalar: 0, generation: 1 } as never,
    1,
    1,
    () => {},
    (err) => { ch3Err = err; },
  );
  assert.ok(ch3Err);
  assert.ok(hRev.pagination.measurementGeneration() > genBeforeSyncFail);
  assert.equal(hRev.renderState.published.paginationWork.busy, false);
  for (const k of preparedPrevKeys) {
    assert.equal(testHarness.releasedKeys.includes(k), false, `completed prepared reverse key ${k} must survive failed adjacent loadAdjacent`);
    assert.ok(hRev.pagination.nativeParagraphResources.get(k));
  }

  // C5b: suspended async loadAdjacent + interruptAdjacentMeasurement() bumps measurementGeneration, clears busy, and preserves preparedPrevKeys
  testHarness.releasedKeys.length = 0;
  hRev.setLoadAdjacentHandler(() => {
    // Keep async loadAdjacent pending without invoking ready or fail
  });
  const genBeforeAsyncInterrupt = hRev.pagination.measurementGeneration();
  hRev.pagination.prepareAdjacentTarget(
    new ReaderPageTurnTarget(3, 0),
    'next',
    { originChapterIndex: 1, originPageStartScalar: 0, generation: 2 } as never,
    1,
    1,
    () => {},
    () => {},
  );
  assert.equal(hRev.renderState.published.paginationWork.busy, true);
  hRev.pagination.interruptAdjacentMeasurement();
  hRev.setLoadAdjacentHandler(undefined);
  assert.ok(hRev.pagination.measurementGeneration() > genBeforeAsyncInterrupt);
  assert.equal(hRev.renderState.published.paginationWork.busy, false);
  for (const k of preparedPrevKeys) {
    assert.equal(testHarness.releasedKeys.includes(k), false, `completed prepared reverse key ${k} must survive interrupted pending loadAdjacent`);
    assert.ok(hRev.pagination.nativeParagraphResources.get(k));
  }

  hRev.pagination.measureAndPublishFirstPage(ch2MultiBatch, 0, 0, 1, 1);
  await hRev.flushMicrotasksAndFrames();
  assert.equal(hRev.renderState.published.currentChapter?.chapterIndex, 2);
  assert.equal(hRev.renderState.published.currentPage!.fragments.length, 18);
});

test('13) preemption re-entrancy: superseded.onError observes busy === true and interruptAdjacentMeasurement() inside onError aborts incoming loadAdjacent', async () => {
  testHarness.nowMs = 1000;
  testHarness.charsPerLine = 54;
  testHarness.lineHeightVp = 25;
  testHarness.titleHeightVp = 12;
  testHarness.onMeasureParagraph = undefined;
  testHarness.onPackForward = undefined;

  const ch1Active = makeChapter(1, 'M'.repeat(54), { title: 'Active Ch1' });

  // A) discoverPreviousChapterLastPage preempts active pendingAdjacentJob
  const hA = createHarness({ bodyHeight: 600, paragraphSpacing: 10, chapterOrder: [0, 1, 2] });
  hA.chapterWindow.setCurrent(ch1Active);
  hA.pagination.measureAndPublishFirstPage(ch1Active, 0, 0, 1, 1);
  await hA.flushMicrotasksAndFrames();
  assert.ok(hA.renderState.published.currentPage);
  const loadCallsA: number[] = [];
  hA.setLoadAdjacentHandler((chIdx) => { loadCallsA.push(chIdx); });

  let busyInDiscoverError: boolean | undefined;
  let performKindInDiscoverError: string | undefined;
  hA.pagination.prepareAdjacentTarget(
    new ReaderPageTurnTarget(2, 0),
    'next',
    { originChapterIndex: 1, originPageStartScalar: 0, generation: 1 } as never,
    1,
    1,
    () => {},
    () => {
      busyInDiscoverError = hA.renderState.published.paginationWork.busy;
      performKindInDiscoverError = hA.pageTurn.perform('previous', 'manual').kind;
    },
  );
  assert.deepEqual(loadCallsA, [2]);
  hA.pagination.discoverPreviousChapterLastPage(0, 1, 0, true);
  assert.equal(busyInDiscoverError, true);
  assert.equal(performKindInDiscoverError, 'busy');
  assert.deepEqual(loadCallsA, [2, 0]);

  // Interrupting inside superseded.onError aborts the incoming discoverPreviousChapterLastPage before loadAdjacent(0)
  const hAInterrupt = createHarness({ bodyHeight: 600, paragraphSpacing: 10, chapterOrder: [0, 1, 2] });
  hAInterrupt.chapterWindow.setCurrent(ch1Active);
  hAInterrupt.pagination.measureAndPublishFirstPage(ch1Active, 0, 0, 1, 1);
  await hAInterrupt.flushMicrotasksAndFrames();
  const loadCallsAInterrupt: number[] = [];
  hAInterrupt.setLoadAdjacentHandler((chIdx) => { loadCallsAInterrupt.push(chIdx); });
  hAInterrupt.pagination.prepareAdjacentTarget(
    new ReaderPageTurnTarget(2, 0),
    'next',
    { originChapterIndex: 1, originPageStartScalar: 0, generation: 1 } as never,
    1,
    1,
    () => {},
    () => {
      assert.equal(hAInterrupt.renderState.published.paginationWork.busy, true);
      assert.equal(hAInterrupt.pageTurn.perform('previous', 'manual').kind, 'busy');
      hAInterrupt.pagination.interruptAdjacentMeasurement();
    },
  );
  hAInterrupt.pagination.discoverPreviousChapterLastPage(0, 1, 0, true);
  assert.deepEqual(loadCallsAInterrupt, [2]);
  assert.equal(hAInterrupt.renderState.published.paginationWork.busy, false);
  // Proves currentPage is published and pageTurn.perform is non-vacuous once busy clears
  assert.equal(hAInterrupt.pageTurn.perform('previous', 'manual').kind, 'preparing');

  // B) prepareAdjacentTarget preempts active pendingAdjacentJob
  const hB = createHarness({ bodyHeight: 600, paragraphSpacing: 10, chapterOrder: [0, 1, 2, 3] });
  hB.chapterWindow.setCurrent(ch1Active);
  hB.pagination.measureAndPublishFirstPage(ch1Active, 0, 0, 1, 1);
  await hB.flushMicrotasksAndFrames();
  assert.ok(hB.renderState.published.currentPage);
  const loadCallsB: number[] = [];
  hB.setLoadAdjacentHandler((chIdx) => { loadCallsB.push(chIdx); });

  let busyInPrepareError: boolean | undefined;
  let performKindInPrepareError: string | undefined;
  hB.pagination.prepareAdjacentTarget(
    new ReaderPageTurnTarget(2, 0),
    'next',
    { originChapterIndex: 1, originPageStartScalar: 0, generation: 1 } as never,
    1,
    1,
    () => {},
    () => {
      busyInPrepareError = hB.renderState.published.paginationWork.busy;
      performKindInPrepareError = hB.pageTurn.perform('previous', 'manual').kind;
    },
  );
  hB.pagination.prepareAdjacentTarget(
    new ReaderPageTurnTarget(3, 0),
    'next',
    { originChapterIndex: 1, originPageStartScalar: 0, generation: 2 } as never,
    1,
    1,
    () => {},
    () => {},
  );
  assert.equal(busyInPrepareError, true);
  assert.equal(performKindInPrepareError, 'busy');
  assert.deepEqual(loadCallsB, [2, 3]);

  // Interrupting inside superseded.onError aborts the incoming prepareAdjacentTarget before loadAdjacent(3)
  const hBInterrupt = createHarness({ bodyHeight: 600, paragraphSpacing: 10, chapterOrder: [0, 1, 2, 3] });
  hBInterrupt.chapterWindow.setCurrent(ch1Active);
  hBInterrupt.pagination.measureAndPublishFirstPage(ch1Active, 0, 0, 1, 1);
  await hBInterrupt.flushMicrotasksAndFrames();
  const loadCallsBInterrupt: number[] = [];
  hBInterrupt.setLoadAdjacentHandler((chIdx) => { loadCallsBInterrupt.push(chIdx); });
  hBInterrupt.pagination.prepareAdjacentTarget(
    new ReaderPageTurnTarget(2, 0),
    'next',
    { originChapterIndex: 1, originPageStartScalar: 0, generation: 1 } as never,
    1,
    1,
    () => {},
    () => {
      assert.equal(hBInterrupt.renderState.published.paginationWork.busy, true);
      assert.equal(hBInterrupt.pageTurn.perform('previous', 'manual').kind, 'busy');
      hBInterrupt.pagination.interruptAdjacentMeasurement();
    },
  );
  hBInterrupt.pagination.prepareAdjacentTarget(
    new ReaderPageTurnTarget(3, 0),
    'next',
    { originChapterIndex: 1, originPageStartScalar: 0, generation: 2 } as never,
    1,
    1,
    () => {},
    () => {},
  );
  assert.deepEqual(loadCallsBInterrupt, [2]);
  assert.equal(hBInterrupt.renderState.published.paginationWork.busy, false);
  assert.equal(hBInterrupt.pageTurn.perform('previous', 'manual').kind, 'preparing');
});

test('14) #7 Omission 1: partial window [4096, 10540) at anchor 10508 expands before to match full-chapter canonical page, indexed fast path uses 0 expansions, and admitExpandedEntryWindow re-canonicalizes', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  testHarness.nowMs = 1000;
  testHarness.charsPerLine = 54;
  testHarness.lineHeightVp = 25;
  testHarness.titleHeightVp = 12;
  testHarness.onMeasureParagraph = undefined;
  testHarness.onPackForward = undefined;

  const fullContent = `${Array.from({ length: 188 }, () => 'A'.repeat(54)).join('\n\n')}${'Z'.repeat(14)}`;
  assert.equal(fullContent.length, 10540);
  const fullChapter = makeChapter(0, fullContent, { title: 'Long Chapter' });
  const partialChapter = makeChapter(0, fullContent.slice(4096, 10540), {
    title: 'Long Chapter',
    documentRange: { startScalar: 4096, endScalar: 10540, totalScalars: 10540 },
  });

  // 1) Baseline: full-chapter canonical page containing anchor 10508.
  const hFull = createHarness({
    bodyHeight: 200,
    paragraphSpacing: 10,
    chapterOrder: [0],
    fullChapters: new Map([[0, fullChapter]]),
  });
  hFull.chapterWindow.setCurrent(fullChapter);
  hFull.pagination.measureAndPublishFirstPage(fullChapter, 10508, 10508 / 10540, 1, 1);
  await hFull.flushMicrotasksAndFrames(256);
  assert.deepEqual(hFull.failures, []);
  const expectedPage = hFull.renderState.published.currentPage!;
  assert.ok(expectedPage.startScalar >= 4096, `expected canonical last page (${expectedPage.startScalar}) to lie inside [4096, 10540)`);
  assert.ok(expectedPage.endScalar <= 10540);
  assert.ok(expectedPage.startScalar <= 10508 && 10508 < expectedPage.endScalar);
  assert.ok(expectedPage.contentHeight >= 120, `expected full canonical page without massive whitespace, got contentHeight=${expectedPage.contentHeight}`);

  // 2) Partial window [4096, 10540) at anchor 10508 must expand 'before' and match full-chapter canonical page identically.
  const hPartial = createHarness({
    bodyHeight: 200,
    paragraphSpacing: 10,
    chapterOrder: [0],
    fullChapters: new Map([[0, fullChapter]]),
  });
  hPartial.chapterWindow.setCurrent(partialChapter);
  hPartial.pagination.measureAndPublishFirstPage(partialChapter, 10508, 10508 / 10540, 1, 1);
  const recoveredPage = await hPartial.waitForSettledFirstPage(t);
  assert.deepEqual(hPartial.failures, []);
  assert.deepEqual(hPartial.expandedCalls, [{ anchor: 4096, direction: 'before' }]);
  assert.equal(recoveredPage.startScalar, expectedPage.startScalar);
  assert.equal(recoveredPage.endScalar, expectedPage.endScalar);
  assert.equal(recoveredPage.fragments.length, expectedPage.fragments.length);
  assert.equal(recoveredPage.contentHeight, expectedPage.contentHeight);
  assert.deepEqual(hPartial.persistCalls, [{ chapterIndex: 0, chapterOffset: expectedPage.startScalar }]);

  // 3) Already-indexed fast path: re-entering partial window when canonical page start is within [4096, 10540) uses 0 expansions.
  hPartial.expandedCalls.length = 0;
  hPartial.pagination.measureAndPublishFirstPage(partialChapter, 10508, 10508 / 10540, 1, 1);
  await hPartial.flushMicrotasksAndFrames(256);
  assert.equal(hPartial.expandedCalls.length, 0);
  assert.equal(hPartial.renderState.published.currentPage!.startScalar, expectedPage.startScalar);
  assert.equal(hPartial.renderState.published.currentPage!.endScalar, expectedPage.endScalar);

  // 4) Defense-in-depth in admitExpandedEntryWindow: non-canonical partial page re-canonicalizes preserving anchor 10508.
  const hDefense = createHarness({
    bodyHeight: 200,
    paragraphSpacing: 10,
    chapterOrder: [0],
    fullChapters: new Map([[0, fullChapter]]),
  });
  hDefense.chapterWindow.setCurrent(partialChapter);
  hDefense.pagination.measureAndPublishFirstPage(partialChapter, 10508, 10508 / 10540, 1, 1, undefined, false);
  await hDefense.flushMicrotasksAndFrames(256);
  const nonCanonicalPage = hDefense.renderState.published.currentPage!;
  assert.notEqual(nonCanonicalPage.startScalar, expectedPage.startScalar);
  assert.ok(expectedPage.contentHeight > nonCanonicalPage.contentHeight);
  hDefense.renderState.published.activeRequestedAnchor = 10508;
  const fullMap = readingChapterLayoutMap(fullChapter);
  const fullRanges = [new ParagraphRange('p-0-0', 0, fullContent.length, 0, fullContent.length)];
  const admitted = hDefense.pagination.admitExpandedEntryWindow(partialChapter, fullChapter, fullRanges, fullMap);
  assert.equal(admitted, true);
  await hDefense.flushMicrotasksAndFrames(256);
  assert.equal(hDefense.renderState.published.currentPage!.startScalar, expectedPage.startScalar);
  assert.equal(hDefense.renderState.published.currentPage!.endScalar, expectedPage.endScalar);
  assert.equal(hDefense.renderState.published.currentPage!.contentHeight, expectedPage.contentHeight);
});

test('15) #7 Omission 2: no-animation cross-chapter previous from Ch1 P0 (1-page & multi-page unindexed, cached & evicted Ch0) lands on exact [112, 166) then [0, 110)', async () => {
  testHarness.nowMs = 1000;
  testHarness.charsPerLine = 54;
  testHarness.lineHeightVp = 25;
  testHarness.titleHeightVp = 12;
  testHarness.onMeasureParagraph = undefined;
  testHarness.onPackForward = undefined;

  const ch0 = makeChapter(0, `${'A'.repeat(54)}\n\n${'B'.repeat(54)}\n\n${'C'.repeat(54)}`, { title: 'Short Last Page Ch0' });
  const ch1Single = makeChapter(1, 'D'.repeat(54), { title: 'Single Page Ch1' });
  const ch1Multi = makeChapter(1, `${'D'.repeat(54)}\n\n${'E'.repeat(54)}\n\n${'F'.repeat(54)}`, { title: 'Multi Page Ch1' });

  for (const scenario of [
    { name: '1-page Ch1 + cached Ch0', ch1: ch1Single, evictCh0: false },
    { name: 'multi-page unindexed Ch1 + cached Ch0', ch1: ch1Multi, evictCh0: false },
    { name: '1-page Ch1 + evicted Ch0', ch1: ch1Single, evictCh0: true },
    { name: 'multi-page unindexed Ch1 + evicted Ch0', ch1: ch1Multi, evictCh0: true },
  ]) {
    const fullChapters = new Map<number, ReadingSessionChapter>([[0, ch0], [1, scenario.ch1]]);
    const h = createHarness({
      bodyHeight: 100,
      paragraphSpacing: 10,
      pageTransition: 'none',
      chapterOrder: [0, 1],
      fullChapters,
    });

    // Forward through Ch0 P0 [0, 110) -> Ch0 P1 [112, 166) to index Ch0 canonically.
    h.chapterWindow.setCurrent(ch0);
    h.pagination.measureAndPublishFirstPage(ch0, 0, 0, 1, 1);
    await h.flushMicrotasksAndFrames();
    assert.equal(h.renderState.published.currentPage!.startScalar, 0, scenario.name);
    assert.equal(h.renderState.published.currentPage!.endScalar, 110, scenario.name);

    assert.equal(h.pageTurn.perform('next', 'manual').kind, 'preparing', scenario.name);
    await h.flushMicrotasksAndFrames();
    assert.equal(h.renderState.published.currentPage!.startScalar, 112, scenario.name);
    assert.equal(h.renderState.published.currentPage!.endScalar, 166, scenario.name);
    const ch0Key = h.renderState.published.chapterKeys.get(0)!;
    assert.equal(h.renderState.published.physicalPagination.index.has(ch0Key), true, scenario.name);

    // Move into Ch1 P0.
    h.chapterWindow.setCurrent(scenario.ch1);
    h.pagination.measureAndPublishFirstPage(scenario.ch1, 0, 0, 1, 1);
    await h.flushMicrotasksAndFrames();
    assert.equal(h.renderState.published.currentChapter?.chapterIndex, 1, scenario.name);
    assert.equal(h.renderState.published.currentPage!.startScalar, 0, scenario.name);
    assert.equal(h.renderState.published.currentPage!.endScalar, scenario.ch1 === ch1Single ? 54 : 110, scenario.name);

    if (scenario.evictCh0) {
      // Simulate Ch0 body eviction while chapterKeys & pagination index retain Ch0 manifest;
      // loadAdjacent delivers Ch0 asynchronously WITHOUT calling chapterWindow.setCurrent(ch0) first.
      h.chapterWindow.configure('local', 'book-canonical', [0, 1, 99]);
      h.chapterWindow.configure('local', 'book-canonical', [0, 1]);
      h.chapterWindow.setCurrent(scenario.ch1);
      assert.equal(h.chapterWindow.get(0), undefined, scenario.name);
      h.setLoadAdjacentHandler((chIdx, ready, fail) => {
        const loaded = fullChapters.get(chIdx);
        if (!loaded) {
          fail(new Error(`missing ${chIdx}`));
          return;
        }
        queueMicrotask(() => ready(loaded));
      });
    }

    const turnBack1 = h.pageTurn.perform('previous', 'manual');
    assert.equal(turnBack1.kind, 'preparing', scenario.name);
    await h.flushMicrotasksAndFrames();

    // Must land on exact [112, 166), NOT reverse-packed [56, 166).
    assert.equal(h.renderState.published.currentChapter?.chapterIndex, 0, scenario.name);
    assert.equal(h.renderState.published.currentPage!.startScalar, 112, scenario.name);
    assert.equal(h.renderState.published.currentPage!.endScalar, 166, scenario.name);
    assert.equal(h.renderState.published.physicalPagination.draft, undefined, scenario.name);
    assert.equal(h.chapterWindow.currentIndex(), 0, scenario.name);

    // Next previous turn must land on Ch0 P0 [0, 110).
    assert.equal(h.pageTurn.perform('previous', 'manual').kind, 'preparing', scenario.name);
    await h.flushMicrotasksAndFrames();
    assert.equal(h.renderState.published.currentChapter?.chapterIndex, 0, scenario.name);
    assert.equal(h.renderState.published.currentPage!.startScalar, 0, scenario.name);
    assert.equal(h.renderState.published.currentPage!.endScalar, 110, scenario.name);
    assert.equal(h.renderState.published.physicalPagination.draft, undefined, scenario.name);
  }

  // Also verify prepareOnly=true on an already-indexed previous chapter routes forward and delivers [112, 166) via onReversePrepared.
  const hPrep = createHarness({
    bodyHeight: 100,
    paragraphSpacing: 10,
    pageTransition: 'none',
    chapterOrder: [0, 1],
    fullChapters: new Map([[0, ch0], [1, ch1Multi]]),
  });
  hPrep.chapterWindow.setCurrent(ch0);
  hPrep.pagination.measureAndPublishFirstPage(ch0, 0, 0, 1, 1);
  await hPrep.flushMicrotasksAndFrames();
  assert.equal(hPrep.pageTurn.perform('next', 'manual').kind, 'preparing');
  await hPrep.flushMicrotasksAndFrames();
  hPrep.chapterWindow.setCurrent(ch1Multi);
  hPrep.pagination.measureAndPublishFirstPage(ch1Multi, 0, 0, 1, 1);
  await hPrep.flushMicrotasksAndFrames();
  let reversePrepared: InstanceType<typeof PhysicalReadingPage> | undefined;
  hPrep.setReversePreparedHandler((page) => { reversePrepared = page; });
  hPrep.pagination.discoverPreviousChapterLastPage(0, 1, 0, true, hPrep.renderState.published.materializedContext());
  await hPrep.flushMicrotasksAndFrames();
  assert.ok(reversePrepared);
  assert.equal(reversePrepared.startScalar, 112);
  assert.equal(reversePrepared.endScalar, 166);
});

test('16) #5/#7: cold-start Ch1 -> unindexed Ch0 walks canonically for both animated and non-animated turns, writes 0 temp progress, and never fires onReverseCommitted before commit', async () => {
  testHarness.nowMs = 1000;
  testHarness.charsPerLine = 54;
  testHarness.lineHeightVp = 25;
  testHarness.titleHeightVp = 12;
  testHarness.onMeasureParagraph = undefined;
  testHarness.onPackForward = undefined;

  const ch0 = makeChapter(0, `${'A'.repeat(54)}\n\n${'B'.repeat(54)}\n\n${'C'.repeat(54)}`, { title: 'Unindexed Ch0' });
  const ch1 = makeChapter(1, 'D'.repeat(54), { title: 'Cold Ch1' });

  // 1) Non-animated cold-start Ch1 -> unindexed Ch0 walks forward canonically to [112, 166),
  //    writes 0 intermediate progress entries, and fires onReverseCommitted only after publish.
  const hNoAnim = createHarness({
    bodyHeight: 100,
    paragraphSpacing: 10,
    pageTransition: 'none',
    chapterOrder: [0, 1],
    fullChapters: new Map([[0, ch0], [1, ch1]]),
  });
  hNoAnim.chapterWindow.setCurrent(ch1);
  hNoAnim.pagination.measureAndPublishFirstPage(ch1, 0, 0, 1, 1);
  await hNoAnim.flushMicrotasksAndFrames();
  hNoAnim.visibleCommits.length = 0;
  hNoAnim.persistCalls.length = 0;
  hNoAnim.reverseCommittedCalls.length = 0;

  // Also test that onReverseCommitted stays empty immediately after starting previous turn before frames flush.
  assert.equal(hNoAnim.pageTurn.perform('previous', 'manual').kind, 'preparing');
  assert.deepEqual(hNoAnim.reverseCommittedCalls, []);
  await hNoAnim.flushMicrotasksAndFrames();

  assert.equal(hNoAnim.renderState.published.currentChapter?.chapterIndex, 0);
  assert.equal(hNoAnim.renderState.published.currentPage!.startScalar, 112);
  assert.equal(hNoAnim.renderState.published.currentPage!.endScalar, 166);
  assert.deepEqual(hNoAnim.reverseCommittedCalls, [true]);
  assert.deepEqual(hNoAnim.visibleCommits, []);
  assert.deepEqual(hNoAnim.persistCalls, [{ chapterIndex: 0, chapterOffset: 112 }]);

  // 2) Animated cold-start Ch1 -> unindexed Ch0 (prepareOnly=true) delivers canonical [112, 166) via onReversePrepared with 0 progress writes.
  const hPrep = createHarness({
    bodyHeight: 100,
    paragraphSpacing: 10,
    pageTransition: 'simulation',
    chapterOrder: [0, 1],
    fullChapters: new Map([[0, ch0], [1, ch1]]),
  });
  hPrep.chapterWindow.setCurrent(ch1);
  hPrep.pagination.measureAndPublishFirstPage(ch1, 0, 0, 1, 1);
  await hPrep.flushMicrotasksAndFrames();
  hPrep.visibleCommits.length = 0;
  hPrep.persistCalls.length = 0;
  let preparedPage: InstanceType<typeof PhysicalReadingPage> | undefined;
  hPrep.setReversePreparedHandler((page) => { preparedPage = page; });
  hPrep.pagination.discoverPreviousChapterLastPage(0, 1, 0, true, hPrep.renderState.published.materializedContext());
  await hPrep.flushMicrotasksAndFrames();
  assert.ok(preparedPage);
  assert.equal(preparedPage.startScalar, 112);
  assert.equal(preparedPage.endScalar, 166);
  assert.deepEqual(hPrep.persistCalls, []);

  // 3) Cancellation mid-walk clears draft cleanly without indexing partial Ch0.
  const ch0Long = makeChapter(0, Array.from({ length: 90 }, (_, idx) => String.fromCharCode(65 + (idx % 26)).repeat(54)).join('\n\n'), { title: 'Long Ch0' });
  const hCancel = createHarness({
    bodyHeight: 100,
    paragraphSpacing: 10,
    pageTransition: 'simulation',
    chapterOrder: [0, 1],
    fullChapters: new Map([[0, ch0Long], [1, ch1]]),
  });
  hCancel.chapterWindow.setCurrent(ch1);
  hCancel.pagination.measureAndPublishFirstPage(ch1, 0, 0, 1, 1);
  await hCancel.flushMicrotasksAndFrames();
  hCancel.persistCalls.length = 0;
  let cancelledPrepared: InstanceType<typeof PhysicalReadingPage> | undefined;
  hCancel.setReversePreparedHandler((page) => { cancelledPrepared = page; });
  hCancel.pagination.discoverPreviousChapterLastPage(0, 1, 0, true, hCancel.renderState.published.materializedContext());
  hCancel.pagination.interruptAdjacentMeasurement();
  await hCancel.flushMicrotasksAndFrames();
  assert.equal(cancelledPrepared, undefined);
  assert.equal(hCancel.renderState.published.physicalPagination.draft, undefined);
  assert.equal(hCancel.renderState.published.physicalPagination.index.has({
    sourceId: 'local',
    bookId: 'book-canonical',
    chapterIndex: 0,
    layoutSignature: 'sig-canonical-v1',
    contentVersion: 'ver-0',
  }), false);
  assert.deepEqual(hCancel.persistCalls, []);

  // 4) Even when Ch0 IS already indexed, onReverseCommitted fires only after measurement commits, NOT before.
  const hCommitTiming = createHarness({
    bodyHeight: 100,
    paragraphSpacing: 10,
    pageTransition: 'none',
    chapterOrder: [0, 1],
    fullChapters: new Map([[0, ch0], [1, ch1]]),
  });
  hCommitTiming.chapterWindow.setCurrent(ch0);
  hCommitTiming.pagination.measureAndPublishFirstPage(ch0, 0, 0, 1, 1);
  await hCommitTiming.flushMicrotasksAndFrames();
  assert.equal(hCommitTiming.pageTurn.perform('next', 'manual').kind, 'preparing');
  await hCommitTiming.flushMicrotasksAndFrames();
  hCommitTiming.chapterWindow.setCurrent(ch1);
  hCommitTiming.pagination.measureAndPublishFirstPage(ch1, 0, 0, 1, 1);
  await hCommitTiming.flushMicrotasksAndFrames();
  hCommitTiming.reverseCommittedCalls.length = 0;
  let seenDuringAsyncPersist = false;
  hCommitTiming.setPersistHandler(async () => {
    // Pause commit until next tick; onReverseCommitted must still be false during measurement/persist.
    if (hCommitTiming.reverseCommittedCalls.length > 0) seenDuringAsyncPersist = true;
    await new Promise<void>(resolve => setImmediate(resolve));
  });
  const backIndexed = hCommitTiming.pageTurn.perform('previous', 'manual');
  assert.equal(backIndexed.kind, 'preparing');
  assert.deepEqual(hCommitTiming.reverseCommittedCalls, []);
  await hCommitTiming.flushMicrotasksAndFrames();
  assert.equal(seenDuringAsyncPersist, false);
  assert.deepEqual(hCommitTiming.reverseCommittedCalls, [true]);
});

test('17) #8: 9,920-char qualifyReadingEntryWindow recovery produces full page [9760, 9920) with 0 temp writes, and recovery bounds/first-frame chunking enforce 32768 and 4096 caps', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  testHarness.nowMs = 1000;
  testHarness.charsPerLine = 20;
  testHarness.lineHeightVp = 20;
  testHarness.titleHeightVp = 0;
  testHarness.onMeasureParagraph = undefined;
  testHarness.onPackForward = undefined;

  // Build 9,920-char chapter where full page fits 8 lines * 20 = 160 chars (`bodyHeight: 160`) while enforcing
  // 32,768 recovery window cap and 4,096 first-frame canonical chunking.
  const paraBody = Array.from({ length: 123 }, () => `${'X'.repeat(79)}\n`).join('') + 'X'.repeat(80);
  assert.equal(paraBody.length, 9920);
  const full9920 = makeChapter(0, paraBody, { title: '9920 Long Chapter' });
  const rawSlice = makeChapter(0, paraBody.slice(4200, 9920), {
    title: '9920 Long Chapter',
    documentRange: { startScalar: 4200, endScalar: 9920, totalScalars: 9920 },
  });
  const qualifiedSnapshot = qualifyReadingEntryWindow({
    chapter: rawSlice,
    progress: { kind: 'restored', sourceId: 'local', bookId: 'book-canonical', chapterIndex: 0, chapterOffset: 9888, chapterProgress: 0.99 },
    requestedScalar: 9888,
    isCurrent: () => true,
  }, 'lineSeparated');
  assert.ok(qualifiedSnapshot !== undefined);

  const h9920 = createHarness({
    bodyHeight: 160,
    paragraphSpacing: 0,
    chapterOrder: [0],
    fullChapters: new Map([[0, full9920]]),
  });
  h9920.chapterWindow.setCurrent(qualifiedSnapshot.chapter);
  h9920.pagination.measureAndPublishFirstPage(qualifiedSnapshot.chapter, 9888, 9888 / 9920, 1, 1);
  const recovered = await h9920.waitForSettledFirstPage(t);
  assert.deepEqual(h9920.failures, []);
  assert.deepEqual(h9920.expandedCalls, [{ anchor: 4240, direction: 'before' }]);
  assert.equal(recovered.startScalar, 9760);
  assert.equal(recovered.endScalar, 9920);
  assert.deepEqual(h9920.persistCalls, [{ chapterIndex: 0, chapterOffset: 9760 }]);

  // Anchor beyond CANONICAL_RECOVERY_WINDOW_LIMIT (32768) avoids unbounded expansion from 0 while staying functional.
  const hugeContent = Array.from({ length: 500 }, () => `${'Y'.repeat(79)}\n`).join('');
  const hugeFull = makeChapter(0, hugeContent, { title: 'Huge 40K Chapter' });
  const hugePartial = makeChapter(0, hugeFull.content.slice(30000, 40000), {
    title: 'Huge 40K Chapter',
    documentRange: { startScalar: 30000, endScalar: 40000, totalScalars: 40000 },
  });
  const hBounded = createHarness({
    bodyHeight: 160,
    paragraphSpacing: 0,
    chapterOrder: [0],
    fullChapters: new Map([[0, hugeFull]]),
  });
  hBounded.chapterWindow.setCurrent(hugePartial);
  hBounded.pagination.measureAndPublishFirstPage(hugePartial, 36000, 0.9, 1, 1);
  const boundedPage = await hBounded.waitForSettledFirstPage(t);
  assert.deepEqual(hBounded.failures, []);
  assert.ok(boundedPage.startScalar <= 36000 && 36000 < boundedPage.endScalar);
  assert.deepEqual(hBounded.expandedCalls, []);
  assert.deepEqual(hBounded.persistCalls, [{ chapterIndex: 0, chapterOffset: 36000 }]);

  // Full 10,000-char canonical walk yields at CANONICAL_PREFIX_FIRST_FRAME_LIMIT (4096) via postFrameCallback across multiple frames even when clock stays still.
  const chunkedCh = makeChapter(0, Array.from({ length: 125 }, () => `${'Z'.repeat(79)}\n`).join(''), { title: 'Chunked 10K' });
  const hChunked = createHarness({
    bodyHeight: 200,
    paragraphSpacing: 0,
    chapterOrder: [0],
    fullChapters: new Map([[0, chunkedCh]]),
  });
  hChunked.chapterWindow.setCurrent(chunkedCh);
  hChunked.pagination.measureAndPublishFirstPage(chunkedCh, 9900, 0.99, 1, 1);
  await hChunked.flushMicrotasksAndFrames(64);
  assert.ok(hChunked.getFrameCallbacksScheduled() >= 2, `expected multi-frame chunking at 4096 scalars, got ${hChunked.getFrameCallbacksScheduled()}`);
});

class CountingChapterWindow extends ReadingChapterWindow {
  getCalls = 0;

  get(chapterIndex: number): ReadingSessionChapter | undefined {
    this.getCalls += 1;
    return super.get(chapterIndex);
  }
}

function createDeferredChapterLoads() {
  const calls: Array<{
    bookId: string;
    chapterIndex: number;
    isCurrent: (() => boolean) | undefined;
    resolve: (chapter: ReadingSessionChapter) => void;
    reject: (error: Error) => void;
  }> = [];
  const impl = (bookId: string, chapterIndex: number, isCurrent?: () => boolean): Promise<ReadingSessionChapter> =>
    new Promise<ReadingSessionChapter>((resolve, reject) => {
      calls.push({ bookId, chapterIndex, isCurrent, resolve, reject });
    });
  return { calls, impl };
}

function retireDualControllerState(
  h: ReturnType<typeof createHarness>,
  mode: 'book' | 'selection' | 'reopen',
): void {
  const session = h.chapterSession;
  assert.ok(session, 'real chapter session must be wired');
  if (mode === 'selection') {
    h.route.advanceChapterSelectionToken();
    return;
  }
  if (mode === 'book') {
    session.beginIdentityChange();
    session.resumeMountAfterIdentityChange();
    return;
  }
  session.unmountSession();
  session.resumeMountAfterIdentityChange();
}

test('U01 adjacent preparation: real chapter session owns the single cache lookup; hot hit is synchronous with zero gateway loads, cold load queries once and measures once', async () => {
  testHarness.nowMs = 1000;
  testHarness.charsPerLine = 54;
  testHarness.lineHeightVp = 25;
  testHarness.titleHeightVp = 12;
  testHarness.onMeasureParagraph = undefined;
  testHarness.onPackForward = undefined;

  const ch1 = makeChapter(1, 'C'.repeat(54) + '\n\n' + 'D'.repeat(54), { title: 'Ch1' });
  const ch2 = makeChapter(2, 'E'.repeat(54) + '\n\n' + 'F'.repeat(54), { title: 'Ch2' });

  {
    const window = new CountingChapterWindow();
    const h = createHarness({
      bodyHeight: 140,
      paragraphSpacing: 10,
      chapterOrder: [0, 1, 2],
      chapterWindow: window,
      realChapterSession: true,
    });
    h.chapterWindow.setCurrent(ch1);
    assert.equal(h.chapterWindow.admitNeighbour(ch2), true);
    h.setChapterLoadImpl(() => { throw new Error('hot adjacent hit must not call gateway loadChapter'); });
    window.getCalls = 0;
    const prepared: PreparedReaderPageTurnType[] = [];
    const errors: Error[] = [];
    h.pagination.prepareAdjacentTarget(
      new ReaderPageTurnTarget(2, 0),
      'next',
      { originChapterIndex: 1, originPageStartScalar: 0, generation: 1 } as never,
      1,
      1,
      (p) => { prepared.push(p); },
      (e) => { errors.push(e); },
    );
    assert.equal(window.getCalls, 1);
    assert.deepEqual(h.chapterLoadCalls, []);
    assert.equal(prepared.length, 1, 'hot hit must deliver synchronously exactly once');
    assert.equal(errors.length, 0);
    await h.flushMicrotasksAndFrames();
    assert.equal(prepared.length, 1, 'hot hit must not deliver a second prepared page after flush');
    assert.equal(errors.length, 0);
    assert.equal(window.getCalls, 1);
    assert.deepEqual(h.chapterLoadCalls, []);
  }

  {
    const window = new CountingChapterWindow();
    const h = createHarness({
      bodyHeight: 140,
      paragraphSpacing: 10,
      chapterOrder: [0, 1, 2],
      chapterWindow: window,
      realChapterSession: true,
    });
    h.chapterWindow.setCurrent(ch1);
    const loads = createDeferredChapterLoads();
    h.setChapterLoadImpl(loads.impl);
    window.getCalls = 0;
    const prepared: PreparedReaderPageTurnType[] = [];
    const errors: Error[] = [];
    h.pagination.prepareAdjacentTarget(
      new ReaderPageTurnTarget(2, 0),
      'next',
      { originChapterIndex: 1, originPageStartScalar: 0, generation: 1 } as never,
      1,
      1,
      (p) => { prepared.push(p); },
      (e) => { errors.push(e); },
    );
    assert.equal(window.getCalls, 1);
    assert.equal(loads.calls.length, 1);
    assert.deepEqual(h.chapterLoadCalls, [{ bookId: 'book-canonical', chapterIndex: 2 }]);
    assert.equal(prepared.length, 0);
    loads.calls[0].resolve(ch2);
    await h.flushMicrotasksAndFrames();
    assert.equal(prepared.length, 1);
    assert.equal(errors.length, 0);
    assert.equal(window.getCalls, 1);
    assert.equal(loads.calls.length, 1);
    assert.deepEqual(h.chapterLoadCalls, [{ bookId: 'book-canonical', chapterIndex: 2 }]);
  }
});

test('U01 reverse preparation: real chapter session owns the single cache lookup; hot hit queries once with zero gateway loads, cold load queries once and prepares once', async () => {
  testHarness.nowMs = 1000;
  testHarness.charsPerLine = 54;
  testHarness.lineHeightVp = 25;
  testHarness.titleHeightVp = 12;
  testHarness.onMeasureParagraph = undefined;
  testHarness.onPackForward = undefined;

  const ch0 = makeChapter(0, 'A'.repeat(54) + '\n\n' + 'B'.repeat(54) + '\n\n' + 'C'.repeat(54), { title: 'Ch0' });
  const ch1 = makeChapter(1, 'D'.repeat(54), { title: 'Ch1' });

  {
    const window = new CountingChapterWindow();
    const h = createHarness({
      bodyHeight: 100,
      paragraphSpacing: 10,
      chapterOrder: [0, 1],
      chapterWindow: window,
      realChapterSession: true,
    });
    h.chapterWindow.setCurrent(ch1);
    h.pagination.measureAndPublishFirstPage(ch1, 0, 0, 1, 1);
    await h.flushMicrotasksAndFrames();
    assert.equal(h.chapterWindow.admitNeighbour(ch0), true);
    h.setChapterLoadImpl(() => { throw new Error('hot reverse hit must not call gateway loadChapter'); });
    let reversePrepared = 0;
    h.setReversePreparedHandler(() => { reversePrepared += 1; });
    window.getCalls = 0;
    h.pagination.discoverPreviousChapterLastPage(0, 1, 0, true, h.renderState.published.materializedContext());
    assert.equal(window.getCalls, 1);
    assert.deepEqual(h.chapterLoadCalls, []);
    await h.flushMicrotasksAndFrames();
    assert.equal(reversePrepared, 1);
    assert.equal(window.getCalls, 1);
    assert.deepEqual(h.chapterLoadCalls, []);
    assert.equal(h.getReverseFailureCount(), 0);
  }

  {
    const window = new CountingChapterWindow();
    const h = createHarness({
      bodyHeight: 100,
      paragraphSpacing: 10,
      chapterOrder: [0, 1],
      chapterWindow: window,
      realChapterSession: true,
    });
    h.chapterWindow.setCurrent(ch1);
    h.pagination.measureAndPublishFirstPage(ch1, 0, 0, 1, 1);
    await h.flushMicrotasksAndFrames();
    const loads = createDeferredChapterLoads();
    h.setChapterLoadImpl(loads.impl);
    let reversePrepared = 0;
    h.setReversePreparedHandler(() => { reversePrepared += 1; });
    window.getCalls = 0;
    h.pagination.discoverPreviousChapterLastPage(0, 1, 0, true, h.renderState.published.materializedContext());
    assert.equal(window.getCalls, 1);
    assert.equal(loads.calls.length, 1);
    assert.deepEqual(h.chapterLoadCalls, [{ bookId: 'book-canonical', chapterIndex: 0 }]);
    assert.equal(reversePrepared, 0);
    loads.calls[0].resolve(ch0);
    await h.flushMicrotasksAndFrames();
    assert.equal(reversePrepared, 1);
    assert.equal(window.getCalls, 1);
    assert.equal(loads.calls.length, 1);
    assert.equal(h.getReverseFailureCount(), 0);
  }
});

test('U01 adjacent cold load: late success and late failure after book switch, selection switch, or exit/reopen keep the new task and retry works after current failure', async () => {
  testHarness.nowMs = 1000;
  testHarness.charsPerLine = 54;
  testHarness.lineHeightVp = 25;
  testHarness.titleHeightVp = 12;
  testHarness.onMeasureParagraph = undefined;
  testHarness.onPackForward = undefined;

  const ch1 = makeChapter(1, 'C'.repeat(54) + '\n\n' + 'D'.repeat(54), { title: 'Ch1' });
  const ch2 = makeChapter(2, 'E'.repeat(54) + '\n\n' + 'F'.repeat(54), { title: 'Ch2' });

  for (const mode of ['book', 'selection', 'reopen'] as const) {
    for (const late of ['resolve', 'reject'] as const) {
      const window = new CountingChapterWindow();
      const h = createHarness({
        bodyHeight: 140,
        paragraphSpacing: 10,
        chapterOrder: [0, 1, 2],
        chapterWindow: window,
        realChapterSession: true,
      });
      h.chapterWindow.setCurrent(ch1);
      const loads = createDeferredChapterLoads();
      h.setChapterLoadImpl(loads.impl);
      const oldReady: PreparedReaderPageTurnType[] = [];
      const oldErrors: Error[] = [];
      const newReady: PreparedReaderPageTurnType[] = [];
      const newErrors: Error[] = [];
      window.getCalls = 0;
      h.pagination.prepareAdjacentTarget(
        new ReaderPageTurnTarget(2, 0),
        'next',
        { originChapterIndex: 1, originPageStartScalar: 0, generation: 1 } as never,
        1,
        1,
        (p) => { oldReady.push(p); },
        (e) => { oldErrors.push(e); },
      );
      assert.equal(loads.calls.length, 1);
      assert.equal(window.getCalls, 1);
      retireDualControllerState(h, mode);
      const nextSelection = h.route.chapterSelectionToken();
      const nextLifecycle = h.renderState.published.lifecycleGeneration;
      h.pagination.prepareAdjacentTarget(
        new ReaderPageTurnTarget(2, 0),
        'next',
        { originChapterIndex: 1, originPageStartScalar: 0, generation: 2 } as never,
        nextSelection,
        nextLifecycle,
        (p) => { newReady.push(p); },
        (e) => { newErrors.push(e); },
      );
      assert.equal(oldErrors.length, 1);
      assert.equal(oldErrors[0].message, 'PAGINATION_ADJACENT_SUPERSEDED');
      assert.equal(loads.calls.length, 2);
      assert.equal(window.getCalls, 2);
      const pendingJob = h.renderState.published.paginationWork.pendingAdjacentJob;
      assert.ok(pendingJob, `${mode}/${late}: new task must remain pending`);
      if (late === 'resolve') loads.calls[0].resolve(ch2);
      else loads.calls[0].reject(new Error(`stale-${mode}-${late}`));
      await h.flushMicrotasksAndFrames();
      assert.equal(oldReady.length, 0, `${mode}/${late}: stale success must not deliver`);
      assert.equal(oldErrors.length, 1, `${mode}/${late}: stale failure must not add an error`);
      assert.equal(newReady.length, 0, `${mode}/${late}: stale outcome must not complete the new task`);
      assert.equal(newErrors.length, 0);
      assert.equal(h.renderState.published.paginationWork.pendingAdjacentJob, pendingJob, `${mode}/${late}: stale outcome must not clear the new task`);
      assert.equal(window.getCalls, 2);
      assert.deepEqual(window.retainedChapterIndexes(), [1], `${mode}/${late}: stale outcome must not pollute the chapter window`);
      loads.calls[1].resolve(ch2);
      await h.flushMicrotasksAndFrames();
      assert.equal(newReady.length, 1, `${mode}/${late}: current result must trigger exactly one measurement`);
      assert.equal(newErrors.length, 0);
      assert.equal(oldReady.length, 0);
      assert.equal(oldErrors.length, 1);
      assert.equal(window.getCalls, 2);
      assert.equal(loads.calls.length, 2);
      assert.equal(h.renderState.published.paginationWork.pendingAdjacentJob, undefined);
      assert.ok(window.retainedChapterIndexes().includes(2), `${mode}/${late}: current result must be admitted to the chapter window`);
    }
  }

  {
    const window = new CountingChapterWindow();
    const h = createHarness({
      bodyHeight: 140,
      paragraphSpacing: 10,
      chapterOrder: [0, 1, 2],
      chapterWindow: window,
      realChapterSession: true,
    });
    h.chapterWindow.setCurrent(ch1);
    const loads = createDeferredChapterLoads();
    h.setChapterLoadImpl(loads.impl);
    const ready: PreparedReaderPageTurnType[] = [];
    const errors: Error[] = [];
    window.getCalls = 0;
    h.pagination.prepareAdjacentTarget(
      new ReaderPageTurnTarget(2, 0),
      'next',
      { originChapterIndex: 1, originPageStartScalar: 0, generation: 1 } as never,
      1,
      1,
      (p) => { ready.push(p); },
      (e) => { errors.push(e); },
    );
    assert.equal(loads.calls.length, 1);
    loads.calls[0].reject(new Error('current-load-failed'));
    await h.flushMicrotasksAndFrames();
    assert.equal(errors.length, 1);
    assert.equal(errors[0].message, 'current-load-failed');
    assert.equal(ready.length, 0);
    assert.equal(h.renderState.published.paginationWork.pendingAdjacentJob, undefined);
    assert.equal(h.renderState.published.paginationWork.busy, false);
    assert.deepEqual(window.retainedChapterIndexes(), [1]);
    h.pagination.prepareAdjacentTarget(
      new ReaderPageTurnTarget(2, 0),
      'next',
      { originChapterIndex: 1, originPageStartScalar: 0, generation: 2 } as never,
      1,
      1,
      (p) => { ready.push(p); },
      (e) => { errors.push(e); },
    );
    assert.equal(loads.calls.length, 2);
    loads.calls[1].resolve(ch2);
    await h.flushMicrotasksAndFrames();
    assert.equal(ready.length, 1);
    assert.equal(errors.length, 1);
    assert.equal(window.getCalls, 2);
    assert.ok(window.retainedChapterIndexes().includes(2));
  }
});

test('U01 reverse cold load: late success and late failure after book switch, selection switch, or exit/reopen keep the new task and retry works after current failure', async () => {
  testHarness.nowMs = 1000;
  testHarness.charsPerLine = 54;
  testHarness.lineHeightVp = 25;
  testHarness.titleHeightVp = 12;
  testHarness.onMeasureParagraph = undefined;
  testHarness.onPackForward = undefined;

  const ch0 = makeChapter(0, 'A'.repeat(54) + '\n\n' + 'B'.repeat(54) + '\n\n' + 'C'.repeat(54), { title: 'Ch0' });
  const ch1 = makeChapter(1, 'D'.repeat(54), { title: 'Ch1' });

  for (const mode of ['book', 'selection', 'reopen'] as const) {
    for (const late of ['resolve', 'reject'] as const) {
      const window = new CountingChapterWindow();
      const h = createHarness({
        bodyHeight: 100,
        paragraphSpacing: 10,
        chapterOrder: [0, 1],
        chapterWindow: window,
        realChapterSession: true,
      });
      h.chapterWindow.setCurrent(ch1);
      h.pagination.measureAndPublishFirstPage(ch1, 0, 0, 1, 1);
      await h.flushMicrotasksAndFrames();
      const loads = createDeferredChapterLoads();
      h.setChapterLoadImpl(loads.impl);
      let reversePrepared = 0;
      h.setReversePreparedHandler(() => { reversePrepared += 1; });
      window.getCalls = 0;
      h.pagination.discoverPreviousChapterLastPage(0, 1, 0, true, h.renderState.published.materializedContext());
      assert.equal(loads.calls.length, 1);
      assert.equal(window.getCalls, 1);
      retireDualControllerState(h, mode);
      h.pagination.discoverPreviousChapterLastPage(0, 1, 0, true, h.renderState.published.materializedContext());
      assert.equal(loads.calls.length, 2);
      assert.equal(window.getCalls, 2);
      const pendingReverse = h.renderState.published.paginationWork.previousChapterMeasurement;
      assert.ok(pendingReverse, `${mode}/${late}: new reverse task must remain pending`);
      if (late === 'resolve') loads.calls[0].resolve(ch0);
      else loads.calls[0].reject(new Error(`stale-reverse-${mode}-${late}`));
      await h.flushMicrotasksAndFrames();
      assert.equal(reversePrepared, 0, `${mode}/${late}: stale reverse outcome must not prepare`);
      assert.equal(h.getReverseFailureCount(), 0, `${mode}/${late}: stale reverse failure must not recover`);
      assert.equal(h.renderState.published.paginationWork.previousChapterMeasurement, pendingReverse, `${mode}/${late}: stale outcome must not clear the new reverse task`);
      assert.equal(window.getCalls, 2);
      assert.deepEqual(window.retainedChapterIndexes(), [1], `${mode}/${late}: stale reverse outcome must not pollute the chapter window`);
      loads.calls[1].resolve(ch0);
      await h.flushMicrotasksAndFrames();
      assert.equal(reversePrepared, 1, `${mode}/${late}: current reverse result must prepare exactly once`);
      assert.equal(h.getReverseFailureCount(), 0);
      assert.equal(h.renderState.published.paginationWork.previousChapterMeasurement, undefined);
      assert.equal(window.getCalls, 2);
      assert.equal(loads.calls.length, 2);
      assert.ok(window.retainedChapterIndexes().includes(0), `${mode}/${late}: current reverse result must be admitted to the chapter window`);
    }
  }

  {
    const window = new CountingChapterWindow();
    const h = createHarness({
      bodyHeight: 100,
      paragraphSpacing: 10,
      chapterOrder: [0, 1],
      chapterWindow: window,
      realChapterSession: true,
    });
    h.chapterWindow.setCurrent(ch1);
    h.pagination.measureAndPublishFirstPage(ch1, 0, 0, 1, 1);
    await h.flushMicrotasksAndFrames();
    const loads = createDeferredChapterLoads();
    h.setChapterLoadImpl(loads.impl);
    let reversePrepared = 0;
    h.setReversePreparedHandler(() => { reversePrepared += 1; });
    window.getCalls = 0;
    h.pagination.discoverPreviousChapterLastPage(0, 1, 0, true, h.renderState.published.materializedContext());
    assert.equal(loads.calls.length, 1);
    loads.calls[0].reject(new Error('current-reverse-failed'));
    await h.flushMicrotasksAndFrames();
    assert.equal(reversePrepared, 0);
    assert.equal(h.getReverseFailureCount(), 1);
    assert.equal(h.renderState.published.paginationWork.previousChapterMeasurement, undefined);
    assert.equal(h.renderState.published.paginationWork.busy, false);
    assert.deepEqual(window.retainedChapterIndexes(), [1]);
    h.pagination.discoverPreviousChapterLastPage(0, 1, 0, true, h.renderState.published.materializedContext());
    assert.equal(loads.calls.length, 2);
    loads.calls[1].resolve(ch0);
    await h.flushMicrotasksAndFrames();
    assert.equal(reversePrepared, 1);
    assert.equal(h.getReverseFailureCount(), 1);
    assert.equal(window.getCalls, 2);
    assert.ok(window.retainedChapterIndexes().includes(0));
  }
});

test('U01 chapter session rejects cached chapter delivery for stale selection, lifecycle, or reader identity before window lookup', async () => {
  testHarness.nowMs = 1000;
  testHarness.charsPerLine = 54;
  testHarness.lineHeightVp = 25;
  testHarness.titleHeightVp = 12;
  testHarness.onMeasureParagraph = undefined;
  testHarness.onPackForward = undefined;

  const ch1 = makeChapter(1, 'C'.repeat(54) + '\n\n' + 'D'.repeat(54), { title: 'Ch1' });
  const ch2 = makeChapter(2, 'E'.repeat(54) + '\n\n' + 'F'.repeat(54), { title: 'Ch2' });

  for (const stale of ['selection', 'lifecycle', 'identity'] as const) {
    const window = new CountingChapterWindow();
    const h = createHarness({
      bodyHeight: 140,
      paragraphSpacing: 10,
      chapterOrder: [0, 1, 2],
      chapterWindow: window,
      realChapterSession: true,
    });
    h.chapterWindow.setCurrent(ch1);
    assert.equal(h.chapterWindow.admitNeighbour(ch2), true);
    const session = h.chapterSession;
    assert.ok(session, 'real chapter session must be wired');
    h.setChapterLoadImpl(() => { throw new Error(`stale ${stale} must not call gateway loadChapter`); });
    if (stale === 'selection') h.route.advanceChapterSelectionToken();
    else if (stale === 'lifecycle') {
      session.unmountSession();
      session.resumeMountAfterIdentityChange();
    } else h.setReaderIdentityCurrent(false);
    window.getCalls = 0;
    let directLoaded = 0;
    let directErrors = 0;
    session.loadChapterForPreparation(2, 1, 1, () => { directLoaded += 1; }, () => { directErrors += 1; });
    assert.equal(directLoaded, 0, `${stale}: stale cache hit must not deliver`);
    assert.equal(directErrors, 0);
    assert.equal(window.getCalls, 0, `${stale}: stale cache hit must not query window`);
    assert.deepEqual(h.chapterLoadCalls, []);
    const generationBefore = h.pagination.measurementGeneration();
    const prepared: PreparedReaderPageTurnType[] = [];
    const errors: Error[] = [];
    h.pagination.prepareAdjacentTarget(
      new ReaderPageTurnTarget(2, 0),
      'next',
      { originChapterIndex: 1, originPageStartScalar: 0, generation: 1 } as never,
      1,
      1,
      (p) => { prepared.push(p); },
      (e) => { errors.push(e); },
    );
    assert.equal(window.getCalls, 0, `${stale}: stale pagination preparation must not query window`);
    assert.equal(h.pagination.measurementGeneration(), generationBefore, `${stale}: stale preparation must not start a measurement`);
    assert.equal(prepared.length, 0);
    assert.equal(errors.length, 0);
    assert.deepEqual(h.chapterLoadCalls, []);
    assert.ok(h.renderState.published.paginationWork.pendingAdjacentJob, `${stale}: pagination keeps its pending task`);
  }
});
