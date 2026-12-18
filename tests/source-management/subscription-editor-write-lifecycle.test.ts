import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ManagedRuleSubscription } from '../../entry/src/main/ets/common/RulesManagementContracts.ts';
import type { SourceOrchestrator } from '../../entry/src/main/ets/features/source/application/SourceOrchestrator.ts';
import { registerStrictHarmonyHooks } from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({ loadEts: true, stripEtsDecorators: true });
const {
  SourceSubscriptionsPresentation,
} = await import('../../entry/src/main/ets/features/source/presentation/SourceSubscriptionsPresentation.ets');
hooks.deregister();

function sampleSubscription(): ManagedRuleSubscription {
  return {
    id: 7,
    name: '默认书源订阅',
    url: 'https://sub.example.test/sources.json',
    type: 0,
    autoUpdate: true,
    customOrder: 1,
    update: 100,
  };
}

test('in-flight subscription save rejects closeEditor and draft edits until save finishes', async () => {
  const owner = new SourceSubscriptionsPresentation();
  const original = sampleSubscription();
  owner.openEditor(original);
  owner.setSubscriptionName(' 新订阅名称 ');
  owner.setSubscriptionUrl(' https://updated.example.test/list.json ');

  const saveStarted = Promise.withResolvers<void>();
  const saveGate = Promise.withResolvers<boolean>();
  const host = {
    saveSubscription: async () => {
      saveStarted.resolve();
      return saveGate.promise;
    },
  } as unknown as SourceOrchestrator;

  const saving = owner.saveEditor(host, 'sub-identity-1', () => host);
  await saveStarted.promise;

  // Cancel / dismiss / input mutations must be ignored while the save request is in flight.
  owner.closeEditor();
  owner.setSubscriptionName('保存中被篡改');
  owner.setSubscriptionUrl('https://tampered.example.test/bad.json');
  owner.setReplacementSubscription(true);

  assert.equal(owner.editingSubscription, original);
  assert.equal(owner.subscriptionName, ' 新订阅名称 ');
  assert.equal(owner.subscriptionUrl, ' https://updated.example.test/list.json ');
  assert.equal(owner.replacementSubscription, false);

  saveGate.resolve(true);
  assert.equal(await saving, true);
  assert.equal(owner.editingSubscription, undefined);
  assert.equal(owner.subscriptionName, '');
  assert.equal(owner.subscriptionUrl, '');
  assert.equal(owner.replacementSubscription, false);
});

test('failed subscription save keeps dialog draft intact and unlocks editing and closing afterward', async () => {
  const owner = new SourceSubscriptionsPresentation();
  owner.openEditor();
  owner.setSubscriptionName('自定义订阅');
  owner.setSubscriptionUrl('https://failed.example.test/sub.json');
  owner.setReplacementSubscription(true);

  const saveStarted = Promise.withResolvers<void>();
  const saveGate = Promise.withResolvers<boolean>();
  const host = {
    saveSubscription: async () => {
      saveStarted.resolve();
      return saveGate.promise;
    },
  } as unknown as SourceOrchestrator;

  const saving = owner.saveEditor(host, 'sub-identity-2', () => host);
  await saveStarted.promise;

  owner.closeEditor();
  owner.setSubscriptionName('应被忽略的并发修改');
  assert.equal(owner.subscriptionName, '自定义订阅');

  saveGate.resolve(false);
  assert.equal(await saving, false);

  // Draft stays intact for user correction when save fails.
  assert.equal(owner.subscriptionName, '自定义订阅');
  assert.equal(owner.subscriptionUrl, 'https://failed.example.test/sub.json');
  assert.equal(owner.replacementSubscription, true);

  // After save settles, editing and explicit cancel are unlocked again.
  owner.setSubscriptionName('修正后订阅');
  assert.equal(owner.subscriptionName, '修正后订阅');
  owner.closeEditor();
  assert.equal(owner.subscriptionName, '');
  assert.equal(owner.subscriptionUrl, '');
  assert.equal(owner.replacementSubscription, false);
});
