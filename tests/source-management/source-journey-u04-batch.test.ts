import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BookSource, SourceGroupCatalogData } from '../../entry/src/main/ets/common/SourceContracts.ts';
import {
  filterSourceGroups,
  formatSourceGroupCountLabel,
  projectSourceCatalog,
  resolveSourceGroupDraft,
  sourceGroupCounts,
  sourceGroupDisplayName,
  sourceGroupFilterHasMatches,
  sourceGroupMatchesQuery,
  sourceStatusCounts,
  type SourceCatalogRowData,
} from '../../entry/src/main/ets/features/source/application/SourceCatalogPolicy.ts';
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
        static isCurrent(owner) { return globalThis.__u04BatchOwnerCurrent === owner; }
        observeSourceManagementChanges() { return () => {}; }
        sourceManagementCatalogRevision() { return 1; }
      }`,
      '/ReaderUIVerificationProbe': 'export const ReaderUIVerificationProbe = { enabled() { return false; }, emit() {} };',
      '/SourceGateway': `export const MAX_SOURCE_UPDATE_BATCH_ITEMS = 5000;
      export class SourceGateway {
        constructor() {}
        originalMutationSnapshot() { return { blocked: false, busy: false, generation: 0, label: '', message: '' }; }
        async recoverOriginalMutation() { return this.originalMutationSnapshot(); }
        async loadSources() { return globalThis.__u04BatchSources.slice(); }
        async loadSourceGroupCatalog() { return globalThis.__u04BatchCatalog; }
        async listRuleSubscriptions() { return []; }
        async mutateSourceGroup() { globalThis.__u04BatchMutateCalls(); throw new Error('must not dispatch on drift'); }
      }`,
      '/RulesManagementGateway': `export class RulesMutationError extends Error {}
  export class RulesManagementGateway {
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
    const owner = new ReaderRuntimeOwner();
    (globalThis as Record<string, unknown>).__u04BatchOwnerCurrent = owner;
    const orchestrator = new SourceOrchestrator(owner);
    let latest!: SourceManagementSnapshot;
    orchestrator.attach('u04-batch', () => true, snap => { latest = snap; });
    await new Promise<void>(resolve => setImmediate(resolve));
    await new Promise<void>(resolve => setImmediate(resolve));

    const capturedReq = buildSourceGroupMutationRequest('assign', latest, ['src-1', 'src-2'], 'g1');
    assert.ok(capturedReq);

    // A retired owner alone cannot execute the captured group mutation.
    const retiredOwner = new ReaderRuntimeOwner();
    (globalThis as Record<string, unknown>).__u04BatchOwnerCurrent = retiredOwner;
    assert.equal((await orchestrator.editGroupWithOutcome('u04-batch', capturedReq)).ok, false);
    assert.equal(mutateGroupCalls, 0, 'retired owner must execute 0 gateway writes');
    (globalThis as Record<string, unknown>).__u04BatchOwnerCurrent = owner;

    // Simulate external source version drift via reload before groupMutation executes.
    (globalThis as Record<string, unknown>).__u04BatchSources = [
      makeSource('src-1', true, 'ver-1-drifted'),
      s2,
    ];
    await orchestrator.reload('u04-batch');

    const ok = (await orchestrator.editGroupWithOutcome('u04-batch', capturedReq)).ok;
    assert.equal(ok, false);
    assert.equal(mutateGroupCalls, 0, 'drifted batch group assign must execute 0 gateway writes');
    orchestrator.detach('u04-batch');
  } finally {
    hooks.deregister();
    delete (globalThis as Record<string, unknown>).__u04BatchSources;
    delete (globalThis as Record<string, unknown>).__u04BatchCatalog;
    delete (globalThis as Record<string, unknown>).__u04BatchMutateCalls;
    delete (globalThis as Record<string, unknown>).__u04BatchOwnerCurrent;
  }
});

test('group policy keeps all, ungrouped and entity-group projections aligned with status counts and group summary', () => {
  const sources: BookSource[] = [
    makeSource('a', true, 'v1'),
    makeSource('b', false, 'v1', 'Group'),
    makeSource('c', true, 'v1', 'Group'),
    makeSource('d', false, 'v1', 'Other'),
  ];
  sources[2] = { ...sources[2], category: 'comic', checkState: 'failed' };
  const catalog: SourceGroupCatalogData = {
    version: 1, revision: 4,
    groups: [{ groupId: 'g', name: 'Group' }, { groupId: 'h', name: 'Other' }, { groupId: 'empty', name: 'Empty' }],
    memberships: [
      { sourceId: 'a', groupId: '', locallyAssigned: false },
      { sourceId: 'b', groupId: 'g', locallyAssigned: true },
      { sourceId: 'c', groupId: 'g', locallyAssigned: false },
      { sourceId: 'd', groupId: 'h', locallyAssigned: true },
    ],
  };
  const projectIds = (filter: { group: string; adding: boolean; query: string; type: number }): string[] =>
    projectSourceCatalog(sources, catalog, { ...filter, status: 0 }, [], false, false, false, 'day')
      .rows.map(row => row.source.sourceId);
  const cases = [
    { group: '', adding: false, query: '', type: 0 },
    { group: 'ungrouped', adding: false, query: '', type: 0 },
    { group: 'ungrouped', adding: true, query: '', type: 0 },
    { group: 'g', adding: false, query: '', type: 0 },
    { group: 'g', adding: true, query: '', type: 0 },
    { group: 'h', adding: false, query: '', type: 0 },
    { group: 'empty', adding: false, query: '', type: 0 },
    { group: 'missing', adding: false, query: '', type: 0 },
    { group: '', adding: false, query: ' GROUP ', type: 0 },
    { group: '', adding: false, query: '', type: 2 },
    { group: 'g', adding: false, query: '', type: 2 },
    { group: 'g', adding: false, query: 'other', type: 0 },
  ];
  for (const entry of cases) {
    const projected = projectSourceCatalog(sources, catalog, {
      query: entry.query, status: 0, type: entry.type, group: entry.group, adding: entry.adding,
    }, [], false, false, false, 'day');
    const counts = sourceStatusCounts(sources, catalog, entry.query, entry.type, entry.group, entry.adding);
    assert.equal(counts.all, projected.rows.length, `status all must match projection for ${JSON.stringify(entry)}`);
    assert.equal(counts.enabled, projected.rows.filter(row => row.source.enabled).length);
    assert.equal(counts.disabled, projected.rows.filter(row => !row.source.enabled).length);
    assert.equal(counts.error, projected.rows.filter(row => row.source.checkState === 'failed').length);
  }
  assert.deepEqual(projectIds({ group: 'ungrouped', adding: false, query: '', type: 0 }), ['a']);
  assert.deepEqual(projectIds({ group: 'ungrouped', adding: true, query: '', type: 0 }), ['a']);
  assert.deepEqual(projectIds({ group: 'g', adding: false, query: '', type: 0 }), ['b', 'c']);
  assert.deepEqual(projectIds({ group: 'g', adding: true, query: '', type: 0 }), ['a', 'd']);
  assert.deepEqual(projectIds({ group: 'h', adding: false, query: '', type: 0 }), ['d']);
  assert.deepEqual(projectIds({ group: 'empty', adding: false, query: '', type: 0 }), []);
  assert.deepEqual(projectIds({ group: 'missing', adding: false, query: '', type: 0 }), []);
  assert.deepEqual(projectIds({ group: '', adding: false, query: ' GROUP ', type: 0 }), ['b', 'c']);
  assert.deepEqual(projectIds({ group: '', adding: false, query: '', type: 2 }), ['c']);
  assert.deepEqual(projectIds({ group: 'g', adding: false, query: '', type: 2 }), ['c']);
  assert.deepEqual(projectIds({ group: 'g', adding: false, query: 'other', type: 0 }), []);

  for (const group of ['ungrouped', 'g']) {
    const projected = projectSourceCatalog(sources, undefined, {
      query: '', status: 0, type: 0, group, adding: false,
    }, [], false, false, false, 'day');
    assert.deepEqual(projected, { rows: [], selected: [], enable: [], disable: [] });
    assert.deepEqual(sourceStatusCounts(sources, undefined, '', 0, group, false),
      { all: 0, enabled: 0, disabled: 0, error: 0 });
  }
  const summary = sourceGroupCounts(sources, catalog);
  assert.deepEqual({
    total: summary.total, enabled: summary.enabled,
    ungroupedTotal: summary.ungroupedTotal, ungroupedEnabled: summary.ungroupedEnabled,
  }, { total: 4, enabled: 2, ungroupedTotal: 1, ungroupedEnabled: 1 });
  assert.deepEqual(summary.byGroup.get('g'), { total: 2, enabled: 1 });
  assert.deepEqual(summary.byGroup.get('h'), { total: 1, enabled: 0 });
  assert.deepEqual(summary.byGroup.get('empty'), { total: 0, enabled: 0 });
});

test('group filter rows, count labels, display names and draft decisions share the grouping policy', () => {
  const groups = [
    { groupId: 'g', name: 'Group' },
    { groupId: 'fantasy', name: 'Fantasy' },
    { groupId: 'empty', name: 'Empty' },
  ];
  const catalog: SourceGroupCatalogData = { version: 1, revision: 2, groups, memberships: [] };
  assert.deepEqual(filterSourceGroups(catalog, ' fan ').map(row => row.groupId), ['fantasy']);
  assert.deepEqual(filterSourceGroups(catalog, '').map(row => row.groupId), ['g', 'fantasy', 'empty']);
  assert.deepEqual(filterSourceGroups(undefined, ''), []);
  assert.equal(sourceGroupMatchesQuery('全部分组', ''), true);
  assert.equal(sourceGroupMatchesQuery('全部分组', ' 全部 '), true);
  assert.equal(sourceGroupMatchesQuery('未分组', ' 未分组 '), true);
  assert.equal(sourceGroupMatchesQuery('Fantasy', 'FAN'), true);
  assert.equal(sourceGroupMatchesQuery('Fantasy', 'other'), false);
  assert.equal(sourceGroupFilterHasMatches(catalog, '未分组'), true);
  assert.equal(sourceGroupFilterHasMatches(catalog, 'fant'), true);
  assert.equal(sourceGroupFilterHasMatches(catalog, 'zzz'), false);
  assert.equal(sourceGroupFilterHasMatches(undefined, ''), true);
  assert.equal(sourceGroupFilterHasMatches(undefined, 'zzz'), false);
  assert.equal(formatSourceGroupCountLabel(3, 1), '共 3 个 · 已启用 1 个');
  assert.equal(formatSourceGroupCountLabel(0, 0), '共 0 个 · 已启用 0 个');
  assert.equal(sourceGroupDisplayName(catalog, 'ungrouped', '分组书源'), '未分组');
  assert.equal(sourceGroupDisplayName(catalog, 'g', '分组书源'), 'Group');
  assert.equal(sourceGroupDisplayName(catalog, 'missing', '已选分组'), '已选分组');
  assert.equal(sourceGroupDisplayName(undefined, 'ungrouped', '分组书源'), '未分组');
  assert.equal(sourceGroupDisplayName(undefined, 'g', '分组书源'), '分组书源');
  assert.deepEqual(resolveSourceGroupDraft('  ', groups), { name: '', error: '', canSave: false });
  assert.deepEqual(resolveSourceGroupDraft(' 全部分组 ', groups),
    { name: '全部分组', error: '该名称为系统保留名称', canSave: false });
  assert.deepEqual(resolveSourceGroupDraft('未分组', groups),
    { name: '未分组', error: '该名称为系统保留名称', canSave: false });
  assert.deepEqual(resolveSourceGroupDraft(' Group ', groups),
    { name: 'Group', error: '已存在同名分组', canSave: false });
  assert.deepEqual(resolveSourceGroupDraft(' Group ', groups, 'g'), { name: 'Group', error: '', canSave: true });
  assert.deepEqual(resolveSourceGroupDraft(' New ', groups), { name: 'New', error: '', canSave: true });
});
