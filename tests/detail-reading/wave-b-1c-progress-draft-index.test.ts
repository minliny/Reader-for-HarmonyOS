// Node pre-check for Wave B sub-batch 1C (A1-4, A1-5, A1-7, A1-9, A1-11, NEW-A1-16).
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
    '@kit.LocalizationKit': 'export const i18n = {};',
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

const { ReaderProgressProducerHost } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingProgressCoordinator.ts');
const { ReadingSessionGateway } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingSessionGateway.ts');
const { ReadingSessionProgressOwner } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingSessionProgressOwner.ts');
const { ReaderPaginationController } =
  await import('../../entry/src/main/ets/features/reading/ui/ReaderPaginationController.ets');
const { ReadingPaginationIndex } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingPaginationIndex.ts');
hooks.deregister();

test('A1-11: ReaderProgressProducerHost.persistPresented forwards intent.isCurrent to gateway', async () => {
  let receivedAdmitted: (() => boolean) | undefined;
  const producers = new ReaderProgressProducerHost();
  const isCurrent = () => true;
  await producers.persistPresented(
    {
      sourceId: 's1',
      bookId: 'b1',
      title: 'Ch 1',
      anchor: { chapterIndex: 0, chapterOffset: 10, chapterProgress: 0.1 },
      layout: { viewportWidth: 400, viewportHeight: 800, fontSize: 18, lineHeight: 1.5 } as never,
      gateway: {
        persistPresentedProgress: async (
          _bookId: string,
          _title: string | undefined,
          _anchor: unknown,
          _layout: unknown,
          isAdmitted?: () => boolean,
        ) => {
          receivedAdmitted = isAdmitted;
          return { bookId: 'b1', chapterIndex: 0, chapterOffset: 10, chapterProgress: 0.1, updatedAt: 1 };
        },
      } as never,
      committed: () => undefined,
      isOwner: () => true,
      isCurrent,
      publish: () => {},
    },
    'MISMATCH',
  );
  assert.equal(receivedAdmitted, isCurrent);
});

test('A1-4: continuous commit decouples stale foreign pendingReceipt on chapter switch', async () => {
  const producers = new ReaderProgressProducerHost();
  (producers as unknown as { pendingReceipt: unknown }).pendingReceipt = {
    sourceId: 's1',
    bookId: 'b1',
    target: { chapterIndex: 0, chapterOffset: 50, chapterProgress: 0.5 },
    origin: undefined,
  };
  let persisted = 0;
  await producers.commitContinuous({
    active: () => true,
    capture: () => ({
      sourceId: 's1',
      bookId: 'b2',
      title: 'New Book Ch 1',
      anchor: { chapterIndex: 0, chapterOffset: 0, chapterProgress: 0 },
      layout: { viewportWidth: 400, viewportHeight: 800, fontSize: 18, lineHeight: 1.5 } as never,
      gateway: {
        persistPresentedProgress: async () => {
          persisted += 1;
          return { bookId: 'b2', chapterIndex: 0, chapterOffset: 0, chapterProgress: 0, updatedAt: 2 };
        },
      } as never,
      committed: () => undefined,
      isOwner: () => true,
      isCurrent: () => true,
      publish: () => {},
    }),
    newerSample: () => false,
    completed: () => {},
    failed: () => {},
    settled: () => {},
  });
  assert.equal(persisted, 1);
  assert.equal((producers as unknown as { pendingReceipt: unknown }).pendingReceipt, undefined);
});

test('A1-5: handoffPresentedProgress preserves conflict error instead of silently swallowing it', async () => {
  const conflict = new Error('READING_PRESENTED_PROGRESS_RECOVERY_CONFLICT');
  let reported: Error | undefined;
  const gw = Object.create(ReadingSessionGateway.prototype) as Record<string, unknown>;
  gw.assertBook = () => {};
  gw.hasPendingSourceSwitch = () => false;
  gw.pendingSourceSwitchResolver = undefined;
  gw.handoffPendingProgress = () => {};
  gw.progressOwner = {
    persistPresented: () => Promise.reject(conflict),
  };

  (gw as {
    handoffPresentedProgress: (b: string, t: string | undefined, a: unknown, l: unknown, base?: unknown, onFail?: (e: Error) => void) => void;
  }).handoffPresentedProgress('b1', 'Ch 1', {}, {}, undefined, (e: Error) => { reported = e; });

  await new Promise((r) => setTimeout(r, 10));
  assert.equal(reported, conflict);

  // Without inline callback, conflict is retained for exit caller inspection via takeLastHandoffConflict().
  (gw as {
    handoffPresentedProgress: (b: string, t: string | undefined, a: unknown, l: unknown) => void;
  }).handoffPresentedProgress('b1', 'Ch 1', {}, {});
  await new Promise((r) => setTimeout(r, 10));
  assert.equal((gw as { takeLastHandoffConflict: () => Error | undefined }).takeLastHandoffConflict(), conflict);
  assert.equal((gw as { takeLastHandoffConflict: () => Error | undefined }).takeLastHandoffConflict(), undefined);
});

test('A1-7: prepareOnly cancellation discards prepareOnlyDraft without wiping published draft', () => {
  const publishedDraft = { id: 'published-draft' };
  const ctrl = Object.create(ReaderPaginationController.prototype) as Record<string, unknown>;
  ctrl.work = { pendingAdjacentJob: { canonicalEndWalk: true }, activeChapter: {} };
  ctrl.physicalPagination = { draft: publishedDraft };
  ctrl.prepareOnlyDraft = { id: 'prepare-only-draft' };
  ctrl.retireActiveMeasurementState = () => {};
  ctrl.invalidatePaginationDraft = () => {
    throw new Error('cancel of prepareOnly must NOT wipe published draft');
  };

  (ctrl as { cancelMeasurementRequests: () => void }).cancelMeasurementRequests();
  assert.equal((ctrl.physicalPagination as { draft: unknown }).draft, publishedDraft);
  assert.equal(ctrl.prepareOnlyDraft, undefined);
});

test('A1-9: ReadingPaginationController wires retainChapterWindow, invalidateLayout, invalidateChapter, and invalidateBook', () => {
  const index = new ReadingPaginationIndex();
  const calls: string[] = [];
  const origRetain = index.retainChapterWindow.bind(index);
  const origLayout = index.invalidateLayout.bind(index);
  const origChapter = index.invalidateChapter.bind(index);
  const origBook = index.invalidateBook.bind(index);
  index.retainChapterWindow = (...args) => { calls.push('retainChapterWindow'); return origRetain(...args); };
  index.invalidateLayout = (...args) => { calls.push('invalidateLayout'); return origLayout(...args); };
  index.invalidateChapter = (...args) => { calls.push('invalidateChapter'); return origChapter(...args); };
  index.invalidateBook = (...args) => { calls.push('invalidateBook'); return origBook(...args); };

  const ctrl = Object.create(ReaderPaginationController.prototype) as Record<string, unknown>;
  ctrl.physicalPagination = { index, draft: undefined };
  ctrl.published = {
    currentPage: undefined,
    currentChapter: undefined,
    publishedSelectionToken: 0,
    renderedBookId: 'b1',
    renderedChapterIndex: 0,
    renderedPageStartScalar: 0,
    currentLayoutMap: undefined,
    chapterKeys: new Map(),
    continuousProjection: { clear: () => {} },
    chapterStartsAt: () => false,
  };
  ctrl.syncPublishedState = () => {};
  ctrl.retainNativeParagraphResources = () => {};
  ctrl.resolvePageImagePixels = () => {};
  ctrl.cancelMeasurementRequests = () => {};
  ctrl.activePreparationGeneration = 0;
  ctrl.imageResources = { close: () => {} };
  ctrl.nativeParagraphResources = { close: () => {} };
  ctrl.deferredImagePixels = [];
  ctrl.effects = { onPagePublished: () => {} };
  ctrl.ctx = {
    route: { reduceMotion: () => false, sourceId: () => 's1', bookId: () => 'b1' },
    renderState: {
      pageTurn: { pageTurnSettlementActive: false, visibleFragments: [], pageTurnRenderRevision: 0 },
      chrome: { chapterTitle: '', showChapterTitle: false },
      noAnimationPageTurn: () => false,
      continuousActive: () => false,
    },
    shared: {
      pageGeometry: { sessionPaginationLayoutSignature: () => 'sig-1' },
    },
  };

  (ctrl as { publishPageRenderState: (p: unknown, c: unknown, s: number) => void }).publishPageRenderState(
    { startScalar: 0, fragments: [] },
    { sourceId: 's1', bookId: 'b1', chapterIndex: 2, chapterTitle: 'Ch 3' },
    1,
  );
  (ctrl as { invalidateChapterIndex: (s: string, b: string, i: number) => void }).invalidateChapterIndex('s1', 'b1', 2);
  (ctrl as { invalidateMeasurements: () => void }).invalidateMeasurements();
  (ctrl as { reset: () => void }).reset();

  assert.equal(calls.includes('retainChapterWindow'), true);
  assert.equal(calls.includes('invalidateChapter'), true);
  assert.equal(calls.includes('invalidateLayout'), true);
  assert.equal(calls.includes('invalidateBook'), true);
});

test('NEW-A1-16: owner registers once, stays subscribed across releaseIfIdle, and unsubscribes exactly once on retire', () => {
  const runtime = {
    sourceId: 's1',
    libraryActivation: {},
  } as never;
  const owner = new ReadingSessionProgressOwner(runtime, 's1', 'b-lifecycle', async (op) => { await op(); });
  let unsubscribed = 0;
  const origUnregister = (owner as unknown as { unregister: () => void }).unregister;
  (owner as unknown as { unregister: () => void }).unregister = () => {
    unsubscribed += 1;
    origUnregister();
  };

  assert.equal((owner as unknown as { activationSubscribed: boolean }).activationSubscribed, true);
  (owner as unknown as { ensureRegistered: () => void }).ensureRegistered();
  assert.equal((owner as unknown as { registered: boolean }).registered, true);
  assert.equal((owner as unknown as { activationSubscribed: boolean }).activationSubscribed, true);
  assert.equal(unsubscribed, 0);

  // Idle unload keeps activation reset subscription alive so a library switch still retires it.
  owner.releaseIfIdle();
  assert.equal((owner as unknown as { registered: boolean }).registered, false);
  assert.equal((owner as unknown as { activationSubscribed: boolean }).activationSubscribed, true);
  assert.equal(unsubscribed, 0);

  // Retire unsubscribes exactly once; repeated retire() must not double-unsubscribe.
  owner.retire();
  assert.equal((owner as unknown as { activationSubscribed: boolean }).activationSubscribed, false);
  assert.equal(unsubscribed, 1);

  owner.retire();
  assert.equal(unsubscribed, 1);
});
