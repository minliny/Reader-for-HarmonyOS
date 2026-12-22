import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate as nextTurn } from 'node:timers/promises';
import {
  STRICT_PERFORMANCE_KIT_STUB,
  createStrictOhosUtilStub,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';
import { STRICT_HARMONY_FS_STUB } from '../helpers/atomic-file-fs-stub.ts';
import { registerRuntimeRequestPort } from '../../entry/src/main/ets/app/ReaderRuntimePort.ts';

const hooks = registerStrictHarmonyHooks({
  loadEts: true,
  stripEtsDecorators: true,
  specifiers: {
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    '@ohos.util': createStrictOhosUtilStub({ uuidMode: 'sequence' }),
    '@ohos.file.fs': STRICT_HARMONY_FS_STUB,
  },
  suffixes: {
    '/ReaderRuntimeOwner': 'export class ReaderRuntimeOwner { static isCurrent() { return true; } }',
    '/ReaderReadingSystemEventHost': 'export class ReaderReadingSystemEventHost { setScreenLockHandler() {} setVolumeKeyHandler() {} dispose() {} }',
    '/ReaderWindowCoordinator': 'export class ReaderWindowCoordinator { static metrics() { return { windowRect: { width: 390, height: 844 }, gestureInsets: { left: 0, right: 0, bottom: 0 }, navigationInsets: { left: 0, right: 0, bottom: 0 } }; } static isTabletDevice() { return false; } static requestAppWindowPolicy() { return Promise.resolve(); } static requestReaderWindowPolicy() { return Promise.resolve(); } static requestOverlayChrome() {} static requestReaderChrome() {} } export class ReaderWindowChromeStyle {} export class ReaderWindowPolicy {} export class ReaderWindowPolicyOwner {}',
    '/ReaderFonts': 'export function prepareReaderFontFamily() { return Promise.resolve(); } export function readerFontFamilyReady() { return true; }',
    '/ReaderThemeRegistry': 'export function readerThemeDefinition() { return { scheme: "day" }; }',
    '/ReaderPageChromeModel': 'export function setReaderTopInfoSuppressed() {} export function releaseReaderTopInfoSuppressed() {}',
    '/ReaderAppearanceGateway': 'export class ReaderAppearanceGateway {}',
    '/ReaderAppearanceState': 'export function copyReaderAppearanceSnapshot(v) { return v; } export function sameReaderAppearanceFont() { return true; } export function setReaderAppearanceAlignment(v) { return v; } export function setReaderAppearanceFont(v) { return v; } export function setReaderAppearanceFontOrder(v) { return v; } export function setReaderAppearanceIndent(v) { return v; } export function stepReaderAppearanceMetric(v) { return v; }',
    '/ReadingAppearanceAdmission': 'export function commitReadingAppearance() {} export function loadReadingAppearance() {} export class ReadingAppearanceRevision { acceptLocal() {} shouldReload() { return false; } }',
    '/ReadingMeasurementPipeline': 'export function readingGestureInset(v) { return v; }',
    '/ReaderSettingsGateway': 'export class ReaderSettingsGateway {}',
    '/ReadingPlatformBridge': 'export class HarmonySmartGestureHost { attach() {} detach() {} }',
    '/ReaderSmartGesturePolicy': 'export function readerSmartGestureAction() { return { kind: "none" }; }',
    '/ReaderNativeAlertWindow': 'export class ReaderNativeAlertWindow { static isPresented() { return false; } }',
    '/ReaderWindowSettingsCommit': 'export function completeReaderWindowSettingsCommit() { return Promise.resolve(); }',
    '/ReaderAppearanceRenderStyle': 'export function classifyReaderAppearanceUpdate() { return "none"; } export function readerAppearanceSnapshotFontFamily() { return "system"; } export function readerAppearanceChromeTone() { return "dark"; } export function readerAppearanceThemeStyle() { return { paperStart: "#fff", ink: "#000" }; }',
    '/ReaderControlState': 'export function readerControlContentLocation() { return { level: "root", module: "" }; } export function readerControlHostVisible() { return false; }',
    '/ReaderPagePresentationModels': 'export function readerStatusBarTemporarilyVisible() { return false; }',
  },
});

const { ReaderViewportAndPrefsController } = await import('../../entry/src/main/ets/features/reading/ui/ReaderViewportAndPrefsController.ets');
const { RulesMutationOwner } = await import('../../entry/src/main/ets/features/settings/application/RulesManagementGateway.ts');
hooks.deregister();

const PAYLOAD_FP = 'a'.repeat(64);
const ACK_FP = 'b'.repeat(64);

function createControllerHarness(
  requestImpl: (method: string, params: Record<string, unknown>, options?: { onDispatch?: () => void }) => Promise<{ data: Record<string, unknown> }>,
) {
  const feedbackMessages: string[] = [];
  let conversionChangedCount = 0;
  const runtime = {
    supportsCoreCapability: (cap: string) => cap === 'rules.mutation.conversion.v1' || cap === 'rules.mutation.exact.v1',
    request: requestImpl,
  };
  registerRuntimeRequestPort(() => runtime as never, candidate => candidate === runtime);
  const chrome = {
    chineseConversionMode: 'none' as 'none' | 't2s' | 's2t',
    chineseConversionOperationId: '',
    viewportWidth: 390,
    viewportHeight: 844,
    readerSettingsSnapshot: {},
    appearanceSnapshot: { activeTheme: 'paper' },
  };
  const ctx = {
    shared: {
      replaceRuntime: runtime,
      transientFeedback: {
        show: (_ui: unknown, payload: { message: string }) => {
          feedbackMessages.push(payload.message);
        },
      },
      brightnessSession: { cancel() {} },
    },
    route: {
      sourceId: () => 'src-1',
      bookId: () => 'book-1',
      uiContext: () => ({}),
      appForeground: () => true,
      windowChromeActive: () => true,
      isReaderIdentityCurrent: () => true,
    },
    renderState: {
      published: { mounted: true, exiting: false, lifecycleGeneration: 1 },
      chrome,
      overlay: {},
      pageTurn: { pageTurnSettlementActive: false },
    },
  };
  const effects = {
    awaitOrdinaryFirstPagePersistence: async () => {},
    onConversionChanged: () => { conversionChangedCount += 1; },
  };
  const controller = new ReaderViewportAndPrefsController(ctx as never, effects as never);
  return {
    controller,
    runtime,
    chrome,
    feedbackMessages,
    conversionChangedCount: () => conversionChangedCount,
  };
}

test('Audit A 9.2: late initial loadChineseConversionMode does not overwrite newer user toggle/mutation', async () => {
  const initialGetGate = Promise.withResolvers<void>();
  let getCount = 0;
  let head: Record<string, unknown> | null = null;
  let storedMode: 'none' | 't2s' | 's2t' = 'none';
  const harness = createControllerHarness(async (method, params, options) => {
    if (method === 'reader.chinese-conversion.get') {
      getCount += 1;
      if (getCount === 1) {
        await initialGetGate.promise;
        return { data: { config: { configId: 1, mode: 'none' } } };
      }
      return { data: { config: { configId: 1, mode: storedMode } } };
    }
    if (method === 'rules.mutation.query') {
      return { data: { head, receipt: null } };
    }
    if (method === 'rules.mutation.apply') {
      options?.onDispatch?.();
      const mutation = params['mutation'] as { method: string; params: { mode: 'none' | 't2s' | 's2t' } };
      storedMode = mutation.params.mode;
      const binding = { operationId: params['operationId'], sequence: params['sequence'], payloadFingerprint: PAYLOAD_FP };
      head = binding;
      return {
        data: {
          binding,
          method: mutation.method,
          outcome: 'applied',
          ackFingerprint: ACK_FP,
          data: { config: { configId: 1, mode: storedMode } },
        },
      };
    }
    throw new Error(`unexpected ${method}`);
  });

  const initialLoad = harness.controller.loadChineseConversionMode(1);
  await nextTurn();

  // User switches conversion mode to 't2s' while initial load is still in-flight.
  harness.controller.dispatchChineseConversionAction('t2s');
  for (let i = 0; i < 30 && harness.chrome.chineseConversionMode !== 't2s'; i += 1) {
    await nextTurn();
  }
  assert.equal(harness.chrome.chineseConversionMode, 't2s');

  // Now the late initial load resolves with 'none'. It must NOT overwrite 't2s'.
  initialGetGate.resolve();
  await initialLoad;
  assert.equal(harness.chrome.chineseConversionMode, 't2s', 'late initial load must not clobber newer user conversion mode');
});

test('Audit A 9.3: recovering confirmed conversion write updates chrome.chineseConversionMode even when getMode readback fails', async () => {
  let failGetMode = false;
  let head: Record<string, unknown> | null = null;
  let lastReceipt: Record<string, unknown> | null = null;
  let storedMode: 'none' | 't2s' | 's2t' = 'none';
  let dropPutReply = true;

  const harness = createControllerHarness(async (method, params, options) => {
    if (method === 'rules.mutation.query') {
      return {
        data: {
          head,
          receipt: params['operationId'] !== undefined ? lastReceipt : null,
        },
      };
    }
    if (method === 'rules.mutation.apply') {
      options?.onDispatch?.();
      const mutation = params['mutation'] as { method: string; params: { mode: 'none' | 't2s' | 's2t' } };
      storedMode = mutation.params.mode;
      const binding = { operationId: params['operationId'], sequence: params['sequence'], payloadFingerprint: PAYLOAD_FP };
      head = binding;
      lastReceipt = {
        binding,
        method: mutation.method,
        outcome: 'applied',
        ackFingerprint: ACK_FP,
        data: { config: { configId: 1, mode: storedMode } },
      };
      if (dropPutReply) {
        throw new Error('LOST_PUT_REPLY');
      }
      return { data: lastReceipt };
    }
    if (method === 'reader.chinese-conversion.get') {
      if (failGetMode) throw new Error('READBACK_UNAVAILABLE');
      return { data: { config: { configId: 1, mode: storedMode } } };
    }
    throw new Error(`unexpected ${method}`);
  });

  // 1. Trigger a put whose Core write succeeds (storedMode = 't2s') but reply is lost -> blocked/unknown.
  harness.controller.dispatchChineseConversionAction('t2s');
  for (let i = 0; i < 30 && !RulesMutationOwner.forRuntime(harness.runtime as never).snapshot().blocked; i += 1) {
    await nextTurn();
  }
  assert.equal(RulesMutationOwner.forRuntime(harness.runtime as never).snapshot().blocked, true);
  assert.equal(harness.chrome.chineseConversionMode, 'none');

  // 2. Recover original operation while getMode readback fails.
  dropPutReply = false;
  failGetMode = true;
  harness.feedbackMessages.length = 0;
  harness.controller.dispatchChineseConversionAction('s2t');
  for (let i = 0; i < 30 && harness.feedbackMessages.length === 0; i += 1) {
    await nextTurn();
  }

  assert.equal(harness.chrome.chineseConversionMode, 't2s', 'confirmed recovered mode must update chrome.chineseConversionMode even when getMode fails');
  assert.equal(harness.chrome.chineseConversionOperationId, '');
  assert.equal(harness.conversionChangedCount(), 1);
  assert.match(harness.feedbackMessages.at(-1) ?? '', /转换已保存/);
});
