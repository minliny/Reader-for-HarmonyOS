import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import {
  STRICT_ARKTS_UTIL_STUB,
  STRICT_CORE_NAPI_HOST_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  createRealCoreHarmonyIndexResolver,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  loadEts: true,
  stripEtsDecorators: true,
  resolve: createRealCoreHarmonyIndexResolver(import.meta.url),
  specifiers: new Map<string, string>([
    ['@kit.ArkTS', STRICT_ARKTS_UTIL_STUB],
    ['@kit.PerformanceAnalysisKit', STRICT_PERFORMANCE_KIT_STUB],
    ['libreader_core_napi.so', STRICT_CORE_NAPI_HOST_STUB],
  ]),
  suffixes: {
    '/ReaderRuntimeOwner': `
      export class ReaderRuntimeOwner {
        static currentOwner = undefined;
        static current() { return ReaderRuntimeOwner.currentOwner; }
        static isCurrent(owner) { return owner !== undefined && owner === ReaderRuntimeOwner.currentOwner; }
      }
    `,
  },
});

const { SourceOrchestrator } =
  await import('../../entry/src/main/ets/features/source/application/SourceOrchestrator.ts');
const { ReaderRuntimeOwner } =
  await import('../../entry/src/main/ets/app/ReaderRuntimeOwner.ts');
hooks.deregister();

test('SourceOrchestrator.setEnabled dispatches one atomic source.update.batch RPC through real SourceGateway and leaves snapshot untouched on failure', async () => {
  const n = 100;
  const sources = Array.from({ length: n }, (_, i) => ({
    sourceId: `src-${i}`, name: `S${i}`, baseUrl: `https://s${i}.test`, enabled: false, enabledExplore: false, sourceVersion: 'v1',
  }));
  let updateCalls = 0;
  let batchCalls = 0;
  let failBatch = false;
  let emitCount = 0;
  const fakeOwner = {
    currentLibraryActivationChecker: () => () => true,
    observeSourceManagementChanges: () => () => {},
    sourceManagementCatalogRevision: () => 0,
    supportsCoreCapability: () => false,
    request: async (method: string, params: Record<string, unknown> = {}) => {
      if (method === 'source.list') {
        return { data: { sources: sources.map(s => ({ ...s })) } };
      }
      if (method === 'source.update') {
        updateCalls += 1;
        throw new Error('unexpected single-source RPC in batch toggle');
      }
      if (method === 'source.update.batch') {
        batchCalls += 1;
        if (failBatch) throw new Error('boom');
        const updates = params['updates'] as Array<{ sourceId: string; enabled: boolean }>;
        const updatedEntries = updates.map(u => {
          const target = sources.find(s => s.sourceId === u.sourceId);
          if (target !== undefined) {
            target.enabled = u.enabled;
            target.sourceVersion = `v2-${u.sourceId}`;
          }
          return {
            sourceId: u.sourceId,
            name: target?.name ?? u.sourceId,
            baseUrl: target?.baseUrl ?? '',
            enabled: u.enabled,
            enabledExplore: false,
            sourceVersion: `v2-${u.sourceId}`,
          };
        });
        return { data: { updated: updates.length, changed: updates.length, sources: updatedEntries } };
      }
      return { data: { subscriptions: [] } };
    },
  };
  const previousOwner = (ReaderRuntimeOwner as unknown as { currentOwner: unknown }).currentOwner;
  (ReaderRuntimeOwner as unknown as { currentOwner: unknown }).currentOwner = fakeOwner;
  const orch = new SourceOrchestrator(fakeOwner as never);
  try {
    let lastSnap: { sources: Array<{ enabled: boolean }>; statusMessage?: string; listReadFailed?: boolean } | undefined;
    const emitEnabledCounts: number[] = [];
    orch.attach('["m",1,1]', () => true, (snap: { sources: Array<{ enabled: boolean }>; statusMessage?: string; listReadFailed?: boolean }) => {
      emitCount += 1;
      lastSnap = snap;
      emitEnabledCounts.push(snap.sources.filter((s) => s.enabled).length);
    });
    for (let i = 0; i < 10 && (lastSnap?.sources.length ?? 0) < n; i++) await setImmediate();
    assert.equal(lastSnap?.sources.length, n, `expected initial reload to populate ${n} sources (status=${lastSnap?.statusMessage}, failed=${lastSnap?.listReadFailed})`);
    const expected: Record<string, string> = {};
    for (const s of sources) expected[s.sourceId] = s.sourceVersion;
    emitCount = 0;
    emitEnabledCounts.length = 0;
    failBatch = true;
    const failed = await orch.setEnabled('["m",1,1]', sources.map(s => s.sourceId), true, false, expected, false);
    assert.equal(updateCalls, 0);
    assert.equal(batchCalls, 1);
    assert.equal(failed.updatedIds.length, 0);
    assert.equal(failed.failedCount, n);
    assert.equal(lastSnap?.sources.filter((s) => s.enabled).length, 0, 'failed batch must roll back with zero enabled rows');

    emitCount = 0;
    emitEnabledCounts.length = 0;
    batchCalls = 0;
    failBatch = false;
    const result = await orch.setEnabled('["m",1,1]', sources.map(s => s.sourceId), true, false, expected, false);
    assert.equal(updateCalls, 0);
    assert.equal(batchCalls, 1);
    assert.equal(result.updatedIds.length, n);
    assert.equal(result.failedCount, 0);
    assert.equal(emitCount, 1, `expected single atomic batch emit, got ${emitCount}`);
    assert.deepEqual(emitEnabledCounts, [n]);
  } finally {
    orch.detach('["m",1,1]');
    (ReaderRuntimeOwner as unknown as { currentOwner: unknown }).currentOwner = previousOwner;
  }
});
