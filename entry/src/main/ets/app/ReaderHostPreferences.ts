import common from '@ohos.app.ability.common';
import preferences from '@ohos.data.preferences';
import { readerHostPreferencesName } from '../common/diagnostics/ReaderPublicFixtureScope';

export type ReaderPreferenceScalar = string | number | boolean;

export interface ReaderHostPreferencesStore {
  has(key: string): Promise<boolean>;
  get(key: string, fallback: ReaderPreferenceScalar): Promise<unknown>;
  put(key: string, value: ReaderPreferenceScalar): Promise<void>;
  delete(key: string): Promise<void>;
  flush(): Promise<void>;
}

export async function openReaderHostPreferences(
  context: common.UIAbilityContext,
  baseName: string,
): Promise<ReaderHostPreferencesStore> {
  const name = readerHostPreferencesName(context.filesDir, baseName);
  const store = await preferences.getPreferences(context, name);
  return {
    has: (key: string): Promise<boolean> => store.has(key),
    get: (key: string, fallback: ReaderPreferenceScalar): Promise<unknown> => store.get(key, fallback),
    put: (key: string, value: ReaderPreferenceScalar): Promise<void> => store.put(key, value),
    delete: (key: string): Promise<void> => store.delete(key),
    flush: (): Promise<void> => store.flush(),
  };
}

export async function removeReaderHostPreferencesFromCache(
  context: common.UIAbilityContext,
  baseName: string,
): Promise<void> {
  const name = readerHostPreferencesName(context.filesDir, baseName);
  await preferences.removePreferencesFromCache(context, name);
}
