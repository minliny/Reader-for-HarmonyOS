import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createDefaultReaderAppearanceSnapshot, stepReaderAppearanceMetric } from '../../entry/src/main/ets/features/reading/application/ReaderAppearanceState.ts';
import { ReaderDirectoryJumpProof } from '../../entry/src/main/ets/features/reading/application/ReaderDirectoryJumpProof.ts';
import {
  ReadingChapterWindow,
  type ReadingSessionChapter,
} from '../../entry/src/main/ets/features/reading/application/ReadingChapterWindow.ts';
import {
  ReadingExitProgressCoordinator,
  ReaderProgressProducerHost,
} from '../../entry/src/main/ets/features/reading/application/ReadingProgressCoordinator.ts';
import {
  ReadingPaginationPrefix,
  type ReadingPaginationKey,
} from '../../entry/src/main/ets/features/reading/application/ReadingPaginationIndex.ts';
import {
  ReadingMeasurementCoordinator,
  ReaderMeasurementRun,
  completeReadingEntryWindow,
  planForwardReadingMeasurement,
  prepareReadingChapterMeasurement,
} from '../../entry/src/main/ets/features/reading/application/ReadingMeasurementPipeline.ts';
import { readingChapterLayoutMap } from '../../entry/src/main/ets/features/reading/application/ReadingSurfaceLayoutMap.ts';
import { createDefaultReaderWindowMetrics } from '../../entry/src/main/ets/ui/foundation/ReaderWindowMetrics.ts';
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
  STRICT_OHOS_URL_STUB,
  createStrictOhosUtilStub,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
import { STRICT_HARMONY_PREFERENCES_STUB } from '../helpers/strict-harmony-preferences-stub.ts';

const a05Harness = {
  nowMs: 1000,
  titleHeightVp: 14,
  metricsWidth: 390,
  metricsHeight: 844,
  metricsReady: true,
  windowRevision: 1,
  unicodeCount: 1,
  unicodeEndIndex: 4,
  titleCount: 1,
  onMeasureParagraph: undefined as ((text: string, widthVp: number, fontSize: number) => void) | undefined,
  onPackForward: undefined as (() => 'waiting' | undefined) | undefined,
  releasedKeys: [] as string[],
  nativeBridgeMock: undefined as ReturnType<typeof createNativeBookTurnMock> | undefined,
  windowPolicyCalls: 0,
};

(globalThis as Record<string, unknown>).__a05PaginationHarness = a05Harness;
if ((globalThis as Record<string, unknown>).FontWeight === undefined) {
  (globalThis as Record<string, unknown>).FontWeight = { Normal: 400, Regular: 400, Medium: 500, Bold: 700 };
}
if ((globalThis as Record<string, unknown>).TextAlign === undefined) {
  (globalThis as Record<string, unknown>).TextAlign = { Start: 0, Center: 1, End: 2, JUSTIFY: 3 };
}

function createNativeBookTurnMock() {
  let callback: ((event: number, generation: number, detail: number) => void) | undefined;
  let ready = true;
  let canStart = true;
  let committedSlotsGen = 0;
  let completedTerminalGen = 0;
  let retainedTerminalGen = 0;
  const calls = {
    startProgrammatic: [] as Array<{ generation: number; direction: number; profile: number }>,
    startAutomaticTimeline: [] as Array<{ generation: number; token: number }>,
    endGesture: [] as Array<{ generation: number; commit: boolean }>,
    settle: [] as Array<{ generation: number; commit: boolean }>,
    commitSlots: [] as Array<{ generation: number; direction: number }>,
    clearSurface: [] as number[],
  };
  const api = {
    setEventCallback(_id: string, cb: (event: number, generation: number, detail: number) => void) {
      callback = cb;
      return true;
    },
    releaseHost() {},
    setDynamicHighlights() { return true; },
    configure() { return true; },
    isReady() { return ready; },
    readyMask() { return ready ? 7 : 0; },
    canStart() { return canStart; },
    async uploadTexture() { return true; },
    updateInput() { return true; },
    endGesture(_id: string, generation: number, _dir: number, _vp: boolean, _w: number, _h: number,
      _sx: number, _sy: number, _px: number, _py: number, _t: number, commit: boolean) {
      calls.endGesture.push({ generation, commit });
      return true;
    },
    regrab(_id: string, generation: number) {
      return { generation, edgeX: 120, edgeY: 200, theta: 0.1 };
    },
    settle(_id: string, generation: number, commit: boolean) {
      calls.settle.push({ generation, commit });
      return true;
    },
    startProgrammatic(_id: string, generation: number, direction: number, profile: number) {
      calls.startProgrammatic.push({ generation, direction, profile });
      return true;
    },
    startAutomaticTimeline(_id: string, generation: number, token: number) {
      calls.startAutomaticTimeline.push({ generation, token });
      return true;
    },
    commitSlots(_id: string, generation: number, direction: number) {
      calls.commitSlots.push({ generation, direction });
      return true;
    },
    retainTerminalFrame() { return true; },
    releaseTerminalFrame(_id: string, generation: number) {
      if (retainedTerminalGen === generation) retainedTerminalGen = 0;
      return true;
    },
    clearSurface(_id: string, generation: number) {
      calls.clearSurface.push(generation);
      completedTerminalGen = generation;
      return true;
    },
    committedSlotsGeneration() { return committedSlotsGen; },
    completedTerminalGeneration() { return completedTerminalGen; },
    retainedTerminalGeneration() { return retainedTerminalGen; },
  };
  return {
    api,
    calls,
    emit(event: number, generation: number, detail: number = 0) {
      callback?.(event, generation, detail);
    },
    setReady(v: boolean) { ready = v; },
    setCanStart(v: boolean) { canStart = v; },
    setCommittedSlotsGen(v: number) { committedSlotsGen = v; },
    setCompletedTerminalGen(v: number) { completedTerminalGen = v; },
    setRetainedTerminalGen(v: number) { retainedTerminalGen = v; },
  };
}

const readingMeasurementNativeStub = `
  import { READER_MEASUREMENT_BATCH_PARAGRAPHS, READER_MEASUREMENT_BATCH_UTF16, reverseReadingBatchStart } from ${JSON.stringify(new URL('../../entry/src/main/ets/features/reading/application/ReadingMeasurementFacts.ts', import.meta.url).href)};
  import { collectForwardMeasuredLines, collectReverseMeasuredLines, ReaderNativeLineExtents } from ${JSON.stringify(new URL('../../entry/src/main/ets/features/reading/application/ReadingMeasuredLineTraversal.ts', import.meta.url).href)};
  import { ReadingSurfaceLayoutMap } from ${JSON.stringify(new URL('../../entry/src/main/ets/features/reading/application/ReadingSurfaceLayoutMap.ts', import.meta.url).href)};
  import { ReadingSurfacePageFragment } from ${JSON.stringify(new URL('../../entry/src/main/ets/features/reading/presentation/ReadingPhysicalPageModels.ets', import.meta.url).href)};

  let recipeSerial = 0;

  function geometryMetrics(surface) {
    const layout = surface.layout();
    const appearance = surface.appearance();
    const bodyWidth = Math.max(40, layout.bodyWidth());
    const fontSize = Math.max(10, appearance.fontSize);
    const lineHeightVp = fontSize * appearance.lineHeightMultiplier;
    const charsPerLine = Math.max(4, Math.floor(bodyWidth / (fontSize * 0.5)));
    return { charsPerLine, lineHeightVp, bodyWidth };
  }

  function buildGeometry(text, charsPerLine, lineHeightVp, width) {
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
        width,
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
      this.punctuationOverflow = false;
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
      const h = globalThis.__a05PaginationHarness;
      return {
        count: h.unicodeCount,
        readLine: () => ({ startIndex: 0, endIndex: h.unicodeEndIndex, height: 25, topHeight: 0, width: 100, baseline: 20 }),
      };
    }
    captureTitle(required, title, fail) {
      if (!required) {
        this.measuredTitleHeight = 0;
        this.run.clearTitle();
        return true;
      }
      if (this.titleRecipe !== undefined) return true;
      const h = globalThis.__a05PaginationHarness;
      return this.run.captureTitle(() => ({
        count: h.titleCount,
        admit: () => {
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
        },
      }), fail);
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
      const h = globalThis.__a05PaginationHarness;
      const override = h.onPackForward?.();
      if (override === 'waiting') return 'waiting';
      const { charsPerLine, lineHeightVp, bodyWidth } = geometryMetrics(this.surface);
      if (paragraph.lines === undefined) {
        h.onMeasureParagraph?.(paragraph.text, bodyWidth, this.surface.appearance().fontSize);
        paragraph.lines = buildGeometry(paragraph.text, charsPerLine, lineHeightVp, bodyWidth);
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
      const h = globalThis.__a05PaginationHarness;
      const { charsPerLine, lineHeightVp, bodyWidth } = geometryMetrics(this.surface);
      if (paragraph.lines === undefined) {
        h.onMeasureParagraph?.(paragraph.text, bodyWidth, this.surface.appearance().fontSize);
        paragraph.lines = buildGeometry(paragraph.text, charsPerLine, lineHeightVp, bodyWidth);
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

const NATIVE_GLOBAL_KEY = '__a05BookTurnNativeMock';

const hooks = registerStrictHarmonyHooks({
  loadEts: true,
  stripEtsDecorators: true,
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '../foundation/MotionSpec': 'export function motionAnimateParamDelayed() { return {}; }',
    '@ohos.url': STRICT_OHOS_URL_STUB,
    '@ohos.util': createStrictOhosUtilStub({ uuidMode: 'sequence' }),
    '@ohos.file.fs': createStrictHarmonyFsStub(),
    '@kit.ArkUI': `${STRICT_ARKUI_FRAME_CALLBACK_STUB}\n${STRICT_ARKUI_WINDOW_METRICS_STUB}\nexport class ComponentContent { update() {} dispose() {} } export const GestureHandlingResolution = {}; export class NoneActionProposal {}`,
    '@kit.BasicServicesKit': `${STRICT_BASIC_SERVICES_DEVICE_STUB}\nexport const settings = { display: { SCREEN_BRIGHTNESS_STATUS: 'brightness' }, getValue: async () => '50' }; export const pasteboard = {};`,
    '@kit.IMEKit': 'export const inputMethod = { getController: () => ({ hideTextInput: async () => {} }) };',
    '@kit.LocalizationKit': 'export const i18n = { System: { getAppPreferredLanguage: () => "zh-CN", getSystemLanguage: () => "zh-CN" } };',
    '@kit.MultimodalAwarenessKit': 'export const motion = {};',
    '@kit.CoreFileKit': 'export const fileIo = {}; export const fileUri = {}; export const picker = {};',
    '@kit.InputKit': 'export const KeyCode = { KEYCODE_VOLUME_UP: 16, KEYCODE_VOLUME_DOWN: 17 }; export const inputConsumer = { on() {}, off() {} };',
    '@kit.AbilityKit': STRICT_ABILITY_KIT_STUB,
    '@kit.AssetStoreKit': 'export const asset = {};',
    '@ohos.arkui.UIContext': 'export class UIContext {} export class Font {}',
    '@ohos.arkui.node': 'export const typeNode = {}; export class LengthMetrics {}',
    '@ohos.measure': 'export class MeasureOptions {}',
    '@ohos.systemDateTime': 'export default { TimeType: { ACTIVE: 1 }, getUptime: () => globalThis.__a05PaginationHarness.nowMs };',
    '@ohos.animator': 'export class AnimatorResult {}',
    '@ohos.data.preferences': STRICT_HARMONY_PREFERENCES_STUB,
    '@ohos.curves': 'export default { cubicBezierCurve: () => ({ interpolate: (p) => p }), initCurve: () => ({ interpolate: (x) => x }), springMotion: () => ({}) };',
    '@ohos.vibrator': 'export default { startVibration() {} };',
    'libreader_bookturn_napi.so':
      `const target = () => globalThis[${JSON.stringify(NATIVE_GLOBAL_KEY)}];` +
      'export default new Proxy({}, { get(_t, prop) { return (...args) => target()[prop](...args); } });',
    '../../../app/ReaderMemoryTrim': 'export function observeReaderMemoryTrim() { return () => {}; }',
    '../../../app/ReaderTtsPrivacyPreferences': 'export class ReaderTtsPrivacyPreferences { static isLockScreenControlEnabled() { return false; } static isHidden() { return false; } static subscribe() { return () => {}; } }',
    '../../../ui/foundation/ReaderMotionPolicy':
      'export function readerMotionReducedFadeParam(fn) { fn?.(); return {}; } export function readerMotionAnimateParam() { return {}; } export function readerMotionValueDurationMs() { return 0; }',
    '../../../ui/foundation/MotionSpec':
      'export function motionAnimateParam() { return {}; } export function readerMotionStandardCurve() { return {}; }',
    '../../../ui/foundation/ReaderThemeRegistry':
      'export function readerThemeDefinition() { return { scheme: "day", paperStart: "#ffffff", paperEnd: "#ffffff", paper: "#ffffff", ink: "#000000", mutedInk: "#666666", chromeMeta: "#666666", accent: "#0066cc", surface: "#f5f5f5", paperTexture: false, sourcePaperLighting: false, turnShadow: "#00000033", selection: "#330066cc" }; } export function readerAppColor() { return "#000000"; }',
    '../../../ui/foundation/ReaderMotionDurationPolicy':
      'export function readerMotionValueDurationMs() { return 0; }',
    '../../../ui/surfaces/ReaderSurfaceMaterial':
      'export function defaultNavigationPreferences() { return { override: "unset", renderMode: "quality" }; } export function readerCustomSurfacePaint() { return { role: "sessionCapsule", frosted: false, performanceMode: false }; }',
    '../../../ui/foundation/ReaderFonts':
      'export function prepareReaderFontFamily() { return Promise.resolve(); } export function readerFontFamilyReady() { return true; } export function readerRegisteredFontFamily(_f, family) { return family; } export function registerReaderFonts() {}',
    '../../../ui/platform/ReaderNativeAlertWindow':
      'export class ReaderNativeAlertWindow { static isPresented() { return false; } }',
  },
  suffixes: {
    ...READING_COMMON_SUFFIXES,
    '/HarmonyCapabilityProbe': 'export function readerHarmonyCapabilities() { return { api26: false }; }',
    '/ReaderWindowCoordinator': `
      export class ReaderWindowChromeStyle { constructor(a,b,c,d) { this.a=a; this.b=b; this.c=c; this.d=d; } }
      export class ReaderWindowPolicy { constructor(...args) { this.args = args; } }
      export class ReaderWindowPolicyOwner { constructor(cb) { this.cb = cb; } }
      export class ReaderWindowCoordinator {
        static metrics() {
          const h = globalThis.__a05PaginationHarness;
          return {
            ready: h.metricsReady,
            revision: h.windowRevision,
            densityPixels: 1,
            systemFontScale: 1,
            windowRect: { left: 0, top: 0, width: h.metricsWidth, height: h.metricsHeight },
            statusBarHeight: 24,
            statusBarRect: { left: 0, top: 0, width: h.metricsWidth, height: 24 },
            statusBarCutoutRect: { left: 0, top: 0, width: 0, height: 0 },
            systemInsets: { top: 24, right: 0, bottom: 16, left: 0 },
            cutoutInsets: { top: 0, right: 0, bottom: 0, left: 0 },
            gestureInsets: { top: 0, right: 16, bottom: 24, left: 16 },
            navigationInsets: { top: 0, right: 0, bottom: 16, left: 0 },
            foldable: false,
            foldStatus: 0,
          };
        }
        static requestReaderChrome() {}
        static requestOverlayChrome() {}
        static requestAppWindowPolicy() { return Promise.resolve(); }
        static requestReaderWindowPolicy() { globalThis.__a05PaginationHarness.windowPolicyCalls += 1; return Promise.resolve(); }
        static isTabletDevice() { return globalThis.__a05PaginationHarness.metricsWidth >= 600; }
        static brightness() { return { restore() {}, set() {} }; }
      }
    `,
    '/ReaderReadingSystemEventHost': `
      export class ReaderReadingSystemEventHost {
        setScreenLockHandler() {}
        setScreenOffHandler() {}
        setVolumeKeyHandler() {}
        dispose() {}
      }
    `,
    '/ReaderReadingMeasurementNative': readingMeasurementNativeStub,
    '/ReaderNativeParagraph': `
      let paragraphSerial = 0;
      export function readerNativeParagraphKey() { return 'native-paragraph-' + (++paragraphSerial); }
      export function readerNativeParagraphResource() { return undefined; }
      export class ReaderNativeParagraphResource {}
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
    '/BookTurnTextureCapture': `
      export const BOOK_TURN_TEXTURE_CURRENT = 0;
      export const BOOK_TURN_TEXTURE_NEXT = 1;
      export const BOOK_TURN_TEXTURE_PREVIOUS = 2;
      export class BookTurnTextureCapture { schedule() {} invalidate() {} replaceSurface() {} async refresh() {} disposeAfterRefresh(fn) { fn?.(); } isCurrent() { return false; } }
      export function bookTurnTextureSnapshotScale() { return 1; }
      export async function captureDecodedBookTurnBitmap() { return undefined; }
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
    '/ReaderBrightnessSession': 'export class ReaderBrightnessSession { cancel() {} }',
    '/ReadingSessionGateway': 'export class ReadingSessionGateway {}',
    '/ReaderControlDirectoryHost': 'export class ReaderControlDirectorySession {} export function readerControlFrame() {} export function readerControlIntent() {}',
    '/ReaderControlLayout': 'export const READER_CONTROL_PROGRESS_MAX = 100; export const READER_CONTROL_PROGRESS_MIN = 0; export class ReaderControlGeometryHost {}',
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
      if (parsedUrl.pathname.endsWith('/BookTurnNativeBridge.ets')) {
        const builderMarker = '@' + 'Builder';
        source = source.replace(new RegExp(`${builderMarker}\\s*\\r?\\n\\s*function\\s+BookTurnTextureBuilder[\\s\\S]*$`, 'm'),
          'function BookTurnTextureBuilder(_input: BookTurnTextureBuildInput) {}\n');
        modified = true;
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
  ReaderPageTurnPreparation,
  ReaderPageTurnTarget,
} = await import('../../entry/src/main/ets/features/reading/presentation/ReaderPagePresentationModels.ets');
const {
  ReaderPaginationController,
} = await import('../../entry/src/main/ets/features/reading/ui/ReaderPaginationController.ets');
const { ReaderPageTurnController } =
  await import('../../entry/src/main/ets/features/reading/ui/ReaderPageTurnController.ets');
const { ReaderChapterSessionController } =
  await import('../../entry/src/main/ets/features/reading/ui/ReaderChapterSessionController.ets');
const { ReaderPageGeometryHost } =
  await import('../../entry/src/main/ets/features/reading/ui/ReaderPageGeometryHost.ets');
const { ReaderViewportAndPrefsController } =
  await import('../../entry/src/main/ets/features/reading/ui/ReaderViewportAndPrefsController.ets');
const { ReaderPageChromeAndContinuousController } =
  await import('../../entry/src/main/ets/features/reading/ui/ReaderPageChromeAndContinuousController.ets');
const { ReaderAutoPageCoordinator } =
  await import('../../entry/src/main/ets/features/reading/ui/ReaderAutoPageCoordinator.ts');
const { ReaderTtsPageFollow, planReaderTtsFollowPage } =
  await import('../../entry/src/main/ets/features/reading/ui/ReaderTtsPageFollow.ts');
const { ReaderControlDirectoryOperationsHost } =
  await import('../../entry/src/main/ets/features/reading/ui/ReaderControlDirectoryOperationsHost.ets');
const { ReadingRenderState } =
  await import('../../entry/src/main/ets/features/reading/ui/ReadingRenderState.ets');
const { createDefaultReaderSettingsSnapshot } =
  await import('../../entry/src/main/ets/common/reading/ReaderSettingsState.ts');
const {
  BOOK_TURN_EVENT_FRAME_PRESENTED,
  BOOK_TURN_EVENT_ROLLBACK_COMPLETE,
  BOOK_TURN_EVENT_SLOTS_COMMITTED,
  BOOK_TURN_EVENT_TERMINAL_RELEASED,
  BOOK_TURN_EVENT_VISUAL_COMMIT_ENDPOINT,
} = await import('../../entry/src/main/ets/features/reading/ui/BookTurnNativeBridge.ets');
const {
  currentReaderTurnRenderPage,
  preparedReaderTurnRenderPage,
} = await import('../../entry/src/main/ets/features/reading/ui/LocalReadingExperience.ets');

const { ReaderWindowCoordinator } =
  await import('../../entry/src/main/ets/app/ReaderWindowCoordinator.ts');
hooks.deregister();

interface IntervalRecord {
  chapterIndex: number;
  startScalar: number;
  endScalar: number;
  text: string;
  committedChapter: number | undefined;
  committedOffset: number | undefined;
}

function makeChapter(chapterIndex: number, content: string, title?: string): ReadingSessionChapter {
  return {
    sourceId: 'local',
    bookId: 'book-a05',
    chapterIndex,
    chapterTitle: title ?? `Chapter ${chapterIndex}`,
    chapterUrl: `local://book-a05/${chapterIndex}`,
    content,
    contentVersion: `ver-${chapterIndex}`,
    bodyVersion: 'body-v1',
    processingVersion: 'proc-v1',
    extractionVia: 'local',
    images: [],
  };
}

function makeLabeledChapter(chapterIndex: number, paraCount: number, paraLen: number = 50): ReadingSessionChapter {
  const paragraphs: string[] = [];
  for (let p = 0; p < paraCount; p += 1) {
    const tag = `C${chapterIndex}P${String(p).padStart(2, '0')}:`;
    const fillChar = String.fromCharCode(65 + ((chapterIndex * 7 + p) % 26));
    paragraphs.push(tag + fillChar.repeat(Math.max(1, paraLen - tag.length)));
  }
  return makeChapter(chapterIndex, paragraphs.join('\n\n'), `Chapter ${chapterIndex}`);
}

function createRealSessionHarness(options: {
  viewportWidth?: number;
  viewportHeight?: number;
  expandedLayout?: boolean;
  widePageLayout?: 'spread' | 'single';
  navigationMode?: 'paged' | 'continuous';
  pageTransition?: 'none' | 'simulation' | 'cover' | 'slide';
  fontSize?: number;
  lineHeightMultiplier?: number;
  paragraphSpacing?: number;
  canPersistPresented?: boolean;
  chapters?: Map<number, ReadingSessionChapter>;
  chapterOrder?: number[];
  chapterWindow?: ReadingChapterWindow;
  realChapterSession?: boolean;
  completeContinuousWindow?: (chapter: ReadingSessionChapter) => Promise<void>;
  autoPageClock?: {
    schedule: (callback: () => void, delayMs: number) => number;
    cancel: (handle: number) => void;
  };
  completeEntryWindow?: (chapter: ReadingSessionChapter) => Promise<void>;
  manualInteraction?: () => void;
} = {}) {
  const nativeMock = createNativeBookTurnMock();
  (globalThis as Record<string, unknown>)[NATIVE_GLOBAL_KEY] = nativeMock.api;
  a05Harness.nativeBridgeMock = nativeMock;
  a05Harness.nowMs = 1000;
  a05Harness.titleHeightVp = 14;
  a05Harness.metricsWidth = options.viewportWidth ?? 390;
  a05Harness.metricsHeight = options.viewportHeight ?? 420;
  a05Harness.metricsReady = true;
  a05Harness.windowRevision += 1;
  a05Harness.unicodeCount = 1;
  a05Harness.unicodeEndIndex = 4;
  a05Harness.titleCount = 1;
  a05Harness.onMeasureParagraph = undefined;
  a05Harness.onPackForward = undefined;
  a05Harness.releasedKeys = [];

  const renderState = new ReadingRenderState();
  renderState.published.mounted = true;
  renderState.published.ready = true;
  renderState.published.lifecycleGeneration = 1;
  renderState.published.publishedSelectionToken = 1;
  renderState.published.materializedSelectionToken = 1;
  renderState.session.mounted = true;
  renderState.session.phase = 'ready';

  renderState.chrome.viewportWidth = options.viewportWidth ?? 390;
  renderState.chrome.viewportHeight = options.viewportHeight ?? 420;
  renderState.chrome.appearanceSnapshot = {
    ...createDefaultReaderAppearanceSnapshot(),
    fontSize: options.fontSize ?? 18,
    lineHeightMultiplier: options.lineHeightMultiplier ?? 1.5,
    paragraphSpacing: options.paragraphSpacing ?? 10,
  };
  renderState.chrome.readerSettingsSnapshot = {
    ...createDefaultReaderSettingsSnapshot(),
    navigationMode: options.navigationMode ?? 'paged',
    pageTransition: options.pageTransition ?? 'none',
    widePageLayout: options.widePageLayout ?? 'single',
    alignPageBottom: true,
  };

  let expanded = options.expandedLayout ?? false;
  let selectionToken = 1;
  let identityCurrent = true;
  let appForeground = true;
  const canPersistPresented = options.canPersistPresented ?? false;

  const chapterWindow = options.chapterWindow ?? new ReadingChapterWindow();
  const chapters = options.chapters ?? new Map<number, ReadingSessionChapter>();
  const order = options.chapterOrder ?? [...chapters.keys()].sort((a, b) => a - b);
  chapterWindow.configure('local', 'book-a05', order);

  const pageGeometry = new ReaderPageGeometryHost();
  const progressProducers = new ReaderProgressProducerHost();
  const exitProgress = new ReadingExitProgressCoordinator(progressProducers);
  const directoryJumpProof = new ReaderDirectoryJumpProof();
  const ttsFollow = new ReaderTtsPageFollow();

  const frameQueue: Array<() => void> = [];
  const failures: Error[] = [];
  let reverseMeasurementFailures = 0;
  const persistCalls: Array<{ chapterIndex: number; chapterOffset: number; kind: 'presented' | 'canonical' }> = [];
  const handoffCalls: Array<{ chapterIndex: number; chapterOffset: number }> = [];
  const displayedIntervals: IntervalRecord[] = [];
  let persistImpl: ((anchor: { chapterIndex: number; chapterOffset: number; chapterProgress: number }) => Promise<unknown>) | undefined;
  let loadAdjacentImpl: ((chIdx: number, ready: (ch: ReadingSessionChapter) => void, fail: (err: Error) => void) => void) | undefined;
  let chapterLoadImpl: ((bookId: string, chapterIndex: number, isCurrent?: () => boolean) => Promise<ReadingSessionChapter>) | undefined;
  const chapterLoadCalls: Array<{ bookId: string; chapterIndex: number }> = [];
  let openChapterImpl: ((chapterIndex: number, offset: number, source: string) => void) | undefined;
  let controlOpenCount = 0;
  let controlVisibleFlag = false;

  const route = {
    sourceId: () => 'local',
    bookId: () => 'book-a05',
    bookKind: () => 'txt',
    bookTitle: () => 'Test Book',
    bookAuthor: () => 'Author',
    bookCoverUrl: () => '',
    sourceName: () => 'Local',
    totalChapters: () => order.length,
    remoteSession: () => undefined,
    remoteBookSeed: () => undefined,
    expandedLayout: () => expanded,
    paneWidthHint: () => renderState.chrome.viewportWidth,
    paneHeightHint: () => renderState.chrome.viewportHeight,
    appForeground: () => appForeground,
    windowChromeActive: () => true,
    windowChromeOverlayActive: () => false,
    interactionBlocked: () => false,
    controlObscured: () => false,
    reduceMotion: () => false,
    readerAppScheme: () => 'day',
    launchNavigationPreferences: () => ({ override: 'unset', renderMode: 'quality' }),
    sessionLaunchMaterial: () => ({ role: 'sessionCapsule', frosted: false, performanceMode: false }),
    sharedAppearanceRevision: () => 0,
    readerWindowMetricsRevision: () => a05Harness.windowRevision,
    smartGestureSettings: () => ({ enabled: false }),
    sourceSwitchTransactionId: () => undefined,
    sourceSwitchFailureMessage: () => '',
    sourceSwitchScopeId: () => 0,
    sourceSwitchRollbackInFlight: () => false,
    sourceSwitchCompletion: () => undefined,
    readingReadyGeneration: () => 0,
    sourceSwitchCompletionVisible: () => false,
    sourceSwitchPresentationVisible: () => false,
    requestedChapterIndex: () => undefined,
    requestedBookmarkAnchor: () => undefined,
    bookmarkIdentity: () => ({ sourceId: 'local', bookId: 'book-a05' }),
    chapterStartBookmarkCreationEnabled: () => false,
    bookmarkLoadMessage: () => '',
    bookmarkRecovery: () => ({ bookmarks: { visible: false, generation: 0 }, offline: { visible: false, generation: 0 }, presentationId: '' }),
    directoryEntries: () => renderState.chrome.tocEntries,
    offlineBookOperationActive: () => false,
    isReaderIdentityCurrent: () => identityCurrent,
    matchesReaderIdentity: (s: string, b: string) => s === 'local' && b === 'book-a05',
    externalInputCurrent: () => true,
    chapterSelectionToken: () => selectionToken,
    advanceChapterSelectionToken: () => ++selectionToken,
    positionContextForScope: () => undefined,
    onChapterCommitted: () => {},
    onReadingReady: () => {},
    onReadingCommitted: () => {},
    onReadingFailure: () => {},
    onExit: () => {},
    uiContext: () => ({
      px2vp: (v: number) => v,
      vp2px: (v: number) => v,
      fp2px: (v: number) => v,
      getFont: () => ({}),
      getMeasureUtils: () => ({
        measureTextSize: ({ textContent }: { textContent: string }) => ({ width: textContent.length * 10, height: 18 }),
        measureText: ({ textContent }: { textContent: string }) => textContent.length * 10,
      }),
      postFrameCallback(cb: { onFrame?: (t: number) => void }) {
        frameQueue.push(() => cb.onFrame?.(a05Harness.nowMs * 1_000_000));
      },
      animateTo(param: { onFinish?: () => void }, fn: () => void) {
        fn();
        if (param?.onFinish) {
          frameQueue.push(param.onFinish);
        }
      },
    }),
  };

  let pagination!: InstanceType<typeof ReaderPaginationController>;
  let pageTurn!: InstanceType<typeof ReaderPageTurnController>;
  let viewport!: InstanceType<typeof ReaderViewportAndPrefsController>;
  let pageChrome!: InstanceType<typeof ReaderPageChromeAndContinuousController>;
  let autoPage!: InstanceType<typeof ReaderAutoPageCoordinator>;
  let directoryOps!: InstanceType<typeof ReaderControlDirectoryOperationsHost>;

  const gateway = {
    hasPendingSourceSwitch: () => false,
    canPersistPresentedProgress: () => canPersistPresented,
    runProgressCommitSerial: (op: () => Promise<void>) => op(),
    loadProgress: async () => ({ kind: 'none' as const }),
    persistPresentedProgress: async (
      bookId: string,
      _title: string | undefined,
      anchor: { chapterIndex: number; chapterOffset: number; chapterProgress: number; bodyVersion?: string; processingVersion?: string },
    ) => {
      persistCalls.push({ chapterIndex: anchor.chapterIndex, chapterOffset: anchor.chapterOffset, kind: 'presented' });
      if (persistImpl) {
        const res = await persistImpl(anchor);
        return res;
      }
      return {
        bookId,
        chapterIndex: anchor.chapterIndex,
        chapterOffset: anchor.chapterOffset,
        chapterProgress: anchor.chapterProgress,
        bodyVersion: anchor.bodyVersion ?? 'body-v1',
        processingVersion: anchor.processingVersion ?? 'proc-v1',
        updatedAt: a05Harness.nowMs,
        locationRevision: `rev-${anchor.chapterIndex}-${anchor.chapterOffset}`,
      };
    },
    persistCanonicalProgress: async () => {
      throw new Error('unexpected canonical persist');
    },
    handoffPendingProgress: () => {},
    handoffPresentedProgress: (_bookId: string, _title: string | undefined, anchor: { chapterIndex: number; chapterOffset: number }) => {
      handoffCalls.push({ chapterIndex: anchor.chapterIndex, chapterOffset: anchor.chapterOffset });
    },
    loadParagraphWindow: async (chapter: ReadingSessionChapter) => {
      const full = chapters.get(chapter.chapterIndex);
      if (!full) throw new Error(`missing full chapter ${chapter.chapterIndex}`);
      return full;
    },
    resolveReadingImage: async (_c: unknown, img: unknown) => img,
    releaseReadingImage() {},
    loadChapter: (bookId: string, chapterIndex: number, isCurrent?: () => boolean) => {
      chapterLoadCalls.push({ bookId, chapterIndex });
      if (chapterLoadImpl !== undefined) return chapterLoadImpl(bookId, chapterIndex, isCurrent);
      const ch = chapters.get(chapterIndex);
      return ch === undefined ? Promise.reject(new Error(`missing chapter ${chapterIndex}`)) : Promise.resolve(ch);
    },
  };

  function recordCommitted(stored: unknown) {
    exitProgress.admitCommitted(
      { sourceId: 'local', bookId: 'book-a05' },
      stored as never,
      () => {},
      () => {},
    );
  }

  function recordDisplayedPage(chapter: ReadingSessionChapter, page: { startScalar: number; endScalar: number }) {
    const renderPage = currentReaderTurnRenderPage(
      renderState,
      route as never,
      (idx, title, s, e, map) => pageChrome.pageChromeSnapshotFor(idx, title, s, e, map),
      () => new ReaderPageChromeSnapshot() as never,
    );
    const displayedText = renderPage.fragments.map((f: { text: string }) => f.text).join('');
    displayedIntervals.push({
      chapterIndex: chapter.chapterIndex,
      startScalar: page.startScalar,
      endScalar: page.endScalar,
      text: displayedText,
      committedChapter: exitProgress.committed?.chapterIndex,
      committedOffset: exitProgress.committed?.chapterOffset,
    });
  }

  autoPage = new ReaderAutoPageCoordinator({
    now: () => a05Harness.nowMs,
    schedule: options.autoPageClock?.schedule ?? ((cb, ms) => setTimeout(cb, ms) as unknown as number),
    cancel: options.autoPageClock?.cancel ?? ((id) => clearTimeout(id as unknown as number)),
    active: () => renderState.published.mounted && !renderState.published.exiting && appForeground,
    ready: () => renderState.published.ready,
    canResumeTurn: () => !renderState.pageTurn.pageTurnSettlementActive &&
      !renderState.published.paginationWork.busy && pageTurn.canTurnPage() &&
      renderState.pageInteractionEnabled(route as never) && !renderState.chrome.readerWindowPolicyPending,
    turn: () => pageTurn.perform('next', 'autoTimer', autoPage.snapshot().generation),
    changed: () => {
      const nextRev = renderState.session.autoPageRevision + 1;
      const st = autoPage.snapshot(nextRev);
      if (st.status !== 'running') pageTurn.cancelAutomaticPageStart('autoTimer');
      renderState.session.autoPageStatus = st.status;
      renderState.session.autoPageRemainingSeconds = st.remainingSeconds ?? 0;
      renderState.session.autoPageRevision = nextRev;
      pagination.retireStalePlaybackMeasurement();
    },
    inactive: () => pageChrome.onAutomaticPlaybackInactive(),
  });

  const directoryDataPort = {
    parentEntries: () => renderState.chrome.tocEntries,
    publishEntriesRevision: () => {},
    tocEntries: () => renderState.chrome.tocEntries,
    catalogPending: () => renderState.published.catalogPending,
    catalogNavigation: () => renderState.published.catalogNavigation,
    readingToc: () => renderState.chrome.tocEntries,
    hydrateCatalog: async () => {},
    contentMetrics: () => renderState.session.contentMetrics,
    chapterWindow,
    chapter: () => renderState.published.currentChapter,
    chapterMap: () => renderState.published.currentLayoutMap,
    currentChapterIndex: () => renderState.published.activeChapterIndex,
    adjacentChapter: (idx: number, delta: number) => chapterWindow.adjacentChapterIndex(idx, delta),
    isKnownChapter: (idx: number) => order.includes(idx),
  };
  const directoryScopePort = {
    scope: () => ({ sourceId: 'local', bookId: 'book-a05', lifecycleToken: renderState.published.lifecycleGeneration, selectionToken }),
    mounted: () => renderState.published.mounted,
    exiting: () => renderState.published.exiting,
    active: (life: number) => renderState.published.mounted && life === renderState.published.lifecycleGeneration,
    selectionActive: (life: number, sel: number) =>
      renderState.published.mounted && life === renderState.published.lifecycleGeneration && sel === selectionToken,
    nextSelection: () => ++selectionToken,
    session: () => renderState.chrome.controlSession,
    visualSession: () => renderState.chrome.controlSession,
    controlVisible: () => controlVisibleFlag,
    controlInputEnabled: () => true,
    controlClosing: () => false,
    openRevision: () => renderState.chrome.controlOpenRevision,
    moduleVisit: () => 0,
    foreground: () => appForeground,
    windowChromeActive: () => true,
    uiContext: () => route.uiContext() as never,
  };
  const directoryActionsPort = {
    gateway: () => gateway as never,
    yieldPrefetchForDownload: () => {},
    downloadBook: () => {},
    downloadChapter: () => {},
    clearChapterEndTimer: () => {},
    prepareSelection: () => true,
    queueOnSettlement: () => false,
    interruptPlayback: () => {},
    loadSelection: (req: { chapterIndex: number; chapterOffset: number }, life: number, sel: number) => {
      pageTurn.invalidate(false);
      pagination.invalidateMeasurements();
      const ch = chapters.get(req.chapterIndex)!;
      chapterWindow.setCurrent(ch);
      renderState.published.activeChapterIndex = ch.chapterIndex;
      pagination.measureAndPublishFirstPage(ch, req.chapterOffset, 0, sel, life);
    },
    closeControl: () => { controlVisibleFlag = false; },
    hideControlForRecovery: () => { controlVisibleFlag = false; },
    reopenRefreshed: async () => {},
  };
  const directoryDisplayPort = {
    visiblePage: () => renderState.published.currentPage,
    committed: () => exitProgress.committed,
    continuous: () => renderState.continuousActive(),
    visibleScalar: () => renderState.published.continuousVisibleScalar,
    pageToken: () => renderState.published.publishedSelectionToken,
    materializedToken: () => renderState.published.materializedSelectionToken,
    materializedCurrent: () => renderState.published.currentChapter !== undefined && renderState.published.currentLayoutMap !== undefined,
    captureMaterialized: () => renderState.published.captureMaterializedChapterContext(),
    preparationOrigin: () => pageTurn.activePreparationValue()?.origin,
    preparedChapter: () => pageTurn.activePreparationValue()?.origin.chapter,
    layoutSignature: () => pageGeometry.sessionPaginationLayoutSignature(renderState.chrome, route as never, ReaderWindowCoordinator.metrics() as never),
    ready: () => renderState.published.ready,
    stablePage: (p: unknown, c: ReadingSessionChapter, sel: number, life: number) =>
      renderState.published.mounted && life === renderState.published.lifecycleGeneration &&
      renderState.published.ownsChapterPage(p as never, c) && sel === selectionToken,
    chapterCommitted: () => {},
    presentationReady: () => true,
    finishTrace: () => {},
    beginRetainedFailure: () => {},
    resetAfterSelectionFailure: () => { pagination.invalidateMeasurements(); pageTurn.invalidate(false); },
    invalidateUnverifiedDisplay: () => {},
    publishFailure: () => {},
    retireFailedTurn: () => { pageTurn.invalidate(false); },
    showRecovery: () => {},
    restoreVerified: (display: { context: InstanceType<typeof ReaderMaterializedChapterContext>; page: never }) =>
      pagination.restoreMaterializedChapterContext(display.context, display.page, selectionToken),
    releaseImages: () => {},
  };

  const shared = {
    autoPage,
    ttsFollow,
    transientFeedback: { show() {}, clear() {}, dispose() {} },
    auxiliaryFlows: {},
    directoryJumpProof,
    quickSearchPublication: {},
    replaceRuntime: {
      currentLibraryActivationChecker: () => () => true,
      getUIAbilityContext: () => ({ filesDir: '/tmp/a05-prefs' }),
    },
    readingRecordGateway: {},
    progressProducers,
    exitProgress,
    chapterWindow,
    interactiveChapterPreparation: {},
    textSelectionActivity: {},
    readingRecordHost: {},
    brightnessSession: { cancel() {} },
    replacePanel: {},
    controlDirectory: { visualSession: () => renderState.chrome.controlSession },
    controlGeometry: {},
    directoryOps: undefined as unknown as InstanceType<typeof ReaderControlDirectoryOperationsHost>,
    pageGeometry,
  };

  directoryOps = new ReaderControlDirectoryOperationsHost(
    directoryDataPort as never,
    directoryScopePort as never,
    { message: () => '', read: async () => {}, publishFailed: () => {}, reconcileChangedMarkers: () => {} },
    directoryActionsPort as never,
    directoryDisplayPort as never,
    shared.transientFeedback as never,
  );
  shared.directoryOps = directoryOps;

  const ctx = {
    localSourceId: 'local',
    bookTurnComponentId: 'book-turn-a05',
    renderState,
    route,
    shared,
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
      if (loadAdjacentImpl) {
        loadAdjacentImpl(chIdx, ready, fail);
        return;
      }
      const ch = chapters.get(chIdx);
      if (ch) {
        chapterWindow.setCurrent(ch);
        ready(ch);
      } else {
        fail(new Error(`missing chapter ${chIdx}`));
      }
    },
    onMeasurementFailed: (err) => { failures.push(err); },
    onProgressConfirmed: (stored) => recordCommitted(stored),
    commitVisibleProgress: (chapter, scalar) => {
      const map = readingChapterLayoutMap(chapter);
      const total = Math.max(1, map.scalarCount());
      void gateway.persistPresentedProgress('book-a05', chapter.chapterTitle, {
        chapterIndex: chapter.chapterIndex,
        chapterOffset: scalar,
        chapterProgress: scalar / total,
        bodyVersion: chapter.bodyVersion,
        processingVersion: chapter.processingVersion,
      }).then((stored) => recordCommitted(stored));
    },
    onPagePublished: (chapter, page) => {
      pageChrome.updatePageChrome(chapter, page, renderState.published.currentLayoutMap);
      recordDisplayedPage(chapter, page);
    },
    onPreparedDestination: () => {},
    onReverseMeasurementFailed: () => {
      reverseMeasurementFailures += 1;
      pageTurn.drain();
      pageTurn.resumePendingPlayback();
    },
    onReversePrepared: (page, context, key, origin, offset, generation, sel, life) =>
      pageTurn.completeReversePreparedTurn(page, context, key, origin, offset, generation, sel, life),
    onReverseCommitted: () => {
      if (renderState.noAnimationPageTurn(false)) {
        pageTurn.completeDirectTurn('previous');
      } else {
        autoPage.pageCommitted();
        pageTurn.drain();
        pageTurn.resumePendingPlayback();
      }
    },
    onFirstPagePublishing: () => {},
    onFirstPagePublished: (chapter, _scalar) => {
      renderState.published.activeChapterIndex = chapter.chapterIndex;
      renderState.published.ready = true;
      renderState.session.phase = 'ready';
      if (renderState.chrome.readerSettingsSnapshot.navigationMode === 'continuous') {
        pageChrome.rebuildContinuousFragments(true, _scalar);
      }
      pageTurn.schedulePreparation();
      pageTurn.drain();
      pageTurn.finishChapterTurn(renderState.continuousActive());
    },
    onImageResolved: () => {},
    onPagePixelsUpdated: () => {},
  });

  pageChrome = new ReaderPageChromeAndContinuousController(
    ctx as never,
    pagination.nativeMeasurement,
    pagination.imageResources,
    {
      progressGateway: () => gateway as never,
      refreshPageChrome: () => pageTurn.advanceRenderRevision(),
      captureRetainedFrame: () => undefined,
      retainContinuousFrame: () => {},
      resolveVisibleImage: () => {},
      recordProgress: (stored) => recordCommitted(stored),
      finishScrollTurn: (dir) => { if (dir !== undefined) pageTurn.completeRapid(dir); pageTurn.drain(); },
      changeChapter: (dir) => {
        const cur = renderState.published.activeChapterIndex;
        const target = chapterWindow.adjacentChapterIndex(cur, dir === 'next' ? 1 : -1);
        if (target !== undefined) openChapterByIndex(target, 0, dir);
      },
      expandChapter: () => {},
      completeEntryWindow: options.completeEntryWindow ?? options.completeContinuousWindow,
      confirmAutomaticBoundary: (generation) => {
        autoPage.confirmTurnResult(generation, pageTurn.turnAutomaticContinuousBoundary(generation));
      },
      manualInteraction: () => { options.manualInteraction?.(); },
      retirePagedInput: () => pageTurn.retirePointer(),
      requestBack: () => true,
      dispatchShortcut: () => {},
    },
  );

  function openChapterByIndex(chapterIndex: number, offset: number, source: string) {
    if (openChapterImpl) {
      openChapterImpl(chapterIndex, offset, source);
      return;
    }
    const ch = chapters.get(chapterIndex);
    if (!ch) throw new Error(`missing chapter ${chapterIndex}`);
    pageTurn.invalidate(false);
    pagination.invalidateMeasurements();
    selectionToken += 1;
    chapterWindow.setCurrent(ch);
    renderState.published.activeChapterIndex = ch.chapterIndex;
    pagination.measureAndPublishFirstPage(ch, offset, 0, selectionToken, renderState.published.lifecycleGeneration);
  }

  function reprojectVisibleChapter(scalar: number) {
    const pending = pagination.captureEntryMeasurementRestart();
    const published = renderState.published;
    const chapter = published.currentChapter;
    const sel = route.chapterSelectionToken();
    const restart = pending ?? (chapter !== undefined && published.ready && published.selectionPublished(sel)
      ? () => {
          if (renderState.continuousActive()) {
            pageChrome.rebuildContinuousFragments(false, scalar);
          } else {
            pagination.measureAndPublishFirstPage(chapter, scalar, 0, sel, published.lifecycleGeneration);
          }
        }
      : undefined);
    if (!restart) return;
    pagination.measurementCoordinator.rememberWindowLayout(viewport.windowMetricsLayoutInput());
    pagination.invalidateMeasurements();
    restart();
  }

  viewport = new ReaderViewportAndPrefsController(ctx as never, {
    rememberWindowLayout: (layout) => pagination.measurementCoordinator.rememberWindowLayout(layout),
    reflowWindow: (windowLayout, applyChrome, scalar) => pagination.measurementCoordinator.reflowWindow({
      hasTurnInFlight: () => renderState.pageTurn.pageTurnSettlementActive,
      deferForTurn: () => pageTurn.deferWindowReflow(),
      windowLayout,
      applyChrome: () => { applyChrome(); pageTurn.refreshBookTurnViewport(); },
      captureRestart: () => {
        const pending = pagination.captureEntryMeasurementRestart();
        if (pending) return pending;
        const ch = renderState.published.currentChapter;
        const sel = route.chapterSelectionToken();
        if (!ch || !renderState.published.ready || !renderState.published.selectionPublished(sel)) return undefined;
        return () => {
          if (renderState.continuousActive()) pageChrome.rebuildContinuousFragments(false, scalar);
          else pagination.measureAndPublishFirstPage(ch, scalar, 0, sel, renderState.published.lifecycleGeneration);
        };
      },
      invalidateTurn: () => pageTurn.invalidate(true, false, false),
      invalidatePagination: () => pagination.invalidateMeasurements(),
    }),
    reprojectChapter: (scalar) => reprojectVisibleChapter(scalar),
    deferViewport: (w, h) => pageTurn.deferViewport(w, h),
    invalidateTurn: (preserveTts) => pageTurn.invalidate(true, false, preserveTts),
    deferAppearance: (snap) => pageTurn.deferAppearance(snap),
    refreshPageAppearance: () => pageTurn.advanceRenderRevision(),
    settleContinuousProgress: () => pageChrome.sampleAndCommitContinuous(),
    deferWindowSettings: () => pageTurn.deferWindowSettings(true),
    resumeAutomaticPlayback: () => autoPage.resumePendingTurn(),
    stopTtsOnScreenOff: () => {},
    retireNavigationPlayback: () => { autoPage.reset(); },
    pauseAutomaticForScreenLock: () => autoPage.pause('background'),
    observePrefetchActivity: () => {},
    dispatchSmartGesture: () => {},
    requestPageTurn: (d) => pageTurn.request(d),
    onConversionChanged: () => {},
    awaitOrdinaryFirstPagePersistence: () => pagination.awaitOrdinaryFirstPagePersistence(),
    deferReplaceReload: () => pageTurn.deferReplaceReload(),
    reloadCurrentChapter: () => {},
  });

  pageTurn = new ReaderPageTurnController(
    ctx as never,
    () => {},
    (work) => {
      if (work.appearance !== undefined) viewport.admitAppearanceSnapshot(work.appearance);
      if (work.viewport !== undefined) viewport.updateViewportSize(work.viewport.width, work.viewport.height);
      if (work.windowReflow) viewport.reflowAfterWindowGeometryChange();
      if (work.windowSettings !== undefined) viewport.applyDeferredWindowSettings();
    },
    () => {},
    {
      session: () => gateway as never,
      handoffPendingProgress: () => {},
      onProgressConfirmed: (stored) => recordCommitted(stored),
      onChapterCommitted: () => {},
      requestCatalog: () => {},
      openNextChapter: (chIdx, origin) => openChapterByIndex(chIdx, 0, origin),
      retireChapterPlayback: () => {},
      requestExit: () => { renderState.published.exiting = true; },
      applyRequestedChapter: () => {},
      applyDeferredChapterSelection: () => {},
      renderPage: (prepared) => prepared === undefined
        ? currentReaderTurnRenderPage(renderState, route as never, (c, t, s, e, m) => pageChrome.pageChromeSnapshotFor(c, t, s, e, m), () => new ReaderPageChromeSnapshot() as never)
        : preparedReaderTurnRenderPage(renderState, prepared, (c, t, s, e, m) => pageChrome.pageChromeSnapshotFor(c, t, s, e, m), () => new ReaderPageChromeSnapshot() as never),
      scheduleSpeechFollow: () => {},
      invalidateSpeechFollow: () => {
        ttsFollow.invalidate({ sourceId: 'local', bookId: 'book-a05', lifecycleToken: renderState.published.lifecycleGeneration }, renderState.session.ttsState);
        ttsFollow.positioning = undefined;
        renderState.published.activeTtsFollowLease = undefined;
        pageTurn.cancelAutomaticPageStart('ttsFollow');
        pagination.retireStalePlaybackMeasurement();
      },
      onPageTurnCommitted: () => { autoPage.pageCommitted(); },
      openControl: () => { controlOpenCount += 1; },
      stepContinuous: (dir, origin, automaticGeneration) => pageChrome.stepContinuousPage(dir, 0.85, automaticGeneration, origin === 'manual'),
      discardAdjacentMeasurement: () => pagination.interruptAdjacentMeasurement(),
      publishDestination: (prepared) => pagination.publishPreparedDestination(prepared),
      prepareNeighbour: (target, dir, prep, sel, life, ready, fail) =>
        pagination.prepareAdjacentTarget(target, dir, prep, sel, life, ready, fail),
      measurePreviousChapter: (ch, origin, off, prepOnly, originCtx, targetOffset) =>
        pagination.discoverPreviousChapterLastPage(ch, origin, off, prepOnly, originCtx, targetOffset),
      measurePageAt: (ch, scalar, playback) => pagination.measureNextSlice(ch, scalar, playback),
      observeChapterTransition: () => {},
      flushDeferredImages: () => pagination.flushDeferredReadingImagePixels(),
      resumeDeferredMeasurement: () => pagination.resumeDeferredMeasurement(),
      reprojectChapter: (chIdx) => pagination.reprojectChapter(chIdx),
    },
  );

  pageTurn.mount();
  viewport.admitInitialWindowGeometry();

  async function flush(maxFrames = 64): Promise<number> {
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

  async function completeNativeSimulationTurn(direction: 'next' | 'previous', origin: 'manual' | 'autoTimer' | 'ttsFollow' = 'manual', ttsLease?: unknown) {
    const outcome = origin === 'autoTimer'
      ? pageTurn.perform(direction, 'autoTimer', autoPage.snapshot().generation)
      : origin === 'ttsFollow'
        ? pageTurn.perform(direction, 'ttsFollow', 0, ttsLease as never)
        : pageTurn.perform(direction, 'manual');
    if (outcome.kind === 'preparing') {
      await flush();
    }
    const gen = nativeMock.calls.startProgrammatic.at(-1)?.generation;
    assert.ok(gen !== undefined, `expected native startProgrammatic for ${direction}, got outcome=${JSON.stringify(outcome)}`);
    if (origin !== 'manual') {
      nativeMock.emit(BOOK_TURN_EVENT_FRAME_PRESENTED, gen, 1);
      await flush();
    }
    nativeMock.emit(BOOK_TURN_EVENT_VISUAL_COMMIT_ENDPOINT, gen, 0);
    await flush();
    nativeMock.emit(BOOK_TURN_EVENT_SLOTS_COMMITTED, gen, 0);
    await flush();
    nativeMock.setCompletedTerminalGen(gen);
    nativeMock.emit(BOOK_TURN_EVENT_TERMINAL_RELEASED, gen, 0);
    await flush();
    return gen;
  }

  async function completeSlideTurn(direction: 'next' | 'previous', origin: 'manual' | 'autoTimer' | 'ttsFollow' = 'manual', ttsLease?: unknown) {
    const outcome = origin === 'autoTimer'
      ? pageTurn.perform(direction, 'autoTimer', autoPage.snapshot().generation)
      : origin === 'ttsFollow'
        ? pageTurn.perform(direction, 'ttsFollow', 0, ttsLease as never)
        : pageTurn.perform(direction, 'manual');
    if (outcome.kind === 'preparing') {
      await flush();
    }
    a05Harness.nowMs += 400;
    await flush();
  }

  function currentLayoutSignature(): string {
    return pageGeometry.sessionPaginationLayoutSignature(renderState.chrome, route as never, ReaderWindowCoordinator.metrics() as never);
  }

  function verifyVisibleTextMatchesInterval(): IntervalRecord {
    const ch = renderState.published.currentChapter!;
    const page = renderState.published.currentPage!;
    assert.ok(ch && page, 'expected published chapter & page');
    const renderPage = currentReaderTurnRenderPage(
      renderState,
      route as never,
      (c, t, s, e, m) => pageChrome.pageChromeSnapshotFor(c, t, s, e, m),
      () => new ReaderPageChromeSnapshot() as never,
    );
    const rendered = renderPage.fragments.map((f: { text: string }) => f.text).join('');
    const expected = ch.content.slice(page.startScalar, page.endScalar).replace(/\n+/g, '');
    assert.equal(rendered, expected, `rendered text mismatch for ch=${ch.chapterIndex} [${page.startScalar}, ${page.endScalar})`);
    return {
      chapterIndex: ch.chapterIndex,
      startScalar: page.startScalar,
      endScalar: page.endScalar,
      text: rendered,
      committedChapter: exitProgress.committed?.chapterIndex,
      committedOffset: exitProgress.committed?.chapterOffset,
    };
  }

  function simulateExitHandoff(): { chapterIndex: number; chapterOffset: number } | undefined {
    const published = renderState.published;
    const ch = published.currentChapter;
    if (!ch) return undefined;
    exitProgress.handoff(gateway as never, undefined, () => ({
      chapter: ch,
      identity: { sourceId: 'local', bookId: 'book-a05' },
      continuous: renderState.continuousActive(),
      suppressInitialUnverifiedPersist: published.suppressInitialUnverifiedPersist,
      ttsOwnsPosition: () => renderState.ttsFollowActive(),
      visibleCurrent: () => published.currentPage !== undefined,
      visibleScalar: () => published.currentPage?.startScalar ?? 0,
      continuousScalar: () => published.continuousVisibleScalar,
      scalarCount: () => readingChapterLayoutMap(ch).scalarCount(),
      layout: () => pageGeometry.progressLayout(renderState.chrome, route as never, ReaderWindowCoordinator.metrics() as never),
    }));
    return handoffCalls.at(-1);
  }

  return {
    renderState,
    route,
    shared,
    chapterWindow,
    chapterSession,
    chapterLoadCalls,
    pageGeometry,
    exitProgress,
    pagination,
    pageTurn,
    viewport,
    pageChrome,
    autoPage,
    ttsFollow,
    directoryOps,
    nativeMock,
    failures,
    persistCalls,
    handoffCalls,
    displayedIntervals,
    frameQueue,
    setPersistImpl: (fn: typeof persistImpl) => { persistImpl = fn; },
    setLoadAdjacentImpl: (fn: typeof loadAdjacentImpl) => { loadAdjacentImpl = fn; },
    setOpenChapterImpl: (fn: typeof openChapterImpl) => { openChapterImpl = fn; },
    setControlVisible: (v: boolean) => {
      controlVisibleFlag = v;
      if (v) renderState.chrome.controlOpenRevision += 1;
    },
    setExpandedLayout: (v: boolean) => { expanded = v; },
    setForeground: (v: boolean) => { appForeground = v; },
    getControlOpenCount: () => controlOpenCount,
    getReverseFailureCount: () => reverseMeasurementFailures,
    setChapterLoadImpl: (fn: typeof chapterLoadImpl) => { chapterLoadImpl = fn; },
    setReaderIdentityCurrent: (current: boolean) => { identityCurrent = current; },
    flush,
    completeNativeSimulationTurn,
    completeSlideTurn,
    currentLayoutSignature,
    verifyVisibleTextMatchesInterval,
    simulateExitHandoff,
  };
}

// ---------------------------------------------------------------------------
// Scenario 1: Forward & backward page turns (including repeated reversals)
// ---------------------------------------------------------------------------
test('S1: forward & backward page turns and repeated direction reversals preserve exact contiguous [start, end] intervals in none, slide, and simulation modes', async () => {
  const ch0 = makeLabeledChapter(0, 12, 48);
  for (const mode of ['none', 'slide', 'simulation'] as const) {
    const h = createRealSessionHarness({
      chapters: new Map([[0, ch0]]),
      chapterOrder: [0],
      pageTransition: mode,
      viewportWidth: 390,
      viewportHeight: 360,
    });
    h.chapterWindow.setCurrent(ch0);
    h.pagination.measureAndPublishFirstPage(ch0, 0, 0, 1, 1);
    await h.flush();

    const p0 = h.verifyVisibleTextMatchesInterval();
    assert.equal(p0.startScalar, 0);
    assert.ok(p0.endScalar > p0.startScalar);

    const step = async (dir: 'next' | 'previous') => {
      if (mode === 'none') {
        const res = h.pageTurn.perform(dir, 'manual');
        assert.equal(res.kind, 'preparing');
        await h.flush();
      } else if (mode === 'slide') {
        await h.completeSlideTurn(dir);
      } else {
        await h.completeNativeSimulationTurn(dir);
      }
      return h.verifyVisibleTextMatchesInterval();
    };

    const p1 = await step('next');
    assert.ok(p1.startScalar >= p0.endScalar && p1.startScalar <= p0.endScalar + 2);
    assert.equal(h.exitProgress.committed?.chapterOffset, p1.startScalar);

    // Reverse back to p0
    const back0 = await step('previous');
    assert.deepEqual([back0.startScalar, back0.endScalar], [p0.startScalar, p0.endScalar]);

    // Rapid forward -> reverse -> forward -> forward -> reverse
    const fwd1 = await step('next');
    assert.deepEqual([fwd1.startScalar, fwd1.endScalar], [p1.startScalar, p1.endScalar]);
    const p2 = await step('next');
    assert.ok(p2.startScalar >= p1.endScalar && p2.startScalar <= p1.endScalar + 2);
    const rev1 = await step('previous');
    assert.deepEqual([rev1.startScalar, rev1.endScalar], [p1.startScalar, p1.endScalar]);
    const fwd2 = await step('next');
    assert.deepEqual([fwd2.startScalar, fwd2.endScalar], [p2.startScalar, p2.endScalar]);

    // Verify full coverage across [p0, p1, p2] has zero missing or duplicated characters
    const combined = p0.text + p1.text + p2.text;
    assert.equal(combined, ch0.content.slice(0, p2.endScalar).replace(/\n+/g, ''), `${mode}: missing or duplicated chars`);
  }
});

// ---------------------------------------------------------------------------
// Scenario 2: Single-page & two-page (twoPage / widePageLayout='spread')
// ---------------------------------------------------------------------------
test('S2: single-page vs two-page (spread) adjusts bodyWidth, layoutSignature, facing chapter, and preserves anchor without missing/duplicated chars', async () => {
  const ch0 = makeLabeledChapter(0, 10, 50);
  const ch1 = makeLabeledChapter(1, 4, 40);
  const h = createRealSessionHarness({
    chapters: new Map([[0, ch0], [1, ch1]]),
    chapterOrder: [0, 1],
    expandedLayout: true,
    widePageLayout: 'single',
    viewportWidth: 800,
    viewportHeight: 500,
    pageTransition: 'none',
  });
  h.chapterWindow.setCurrent(ch0);
  h.chapterWindow.setCurrent(ch1);
  h.pagination.measureAndPublishFirstPage(ch0, 0, 0, 1, 1);
  await h.flush();

  const singleLayout = h.viewport.layoutSnapshot();
  const singleSig = h.currentLayoutSignature();
  assert.equal(singleLayout.facingChapterWidth, 0);
  assert.equal(singleLayout.bodyWidth(), 520);

  const singleP0 = h.verifyVisibleTextMatchesInterval();
  assert.equal(h.pageTurn.perform('next', 'manual').kind, 'preparing');
  await h.flush();
  const singleP1 = h.verifyVisibleTextMatchesInterval();
  const anchorBeforeTwoPage = singleP1.startScalar;

  // Switch to twoPage ('spread')
  h.viewport.changeWidePageLayout('spread');
  await h.flush();
  const spreadLayout = h.viewport.layoutSnapshot();
  const spreadSig = h.currentLayoutSignature();
  assert.ok(spreadLayout.facingChapterWidth > 0, 'twoPage spread must allocate facingChapterWidth > 0');
  assert.equal(spreadLayout.bodyWidth(), spreadLayout.facingChapterWidth);
  assert.notEqual(spreadSig, singleSig);

  const spreadRestored = h.verifyVisibleTextMatchesInterval();
  assert.ok(
    spreadRestored.startScalar <= anchorBeforeTwoPage && anchorBeforeTwoPage < spreadRestored.endScalar,
    `twoPage reflow must contain anchor ${anchorBeforeTwoPage}, got [${spreadRestored.startScalar}, ${spreadRestored.endScalar})`,
  );
  // Facing chapter column displays Ch1 head on expanded spread
  const facing = h.pageChrome.currentFacing(h.renderState.pageTurn.pageTurnRenderRevision);
  assert.equal(facing?.title, 'Chapter 1');
  assert.ok((facing?.paragraphs.length ?? 0) > 0);
  // Narrower column in spread must cover <= chars per page compared to single 520vp column
  assert.ok(spreadRestored.endScalar - spreadRestored.startScalar < singleP0.endScalar - singleP0.startScalar);
});

// ---------------------------------------------------------------------------
// Scenario 3: Cross-chapter head & tail boundaries
// ---------------------------------------------------------------------------
test('S3: cross-chapter head & tail boundaries enforce book start/end, exact transition intervals, and contiguous chapter text', async () => {
  const ch0 = makeLabeledChapter(0, 6, 48);
  const ch1 = makeLabeledChapter(1, 4, 48);
  const h = createRealSessionHarness({
    chapters: new Map([[0, ch0], [1, ch1]]),
    chapterOrder: [0, 1],
    pageTransition: 'none',
    viewportWidth: 390,
    viewportHeight: 360,
  });
  h.chapterWindow.setCurrent(ch0);
  h.pagination.measureAndPublishFirstPage(ch0, 0, 0, 1, 1);
  await h.flush();

  // Head boundary at Ch0 P0
  assert.deepEqual(h.pageTurn.perform('previous', 'manual'), { kind: 'boundary', edge: 'start' });

  // Walk all pages of Ch0
  const ch0Pages: IntervalRecord[] = [h.verifyVisibleTextMatchesInterval()];
  while (h.renderState.published.currentChapter?.chapterIndex === 0) {
    const res = h.pageTurn.perform('next', 'manual');
    assert.ok(res.kind === 'preparing' || res.kind === 'started');
    await h.flush();
    const cur = h.verifyVisibleTextMatchesInterval();
    if (cur.chapterIndex === 0) ch0Pages.push(cur);
  }
  const ch0Reconstructed = ch0Pages.map(p => p.text).join('');
  assert.equal(ch0Reconstructed, ch0.content.replace(/\n+/g, ''), 'Ch0 full forward walk must not drop or duplicate any char');

  // Now at Ch1 P0
  const ch1P0 = h.verifyVisibleTextMatchesInterval();
  assert.equal(ch1P0.chapterIndex, 1);
  assert.equal(ch1P0.startScalar, 0);

  // Step backward across chapter boundary Ch1 P0 -> Ch0 last page
  assert.equal(h.pageTurn.perform('previous', 'manual').kind, 'preparing');
  await h.flush();
  const backToCh0Tail = h.verifyVisibleTextMatchesInterval();
  assert.equal(backToCh0Tail.chapterIndex, 0);
  assert.deepEqual(
    [backToCh0Tail.startScalar, backToCh0Tail.endScalar],
    [ch0Pages.at(-1)!.startScalar, ch0Pages.at(-1)!.endScalar],
  );

  // Advance through Ch1 to book tail boundary
  while (true) {
    const res = h.pageTurn.perform('next', 'manual');
    if (res.kind === 'boundary') {
      assert.equal(res.edge, 'end');
      break;
    }
    await h.flush();
    h.verifyVisibleTextMatchesInterval();
  }
  assert.equal(h.renderState.published.currentChapter?.chapterIndex, 1);
  assert.equal(h.renderState.published.currentPage!.endScalar, ch1.content.length);
});

// ---------------------------------------------------------------------------
// Scenario 4: TOC jump & Bookmark jump (+ RED check for exit during durable TOC persist)
// ---------------------------------------------------------------------------
test('S4: TOC jump and Bookmark jump land on exact canonical intervals, commit accurate progress, and do not mix chapter/offset on exit during durable persist', async () => {
  const ch0 = makeLabeledChapter(0, 8, 48);
  const ch1 = makeLabeledChapter(1, 8, 48);
  const ch2 = makeLabeledChapter(2, 8, 48);
  const h = createRealSessionHarness({
    chapters: new Map([[0, ch0], [1, ch1], [2, ch2]]),
    chapterOrder: [0, 1, 2],
    pageTransition: 'none',
    viewportWidth: 390,
    viewportHeight: 360,
  });
  h.renderState.chrome.tocEntries = [
    { index: 0, title: 'Chapter 0', downloadState: 'cached', navigable: true },
    { index: 1, title: 'Chapter 1', downloadState: 'cached', navigable: true },
    { index: 2, title: 'Chapter 2', downloadState: 'cached', navigable: true },
  ];
  h.chapterWindow.setCurrent(ch0);
  h.pagination.measureAndPublishFirstPage(ch0, 0, 0, 1, 1);
  await h.flush();
  assert.equal(h.pageTurn.perform('next', 'manual').kind, 'preparing');
  await h.flush();
  const ch0P1 = h.verifyVisibleTextMatchesInterval();
  assert.ok(ch0P1.startScalar > 0);

  // Hold TOC jump durable persist in-flight to verify exit handoff cannot mix Ch2 + Ch0 offset!
  let releaseTocPersist!: (stored: unknown) => void;
  h.setPersistImpl((anchor) => new Promise(resolve => {
    releaseTocPersist = () => resolve({
      bookId: 'book-a05',
      chapterIndex: anchor.chapterIndex,
      chapterOffset: anchor.chapterOffset,
      chapterProgress: anchor.chapterProgress,
      bodyVersion: 'body-v1',
      processingVersion: 'proc-v1',
      updatedAt: a05Harness.nowMs,
      locationRevision: `rev-${anchor.chapterIndex}-${anchor.chapterOffset}`,
    });
  }));
  h.setControlVisible(true);
  h.directoryOps.selectChapter(2);
  await h.flush();
  assert.ok(h.directoryOps.selection.ticket !== undefined, 'visible TOC selection must create durable selection ticket');
  // Durable persist for Ch2 is now in flight; simulate exit handoff BEFORE persist completes.
  const handoffDuringPendingToc = h.simulateExitHandoff();
  if (handoffDuringPendingToc !== undefined) {
    assert.notDeepEqual(
      handoffDuringPendingToc,
      { chapterIndex: 2, chapterOffset: ch0P1.startScalar },
      'exit handoff during pending TOC durable persist must NEVER mix target chapter 2 with origin page offset',
    );
    assert.equal(handoffDuringPendingToc.chapterIndex, 0, 'exit handoff before durable persist commits must keep origin chapter 0');
  }
  assert.notEqual(
    h.renderState.published.currentChapter?.chapterIndex,
    2,
    'published.currentChapter must NOT switch to chapter 2 before durable persist updates currentPage',
  );
  releaseTocPersist(undefined);
  await h.flush();
  h.setPersistImpl(undefined);

  const ch2P0 = h.verifyVisibleTextMatchesInterval();
  assert.equal(ch2P0.chapterIndex, 2);
  assert.equal(ch2P0.startScalar, 0);
  assert.equal(h.exitProgress.committed?.chapterIndex, 2);
  assert.equal(h.exitProgress.committed?.chapterOffset, 0);

  // Bookmark jump to mid-chapter anchor in Ch1
  const bookmarkAnchor = 175;
  h.directoryOps.selectBookmarkAnchor(1, bookmarkAnchor, {
    sourceId: 'local',
    bookId: 'book-a05',
    chapterIndex: 1,
    bodyVersion: 'body-v1',
    processingVersion: 'proc-v1',
  });
  await h.flush();
  const ch1Bookmark = h.verifyVisibleTextMatchesInterval();
  assert.equal(ch1Bookmark.chapterIndex, 1);
  assert.ok(
    ch1Bookmark.startScalar <= bookmarkAnchor && bookmarkAnchor < ch1Bookmark.endScalar,
    `bookmark anchor ${bookmarkAnchor} must fall inside [${ch1Bookmark.startScalar}, ${ch1Bookmark.endScalar})`,
  );
  assert.equal(h.exitProgress.committed?.chapterIndex, 1);
  assert.equal(h.exitProgress.committed?.chapterOffset, ch1Bookmark.startScalar);
});

// ---------------------------------------------------------------------------
// Scenario 5: Font-size change & window resize reflow
// ---------------------------------------------------------------------------
test('S5: font-size change and window resize reflow re-canonicalize visible anchor and preserve contiguous intervals', async () => {
  const ch0 = makeLabeledChapter(0, 12, 50);
  const h = createRealSessionHarness({
    chapters: new Map([[0, ch0]]),
    chapterOrder: [0],
    pageTransition: 'none',
    viewportWidth: 390,
    viewportHeight: 420,
    fontSize: 18,
  });
  h.chapterWindow.setCurrent(ch0);
  h.pagination.measureAndPublishFirstPage(ch0, 0, 0, 1, 1);
  await h.flush();
  assert.equal(h.pageTurn.perform('next', 'manual').kind, 'preparing');
  await h.flush();
  const beforeReflow = h.verifyVisibleTextMatchesInterval();
  const anchor = beforeReflow.startScalar;
  assert.ok(anchor > 0);

  // Increase font size 18 -> 24
  const larger = stepReaderAppearanceMetric(h.renderState.chrome.appearanceSnapshot, 'fontSize', 1);
  const evenLarger = stepReaderAppearanceMetric(larger, 'fontSize', 1);
  const largest = stepReaderAppearanceMetric(evenLarger, 'fontSize', 1);
  h.viewport.admitAppearanceSnapshot(largest);
  await h.flush();
  const afterFont = h.verifyVisibleTextMatchesInterval();
  assert.ok(afterFont.startScalar <= anchor && anchor < afterFont.endScalar,
    `font reflow must contain ${anchor}, got [${afterFont.startScalar}, ${afterFont.endScalar})`);
  assert.ok(afterFont.endScalar - afterFont.startScalar < beforeReflow.endScalar - beforeReflow.startScalar);

  // Window resize: narrow & shorter viewport
  a05Harness.metricsWidth = 300;
  a05Harness.metricsHeight = 320;
  a05Harness.windowRevision += 1;
  h.viewport.updateViewportSize(300, 320);
  await h.flush();
  const afterResize = h.verifyVisibleTextMatchesInterval();
  assert.ok(afterResize.startScalar <= afterFont.startScalar && afterFont.startScalar < afterResize.endScalar,
    `window resize reflow must contain ${afterFont.startScalar}, got [${afterResize.startScalar}, ${afterResize.endScalar})`);
  assert.equal(h.exitProgress.committed?.chapterOffset, afterResize.startScalar);
});

// ---------------------------------------------------------------------------
// Scenario 6: Native / Classic mode switch
// ---------------------------------------------------------------------------
test('S6: Native (simulation) / Classic (slide / none) / Continuous mode switches preserve anchor and produce contiguous text', async () => {
  const ch0 = makeLabeledChapter(0, 10, 48);
  const h = createRealSessionHarness({
    chapters: new Map([[0, ch0]]),
    chapterOrder: [0],
    pageTransition: 'simulation',
    navigationMode: 'paged',
    viewportWidth: 390,
    viewportHeight: 360,
  });
  h.chapterWindow.setCurrent(ch0);
  h.pagination.measureAndPublishFirstPage(ch0, 0, 0, 1, 1);
  await h.flush();
  assert.equal(h.pageTurn.usesBookTurnSimulation(), true);
  assert.equal(h.pageTurn.shouldMountBookTurnSurface(), true);

  await h.completeNativeSimulationTurn('next');
  const simP1 = h.verifyVisibleTextMatchesInterval();
  assert.ok(simP1.startScalar > 0);

  // Native simulation -> Classic slide
  h.viewport.changeReaderPageTurnStyle('slide');
  await h.flush();
  assert.equal(h.pageTurn.usesBookTurnSimulation(), false);
  assert.equal(h.pageTurn.effectivePageTurnStyle(), 'slide');
  const afterSlideSwitch = h.verifyVisibleTextMatchesInterval();
  assert.deepEqual([afterSlideSwitch.startScalar, afterSlideSwitch.endScalar], [simP1.startScalar, simP1.endScalar]);

  await h.completeSlideTurn('next');
  const slideP2 = h.verifyVisibleTextMatchesInterval();
  assert.ok(slideP2.startScalar >= simP1.endScalar);

  // Classic slide -> Continuous scroll
  h.viewport.changeReaderPageTurnStyle('scroll');
  await h.flush();
  assert.equal(h.renderState.continuousActive(), true);
  assert.equal(h.renderState.published.continuousVisibleScalar, slideP2.startScalar);
  const contAnchor = h.renderState.published.continuousVisibleScalar;

  // Continuous scroll -> Native simulation
  h.viewport.changeReaderPageTurnStyle('simulation');
  await h.flush();
  assert.equal(h.renderState.continuousActive(), false);
  assert.equal(h.pageTurn.usesBookTurnSimulation(), true);
  const backToSim = h.verifyVisibleTextMatchesInterval();
  assert.ok(backToSim.startScalar <= contAnchor && contAnchor < backToSim.endScalar);
});

// ---------------------------------------------------------------------------
// Scenario 7: Cold start recovery to saved persistent anchor
// ---------------------------------------------------------------------------
test('S7: cold start recovery restores exact canonical page for saved persistent anchor (full and partial window)', async () => {
  const ch0 = makeLabeledChapter(0, 14, 48);
  const savedOffset = 310;

  // Baseline full-chapter canonical page at savedOffset
  const hFull = createRealSessionHarness({
    chapters: new Map([[0, ch0]]),
    chapterOrder: [0],
    pageTransition: 'none',
    viewportWidth: 390,
    viewportHeight: 360,
  });
  hFull.chapterWindow.setCurrent(ch0);
  hFull.pagination.measureAndPublishFirstPage(ch0, savedOffset, savedOffset / ch0.content.length, 1, 1);
  await hFull.flush();
  const canonical = hFull.verifyVisibleTextMatchesInterval();
  assert.ok(canonical.startScalar <= savedOffset && savedOffset < canonical.endScalar);

  // Partial-window cold recovery starting at scalar 150..end must expand before to 0 and match canonical identically
  const partialCh0: ReadingSessionChapter = {
    ...ch0,
    content: ch0.content.slice(150),
    documentRange: { startScalar: 150, endScalar: ch0.content.length, totalScalars: ch0.content.length },
  };
  const hCold = createRealSessionHarness({
    chapters: new Map([[0, ch0]]),
    chapterOrder: [0],
    pageTransition: 'none',
    viewportWidth: 390,
    viewportHeight: 360,
  });
  hCold.chapterWindow.setCurrent(partialCh0);
  hCold.pagination.measureAndPublishFirstPage(partialCh0, savedOffset, savedOffset / ch0.content.length, 1, 1);
  await hCold.flush();
  const recovered = hCold.verifyVisibleTextMatchesInterval();
  assert.deepEqual([recovered.startScalar, recovered.endScalar], [canonical.startScalar, canonical.endScalar]);
  assert.equal(recovered.text, canonical.text);
  assert.equal(hCold.exitProgress.committed?.chapterOffset, canonical.startScalar);
});

// ---------------------------------------------------------------------------
// Scenario 8: Late pre-layout measurement arrival (RED -> GREEN)
// ---------------------------------------------------------------------------
test('S8: late pre-layout measurement arrival (async loadAdjacent AND late completeReversePreparedTurn) cannot overwrite newer layout', async () => {
  const ch0 = makeLabeledChapter(0, 4, 48);
  const ch1 = makeLabeledChapter(1, 6, 48);
  const h = createRealSessionHarness({
    chapters: new Map([[0, ch0], [1, ch1]]),
    chapterOrder: [0, 1],
    pageTransition: 'simulation',
    viewportWidth: 390,
    viewportHeight: 360,
    fontSize: 18,
  });
  h.chapterWindow.setCurrent(ch1);
  let deliverStaleCh0!: (ch: ReadingSessionChapter) => void;
  h.setLoadAdjacentImpl((chIdx, ready) => {
    if (chIdx === 0) deliverStaleCh0 = ready;
    else ready(ch1);
  });

  h.pagination.measureAndPublishFirstPage(ch1, 0, 0, 1, 1);
  await h.flush();
  const oldSig = h.currentLayoutSignature();

  // Trigger preparation for previous chapter (ch0) under fontSize=18, stalled on loadAdjacent(0)
  h.pageTurn.enqueuePreparation('previous');
  assert.ok(deliverStaleCh0 !== undefined);

  // Now change fontSize -> 24 before stale loadAdjacent resolves
  const larger = stepReaderAppearanceMetric(
    stepReaderAppearanceMetric(h.renderState.chrome.appearanceSnapshot, 'fontSize', 1),
    'fontSize',
    1,
  );
  h.viewport.admitAppearanceSnapshot(larger);
  await h.flush();
  const newSig = h.currentLayoutSignature();
  assert.notEqual(newSig, oldSig);

  // Deliver stale ch0 now
  deliverStaleCh0(ch0);
  await h.flush();

  // Verify any prepared previous page has newSig, NEVER oldSig
  const prepPrevAfterAsync = h.pageTurn.prepared('previous');
  assert.ok(prepPrevAfterAsync !== undefined, 'fresh previous page must be prepared after reflow');
  assert.equal(prepPrevAfterAsync.key.layoutSignature, newSig);

  // Also test direct late completeReversePreparedTurn arrival carrying old layoutSignature:
  // It MUST NOT evict the already-fresh newSig neighbour or inject a stale held candidate!
  const stalePreparedPage = h.renderState.published.currentPage!;
  const staleCtx = new ReaderMaterializedChapterContext(
    ch0,
    readingChapterLayoutMap(ch0),
    ch0.contentVersion,
    [],
    undefined,
    0,
    0,
    0,
  );
  const staleKey: ReadingPaginationKey = {
    sourceId: 'local',
    bookId: 'book-a05',
    chapterIndex: 0,
    layoutSignature: oldSig,
    contentVersion: ch0.contentVersion,
  };
  h.pageTurn.completeReversePreparedTurn(
    stalePreparedPage,
    staleCtx,
    staleKey,
    1,
    0,
    h.renderState.published.preparationGeneration,
    1,
    1,
  );
  const heldAfterLateCallback = h.pageTurn.prepared('previous');
  assert.ok(
    heldAfterLateCallback !== undefined && heldAfterLateCallback.key.layoutSignature === newSig,
    `late completeReversePreparedTurn with stale layoutSignature ${oldSig} must not evict fresh ${newSig} neighbour`,
  );
});

// ---------------------------------------------------------------------------
// Scenario 9: Auto-page & TTS interruption/takeover
// ---------------------------------------------------------------------------
test('S9: auto-page turn interruption rolls back cleanly, and TTS follow takeover/invalidation blocks stale position commit', async () => {
  const ch0 = makeLabeledChapter(0, 8, 48);
  const h = createRealSessionHarness({
    chapters: new Map([[0, ch0]]),
    chapterOrder: [0],
    pageTransition: 'simulation',
    viewportWidth: 390,
    viewportHeight: 360,
  });
  h.chapterWindow.setCurrent(ch0);
  h.pagination.measureAndPublishFirstPage(ch0, 0, 0, 1, 1);
  await h.flush();
  const p0 = h.verifyVisibleTextMatchesInterval();

  // Start auto-page and complete 1 auto turn
  h.autoPage.start();
  await h.completeNativeSimulationTurn('next', 'autoTimer');
  const p1 = h.verifyVisibleTextMatchesInterval();
  assert.ok(p1.startScalar > p0.startScalar);

  // Start second auto-page turn, then interrupt via manual pause BEFORE commit endpoint!
  const outcome2 = h.pageTurn.perform('next', 'autoTimer', h.autoPage.snapshot().generation);
  assert.equal(outcome2.kind, 'started');
  const autoGen2 = h.nativeMock.calls.startProgrammatic.at(-1)!.generation;
  h.autoPage.pause('touch');
  // Emit rollback complete from native
  h.nativeMock.emit(BOOK_TURN_EVENT_ROLLBACK_COMPLETE, autoGen2, 0);
  await h.flush();
  const afterInterrupt = h.verifyVisibleTextMatchesInterval();
  assert.deepEqual([afterInterrupt.startScalar, afterInterrupt.endScalar], [p1.startScalar, p1.endScalar]);
  assert.equal(h.exitProgress.committed?.chapterOffset, p1.startScalar);

  // Complete chapter index by walking remaining pages once so physicalPagination.index is populated, then return to p1
  h.autoPage.stop('manual');
  while (h.renderState.published.currentPage!.endScalar < ch0.content.length) {
    await h.completeNativeSimulationTurn('next');
  }
  const key0 = h.pageGeometry.chapterKey(h.renderState, h.route as never, ReaderWindowCoordinator.metrics() as never, 0, ch0.contentVersion);
  assert.equal(h.renderState.published.physicalPagination.index.has(key0), true);
  while (h.renderState.published.currentPage!.startScalar > p1.startScalar) {
    await h.completeNativeSimulationTurn('previous');
  }
  const backAtP1 = h.verifyVisibleTextMatchesInterval();
  assert.deepEqual([backAtP1.startScalar, backAtP1.endScalar], [p1.startScalar, p1.endScalar]);
  const ttsTargetOffset = ch0.content.length - 12;

  // TTS follow takeover: request jump to tail anchor via TTS follow, then invalidate before measurement finishes!
  h.renderState.session.ttsState = {
    ...h.renderState.session.ttsState,
    status: 'playing',
    sessionGeneration: 1,
    positionGeneration: 1,
    utteranceGeneration: 1,
    chapterIndex: 0,
    charStart: ttsTargetOffset,
    charEnd: ch0.content.length,
    chapterKey: '0',
    contentVersion: ch0.contentVersion,
  };
  const scope = { sourceId: 'local', bookId: 'book-a05', lifecycleToken: 1 };
  h.ttsFollow.offer(scope, h.renderState.session.ttsState);
  const target = h.ttsFollow.pending()!;
  h.renderState.published.activeTtsFollowLease = target;

  const curIdx = h.renderState.published.physicalPagination.index.findContainingPage(key0, p1.startScalar);
  const destIdx = h.renderState.published.physicalPagination.index.findContainingPage(key0, target.scalar);
  const plan = planReaderTtsFollowPage(target, p1.startScalar, curIdx, destIdx, () => undefined);
  assert.ok(plan.action === 'position' || plan.action === 'prepare' || plan.action === 'turn');

  // Force a multi-frame TTS position measurement, then interrupt TTS mid-measurement
  a05Harness.onMeasureParagraph = () => { a05Harness.nowMs += 7; };
  h.pagination.measureAndPublishFirstPage(
    ch0,
    ttsTargetOffset,
    0,
    1,
    1,
    () => h.renderState.isTtsFollowCurrent(target),
  );
  // Interrupt TTS follow!
  h.ttsFollow.invalidate(scope, h.renderState.session.ttsState);
  h.renderState.published.activeTtsFollowLease = undefined;
  h.pagination.retireStalePlaybackMeasurement();
  a05Harness.onMeasureParagraph = undefined;
  await h.flush();

  // Page and committed progress must remain at p1!
  const afterTtsInterrupt = h.verifyVisibleTextMatchesInterval();
  assert.deepEqual([afterTtsInterrupt.startScalar, afterTtsInterrupt.endScalar], [p1.startScalar, p1.endScalar]);
  assert.equal(h.exitProgress.committed?.chapterOffset, p1.startScalar);
});

// ---------------------------------------------------------------------------
// Scenario 10: Turn cancel (must NOT commit wrong progress)
// ---------------------------------------------------------------------------
test('S10: cancelling a slide or simulation page turn must NOT commit destination progress and must keep origin [start, end]', async () => {
  const ch0 = makeLabeledChapter(0, 8, 48);

  // A) Slide gesture drag & rollback cancel
  const hSlide = createRealSessionHarness({
    chapters: new Map([[0, ch0]]),
    chapterOrder: [0],
    pageTransition: 'slide',
    viewportWidth: 390,
    viewportHeight: 360,
  });
  hSlide.chapterWindow.setCurrent(ch0);
  hSlide.pagination.measureAndPublishFirstPage(ch0, 0, 0, 1, 1);
  await hSlide.flush();
  const originSlide = hSlide.verifyVisibleTextMatchesInterval();
  hSlide.persistCalls.length = 0;

  // Simulate drag next then cancel rollback
  hSlide.pageTurn.gestureChanged({
    active: true,
    owner: 'horizontalPage',
    phase: 'dragging',
    direction: 'next',
    startLocalX: 350,
    startLocalY: 200,
    currentLocalX: 290,
    currentLocalY: 200,
    currentOffsetX: -60,
    velocityX: -10,
    velocityY: 0,
    eventTimeMs: a05Harness.nowMs,
    bookmarkOffsetY: 0,
    bookmarkPreviewChanged: false,
    settleTarget: undefined,
  } as never);
  assert.ok(hSlide.renderState.pageTurn.pageTurnOffsetX < 0);

  hSlide.pageTurn.gestureChanged({
    active: false,
    owner: 'horizontalPage',
    phase: 'settling',
    direction: 'next',
    startLocalX: 350,
    startLocalY: 200,
    currentLocalX: 340,
    currentLocalY: 200,
    currentOffsetX: -10,
    velocityX: 0,
    velocityY: 0,
    eventTimeMs: a05Harness.nowMs + 50,
    bookmarkOffsetY: 0,
    bookmarkPreviewChanged: false,
    settleTarget: 'rollback',
  } as never);
  a05Harness.nowMs += 400;
  await hSlide.flush();
  assert.equal(hSlide.renderState.pageTurn.pageTurnSettlementActive, false);
  assert.equal(hSlide.renderState.pageTurn.pageTurnOffsetX, 0);
  assert.deepEqual(hSlide.persistCalls, [], 'cancelled slide drag must write 0 progress commits');
  const afterSlideCancel = hSlide.verifyVisibleTextMatchesInterval();
  assert.deepEqual([afterSlideCancel.startScalar, afterSlideCancel.endScalar], [originSlide.startScalar, originSlide.endScalar]);

  // B) Simulation mid-flight uncommitted turn cancelled via rollbackUncommittedBookTurnSettlement
  const hSim = createRealSessionHarness({
    chapters: new Map([[0, ch0]]),
    chapterOrder: [0],
    pageTransition: 'simulation',
    viewportWidth: 390,
    viewportHeight: 360,
  });
  hSim.chapterWindow.setCurrent(ch0);
  hSim.pagination.measureAndPublishFirstPage(ch0, 0, 0, 1, 1);
  await hSim.flush();
  const originSim = hSim.verifyVisibleTextMatchesInterval();
  hSim.persistCalls.length = 0;

  assert.equal(hSim.pageTurn.perform('next', 'manual').kind, 'started');
  const gen = hSim.nativeMock.calls.startProgrammatic.at(-1)!.generation;
  assert.equal(hSim.pageTurn.rollbackUncommittedBookTurnSettlement(), true);
  hSim.nativeMock.emit(BOOK_TURN_EVENT_ROLLBACK_COMPLETE, gen, 0);
  await hSim.flush();
  assert.deepEqual(hSim.persistCalls, [], 'cancelled simulation turn must write 0 progress commits');
  const afterSimCancel = hSim.verifyVisibleTextMatchesInterval();
  assert.deepEqual([afterSimCancel.startScalar, afterSimCancel.endScalar], [originSim.startScalar, originSim.endScalar]);
});

// ---------------------------------------------------------------------------
// Scenario 11: Preservation of the 6 existing failure guards
// ---------------------------------------------------------------------------
test('S11: all 6 existing failure guards remain intact (unicode probe, title metrics, layout deadline, window/batch bounds, observation integrity, preemption/reverse recovery)', async (t) => {
  const ch0 = makeLabeledChapter(0, 6, 48);

  // Guard 1: Unicode probe failure
  const h1 = createRealSessionHarness({ chapters: new Map([[0, ch0]]), chapterOrder: [0] });
  h1.chapterWindow.setCurrent(ch0);
  a05Harness.unicodeCount = 2; // unsupported multi-line probe
  h1.pagination.measureAndPublishFirstPage(ch0, 0, 0, 1, 1);
  assert.equal(h1.failures.at(-1)?.message, 'PAGINATION_INDEX_UNIT_UNSUPPORTED');
  a05Harness.unicodeCount = 1;

  // Guard 2: Title metrics unavailable after limit
  const h2 = createRealSessionHarness({ chapters: new Map([[0, ch0]]), chapterOrder: [0] });
  h2.chapterWindow.setCurrent(ch0);
  a05Harness.titleCount = 0;
  h2.pagination.measureAndPublishFirstPage(ch0, 0, 0, 1, 1);
  await h2.flush(16);
  assert.equal(h2.failures.at(-1)?.message, 'PAGINATION_CHAPTER_TITLE_METRICS_UNAVAILABLE');
  a05Harness.titleCount = 1;

  // Guard 3: Layout deadline timeout (PAGINATION_LAYOUT_METRICS_UNAVAILABLE)
  t.mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const h3 = createRealSessionHarness({ chapters: new Map([[0, ch0]]), chapterOrder: [0] });
    h3.chapterWindow.setCurrent(ch0);
    a05Harness.onPackForward = () => 'waiting';
    h3.pagination.measureAndPublishFirstPage(ch0, 0, 0, 1, 1);
    t.mock.timers.tick(6000);
    assert.equal(h3.failures.at(-1)?.message, 'PAGINATION_LAYOUT_METRICS_UNAVAILABLE');
    a05Harness.onPackForward = undefined;
  } finally {
    t.mock.timers.reset();
  }

  // Guard 4: Non-advancing window expansion / empty chapter batch guard
  const partialCh0: ReadingSessionChapter = {
    ...ch0,
    content: ch0.content.slice(150),
    documentRange: { startScalar: 150, endScalar: ch0.content.length, totalScalars: ch0.content.length },
  };
  const h4 = createRealSessionHarness({
    chapters: new Map([[0, partialCh0]]), // loadParagraphWindow returns same [150..end) -> did not advance
    chapterOrder: [0],
  });
  h4.chapterWindow.setCurrent(partialCh0);
  h4.pagination.measureAndPublishFirstPage(partialCh0, 200, 0.5, 1, 1);
  await h4.flush();
  assert.equal(h4.failures.at(-1)?.message, 'PAGINATION_PARAGRAPH_WINDOW_DID_NOT_ADVANCE');

  // Guard 5: Observation integrity guard (PAGINATION_PAGE_OBSERVATION_CHANGED & non-adjacent reverse)
  const h5 = createRealSessionHarness({ chapters: new Map([[0, ch0]]), chapterOrder: [0] });
  const key5: ReadingPaginationKey = {
    sourceId: 'local',
    bookId: 'book-a05',
    chapterIndex: 0,
    layoutSignature: h5.currentLayoutSignature(),
    contentVersion: ch0.contentVersion,
  };
  const pageStub = { startScalar: 0, endScalar: 100, paginationKey: undefined, paginationObservation: undefined };
  h5.pagination.physicalPagination.observe(pageStub, {
    key: key5,
    requestedAnchor: 0,
    chapterStartRequest: 0,
    draft: undefined,
    previousChapterMeasurement: false,
    lastVisibleScalar: ch0.content.length - 1,
    contentScalarLength: ch0.content.length,
    partialDocument: false,
  });
  assert.throws(() => {
    h5.pagination.physicalPagination.observe({ ...pageStub, endScalar: 90 }, {
      key: key5,
      requestedAnchor: 0,
      chapterStartRequest: 0,
      draft: undefined,
      previousChapterMeasurement: false,
      lastVisibleScalar: ch0.content.length - 1,
      contentScalarLength: ch0.content.length,
      partialDocument: false,
    });
  }, /PAGINATION_PAGE_OBSERVATION_CHANGED/);

  // Guard 6: Reverse loadAdjacent failure bumps measurementGeneration, clears busy, and preserves visible resources
  const ch1 = makeLabeledChapter(1, 4, 48);
  const h6 = createRealSessionHarness({ chapters: new Map([[0, ch0], [1, ch1]]), chapterOrder: [0, 1] });
  h6.chapterWindow.setCurrent(ch1);
  h6.pagination.measureAndPublishFirstPage(ch1, 0, 0, 1, 1);
  await h6.flush();
  const visKeys = new Set(
    h6.renderState.pageTurn.visibleFragments.map((f: { nativeParagraph?: { key: string } }) => f.nativeParagraph?.key).filter(Boolean),
  );
  assert.ok(visKeys.size > 0);
  h6.setLoadAdjacentImpl((_idx, _ready, fail) => fail(new Error('offline')));
  const genBefore = h6.pagination.measurementGeneration();
  h6.pagination.discoverPreviousChapterLastPage(0, 1, 0, true);
  assert.ok(h6.pagination.measurementGeneration() > genBefore);
  assert.equal(h6.renderState.published.paginationWork.busy, false);
  for (const k of visKeys) {
    assert.ok(h6.pagination.nativeParagraphResources.get(k as string));
  }
});

async function startTurnWithPreviousChapterLoading() {
  const previous = makeLabeledChapter(0, 4, 48);
  const current = makeLabeledChapter(1, 8, 48);
  const h = createRealSessionHarness({
    chapters: new Map([[0, previous], [1, current]]), chapterOrder: [0, 1],
    pageTransition: 'simulation', viewportWidth: 390, viewportHeight: 360,
  });
  h.chapterWindow.setCurrent(current);
  let deliver!: (chapter: ReadingSessionChapter) => void;
  h.setLoadAdjacentImpl((index, ready) => {
    assert.equal(index, 0);
    deliver = ready;
  });
  h.pagination.measureAndPublishFirstPage(current, 0, 0, 1, 1);
  await h.flush();
  assert.ok(deliver);
  const next = h.pageTurn.prepared('next');
  assert.ok(next);
  h.persistCalls.length = 0;
  assert.equal(h.pageTurn.canStart('next'), true);
  assert.equal(h.pageTurn.start('next', next).kind, 'started');
  const generation = h.nativeMock.calls.startProgrammatic.at(-1)!.generation;
  return { h, generation, deliver: () => deliver(previous) };
}

test('rollback resumes an in-flight previous chapter once and releases pagination for the next turn', async () => {
  const { h, generation, deliver } = await startTurnWithPreviousChapterLoading();
  deliver();
  assert.equal(h.pagination.measurementCoordinator.hasDeferredWork(), true);
  assert.equal(h.renderState.published.paginationWork.busy, true);
  assert.equal(h.pageTurn.prepared('previous'), undefined);
  assert.equal(h.pageTurn.rollbackUncommittedBookTurnSettlement(), true);
  h.nativeMock.emit(BOOK_TURN_EVENT_ROLLBACK_COMPLETE, generation);
  await h.flush();
  assert.equal(h.renderState.pageTurn.pageTurnSettlementActive, false);
  assert.equal(h.renderState.published.paginationWork.busy, false);
  assert.equal(h.pagination.measurementCoordinator.hasDeferredWork(), false);
  assert.equal(h.pageTurn.prepared('previous')?.key.chapterIndex, 0);
  assert.deepEqual(h.persistCalls, []);
  const epoch = h.renderState.pageTurn.measurementEpoch;
  h.pageTurn.resumeDeferred();
  await h.flush();
  assert.equal(h.renderState.pageTurn.measurementEpoch, epoch);
  assert.deepEqual(h.failures, []);
});

test('promotion retires the old origin measurement before preparing the new neighbours', async () => {
  const { h, generation, deliver } = await startTurnWithPreviousChapterLoading();
  deliver();
  assert.equal(h.pagination.measurementCoordinator.hasDeferredWork(), true);
  h.nativeMock.emit(BOOK_TURN_EVENT_VISUAL_COMMIT_ENDPOINT, generation);
  await h.flush();
  assert.ok(h.verifyVisibleTextMatchesInterval().startScalar > 0);
  assert.equal(h.renderState.published.paginationWork.busy, false);
  assert.equal(h.pagination.measurementCoordinator.hasDeferredWork(), false);

  const published = h.renderState.published;
  const origin = published.currentPage!;
  const prepared: number[] = [];
  h.pagination.prepareAdjacentTarget(new ReaderPageTurnTarget(1, origin.endScalar), 'next',
    new ReaderPageTurnPreparation('next', published.materializedContext()!, 1, origin.startScalar, published.preparationGeneration),
    h.route.chapterSelectionToken(), published.lifecycleGeneration,
    page => { prepared.push(page.originPageStartScalar); }, assert.fail);
  assert.equal(h.pagination.measurementCoordinator.hasDeferredWork(), true);
  assert.deepEqual(prepared, []);
  h.nativeMock.emit(BOOK_TURN_EVENT_SLOTS_COMMITTED, generation);
  await h.flush();
  h.nativeMock.setCompletedTerminalGen(generation);
  h.nativeMock.emit(BOOK_TURN_EVENT_TERMINAL_RELEASED, generation);
  await h.flush();
  assert.equal(h.renderState.pageTurn.pageTurnSettlementActive, false);
  assert.deepEqual(prepared, [origin.startScalar]);
  assert.equal(h.pagination.measurementCoordinator.hasDeferredWork(), false);
  assert.equal(h.pageTurn.prepared('previous')?.page.startScalar, 0);
  assert.equal(h.pageTurn.prepared('previous')?.key.chapterIndex, 1);
  assert.ok(h.pageTurn.prepared('next'));
  assert.equal(h.renderState.published.paginationWork.busy, false);
  assert.equal(h.persistCalls.length, 1);
  assert.deepEqual(h.failures, []);
});

test('background rollback leaves the measurement pending until foreground mount', async () => {
  const { h, deliver } = await startTurnWithPreviousChapterLoading();
  deliver();
  const epoch = h.renderState.pageTurn.measurementEpoch;
  h.setForeground(false);
  h.pageTurn.suspendBookTurnSurface();
  await h.flush();
  assert.equal(h.renderState.pageTurn.measurementEpoch, epoch);
  assert.equal(h.pagination.measurementCoordinator.hasDeferredWork(), true);
  h.setForeground(true);
  h.pageTurn.mount();
  await h.flush();
  assert.equal(h.pageTurn.prepared('previous')?.key.chapterIndex, 0);
  assert.equal(h.renderState.published.paginationWork.busy, false);
  assert.equal(h.pagination.measurementCoordinator.hasDeferredWork(), false);
});

test('deferred exit discards a late chapter load without reviving the outgoing page', async () => {
  const { h, generation, deliver } = await startTurnWithPreviousChapterLoading();
  h.pageTurn.deferExit(true);
  const epoch = h.renderState.pageTurn.measurementEpoch;
  assert.equal(h.pageTurn.rollbackUncommittedBookTurnSettlement(), true);
  h.nativeMock.emit(BOOK_TURN_EVENT_ROLLBACK_COMPLETE, generation);
  assert.equal(h.renderState.published.exiting, true);
  deliver();
  await h.flush();
  assert.equal(h.renderState.pageTurn.measurementEpoch, epoch);
  assert.equal(h.renderState.published.paginationWork.busy, false);
  assert.equal(h.pageTurn.prepared('previous'), undefined);
  assert.deepEqual(h.persistCalls, []);
});

test('handoff retires deferred neighbours so a late native callback cannot restart measurement', async () => {
  const { h, generation, deliver } = await startTurnWithPreviousChapterLoading();
  deliver();
  assert.equal(h.pagination.measurementCoordinator.hasDeferredWork(), true);
  const epoch = h.renderState.pageTurn.measurementEpoch;
  h.pageTurn.releaseRecoveryInput();
  assert.equal(h.renderState.published.paginationWork.busy, false);
  h.nativeMock.emit(BOOK_TURN_EVENT_ROLLBACK_COMPLETE, generation);
  h.pageTurn.resumeDeferred();
  await h.flush();
  assert.equal(h.pagination.measurementCoordinator.hasDeferredWork(), false);
  assert.equal(h.renderState.pageTurn.measurementEpoch, epoch);
  assert.equal(h.pageTurn.prepared('previous'), undefined);
});

test('a pending layout change supersedes measurement before rollback can publish the old font', async () => {
  const { h, generation, deliver } = await startTurnWithPreviousChapterLoading();
  deliver();
  const larger = stepReaderAppearanceMetric(h.renderState.chrome.appearanceSnapshot, 'fontSize', 1);
  h.viewport.admitAppearanceSnapshot(larger);
  h.setLoadAdjacentImpl(undefined);
  const fonts = new Set<number>();
  a05Harness.onMeasureParagraph = (_text, _width, fontSize) => { fonts.add(fontSize); };
  assert.equal(h.pageTurn.rollbackUncommittedBookTurnSettlement(), true);
  h.nativeMock.emit(BOOK_TURN_EVENT_ROLLBACK_COMPLETE, generation);
  await h.flush();
  assert.deepEqual([...fonts], [larger.fontSize]);
  assert.equal(h.pageTurn.prepared('previous')?.key.layoutSignature, h.currentLayoutSignature());
  assert.equal(h.renderState.published.paginationWork.busy, false);
  assert.equal(h.pagination.measurementCoordinator.hasDeferredWork(), false);
  assert.deepEqual(h.failures, []);
});

test('a retired selection or lifecycle cannot consume a deferred chapter measurement', async () => {
  for (const retired of ['selection', 'lifecycle']) {
    const { h, generation, deliver } = await startTurnWithPreviousChapterLoading();
    deliver();
    const epoch = h.renderState.pageTurn.measurementEpoch;
    if (retired === 'selection') h.route.advanceChapterSelectionToken();
    else h.renderState.published.lifecycleGeneration++;
    assert.equal(h.pageTurn.rollbackUncommittedBookTurnSettlement(), true);
    h.nativeMock.emit(BOOK_TURN_EVENT_ROLLBACK_COMPLETE, generation);
    await h.flush();
    assert.equal(h.renderState.pageTurn.measurementEpoch, epoch);
    assert.equal(h.pagination.measurementCoordinator.hasDeferredWork(), true);
    h.pagination.invalidateMeasurements();
    assert.equal(h.pagination.measurementCoordinator.hasDeferredWork(), false);
    assert.equal(h.renderState.published.paginationWork.busy, false);
    assert.equal(h.pageTurn.prepared('previous'), undefined);
    assert.deepEqual(h.persistCalls, []);
  }
});

class A05CountingChapterWindow extends ReadingChapterWindow {
  getCalls = 0;

  get(chapterIndex: number): ReadingSessionChapter | undefined {
    this.getCalls += 1;
    return super.get(chapterIndex);
  }
}

function createA05DeferredChapterLoads() {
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

function retireA05ReadingState(
  h: ReturnType<typeof createRealSessionHarness>,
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

async function publishReverseFirstPageWithoutPreparation(
  ch0: ReadingSessionChapter,
  ch1: ReadingSessionChapter,
  window: A05CountingChapterWindow,
) {
  const h = createRealSessionHarness({
    chapters: new Map([[0, ch0], [1, ch1]]),
    chapterOrder: [0, 1],
    chapterWindow: window,
    realChapterSession: true,
    pageTransition: 'none',
    viewportWidth: 390,
    viewportHeight: 360,
  });
  h.chapterWindow.setCurrent(ch1);
  h.setForeground(false);
  window.getCalls = 0;
  h.pagination.measureAndPublishFirstPage(ch1, 0, 0, 1, 1);
  await h.flush();
  assert.deepEqual(h.chapterLoadCalls, [], 'suppressed first page publish must not call gateway loadChapter');
  assert.equal(window.getCalls, 0, 'suppressed first page publish must not query the chapter window');
  assert.deepEqual(window.retainedChapterIndexes(), [1], 'suppressed first page publish must not cache the previous chapter');
  assert.equal(h.pageTurn.prepared('previous'), undefined, 'suppressed first page publish must not prepare the previous chapter');
  assert.equal(h.renderState.published.paginationWork.previousChapterMeasurement, undefined);
  assert.equal(h.renderState.published.paginationWork.pendingAdjacentJob, undefined);
  return h;
}

test('U01 a05 adjacent and reverse preparation use real chapter session for one cache lookup: hot hits make zero gateway calls, cold loads query once and measure once', async () => {
  const ch0 = makeLabeledChapter(0, 3, 54);
  const ch1 = makeLabeledChapter(1, 2, 54);
  const ch2 = makeLabeledChapter(2, 2, 54);

  {
    const window = new A05CountingChapterWindow();
    const h = createRealSessionHarness({
      chapters: new Map([[0, ch0], [1, ch1], [2, ch2]]),
      chapterOrder: [0, 1, 2],
      chapterWindow: window,
      realChapterSession: true,
      pageTransition: 'none',
      viewportWidth: 390,
      viewportHeight: 360,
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
      h.route.chapterSelectionToken(),
      h.renderState.published.lifecycleGeneration,
      (p) => { prepared.push(p); },
      (e) => { errors.push(e); },
    );
    assert.equal(window.getCalls, 1);
    assert.deepEqual(h.chapterLoadCalls, []);
    await h.flush();
    assert.equal(prepared.length, 1);
    assert.equal(errors.length, 0);
    assert.equal(window.getCalls, 1);
    assert.deepEqual(h.chapterLoadCalls, []);
  }

  {
    const window = new A05CountingChapterWindow();
    const h = createRealSessionHarness({
      chapters: new Map([[0, ch0], [1, ch1], [2, ch2]]),
      chapterOrder: [0, 1, 2],
      chapterWindow: window,
      realChapterSession: true,
      pageTransition: 'none',
      viewportWidth: 390,
      viewportHeight: 360,
    });
    h.chapterWindow.setCurrent(ch1);
    const loads = createA05DeferredChapterLoads();
    h.setChapterLoadImpl(loads.impl);
    window.getCalls = 0;
    const prepared: PreparedReaderPageTurnType[] = [];
    const errors: Error[] = [];
    h.pagination.prepareAdjacentTarget(
      new ReaderPageTurnTarget(2, 0),
      'next',
      { originChapterIndex: 1, originPageStartScalar: 0, generation: 1 } as never,
      h.route.chapterSelectionToken(),
      h.renderState.published.lifecycleGeneration,
      (p) => { prepared.push(p); },
      (e) => { errors.push(e); },
    );
    assert.equal(window.getCalls, 1);
    assert.equal(loads.calls.length, 1);
    assert.deepEqual(h.chapterLoadCalls, [{ bookId: 'book-a05', chapterIndex: 2 }]);
    assert.equal(prepared.length, 0);
    loads.calls[0].resolve(ch2);
    await h.flush();
    assert.equal(prepared.length, 1);
    assert.equal(errors.length, 0);
    assert.equal(window.getCalls, 1);
    assert.equal(loads.calls.length, 1);
    assert.deepEqual(h.chapterLoadCalls, [{ bookId: 'book-a05', chapterIndex: 2 }]);
  }

  {
    const window = new A05CountingChapterWindow();
    const h = await publishReverseFirstPageWithoutPreparation(ch0, ch1, window);
    assert.equal(h.chapterWindow.admitNeighbour(ch0), true);
    h.setChapterLoadImpl(() => { throw new Error('hot reverse hit must not call gateway loadChapter'); });
    h.setForeground(true);
    h.pageTurn.mount();
    assert.equal(window.getCalls, 1);
    assert.deepEqual(h.chapterLoadCalls, []);
    const hotPrevious = h.pageTurn.prepared('previous');
    assert.equal(hotPrevious?.key.chapterIndex, 0, 'the hot reverse preparation completes synchronously');
    assert.equal(h.renderState.published.paginationWork.pendingAdjacentJob, undefined);
    assert.equal(h.renderState.published.paginationWork.previousChapterMeasurement, undefined);
    await h.flush();
    assert.equal(h.pageTurn.prepared('previous'), hotPrevious);
    assert.equal(h.pageTurn.prepared('previous')?.key.chapterIndex, 0);
    assert.equal(window.getCalls, 1);
    assert.deepEqual(h.chapterLoadCalls, []);
    assert.equal(h.getReverseFailureCount(), 0);
  }

  {
    const window = new A05CountingChapterWindow();
    const h = await publishReverseFirstPageWithoutPreparation(ch0, ch1, window);
    const loads = createA05DeferredChapterLoads();
    h.setChapterLoadImpl(loads.impl);
    h.setForeground(true);
    h.pageTurn.mount();
    assert.equal(window.getCalls, 1);
    assert.equal(loads.calls.length, 1);
    assert.deepEqual(h.chapterLoadCalls, [{ bookId: 'book-a05', chapterIndex: 0 }]);
    assert.ok(h.renderState.published.paginationWork.previousChapterMeasurement, 'restored preparation must start');
    assert.equal(h.pageTurn.prepared('previous'), undefined);
    loads.calls[0].resolve(ch0);
    await h.flush();
    assert.equal(h.pageTurn.prepared('previous')?.key.chapterIndex, 0);
    assert.equal(window.getCalls, 1);
    assert.equal(loads.calls.length, 1);
    assert.deepEqual(h.chapterLoadCalls, [{ bookId: 'book-a05', chapterIndex: 0 }]);
    assert.equal(h.getReverseFailureCount(), 0);
    assert.ok(window.retainedChapterIndexes().includes(0));
  }
});

test('U01 a05 cold load late success and failure after book switch, selection switch, or exit/reopen preserve the new task and allow current retry', async () => {
  const ch0 = makeLabeledChapter(0, 3, 54);
  const ch1 = makeLabeledChapter(1, 2, 54);
  const ch2 = makeLabeledChapter(2, 2, 54);

  for (const mode of ['book', 'selection', 'reopen'] as const) {
    for (const late of ['resolve', 'reject'] as const) {
      const window = new A05CountingChapterWindow();
      const h = createRealSessionHarness({
        chapters: new Map([[0, ch0], [1, ch1], [2, ch2]]),
        chapterOrder: [0, 1, 2],
        chapterWindow: window,
        realChapterSession: true,
        pageTransition: 'none',
        viewportWidth: 390,
        viewportHeight: 360,
      });
      h.chapterWindow.setCurrent(ch1);
      const loads = createA05DeferredChapterLoads();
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
        h.route.chapterSelectionToken(),
        h.renderState.published.lifecycleGeneration,
        (p) => { oldReady.push(p); },
        (e) => { oldErrors.push(e); },
      );
      assert.equal(loads.calls.length, 1);
      assert.equal(window.getCalls, 1);
      retireA05ReadingState(h, mode);
      h.pagination.prepareAdjacentTarget(
        new ReaderPageTurnTarget(2, 0),
        'next',
        { originChapterIndex: 1, originPageStartScalar: 0, generation: 2 } as never,
        h.route.chapterSelectionToken(),
        h.renderState.published.lifecycleGeneration,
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
      else loads.calls[0].reject(new Error(`stale-a05-${mode}-${late}`));
      await h.flush();
      assert.equal(oldReady.length, 0, `${mode}/${late}: stale success must not deliver`);
      assert.equal(oldErrors.length, 1, `${mode}/${late}: stale failure must not add an error`);
      assert.equal(newReady.length, 0, `${mode}/${late}: stale outcome must not complete the new task`);
      assert.equal(newErrors.length, 0);
      assert.equal(h.renderState.published.paginationWork.pendingAdjacentJob, pendingJob, `${mode}/${late}: stale outcome must not clear the new task`);
      assert.equal(window.getCalls, 2);
      assert.deepEqual(window.retainedChapterIndexes(), [1], `${mode}/${late}: stale outcome must not pollute the chapter window`);
      loads.calls[1].resolve(ch2);
      await h.flush();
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
    const window = new A05CountingChapterWindow();
    const h = createRealSessionHarness({
      chapters: new Map([[0, ch0], [1, ch1], [2, ch2]]),
      chapterOrder: [0, 1, 2],
      chapterWindow: window,
      realChapterSession: true,
      pageTransition: 'none',
      viewportWidth: 390,
      viewportHeight: 360,
    });
    h.chapterWindow.setCurrent(ch1);
    const loads = createA05DeferredChapterLoads();
    h.setChapterLoadImpl(loads.impl);
    const ready: PreparedReaderPageTurnType[] = [];
    const errors: Error[] = [];
    window.getCalls = 0;
    h.pagination.prepareAdjacentTarget(
      new ReaderPageTurnTarget(2, 0),
      'next',
      { originChapterIndex: 1, originPageStartScalar: 0, generation: 1 } as never,
      h.route.chapterSelectionToken(),
      h.renderState.published.lifecycleGeneration,
      (p) => { ready.push(p); },
      (e) => { errors.push(e); },
    );
    assert.equal(loads.calls.length, 1);
    loads.calls[0].reject(new Error('current-a05-failed'));
    await h.flush();
    assert.equal(errors.length, 1);
    assert.equal(errors[0].message, 'current-a05-failed');
    assert.equal(ready.length, 0);
    assert.equal(h.renderState.published.paginationWork.pendingAdjacentJob, undefined);
    assert.equal(h.renderState.published.paginationWork.busy, false);
    assert.deepEqual(window.retainedChapterIndexes(), [1]);
    h.pagination.prepareAdjacentTarget(
      new ReaderPageTurnTarget(2, 0),
      'next',
      { originChapterIndex: 1, originPageStartScalar: 0, generation: 2 } as never,
      h.route.chapterSelectionToken(),
      h.renderState.published.lifecycleGeneration,
      (p) => { ready.push(p); },
      (e) => { errors.push(e); },
    );
    assert.equal(loads.calls.length, 2);
    loads.calls[1].resolve(ch2);
    await h.flush();
    assert.equal(ready.length, 1);
    assert.equal(errors.length, 1);
    assert.equal(window.getCalls, 2);
    assert.ok(window.retainedChapterIndexes().includes(2));
  }

  for (const mode of ['book', 'selection', 'reopen'] as const) {
    for (const late of ['resolve', 'reject'] as const) {
      const window = new A05CountingChapterWindow();
      const h = await publishReverseFirstPageWithoutPreparation(ch0, ch1, window);
      const loads = createA05DeferredChapterLoads();
      h.setChapterLoadImpl(loads.impl);
      h.setForeground(true);
      h.pageTurn.mount();
      assert.equal(loads.calls.length, 1);
      assert.equal(window.getCalls, 1);
      assert.ok(h.renderState.published.paginationWork.previousChapterMeasurement, `${mode}/${late}: restored preparation must start`);
      retireA05ReadingState(h, mode);
      h.pagination.discoverPreviousChapterLastPage(0, 1, 0, true, h.renderState.published.materializedContext());
      assert.equal(loads.calls.length, 2);
      assert.equal(window.getCalls, 2);
      const pendingReverse = h.renderState.published.paginationWork.previousChapterMeasurement;
      assert.ok(pendingReverse, `${mode}/${late}: new reverse task must remain pending`);
      if (late === 'resolve') loads.calls[0].resolve(ch0);
      else loads.calls[0].reject(new Error(`stale-a05-reverse-${mode}-${late}`));
      await h.flush();
      assert.equal(h.pageTurn.prepared('previous'), undefined, `${mode}/${late}: stale reverse outcome must not prepare`);
      assert.equal(h.getReverseFailureCount(), 0, `${mode}/${late}: stale reverse failure must not recover`);
      assert.equal(h.renderState.published.paginationWork.previousChapterMeasurement, pendingReverse, `${mode}/${late}: stale outcome must not clear the new reverse task`);
      assert.equal(window.getCalls, 2);
      assert.deepEqual(window.retainedChapterIndexes(), [1], `${mode}/${late}: stale reverse outcome must not pollute the chapter window`);
      loads.calls[1].resolve(ch0);
      await h.flush();
      assert.equal(h.pageTurn.prepared('previous')?.key.chapterIndex, 0, `${mode}/${late}: current reverse result must prepare exactly once`);
      assert.equal(h.getReverseFailureCount(), 0);
      assert.equal(h.renderState.published.paginationWork.previousChapterMeasurement, undefined);
      assert.equal(window.getCalls, 2);
      assert.equal(loads.calls.length, 2);
      assert.ok(window.retainedChapterIndexes().includes(0), `${mode}/${late}: current reverse result must be admitted to the chapter window`);
    }
  }

  {
    const window = new A05CountingChapterWindow();
    const h = await publishReverseFirstPageWithoutPreparation(ch0, ch1, window);
    const loads = createA05DeferredChapterLoads();
    h.setChapterLoadImpl(loads.impl);
    h.setForeground(true);
    h.pageTurn.mount();
    assert.equal(loads.calls.length, 1);
    assert.equal(window.getCalls, 1);
    loads.calls[0].reject(new Error('current-a05-reverse-failed'));
    await h.flush();
    assert.equal(h.pageTurn.prepared('previous'), undefined);
    assert.equal(h.getReverseFailureCount(), 1);
    assert.equal(h.renderState.published.paginationWork.previousChapterMeasurement, undefined);
    assert.equal(h.renderState.published.paginationWork.busy, false);
    assert.deepEqual(window.retainedChapterIndexes(), [1]);
    h.pagination.discoverPreviousChapterLastPage(0, 1, 0, true, h.renderState.published.materializedContext());
    assert.equal(loads.calls.length, 2);
    loads.calls[1].resolve(ch0);
    await h.flush();
    assert.equal(h.pageTurn.prepared('previous')?.key.chapterIndex, 0);
    assert.equal(h.getReverseFailureCount(), 1);
    assert.equal(window.getCalls, 2);
    assert.ok(window.retainedChapterIndexes().includes(0));
  }
});

test('U01 a05 chapter session rejects cached chapter delivery for stale selection, lifecycle, or reader identity before window lookup', async () => {
  const ch1 = makeLabeledChapter(1, 2, 54);
  const ch2 = makeLabeledChapter(2, 2, 54);
  for (const stale of ['selection', 'lifecycle', 'identity'] as const) {
    const window = new A05CountingChapterWindow();
    const h = createRealSessionHarness({
      chapters: new Map([[1, ch1], [2, ch2]]),
      chapterOrder: [0, 1, 2],
      chapterWindow: window,
      realChapterSession: true,
      pageTransition: 'none',
      viewportWidth: 390,
      viewportHeight: 360,
    });
    h.chapterWindow.setCurrent(ch1);
    assert.equal(h.chapterWindow.admitNeighbour(ch2), true);
    const session = h.chapterSession;
    assert.ok(session, 'real chapter session must be wired');
    h.setChapterLoadImpl(() => { throw new Error(`stale a05 ${stale} must not call gateway loadChapter`); });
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

for (const scenario of ['no callback', 'reachEnd', 'scroll stop', 'scrollable body', 'window load failure',
  'catalog already failed', 'catalog fails while due'] as const) {
  test(`continuous automatic page turn preserves chapter order with ${scenario}`, async () => {
    const hasScrollableBody = scenario === 'scrollable body';
    const windowFails = scenario === 'window load failure';
    const catalogAlreadyFailed = scenario === 'catalog already failed';
    const catalogFailsWhileDue = scenario === 'catalog fails while due';
    const catalogUnavailable = catalogAlreadyFailed || catalogFailsWhileDue;
    const first = hasScrollableBody ? makeLabeledChapter(0, 30, 48) : makeChapter(0, '第一章短文。');
    if (windowFails) {
      first.documentRange = { startScalar: 0, endScalar: first.content.length, totalScalars: first.content.length * 2 };
    }
    let windowRequests = 0;
    const second = makeChapter(1, '第二章目标内容。');
    const timers = new Map<number, { callback: () => void; delay: number }>();
    let timerHandle = 0;
    const session = createRealSessionHarness({
      chapters: new Map([[0, first], [1, second]]),
      chapterOrder: catalogUnavailable ? [0] : [0, 1],
      navigationMode: 'continuous',
      pageTransition: 'none',
      viewportHeight: 780,
      completeContinuousWindow: async () => {
        windowRequests += 1;
        if (windowFails) throw Error('fixture could not load the rest of the current chapter');
      },
      autoPageClock: {
        schedule: (callback, delay) => {
          timers.set(++timerHandle, { callback, delay });
          return timerHandle;
        },
        cancel: (handle) => { timers.delete(handle); },
      },
    });
    const published = session.renderState.published;
    session.chapterWindow.setCurrent(first);
    session.pagination.measureAndPublishFirstPage(first, 0, 0, 1, 1);
    await session.flush();
    assert.ok(published.ready && session.renderState.continuousActive());
    assert.equal(published.currentChapter?.chapterIndex, 0);
    // Drive the same catalog phase and failure notification visible to the page-turn owner.
    if (catalogUnavailable) published.catalogPending = true;
    const failCatalog = () => {
      session.renderState.session.entryCatalogLoadFailed = true;
      session.autoPage.catalogLoadFailed();
      published.catalogPending = false;
    };
    if (catalogAlreadyFailed) failCatalog();
    const initialSelection = session.route.chapterSelectionToken();
    let atEnd = !hasScrollableBody;
    let scrollDistance = 0;
    session.pageChrome.bindContinuousScroller({
      isAtEnd: () => atEnd,
      currentOffset: () => ({ yOffset: scrollDistance }),
      scrollBy: (_x: number, y: number) => { scrollDistance += y; },
    } as never);
    const tick = async () => {
      const next = timers.entries().next().value;
      assert.ok(next, 'the active session has a timer');
      assert.equal(timers.size, 1);
      const [handle, { callback, delay }] = next;
      timers.delete(handle);
      a05Harness.nowMs += delay;
      callback();
      await session.flush();
    };
    try {
      session.autoPage.setSpeed(2);
      session.autoPage.start();
      session.autoPage.armPageTimer(true);
      await tick();
      assert.equal(published.currentChapter?.chapterIndex, 0);
      await tick();
      if (catalogUnavailable) {
        if (catalogFailsWhileDue) {
          assert.equal(session.autoPage.snapshot().awaitingPageCommit, true);
          failCatalog();
        }
        assert.equal(session.autoPage.snapshot().status, 'stopped');
        assert.equal(session.autoPage.snapshot().stopReason, 'catalogUnavailable');
        assert.equal(session.autoPage.snapshot().awaitingPageCommit, false);
        assert.equal(published.currentChapter?.chapterIndex, 0);
        assert.equal(session.route.chapterSelectionToken(), initialSelection);
        assert.equal(timers.size, 0);
        return;
      }
      if (windowFails) {
        assert.equal(windowRequests, 1);
        assert.equal(published.currentChapter?.chapterIndex, 0);
        assert.equal(session.route.chapterSelectionToken(), initialSelection);
        assert.equal(session.autoPage.snapshot().status, 'paused');
        assert.equal(session.autoPage.snapshot().awaitingPageCommit, false);
        assert.equal(timers.size, 0);
        return;
      }
      if (hasScrollableBody) {
        assert.ok(scrollDistance > 0, 'a chapter with remaining scroll space must scroll first');
        assert.equal(published.currentChapter?.chapterIndex, 0);
        assert.equal(session.route.chapterSelectionToken(), initialSelection);
        assert.equal(session.autoPage.snapshot().awaitingPageCommit, true);
        atEnd = true;
        // Preserve the observed movement while awaiting the expanded layout.
        session.pageChrome.onContinuousWindowExpanded();
        session.pageChrome.onContinuousReachEnd();
        session.pageChrome.onContinuousScrollStopped();
        await session.flush();
        assert.equal(session.autoPage.snapshot().awaitingPageCommit, true);
        assert.equal(timers.size, 0);
        session.pageChrome.onContinuousViewportLayout(session.renderState.pageTurn.continuousRenderRevision);
        await session.flush();
        assert.equal(session.autoPage.snapshot().remainingSeconds, 2);
        assert.equal(session.autoPage.snapshot().awaitingPageCommit, false);
      }
      const afterChapter = published.currentChapter;
      if (scenario === 'reachEnd' || scenario === 'scroll stop') session.pageChrome.onContinuousReachEnd();
      if (scenario === 'scroll stop') session.pageChrome.onContinuousScrollStopped();
      await session.flush();
      assert.equal(afterChapter?.chapterIndex, 1, 'the deadline must present the next chapter without waiting on a no-op scroll');
      assert.equal(published.currentChapter?.chapterIndex, 1);
      assert.equal(session.route.chapterSelectionToken(), initialSelection + 1);
      assert.equal(session.pageChrome.continuousRenderFrame().fragments.map((fragment) => fragment.text).join(''), second.content);
      if (!hasScrollableBody) assert.equal(scrollDistance, 0);
      assert.equal(session.autoPage.snapshot().remainingSeconds, 2);
      assert.equal(session.autoPage.snapshot().awaitingPageCommit, false);
      await tick();
      await tick();
      assert.equal(session.autoPage.snapshot().status, 'stopped');
      assert.equal(session.autoPage.snapshot().stopReason, 'bookEnd');
      assert.equal(session.route.chapterSelectionToken(), initialSelection + 1);
      assert.deepEqual(session.failures, []);
    } finally {
      session.autoPage.dispose();
    }
  });
}

for (const expandedBy of ['timer', 'background'] as const) {
  test(`continuous automatic page waits for expanded window geometry after ${expandedBy} hydration`, async () => {
    const full = makeLabeledChapter(0, 30, 48);
    const firstLine = full.content.split('\n')[0];
    const partial: ReadingSessionChapter = {
      ...full,
      content: firstLine,
      documentRange: { startScalar: 0, endScalar: firstLine.length, totalScalars: full.content.length },
    };
    const next = makeChapter(1, '目标章节。');
    const timers = new Map<number, { callback: () => void; delay: number }>();
    let sequence = 0;
    const load = Promise.withResolvers<ReadingSessionChapter>();
    const complete = (chapter: ReadingSessionChapter): Promise<void> => completeReadingEntryWindow(load.promise, chapter, () => true, {
      firstPagePersistence: () => undefined,
      boundaryMode: () => 'blankLineSeparated',
      admit: (expanded, ranges, map) => {
        assert.equal(h.pagination.admitExpandedEntryWindow(chapter, expanded, ranges, map), true);
        h.pageChrome.rebuildContinuousFragments(true);
        h.pageChrome.onContinuousWindowExpanded();
      },
    });
    const h: ReturnType<typeof createRealSessionHarness> = createRealSessionHarness({
      chapters: new Map([[0, full], [1, next]]),
      chapterOrder: [0, 1],
      navigationMode: 'continuous',
      pageTransition: 'none',
      viewportHeight: 780,
      autoPageClock: {
        schedule: (callback, delay) => {
          timers.set(++sequence, { callback, delay });
          return sequence;
        },
        cancel: handle => { timers.delete(handle); },
      },
      completeContinuousWindow: complete,
    });
    const published = h.renderState.published;
    h.chapterWindow.setCurrent(partial);
    h.pagination.measureAndPublishFirstPage(partial, 0, 0, 1, 1);
    await h.flush();
    assert.ok(published.ready && h.renderState.continuousActive());
    const oldRevision = h.renderState.pageTurn.continuousRenderRevision;
    const selection = h.route.chapterSelectionToken();
    let atEnd = true;
    let moves = 0;
    let visibleOffset = 0;
    h.pageChrome.bindContinuousScroller({
      isAtEnd: () => atEnd,
      scrollBy: () => { moves += 1; },
      currentOffset: () => ({ yOffset: visibleOffset }),
    } as never);
    const tick = async () => {
      const timer = timers.entries().next().value;
      assert.ok(timer);
      const [handle, { callback, delay }] = timer;
      timers.delete(handle);
      a05Harness.nowMs += delay;
      callback();
      await h.flush();
    };
    try {
      h.autoPage.setSpeed(2);
      h.autoPage.start();
      h.autoPage.armPageTimer(true);
      await tick();
      if (expandedBy === 'background') {
        load.resolve(full);
        await complete(partial);
      }
      await tick();
      assert.equal(h.autoPage.snapshot().awaitingPageCommit, true);
      if (expandedBy === 'timer') load.resolve(full);
      await h.flush();
      const newRevision = h.renderState.pageTurn.continuousRenderRevision;
      assert.ok(newRevision > oldRevision);
      assert.equal(published.currentChapter?.content, full.content);
      h.pageChrome.onContinuousViewportLayout(oldRevision);
      h.pageChrome.onContinuousScrollStopped();
      await h.flush();
      assert.equal(h.route.chapterSelectionToken(), selection);
      assert.equal(moves, 0);
      assert.equal(h.autoPage.snapshot().awaitingPageCommit, true);
      atEnd = false;
      h.pageChrome.onContinuousViewportLayout(newRevision);
      await h.flush();
      assert.equal(moves, 1, 'the newly laid out body must scroll before considering the next chapter');
      assert.equal(published.currentChapter?.chapterIndex, 0);
      assert.equal(h.route.chapterSelectionToken(), selection);
      h.pageChrome.onContinuousScrollStopped();
      await h.flush();
      assert.equal(h.autoPage.snapshot().awaitingPageCommit, true, 'a late stop before movement cannot acknowledge the new scroll');
      assert.equal(timers.size, 0);
      visibleOffset = 120;
      atEnd = true;
      h.pageChrome.onContinuousScrollStopped();
      await h.flush();
      await tick();
      await tick();
      assert.equal(published.currentChapter?.chapterIndex, 1);
      assert.equal(h.route.chapterSelectionToken(), selection + 1);
    } finally {
      h.autoPage.dispose();
    }
  });
}

test('continuous automatic scroll can finish progress across background expansion', async () => {
  const full = makeLabeledChapter(0, 30, 48);
  const prefix = full.content.split('\n\n').slice(0, 8).join('\n\n');
  const partial = { ...full, content: prefix,
    documentRange: { startScalar: 0, endScalar: prefix.length, totalScalars: full.content.length } };
  const timers = new Map<number, { callback: () => void; delay: number }>();
  let sequence = 0;
  const h = createRealSessionHarness({
    chapters: new Map([[0, full]]), chapterOrder: [0], navigationMode: 'continuous', pageTransition: 'none',
    autoPageClock: {
      schedule: (callback, delay) => { timers.set(++sequence, { callback, delay }); return sequence; },
      cancel: (handle) => { timers.delete(handle); },
    },
  });
  h.chapterWindow.setCurrent(partial);
  h.pagination.measureAndPublishFirstPage(partial, 0, 0, 1, 1);
  await h.flush();
  h.persistCalls.length = 0;
  const published = h.renderState.published;
  const selection = h.route.chapterSelectionToken();
  assert.ok(published.ready && h.renderState.continuousActive());
  let offset = 0;
  h.pageChrome.bindContinuousScroller({
    isAtEnd: () => false,
    currentOffset: () => ({ yOffset: offset }),
    scrollBy: (_x: number, y: number) => { offset += y; },
  } as never);
  const oldWrite = Promise.withResolvers<unknown>();
  h.setPersistImpl(() => oldWrite.promise);
  try {
    h.autoPage.setSpeed(2);
    h.autoPage.start();
    h.autoPage.armPageTimer(true);
    for (let i = 0; i < 2; i += 1) {
      const scheduled = timers.entries().next().value;
      assert.ok(scheduled);
      const [handle, { callback, delay }] = scheduled;
      timers.delete(handle);
      a05Harness.nowMs += delay;
      callback();
    }
    assert.ok(offset > 0);
    h.pageChrome.onContinuousVisibleRangeChanged(1, 4, 0);
    h.pageChrome.onContinuousScrollStopped();
    assert.equal(h.persistCalls.length, 1);
    const captured = h.persistCalls[0];
    assert.ok(captured.chapterOffset > 0);
    await completeReadingEntryWindow(Promise.resolve(full), partial, () => true, {
      firstPagePersistence: () => undefined,
      boundaryMode: () => 'blankLineSeparated',
      admit: (expanded, ranges, map) => {
        assert.ok(h.pagination.admitExpandedEntryWindow(partial, expanded, ranges, map));
        h.pageChrome.rebuildContinuousFragments(true);
        h.pageChrome.onContinuousWindowExpanded();
      },
    });
    assert.equal(published.currentChapter?.content, full.content);
    h.pageChrome.onContinuousViewportLayout(h.renderState.pageTurn.continuousRenderRevision);
    assert.equal(h.persistCalls.length, 1, 'a second writer must not run while the original is in flight');
    h.setPersistImpl(undefined);
    oldWrite.resolve({ ...captured, bookId: 'book-a05', bodyVersion: 'body-v1',
      processingVersion: 'proc-v1', updatedAt: a05Harness.nowMs, locationRevision: 'old-window' });
    await h.flush();
    assert.equal(h.route.chapterSelectionToken(), selection);
    assert.equal(published.currentChapter?.chapterIndex, 0);
    assert.equal(h.exitProgress.committed?.chapterOffset, captured.chapterOffset);
    assert.equal(h.persistCalls.length, 2, 'the existing drain admits one fresh observation for the expanded chapter');
    assert.equal(h.autoPage.snapshot().awaitingPageCommit, false);
    assert.equal(h.autoPage.snapshot().remainingSeconds, 2);
    assert.equal(timers.size, 1);
  } finally {
    oldWrite.resolve(undefined);
    h.autoPage.dispose();
  }
});

// ---------------------------------------------------------------------------
// R6 Gate 1.4: drag-pause resume + manual zero-displacement boundary advance
// ---------------------------------------------------------------------------
for (const scenario of ['direct', 'drag', 'drag stop'] as const) {
  test(`R6-1.4 continuous automatic scroll pause and resume (${scenario}) restores active timer`, async () => {
    const ch0 = makeLabeledChapter(0, 24, 48);
    const ch1 = makeLabeledChapter(1, 2, 48);
    const timers = new Map<number, { callback: () => void; delay: number }>();
    let timerId = 0;
    let offset = 0;
    const h = createRealSessionHarness({
      chapters: new Map([[0, ch0], [1, ch1]]),
      chapterOrder: [0, 1],
      navigationMode: 'continuous',
      pageTransition: 'none',
      viewportWidth: 390,
      viewportHeight: 780,
      autoPageClock: {
        schedule: (cb, ms) => { timers.set(++timerId, { callback: cb, delay: ms }); return timerId; },
        cancel: (id) => { timers.delete(id); },
      },
      manualInteraction: () => { h.autoPage.pause('touch'); },
    });
    h.chapterWindow.setCurrent(ch0);
    h.pagination.measureAndPublishFirstPage(ch0, 0, 0, 1, 1);
    await h.flush();
    h.pageChrome.bindContinuousScroller({
      isAtEnd: () => false,
      currentOffset: () => ({ yOffset: offset }),
      scrollBy: (_x: number, y: number) => { offset += y; },
    } as never);
    const tick = async () => {
      const entry = timers.entries().next().value;
      assert.ok(entry);
      const [id, { callback, delay }] = entry;
      timers.delete(id);
      a05Harness.nowMs += delay;
      callback();
      await h.flush();
    };
    try {
      h.autoPage.setSpeed(2);
      h.autoPage.start();
      h.autoPage.armPageTimer(true);
      await tick();
      await tick();
      assert.equal(h.autoPage.snapshot().awaitingPageCommit, true);
      if (scenario === 'direct') {
        h.autoPage.pause('manual');
      } else {
        h.pageChrome.onContinuousManualInteraction();
        if (scenario === 'drag stop') h.pageChrome.onContinuousScrollStopped();
      }
      await h.flush();
      assert.equal(h.autoPage.snapshot().status, 'paused');
      assert.equal(h.autoPage.snapshot().awaitingPageCommit, false, 'pause must clear cancelled awaitingPageCommit');
      h.autoPage.resume();
      h.autoPage.armPageTimer(true);
      await h.flush();
      const resumed = h.autoPage.snapshot();
      assert.equal(resumed.status, 'running');
      assert.equal(resumed.awaitingPageCommit, false, 'resume left orphaned awaitingPageCommit');
      assert.equal(resumed.remainingSeconds, 2);
      assert.equal(timers.size, 1);
    } finally {
      h.autoPage.dispose();
    }
  });
}

test('R6-1.4 manual stepContinuousPage advances chapter when scroller reports zero displacement at end without scrollStop', async () => {
  const ch0 = makeLabeledChapter(0, 2, 48);
  const ch1 = makeLabeledChapter(1, 2, 48);
  const h = createRealSessionHarness({
    chapters: new Map([[0, ch0], [1, ch1]]),
    chapterOrder: [0, 1],
    navigationMode: 'continuous',
    pageTransition: 'none',
  });
  h.chapterWindow.setCurrent(ch0);
  h.pagination.measureAndPublishFirstPage(ch0, 0, 0, 1, 1);
  await h.flush();
  let reads = 0;
  h.pageChrome.bindContinuousScroller({
    isAtEnd: () => (reads++ > 0),
    currentOffset: () => ({ yOffset: 0 }),
    scrollBy: () => {},
  } as never);
  try {
    const outcome = h.pageChrome.stepContinuousPage('next', 0.85, undefined, true);
    assert.equal(outcome.kind, 'started');
    await new Promise(resolve => setTimeout(resolve, 240));
    await h.flush();
    assert.equal(h.renderState.published.currentChapter?.chapterIndex, 1);
  } finally {
    h.autoPage.dispose();
  }
});
