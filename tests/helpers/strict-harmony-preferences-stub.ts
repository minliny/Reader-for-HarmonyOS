/**
 * Strict @ohos.data.preferences simulator for HarmonyOS host tests.
 * - Persisted state is isolated by `${context.filesDir ?? ''}::${name}`.
 * - `put()` / `delete()` / `clear()` mutate only staged memory until `flush()` commits to persisted storage.
 * - `simulatePreferencesProcessRestart()` drops staged handles so un-flushed writes disappear.
 * - `persistedPreferenceMap(filesDir, name)` simulates an external process (e.g. older build) mutating persisted state directly.
 */
export interface StrictHarmonyPrefsStoreEntry {
  staged: Map<string, unknown>;
  store: unknown;
}

export interface StrictHarmonyPrefsGlobalState {
  persisted: Map<string, Map<string, unknown>>;
  stores: Map<string, StrictHarmonyPrefsStoreEntry>;
}

export const STRICT_HARMONY_PREFERENCES_STUB = `
  const state = (globalThis.__strictHarmonyPrefsState ??= {
    persisted: new Map(),
    stores: new Map(),
  });

  function storeKey(context, name) {
    const dir = typeof context?.filesDir === 'string' ? context.filesDir : '';
    return dir + '::' + String(name ?? '');
  }

  function cloneValue(val) {
    if (Array.isArray(val)) return val.map(cloneValue);
    if (val instanceof Uint8Array) return Uint8Array.from(val);
    return val;
  }

  function makeStoreEntry(key) {
    if (!state.persisted.has(key)) state.persisted.set(key, new Map());
    const staged = new Map();
    const persisted = state.persisted.get(key);
    for (const [k, v] of persisted.entries()) staged.set(k, cloneValue(v));

    const store = {
      async has(k) { return staged.has(k); },
      async get(k, fallback) {
        return staged.has(k) ? cloneValue(staged.get(k)) : fallback;
      },
      async getAll() {
        const out = {};
        for (const [k, v] of staged.entries()) out[k] = cloneValue(v);
        return out;
      },
      async put(k, v) { staged.set(k, cloneValue(v)); },
      async delete(k) { staged.delete(k); },
      async clear() { staged.clear(); },
      async flush() {
        const snapshot = new Map();
        for (const [k, v] of staged.entries()) snapshot.set(k, cloneValue(v));
        state.persisted.set(key, snapshot);
        globalThis.__strictPrefsTest?.onFlush?.(key, snapshot);
      },
    };
    return { staged, store };
  }

  export default {
    async getPreferences(context, name) {
      const override = globalThis.__strictPrefsTest?.storeOverride?.(context, name);
      if (override !== undefined) return override;
      const key = storeKey(context, name);
      let entry = state.stores.get(key);
      if (entry === undefined) {
        entry = makeStoreEntry(key);
        state.stores.set(key, entry);
      }
      return entry.store;
    },
    async removePreferencesFromCache(context, name) {
      state.stores.delete(storeKey(context, name));
    },
    async deletePreferences(context, name) {
      const key = storeKey(context, name);
      state.stores.delete(key);
      state.persisted.delete(key);
    },
  };
`;

function ensurePrefsState(): StrictHarmonyPrefsGlobalState {
  const globals = globalThis as Record<string, unknown>;
  let state = globals['__strictHarmonyPrefsState'] as StrictHarmonyPrefsGlobalState | undefined;
  if (state === undefined) {
    state = { persisted: new Map(), stores: new Map() };
    globals['__strictHarmonyPrefsState'] = state;
  }
  return state;
}

export function resetStrictHarmonyPreferences(): void {
  const state = ensurePrefsState();
  state.persisted.clear();
  state.stores.clear();
}

export function simulatePreferencesProcessRestart(): void {
  ensurePrefsState().stores.clear();
}

export function persistedPreferenceMap(filesDir: string, storeName: string): Map<string, unknown> {
  const state = ensurePrefsState();
  const key = `${filesDir}::${storeName}`;
  let map = state.persisted.get(key);
  if (map === undefined) {
    map = new Map<string, unknown>();
    state.persisted.set(key, map);
  }
  return new Proxy(map, {
    get(target, prop, receiver) {
      if (prop === 'set') {
        return (k: string, v: unknown) => {
          target.set(k, v);
          state.stores.get(key)?.staged.set(k, v);
          return receiver;
        };
      }
      if (prop === 'delete') {
        return (k: string) => {
          const removed = target.delete(k);
          state.stores.get(key)?.staged.delete(k);
          return removed;
        };
      }
      if (prop === 'clear') {
        return () => {
          target.clear();
          state.stores.get(key)?.staged.clear();
        };
      }
      const value = Reflect.get(target, prop, target) as unknown;
      return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    },
  });
}
