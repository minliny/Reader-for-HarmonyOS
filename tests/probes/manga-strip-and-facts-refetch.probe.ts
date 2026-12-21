// Node pre-check only; native ArkUI rendering, scroll hit-testing, and touch remain UNVERIFIED.
// Source slice anchor in entry/src/main/ets/features/manga/ui/MangaReadingSurface.ets:
//   '  private ensureUpcomingContinuousFacts(' .. '  private observeContinuousRange('
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  resolveMangaRetryTargetTile,
  resolveVisibleMangaFailedTiles,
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
    '@kit.RemoteCommunicationKit': STRICT_EMPTY_RCP_STUB,
    'libreader_core_napi.so': STRICT_CORE_NAPI_HOST_STUB,
  },
  resolve: createRealCoreHarmonyIndexResolver(import.meta.url),
  load(url) {
    const parsed = new URL(url);
    if (parsed.protocol !== 'file:' || !parsed.pathname.endsWith('/MangaReadingSurface.ets')) return undefined;
    const raw = readFileSync(fileURLToPath(parsed), 'utf8');
    const start = raw.indexOf('  private ensureUpcomingContinuousFacts(');
    const end = raw.indexOf('  private observeContinuousRange(', start);
    assert.ok(start > 0 && end > start, 'ensureUpcomingContinuousFacts must exist');
    const moduleSource = `
      export class MangaFactsHarness {
        ${raw.slice(start, end)}
        requestFacts(controller, startPage, count) {
          return this.ensureUpcomingContinuousFacts(controller, startPage, count);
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
const { MangaFactsHarness } = await import(
  '../../entry/src/main/ets/features/manga/ui/MangaReadingSurface.ets'
);
hooks.deregister();

test('[RED-PROBE][NEW-A2-M7-1] same-page different-strip: offscreen failed strip 2:0 must not shadow active visible strip 2:6', () => {
  const input = {
    continuous: true,
    displayedOrdinal: 2,
    firstVisiblePage: 2,
    lastVisiblePage: 2,
    failedTileKeys: ['2:0', '2:6'],
    activeTileKeys: ['2:6'],
    preferredTile: { page: 2, region: 6 },
    visibleRowKeys: [{ page: 2, region: 6 }],
    tileErrorOf: (page: number, region: number) => (page === 2 && region === 6 ? 'MANGA_TILE_FAILED' : ''),
  };
  assert.deepEqual(
    resolveVisibleMangaFailedTiles(input),
    [{ page: 2, region: 6 }],
    'scrolled-off strip 2:0 on the same visible page must not be reported as visible failed tile',
  );
  assert.deepEqual(
    resolveMangaRetryTargetTile(input),
    { page: 2, region: 6 },
    'retry target must hit active failing strip 2:6 rather than scrolled-off strip 2:0',
  );
});

test('[RED-PROBE][NEW-A2-M7-2] second viewport range refetch: ensureUpcomingContinuousFacts must fetch page 96 after in-flight page 32 settles', async () => {
  const firstGate = Promise.withResolvers<boolean>();
  const fetchedRanges: Array<[number, number]> = [];
  const controller = {
    totalPages: 120,
    hasPageFact: () => false,
    ensurePageFacts: async (startPage: number, count: number) => {
      fetchedRanges.push([startPage, count]);
      if (startPage === 32) return firstGate.promise;
      return true;
    },
  };
  const harness = Object.assign(new MangaFactsHarness(), {
    ensuringFactsController: undefined,
    generation: 1,
    viewportEpoch: 1,
    restore: undefined,
    controller,
    current: (g: number) => g === 1,
    usesContinuousFlow: () => true,
    refreshTileResolution: () => {},
  });

  harness.requestFacts(controller, 32, 12);
  // User scrolls to page 96 while page 32 request is still in flight on the same controller.
  harness.requestFacts(controller, 96, 12);
  firstGate.resolve(true);
  await new Promise((r) => setTimeout(r, 20));

  assert.ok(
    fetchedRanges.some(([start]) => start === 96),
    `second viewport range starting at 96 must be refetched after page 32 settles (actual=${JSON.stringify(fetchedRanges)})`,
  );
});

// Native rendering, scroll hit-testing, and touch accuracy remain UNVERIFIED pending Stage 5 VM/device evidence.
