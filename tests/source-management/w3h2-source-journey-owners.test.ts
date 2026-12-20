import assert from 'node:assert/strict';
import { test } from 'node:test';
import type {
  BookSource,
  SourceCheckOutcome,
  SourceGroupCatalogData,
  SourceGroupedImportOutcome,
  SourceImportCandidate,
} from '../../entry/src/main/ets/common/SourceContracts.ts';
import type {
  ManagedRuleSubscription,
  RuleSourceChange,
} from '../../entry/src/main/ets/common/RulesManagementContracts.ts';
import type { SourceCatalogRowData } from '../../entry/src/main/ets/features/source/application/SourceCatalogPolicy.ts';
import type {
  SourceCommitImportOutcome,
  SourceCommitImportRequest,
  SourceManagementSnapshot,
  SourceOrchestrator,
  SourceRecoveredImport,
  SourceSubscriptionApplyOutcome,
  SourceSubscriptionDraft,
  SourceSubscriptionPreviewBatchResult,
  SourceSubscriptionReview,
} from '../../entry/src/main/ets/features/source/application/SourceOrchestrator.ts';
import { sourceReviewsAfterApply } from '../../entry/src/main/ets/features/source/application/SourceSubscriptionPolicy.ts';
import type { SourceImportFlowPorts } from '../../entry/src/main/ets/features/source/presentation/SourceImportFlow.ts';
import { registerStrictHarmonyHooks } from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({ loadEts: true, stripEtsDecorators: true });
const { SourceGroupingPresentation } =
  await import('../../entry/src/main/ets/features/source/presentation/SourceGroupingPresentation.ets');
const { SourceImportFlow } =
  await import('../../entry/src/main/ets/features/source/presentation/SourceImportFlow.ets');
const { SourceRecoveryPresentation } =
  await import('../../entry/src/main/ets/features/source/presentation/SourceRecoveryPresentation.ets');
const { SourceCheckPanelPresentation } =
  await import('../../entry/src/main/ets/features/source/presentation/SourceCheckPanelPresentation.ets');
const {
  SourceSubscriptionsPresentation,
  SourceSubscriptionListPresentation,
  SourceSubscriptionReviewSelection,
} = await import('../../entry/src/main/ets/features/source/presentation/SourceSubscriptionsPresentation.ets');
hooks.deregister();

const catalog: SourceGroupCatalogData = {
  version: 1,
  revision: 7,
  groups: [{ groupId: 'g1', name: '玄幻' }, { groupId: 'g2', name: '都市' }],
  memberships: [{ sourceId: 's1', groupId: 'g1', locallyAssigned: true }],
};

function bookSource(sourceId: string, enabled: boolean, extra: Partial<BookSource> = {}): BookSource {
  return {
    sourceId,
    name: sourceId,
    baseUrl: `https://${sourceId}.example.test`,
    enabled,
    enabledExplore: false,
    category: 'novel',
    ...extra,
  };
}

function candidate(index: number, sourceId: string, name: string, supported = true): SourceImportCandidate {
  return { index, sourceId, name, category: 'novel', supported, bookSource: {} };
}

function flowCandidates(): SourceImportCandidate[] {
  return [
    candidate(0, 's1', 'A', true),
    candidate(1, 's2', 'B', true),
    candidate(2, 's3', 'C', false),
  ];
}

function snapshotFixture(): SourceManagementSnapshot {
  return {
    sources: [],
    catalog: { version: 1, revision: 7, groups: [], memberships: [] },
    subscriptions: [],
    subscriptionsLoading: false,
    subscriptionsLoaded: false,
    statusKind: 'idle',
    statusMessage: '',
    revision: 12,
  };
}

function importOutcome(overrides: Partial<SourceGroupedImportOutcome> = {}): SourceGroupedImportOutcome {
  return {
    revision: 13,
    addedCount: 1,
    updatedCount: 0,
    failedCount: 0,
    sourceIds: ['s1'],
    results: [{ index: 0, sourceId: 's1', status: 'imported', name: 'A' }],
    failures: [],
    ...overrides,
  };
}

function passedCheck(sourceId: string): SourceCheckOutcome {
  return {
    sourceId,
    traceId: `trace-${sourceId}`,
    available: true,
    levelsPassed: ['L1'],
    logs: [],
    durationMs: 1,
    hostEvidenceCount: 0,
  };
}

function subscription(id: number, type: 0 | 1 | 2 = 0, autoUpdate = false, name = `sub-${id}`): ManagedRuleSubscription {
  return { id, name, url: `https://sub${id}.example.test`, type, autoUpdate, customOrder: id, update: 0 };
}

function reviewOf(
  planId: string,
  sub: ManagedRuleSubscription,
  changes: RuleSourceChange[] = [],
  conflicts: SourceSubscriptionReview['conflicts'] = [],
): SourceSubscriptionReview {
  return {
    subscription: sub,
    changes,
    conflicts,
    plan: planId.length > 0
      ? { subscriptionId: sub.id, planId, remoteDigest: 'digest', expiresAt: 1, targetKind: 'bookSource', changes }
      : undefined,
  };
}

interface FlowState {
  identity: string;
  host: SourceOrchestrator | undefined;
  current: boolean;
  changes: number;
  offered: Array<(() => void) | undefined>;
  errors: string[];
  pending: Array<{ current: (id: string) => boolean; present: (receipt: SourceRecoveredImport) => void }>;
}

function createFlowPorts(identity = 'id1', creating = false): { state: FlowState; ports: SourceImportFlowPorts } {
  const state: FlowState = { identity, host: undefined, current: true, changes: 0, offered: [], errors: [], pending: [] };
  const ports: SourceImportFlowPorts = {
    identity: (): string => state.identity,
    creating,
    host: (): SourceOrchestrator | undefined => state.host,
    isCurrent: (): boolean => state.current,
    offerSearchAction: (action: (() => void) | undefined): void => { state.offered.push(action); },
    onPendingImport: (target: FlowState['pending'][number]): void => { state.pending.push(target); },
    onError: (message: string): void => { state.errors.push(message); },
    onChanged: (): void => { state.changes += 1; },
  };
  return { state, ports };
}

test('grouping preserves explicit ungrouped/empty scopes and panel admission', () => {
  const grouping = new SourceGroupingPresentation();
  assert.equal(grouping.chooseGroup(catalog, 'ungrouped', true), false);
  grouping.openGroupPanel();
  assert.equal(grouping.chooseGroup(catalog, 'ungrouped', false), false);
  assert.equal(grouping.chooseGroup(catalog, 'missing', true), false);
  assert.equal(grouping.chooseGroup(catalog, 'ungrouped', true), true);
  assert.equal(grouping.group, 'ungrouped');
  assert.equal(grouping.chooseGroup(catalog, 'ungrouped', true), false);
  assert.equal(grouping.chooseGroup(catalog, 'g1', true), true);
  assert.equal(grouping.group, 'g1');
  assert.equal(grouping.chooseGroup(catalog, '', true), true);
  assert.equal(grouping.group, '');
  grouping.closeGroupPanel();
  assert.equal(grouping.chooseGroup(catalog, 'g1', true), false);

  assert.equal(grouping.groupFilterRowEnabled(catalog, 'ungrouped', false), true);
  assert.equal(grouping.groupFilterRowEnabled(catalog, '', false), true);
  assert.equal(grouping.groupFilterRowEnabled(catalog, 'g1', false), true);
  assert.equal(grouping.groupFilterRowEnabled(catalog, 'missing', false), false);
  assert.equal(grouping.groupFilterRowEnabled(catalog, 'g1', true), false);
  assert.equal(grouping.groupFilterRowEnabled(undefined, 'ungrouped', false), false);
  assert.equal(grouping.canOpenGroupEditor(undefined, '', false, false), false);
  assert.equal(grouping.canOpenGroupEditor(catalog, '', false, false), true);
  assert.equal(grouping.canOpenGroupEditor(catalog, '', false, true), false);
  assert.equal(grouping.canOpenGroupEditor(catalog, '', true, false), false);
  assert.equal(grouping.canOpenGroupEditor(catalog, 'missing', false, false), false);

  assert.equal(grouping.openGroupDetail(catalog, 'ungrouped', true), true);
  assert.equal(grouping.group, 'ungrouped');
  assert.equal(grouping.openGroupDetail(catalog, 'missing', true), false);
  assert.equal(grouping.openGroupDetail(catalog, 'g1', false), false);
  grouping.editGroupMembers(true);
  assert.equal(grouping.addingGroupMembers, true);
  assert.equal(grouping.batch, true);
  grouping.setSelection(['s1']);
  assert.equal(grouping.openGroupDetail(catalog, 'g1', true), true);
  assert.equal(grouping.group, 'g1');
  assert.equal(grouping.addingGroupMembers, false);
  assert.equal(grouping.batch, false);
  assert.deepEqual(grouping.selection, []);
  grouping.clearGroupFilter();
  assert.equal(grouping.group, '');

  grouping.setGroupQuery('玄');
  assert.deepEqual(grouping.filteredGroups(catalog).map((row: { groupId: string }) => row.groupId), ['g1']);
  grouping.setGroupQuery(' 都市 ');
  assert.deepEqual(grouping.filteredGroups(catalog).map((row: { groupId: string }) => row.groupId), ['g2']);
  grouping.setGroupQuery('');
  assert.equal(grouping.filteredGroups(catalog).length, 2);
  assert.deepEqual(grouping.filteredGroups(undefined), []);

  const sources = [bookSource('s1', true), bookSource('s2', false)];
  const summary = grouping.groupSummary(sources, catalog);
  assert.equal(summary.total, 2);
  assert.equal(summary.enabled, 1);
  assert.equal(summary.ungroupedTotal, 1);
  assert.equal(summary.ungroupedEnabled, 0);
  assert.equal(summary.byGroup.get('g1')?.total, 1);
  assert.equal(summary.byGroup.get('g1')?.enabled, 1);
});

test('group drafts reject reserved/duplicate names and quick create restores filter only on catalog', () => {
  const grouping = new SourceGroupingPresentation();
  assert.deepEqual(grouping.groupDraftDecision(catalog, undefined), { name: '', error: '', canSave: false });
  grouping.openGroupEditorDraft(' 新分组 ');
  assert.deepEqual(grouping.groupDraftDecision(catalog, 'g1'), { name: '新分组', error: '', canSave: true });
  grouping.setGroupDraft('都市');
  const duplicate = grouping.groupDraftDecision(catalog, 'g1');
  assert.equal(duplicate.error, '已存在同名分组');
  assert.equal(duplicate.canSave, false);
  assert.equal(grouping.groupDraftDecision(catalog, 'g2').canSave, true);
  grouping.setGroupDraft('未分组');
  assert.equal(grouping.groupDraftDecision(catalog, 'g1').error, '该名称为系统保留名称');
  grouping.clearGroupEditorDraft();
  assert.equal(grouping.groupDraftDecision(catalog, 'g1').canSave, false);

  grouping.setQuickGroupDraft('都市');
  assert.equal(grouping.quickGroupDraftDecision(catalog).error, '已存在同名分组');
  assert.equal(grouping.openQuickGroupCreate('新组', catalog, true, false, false), true);
  assert.equal(grouping.quickGroupCreateOpen, true);
  assert.equal(grouping.reopenFilterAfterQuickGroup, false);
  assert.equal(grouping.quickGroupDraft, '新组');
  assert.equal(grouping.closeQuickGroupCreate('catalog'), false);
  assert.equal(grouping.groupPanel, false);

  grouping.openGroupPanel();
  assert.equal(grouping.openQuickGroupCreate('新组2', catalog, true, false, false), true);
  assert.equal(grouping.groupPanel, false);
  assert.equal(grouping.reopenFilterAfterQuickGroup, true);
  assert.equal(grouping.closeQuickGroupCreate('groups'), true);
  assert.equal(grouping.groupPanel, false);
  assert.equal(grouping.quickGroupCreateOpen, false);
  grouping.openGroupPanel();
  assert.equal(grouping.openQuickGroupCreate('新组3', catalog, true, false, false), true);
  assert.equal(grouping.closeQuickGroupCreate('catalog'), true);
  assert.equal(grouping.groupPanel, true);

  assert.equal(grouping.openQuickGroupCreate('x', catalog, false, false, false), false);
  assert.equal(grouping.openQuickGroupCreate('x', catalog, true, true, false), false);
  assert.equal(grouping.openQuickGroupCreate('x', catalog, true, false, true), false);
  assert.equal(grouping.openQuickGroupCreate('x', undefined, true, false, false), false);
});

test('grouping batch selection and mutation requests stay snapshot-fenced', () => {
  const grouping = new SourceGroupingPresentation();
  grouping.beginBatch();
  assert.equal(grouping.batch, true);
  assert.deepEqual(grouping.selection, []);
  grouping.toggleSelected('s1');
  grouping.toggleSelected('s2');
  assert.deepEqual(grouping.selection, ['s1', 's2']);
  grouping.toggleSelected('s1');
  assert.deepEqual(grouping.selection, ['s2']);
  const visibleIds = ['s1', 's2'];
  grouping.toggleAll(visibleIds);
  assert.deepEqual(grouping.selection, ['s1', 's2']);
  grouping.toggleAll(visibleIds);
  assert.deepEqual(grouping.selection, []);
  grouping.toggleAll([]);
  assert.deepEqual(grouping.selection, []);
  const given = ['s2'];
  grouping.setSelection(given);
  given.push('s3');
  assert.deepEqual(grouping.selection, ['s2']);
  grouping.syncSelection(['s2']);
  assert.deepEqual(grouping.selection, ['s2']);
  grouping.syncSelection(['s1', 's2']);
  assert.deepEqual(grouping.selection, ['s1', 's2']);
  const rows: SourceCatalogRowData[] = [
    { source: bookSource('s1', true), selected: true, batch: true, busy: false, blocked: false, scheme: 'default' },
    { source: bookSource('s2', false), selected: true, batch: true, busy: false, blocked: false, scheme: 'default' },
  ];
  grouping.syncAfterBatchToggle({ updatedIds: ['s1'], failedCount: 0, blocked: false }, rows, true);
  assert.deepEqual(grouping.selection, ['s2']);
  grouping.setSelection(['s1', 's2']);
  grouping.toggleAll(['s1']);
  assert.deepEqual(grouping.selection, []);

  const snapshot: SourceManagementSnapshot = {
    sources: [bookSource('s1', true, { sourceVersion: 'v1' }), bookSource('s2', false)],
    catalog,
    subscriptions: [],
    subscriptionsLoading: false,
    subscriptionsLoaded: false,
    statusKind: 'idle',
    statusMessage: '',
    revision: 12,
  };
  const inputIds = ['s1'];
  const assign = grouping.buildMutation('assign', snapshot, inputIds, 'g1');
  inputIds.push('s2');
  assert.deepEqual(assign, {
    action: 'assign',
    groupId: 'g1',
    nameDraft: undefined,
    sourceIds: ['s1'],
    expectedRevision: 7,
    expectedListRevision: 12,
    expectedSourceVersions: { s1: 'v1' },
  });
  const create = grouping.buildMutation('create', snapshot, [], undefined, '新组');
  assert.equal(create?.action, 'create');
  assert.equal(create?.nameDraft, '新组');
  assert.equal(create?.expectedSourceVersions, undefined);
  assert.equal(grouping.buildMutation('create', { ...snapshot, catalog: undefined }, [], undefined, 'x'), undefined);
  const blockedSnapshot = { ...snapshot, original: { blocked: true } } as unknown as SourceManagementSnapshot;
  assert.equal(grouping.buildMutation('create', blockedSnapshot, [], undefined, 'x'), undefined);
});

test('import flow keeps preview validity until commit dispatch and publishes accepted results', async () => {
  const flow = new SourceImportFlow();
  flow.attach();
  const { state, ports } = createFlowPorts('id1', false);
  const commitStarted = Promise.withResolvers<void>();
  const commitGate = Promise.withResolvers<SourceCommitImportOutcome | undefined>();
  let capturedRequest: SourceCommitImportRequest | undefined;
  let commitCalls = 0;
  const orchestrator = {
    fetchDocument: async () => JSON.stringify([{ bookSourceName: 'A' }]),
    readImportTargets: async () => snapshotFixture(),
    sourceDocument: (_text: string, creating: boolean) => {
      assert.equal(creating, false);
      return flowCandidates();
    },
    commitImport: async (_identity: string, request: SourceCommitImportRequest) => {
      commitCalls += 1;
      capturedRequest = request;
      commitStarted.resolve();
      return commitGate.promise;
    },
    pendingImportRecovery: () => undefined,
  } as unknown as SourceOrchestrator;
  state.host = orchestrator;
  const search = (): void => {};
  const flowPorts = { ...ports, captureImportSearchAction: (): (() => void) => search };
  flow.setUrl('  https://feed.example.test/a.json  ');
  assert.equal(await flow.previewImport(orchestrator, flowPorts, 1), true);
  assert.equal(flow.candidateCount(), 3);
  assert.deepEqual(flow.preview.includedRows, [0, 1]);
  assert.equal(state.changes, 1);
  assert.equal(flow.importStep(), 2);
  const generation = flow.preview.generation;
  assert.equal(flow.toggleCandidate(generation - 1, 0, true, false), false);
  assert.equal(flow.toggleCandidate(generation, 0, false, false), false);
  assert.equal(flow.toggleCandidate(generation, 0, true, true), false);
  assert.equal(flow.toggleCandidate(generation, 0, true, false), true);
  assert.deepEqual(flow.preview.includedRows, [1]);
  assert.equal(flow.toggleCandidate(generation, 2, true, false), false);
  assert.equal(flow.includedCount(), 1);
  flow.setImportStrategy(1);
  flow.setImportGroup('g1');
  flow.setGroupDraft('新组');
  flow.setSubscribeImport(true);
  flow.setName('订阅名');
  const finishing = flow.finishImport(orchestrator, flowPorts);
  await commitStarted.promise;
  assert.ok(capturedRequest);
  assert.equal(capturedRequest?.strategy, 'fill');
  assert.equal(capturedRequest?.groupId, 'g1');
  assert.equal(capturedRequest?.groupName, '新组');
  assert.equal(capturedRequest?.creating, false);
  assert.equal(capturedRequest?.subscribe, true);
  assert.equal(capturedRequest?.subscriptionName, '订阅名');
  assert.equal(capturedRequest?.subscriptionUrl, 'https://feed.example.test/a.json');
  assert.deepEqual(capturedRequest?.includedIndexes, [1]);
  assert.equal(capturedRequest?.expectedListRevision, 12);
  assert.equal(capturedRequest?.expectedCatalogRevision, 7);
  assert.deepEqual(capturedRequest?.expectedSourceVersions, {});
  const outcome = importOutcome({
    addedCount: 1,
    sourceIds: ['s2'],
    results: [{ index: 1, sourceId: 's2', status: 'imported', name: 'B' }],
  });
  commitGate.resolve({ outcome, subscriptionSaved: true, warningMessage: '书源已导入，订阅保存未确认' });
  assert.equal(await finishing, true);
  assert.equal(commitCalls, 1);
  assert.equal(flow.importResult, outcome);
  assert.equal(flow.subscribeImport, false);
  assert.deepEqual(state.errors, ['书源已导入，订阅保存未确认']);
  assert.equal(state.offered.length, 1);
  assert.equal(state.offered[0], search);
  assert.equal(state.changes, 2);
  assert.equal(flow.importStep(), 3);
  assert.equal(flow.resultPresentation(false)?.title, '导入完成');
  assert.equal(flow.resultPresentation(false)?.showDetails, false);
  assert.deepEqual(flow.detailRows(false), []);
  flow.toggleDetails();
  assert.equal(flow.resultDetailExpanded, true);
  assert.equal(flow.resultPresentation(false)?.showDetails, true);
  const details = flow.detailRows(false);
  assert.equal(details.length, 1);
  assert.equal(details[0].sourceId, 's2');
  assert.equal(details[0].statusLabel, '已导入');
});

test('import flow rejects results after preview selection changed or host detached', async () => {
  const flow = new SourceImportFlow();
  flow.attach();
  const first = createFlowPorts('id1', false);
  const commitStarted = Promise.withResolvers<void>();
  const commitGate = Promise.withResolvers<SourceCommitImportOutcome | undefined>();
  const orchestrator = {
    fetchDocument: async () => '[]',
    readImportTargets: async () => snapshotFixture(),
    sourceDocument: () => flowCandidates(),
    commitImport: async () => {
      commitStarted.resolve();
      return commitGate.promise;
    },
    pendingImportRecovery: () => undefined,
  } as unknown as SourceOrchestrator;
  first.state.host = orchestrator;
  assert.equal(await flow.previewImport(orchestrator, first.ports, 0), true);
  const finishing = flow.finishImport(orchestrator, first.ports);
  await commitStarted.promise;
  assert.equal(flow.toggleCandidate(flow.preview.generation, 1, true, false), true);
  commitGate.resolve({ outcome: importOutcome() });
  assert.equal(await finishing, false);
  assert.equal(flow.importResult, undefined);
  assert.equal(first.state.changes, 1);

  const flow2 = new SourceImportFlow();
  flow2.attach();
  const second = createFlowPorts('id1', false);
  const commitStarted2 = Promise.withResolvers<void>();
  const commitGate2 = Promise.withResolvers<SourceCommitImportOutcome | undefined>();
  const orchestrator2 = {
    fetchDocument: async () => '[]',
    readImportTargets: async () => snapshotFixture(),
    sourceDocument: () => flowCandidates(),
    commitImport: async () => {
      commitStarted2.resolve();
      return commitGate2.promise;
    },
    pendingImportRecovery: () => undefined,
  } as unknown as SourceOrchestrator;
  second.state.host = orchestrator2;
  assert.equal(await flow2.previewImport(orchestrator2, second.ports, 0), true);
  const finishing2 = flow2.finishImport(orchestrator2, second.ports);
  await commitStarted2.promise;
  flow2.detach();
  commitGate2.resolve({ outcome: importOutcome() });
  assert.equal(await finishing2, false);
  assert.equal(flow2.importResult, undefined);
});

test('import flow registers pending recovery target and fences late recovery receipts', async () => {
  const flow = new SourceImportFlow();
  flow.attach();
  const first = createFlowPorts('id1', false);
  const orchestrator = {
    fetchDocument: async () => '[]',
    readImportTargets: async () => snapshotFixture(),
    sourceDocument: () => flowCandidates(),
    commitImport: async (_identity: string, request: SourceCommitImportRequest) => {
      request.onPending?.('op-1');
      return undefined;
    },
    pendingImportRecovery: () => 'op-1',
  } as unknown as SourceOrchestrator;
  first.state.host = orchestrator;
  assert.equal(await flow.previewImport(orchestrator, first.ports, 0), true);
  assert.equal(await flow.finishImport(orchestrator, first.ports), false);
  assert.equal(first.state.pending.length, 1);
  const target = first.state.pending[0];
  assert.equal(target.current('op-1'), true);
  assert.equal(target.current('op-2'), false);
  const outcome = importOutcome({
    addedCount: 1,
    failedCount: 1,
    sourceIds: ['s1'],
    results: [
      { index: 0, sourceId: 's1', status: 'imported', name: 'A' },
      { index: 1, sourceId: 's2', status: 'failed', name: 'B', error: 'bad' },
    ],
    failures: [{ index: 1, sourceId: 's2', message: 'bad' }],
  });
  const receipt: SourceRecoveredImport = { operationId: 'op-1', outcome };
  target.present(receipt);
  assert.equal(flow.importResult, outcome);
  assert.deepEqual(flow.preview.candidates.map((row: SourceImportCandidate) => row.index), [1]);
  assert.equal(flow.resultPresentation(false)?.failed, true);
  assert.equal(flow.resultPresentation(false)?.showDetails, true);
  assert.deepEqual(flow.detailRows(false).map((row: { statusLabel: string }) => row.statusLabel), ['已导入', 'bad']);

  const flow2 = new SourceImportFlow();
  flow2.attach();
  const second = createFlowPorts('id1', false);
  const orchestrator2 = {
    fetchDocument: async () => '[]',
    readImportTargets: async () => snapshotFixture(),
    sourceDocument: () => flowCandidates(),
    commitImport: async (_identity: string, request: SourceCommitImportRequest) => {
      request.onPending?.('op-9');
      return undefined;
    },
    pendingImportRecovery: () => 'op-9',
  } as unknown as SourceOrchestrator;
  second.state.host = orchestrator2;
  assert.equal(await flow2.previewImport(orchestrator2, second.ports, 0), true);
  assert.equal(await flow2.finishImport(orchestrator2, second.ports), false);
  assert.equal(second.state.pending.length, 1);
  const lateTarget = second.state.pending[0];
  flow2.resetFlow(false);
  assert.equal(lateTarget.current('op-9'), false);
  lateTarget.present({ operationId: 'op-9', outcome });
  assert.equal(flow2.importResult, undefined);

  const flow3 = new SourceImportFlow();
  flow3.attach();
  const third = createFlowPorts('id1', false);
  const orchestrator3 = {
    fetchDocument: async () => '[]',
    readImportTargets: async () => snapshotFixture(),
    sourceDocument: () => flowCandidates(),
    commitImport: async (_identity: string, request: SourceCommitImportRequest) => {
      request.onPending?.('op-3');
      return undefined;
    },
    pendingImportRecovery: () => 'op-3',
  } as unknown as SourceOrchestrator;
  third.state.host = orchestrator3;
  assert.equal(await flow3.previewImport(orchestrator3, third.ports, 0), true);
  assert.equal(await flow3.finishImport(orchestrator3, third.ports), false);
  third.state.pending[0].present({ operationId: 'op-other', outcome });
  assert.equal(flow3.importResult, undefined);
});

test('pre-import checks dispatch per row with generation fencing and clear late outcomes', async () => {
  const flow = new SourceImportFlow();
  flow.attach();
  const first = createFlowPorts('id1', false);
  const calls: string[] = [];
  const started = Promise.withResolvers<void>();
  const gate = Promise.withResolvers<SourceCheckOutcome | undefined>();
  let checkActive: (() => boolean) | undefined;
  const orchestrator = {
    fetchDocument: async () => '[]',
    readImportTargets: async () => snapshotFixture(),
    sourceDocument: () => flowCandidates(),
    check: async (_identity: string, sourceId: string, _options: unknown, active: () => boolean,
      stage: (value: string) => void) => {
      calls.push(sourceId);
      checkActive = active;
      stage('L1');
      started.resolve();
      return gate.promise;
    },
  } as unknown as SourceOrchestrator;
  first.state.host = orchestrator;
  assert.equal(await flow.previewImport(orchestrator, first.ports, 0), true);
  const running = flow.runPreImportChecks(first.ports, false, true);
  await started.promise;
  assert.deepEqual(calls, ['s1']);
  assert.equal(checkActive?.(), true);
  assert.equal(flow.previewChecking(), true);
  assert.equal(flow.previewStage(), '1/2 · L1');
  first.state.current = false;
  assert.equal(checkActive?.(), false);
  first.state.current = true;
  first.state.identity = 'id2';
  assert.equal(checkActive?.(), false, 'mid-flight identity change must fence pre-import checks');
  first.state.identity = 'id1';
  first.state.current = false;
  gate.resolve(passedCheck('s1'));
  await running;
  assert.deepEqual(flow.previewReports(), []);
  assert.equal(flow.previewChecking(), false);
  assert.equal(flow.previewStage(), '');
  assert.deepEqual(calls, ['s1']);

  const flow2 = new SourceImportFlow();
  flow2.attach();
  const second = createFlowPorts('id1', false);
  const successCalls: string[] = [];
  const seenOptions: unknown[] = [];
  const seenCandidates: unknown[] = [];
  const orchestrator2 = {
    fetchDocument: async () => '[]',
    readImportTargets: async () => snapshotFixture(),
    sourceDocument: () => flowCandidates(),
    check: async (_identity: string, sourceId: string, options: unknown, _active: () => boolean,
      _stage: (value: string) => void, bookSource: unknown) => {
      successCalls.push(sourceId);
      seenOptions.push(options);
      seenCandidates.push(bookSource);
      return passedCheck(sourceId);
    },
  } as unknown as SourceOrchestrator;
  second.state.host = orchestrator2;
  assert.equal(await flow2.previewImport(orchestrator2, second.ports, 0), true);
  const revision = flow2.revision;
  await flow2.runPreImportChecks(second.ports, true, true);
  await flow2.runPreImportChecks(second.ports, false, false);
  assert.deepEqual(successCalls, []);
  await flow2.runPreImportChecks(second.ports, false, true);
  assert.deepEqual(successCalls, ['s1', 's2']);
  assert.deepEqual(seenOptions[0], { mode: 'search', levels: ['L1', 'L2'], keyword: '' });
  assert.deepEqual(seenCandidates[0], {});
  assert.deepEqual(flow2.previewReports().map((row: SourceCheckOutcome) => row.sourceId), ['s1', 's2']);
  assert.equal(flow2.previewChecking(), false);
  assert.equal(flow2.previewStage(), '');
  assert.ok(flow2.revision > revision);
  flow2.detach();
  await flow2.runPreImportChecks(second.ports, false, true);
  assert.deepEqual(successCalls, ['s1', 's2']);
});

test('import flow reset, detach and template semantics', async () => {
  const flow = new SourceImportFlow();
  assert.equal(flow.isActive(), false);
  assert.equal(flow.canParseInput(0), true);
  assert.equal(flow.canParseInput(1), false);
  assert.equal(flow.canParseInput(2), false);
  flow.attach();
  flow.resetFlow(true);
  assert.match(flow.draft, /"bookSourceName"/);
  assert.equal(flow.canParseInput(2), true);
  flow.setUrl(' https://x.example.test ');
  assert.equal(flow.canParseInput(1), true);
  flow.setImportStrategy(2);
  flow.setImportGroup('g1');
  flow.setGroupDraft('组');
  flow.setSubscribeImport(true);
  flow.setName('名');
  flow.resetFlow(false);
  assert.equal(flow.draft, '');
  assert.equal(flow.url, '');
  assert.equal(flow.importStrategy, 0);
  assert.equal(flow.importGroup, '');
  assert.equal(flow.groupDraft, '');
  assert.equal(flow.subscribeImport, false);
  assert.equal(flow.name, '');
  assert.equal(flow.importResult, undefined);
  assert.equal(flow.resultDetailExpanded, false);
  assert.equal(flow.preview.candidates.length, 0);

  const first = createFlowPorts('id1', false);
  const orchestrator = {
    fetchDocument: async () => '[]',
    readImportTargets: async () => snapshotFixture(),
    sourceDocument: () => flowCandidates(),
  } as unknown as SourceOrchestrator;
  first.state.host = orchestrator;
  flow.setUrl('https://x.example.test');
  assert.equal(await flow.previewImport(orchestrator, first.ports, 1), true);
  const generation = flow.preview.generation;
  flow.detach();
  assert.equal(flow.isActive(), false);
  assert.equal(flow.preview.candidates.length, 0);
  assert.equal(flow.toggleCandidate(generation, 0, true, false), false);

  const flow2 = new SourceImportFlow();
  flow2.attach();
  let fetched = 0;
  const second = createFlowPorts('id1', true);
  const orchestrator2 = {
    fetchDocument: async () => { fetched += 1; return undefined; },
    readImportTargets: async () => snapshotFixture(),
    sourceDocument: (text: string, creating: boolean) => {
      assert.equal(text, flow2.draft);
      assert.equal(creating, true);
      return flowCandidates();
    },
  } as unknown as SourceOrchestrator;
  second.state.host = orchestrator2;
  flow2.resetFlow(true);
  assert.equal(await flow2.previewImport(orchestrator2, second.ports, 2), true);
  assert.equal(fetched, 0);
  assert.equal(flow2.candidateCount(), 3);
});

test('import preview binding discards late reads after generation change or host swap', async () => {
  const flow = new SourceImportFlow();
  flow.attach();
  const first = createFlowPorts('id1', false);
  const targetGate = Promise.withResolvers<SourceManagementSnapshot | undefined>();
  const orchestrator = {
    readImportTargets: async () => targetGate.promise,
    sourceDocument: () => flowCandidates(),
  } as unknown as SourceOrchestrator;
  first.state.host = orchestrator;
  const rebinding = flow.rebind(orchestrator, first.ports);
  flow.resetFlow(false);
  targetGate.resolve(snapshotFixture());
  assert.equal(await rebinding, false);
  assert.equal(flow.preview.candidates.length, 0);

  const secondGate = Promise.withResolvers<SourceManagementSnapshot | undefined>();
  const orchestrator2 = {
    readImportTargets: async () => secondGate.promise,
    sourceDocument: () => flowCandidates(),
  } as unknown as SourceOrchestrator;
  first.state.host = orchestrator2;
  const rebinding2 = flow.rebind(orchestrator2, first.ports);
  first.state.host = orchestrator;
  secondGate.resolve(snapshotFixture());
  assert.equal(await rebinding2, false);
  assert.equal(flow.preview.candidates.length, 0);

  const orchestrator3 = {
    readImportTargets: async () => undefined,
    sourceDocument: () => flowCandidates(),
  } as unknown as SourceOrchestrator;
  first.state.host = orchestrator3;
  assert.equal(await flow.rebind(orchestrator3, first.ports), false);

  const fetchGate = Promise.withResolvers<string | undefined>();
  const orchestrator4 = {
    fetchDocument: async () => fetchGate.promise,
    readImportTargets: async () => snapshotFixture(),
    sourceDocument: () => flowCandidates(),
  } as unknown as SourceOrchestrator;
  first.state.host = orchestrator4;
  const previewing = flow.previewImport(orchestrator4, first.ports, 0);
  first.state.host = orchestrator3;
  fetchGate.resolve('[]');
  assert.equal(await previewing, false);
  assert.equal(flow.preview.candidates.length, 0);
});

test('subscription previews discard out-of-order reads and retire only applied plans', async () => {
  const owner = new SourceSubscriptionsPresentation();
  const sub = subscription(1);
  const reviewA = reviewOf('plan-a', sub, [{ sourceId: 's1', name: 'A', kind: 'added' }]);
  const reviewB = reviewOf('plan-b', sub, [{ sourceId: 's2', name: 'B', kind: 'added' }]);
  const firstGate = Promise.withResolvers<SourceSubscriptionPreviewBatchResult>();
  const secondGate = Promise.withResolvers<SourceSubscriptionPreviewBatchResult>();
  let calls = 0;
  const host = {
    previewSubscriptions: async () => {
      calls += 1;
      return calls === 1 ? firstGate.promise : secondGate.promise;
    },
  } as unknown as SourceOrchestrator;
  const first = owner.previewSubscriptions(host, 'id1', [sub], () => true);
  const second = owner.previewSubscriptions(host, 'id1', [sub], () => true);
  secondGate.resolve({ reviews: [reviewB], errorMessage: '' });
  assert.equal((await second)?.reviews[0].plan?.planId, 'plan-b');
  assert.deepEqual(owner.reviews.map((row: SourceSubscriptionReview) => row.plan?.planId), ['plan-b']);
  firstGate.resolve({ reviews: [reviewA], errorMessage: '' });
  assert.equal(await first, undefined);
  assert.deepEqual(owner.reviews.map((row: SourceSubscriptionReview) => row.plan?.planId), ['plan-b']);

  const staleGate = Promise.withResolvers<SourceSubscriptionPreviewBatchResult>();
  const staleHost = { previewSubscriptions: async () => staleGate.promise } as unknown as SourceOrchestrator;
  const stale = owner.previewSubscriptions(staleHost, 'id1', [sub], () => false);
  staleGate.resolve({ reviews: [reviewA], errorMessage: '' });
  assert.equal(await stale, undefined);
  assert.deepEqual(owner.reviews.map((row: SourceSubscriptionReview) => row.plan?.planId), ['plan-b']);

  const undefinedHost = { previewSubscriptions: async () => undefined } as unknown as SourceOrchestrator;
  assert.equal(await owner.previewSubscriptions(undefinedHost, 'id1', [sub], () => true), undefined);
  assert.deepEqual(owner.reviews.map((row: SourceSubscriptionReview) => row.plan?.planId), ['plan-b']);
  const emptyHost = {
    previewSubscriptions: async () => ({ reviews: [], errorMessage: '' }),
  } as unknown as SourceOrchestrator;
  assert.deepEqual(await owner.previewSubscriptions(emptyHost, 'id1', [sub], () => true),
    { reviews: [], errorMessage: '' });
  assert.deepEqual(owner.reviews.map((row: SourceSubscriptionReview) => row.plan?.planId), ['plan-b']);

  const retireGate = Promise.withResolvers<SourceSubscriptionPreviewBatchResult>();
  const retireHost = { previewSubscriptions: async () => retireGate.promise } as unknown as SourceOrchestrator;
  const retiring = owner.previewSubscriptions(retireHost, 'id1', [sub], () => true);
  owner.retireReviews();
  retireGate.resolve({ reviews: [reviewA], errorMessage: '' });
  assert.equal(await retiring, undefined);
  assert.deepEqual(owner.reviews, []);

  owner.reviews = [reviewA, reviewB];
  assert.equal(owner.afterApply('plan-a', 'failed'), undefined);
  assert.equal(owner.reviews.length, 2);
  assert.equal(owner.afterApply('plan-missing', 'applied'), undefined);
  assert.equal(owner.reviews.length, 2);
  assert.equal(owner.afterApply('', 'applied'), undefined);
  assert.equal(owner.reviews.length, 2);
  const remaining = owner.afterApply('plan-a', 'partial');
  assert.deepEqual(remaining?.map((row: SourceSubscriptionReview) => row.plan?.planId), ['plan-b']);
  assert.deepEqual(owner.reviews.map((row: SourceSubscriptionReview) => row.plan?.planId), ['plan-b']);
  const retired = owner.afterApply('plan-b', 'applied');
  assert.deepEqual(retired, []);
  assert.deepEqual(owner.reviews, []);
  assert.deepEqual(sourceReviewsAfterApply([reviewA], 'plan-a', 'applied'), []);
  assert.equal(sourceReviewsAfterApply([reviewA], 'plan-a', 'failed'), undefined);
  assert.equal(sourceReviewsAfterApply([reviewA], '', 'applied'), undefined);
});

test('subscription list presentation partitions source and replace subscriptions', () => {
  const list = new SourceSubscriptionListPresentation();
  const rows = [
    subscription(1, 0, true),
    subscription(2, 1, false),
    subscription(3, 2, true),
    subscription(4, 2, false),
  ];
  const partitioned = list.sync(rows);
  assert.deepEqual(partitioned.source.map((row: ManagedRuleSubscription) => row.id), [1, 2]);
  assert.deepEqual(partitioned.replace.map((row: ManagedRuleSubscription) => row.id), [3, 4]);
  assert.equal(list.sourceCount, 2);
  assert.equal(list.replaceCount, 2);
  assert.equal(list.sourceEnabledCount, 1);
  assert.equal(list.replaceEnabledCount, 1);
  assert.equal(list.enabledCount, 2);
  const empty = list.sync([]);
  assert.deepEqual(empty, { source: [], replace: [] });
  assert.equal(list.sourceCount, 0);
  assert.equal(list.replaceCount, 0);
  assert.equal(list.enabledCount, 0);
});

test('subscription editor saves expected draft and stays open when host changes', async () => {
  const owner = new SourceSubscriptionsPresentation();
  const original = subscription(3, 0, true, '原名');
  owner.openEditor(original);
  assert.equal(owner.editingSubscription, original);
  assert.equal(owner.subscriptionName, '原名');
  assert.equal(owner.subscriptionUrl, original.url);
  assert.equal(owner.replacementSubscription, false);
  owner.setSubscriptionName('  新名  ');
  owner.setSubscriptionUrl('  https://new.example.test  ');
  owner.setReplacementSubscription(true);
  const saveStarted = Promise.withResolvers<void>();
  const saveGate = Promise.withResolvers<boolean>();
  let savedDraft: SourceSubscriptionDraft | undefined;
  let hostRef: SourceOrchestrator | undefined;
  const host = {
    saveSubscriptionWithOutcome: async (_identity: string, draft: SourceSubscriptionDraft) => {
      savedDraft = draft;
      saveStarted.resolve();
      return { saved: await saveGate.promise };
    },
  } as unknown as SourceOrchestrator;
  hostRef = host;
  const saving = owner.saveEditor(host, 'id1', () => hostRef);
  await saveStarted.promise;
  assert.equal(savedDraft?.expected, original);
  assert.equal(savedDraft?.name, '新名');
  assert.equal(savedDraft?.url, 'https://new.example.test');
  assert.equal(savedDraft?.type, 0);
  assert.equal(savedDraft?.id, 3);
  assert.equal(savedDraft?.autoUpdate, true);
  assert.equal(savedDraft?.customOrder, 3);
  hostRef = undefined;
  saveGate.resolve(true);
  assert.equal(await saving, false);
  assert.equal(owner.editingSubscription, original);
  assert.equal(owner.subscriptionName, '  新名  ');
  assert.equal(owner.subscriptionUrl, '  https://new.example.test  ');

  const saved: SourceSubscriptionDraft[] = [];
  const host2 = {
    saveSubscriptionWithOutcome: async (_identity: string, draft: SourceSubscriptionDraft) => {
      saved.push(draft);
      return { saved: true };
    },
  } as unknown as SourceOrchestrator;
  hostRef = host2;
  assert.equal(await owner.saveEditor(host2, 'id1', () => hostRef), true);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].expected, original);
  assert.equal(owner.editingSubscription, undefined);
  assert.equal(owner.subscriptionName, '');
  assert.equal(owner.subscriptionUrl, '');
  assert.equal(owner.replacementSubscription, false);

  owner.openEditor();
  owner.setSubscriptionName(' 新订阅 ');
  owner.setSubscriptionUrl(' https://sub.example.test ');
  owner.setReplacementSubscription(true);
  assert.equal(await owner.saveEditor(host2, 'id1', () => hostRef), true);
  assert.equal(saved.length, 2);
  assert.equal(saved[1].expected, undefined);
  assert.equal(saved[1].name, '新订阅');
  assert.equal(saved[1].url, 'https://sub.example.test');
  assert.equal(saved[1].type, 2);
  assert.equal(saved[1].id, undefined);
  assert.equal(saved[1].autoUpdate, false);
  assert.equal(saved[1].customOrder, 0);
  owner.closeEditor();
  assert.equal(owner.editingSubscription, undefined);
});

test('subscription review selection fences toggles, apply dispatch and host changes', async () => {
  const activeSubscription = subscription(5);
  const changes: RuleSourceChange[] = [
    { sourceId: 's1', name: 'A', kind: 'added' },
    { sourceId: 's2', name: 'B', kind: 'update' },
    { sourceId: 's3', name: 'C', kind: 'conflict' },
    { sourceId: 's4', name: 'D', kind: 'removedRemote' },
  ];
  const activeReview = reviewOf('plan-1', activeSubscription, changes,
    [{ sourceId: 's3', candidate: {}, expectedVersion: 'v1' }]);
  const otherReview = reviewOf('plan-2', subscription(6), [{ sourceId: 'x1', name: 'X', kind: 'added' }]);
  const reviews = [activeReview, otherReview];
  const selection = new SourceSubscriptionReviewSelection();
  selection.reset(reviews);
  assert.equal(selection.reviewGeneration, 1);
  assert.equal(selection.reviewIndex, 0);
  assert.deepEqual(selection.reviewIds, ['s1', 's2']);
  assert.deepEqual(selection.selectedIds(reviews), ['s1', 's2']);
  assert.equal(selection.canApply(reviews), true);
  selection.toggle(reviews, 0, activeSubscription.id, 's3', false, true);
  selection.toggle(reviews, 1, 999, 's3', false, true);
  selection.toggle(reviews, 1, activeSubscription.id, 's3', true, true);
  selection.toggle(reviews, 1, activeSubscription.id, 's3', false, false);
  assert.deepEqual(selection.reviewIds, ['s1', 's2']);
  selection.toggle(reviews, 1, activeSubscription.id, 's3', false, true);
  assert.deepEqual(selection.reviewIds, ['s1', 's2', 's3']);
  selection.toggle(reviews, 1, activeSubscription.id, 's1', false, true);
  assert.deepEqual(selection.selectedIds(reviews), ['s2', 's3']);
  selection.reviewIds = ['s1', 's4', 's1', 's2'];
  assert.deepEqual(selection.selectedIds(reviews), ['s1', 's2']);
  selection.toggle(reviews, 1, activeSubscription.id, 's9', false, true);
  assert.deepEqual(selection.reviewIds, ['s1', 's4', 's1', 's2', 's9']);
  assert.deepEqual(selection.selectedIds(reviews), ['s1', 's2']);
  selection.select(reviews, 1);
  assert.equal(selection.reviewIndex, 1);
  assert.deepEqual(selection.reviewIds, ['x1']);
  assert.equal(selection.active(reviews), otherReview);
  const generationAfterSelect = selection.reviewGeneration;
  selection.onReviewsChanged([activeReview]);
  assert.equal(selection.reviewIndex, 0);
  assert.equal(selection.reviewGeneration, generationAfterSelect + 1);
  assert.deepEqual(selection.reviewIds, ['s1', 's2']);
  selection.onReviewsChanged([]);
  assert.equal(selection.reviewIndex, 0);
  assert.deepEqual(selection.reviewIds, []);
  assert.equal(selection.active([]), undefined);
  assert.deepEqual(selection.selectedIds([]), []);
  assert.equal(selection.canApply([]), false);
  const noPlan = reviewOf('', activeSubscription, changes);
  selection.select([noPlan], 0);
  assert.equal(selection.canApply([noPlan]), false);
  assert.equal(selection.beginApply([noPlan]), undefined);
  selection.select(reviews, 0);
  const request = selection.beginApply(reviews);
  assert.ok(request);
  assert.equal(request?.planId, 'plan-1');
  assert.equal(request?.review, activeReview);
  assert.equal(request?.generation, selection.reviewGeneration);
  assert.deepEqual(request?.selectedIds, ['s1', 's2']);
  assert.equal(selection.accepts(reviews, request!), true);
  selection.select(reviews, 0);
  assert.equal(selection.accepts(reviews, request!), false);
  assert.equal(selection.label('added'), '新增');
  assert.equal(selection.label('update'), '可更新');
  assert.equal(selection.label('conflict'), '冲突');
  assert.equal(selection.label('removedRemote'), '远端已移除');
  assert.equal(selection.label('localOnly'), '仅本地');
  assert.equal(selection.label('unchanged'), '无变化');

  const reviewsForApply = [activeReview, otherReview];
  const calls: Array<{ identity: string; review: SourceSubscriptionReview; ids: string[] }> = [];
  const applyStarted = Promise.withResolvers<void>();
  const applyGate = Promise.withResolvers<SourceSubscriptionApplyOutcome>();
  let hostRef: SourceOrchestrator | undefined;
  const host = {
    applySubscription: async (identity: string, review: SourceSubscriptionReview, ids: string[]) => {
      calls.push({ identity, review, ids });
      applyStarted.resolve();
      return applyGate.promise;
    },
  } as unknown as SourceOrchestrator;
  hostRef = host;
  const selection2 = new SourceSubscriptionReviewSelection();
  selection2.reset(reviewsForApply);
  const callbacks: Array<{ planId: string; outcome: SourceSubscriptionApplyOutcome }> = [];
  let running: Promise<void> | undefined;
  selection2.applySelected(reviewsForApply, {
    identity: () => 'id1',
    reviews: () => reviewsForApply,
    host: () => hostRef,
    runTask: (action: (target: SourceOrchestrator) => Promise<void>) => {
      running = action(host);
      return running;
    },
    onApplied: (planId: string, outcome: SourceSubscriptionApplyOutcome) => {
      callbacks.push({ planId, outcome });
    },
  });
  await applyStarted.promise;
  assert.equal(calls.length, 1);
  assert.equal(calls[0].identity, 'id1');
  assert.equal(calls[0].review, activeReview);
  assert.deepEqual(calls[0].ids, ['s1', 's2']);
  hostRef = undefined;
  applyGate.resolve('partial');
  await running;
  assert.deepEqual(callbacks, []);

  const successCalls: string[] = [];
  const host2 = {
    applySubscription: async (_identity: string, review: SourceSubscriptionReview, ids: string[]) => {
      successCalls.push(`${review.plan?.planId}:${ids.join(',')}`);
      return 'applied';
    },
  } as unknown as SourceOrchestrator;
  hostRef = host2;
  const selection3 = new SourceSubscriptionReviewSelection();
  selection3.reset(reviewsForApply);
  let finished: Promise<void> | undefined;
  selection3.applySelected(reviewsForApply, {
    identity: () => 'id2',
    reviews: () => reviewsForApply,
    host: () => hostRef,
    runTask: (action: (target: SourceOrchestrator) => Promise<void>) => {
      finished = action(host2);
      return finished;
    },
    onApplied: (planId: string, outcome: SourceSubscriptionApplyOutcome) => {
      callbacks.push({ planId, outcome });
    },
  });
  await finished;
  assert.deepEqual(successCalls, ['plan-1:s1,s2']);
  assert.deepEqual(callbacks, [{ planId: 'plan-1', outcome: 'applied' }]);

  const selection4 = new SourceSubscriptionReviewSelection();
  selection4.reset(reviewsForApply);
  let deferredAction: ((target: SourceOrchestrator) => Promise<void>) | undefined;
  let staleCallbacks = 0;
  selection4.applySelected(reviewsForApply, {
    identity: () => 'id1',
    reviews: () => reviewsForApply,
    host: () => host2,
    runTask: (action: (target: SourceOrchestrator) => Promise<void>) => {
      deferredAction = action;
      return Promise.resolve();
    },
    onApplied: () => { staleCallbacks += 1; },
  });
  selection4.select(reviewsForApply, 1);
  assert.ok(deferredAction);
  await deferredAction!(host2);
  assert.equal(staleCallbacks, 0);
  assert.deepEqual(successCalls, ['plan-1:s1,s2']);

  // Live reviews/identity getters reject queued dispatch when parent snapshot changes before runTask runs.
  let liveIdentity = 'id1';
  let liveReviews = reviewsForApply.slice();
  const selection5 = new SourceSubscriptionReviewSelection();
  selection5.reset(liveReviews);
  let gatedAction: ((target: SourceOrchestrator) => Promise<void>) | undefined;
  let gatedCallbacks = 0;
  selection5.applySelected(liveReviews, {
    identity: () => liveIdentity,
    reviews: () => liveReviews,
    host: () => host2,
    runTask: (action: (target: SourceOrchestrator) => Promise<void>) => {
      gatedAction = action;
      return Promise.resolve();
    },
    onApplied: () => { gatedCallbacks += 1; },
  });
  liveReviews = [otherReview];
  await gatedAction!(host2);
  liveReviews = reviewsForApply.slice();
  liveIdentity = 'id2';
  await gatedAction!(host2);
  assert.equal(gatedCallbacks, 0);
  assert.deepEqual(successCalls, ['plan-1:s1,s2']);
});

test('check panel clears toggling on open and fences late toggles after close or reopen', () => {
  const panel = new SourceCheckPanelPresentation();
  // Bind togglingHandler once at generation=0 (matching SourceCheckSheet mounted in ArkUI V1).
  const sheetHandler = panel.togglingHandler();
  assert.equal(panel.isOpen(), false);
  sheetHandler(true);
  assert.equal(panel.toggling, false);
  assert.equal(panel.close(), false);
  assert.equal(panel.open([], true, false), false);
  assert.equal(panel.open(['s1'], false, false), false);
  assert.equal(panel.open(['s1'], true, true), false);
  assert.equal(panel.generation, 0);
  const input = ['s1', 's2'];
  assert.equal(panel.open(input, true, false), true);
  input.push('s3');
  assert.deepEqual(panel.ids, ['s1', 's2']);
  assert.equal(panel.isOpen(), true);
  assert.equal(panel.generation, 1);
  assert.equal(panel.toggling, false);
  sheetHandler(true);
  assert.equal(panel.toggling, true);
  assert.equal(panel.close(), true);
  assert.equal(panel.generation, 2);
  assert.equal(panel.isOpen(), false);
  assert.equal(panel.toggling, false);
  assert.equal(panel.close(), false);
  sheetHandler(true);
  assert.equal(panel.toggling, false);
  assert.equal(panel.open(['s4'], true, false), true);
  assert.equal(panel.generation, 3);
  assert.equal(panel.toggling, false);
  sheetHandler(true);
  assert.equal(panel.toggling, true);
  assert.equal(panel.open(['s5'], true, false), true);
  assert.equal(panel.generation, 4);
  assert.equal(panel.toggling, false);
  assert.deepEqual(panel.ids, ['s5']);
  sheetHandler(true);
  assert.equal(panel.toggling, true);
  sheetHandler(false);
  assert.equal(panel.toggling, false);
  panel.setToggling(3, true);
  assert.equal(panel.toggling, false);
  panel.setToggling(4, true);
  assert.equal(panel.toggling, true);

  const panel2 = new SourceCheckPanelPresentation();
  panel2.open(['s1'], true, false);
  panel2.setToggling(panel2.generation, true);
  panel2.ids = [];
  assert.equal(panel2.close(), true);
  assert.equal(panel2.toggling, false);
  assert.equal(panel2.generation, 2);
});

test('recovery presentation gates original dispatch and clears state on active receipt', async () => {
  const recovery = new SourceRecoveryPresentation();
  const ref = recovery.ref('id1', 'catalog', 'op-1');
  const calls: string[] = [];
  const receipt: SourceRecoveredImport = { operationId: 'op-1', outcome: importOutcome() };
  let loadArgs: unknown[] | undefined;
  const observed: Array<{ visible: boolean; current: boolean }> = [];
  const host = {
    loadOriginal: async (...args: unknown[]) => {
      loadArgs = args;
      observed.push({ visible: (args[4] as () => boolean)(), current: (args[5] as () => boolean)() });
      return receipt;
    },
  } as unknown as SourceOrchestrator;
  const ports = {
    identity: () => 'id1',
    pane: () => 'catalog',
    acceptsAction: () => true,
    recoverySurfaceVisible: () => true,
    mounted: () => true,
    run: async (action: (target: SourceOrchestrator) => Promise<void>) => {
      calls.push('run');
      await action(host);
    },
  };
  await recovery.recoverOriginal(ref, 2, false, ports);
  assert.deepEqual(calls, []);
  assert.equal(recovery.recovering, undefined);
  recovery.setActiveRecovery(ref);
  await recovery.recoverOriginal(ref, 2, false, { ...ports, identity: () => 'id2' });
  await recovery.recoverOriginal(ref, 2, false, { ...ports, pane: () => 'groups' });
  await recovery.recoverOriginal(ref, 2, false, { ...ports, recoverySurfaceVisible: () => false });
  await recovery.recoverOriginal(ref, 2, false, { ...ports, acceptsAction: () => false });
  assert.deepEqual(calls, []);
  assert.equal(loadArgs, undefined);

  const presented: SourceRecoveredImport[] = [];
  let targetChecks = 0;
  recovery.registerImportRecovery({
    current: (id: string) => { targetChecks += 1; return id === 'op-1'; },
    present: (value: SourceRecoveredImport) => { presented.push(value); },
  });
  await recovery.recoverOriginal(ref, 2, true, ports);
  assert.deepEqual(calls, ['run']);
  assert.ok(loadArgs);
  assert.equal(loadArgs?.[0], 'id1');
  assert.equal(loadArgs?.[1], true);
  assert.equal(loadArgs?.[2], 'op-1');
  assert.equal(loadArgs?.[3], 2);
  assert.equal(typeof loadArgs?.[4], 'function');
  assert.equal(typeof loadArgs?.[5], 'function');
  assert.deepEqual(observed, [{ visible: true, current: true }]);
  assert.equal((loadArgs?.[4] as () => boolean)(), true);
  assert.equal((loadArgs?.[5] as () => boolean)(), false);
  assert.ok(targetChecks >= 1);
  assert.equal(recovery.importRecovery, undefined);
  assert.deepEqual(presented, [receipt]);
  assert.equal(recovery.recovering, undefined);

  const otherRef = recovery.ref('id1', 'catalog', 'op-2');
  recovery.setActiveRecovery(ref);
  recovery.clearActiveRecovery(otherRef);
  assert.equal(recovery.activeRecovery, ref);
  recovery.clearActiveRecovery(ref);
  assert.equal(recovery.activeRecovery, undefined);
  const target = { current: () => true, present: () => {} };
  recovery.setActiveRecovery(ref);
  recovery.registerImportRecovery(target);
  recovery.recovering = { operationId: 'op-1', retry: false };
  recovery.retire();
  assert.equal(recovery.activeRecovery, undefined);
  assert.equal(recovery.importRecovery, undefined);
  assert.equal(recovery.recovering, undefined);
});

test('recovery presentation fences stale receipts, replaced targets and mounted cleanup', async () => {
  const recovery = new SourceRecoveryPresentation();
  const ref = recovery.ref('id1', 'catalog', 'op-1');
  const gate = Promise.withResolvers<SourceRecoveredImport | undefined>();
  let visibleFn: (() => boolean) | undefined;
  let currentFn: (() => boolean) | undefined;
  const host = {
    loadOriginal: async (_identity: string, _retry: boolean, _operationId: string, _generation: number,
      visible: () => boolean, current: () => boolean) => {
      visibleFn = visible;
      currentFn = current;
      return gate.promise;
    },
  } as unknown as SourceOrchestrator;
  let mounted = true;
  let liveIdentity = 'id1';
  let livePane = 'catalog';
  const ports = {
    identity: () => liveIdentity,
    pane: () => livePane,
    acceptsAction: () => true,
    recoverySurfaceVisible: () => true,
    mounted: () => mounted,
    run: async (action: (target: SourceOrchestrator) => Promise<void>) => { await action(host); },
  };
  recovery.setActiveRecovery(ref);
  const presented: SourceRecoveredImport[] = [];
  recovery.registerImportRecovery({
    current: () => true,
    present: (value: SourceRecoveredImport) => { presented.push(value); },
  });
  const running = recovery.recoverOriginal(ref, 1, false, ports);
  assert.ok(visibleFn);
  assert.ok(currentFn);
  assert.equal(recovery.recovering?.operationId, 'op-1');
  assert.equal(recovery.recovering?.retry, false);
  liveIdentity = 'id2';
  assert.equal(visibleFn!(), false, 'mid-flight identity switch must fail visible()');
  liveIdentity = 'id1';
  livePane = 'groups';
  assert.equal(visibleFn!(), false, 'mid-flight pane switch must fail visible()');
  livePane = 'catalog';
  recovery.setActiveRecovery(recovery.ref('id1', 'catalog', 'op-2'));
  assert.equal(visibleFn!(), false);
  recovery.setActiveRecovery(ref);
  assert.equal(visibleFn!(), true);
  assert.equal(currentFn!(), true);
  let latePresent = 0;
  recovery.registerImportRecovery({ current: () => true, present: () => { latePresent += 1; } });
  assert.equal(currentFn!(), false);
  mounted = false;
  gate.resolve({ operationId: 'op-1', outcome: importOutcome() });
  await running;
  assert.equal(latePresent, 0);
  assert.deepEqual(presented, []);
  assert.notEqual(recovery.importRecovery, undefined);
  assert.equal(recovery.recovering?.operationId, 'op-1');

  mounted = true;
  const host2 = {
    loadOriginal: async () => undefined,
  } as unknown as SourceOrchestrator;
  const ports2 = {
    ...ports,
    run: async (action: (target: SourceOrchestrator) => Promise<void>) => { await action(host2); },
  };
  await recovery.recoverOriginal(ref, 1, false, ports2);
  assert.equal(recovery.recovering, undefined);
});
