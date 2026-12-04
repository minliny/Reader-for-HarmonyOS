import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

const openedStoreNames: string[] = [];
const removedStoreNames: string[] = [];
const mockPrefsData = new Map<string, Map<string, unknown>>();
let failFlushOnce = false;

function getOrCreateStore(name: string): Map<string, unknown> {
  let store = mockPrefsData.get(name);
  if (store === undefined) {
    store = new Map<string, unknown>();
    mockPrefsData.set(name, store);
  }
  return store;
}

const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '@ohos.app.ability.common' || specifier === '@kit.AbilityKit') {
      return { url: 'data:text/javascript,export default {}; export const common = {};', shortCircuit: true };
    }
    if (specifier === '@ohos.data.preferences') {
      const code = `
        export default {
          async getPreferences(_ctx, name) {
            globalThis.__hostPrefOpened.push(name);
            const map = globalThis.__hostPrefMap(name);
            return {
              async get(k, d) { return map.has(k) ? map.get(k) : d; },
              async put(k, v) { map.set(k, v); },
              async delete(k) { map.delete(k); },
              async flush() {
                if (globalThis.__hostPrefFailFlushOnce()) {
                  throw new Error('PREF_FLUSH_FAILED');
                }
              },
            };
          },
          async removePreferencesFromCache(_ctx, name) {
            globalThis.__hostPrefRemoved.push(name);
          },
        };
      `;
      return { url: `data:text/javascript,${encodeURIComponent(code)}`, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});

const g = globalThis as typeof globalThis & {
  __hostPrefOpened: string[];
  __hostPrefRemoved: string[];
  __hostPrefMap: (name: string) => Map<string, unknown>;
  __hostPrefFailFlushOnce: () => boolean;
};
g.__hostPrefOpened = openedStoreNames;
g.__hostPrefRemoved = removedStoreNames;
g.__hostPrefMap = getOrCreateStore;
g.__hostPrefFailFlushOnce = () => {
  if (!failFlushOnce) return false;
  failFlushOnce = false;
  return true;
};

const {
  HostConfigurationReset,
  enqueueHostPreferencesOperation,
  openHostPreferences,
  reloadHostPreferences,
  scopedHostPreferencesName,
} = await import('../../entry/src/main/ets/common/persistence/HostPreferencesStore.ts');

hooks.deregister();

test('openHostPreferences and reloadHostPreferences scope store names cleanly', async () => {
  openedStoreNames.length = 0;
  removedStoreNames.length = 0;
  const ctxA = { filesDir: '/data/app/a' } as never;
  const ctxEmpty = { filesDir: '' } as never;

  const expectedScoped = scopedHostPreferencesName('/data/app/a', 'reader_appearance_v1');
  assert.equal(expectedScoped, 'reader_appearance_v1');
  assert.equal(scopedHostPreferencesName('', 'reader_appearance_v1'), 'reader_appearance_v1');

  await openHostPreferences(ctxA, 'reader_appearance_v1');
  await openHostPreferences(ctxEmpty, 'reader_appearance_v1');
  await reloadHostPreferences(ctxA, 'reader_webdav_local_v1');

  assert.deepEqual(openedStoreNames, [
    expectedScoped,
    'reader_appearance_v1',
    scopedHostPreferencesName('/data/app/a', 'reader_webdav_local_v1'),
  ]);
  assert.deepEqual(removedStoreNames, [
    scopedHostPreferencesName('/data/app/a', 'reader_webdav_local_v1'),
  ]);
});

test('enqueueHostPreferencesOperation serializes same directory+store while keeping disjoint filesDir concurrent', async () => {
  const order: string[] = [];
  let releaseFirst!: () => void;
  const firstGate = new Promise<void>(resolve => { releaseFirst = resolve; });

  const p1 = enqueueHostPreferencesOperation('/dir/a', 'store_x', async () => {
    order.push('a1:start');
    await firstGate;
    order.push('a1:end');
  });
  const p2 = enqueueHostPreferencesOperation('/dir/a', 'store_x', async () => {
    order.push('a2');
  });
  const pOtherDir = enqueueHostPreferencesOperation('/dir/b', 'store_x', async () => {
    order.push('b1');
  });

  await pOtherDir;
  assert.deepEqual(order, ['a1:start', 'b1']);
  releaseFirst();
  await Promise.all([p1, p2]);
  assert.deepEqual(order, ['a1:start', 'b1', 'a1:end', 'a2']);
});

test('HostConfigurationReset persists pending intent before steps, recovers cold interruption, and preserves marker on owner switch', async () => {
  mockPrefsData.clear();
  let currentOwner: object = { id: 1 };
  let stepCalls = 0;
  let prepareCalls = 0;

  HostConfigurationReset.configure(async (owner, assertCurrent) => {
    assertCurrent();
    stepCalls += 1;
    if (stepCalls === 1) {
      // Simulate process/owner interruption before completion
      currentOwner = { id: 2 };
      assertCurrent();
    }
  });

  const owner1 = {
    getUIAbilityContext: () => ({ filesDir: '/data/reset-test' }),
  };
  currentOwner = owner1;

  const isCurrent = (candidate: unknown) => candidate === currentOwner;

  await assert.rejects(
    HostConfigurationReset.request(owner1 as never, {
      isCurrent: () => isCurrent(owner1),
      prepare: async () => { prepareCalls += 1; },
      createEvidence: () => {
        let count = 0;
        let state: 'undispatched' | 'unknown' | 'confirmed' = 'undispatched';
        return {
          get dispatchedCount() { return count; },
          dispatched() { count += 1; if (state === 'undispatched') state = 'unknown'; },
          confirmed() { state = 'confirmed'; },
          confirmation() { return state; },
        };
      },
    }),
    /CONFIGURATION_OWNER_CHANGED/,
  );
  assert.equal(prepareCalls, 1);

  const storeName = scopedHostPreferencesName('/data/reset-test', 'reader_configuration_reset_v1');
  const rawStore = mockPrefsData.get(storeName);
  assert.equal(rawStore?.get('pending'), 'interface-and-reading-settings-v1');

  // Cold startup recovery with a valid successor owner completes the pending reset and clears the marker
  const owner2 = {
    getUIAbilityContext: () => ({ filesDir: '/data/reset-test' }),
  };
  currentOwner = owner2;
  const recovered = await HostConfigurationReset.recover(owner2 as never, {
    isCurrent: () => isCurrent(owner2),
    createEvidence: () => {
      let count = 0;
      let state: 'undispatched' | 'unknown' | 'confirmed' = 'undispatched';
      return {
        get dispatchedCount() { return count; },
        dispatched() { count += 1; if (state === 'undispatched') state = 'unknown'; },
        confirmed() { state = 'confirmed'; },
        confirmation() { return state; },
      };
    },
  });
  assert.equal(recovered, true);
  assert.equal(stepCalls, 2);
  assert.equal(rawStore?.has('pending'), false);
  assert.equal(HostConfigurationReset.writeEvidence(owner2 as never)?.confirmation(), 'confirmed');

  // Subsequent cold recover with no pending intent is a fast no-op
  const noop = await HostConfigurationReset.recover(owner2 as never, {
    isCurrent: () => isCurrent(owner2),
    createEvidence: () => { throw new Error('should not be created'); },
  });
  assert.equal(noop, false);
});

test('HostConfigurationReset uses configured prepare hook when request omits prepare', async () => {
  mockPrefsData.clear();
  let prepared = 0;
  let resetRan = 0;
  HostConfigurationReset.configure(
    async (_owner, assertCurrent) => {
      assertCurrent();
      resetRan += 1;
    },
    async () => {
      prepared += 1;
    },
  );
  const owner = {
    getUIAbilityContext: () => ({ filesDir: '/data/reset-configured-prepare' }),
  };
  const applied = await HostConfigurationReset.request(owner as never, {
    isCurrent: () => true,
    createEvidence: () => {
      let count = 0;
      let state: 'undispatched' | 'unknown' | 'confirmed' = 'undispatched';
      return {
        get dispatchedCount() { return count; },
        dispatched() { count += 1; if (state === 'undispatched') state = 'unknown'; },
        confirmed() { state = 'confirmed'; },
        confirmation() { return state; },
      };
    },
  });
  assert.equal(applied, true);
  assert.equal(prepared, 1);
  assert.equal(resetRan, 1);
});
