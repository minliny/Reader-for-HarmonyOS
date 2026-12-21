import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  formatMangaTileFailureIdentity,
  isMangaTileFailureCurrent,
} from '../../entry/src/main/ets/features/manga/presentation/MangaControlPolicy.ts';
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

    const scrollMatch = raw.match(/\.onScrollIndex\(\(first: number, last: number\): void => \{([\s\S]*?)\}\)/);
    assert.ok(scrollMatch, 'onScrollIndex handler must exist');

    const scheduleStart = raw.indexOf('  private scheduleAnchorRestore(');
    const scheduleEnd = raw.indexOf('\n  private ordinal(', scheduleStart);
    assert.ok(scheduleStart > 0 && scheduleEnd > scheduleStart, 'scheduleAnchorRestore must exist');

    const errorStart = raw.indexOf('  private handleTileError(');
    const errorEnd = raw.indexOf('\n  private resetBoundaryPull(', errorStart);
    assert.ok(errorStart > 0 && errorEnd > errorStart, 'handleTileError must exist');

    const buildReadsFailedKeys =
      /!\(this\.failedTileKeys\.includes\(this\.tileKey\(\)\) && this\.isTileFailed\(this\.page, this\.region, this\.revision\)\)/.test(raw);
    const retryUsesCurrentFailure =
      /retryTile\(page, region, this\.isTileFailureCurrentAt\(page, region, this\.revision\)\)/.test(raw);
    const exitRechecksCurrent =
      /await this\.retireAdjacent\(this\.adjacent, true\);\s*\n\s*if \(!this\.current\(\)\) return;/.test(raw);

    const moduleSource = `
      import { formatMangaTileFailureIdentity } from '../presentation/MangaControlPolicy';
      const resolveMangaAnchorScrollOffset = (startY, _h, y) => startY + y;
      class MangaFrameCallback { constructor(cb) { this.cb = cb; } }
      export const staticChecks = {
        buildReadsFailedKeys: ${buildReadsFailedKeys},
        retryUsesCurrentFailure: ${retryUsesCurrentFailure},
        exitRechecksCurrent: ${exitRechecksCurrent},
      };
      export class MangaFinalPatchHarness {
        onScrollIndex(epoch, first, last) {
          ${scrollMatch[1]}
        }
        ${raw.slice(scheduleStart, scheduleEnd)}
        invokeScheduleAnchorRestore(anchor, attempt = 0) {
          return this.scheduleAnchorRestore(anchor, attempt);
        }
        ${raw.slice(errorStart, errorEnd)}
        invokeHandleTileError(page, region, uri, epoch) {
          return this.handleTileError(page, region, uri, epoch);
        }
      }
    `;
    return {
      format: 'module',
      source: stripTypeScriptTypes(moduleSource, { mode: 'strip', sourceUrl: parsed.href }),
      shortCircuit: true,
    };
  },
});

const { MangaFinalPatchHarness, staticChecks } = await import(
  '../../entry/src/main/ets/features/manga/ui/MangaReadingSurface.ets'
);
hooks.deregister();

test('Final Patch (P0): onScrollIndex allows open/switch restore while blocking pinch and layout-only restore', () => {
  const observed: string[] = [];
  const makeHost = (state: { pinching: boolean; pendingAnchorRestore: unknown; restore: unknown }) =>
    Object.assign(new MangaFinalPatchHarness(), {
      viewportEpoch: 3,
      ...state,
      usesContinuousFlow: () => true,
      observeContinuousRange: (f: number, l: number) => observed.push(`continuous:${f}-${l}`),
      observeRegion: (f: number, l: number) => observed.push(`region:${f}-${l}`),
    });

  makeHost({ pinching: false, pendingAnchorRestore: { page: 0, x: 0, y: 0 }, restore: { page: 0, x: 0, y: 0 } })
    .onScrollIndex(3, 0, 1);
  assert.deepEqual(observed, ['continuous:0-1']);

  makeHost({ pinching: true, pendingAnchorRestore: { page: 0, x: 0, y: 0 }, restore: { page: 0, x: 0, y: 0 } })
    .onScrollIndex(3, 1, 2);
  assert.deepEqual(observed, ['continuous:0-1']);

  makeHost({ pinching: false, pendingAnchorRestore: { page: 0, x: 0, y: 0 }, restore: undefined })
    .onScrollIndex(3, 2, 3);
  assert.deepEqual(observed, ['continuous:0-1']);
});

test('Final Patch (P1 #2): scheduleAnchorRestore clears pendingAnchorRestore and updates anchorLayoutKey after 4th failure', () => {
  let scrollAttempts = 0;
  let synced = 0;
  let flushed = 0;
  const host = Object.assign(new MangaFinalPatchHarness(), {
    pendingAnchorRestore: undefined as { page: number; x: number; y: number } | undefined,
    anchorRestoreGeneration: 0,
    viewportEpoch: 1,
    anchorLayoutKey: 'old-layout',
    explicitContinuousPage: undefined as number | undefined,
    explicitContinuousScrollY: undefined as number | undefined,
    controller: { pageGeometry: () => ({ width: 800, height: 1200, tileHeight: 1200 }) },
    current: () => true,
    currentLayoutKey: () => 'new-layout',
    displayHeight: () => 1200,
    unknownRowHeight: () => 800,
    usesContinuousFlow: () => true,
    pageStartOffsetVp: () => 0,
    readScrollYOffset: () => 0,
    syncAnchorToPreferredTile: () => { synced += 1; },
    flushPendingContinuousSave: () => { flushed += 1; },
    scroller: {
      scrollTo: () => {
        scrollAttempts += 1;
        throw new Error('detached');
      },
    },
    getUIContext: () => ({
      postFrameCallback: (cb: { cb: () => void }) => cb.cb(),
    }),
  });

  host.invokeScheduleAnchorRestore({ page: 2, x: 0, y: 0.25 }, 0);
  assert.equal(scrollAttempts, 4);
  assert.equal(host.pendingAnchorRestore, undefined);
  assert.equal(host.anchorLayoutKey, 'new-layout');
  assert.equal(synced, 1);
  assert.equal(flushed, 1);
});

test('Final Patch (P1 #1 + exit check): handleTileError bumps revision on new URI and static guards hold', () => {
  assert.equal(staticChecks.buildReadsFailedKeys, true);
  assert.equal(staticChecks.retryUsesCurrentFailure, true);
  assert.equal(staticChecks.exitRechecksCurrent, true);

  let currentUri = 'file:///tile-v1.png';
  const host = Object.assign(new MangaFinalPatchHarness(), {
    viewportEpoch: 5,
    generation: 2,
    revision: 10,
    adjacent: undefined,
    painted: { page: 0, region: 1 },
    paintedRegions: new Set<string>(['0:1']),
    failedTileIdentities: new Map<string, string>(),
    failedTileKeys: [] as string[],
    current: () => true,
    tileKeyOf: (p: number, r: number) => `${p}:${r}`,
    controller: { tile: () => ({ image: { fileUri: currentUri } }) },
  });

  host.invokeHandleTileError(0, 1, 'file:///tile-v1.png', 5);
  assert.deepEqual(host.failedTileKeys, ['0:1']);
  assert.equal(host.revision, 11);
  assert.equal(isMangaTileFailureCurrent(host.failedTileIdentities, '0:1', 2, 'file:///tile-v1.png'), true);

  currentUri = 'file:///tile-v2.png';
  host.invokeHandleTileError(0, 1, 'file:///tile-v2.png', 5);
  assert.deepEqual(host.failedTileKeys, ['0:1']);
  assert.equal(host.revision, 12);
  assert.equal(isMangaTileFailureCurrent(host.failedTileIdentities, '0:1', 2, 'file:///tile-v2.png'), true);
});
