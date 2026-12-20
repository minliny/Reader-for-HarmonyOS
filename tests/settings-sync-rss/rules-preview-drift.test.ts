import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate as nextTurn } from 'node:timers/promises';
import type { ManagedRuleSubscription, RuleSourceSubscriptionPreview } from '../../entry/src/main/ets/common/RulesManagementContracts.ts';
import { registerStrictHarmonyHooks } from '../helpers/strict-harmony-hooks.ts';

interface PreviewDriftHarness {
  subscriptions: ManagedRuleSubscription[];
  preview?: RuleSourceSubscriptionPreview;
  applyCalls: number;
}

const harness: PreviewDriftHarness = {
  subscriptions: [],
  applyCalls: 0,
};

(globalThis as Record<string, unknown>).__rulesPreviewDriftHarness = harness;

const gatewayStub = `
export class RulesMutationError extends Error {
  constructor(message, writeUncertain, coreRejected = false) {
    super(message);
    this.writeUncertain = writeUncertain;
    this.coreRejected = coreRejected;
  }
}
export class RulesManagementGateway {
  observeWrites() {}
  mutationSnapshot() {
    return {
      generation: 0,
      busy: false,
      confirmation: 'confirmed',
      label: '',
      method: '',
      message: '',
      blocked: false,
      canRetryOriginal: false,
      writeStage: 'core',
    };
  }
  async recoverMutation() { return this.mutationSnapshot(); }
  async listReplaceRules() { return []; }
  async listTxtTocRules() { return []; }
  async listDictRules() { return []; }
  async listRuleSubscriptions() { return globalThis.__rulesPreviewDriftHarness.subscriptions.slice(); }
  async captureSourceSubscription() { return {}; }
  async previewSourceSubscription() { return globalThis.__rulesPreviewDriftHarness.preview; }
  async previewReplaceRuleSubscription() { return globalThis.__rulesPreviewDriftHarness.preview; }
  async applySourceSubscription(_preview, ids) {
    globalThis.__rulesPreviewDriftHarness.applyCalls += 1;
    return ids;
  }
  async applyReplaceRuleSubscription(_preview, ids) {
    globalThis.__rulesPreviewDriftHarness.applyCalls += 1;
    return ids;
  }
}
`;

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    '../application/RulesManagementGateway': gatewayStub,
    '../../../app/ReaderWriteEvidence': 'export class ReaderWriteEvidence { confirmed() {} }',
  },
  suffixes: {
    '/ReaderRuntimeOwner': 'export class ReaderRuntimeOwner { static isCurrent(owner) { return owner?.__current === true; } }',
  },
  loadEts: true,
  stripEtsDecorators: true,
});

const { RulesManagementPresentation, validateRulesSubscriptionPreviewApply } =
  await import('../../entry/src/main/ets/features/settings/presentation/RulesManagementPresentation.ets');
hooks.deregister();

async function waitUntil(predicate: () => boolean, label: string, maxTurns: number = 100): Promise<void> {
  for (let turn = 0; turn < maxTurns; turn += 1) {
    if (predicate()) return;
    await nextTurn();
  }
  assert.fail(`Timed out waiting for: ${label}`);
}

test('§3: applySubscriptionPreview blocks drifted subscription, expired preview, advanced readGeneration, baselinePending, and non-eligible candidate IDs with 0 writes', async () => {
  const sub: ManagedRuleSubscription = {
    id: 10,
    name: 'Replace Sub',
    url: 'https://sub.example/replace.json',
    type: 2,
    autoUpdate: true,
    customOrder: 0,
    update: 0,
  };
  harness.subscriptions = [sub];
  harness.applyCalls = 0;
  harness.preview = {
    subscriptionId: 10,
    planId: '10:plan-1',
    remoteDigest: 'a'.repeat(64),
    expiresAt: Date.now() + 60000,
    targetKind: 'replaceRule',
    changes: [
      { sourceId: 'r-add', name: 'Added', kind: 'added' },
      { sourceId: 'r-conflict', name: 'Conflict', kind: 'conflict' },
    ],
  };

  const owner = {
    __current: true,
    jsonDocuments: {
      loadOnlineJsonDocument: async () => ({ fileName: 'sub.json', text: '[]' }),
    },
  };
  const presentation = new RulesManagementPresentation();
  const id = 'preview-drift-fence';
  presentation.open(owner as never, id, () => true);
  await waitUntil(() => !presentation.snapshot.busy, 'initial load');

  presentation.refreshRuleSubscription(sub, id);
  await waitUntil(() => !presentation.snapshot.busy && presentation.snapshot.preview !== undefined, 'preview ready');

  const capturedPlanId = presentation.snapshot.preview!.planId;
  const capturedReadGeneration = presentation.snapshot.readGeneration ?? 0;

  // 1. Non-eligible / missing candidate ID in selection -> 0 writes.
  presentation.applySubscriptionPreview(['r-conflict'], id, {
    expectedSubscriptionId: 10,
    expectedPlanId: capturedPlanId,
    expectedReadGeneration: capturedReadGeneration,
  });
  await waitUntil(() => !presentation.snapshot.busy, 'conflict selection blocked');
  assert.equal(harness.applyCalls, 0);

  // 2. Drifted readGeneration or planId -> 0 writes.
  presentation.applySubscriptionPreview(['r-add'], id, {
    expectedSubscriptionId: 10,
    expectedPlanId: capturedPlanId,
    expectedReadGeneration: capturedReadGeneration + 1,
  });
  await waitUntil(() => !presentation.snapshot.busy, 'readGeneration drift blocked');
  assert.equal(harness.applyCalls, 0);

  presentation.applySubscriptionPreview(['r-add'], id, {
    expectedSubscriptionId: 10,
    expectedPlanId: '10:plan-other',
    expectedReadGeneration: capturedReadGeneration,
  });
  await waitUntil(() => !presentation.snapshot.busy, 'planId drift blocked');
  assert.equal(harness.applyCalls, 0);

  // 3. Subscription deleted/drifted out of snapshot -> 0 writes.
  harness.subscriptions = [];
  await presentation.refreshLists(id, presentation.snapshot.readGeneration);
  presentation.applySubscriptionPreview(['r-add'], id, {
    expectedSubscriptionId: 10,
    expectedPlanId: capturedPlanId,
    expectedReadGeneration: capturedReadGeneration,
  });
  await waitUntil(() => !presentation.snapshot.busy, 'missing subscription blocked');
  assert.equal(harness.applyCalls, 0);

  // 4. Restore subscription & refresh preview, then verify baselinePending === true blocks with 0 writes.
  harness.subscriptions = [sub];
  await presentation.refreshLists(id, presentation.snapshot.readGeneration);
  presentation.refreshRuleSubscription(sub, id);
  await waitUntil(() => !presentation.snapshot.busy && presentation.snapshot.preview !== undefined, 'preview ready for baselinePending test');
  const pendingPlanId = presentation.snapshot.preview!.planId;
  const pendingReadGen = presentation.snapshot.readGeneration ?? 0;

  assert.equal(
    validateRulesSubscriptionPreviewApply({ ...presentation.snapshot, baselinePending: true }, ['r-add'], {
      expectedSubscriptionId: 10,
      expectedPlanId: pendingPlanId,
      expectedReadGeneration: pendingReadGen,
    }).ok,
    false,
  );
  const internalSnap = (presentation as unknown as { snapshot: { baselinePending?: boolean } }).snapshot;
  const savedBaselinePending = internalSnap.baselinePending;
  internalSnap.baselinePending = true;
  presentation.applySubscriptionPreview(['r-add'], id, {
    expectedSubscriptionId: 10,
    expectedPlanId: pendingPlanId,
    expectedReadGeneration: pendingReadGen,
  });
  await waitUntil(() => !presentation.snapshot.busy, 'baselinePending blocked');
  assert.equal(harness.applyCalls, 0);
  internalSnap.baselinePending = savedBaselinePending;

  // 5. Expired preview deadline -> 0 writes and honest expired message.
  harness.preview = {
    subscriptionId: 10,
    planId: '10:plan-expired',
    remoteDigest: 'b'.repeat(64),
    expiresAt: Date.now() - 1000,
    targetKind: 'replaceRule',
    changes: [{ sourceId: 'r-add', name: 'Added', kind: 'added' }],
  };
  presentation.refreshRuleSubscription(sub, id);
  await waitUntil(() => !presentation.snapshot.busy && presentation.snapshot.preview !== undefined, 'expired preview loaded');
  presentation.applySubscriptionPreview(['r-add'], id, {
    expectedSubscriptionId: 10,
    expectedPlanId: '10:plan-expired',
    expectedReadGeneration: presentation.snapshot.readGeneration,
  });
  await waitUntil(() => !presentation.snapshot.busy, 'expired preview blocked');
  assert.equal(harness.applyCalls, 0);
  assert.equal(presentation.snapshot.message, '订阅预览已过期，请重新核对');
  assert.equal(presentation.snapshot.failed, false);
  assert.equal(presentation.snapshot.preview?.planId, '10:plan-expired');

  // 5. Fresh valid preview succeeds once when fence matches.
  harness.preview = {
    subscriptionId: 10,
    planId: '10:plan-fresh',
    remoteDigest: 'c'.repeat(64),
    expiresAt: Date.now() + 60000,
    targetKind: 'replaceRule',
    changes: [{ sourceId: 'r-add', name: 'Added', kind: 'added' }],
  };
  presentation.refreshRuleSubscription(sub, id);
  await waitUntil(() => !presentation.snapshot.busy && presentation.snapshot.preview !== undefined, 'fresh preview loaded');
  presentation.applySubscriptionPreview(['r-add'], id, {
    expectedSubscriptionId: 10,
    expectedPlanId: '10:plan-fresh',
    expectedReadGeneration: presentation.snapshot.readGeneration,
  });
  await waitUntil(() => !presentation.snapshot.busy && presentation.snapshot.preview === undefined, 'fresh preview applied');
  assert.equal(harness.applyCalls, 1);
});
