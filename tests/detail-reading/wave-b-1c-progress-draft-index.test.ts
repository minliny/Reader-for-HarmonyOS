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

const { ReadingExitProgressCoordinator, ReaderProgressProducerHost } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingProgressCoordinator.ts');
const { ReadingSessionGateway } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingSessionGateway.ts');
const { ReadingSessionProgressOwner, readingSessionProgressOwner } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingSessionProgressOwner.ts');
const { ReaderPaginationController } =
  await import('../../entry/src/main/ets/features/reading/ui/ReaderPaginationController.ets');
const { ReadingPaginationIndex, ReadingPaginationPrefix } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingPaginationIndex.ts');
const { ReaderPhysicalPaginationOwner } =
  await import('../../entry/src/main/ets/features/reading/ui/ReaderPhysicalPaginationOwner.ts');
const { flushRegisteredLibraryCaches } =
  await import('../../entry/src/main/ets/common/ReaderLibraryActivationRegistry.ts');
hooks.deregister();

test('A1-11: ReaderProgressProducerHost.persistPresented forwards intent.isCurrent and handoff preserves !admitted()', async () => {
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

  const owner = new ReadingSessionProgressOwner({ sourceId: 's1', libraryActivation: {} } as never, 's1', 'b-admit', async () => {});
  const unadmitted = { transferOnHandoff: true, dispatched: false, background: false, admitted: () => false };
  (owner as unknown as { active: unknown }).active = unadmitted;
  owner.handoff();
  assert.equal(unadmitted.admitted(), false);
});

test('A1-4: same-book foreign write rejects without overwriting Core; same-book own commit clears pendingReceipt', async () => {
  const layout = { viewportWidth: 400, viewportHeight: 800, fontSize: 18, lineHeight: 1.5 } as never;

  // Control 1: Genuine foreign write on same book MUST fail and keep pendingReceipt intact.
  const foreignHost = new ReaderProgressProducerHost();
  (foreignHost as unknown as { pendingReceipt: unknown }).pendingReceipt = {
    sourceId: 's1',
    bookId: 'b1',
    target: { chapterIndex: 1, chapterOffset: 50, chapterProgress: 0.5 },
    origin: { sourceId: 's1', bookId: 'b1', chapterIndex: 1, chapterOffset: 10, updatedAt: 100, locationRevision: 'rev-1' },
  };
  let foreignPersisted = 0;
  let failedError: Error | undefined;
  await foreignHost.commitContinuous({
    active: () => true,
    capture: () => ({
      sourceId: 's1',
      bookId: 'b1',
      title: 'Ch 2',
      anchor: { chapterIndex: 2, chapterOffset: 0, chapterProgress: 0 },
      layout,
      gateway: {
        runProgressCommitSerial: async (op: () => Promise<void>) => { await op(); },
        loadProgress: async () => ({
          kind: 'restored',
          progress: { bookId: 'b1', chapterIndex: 9, chapterOffset: 999, chapterProgress: 0.9, updatedAt: 999, locationRevision: 'rev-foreign' },
          progressRevision: 'rev-foreign',
        }),
        persistPresentedProgress: async () => {
          foreignPersisted += 1;
          return { bookId: 'b1', chapterIndex: 2, chapterOffset: 0, chapterProgress: 0, updatedAt: 1000 };
        },
      } as never,
      committed: () => ({ sourceId: 's1', bookId: 'b1', chapterIndex: 1, chapterOffset: 10, updatedAt: 100, locationRevision: 'rev-1' }),
      isOwner: () => true,
      isCurrent: () => true,
      publish: () => {},
    }),
    newerSample: () => false,
    completed: () => {},
    failed: (err) => { failedError = err; },
    settled: () => {},
  }).catch((err: Error) => { failedError = err; });
  assert.equal(failedError?.message, 'READING_CONTINUOUS_PROGRESS_FOREIGN');
  assert.equal(foreignPersisted, 0);
  assert.notEqual((foreignHost as unknown as { pendingReceipt: unknown }).pendingReceipt, undefined);

  // Control 2: Same-book own confirmed commit (matching intent.committed()) clears pendingReceipt and writes new position.
  const ownHost = new ReaderProgressProducerHost();
  (ownHost as unknown as { pendingReceipt: unknown }).pendingReceipt = {
    sourceId: 's1',
    bookId: 'b1',
    target: { chapterIndex: 1, chapterOffset: 50, chapterProgress: 0.5 },
    origin: { sourceId: 's1', bookId: 'b1', chapterIndex: 1, chapterOffset: 10, updatedAt: 100, locationRevision: 'rev-1' },
  };
  let ownPersisted = 0;
  await ownHost.commitContinuous({
    active: () => true,
    capture: () => ({
      sourceId: 's1',
      bookId: 'b1',
      title: 'Ch 3',
      anchor: { chapterIndex: 3, chapterOffset: 0, chapterProgress: 0 },
      layout,
      gateway: {
        runProgressCommitSerial: async (op: () => Promise<void>) => { await op(); },
        loadProgress: async () => ({
          kind: 'restored',
          progress: { bookId: 'b1', chapterIndex: 2, chapterOffset: 0, chapterProgress: 0, updatedAt: 200, locationRevision: 'rev-own-2' },
          progressRevision: 'rev-own-2',
        }),
        persistPresentedProgress: async () => {
          ownPersisted += 1;
          return { bookId: 'b1', chapterIndex: 3, chapterOffset: 0, chapterProgress: 0, updatedAt: 300, locationRevision: 'rev-own-3' };
        },
      } as never,
      committed: () => ({ sourceId: 's1', bookId: 'b1', chapterIndex: 2, chapterOffset: 0, updatedAt: 200, locationRevision: 'rev-own-2' }),
      isOwner: () => true,
      isCurrent: () => true,
      publish: () => {},
    }),
    newerSample: () => false,
    completed: () => {},
    failed: (err) => { assert.fail(`Unexpected failure: ${err.message}`); },
    settled: () => {},
  });
  assert.equal(ownPersisted, 1);
  assert.equal((ownHost as unknown as { pendingReceipt: unknown }).pendingReceipt, undefined);
});

test('A1-5 (#09): ReadingExitProgressCoordinator.handoff forwards onFailure to caller; real gateway + owner allow own transition and reject foreign conflict', async () => {
  const layout = { viewportWidth: 400, viewportHeight: 800, fontScale: 1, lineHeight: 24 } as never;
  let liveRevision = 'rev-foreign';
  let saveCalls = 0;
  let stored = {
    bookId: 'b-a15',
    chapterIndex: 0,
    chapterOffset: 0,
    chapterProgress: 0,
    updatedAt: 1,
    bodyVersion: 'b1',
    processingVersion: 'p1',
  };
  const runtime = {
    supportsCoreCapability: (cap: string) => cap === 'reading.progress.compareAndSet.v1',
    async request(command: string, params: Record<string, unknown>) {
      if (command === 'reading.progress.get') {
        return {
          type: 'result',
          protocolVersion: 1,
          requestId: 'get',
          data: {
            found: true,
            progressRevision: liveRevision,
            progress: { sourceId: 'local', ...stored, progressRevision: liveRevision },
          },
        };
      }
      if (command === 'reading.progress.update') {
        saveCalls += 1;
        liveRevision = `rev-saved-${saveCalls}`;
        stored = {
          bookId: 'b-a15',
          chapterIndex: params['chapterIndex'] as number,
          chapterOffset: params['chapterOffset'] as number,
          chapterProgress: params['chapterProgress'] as number,
          updatedAt: 1 + saveCalls,
          bodyVersion: 'b1',
          processingVersion: 'p1',
        };
        return {
          type: 'result',
          protocolVersion: 1,
          requestId: `save-${saveCalls}`,
          data: {
            stored: true,
            sourceId: 'local',
            ...stored,
            progressRevision: liveRevision,
            locationRevision: `loc-${saveCalls}`,
            operationId: params['operationId'],
          },
        };
      }
      throw new Error(`unexpected command ${command}`);
    },
  };

  const gw = new ReadingSessionGateway('local', 'b-a15', { kind: 'local' }, runtime as never);
  const exitCoordinator = new ReadingExitProgressCoordinator(new ReaderProgressProducerHost());
  exitCoordinator.admitCommitted(
    { sourceId: 'local', bookId: 'b-a15' },
    { ...stored, progressRevision: 'rev-1' },
    () => {},
    () => {},
  );

  // 1) Foreign revision conflict must reach caller's onFailure through ReadingExitProgressCoordinator.handoff()
  //    and MUST NOT dispatch reading.progress.save.
  let reported: Error | undefined;
  const captureSample = (offset: number) => () => ({
    identity: { sourceId: 'local', bookId: 'b-a15' },
    chapter: {
      sourceId: 'local',
      bookId: 'b-a15',
      chapterIndex: 0,
      chapterTitle: 'Ch 1',
      content: 'x'.repeat(100),
      contentVersion: 'v1',
      bodyVersion: 'b1',
      processingVersion: 'p1',
      images: [],
    } as never,
    continuous: false,
    ttsOwnsPosition: () => false,
    visibleCurrent: () => true,
    visibleScalar: () => offset,
    continuousScalar: () => offset,
    scalarCount: () => 100,
    layout: () => layout,
  });

  exitCoordinator.handoff(gw, undefined, captureSample(25), (err: Error) => {
    reported = err;
  });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(reported?.message, 'READING_PRESENTED_PROGRESS_RECOVERY_CONFLICT');
  assert.equal(saveCalls, 0, 'foreign revision conflict must not overwrite Core');

  // 2) Real own transition (rev-1 -> rev-saved-1) recorded by owner.persistPresented allows follow-up handoff.
  liveRevision = 'rev-1';
  await gw.persistPresentedProgress(
    'b-a15',
    'Ch 1',
    { chapterIndex: 0, chapterOffset: 10, chapterProgress: 0.1, bodyVersion: 'b1', processingVersion: 'p1' },
    layout,
  );
  assert.equal(saveCalls, 1);
  assert.equal(liveRevision, 'rev-saved-1');

  let ownError: Error | undefined;
  exitCoordinator.handoff(gw, undefined, captureSample(40), (err: Error) => {
    ownError = err;
  });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(ownError, undefined, 'own predecessor transition must succeed without conflict');
  assert.equal(saveCalls, 2);
  assert.equal(stored.chapterOffset, 40);

  // 3) After foreign drift away from owner's own transition, subsequent handoff is still rejected & reported.
  liveRevision = 'rev-other-device';
  let secondForeignError: Error | undefined;
  exitCoordinator.handoff(gw, undefined, captureSample(60), (err: Error) => {
    secondForeignError = err;
  });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(secondForeignError?.message, 'READING_PRESENTED_PROGRESS_RECOVERY_CONFLICT');
  assert.equal(saveCalls, 2, 'foreign write must remain protected');
  assert.equal(stored.chapterOffset, 40);
});

test('A1-7: prepareOnly cancellation keeps published draft; explicit draft arg avoids mutating owner.draft', () => {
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

  const index = new ReadingPaginationIndex();
  const owner = new ReaderPhysicalPaginationOwner(index);
  const key = { sourceId: 's1', bookId: 'b1', chapterIndex: 0, contentVersion: 'v1', layoutSignature: 'sig-1' };
  const ownerDraft = new ReadingPaginationPrefix(key, { requestScalar: 0, startScalar: 0, endScalarExclusive: 50 });
  owner.draft = ownerDraft;
  const plan = owner.canonicalMeasuredPageRequest(key, () => 0, 100, (e) => e, undefined, true);
  assert.equal(plan.offset, 0);
  assert.equal(plan.unresolvedAnchor, 100);
  assert.equal(owner.draft, ownerDraft);
});

test('A1-9: restoreMaterializedChapterContext evicts old contentVersion; invalidateMeasurements only evicts changed layout; reset handles 0 viewport', () => {
  const index = new ReadingPaginationIndex();
  const evictedVersions: string[] = [];
  const evictedLayouts: string[] = [];
  let invalidatedBooks = 0;

  const origChapter = index.invalidateChapter.bind(index);
  const origLayout = index.invalidateLayout.bind(index);
  const origBook = index.invalidateBook.bind(index);
  index.invalidateChapter = (s, b, c) => {
    evictedVersions.push(`${s}:${b}:${c}`);
    return origChapter(s, b, c);
  };
  index.invalidateLayout = (s, b, l) => {
    evictedLayouts.push(l);
    return origLayout(s, b, l);
  };
  index.invalidateBook = (s, b) => {
    invalidatedBooks += 1;
    return origBook(s, b);
  };

  let currentSig = 'sig-1';
  const ctrl = Object.create(ReaderPaginationController.prototype) as Record<string, unknown>;
  ctrl.physicalPagination = { index, draft: undefined };
  ctrl.lastIndexedLayoutSignature = '';
  ctrl.currentLayoutSignatureIfValid = () => currentSig;
  ctrl.published = {
    currentPage: undefined,
    currentChapter: undefined,
    currentContentVersion: 'v1',
    publishedSelectionToken: 0,
    materializedSelectionToken: 0,
    renderedBookId: 'b1',
    renderedChapterIndex: 2,
    renderedPageStartScalar: 0,
    currentLayoutMap: undefined,
    currentParagraphRanges: [],
    chapterKeys: new Map(),
    continuousProjection: { clear: () => {} },
    chapterStartsAt: () => false,
  };
  ctrl.chapterKey = (idx: number, v: string) => ({ sourceId: 's1', bookId: 'b1', chapterIndex: idx, contentVersion: v, layoutSignature: currentSig });
  ctrl.copyParagraphRanges = (r: unknown[]) => r;
  ctrl.syncPublishedState = () => {};
  ctrl.retainNativeParagraphResources = () => {};
  ctrl.resolvePageImagePixels = () => {};
  ctrl.cancelMeasurementRequests = () => {};
  ctrl.activePreparationGeneration = 0;
  ctrl.imageResources = { indexChapter: () => {}, close: () => {} };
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
      chapterWindow: { setCurrent: () => {} },
      pageGeometry: { sessionPaginationLayoutSignature: () => currentSig },
    },
  };

  // Real entry: restoreMaterializedChapterContext moving chapter 2 from v1 -> v2 evicts old v1 ONCE before setting v2.
  (ctrl as { restoreMaterializedChapterContext: (c: unknown, p: unknown, t: number) => void }).restoreMaterializedChapterContext(
    { chapter: { sourceId: 's1', bookId: 'b1', chapterIndex: 2, chapterTitle: 'Ch 3', contentVersion: 'v2' }, layoutMap: {}, contentVersion: 'v2', paragraphRanges: [], paginationDraft: undefined },
    { startScalar: 0, fragments: [] },
    2,
  );
  assert.deepEqual(evictedVersions, ['s1:b1:2']);
  assert.equal((ctrl.published as { currentContentVersion: string }).currentContentVersion, 'v2');

  // Unchanged layout signature must NOT evict the active layout index.
  (ctrl as { invalidateMeasurements: () => void }).invalidateMeasurements();
  assert.deepEqual(evictedLayouts, []);

  // Changed layout signature evicts the OLD signature ('sig-1'), not the new one ('sig-2').
  currentSig = 'sig-2';
  (ctrl as { invalidateMeasurements: () => void }).invalidateMeasurements();
  assert.deepEqual(evictedLayouts, ['sig-1']);
  assert.equal(ctrl.lastIndexedLayoutSignature, 'sig-2');

  // reset() must call invalidateBook directly without calling sessionPaginationLayoutSignature on invalid viewport.
  (ctrl.ctx as { shared: { pageGeometry: { sessionPaginationLayoutSignature: () => string } } }).shared.pageGeometry.sessionPaginationLayoutSignature = () => {
    throw new RangeError('viewportWidth must be > 0');
  };
  (ctrl as { reset: () => void }).reset();
  assert.equal(invalidatedBooks, 1);
  assert.equal(ctrl.lastIndexedLayoutSignature, '');
});

test('NEW-A1-16: runtime registers a single activation reset callback across open/idle/reopen and retires owners on reset', () => {
  const runtime = { sourceId: 's1', libraryActivation: {} } as never;
  const o1 = readingSessionProgressOwner(runtime, 's1', 'b1');
  o1.releaseIfIdle();
  const o2 = readingSessionProgressOwner(runtime, 's1', 'b2');
  o2.releaseIfIdle();
  const o3 = readingSessionProgressOwner(runtime, 's1', 'b1');
  assert.notEqual(o3, o1);

  flushRegisteredLibraryCaches(undefined, runtime);
  assert.equal((o1 as unknown as { retired: boolean }).retired, false);
  (o1 as unknown as { ensureRegistered: () => void }).ensureRegistered();
  assert.equal((o1 as unknown as { retired: boolean }).retired, true);
  assert.equal((o3 as unknown as { retired: boolean }).retired, true);
});

test('R1 P1-1: cross-session progress isolation prevents A from overwriting B; same-session rewind and cancelled B still succeed', async () => {
  const layout = { viewportWidth: 400, viewportHeight: 800, fontScale: 1, lineHeight: 24 } as never;
  let liveRevision = 'rev-0';
  let saveCalls = 0;
  let stored = {
    bookId: 'b-r1-p11',
    chapterIndex: 0,
    chapterOffset: 0,
    chapterProgress: 0,
    updatedAt: 1,
    bodyVersion: 'b1',
    processingVersion: 'p1',
  };
  const runtime = {
    supportsCoreCapability: (cap: string) => cap === 'reading.progress.compareAndSet.v1',
    async request(command: string, params: Record<string, unknown>) {
      if (command === 'reading.progress.get') {
        return {
          type: 'result',
          protocolVersion: 1,
          requestId: 'get',
          data: {
            found: true,
            progressRevision: liveRevision,
            progress: { sourceId: 'local', ...stored, progressRevision: liveRevision },
          },
        };
      }
      if (command === 'reading.progress.update') {
        saveCalls += 1;
        liveRevision = `rev-saved-${saveCalls}`;
        stored = {
          bookId: 'b-r1-p11',
          chapterIndex: params['chapterIndex'] as number,
          chapterOffset: params['chapterOffset'] as number,
          chapterProgress: params['chapterProgress'] as number,
          updatedAt: 1 + saveCalls,
          bodyVersion: 'b1',
          processingVersion: 'p1',
        };
        return {
          type: 'result',
          protocolVersion: 1,
          requestId: `save-${saveCalls}`,
          data: {
            stored: true,
            sourceId: 'local',
            ...stored,
            progressRevision: liveRevision,
            locationRevision: `loc-${saveCalls}`,
            operationId: params['operationId'],
          },
        };
      }
      throw new Error(`unexpected command ${command}`);
    },
  };

  const gwA = new ReadingSessionGateway('local', 'b-r1-p11', { kind: 'local' }, runtime as never);
  const gwB = new ReadingSessionGateway('local', 'b-r1-p11', { kind: 'local' }, runtime as never);
  gwA.attachLiveSession();
  gwB.attachLiveSession();

  const captureSample = (offset: number) => () => ({
    identity: { sourceId: 'local', bookId: 'b-r1-p11' },
    chapter: {
      sourceId: 'local',
      bookId: 'b-r1-p11',
      chapterIndex: 0,
      chapterTitle: 'Ch 1',
      content: 'x'.repeat(100),
      contentVersion: 'v1',
      bodyVersion: 'b1',
      processingVersion: 'p1',
      images: [],
    } as never,
    continuous: false,
    ttsOwnsPosition: () => false,
    visibleCurrent: () => true,
    visibleScalar: () => offset,
    continuousScalar: () => offset,
    scalarCount: () => 100,
    layout: () => layout,
  });

  // 1) A writes offset 10 (rev-0 -> rev-saved-1).
  await gwA.persistPresentedProgress(
    'b-r1-p11',
    'Ch 1',
    { chapterIndex: 0, chapterOffset: 10, chapterProgress: 0.1, bodyVersion: 'b1', processingVersion: 'p1' },
    layout,
  );
  assert.equal(liveRevision, 'rev-saved-1');
  assert.equal(stored.chapterOffset, 10);

  // 2) B writes offset 80 (rev-saved-1 -> rev-saved-2).
  await gwB.persistPresentedProgress(
    'b-r1-p11',
    'Ch 1',
    { chapterIndex: 0, chapterOffset: 80, chapterProgress: 0.8, bodyVersion: 'b1', processingVersion: 'p1' },
    layout,
  );
  assert.equal(liveRevision, 'rev-saved-2');
  assert.equal(stored.chapterOffset, 80);

  // 3) A holds stale baseline rev-saved-1 and exits/handoffs offset 40 -> MUST reject with conflict & preserve 80!
  const exitA = new ReadingExitProgressCoordinator(new ReaderProgressProducerHost());
  exitA.admitCommitted(
    { sourceId: 'local', bookId: 'b-r1-p11' },
    { ...stored, chapterOffset: 10, chapterProgress: 0.1, progressRevision: 'rev-saved-1' },
    () => {},
    () => {},
  );
  let conflictA: Error | undefined;
  exitA.handoff(gwA, undefined, captureSample(40), (err: Error) => {
    conflictA = err;
  });
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(conflictA?.message, 'READING_PRESENTED_PROGRESS_RECOVERY_CONFLICT',
    'session A must NOT inherit session B transition to overwrite offset 80');
  assert.equal(stored.chapterOffset, 80, 'Core must keep session B latest offset 80');
  assert.equal(saveCalls, 2);

  // 4) Same session B voluntarily rewinds from 80 to 40 -> MUST succeed normally.
  await gwB.persistPresentedProgress(
    'b-r1-p11',
    'Ch 1',
    { chapterIndex: 0, chapterOffset: 40, chapterProgress: 0.4, bodyVersion: 'b1', processingVersion: 'p1' },
    layout,
  );
  assert.equal(stored.chapterOffset, 40, 'same session rewind 80 -> 40 must save');
  assert.equal(saveCalls, 3);

  // 5) B pre-open cancelled/released -> A can still save normally.
  gwB.releaseProgressOwnerIfIdle();
  await gwA.persistPresentedProgress(
    'b-r1-p11',
    'Ch 1',
    { chapterIndex: 0, chapterOffset: 55, chapterProgress: 0.55, bodyVersion: 'b1', processingVersion: 'p1' },
    layout,
  );
  assert.equal(stored.chapterOffset, 55, 'after B releases, A must still save normally');
  assert.equal(saveCalls, 4);
  gwA.releaseProgressOwnerIfIdle();
});
