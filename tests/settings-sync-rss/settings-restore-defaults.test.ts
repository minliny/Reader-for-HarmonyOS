import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { ReaderWriteEvidence } from '../../entry/src/main/ets/app/ReaderWriteEvidence.ts';

const modules = new Map<string, string>([
  ['@ohos.data.preferences', `export default { getPreferences(_context, name) { return globalThis.__readerSettingsTest.store(name); } };`],
  ['ReaderThemeHost', 'export class ReaderThemeHost { static async prepareUserChange() {} }'],
  ['ReaderRuntimeOwner', 'export class ReaderRuntimeOwner {}'],
  ['ReadingOperationIntents', `export class CacheClearOperationIntentStore {
    constructor(owner) { this.owner = owner; }
    pending() { return this.owner.legacyPending?.(); }
    reconcile(...args) { return this.owner.legacyReconcile?.(...args); }
  }`],
  ['BookCoverFailureCache', 'export class BookCoverFailureCache { static clear() {} }'],
  ['SharedDownloadProjection', 'export function formatDownloadStorageBytes(b) { return String(b ?? 0) + " B"; }'],
]);
const hooks = registerHooks({ resolve(specifier, context, next) {
  const stub = modules.get(specifier) ?? modules.get(specifier.split('/').pop() ?? '');
  return stub === undefined ? next(specifier, context) : { url: `data:text/javascript,${encodeURIComponent(stub)}`, shortCircuit: true };
} });
const { SettingsGateway, SettingsCacheCleanup, createDefaultSettingsSnapshot } = await import('../../entry/src/main/ets/features/settings/application/SettingsGateway.ts');
hooks.deregister();

function preferences() {
  const saved = new Map<string, boolean>();
  const working = new Map<string, boolean>();
  let fail = false;
  let seenFile = '';
  const platform = {
    store(name: string) {
      seenFile = name;
      return {
        get: async (key: string, fallback: boolean) => working.get(key) ?? fallback,
        put: async (key: string, value: boolean) => { working.set(key, value); },
        async flush() {
          if (fail) throw new Error('flush interrupted');
          for (const [key, value] of working) saved.set(key, value);
        },
      };
    },
  };
  Object.assign(globalThis, { __readerSettingsTest: platform });
  const gateway = new SettingsGateway({ filesDir: '/tmp/settings-contract' } as never);
  return { gateway, saved, name: () => seenFile, interrupt: (value: boolean) => { fail = value; } };
}

test('the settings reset flushes all defaults to the existing preferences file', async () => {
  const host = preferences();
  await host.gateway.set('autoCheckUpdate', false, () => true, new ReaderWriteEvidence());
  await host.gateway.set('reduceMotion', true, () => true, new ReaderWriteEvidence());
  await host.gateway.set('wideNavigationRail', true, () => true, new ReaderWriteEvidence());
  assert.equal(host.saved.get('autoCheckUpdate'), false);
  assert.equal(host.saved.get('reduceMotion'), true);
  assert.deepEqual(await host.gateway.reset(() => true), createDefaultSettingsSnapshot());
  assert.deepEqual(Object.fromEntries(host.saved), createDefaultSettingsSnapshot());
  assert.equal(host.name(), 'reader_settings_v1');
  assert.equal(host.gateway.pending(), false);
});

test('a failed preferences flush stays uncertain until the accepted choice is saved', async () => {
  const host = preferences();
  await host.gateway.reset(() => true);
  const saved: boolean[] = [];
  const unsubscribe = host.gateway.subscribe((snapshot) => saved.push(snapshot.reduceMotion));
  const evidence = new ReaderWriteEvidence();
  host.interrupt(true);
  try {
    await assert.rejects(host.gateway.set('reduceMotion', true, () => true, evidence), /flush interrupted/);
    assert.equal(evidence.confirmation(), 'unknown');
    assert.equal((await host.gateway.load()).reduceMotion, true);
    assert.equal(host.saved.get('reduceMotion'), false);
    assert.deepEqual(saved, []);
    host.interrupt(false);
    await host.gateway.retry(() => true, new ReaderWriteEvidence());
    assert.deepEqual(saved, [true]);
    assert.equal(host.gateway.pending(), false);
  } finally {
    unsubscribe();
  }
});

test('SettingsGateway removes crashLog and isolates state per instance', async () => {
  const defaults = createDefaultSettingsSnapshot();
  assert.equal('crashLog' in defaults, false);
  const first = preferences();
  const second = new SettingsGateway({ filesDir: '/tmp/settings-isolated-2' } as never);
  await first.gateway.set('developerMode', true, () => true, new ReaderWriteEvidence());
  assert.equal(first.gateway.current()?.developerMode, true);
  assert.equal(second.current(), undefined);
});

test('SettingsCacheCleanup recovers undispatched and pending v2 journals without looping or stale receipts', async () => {
  let journal: { version: 2; scope: 'text'; phase: string; result?: unknown } | undefined =
    { version: 2, scope: 'text', phase: 'confirmed', result: { removedContentBytes: 99, deletedBytes: 0, deletedFiles: 0 } };
  let failClear = true;
  let continueCalls = 0;
  const owner = {
    readSettingsTextCleanup: async () => journal,
    clearTextRebuildableCache: async (evidence: ReaderWriteEvidence) => {
      if (failClear) throw new Error('network unavailable before dispatch');
      evidence.dispatched();
      evidence.confirmed();
      return { removedContentBytes: 42, deletedBytes: 8, deletedFiles: 1 };
    },
    reconcileSettingsTextCleanup: async (_current: () => boolean, continuePending?: boolean) => {
      if (continuePending) {
        continueCalls += 1;
        journal = { version: 2, scope: 'text', phase: 'confirmed', result: { removedContentBytes: 12, deletedBytes: 2, deletedFiles: 1 } };
        return journal.result;
      }
      return undefined;
    },
  };
  const cleanup = SettingsCacheCleanup.use(owner as never);
  // 1. Undispatched failure exposes canContinueOriginal and reconcile settles back to idle instead of reading stale confirmed journal.
  const failed = await cleanup.run(true, () => true, () => {});
  assert.equal(failed.confirmation, 'undispatched');
  assert.equal(failed.canContinueOriginal, true);
  const settledIdle = await cleanup.run(false, () => true, () => {}, false);
  assert.equal(settledIdle.operation.fact, 'idle');
  assert.equal(settledIdle.operation.canRetry, false);

  // 2. Retry via continuing=true after undispatched re-runs clear().
  await cleanup.run(true, () => true, () => {});
  failClear = false;
  const retried = await cleanup.run(false, () => true, () => {}, true);
  assert.equal(retried.confirmation, 'confirmed');
  assert.equal(retried.operation.value?.removedContentBytes, 42);

  // 3. Pending v2 journal check failure exposes canContinueOriginal and continuing=true invokes reconcileSettingsTextCleanup(current, true).
  journal = { version: 2, scope: 'text', phase: 'pending' };
  const pendingCheck = await cleanup.run(false, () => true, () => {}, false);
  assert.equal(pendingCheck.confirmation, 'unknown');
  assert.equal(pendingCheck.canContinueOriginal, true);
  const continued = await cleanup.run(false, () => true, () => {}, true);
  assert.equal(continueCalls, 1);
  assert.equal(continued.confirmation, 'confirmed');
  assert.equal(continued.operation.value?.removedContentBytes, 12);

  // 4. Legacy v1 pending intent remains reconcile-only (canContinueOriginal === false).
  const legacyOwner = {
    legacyPending: async () => ({ version: 1, method: 'cache.clear' }),
    readSettingsTextCleanup: async () => undefined,
  };
  const legacyCleanup = SettingsCacheCleanup.use(legacyOwner as never);
  const legacyBlocked = await legacyCleanup.run(true, () => true, () => {});
  assert.equal(legacyBlocked.confirmation, 'unknown');
  assert.equal(legacyBlocked.canContinueOriginal, false);
});
