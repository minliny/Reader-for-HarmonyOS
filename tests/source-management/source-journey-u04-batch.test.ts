import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BookSource, SourceGroupCatalogData } from '../../entry/src/main/ets/common/SourceContracts.ts';
import type { SourceCatalogRowData } from '../../entry/src/main/ets/features/source/application/SourceCatalogPolicy.ts';
import type { SourceManagementSnapshot, SourceToggleBatchResult } from '../../entry/src/main/ets/features/source/application/SourceOrchestrator.ts';
import {
  buildSourceGroupMutationRequest,
  formatSourceStatusChipCount,
  sourceStatusChipAccessibilityText,
  syncSourceSelectionAfterBatchToggle,
} from '../../entry/src/main/ets/features/source/presentation/SourceBatchPolicy.ts';
import {
  READING_COMMON_SUFFIXES,
  STRICT_ARKTS_UTIL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

function makeSource(sourceId: string, enabled: boolean, sourceVersion: string, group?: string): BookSource {
  return {
    sourceId,
    name: `Source ${sourceId}`,
    baseUrl: `https://${sourceId}.example.test`,
    enabled,
    category: 'novel',
    group,
    order: 0,
    sourceVersion,
  } as BookSource;
}

function makeRow(source: BookSource, selected: boolean = true): SourceCatalogRowData {
  return { source, selected, batch: true, busy: false, blocked: false, scheme: 'day' };
}

test('SourceBatchPolicy caps status chip display at 99+ while preserving full exact count in accessibilityText', () => {
  assert.equal(formatSourceStatusChipCount(0), '0');
  assert.equal(formatSourceStatusChipCount(99), '99');
  assert.equal(formatSourceStatusChipCount(100), '99+');
  assert.equal(formatSourceStatusChipCount(999), '99+');
  assert.equal(formatSourceStatusChipCount(1000), '99+');

  assert.equal(sourceStatusChipAccessibilityText('全部', 99), '全部 99');
  assert.equal(sourceStatusChipAccessibilityText('全部', 100), '全部 100');
  assert.equal(sourceStatusChipAccessibilityText('已启用', 999), '已启用 999');
  assert.equal(sourceStatusChipAccessibilityText('已停用', 1000), '已停用 1000');
});

test('syncSourceSelectionAfterBatchToggle drops already-succeeded and stale/ineligible IDs while retaining failed eligible targets', () => {
  const s1After = makeSource('s1', true, 'v2');
  const s2After = makeSource('s2', false, 'v1');
  const s3After = makeSource('s3', true, 'v1');
  const rows = [makeRow(s1After), makeRow(s2After), makeRow(s3After)];

  // Partial failure when enabling [s1(disabled), s2(disabled)] with s3(already enabled) also in selection:
  // s1 succeeded -> drop; s3 already enabled (not eligible) -> drop; s2 failed & still disabled -> keep.
  const partial: SourceToggleBatchResult = {
    updatedIds: ['s1'],
    failedCount: 1,
    blocked: false,
    errorMessage: 'toggle failed on s2',
  };
  assert.deepEqual(
    syncSourceSelectionAfterBatchToggle(['s1', 's2', 's3'], partial, rows, true),
    ['s2'],
  );

  // Full completion clears succeeded IDs even in "全部" tab where rows remain visible.
  const full: SourceToggleBatchResult = {
    updatedIds: ['s1', 's3'],
    failedCount: 0,
    blocked: false,
  };
  assert.deepEqual(
    syncSourceSelectionAfterBatchToggle(['s1', 's3'], full, [makeRow(makeSource('s1', true, 'v2')), makeRow(makeSource('s3', true, 'v2'))], true),
    [],
  );

  // If failed target was deleted/filtered out during reload, it is not kept as a stale ID.
  assert.deepEqual(
    syncSourceSelectionAfterBatchToggle(['s1', 's-gone'], { updatedIds: ['s1'], failedCount: 1, blocked: false }, [makeRow(s1After)], true),
    [],
  );
});

test('buildSourceGroupMutationRequest attaches catalog revision, list revision, and expectedSourceVersions so SourceOrchestrator.editGroup rejects drifted batches with 0 writes', async () => {
  const catalog: SourceGroupCatalogData = {
    version: 1,
    revision: 7,
    groups: [{ groupId: 'g1', name: 'Group 1' }],
    memberships: [],
  };
  const s1 = makeSource('src-1', true, 'ver-1');
  const s2 = makeSource('src-2', false, 'ver-2');
  const snapshot: SourceManagementSnapshot = {
    sources: [s1, s2],
    subscriptions: [],
    subscriptionsLoading: false,
    subscriptionsLoaded: true,
    statusKind: 'idle',
    statusMessage: '',
    readGeneration: 1,
    listReadFailed: false,
    subscriptionListReadFailed: false,
    pendingBaselineSourceIds: [],
    catalog,
    revision: 12,
  };

  const req = buildSourceGroupMutationRequest('assign', snapshot, ['src-1', 'src-2'], 'g1');
  assert.ok(req);
  assert.equal(req.expectedRevision, 7);
  assert.equal(req.expectedListRevision, 12);
  assert.deepEqual(req.expectedSourceVersions, { 'src-1': 'ver-1', 'src-2': 'ver-2' });

  // Verify blocked or missing catalog returns undefined before dispatching.
  assert.equal(buildSourceGroupMutationRequest('assign', { ...snapshot, catalog: undefined }, ['src-1'], 'g1'), undefined);
  assert.equal(
    buildSourceGroupMutationRequest('assign', {
      ...snapshot,
      original: { blocked: true, busy: false, generation: 1, label: 'edit', message: 'pending', operationId: 'op-1' },
    }, ['src-1'], 'g1'),
    undefined,
  );

  // Wire into real SourceOrchestrator and prove drifted revision/sourceVersion triggers 0 writes.
  let mutateGroupCalls = 0;
  let currentSources = [s1, s2];
  let currentCatalog = catalog;
  const hooks = registerStrictHarmonyHooks({
    specifiers: {
      '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
      '@kit.ArkTS': STRICT_ARKTS_UTIL_STUB,
    },
    suffixes: {
      ...READING_COMMON_SUFFIXES,
      '/ReaderRuntimeOwner': `export class ReaderRuntimeOwner {
        static isCurrent() { return true; }
        observeSourceManagementChanges() { return () => {}; }
        sourceManagementCatalogRevision() { return 1; }
      }`,
      '/ReaderUIVerificationProbe': 'export const ReaderUIVerificationProbe = { enabled() { return false; }, emit() {} };',
      '/SourceGateway': `export class SourceGateway {
        constructor() {}
        originalMutationSnapshot() { return { blocked: false, busy: false, generation: 0, label: '', message: '' }; }
        async recoverOriginalMutation() { return this.originalMutationSnapshot(); }
        async loadSources() { return globalThis.__u04BatchSources.slice(); }
        async loadSourceGroupCatalog() { return globalThis.__u04BatchCatalog; }
        async listRuleSubscriptions() { return []; }
        async mutateSourceGroup() { globalThis.__u04BatchMutateCalls(); throw new Error('must not dispatch on drift'); }
      }`,
      '/RulesManagementGateway': `export class RulesManagementGateway {
        constructor() {}
        observeWrites() {}
        mutationSnapshot() { return { blocked: false, busy: false, generation: 0, label: '', message: '' }; }
        async hasPendingPersistedRecovery() { return false; }
        async recoverMutation() { return this.mutationSnapshot(); }
        async listRuleSubscriptions() { return []; }
      }`,
      '/SourceCheckSession': 'export class SourceCheckSession { updateSources() {} dispose() {} }',
    },
  });
  (globalThis as Record<string, unknown>).__u04BatchSources = currentSources;
  (globalThis as Record<string, unknown>).__u04BatchCatalog = currentCatalog;
  (globalThis as Record<string, unknown>).__u04BatchMutateCalls = () => { mutateGroupCalls += 1; };

  try {
    const { SourceOrchestrator } = await import('../../entry/src/main/ets/features/source/application/SourceOrchestrator.ts');
    const { ReaderRuntimeOwner } = await import('../../entry/src/main/ets/app/ReaderRuntimeOwner.ts');
    const orchestrator = new SourceOrchestrator(new ReaderRuntimeOwner());
    let latest!: SourceManagementSnapshot;
    orchestrator.attach('u04-batch', () => true, snap => { latest = snap; });
    await new Promise<void>(resolve => setImmediate(resolve));
    await new Promise<void>(resolve => setImmediate(resolve));

    const capturedReq = buildSourceGroupMutationRequest('assign', latest, ['src-1', 'src-2'], 'g1');
    assert.ok(capturedReq);

    // Simulate external source version drift via reload before groupMutation executes.
    (globalThis as Record<string, unknown>).__u04BatchSources = [
      makeSource('src-1', true, 'ver-1-drifted'),
      s2,
    ];
    await orchestrator.reload('u04-batch');

    const ok = await orchestrator.editGroup('u04-batch', capturedReq);
    assert.equal(ok, false);
    assert.equal(mutateGroupCalls, 0, 'drifted batch group assign must execute 0 gateway writes');
    orchestrator.detach('u04-batch');
  } finally {
    hooks.deregister();
    delete (globalThis as Record<string, unknown>).__u04BatchSources;
    delete (globalThis as Record<string, unknown>).__u04BatchCatalog;
    delete (globalThis as Record<string, unknown>).__u04BatchMutateCalls;
  }
});
