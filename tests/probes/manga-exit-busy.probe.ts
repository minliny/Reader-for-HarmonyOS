// Node pre-check only; native ArkUI rendering, touch gestures, and exit animation remain UNVERIFIED.
// Source slice anchors in entry/src/main/ets/features/manga/ui/MangaReadingSurface.ets:
//   '  private async exit(' .. '  private fail('
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  READING_COMMON_SPECIFIERS,
  STRICT_ARKUI_WINDOW_METRICS_STUB,
  STRICT_BASIC_SERVICES_DEVICE_STUB,
  STRICT_CORE_NAPI_HOST_STUB,
  STRICT_EMPTY_RCP_STUB,
  STRICT_OHOS_UTIL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  createRealCoreHarmonyIndexResolver,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';

// Load real MangaReadingSurface class methods (stripping only @Builder / build() / ArkUI decorators,
// never stubbing exit() itself and never simulating ArkUI rendering).
const hooks = registerStrictHarmonyHooks({
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '@kit.ArkUI': `${STRICT_ARKUI_WINDOW_METRICS_STUB}\nexport const LengthMetrics = { vp: (v) => v, fp: (v) => v };`,
    '@kit.BasicServicesKit': STRICT_BASIC_SERVICES_DEVICE_STUB,
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    '@ohos.util': STRICT_OHOS_UTIL_STUB,
    '@ohos.file.fs': createStrictHarmonyFsStub(),
    '@ohos.inputMethod': 'export default { getController: () => ({ hideTextInput: async () => {} }) };',
    '@kit.RemoteCommunicationKit': STRICT_EMPTY_RCP_STUB,
    'libreader_core_napi.so': STRICT_CORE_NAPI_HOST_STUB,
    '../../../app/ReaderWindowCoordinator': 'export class ReaderWindowCoordinator { static metrics() { return {}; } }',
    '../../reading/ui/ReaderKeyboardBack': 'export function consumeReaderControlKeyboardBack() { return false; }',
  },
  resolve: createRealCoreHarmonyIndexResolver(import.meta.url),
  load(url) {
    const parsed = new URL(url);
    if (parsed.protocol !== 'file:' || !parsed.pathname.endsWith('/MangaReadingSurface.ets')) return undefined;
    const raw = readFileSync(fileURLToPath(parsed), 'utf8');
    const exitStart = raw.indexOf('  private async exit(');
    const exitEnd = raw.indexOf('  private fail(', exitStart);
    assert.ok(exitStart > 0 && exitEnd > exitStart, 'MangaReadingSurface.exit() must exist');
    const methodSource = raw.slice(exitStart, exitEnd);
    const moduleSource = `
      import { resolveMangaBackAction } from '../presentation/MangaControlPolicy';
      import { consumeReaderControlKeyboardBack } from '../../reading/ui/ReaderKeyboardBack';
      import { ReaderWindowCoordinator } from '../../../app/ReaderWindowCoordinator';
      import inputMethod from '@ohos.inputMethod';
      import { hilog } from '@kit.PerformanceAnalysisKit';
      export class MangaExitHarness {
        ${methodSource}
        invokeExit(intent) { return this.exit(intent); }
      }
    `;
    return {
      format: 'module',
      source: stripTypeScriptTypes(moduleSource, { mode: 'strip', sourceUrl: parsed.href }),
      shortCircuit: true,
    };
  },
});
const { MangaExitHarness } = await import(
  '../../entry/src/main/ets/features/manga/ui/MangaReadingSurface.ets'
);
hooks.deregister();

function makeSurface(options: {
  busy: boolean;
  closePromise?: () => Promise<void>;
  saveVisible?: () => Promise<boolean>;
}) {
  const events: string[] = [];
  const instance = Object.assign(new MangaExitHarness(), {
    busy: options.busy,
    exiting: false,
    more: false,
    modeSheet: false,
    replacementTargetSheet: false,
    settingsSheet: false,
    directory: false,
    downloads: false,
    controls: false,
    zoom: 1,
    error: '',
    sliderPreviewPage: -1,
    adjacent: undefined,
    controller: {
      close: async () => {
        events.push('close:start');
        if (options.closePromise) await options.closePromise();
        events.push('close:end');
      },
    },
    current: () => true,
    canAct: () => true,
    hasViewportGeometry: () => true,
    revision: 1,
    dismissDirectorySearch: () => {},
    retireAdjacent: async () => {},
    closeAdjacentCandidate: async () => {},
    settleAdjacentToken: async () => {},
    saveVisible: async () => {
      events.push('save:start');
      const ok = options.saveVisible ? await options.saveVisible() : true;
      events.push(`save:${ok}`);
      return ok;
    },
    syncWindow: () => {},
    resetBoundaryPull: () => {},
    resetZoom: () => {},
    refreshTileResolution: () => {},
    closeDirectory: () => {},
    onBack: () => { events.push('onBack'); },
    onExitCancelled: () => { events.push('onExitCancelled'); },
  });
  return { instance, events };
}

test('[GREEN-CONTROL] TEST-0B-1: idle exit saves, closes, and invokes onBack exactly once', async () => {
  const { instance, events } = makeSurface({ busy: false });
  await instance.invokeExit('explicit');
  assert.deepEqual(events, ['save:start', 'save:true', 'close:start', 'close:end', 'onBack']);
});

test('[GREEN-CONTROL] TEST-0B-1: ordinary non-write busy state is cancellable and fires onBack exactly once', async () => {
  // Non-write busy work (no critical save/release in flight) can be cancelled while closing once.
  const { instance, events } = makeSurface({ busy: true });
  await instance.invokeExit('navigation');
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(events.filter((e) => e === 'onBack'), ['onBack'], 'cancellable non-write busy exit must invoke onBack exactly once');
  assert.ok(events.includes('close:start') && events.includes('close:end'), 'close() must still run and finish');
});

test('[GREEN-CONTROL] TEST-0B-1: re-entrant / duplicate exit() calls must not fire onBack more than once', async () => {
  const saveGate = Promise.withResolvers<boolean>();
  const { instance, events } = makeSurface({
    busy: false,
    saveVisible: () => saveGate.promise,
  });
  const first = instance.invokeExit('navigation');
  const second = instance.invokeExit('navigation');
  const third = instance.invokeExit('explicit');
  saveGate.resolve(true);
  await Promise.all([first, second, third]);
  assert.deepEqual(events.filter((e) => e === 'onBack'), ['onBack'], 're-entrant exit calls must invoke onBack at most once');
});

test('[RED-PROBE][M4-1] TEST-0B-1: critical release in flight while busy must NOT fire onBack before close completes', async () => {
  const releaseGate = Promise.withResolvers<void>();
  const { instance, events } = makeSurface({
    busy: true,
    closePromise: () => releaseGate.promise,
  });
  const task = instance.invokeExit('navigation');
  await Promise.resolve();
  const prematureBack = events.includes('onBack');
  releaseGate.resolve();
  await task;
  assert.equal(prematureBack, false, 'onBack must NOT run before critical close/release completes');
  assert.deepEqual(events.filter((e) => e === 'onBack'), ['onBack'], 'onBack must fire exactly once');
});

test('[RED-PROBE][M4-1] TEST-0B-1: swallowed release rejection while busy must NOT exit via onBack', async () => {
  const { instance, events } = makeSurface({
    busy: true,
    closePromise: async () => { throw new Error('RELEASE_REJECTED'); },
  });
  try {
    await instance.invokeExit('navigation');
  } catch (_) {
    // Rejecting exit explicitly is acceptable; exiting despite failed release is not.
  }
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(
    events.includes('onBack'),
    false,
    `failed release must NOT be swallowed with onBack (events=${JSON.stringify(events)})`,
  );
});

test('[RED-PROBE][M4-1] TEST-0B-1: saveVisible failure on explicit exit must notify onExitCancelled (no missed callback)', async () => {
  const { instance, events } = makeSurface({
    busy: false,
    saveVisible: async () => false,
  });
  await instance.invokeExit('explicit');
  assert.equal(events.includes('onBack'), false, 'failed save must not exit');
  assert.equal(
    events.includes('onExitCancelled'),
    true,
    `failed save on explicit exit must notify onExitCancelled (events=${JSON.stringify(events)})`,
  );
});
