import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BookSource, SourceCheckOutcome, SourceGroupCatalogData, SourceImportCandidate } from '../../entry/src/main/ets/common/SourceContracts.ts';
import {
  collectSourceExpectedVersions,
  createSourceGroupCountsCache,
  projectGroupedImportDetailRows,
  projectSourceCatalog, projectSourceRecoveryNotice, requireNewSource, resolveSourceCatalogLayerInteractive,
  resolveSourceFilterSheetLayout, sourceCatalogChanged, sourceCatalogKey,
  sourceCheckTone, sourceDisplayDomain, sourceFooterEnabled, sourceCatalogLayout, sourceDeleteCurrent,
  sourceDeleteVersionCurrent, type SourceDeleteRequest, sourceGroupAvailable, sourceGroupChanged, sourceGroupCounts,
  sourceGroupKey, sourceGroupNameError, sourceGroupRows, sourceLoginAccessibilityText, sourceMoreMenuActionEnabled,
  resolveSourceReviewEligibility, sourceReviewSelectedIds, sourceReviewSelectionPolicy, sourceRowActionEligibility, sourceStatusCounts, sourceVisibleSelection,
  sourceToggleNeedsRecovery,
  type SourceCatalogFilter, type SourceCatalogRowData, type SourceFooterAction, type SourceFooterState,
  type SourceMoreMenuAction, type SourceReviewPolicyInput,
} from '../../entry/src/main/ets/features/source/application/SourceCatalogPolicy.ts';
import {
  sourceCheckChanged, sourceCheckRows, type SourceCheckRow,
} from '../../entry/src/main/ets/features/source/application/SourceCheckRows.ts';
import { KeyedListRows, type KeyedListDiffOp } from '../../entry/src/main/ets/ui/foundation/ReaderKeyedListDiff.ts';

const catalog: SourceGroupCatalogData = {
  version: 1, revision: 7, groups: [{ groupId: 'g', name: 'Group' }, { groupId: 'h', name: 'Other' }],
  memberships: [
    { sourceId: 'a', groupId: 'g', locallyAssigned: true },
    { sourceId: 'b', groupId: '', locallyAssigned: false },
    { sourceId: 'c', groupId: 'g', locallyAssigned: false },
  ],
};
const sources: BookSource[] = ['a', 'b', 'c', 'd'].map((id) => ({
  sourceId: id, name: 'Source ' + id, baseUrl: 'https://' + id + '.example', category: id === 'c' ? 'comic' : 'novel',
  enabled: id === 'a', enabledExplore: true, checkState: id === 'b' ? 'failed' : 'passed',
}));
function project(filter: Partial<SourceCatalogFilter>, selection: string[], rows = sources) {
  return projectSourceCatalog(rows, catalog, { query: '', group: '', type: 0, status: 0, adding: false, ...filter },
    selection, true, false, false, 'day');
}
const commands: SourceFooterAction[] = [
  'batch', 'import', 'create', 'more', 'addMembers', 'all', 'cancel', 'enable', 'disable', 'group', 'check', 'delete', 'add', 'remove',
];
function enabled(patch: Partial<SourceFooterState>): SourceFooterAction[] {
  const state: SourceFooterState = {
    batch: true, detail: false, adding: false, ungrouped: false, busy: false, blocked: false,
    catalogReady: true, visible: 3, selected: 1, canEnable: true, canDisable: false, ...patch,
  };
  return commands.filter(action => sourceFooterEnabled(state, action));
}

test('short catalog viewports leave a touch target between scrollable filters and a bordered batch dock', () => {
  for (const viewport of [0, 80, 133, 134, 140, 160, 180, 190, 200, 255.5, 320, 480, 720]) {
    const layout = sourceCatalogLayout(viewport);
    const list = layout.height - layout.filterLimit - layout.footerLimit - 2 * layout.gap - 2;
    assert.ok(list >= 44, `list at ${viewport} has ${list}vp`);
    assert.ok(layout.filterLimit >= 44 && layout.footerLimit >= 44);
    assert.equal(layout.height > viewport, viewport < 134);
  }
  assert.deepEqual(sourceCatalogLayout(140), { height: 140, gap: 3, filterLimit: 44, footerLimit: 44 });
  assert.deepEqual(sourceCatalogLayout(720), { height: 720, gap: 10, filterLimit: 259, footerLimit: 288 });
});

test('catalog, empty, busy and unconfirmed states expose only valid entries', () => {
  assert.deepEqual(enabled({ batch: false }), ['batch', 'import', 'create', 'more']);
  assert.deepEqual(enabled({ batch: false, visible: 0 }), ['import', 'create', 'more']);
  assert.deepEqual(enabled({ batch: false, blocked: true }), ['batch', 'more']);
  assert.deepEqual(enabled({ batch: false, catalogReady: false }), ['batch', 'more']);
  assert.deepEqual(enabled({ busy: true, batch: false }), []);
  assert.deepEqual(enabled({ busy: true }), []);
  assert.deepEqual(enabled({ blocked: true }), ['all', 'cancel', 'check']);
  assert.deepEqual(enabled({ visible: 0, selected: 0 }), ['cancel']);
  assert.deepEqual(enabled({ selected: 0 }), ['all', 'cancel']);
  assert.deepEqual(enabled({ selected: 4 }), ['all', 'cancel']);
});

test('unknown writes keep independent checks available but cannot authorize a second write', () => {
  const pending = { blocked: true, canEnable: true, canDisable: true, selected: 2 };
  assert.deepEqual(enabled(pending), ['all', 'cancel', 'check']);
  assert.deepEqual(enabled({ ...pending, selected: 0 }), ['all', 'cancel']);
  assert.deepEqual(enabled({ ...pending, busy: true }), []);
});

test('catalog batch commands target only changed enabled states and require a live group catalog', () => {
  assert.deepEqual(enabled({}), ['all', 'cancel', 'enable', 'group', 'check', 'delete']);
  assert.deepEqual(enabled({ selected: 3, canEnable: false, canDisable: true }),
    ['all', 'cancel', 'disable', 'group', 'check', 'delete']);
  assert.deepEqual(enabled({ canDisable: true, catalogReady: false }),
    ['all', 'cancel', 'enable', 'disable', 'check', 'delete']);
});

test('group-only and add-member modes never leak catalog delete, unrelated writes, or moving out of ungrouped', () => {
  assert.deepEqual(enabled({ detail: true }), ['all', 'cancel', 'group', 'remove']);
  assert.deepEqual(enabled({ detail: true, ungrouped: true }), ['all', 'cancel', 'group']);
  assert.deepEqual(enabled({ detail: true, adding: true }), ['all', 'cancel', 'add']);
  assert.deepEqual(enabled({ detail: true, adding: true, blocked: true }), ['all', 'cancel']);
  assert.deepEqual(enabled({ detail: true, adding: true, selected: 0 }), ['all', 'cancel']);
  assert.deepEqual(enabled({ detail: true, batch: false }), ['batch', 'import', 'create', 'addMembers']);
  assert.deepEqual(enabled({ detail: true, batch: false, ungrouped: true }), ['batch', 'import', 'create']);
  assert.deepEqual(enabled({ detail: true, batch: false, catalogReady: false }), ['batch']);
  assert.deepEqual(enabled({ detail: true, batch: false, blocked: true }), ['batch']);
  assert.deepEqual(enabled({ detail: true, batch: false, busy: true }), []);
});

test('filter and select-all discard stale selections and never include other groups', () => {
  const group = project({ group: 'g' }, ['missing', 'd', 'c', 'b', 'c']);
  assert.deepEqual(group.selected, ['c']);
  assert.deepEqual(sourceVisibleSelection(group.rows), ['a', 'c']);
  assert.deepEqual(project({ group: 'ungrouped' }, ['a', 'b', 'c', 'd']).selected, ['b', 'd']);
  assert.deepEqual(project({ group: 'g', adding: true }, ['a', 'b', 'c', 'd']).selected, ['b', 'd']);
  assert.deepEqual(project({ query: ' SOURCE C ', type: 2, status: 2 }, ['a', 'b', 'c']).selected, ['c']);
  assert.deepEqual(project({ type: 1, status: 3 }, ['a', 'b', 'c']).selected, ['b']);
  const selected = project({}, ['a', 'b', 'c']);
  assert.deepEqual(selected.enable, ['b', 'c']);
  assert.deepEqual(selected.disable, ['a']);
  assert.deepEqual(sourceVisibleSelection(selected.rows), ['a', 'b', 'c', 'd']);
});

test('missing group facts do not turn the entire catalog into ungrouped sources or candidate members', () => {
  assert.equal(sourceGroupAvailable(undefined, ''), true);
  assert.equal(sourceGroupAvailable(undefined, 'ungrouped'), false);
  assert.equal(sourceGroupAvailable(catalog, 'deleted'), false);
  for (const group of ['ungrouped', 'g']) {
    for (const adding of [true, false]) {
      const result = projectSourceCatalog(sources, undefined, { query: '', group, type: 0, status: 0, adding },
        ['a', 'b', 'c'], true, false, false, 'day');
      assert.deepEqual(result, { rows: [], selected: [], enable: [], disable: [] });
    }
  }
  assert.equal(project({ group: 'deleted', adding: true }, []).rows.length, 0);
});

test('delete confirmation follows both revisions, the visible group and exact current selection', () => {
  const request: SourceDeleteRequest = { ids: ['b', 'd'], revision: 9, catalogRevision: catalog.revision,
    group: 'ungrouped', batch: true };
  const shown = project({ group: 'ungrouped' }, ['b', 'd']);
  assert.equal(sourceDeleteCurrent(request, shown, 9, catalog, 'ungrouped', true), true);
  assert.equal(sourceDeleteCurrent(request, shown, 10, catalog, 'ungrouped', true), false);
  assert.equal(sourceDeleteCurrent(request, shown, 9, undefined, 'ungrouped', true), false);
  assert.equal(sourceDeleteCurrent(request, shown, 9, { ...catalog, revision: 8 }, 'ungrouped', true), false);
  assert.equal(sourceDeleteCurrent(request, shown, 9, catalog, '', true), false);
  assert.equal(sourceDeleteCurrent(request, shown, 9, catalog, 'ungrouped', false), false);
  for (const reduced of [project({ group: 'ungrouped' }, ['b']),
    project({ group: 'ungrouped', status: 3 }, ['b', 'd'])]) {
    assert.equal(sourceDeleteCurrent(request, reduced, 9, catalog, 'ungrouped', true), false);
  }
  const single = { ...request, batch: false, ids: ['b'] };
  assert.equal(sourceDeleteCurrent(single, shown, 9, catalog, 'ungrouped', false), true);
  assert.equal(sourceDeleteCurrent({ ...single, ids: ['a'] }, shown, 9, catalog, 'ungrouped', false), false);
  assert.equal(sourceDeleteCurrent({ ...single, ids: [] }, shown, 9, catalog, 'ungrouped', false), false);
  assert.equal(sourceDeleteVersionCurrent(request, 9, { ...catalog, revision: 10 }), false);
  assert.equal(sourceDeleteVersionCurrent({ ...request, catalogRevision: undefined }, 9, undefined), false);
});

test('catalog snapshots keep stable IDs for identical refreshes and target only edited, selected or moved sources', () => {
  const store = new KeyedListRows<SourceCatalogRowData>();
  function publish(rows: SourceCatalogRowData[]) {
    const ops: KeyedListDiffOp[] = [];
    store.sync(rows, sourceCatalogKey, sourceCatalogChanged, (_snapshot, delta) => ops.push(...delta));
    return ops;
  }
  const first = project({}, []).rows;
  assert.deepEqual(publish(first), [{ type: 'reload' }]);
  const keys = first.map(row => store.renderKey(row));
  assert.deepEqual(publish(project({}, [], structuredClone(sources)).rows), []);
  const selected = project({}, ['c']).rows;
  assert.deepEqual(publish(selected), [{ type: 'change', index: 2, key: store.renderKey(selected[2]) }]);
  assert.notEqual(store.renderKey(selected[2]), keys[2]);
  assert.equal(store.renderKey(selected[1]), keys[1]);
  const renamed = structuredClone(selected);
  renamed[0].source.lastCheckSummary = 'New report';
  assert.deepEqual(publish(renamed), [{ type: 'change', index: 0, key: store.renderKey(renamed[0]) }]);
  assert.deepEqual(publish([renamed[3], ...renamed.slice(0, 3)]), [{ type: 'move', from: 3, to: 0 }]);
  assert.deepEqual(publish([renamed[3], renamed[0]]), [{ type: 'delete', index: 2, count: 2 }]);
  assert.deepEqual(publish([renamed[3], renamed[0], renamed[1]]), [
    { type: 'add', index: 2, count: 1, keys: [store.renderKey(renamed[1])] },
  ]);
  for (const patch of [{ busy: true }, { blocked: true }, { batch: false }, { scheme: 'night' }]) {
    assert.equal(sourceCatalogChanged(first[0], { ...first[0], ...patch }), true);
  }
});

test('a dispatched row toggle keeps unrelated rows stable and a retained recovery still blocks writes', () => {
  const original = {
    generation: 1, blocked: true, busy: true, method: 'source.update', writeStage: 'core' as const,
    confirmation: 'unknown' as const, label: '书源开关', canRetryOriginal: false, message: '',
    original: { method: 'source.update', params: { sourceId: 'a', enabled: false } },
  };
  assert.equal(sourceToggleNeedsRecovery(original, ['a']), false);
  assert.equal(sourceToggleNeedsRecovery(original, ['b']), true);
  assert.equal(sourceToggleNeedsRecovery({ ...original, busy: false }, ['a']), true);
  assert.equal(sourceToggleNeedsRecovery({ ...original, writeStage: 'cleanup' }, ['a']), true);
  const rows = (pending: string[]) => projectSourceCatalog(
    sources, catalog, { query: '', status: 0, type: 0, group: '', adding: false },
    [], false, false, false, 'day', pending,
  ).rows;
  const initial = rows([]);
  const afterA = rows(['a']);
  assert.deepEqual(afterA.filter((row, index) => sourceCatalogChanged(initial[index], row)).map(sourceCatalogKey), ['a']);
  const afterB = rows(['a', 'b']);
  assert.deepEqual(afterB.filter((row, index) => sourceCatalogChanged(afterA[index], row)).map(sourceCatalogKey), ['b']);
  assert.deepEqual(afterB.map(row => row.togglePending), [true, true, false, false]);
  assert.equal(afterB.some(row => row.busy || row.blocked), false);
});

test('other row menus stay usable during a live toggle while protected writes remain gated', () => {
  const original = {
    generation: 1, blocked: true, busy: true, method: 'source.update', writeStage: 'core' as const,
    confirmation: 'unknown' as const, label: '书源开关', canRetryOriginal: false, message: '',
    original: { method: 'source.update', params: { sourceId: 'a', enabled: false } },
  };
  const catalogState = { busy: false, blocked: true, catalogReady: true, detail: true, group: 'g' };
  const source = { loginUrl: 'https://book.example.test/session' };
  for (const pending of [['a', 'b'], ['a', 'b', 'c']]) {
    const live = { ...catalogState, awaitingToggleConfirmation: !sourceToggleNeedsRecovery(original, pending) };
    for (const action of ['check', 'edit', 'login']) {
      assert.equal(sourceRowActionEligibility(live, source, action).enabled, true, action);
    }
    for (const action of ['delete', 'moveGroup', 'removeGroup']) {
      assert.equal(sourceRowActionEligibility(live, source, action).enabled, false, action);
    }
  }
  const retained = { ...catalogState,
    awaitingToggleConfirmation: !sourceToggleNeedsRecovery({ ...original, busy: false }, ['a', 'b', 'c']) };
  assert.equal(sourceRowActionEligibility(retained, source, 'edit').enabled, false);
  assert.equal(sourceRowActionEligibility(retained, source, 'login').enabled, false);
  assert.equal(sourceRowActionEligibility(retained, source, 'check').enabled, true);
});

test('R5-10: footer keeps import and create openers enabled during a live toggle while write actions stay blocked', () => {
  const base = {
    batch: false, detail: false, adding: false, ungrouped: false, busy: false,
    blocked: true, catalogReady: true, visible: 2, selected: 1, canEnable: true, canDisable: true,
  };
  const live = { ...base, awaitingToggleConfirmation: true };
  assert.equal(sourceFooterEnabled(live, 'import'), true);
  assert.equal(sourceFooterEnabled(live, 'create'), true);
  assert.equal(sourceFooterEnabled(live, 'batch'), true);
  assert.equal(sourceFooterEnabled(live, 'more'), true);
  assert.equal(sourceFooterEnabled({ ...live, detail: true }, 'addMembers'), false);
  for (const action of ['add', 'group', 'remove', 'enable', 'disable', 'delete'] as const) {
    assert.equal(sourceFooterEnabled({ ...live, batch: true, adding: action === 'add', detail: action === 'add' || action === 'remove' }, action), false, action);
  }
  const retained = { ...base, awaitingToggleConfirmation: false };
  assert.equal(sourceFooterEnabled(retained, 'import'), false);
  assert.equal(sourceFooterEnabled(retained, 'create'), false);
});

test('group identity survives renames, count changes, and switching the import destination', () => {
  const rows = sourceGroupRows(catalog);
  assert.deepEqual(rows.map(row => row.count), [2, 0]);
  const next = sourceGroupRows(catalog, 'h');
  assert.equal(sourceGroupChanged(rows[0], next[0]), false);
  assert.equal(sourceGroupChanged(rows[1], next[1]), true);
  const renamed = { ...rows[0], name: 'Renamed' };
  assert.equal(sourceGroupKey(rows[0]), sourceGroupKey(renamed));
  assert.equal(sourceGroupChanged(rows[0], renamed), true);
  assert.equal(sourceGroupChanged(rows[0], { ...rows[0], count: 3 }), true);
});

test('report flattening distinguishes equal timestamps and repeated traces and appends without rebuilding older logs', () => {
  const report: SourceCheckOutcome = {
    sourceId: 'b', traceId: '', available: false, levelsPassed: [], durationMs: 10, hostEvidenceCount: 1,
    logs: [{ state: 0, message: 'x', timestampMs: 42 }, { state: 0, message: 'y', timestampMs: 42 }],
    report: { version: 1, traceId: '', inputDigest: '', mode: 'search', steps: [
      { level: 'L1', requested: true, executed: true, status: 'fail', durationMs: 8, reason: 'timeout' },
    ] },
  };
  const first = sourceCheckRows(sources, ['b'], [report]);
  const next = sourceCheckRows(sources, ['b'], [report, report]);
  assert.deepEqual(first.map(row => row.kind), ['source', 'report', 'step', 'log', 'log']);
  assert.equal(first[2].detail, '失败 · 请求超时');
  assert.equal(new Set(next.map(row => row.id)).size, next.length);
  const store = new KeyedListRows<SourceCheckRow>();
  const ops: KeyedListDiffOp[] = [];
  store.sync(first, row => row.id, sourceCheckChanged, () => {});
  store.sync(next, row => row.id, sourceCheckChanged, (_snapshot, delta) => ops.push(...delta));
  assert.deepEqual(ops, [{ type: 'add', index: 5, count: 4, keys: next.slice(5).map(row => store.renderKey(row)) }]);
});

test('create accepts exactly one supported novel or comic and rejects duplicates even during split catalog readback', () => {
  const candidate: SourceImportCandidate = {
    sourceId: 'new', index: 0, name: 'New', category: 'novel', supported: true, bookSource: {},
  };
  assert.doesNotThrow(() => requireNewSource([candidate], catalog, sources));
  assert.throws(() => requireNewSource([candidate, candidate], catalog, sources), /一个/);
  assert.throws(() => requireNewSource([{ ...candidate, supported: false }], catalog, sources), /小说或漫画/);
  assert.throws(() => requireNewSource([{ ...candidate, sourceId: 'a' }], catalog, []), /已存在/);
  assert.throws(() => requireNewSource([{ ...candidate, sourceId: 'd' }], catalog, sources), /已存在/);
});

test('status counts, domain formatting, check tones and group counts support redesigned UI', () => {
  assert.deepEqual(sourceStatusCounts(sources, catalog, '', 0, '', false), {
    all: 4, enabled: 1, disabled: 3, error: 1,
  });
  assert.deepEqual(sourceStatusCounts(sources, catalog, '', 2, 'g', false), {
    all: 1, enabled: 0, disabled: 1, error: 0,
  });
  assert.deepEqual(sourceStatusCounts(sources, undefined, '', 0, 'ungrouped', false), {
    all: 0, enabled: 0, disabled: 0, error: 0,
  });

  assert.equal(sourceDisplayDomain(' https://m.bqg99.cc/ '), 'm.bqg99.cc');
  assert.equal(sourceDisplayDomain('http://comic.example.org/app/v2/'), 'comic.example.org/app/v2');
  assert.equal(sourceDisplayDomain('  '), '');

  assert.equal(sourceCheckTone({ ...sources[0], checkState: 'checking' }), 'checking');
  assert.equal(sourceCheckTone({ ...sources[0], checkState: 'passed', checkLevels: ['L1', 'L2', 'L3', 'L4', 'L5'] }), 'good');
  assert.equal(sourceCheckTone({ ...sources[0], checkState: 'passed', checkLevels: ['L1', 'L2'] }), 'partial');
  assert.equal(sourceCheckTone({ ...sources[0], checkState: 'failed', checkLevels: ['L1', 'L2', 'L3', 'L4'] }), 'deepFail');
  assert.equal(sourceCheckTone({ ...sources[0], checkState: 'failed', checkMessage: 'L5 内容提取为空' }), 'deepFail');
  assert.equal(sourceCheckTone({ ...sources[0], checkState: 'failed', checkLevels: ['L1'] }), 'earlyFail');
  assert.equal(sourceCheckTone({ ...sources[0], checkState: 'unchecked' }), 'unchecked');

  const summary = sourceGroupCounts(sources, catalog);
  assert.equal(summary.total, 4);
  assert.equal(summary.enabled, 1);
  assert.equal(summary.ungroupedTotal, 2);
  assert.equal(summary.ungroupedEnabled, 0);
  assert.deepEqual(summary.byGroup.get('g'), { total: 2, enabled: 1 });
  assert.deepEqual(summary.byGroup.get('h'), { total: 0, enabled: 0 });

  const first = project({}, []).rows;
  const loginChanged = structuredClone(first[0]);
  loginChanged.source.loginState = 'verified';
  assert.equal(sourceCatalogChanged(first[0], loginChanged), true);
  const levelChanged = structuredClone(first[0]);
  levelChanged.source.checkLevels = ['L1', 'L2'];
  assert.equal(sourceCatalogChanged(first[0], levelChanged), true);

  assert.equal(sourceGroupNameError('  ', catalog.groups), '');
  assert.equal(sourceGroupNameError('全部分组', catalog.groups), '该名称为系统保留名称');
  assert.equal(sourceGroupNameError('未分组', catalog.groups), '该名称为系统保留名称');
  assert.equal(sourceGroupNameError('Group', catalog.groups), '已存在同名分组');
  assert.equal(sourceGroupNameError('Group', catalog.groups, 'g'), '');
  assert.equal(sourceGroupNameError('NewGroup', catalog.groups), '');
});

test('H3: projectSourceRecoveryNotice unifies pageMessage, recoveryView, and recoveryOverlay fields', () => {
  const unblocked = projectSourceRecoveryNotice({
    statusMessage: '已保存 2 个书源',
    recoveryWarning: false,
    original: {
      blocked: false, busy: false, generation: 4, operationId: 'op-0', message: 'stale', canRetryOriginal: true,
    },
  });
  assert.equal(unblocked.blocked, false);
  assert.equal(unblocked.pageMessage, '已保存 2 个书源');

  const blockedWithWarning = projectSourceRecoveryNotice({
    statusMessage: '核对失败',
    recoveryWarning: true,
    original: {
      blocked: true, busy: false, generation: 9, operationId: 'op-9', message: '', canRetryOriginal: true,
    },
  });
  assert.equal(blockedWithWarning.blocked, true);
  assert.equal(blockedWithWarning.pageMessage, '');
  assert.equal(blockedWithWarning.message, '核对失败');
  assert.equal(blockedWithWarning.canRetry, true);
  assert.equal(blockedWithWarning.canRetryOriginal, true);
  assert.equal(blockedWithWarning.secondaryActionLabel, '继续原操作');
  assert.equal(blockedWithWarning.generation, 9);
  assert.equal(blockedWithWarning.operationId, 'op-9');
  assert.equal(blockedWithWarning.originalBusy, false);

  const blockedFallback = projectSourceRecoveryNotice({
    statusMessage: '普通提示',
    recoveryWarning: false,
    original: {
      blocked: true, busy: true, generation: 11, operationId: '', message: '', canRetryOriginal: false,
    },
  });
  assert.equal(blockedFallback.pageMessage, '普通提示');
  assert.equal(blockedFallback.message, '上次操作结果尚未确认');
  assert.equal(blockedFallback.canRetry, false);
  assert.equal(blockedFallback.canRetryOriginal, false);
  assert.equal(blockedFallback.secondaryActionLabel, '');
  assert.equal(blockedFallback.originalBusy, true);
});

test('H3: sourceRowActionEligibility and sourceMoreMenuActionEnabled enforce consistent write/catalog gates', () => {
  const baseRowState = { busy: false, blocked: false, catalogReady: true, detail: false, group: '' };
  assert.deepEqual(sourceRowActionEligibility(baseRowState, {}, 'login'), {
    visible: false, enabled: false, label: '登录认证',
  });
  assert.deepEqual(sourceRowActionEligibility(baseRowState, { loginUrl: 'https://a.example/login' }, 'login'), {
    visible: true, enabled: true, label: '登录认证',
  });
  assert.deepEqual(sourceRowActionEligibility({ ...baseRowState, blocked: true }, { loginUrl: 'https://a.example/login' }, 'check'), {
    visible: true, enabled: true, label: '检测书源',
  });
  assert.deepEqual(sourceRowActionEligibility({ ...baseRowState, blocked: true }, {}, 'edit'), {
    visible: true, enabled: false, label: '编辑规则',
  });
  assert.deepEqual(sourceRowActionEligibility({ ...baseRowState, blocked: true }, {}, 'delete'), {
    visible: true, enabled: false, label: '删除书源',
  });
  assert.deepEqual(sourceRowActionEligibility({ ...baseRowState, catalogReady: false }, {}, 'moveGroup'), {
    visible: false, enabled: false, label: '移至分组',
  });
  assert.deepEqual(sourceRowActionEligibility({ ...baseRowState, detail: true, group: 'ungrouped' }, {}, 'moveGroup'), {
    visible: true, enabled: true, label: '归组',
  });
  assert.deepEqual(sourceRowActionEligibility({ ...baseRowState, detail: true, group: 'ungrouped' }, {}, 'removeGroup'), {
    visible: false, enabled: false, label: '移出当前分组',
  });
  assert.deepEqual(sourceRowActionEligibility({ ...baseRowState, detail: true, group: 'g' }, {}, 'moveGroup'), {
    visible: true, enabled: true, label: '移到其他分组',
  });
  assert.deepEqual(sourceRowActionEligibility({ ...baseRowState, detail: true, group: 'g' }, {}, 'removeGroup'), {
    visible: true, enabled: true, label: '移出当前分组',
  });
  assert.deepEqual(sourceRowActionEligibility({ ...baseRowState, busy: true }, {}, 'check'), {
    visible: true, enabled: false, label: '检测书源',
  });
  assert.deepEqual(sourceRowActionEligibility(baseRowState, {}, 'unknown-action'), {
    visible: false, enabled: false, label: '',
  });

  const menuActions: SourceMoreMenuAction[] = ['subscriptions', 'groups', 'batch-check', 'create', 'export'];
  const footerBase: SourceFooterState = {
    batch: false, detail: false, adding: false, ungrouped: false, busy: false, blocked: false,
    catalogReady: true, visible: 1, selected: 0, canEnable: false, canDisable: false,
  };
  assert.deepEqual(menuActions.filter(a => sourceMoreMenuActionEnabled(footerBase, true, a)),
    ['subscriptions', 'groups', 'batch-check', 'create', 'export']);
  assert.deepEqual(menuActions.filter(a => sourceMoreMenuActionEnabled(footerBase, false, a)),
    ['subscriptions', 'groups', 'create']);
  assert.deepEqual(menuActions.filter(a => sourceMoreMenuActionEnabled({ ...footerBase, blocked: true }, true, a)),
    ['subscriptions', 'groups', 'batch-check', 'export']);
  assert.deepEqual(menuActions.filter(a => sourceMoreMenuActionEnabled({ ...footerBase, catalogReady: false }, true, a)),
    ['subscriptions', 'groups', 'batch-check', 'export']);
  assert.deepEqual(menuActions.filter(a => sourceMoreMenuActionEnabled({ ...footerBase, detail: true }, true, a)), []);
  assert.deepEqual(menuActions.filter(a => sourceMoreMenuActionEnabled({ ...footerBase, busy: true }, true, a)), []);
});

test('H3: sourceReviewSelectionPolicy distinguishes selectable vs default-selected rows', () => {
  assert.deepEqual(sourceReviewSelectionPolicy(undefined), { selectableIds: [], defaultSelectedIds: [] });
  const policy = sourceReviewSelectionPolicy({
    changes: [
      { sourceId: 's-add', name: 'Add', kind: 'added' },
      { sourceId: 's-upd', name: 'Upd', kind: 'update' },
      { sourceId: 's-conf-resolved', name: 'Conf1', kind: 'conflict' },
      { sourceId: 's-conf-unresolved', name: 'Conf2', kind: 'conflict' },
      { sourceId: 's-rem', name: 'Rem', kind: 'removedRemote' },
      { sourceId: 's-local', name: 'Loc', kind: 'localOnly' },
      { sourceId: 's-same', name: 'Same', kind: 'unchanged' },
    ],
    conflicts: [{ sourceId: 's-conf-resolved' }],
  });
  assert.deepEqual(policy.selectableIds, ['s-add', 's-upd', 's-conf-resolved']);
  assert.deepEqual(policy.defaultSelectedIds, ['s-add', 's-upd']);
});

test('sourceReviewSelectionPolicy fails closed for cross-kind, duplicate, blank and unresolved conflict rows', () => {
  assert.deepEqual(resolveSourceReviewEligibility(undefined),
    { selectableIds: [], defaultSelectedIds: [], conflictIds: [], valid: false });
  assert.deepEqual(resolveSourceReviewEligibility({ changes: [], conflicts: [] }),
    { selectableIds: [], defaultSelectedIds: [], conflictIds: [], valid: true });
  assert.deepEqual(sourceReviewSelectedIds(undefined, ['s-add']), []);

  const crossKindNonSelectable: SourceReviewPolicyInput = {
    changes: [
      { sourceId: 's-rem', name: 'Rem', kind: 'removedRemote' },
      { sourceId: 's-local', name: 'Loc', kind: 'localOnly' },
      { sourceId: 's-same', name: 'Same', kind: 'unchanged' },
    ],
    conflicts: [{ sourceId: 's-rem' }, { sourceId: 's-local' }, { sourceId: 's-same' }],
  };
  assert.deepEqual(sourceReviewSelectionPolicy(crossKindNonSelectable),
    { selectableIds: [], defaultSelectedIds: [] });
  const crossKindEligibility = resolveSourceReviewEligibility(crossKindNonSelectable);
  assert.equal(crossKindEligibility.valid, false);
  assert.deepEqual(crossKindEligibility.conflictIds, []);

  const crossKindUpdate: SourceReviewPolicyInput = {
    changes: [{ sourceId: 's-upd', name: 'Upd', kind: 'update' }],
    conflicts: [{ sourceId: 's-upd' }],
  };
  assert.deepEqual(sourceReviewSelectionPolicy(crossKindUpdate),
    { selectableIds: ['s-upd'], defaultSelectedIds: ['s-upd'] });
  const crossKindUpdateEligibility = resolveSourceReviewEligibility(crossKindUpdate);
  assert.equal(crossKindUpdateEligibility.valid, false);
  assert.deepEqual(crossKindUpdateEligibility.conflictIds, []);

  const duplicateEntries: SourceReviewPolicyInput = {
    changes: [
      { sourceId: 's-add', name: 'Add1', kind: 'added' },
      { sourceId: 's-add', name: 'Add2', kind: 'added' },
      { sourceId: 's-conf', name: 'Conf', kind: 'conflict' },
    ],
    conflicts: [{ sourceId: 's-conf' }, { sourceId: 's-conf' }],
  };
  assert.deepEqual(sourceReviewSelectionPolicy(duplicateEntries),
    { selectableIds: [], defaultSelectedIds: [] });
  assert.equal(resolveSourceReviewEligibility(duplicateEntries).valid, false);

  const blankEntries: SourceReviewPolicyInput = {
    changes: [{ sourceId: '   ', name: 'Blank', kind: 'added' }],
    conflicts: [{ sourceId: '  ' }],
  };
  assert.deepEqual(sourceReviewSelectionPolicy(blankEntries),
    { selectableIds: [], defaultSelectedIds: [] });
  assert.equal(resolveSourceReviewEligibility(blankEntries).valid, false);

  const unresolvedConflict: SourceReviewPolicyInput = {
    changes: [{ sourceId: 's-conf', name: 'Conf', kind: 'conflict' }],
    conflicts: [],
  };
  assert.deepEqual(sourceReviewSelectionPolicy(unresolvedConflict),
    { selectableIds: [], defaultSelectedIds: [] });
  assert.equal(resolveSourceReviewEligibility(unresolvedConflict).valid, true);

  const resolvedReview: SourceReviewPolicyInput = {
    changes: [
      { sourceId: 's-add', name: 'Add', kind: 'added' },
      { sourceId: 's-conf', name: 'Conf', kind: 'conflict' },
      { sourceId: 's-rem', name: 'Rem', kind: 'removedRemote' },
    ],
    conflicts: [{ sourceId: 's-conf' }],
  };
  const resolved = resolveSourceReviewEligibility(resolvedReview);
  assert.equal(resolved.valid, true);
  assert.deepEqual(resolved.conflictIds, ['s-conf']);
  assert.deepEqual(resolved.selectableIds, ['s-add', 's-conf']);
  assert.deepEqual(resolved.defaultSelectedIds, ['s-add']);
  assert.deepEqual(sourceReviewSelectedIds(resolvedReview, ['s-rem', 's-conf', 's-add', 's-conf', 'ghost']),
    ['s-conf', 's-add']);
});

test('sourceGroupCounts cache computes once per snapshot and sourceGroupChanged detects enabled-count updates', () => {
  let calls = 0;
  const cachedCounts = createSourceGroupCountsCache((list, cat) => {
    calls += 1;
    return sourceGroupCounts(list, cat);
  });

  const firstSummary = cachedCounts(sources, catalog);
  const repeatedSummary = cachedCounts(sources, catalog);
  assert.equal(calls, 1);
  assert.equal(repeatedSummary, firstSummary);

  const rowsA = sourceGroupRows(catalog, '', firstSummary);
  assert.deepEqual(rowsA.map(r => [r.groupId, r.count, r.enabled]), [
    ['g', 2, 1],
    ['h', 0, 0],
  ]);

  const toggledSources = sources.map(s => (s.sourceId === 'c' ? { ...s, enabled: true } : s));
  const nextSummary = cachedCounts(toggledSources, catalog);
  assert.equal(calls, 2);
  const rowsB = sourceGroupRows(catalog, '', nextSummary);
  assert.deepEqual(rowsB.map(r => [r.groupId, r.count, r.enabled]), [
    ['g', 2, 2],
    ['h', 0, 0],
  ]);

  const store = new KeyedListRows<ReturnType<typeof sourceGroupRows>[number]>();
  const ops: KeyedListDiffOp[] = [];
  store.sync(rowsA, sourceGroupKey, sourceGroupChanged, () => {});
  store.sync(rowsB, sourceGroupKey, sourceGroupChanged, (_snap, delta) => ops.push(...delta));
  assert.deepEqual(ops, [{ type: 'change', index: 0, key: store.renderKey(rowsB[0]) }]);
});

test('resolveSourceCatalogLayerInteractive keeps under-layer and moving layers non-interactive until pop finishes', () => {
  assert.equal(resolveSourceCatalogLayerInteractive('catalog', 'catalog', false), true);
  assert.equal(resolveSourceCatalogLayerInteractive('groups', 'catalog', true), false);
  assert.equal(resolveSourceCatalogLayerInteractive('groups', 'catalog', false), false);
  assert.equal(resolveSourceCatalogLayerInteractive('catalog', 'catalog', true), false);
  assert.equal(resolveSourceCatalogLayerInteractive('group-detail', 'group-detail', false), true);
  assert.equal(resolveSourceCatalogLayerInteractive('group-detail', 'group-detail', true), false);
  assert.equal(resolveSourceCatalogLayerInteractive('groups', 'group-detail', true), false);
});

test('resolveSourceFilterSheetLayout bounds virtualized group list across phone, tablet, compact keyboard, and large font', () => {
  const phone = resolveSourceFilterSheetLayout(800, 28, 1);
  assert.equal(phone.maxSurfaceHeight, 624);
  assert.ok(phone.listMaxHeight >= 220 && phone.listMaxHeight <= 360);
  assert.ok(phone.listMaxHeight + 350 <= phone.maxSurfaceHeight);

  const tablet = resolveSourceFilterSheetLayout(1000, 20, 1);
  assert.equal(tablet.maxSurfaceHeight, 780);
  assert.equal(tablet.listMaxHeight, 360);
  assert.ok(tablet.listMaxHeight + 342 <= tablet.maxSurfaceHeight);

  const keyboardOpen = resolveSourceFilterSheetLayout(460, 0, 1);
  assert.equal(keyboardOpen.maxSurfaceHeight, 434);
  assert.equal(keyboardOpen.listMaxHeight, 96);
  assert.ok(keyboardOpen.listMaxHeight + 338 <= keyboardOpen.maxSurfaceHeight);

  const extremeTiny = resolveSourceFilterSheetLayout(360, 0, 1);
  assert.equal(extremeTiny.maxSurfaceHeight, 360);
  assert.equal(extremeTiny.listMaxHeight, 22);
  assert.ok(extremeTiny.listMaxHeight + 338 <= extremeTiny.maxSurfaceHeight);

  const largeFont = resolveSourceFilterSheetLayout(800, 28, 1.4);
  assert.ok(largeFont.listMaxHeight >= 96 && largeFont.listMaxHeight < phone.listMaxHeight);
  assert.ok(largeFont.listMaxHeight + 478 <= largeFont.maxSurfaceHeight);

  // Compact IME-open mode deducts inline footer spacing (Column space 12 + unscaled top padding 8)
  // without forcing a 120vp minimum height floor.
  const imeCompact = resolveSourceFilterSheetLayout(460, 0, 1, true);
  assert.equal(imeCompact.maxSurfaceHeight, 434);
  assert.equal(imeCompact.listMaxHeight, 88);
  assert.ok(imeCompact.listMaxHeight < keyboardOpen.listMaxHeight);
  assert.ok(imeCompact.listMaxHeight < 120);

  const imeTiny = resolveSourceFilterSheetLayout(360, 0, 1, true);
  assert.equal(imeTiny.maxSurfaceHeight, 360);
  assert.equal(imeTiny.listMaxHeight, 14);
  assert.ok(imeTiny.listMaxHeight < extremeTiny.listMaxHeight);
  assert.ok(imeTiny.listMaxHeight < 120);

  const imeLargeFont = resolveSourceFilterSheetLayout(460, 0, 1.4, true);
  assert.equal(imeLargeFont.listMaxHeight, 0);
});

test('resolveSourceCatalogLayerInteractive covers groups, import, and create return paths symmetrically', () => {
  for (const activePane of ['groups', 'import', 'subscriptions', 'editor']) {
    assert.equal(resolveSourceCatalogLayerInteractive(activePane, 'catalog', true), false);
    assert.equal(resolveSourceCatalogLayerInteractive(activePane, 'catalog', false), false);
  }
  assert.equal(resolveSourceCatalogLayerInteractive('catalog', 'catalog', true), false);
  assert.equal(resolveSourceCatalogLayerInteractive('catalog', 'catalog', false), true);
});

test('projectGroupedImportDetailRows uses single results source without duplicating failures', () => {
  assert.deepEqual(projectGroupedImportDetailRows(undefined, 1), []);

  const partial = projectGroupedImportDetailRows({
    revision: 2,
    addedCount: 1,
    updatedCount: 1,
    failedCount: 2,
    sourceIds: ['https://a.example/', 'https://b.example/'],
    results: [
      { index: 0, sourceId: 'https://a.example/', status: 'imported', name: 'Source A', groupId: '', locallyAssigned: false },
      { index: 1, sourceId: 'https://b.example/', status: 'imported', name: 'Source B', groupId: 'g1', locallyAssigned: true },
      { index: 2, sourceId: 'https://c.example/', status: 'failed', error: '规则格式无效' },
      { index: 3, sourceId: '', status: 'failed', error: '' },
    ],
    failures: [
      { index: 2, sourceId: 'https://c.example/', message: '规则格式无效' },
      { index: 3, sourceId: '', message: '失败' },
    ],
  }, 5);

  assert.equal(partial.length, 4);
  assert.deepEqual(partial.map(r => [r.title, r.statusLabel, r.failed]), [
    ['Source A', '已导入', false],
    ['Source B', '已导入', false],
    ['https://c.example/', '规则格式无效', true],
    ['第 4 项', '失败', true],
  ]);
  assert.ok(partial.every(r => r.generation === 5));
});

test('sourceLoginAccessibilityText keeps unknown loginState honest and never announces 未登录', () => {
  const unknownUndefined = sourceLoginAccessibilityText('示例书源', undefined);
  const unknownExplicit = sourceLoginAccessibilityText('示例书源', 'unknown');
  assert.equal(unknownUndefined.includes('未登录'), false);
  assert.equal(unknownExplicit.includes('未登录'), false);
  assert.ok(unknownUndefined.includes('示例书源') && unknownUndefined.includes('登录'));
  assert.equal(unknownUndefined, unknownExplicit);

  assert.equal(sourceLoginAccessibilityText('示例书源', 'verified'), '已登录，打开 示例书源 登录页');
  assert.equal(sourceLoginAccessibilityText('示例书源', 'expired'), '需登录验证，打开 示例书源 登录页');
});

test('P1-G: collectSourceExpectedVersions captures non-empty versions for single and batch toggles', () => {
  const list: BookSource[] = [
    { sourceId: 's1', name: 'S1', baseUrl: 'https://s1.example', category: 'novel', enabled: true, enabledExplore: true, sourceVersion: '  v1  ' },
    { sourceId: 's2', name: 'S2', baseUrl: 'https://s2.example', category: 'novel', enabled: true, enabledExplore: true, sourceVersion: '   ' },
    { sourceId: 's3', name: 'S3', baseUrl: 'https://s3.example', category: 'novel', enabled: false, enabledExplore: true, sourceVersion: 'v3' },
  ];
  assert.deepEqual(collectSourceExpectedVersions([list[0]]), { s1: 'v1' });
  assert.deepEqual(collectSourceExpectedVersions(list, ['s1', 's2', 's3']), { s1: 'v1', s3: 'v3' });
  assert.deepEqual(collectSourceExpectedVersions(list, ['s2']), {});
});

test('P-P0-3: sourceToggleNeedsRecovery recognizes active source.update.batch only when every target is pending', () => {
  const base = {
    generation: 1,
    busy: true,
    confirmation: 'unknown' as const,
    label: '批量书源开关',
    method: 'source.update.batch',
    message: '',
    blocked: true,
    canRetryOriginal: false,
    writeStage: 'core' as const,
    original: {
      method: 'source.update.batch',
      params: { updates: [{ sourceId: 's1', enabled: true }, { sourceId: 's2', enabled: true }] },
    },
  };
  assert.equal(sourceToggleNeedsRecovery(base, ['s1', 's2']), false);
  assert.equal(sourceToggleNeedsRecovery(base, ['s1']), true);
  assert.equal(sourceToggleNeedsRecovery({ ...base, busy: false }, ['s1', 's2']), true);
  assert.equal(sourceToggleNeedsRecovery({ ...base, writeStage: 'cleanup' }, ['s1', 's2']), true);
  assert.equal(sourceToggleNeedsRecovery({ ...base, original: { method: 'source.update.batch', params: { updates: [] } } }, ['s1', 's2']), true);
});
