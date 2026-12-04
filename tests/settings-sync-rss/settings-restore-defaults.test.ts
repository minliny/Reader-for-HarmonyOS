import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { ReaderWriteEvidence } from '../../entry/src/main/ets/app/ReaderWriteEvidence.ts';

const modules = new Map<string, string>([
  ['@ohos.data.preferences', `export default { getPreferences(_context, name) { return globalThis.__readerSettingsTest.store(name); } };`],
  ['ReaderThemeHost', 'export class ReaderThemeHost { static async prepareUserChange() {} }'],
  ['ReaderRuntimeOwner', 'export class ReaderRuntimeOwner {}'],
  ['ReadingOperationIntents', 'export class CacheClearOperationIntentStore {}'],
  ['BookCoverFailureCache', 'export class BookCoverFailureCache {}'],
  ['SharedDownloadProjection', 'export function formatDownloadStorageBytes() { return ""; }'],
]);
const hooks = registerHooks({ resolve(specifier, context, next) {
  const stub = modules.get(specifier) ?? modules.get(specifier.split('/').pop() ?? '');
  return stub === undefined ? next(specifier, context) : { url: `data:text/javascript,${encodeURIComponent(stub)}`, shortCircuit: true };
} });
const { SettingsGateway, createDefaultSettingsSnapshot } = await import('../../entry/src/main/ets/features/settings/application/SettingsGateway.ts');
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
