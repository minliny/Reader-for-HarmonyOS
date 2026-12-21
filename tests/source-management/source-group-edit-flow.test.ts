import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
import type {
  BookSource,
  SourceGroupCatalogData,
  SourceGroupMutateData,
  SourceGroupMutateParams,
} from '../../entry/src/main/ets/common/SourceContracts.ts';
import { sourceGroupCounts } from '../../entry/src/main/ets/features/source/application/SourceCatalogPolicy.ts';
import type { SourceManagementSnapshot } from '../../entry/src/main/ets/features/source/application/SourceOrchestrator.ts';
import { buildSourceGroupMutationRequest } from '../../entry/src/main/ets/features/source/presentation/SourceBatchPolicy.ts';
import {
  STRICT_ARKTS_UTIL_STUB,
  STRICT_HILOG_STUB,
  STRICT_OHOS_URL_STUB,
  STRICT_OHOS_UTIL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

// Only runtime/platform ports are stubbed. SourceGateway, SourceWire and
// RulesMutationOwner stay real so encodeGroupMutation/readGroupMutation and the
// original-rule receipt envelope execute against the host request boundary.
const hooks = registerStrictHarmonyHooks({
  specifiers: {
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    '@ohos.hilog': STRICT_HILOG_STUB,
    '@kit.ArkTS': STRICT_ARKTS_UTIL_STUB,
    '@ohos.util': STRICT_OHOS_UTIL_STUB,
    '@ohos.url': STRICT_OHOS_URL_STUB,
    '@ohos.file.fs': createStrictHarmonyFsStub(),
  },
  suffixes: {
    '/ReaderRuntimeOwner': `export class ReaderRuntimeOwner {
  static isCurrent(owner) { return owner !== undefined && owner._alive !== false; }
}`,
    '/ReaderRuntimeIdentity': 'export function isCurrentRuntimeOwner(r) { return r?._alive !== false; }',
    '/ReaderRuntimePort': `
      export function isCurrentRuntimeRequestPort(r) { return r?._alive !== false; }
      export function currentRuntimeRequestPort() { return {}; }
    `,
    '/ReaderUIVerificationProbe': 'export const ReaderUIVerificationProbe = { enabled() { return false; }, emit() {} };',
    '/SourceCheckSession': `export class SourceCheckSession { updateSources() {} dispose() {} retire() {} shutdown() {} }
export function sourceCheckStepInvalidated(step) { return step?.executed === true && step?.status === 'fail' && step?.reason === 'source_version_changed'; }`,
  },
});

const { SourceGateway } = await import('../../entry/src/main/ets/features/source/application/SourceGateway.ts');
const { SourceOrchestrator } = await import('../../entry/src/main/ets/features/source/application/SourceOrchestrator.ts');
const { encodeGroupMutation, readGroupMutation } = await import('../../entry/src/main/ets/features/source/application/SourceWire.ts');

after(() => {
  hooks.deregister();
});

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

function cloneCatalog(catalog: SourceGroupCatalogData): SourceGroupCatalogData {
  return {
    version: catalog.version,
    revision: catalog.revision,
    groups: catalog.groups.map(group => ({ ...group })),
    memberships: catalog.memberships.map(member => ({ ...member })),
  };
}

type ReceiptFault = 'wrongRevision' | 'wrongMembers';

interface MutationGate {
  entered: Promise<void>;
  release: () => void;
}

function createGroupFlow(initialSources: BookSource[], initialCatalog: SourceGroupCatalogData) {
  let sources: BookSource[] = initialSources.slice();
  let catalog: SourceGroupCatalogData = cloneCatalog(initialCatalog);
  let failLoadSources = false;
  let failCatalog = false;
  let holdMutate: ReturnType<typeof Promise.withResolvers<void>> | undefined;
  let mutateEntered: ReturnType<typeof Promise.withResolvers<void>> | undefined;
  let nextReceiptFault: ReceiptFault | undefined;
  let mutationHead: { operationId: string; sequence: number; payloadFingerprint: string } | null = null;
  const mutationReceipts = new Map<string, Record<string, unknown>>();
  let mutateCalls = 0;
  let loadSourceCalls = 0;
  let loadCatalogCalls = 0;
  let requestId = 0;
  const mutations: Array<Record<string, unknown>> = [];
  const payloadFingerprint = 'a'.repeat(64);
  const ackFingerprint = 'b'.repeat(64);

  const event = (data: Record<string, unknown>) => {
    requestId += 1;
    return { type: 'result', protocolVersion: 1, requestId, deliveryId: requestId, data };
  };
  const wireSources = () => sources.map(source => ({
    sourceId: source.sourceId,
    name: source.name,
    baseUrl: source.baseUrl,
    enabled: source.enabled,
    bookSourceGroup: source.group,
    sourceVersion: source.sourceVersion,
  }));
  const applyGroupMutation = (params: Record<string, unknown>): Record<string, unknown> => {
    const action = params.action as string;
    const revision = (params.expectedRevision as number) + 1;
    if (action === 'delete' && params.targetGroupId !== '') {
      throw new Error('source.group.mutate delete requires an empty targetGroupId');
    }
    if (action === 'delete' || action === 'rename') {
      if (typeof params.groupId !== 'string') throw new Error('source.group.mutate requires the original groupId');
    }
    if (action === 'rename') {
      const previous = catalog.groups.find(group => group.groupId === params.groupId)?.name;
      const nextName = params.name as string;
      catalog = {
        ...catalog, revision,
        groups: catalog.groups.map(group => group.groupId === params.groupId ? { ...group, name: nextName } : group),
      };
      sources = sources.map(source =>
        previous !== undefined && source.group === previous ? { ...source, group: nextName } : source);
      return { version: 1, revision, action, groupId: params.groupId as string, affectedSourceIds: [] };
    }
    if (action === 'assign') {
      const target = params.targetGroupId as string;
      const ids = new Set(params.sourceIds as string[]);
      const targetGroup = catalog.groups.find(group => group.groupId === target);
      catalog = {
        ...catalog, revision,
        memberships: [
          ...catalog.memberships.filter(member => !ids.has(member.sourceId)),
          ...Array.from(ids).map(sourceId => ({
            sourceId, groupId: target, locallyAssigned: true,
          })),
        ],
      };
      sources = sources.map(source =>
        ids.has(source.sourceId) ? { ...source, group: target === '' ? undefined : targetGroup?.name } : source);
      return { version: 1, revision, action, groupId: target, affectedSourceIds: Array.from(ids) };
    }
    const moved = catalog.memberships.filter(member => member.groupId === params.groupId).map(member => member.sourceId);
    catalog = {
      ...catalog, revision,
      groups: catalog.groups.filter(group => group.groupId !== params.groupId),
      memberships: catalog.memberships.map(member => member.groupId === params.groupId
        ? { ...member, groupId: '', locallyAssigned: true } : member),
    };
    sources = sources.map(source =>
      moved.includes(source.sourceId) ? { ...source, group: undefined } : source);
    return { version: 1, revision, action, groupId: params.groupId as string, affectedSourceIds: moved };
  };
  const runtime: Record<string, unknown> = {
    _alive: true,
    supportsCoreCapability: (capability: string) => [
      'rules.mutation.exact.v1',
      'rules.mutation.source-groups.v1',
      'source.group.metadata.v1',
      'source.list.summary.v1',
    ].includes(capability),
    sourceManagementCatalogRevision: () => 1,
    observeSourceManagementChanges: () => () => {},
    request: async (
      method: string,
      params: Record<string, unknown>,
      options?: { canDispatch?: () => boolean; onDispatch?: () => void },
    ) => {
      if (options?.canDispatch?.() === false) throw new Error('not dispatched');
      if (method === 'source.list') {
        loadSourceCalls += 1;
        if (failLoadSources) throw new Error('sources readback failed');
        return event({ sources: wireSources() });
      }
      if (method === 'source.group.catalog') {
        loadCatalogCalls += 1;
        if (failCatalog) throw new Error('catalog readback failed');
        return event({ ...cloneCatalog(catalog) } as unknown as Record<string, unknown>);
      }
      if (method === 'rules.mutation.query') {
        const operationId = params.operationId as string | undefined;
        if (operationId === undefined) return event({ head: mutationHead, receipt: null });
        return event({ head: mutationHead, receipt: mutationReceipts.get(operationId) ?? null });
      }
      if (method === 'rules.mutation.apply') {
        const mutation = params.mutation as { method: string; params: Record<string, unknown> };
        if (mutation.method !== 'source.group.mutate') throw new Error(`unexpected mutation ${mutation.method}`);
        const wireParams = mutation.params;
        mutateCalls += 1;
        mutations.push(wireParams);
        options?.onDispatch?.();
        mutateEntered?.resolve();
        if (holdMutate !== undefined) await holdMutate.promise;
        const fault = nextReceiptFault;
        nextReceiptFault = undefined;
        let data = applyGroupMutation(wireParams);
        if (fault === 'wrongRevision') data = { ...data, revision: (data.revision as number) + 1 };
        else if (fault === 'wrongMembers') data = { ...data, affectedSourceIds: (data.affectedSourceIds as string[]).slice(0, 1) };
        const sequence = params.sequence as number;
        const operationId = params.operationId as string;
        const binding = { operationId, sequence, payloadFingerprint };
        const receipt = { binding, method: mutation.method, ackFingerprint, outcome: 'applied', data };
        mutationHead = { operationId, sequence, payloadFingerprint };
        mutationReceipts.set(operationId, receipt);
        return event(receipt);
      }
      throw new Error(`unexpected host request ${method}`);
    },
  };
  return {
    runtime,
    mutations,
    mutateCalls: () => mutateCalls,
    loadSourceCalls: () => loadSourceCalls,
    loadCatalogCalls: () => loadCatalogCalls,
    setFailCatalog: (value: boolean) => { failCatalog = value; },
    setFailLoadSources: (value: boolean) => { failLoadSources = value; },
    holdNextMutation: (): MutationGate => {
      holdMutate = Promise.withResolvers<void>();
      mutateEntered = Promise.withResolvers<void>();
      return {
        entered: mutateEntered.promise,
        release: () => { holdMutate?.resolve(); },
      };
    },
    injectNextReceiptFault: (fault: ReceiptFault) => { nextReceiptFault = fault; },
    serverSources: () => sources.slice(),
    serverCatalog: () => cloneCatalog(catalog),
  };
}

async function waitForInitialLoad(
  orchestrator: { current(): SourceManagementSnapshot },
  revision: number,
  sourceCount: number,
): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (orchestrator.current().catalog?.revision === revision &&
      orchestrator.current().sources.length === sourceCount) return;
    await new Promise<void>(resolve => setImmediate(resolve));
  }
  assert.fail('initial sources and group catalog must load');
}

test('SourceOrchestrator.editGroup preserves rename, mixed refresh failure, delete retention and late settlement through the real SourceGateway and host request boundary', async () => {
  const src1 = makeSource('src-1', true, 'ver-1', 'Group');
  const src2 = makeSource('src-2', false, 'ver-2', 'Other');
  const src3 = makeSource('src-3', true, 'ver-3');
  const flow = createGroupFlow([src1, src2, src3], {
    version: 1, revision: 5,
    groups: [{ groupId: 'g1', name: 'Group' }, { groupId: 'g2', name: 'Other' }],
    memberships: [
      { sourceId: 'src-1', groupId: 'g1', locallyAssigned: true },
      { sourceId: 'src-2', groupId: 'g2', locallyAssigned: true },
    ],
  });
  const orchestrator = new SourceOrchestrator(flow.runtime as never);
  let latest!: SourceManagementSnapshot;
  let gate: MutationGate | undefined;
  orchestrator.attach('u04-groups', () => true, snap => { latest = snap; });
  try {
    await waitForInitialLoad(orchestrator, 5, 3);

    const renameRequest = buildSourceGroupMutationRequest('rename', latest, [], 'g1', ' Renamed ');
    assert.ok(renameRequest);
    assert.equal((await orchestrator.editGroupWithOutcome('u04-groups', renameRequest)).ok, true);
    assert.equal(flow.mutateCalls(), 1);
    assert.deepEqual(flow.mutations[0], {
      expectedRevision: 5, action: 'rename', groupId: 'g1', name: 'Renamed',
    });
    assert.equal(Object.hasOwn(flow.mutations[0], 'targetGroupId'), false);
    assert.equal(Object.hasOwn(flow.mutations[0], 'sourceIds'), false);
    assert.equal(latest.catalog?.revision, 6);
    assert.equal(latest.catalog?.groups.find(group => group.groupId === 'g1')?.name, 'Renamed');
    assert.equal(latest.sources.find(source => source.sourceId === 'src-1')?.group, 'Renamed');
    assert.equal(latest.statusKind, 'success');
    assert.equal(latest.statusMessage, '分组已保存');

    // Mixed refresh result: the confirmed assignment stays visible while the source list readback fails.
    flow.setFailLoadSources(true);
    const assignRequest = buildSourceGroupMutationRequest('assign', latest, ['src-3'], 'g1');
    assert.ok(assignRequest);
    assert.equal((await orchestrator.editGroupWithOutcome('u04-groups', assignRequest)).ok, true);
    assert.equal(flow.mutateCalls(), 2);
    assert.deepEqual(flow.mutations[1], {
      expectedRevision: 6, action: 'assign', sourceIds: ['src-3'], targetGroupId: 'g1',
    });
    assert.equal(latest.catalog?.revision, 7);
    assert.deepEqual(latest.catalog?.memberships.find(member => member.sourceId === 'src-3'),
      { sourceId: 'src-3', groupId: 'g1', locallyAssigned: true });
    assert.equal(latest.sources.find(source => source.sourceId === 'src-3')?.group, 'Renamed');
    assert.equal(latest.listReadFailed, true);
    assert.equal(latest.statusKind, 'error');
    assert.match(latest.statusMessage, /分组已保存.*列表刷新失败/);
    flow.setFailLoadSources(false);
    await orchestrator.reload('u04-groups');
    assert.equal(flow.mutateCalls(), 2, 'read-only retry must not write again');
    assert.equal(latest.listReadFailed, false);
    assert.equal(latest.catalog?.revision, 7);
    assert.equal(latest.sources.find(source => source.sourceId === 'src-3')?.group, 'Renamed');

    // Deleting a group keeps every source and only clears its group membership.
    const deleteRequest = buildSourceGroupMutationRequest('delete', latest, [], 'g2');
    assert.ok(deleteRequest);
    assert.equal((await orchestrator.editGroupWithOutcome('u04-groups', deleteRequest)).ok, true);
    assert.equal(flow.mutateCalls(), 3);
    assert.deepEqual(flow.mutations[2], {
      expectedRevision: 7, action: 'delete', groupId: 'g2', targetGroupId: '',
    });
    assert.equal(flow.mutations[2]['groupId'], 'g2');
    assert.equal(flow.mutations[2]['expectedRevision'], 7);
    assert.equal(flow.mutations[2]['targetGroupId'], '');
    assert.equal(Object.hasOwn(flow.mutations[2], 'name'), false);
    assert.equal(Object.hasOwn(flow.mutations[2], 'sourceIds'), false);
    assert.equal(latest.catalog?.revision, 8);
    assert.deepEqual(latest.catalog?.groups.map(group => group.groupId), ['g1']);
    assert.equal(latest.catalog?.memberships.some(member => member.groupId === 'g2'), false);
    assert.deepEqual(latest.sources.map(source => source.sourceId).sort(), ['src-1', 'src-2', 'src-3']);
    assert.equal(latest.sources.find(source => source.sourceId === 'src-2')?.group, undefined);
    assert.deepEqual(latest.catalog?.memberships.find(m => m.sourceId === 'src-2'),
      { sourceId: 'src-2', groupId: '', locallyAssigned: true });
    const summary = sourceGroupCounts(latest.sources, latest.catalog);
    assert.equal(summary.total, 3);
    assert.equal(summary.ungroupedTotal, 1);

    // A late gateway settlement after the page detaches still settles the confirmed snapshot
    // without emitting or starting another refresh.
    gate = flow.holdNextMutation();
    const lateRequest = buildSourceGroupMutationRequest('rename', latest, [], 'g1', 'Late');
    assert.ok(lateRequest);
    const pending = orchestrator.editGroupWithOutcome('u04-groups', lateRequest).then(r => r.ok);
    await gate.entered;
    const catalogReadsBeforeDetach = flow.loadCatalogCalls();
    const sourceReadsBeforeDetach = flow.loadSourceCalls();
    orchestrator.detach('u04-groups');
    gate.release();
    assert.equal(await pending, true);
    assert.equal(flow.mutateCalls(), 4);
    assert.deepEqual(flow.mutations[3], {
      expectedRevision: 8, action: 'rename', groupId: 'g1', name: 'Late',
    });
    assert.equal(orchestrator.current().catalog?.groups.find(group => group.groupId === 'g1')?.name, 'Late');
    assert.equal(orchestrator.current().sources.find(source => source.sourceId === 'src-1')?.group, 'Late');
    assert.equal(latest.catalog?.groups.find(group => group.groupId === 'g1')?.name, 'Renamed',
      'detached late settlement must not emit into the departed page');
    assert.equal(flow.loadCatalogCalls(), catalogReadsBeforeDetach, 'detached late settlement must not refresh the catalog');
    assert.equal(flow.loadSourceCalls(), sourceReadsBeforeDetach, 'detached late settlement must not refresh sources');
  } finally {
    gate?.release();
    orchestrator.detach('u04-groups');
  }
});

test('real SourceGateway encodes delete with the original groupId, expectedRevision and empty targetGroupId and validates receipts through SourceWire', async () => {
  const src1 = makeSource('src-1', true, 'ver-1', 'Group');
  const src2 = makeSource('src-2', false, 'ver-2', 'Other');
  const flow = createGroupFlow([src1, src2], {
    version: 1, revision: 5,
    groups: [{ groupId: 'g1', name: 'Group' }, { groupId: 'g2', name: 'Other' }],
    memberships: [
      { sourceId: 'src-1', groupId: 'g1', locallyAssigned: true },
      { sourceId: 'src-2', groupId: 'g2', locallyAssigned: true },
    ],
  });
  const gateway = new SourceGateway(flow.runtime as never);

  const encoded = encodeGroupMutation({
    action: 'delete', expectedRevision: 5, groupId: 'g2', name: 'ignored', sourceIds: ['src-2'], targetGroupId: 'ignored',
  } as SourceGroupMutateParams);
  assert.deepEqual(encoded, { expectedRevision: 5, action: 'delete', groupId: 'g2', targetGroupId: '' });
  assert.equal(encoded['targetGroupId'], '');
  assert.equal(Object.hasOwn(encoded, 'name'), false);
  assert.equal(Object.hasOwn(encoded, 'sourceIds'), false);

  const data: SourceGroupMutateData = await gateway.mutateSourceGroup({
    action: 'delete', expectedRevision: 5, groupId: 'g2',
  });
  assert.equal(flow.mutateCalls(), 1);
  assert.deepEqual(flow.mutations[0], { expectedRevision: 5, action: 'delete', groupId: 'g2', targetGroupId: '' });
  assert.equal(flow.mutations[0]['groupId'], 'g2');
  assert.equal(flow.mutations[0]['expectedRevision'], 5);
  assert.equal(flow.mutations[0]['targetGroupId'], '');
  assert.deepEqual(data, { version: 1, revision: 6, action: 'delete', groupId: 'g2', affectedSourceIds: ['src-2'] });
  assert.deepEqual(flow.serverCatalog().memberships.find(m => m.sourceId === 'src-2'),
    { sourceId: 'src-2', groupId: '', locallyAssigned: true });
  assert.deepEqual(flow.serverCatalog().groups.map(group => group.groupId), ['g1']);
  assert.equal(flow.serverCatalog().memberships.some(member => member.groupId === 'g2'), false);
  assert.deepEqual(flow.serverSources().map(source => source.sourceId).sort(), ['src-1', 'src-2']);
  assert.equal(flow.serverSources().find(source => source.sourceId === 'src-2')?.group, undefined);

  const params = flow.mutations[0];
  for (const revision of [5, 7]) {
    assert.throws(() => readGroupMutation(params, { ...data, revision }), /书源分组结果与请求不符/);
  }
  assert.throws(() => readGroupMutation(params, { ...data, groupId: 'g1' }), /书源分组结果与请求不符/);
  assert.throws(() => readGroupMutation({ ...params, action: 'assign', sourceIds: ['src-1', 'src-2'], targetGroupId: 'g1' }, {
    version: 1, revision: 6, action: 'assign', groupId: 'g1', affectedSourceIds: ['src-1'],
  }), /书源分组成员回执不匹配/);
});

test('a wrong-revision delete receipt is rejected by the real gateway before the orchestrator applies the mutation', async () => {
  const flow = createGroupFlow([makeSource('src-1', true, 'ver-1', 'Group'), makeSource('src-2', false, 'ver-2', 'Other')], {
    version: 1, revision: 5,
    groups: [{ groupId: 'g1', name: 'Group' }, { groupId: 'g2', name: 'Other' }],
    memberships: [
      { sourceId: 'src-1', groupId: 'g1', locallyAssigned: true },
      { sourceId: 'src-2', groupId: 'g2', locallyAssigned: true },
    ],
  });
  const orchestrator = new SourceOrchestrator(flow.runtime as never);
  let latest!: SourceManagementSnapshot;
  orchestrator.attach('u04-groups', () => true, snap => { latest = snap; });
  try {
    await waitForInitialLoad(orchestrator, 5, 2);
    const deleteRequest = buildSourceGroupMutationRequest('delete', latest, [], 'g2');
    assert.ok(deleteRequest);
    flow.injectNextReceiptFault('wrongRevision');
    assert.equal((await orchestrator.editGroupWithOutcome('u04-groups', deleteRequest)).ok, false);
    assert.equal(flow.mutateCalls(), 1);
    assert.deepEqual(flow.mutations[0], { expectedRevision: 5, action: 'delete', groupId: 'g2', targetGroupId: '' });
    assert.equal(latest.catalog?.revision, 5);
    assert.deepEqual(latest.catalog?.groups.map(group => group.groupId), ['g1', 'g2']);
    assert.equal(latest.catalog?.memberships.some(member => member.sourceId === 'src-2' && member.groupId === 'g2'), true);
    assert.equal(latest.sources.find(source => source.sourceId === 'src-2')?.group, 'Other');
    assert.equal(latest.statusKind, 'warning');
    assert.match(latest.statusMessage, /书源分组结果与请求不符/);
  } finally {
    orchestrator.detach('u04-groups');
  }
});

test('a wrong-member assign receipt is rejected by the real gateway before the orchestrator applies the mutation', async () => {
  const flow = createGroupFlow([makeSource('src-1', true, 'ver-1', 'Group'), makeSource('src-2', false, 'ver-2', 'Other')], {
    version: 1, revision: 5,
    groups: [{ groupId: 'g1', name: 'Group' }, { groupId: 'g2', name: 'Other' }],
    memberships: [
      { sourceId: 'src-1', groupId: 'g1', locallyAssigned: true },
      { sourceId: 'src-2', groupId: 'g2', locallyAssigned: true },
    ],
  });
  const orchestrator = new SourceOrchestrator(flow.runtime as never);
  let latest!: SourceManagementSnapshot;
  orchestrator.attach('u04-groups', () => true, snap => { latest = snap; });
  try {
    await waitForInitialLoad(orchestrator, 5, 2);
    const assignRequest = buildSourceGroupMutationRequest('assign', latest, ['src-1', 'src-2'], 'g1');
    assert.ok(assignRequest);
    flow.injectNextReceiptFault('wrongMembers');
    assert.equal((await orchestrator.editGroupWithOutcome('u04-groups', assignRequest)).ok, false);
    assert.equal(flow.mutateCalls(), 1);
    assert.deepEqual(flow.mutations[0], {
      expectedRevision: 5, action: 'assign', sourceIds: ['src-1', 'src-2'], targetGroupId: 'g1',
    });
    assert.equal(latest.catalog?.revision, 5);
    assert.deepEqual(latest.catalog?.memberships, [
      { sourceId: 'src-1', groupId: 'g1', locallyAssigned: true },
      { sourceId: 'src-2', groupId: 'g2', locallyAssigned: true },
    ]);
    assert.equal(latest.sources.find(source => source.sourceId === 'src-2')?.group, 'Other');
    assert.equal(latest.statusKind, 'warning');
    assert.match(latest.statusMessage, /书源分组成员回执不匹配/);
  } finally {
    orchestrator.detach('u04-groups');
  }
});

test('confirmed ungroup survives failed reads and retry without another write', async () => {
  const flow = createGroupFlow([makeSource('src-1', true, 'ver-1', 'Group')], {
    version: 1, revision: 5, groups: [{ groupId: 'g1', name: 'Group' }],
    memberships: [{ sourceId: 'src-1', groupId: 'g1', locallyAssigned: false }],
  });
  const host = new SourceOrchestrator(flow.runtime as never);
  host.attach('ungroup', () => true, () => {});
  try {
    await waitForInitialLoad(host, 5, 1);
    flow.setFailLoadSources(true);
    flow.setFailCatalog(true);
    const request = buildSourceGroupMutationRequest('assign', host.current(), ['src-1'], '');
    assert.ok(request);
    assert.equal((await host.editGroupWithOutcome('ungroup', request)).ok, true);
    const expected = [{ sourceId: 'src-1', groupId: '', locallyAssigned: true }];
    assert.equal(host.current().listReadFailed, true);
    assert.equal(host.current().sources[0].group, undefined);
    assert.deepEqual(host.current().catalog?.memberships, expected);
    flow.setFailLoadSources(false);
    flow.setFailCatalog(false);
    await host.reload('ungroup');
    assert.equal(host.current().listReadFailed, false);
    assert.deepEqual(host.current().catalog?.memberships, expected);
    assert.equal(flow.mutateCalls(), 1);
  } finally {
    host.detach('ungroup');
  }
});
