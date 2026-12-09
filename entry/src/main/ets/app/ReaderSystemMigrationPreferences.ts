import { common } from '@kit.AbilityKit';
import preferences from '@ohos.data.preferences';
import { readerHostApplicationPreferencesName } from '../common/diagnostics/ReaderPublicFixtureScope';

const NAME = 'reader_system_migration_v1';
const KEY = 'include_originals';

async function openMigrationPreferences(context: common.Context): Promise<preferences.Preferences> {
  return preferences.getPreferences(context, readerHostApplicationPreferencesName(NAME));
}

export async function readerSystemMigrationIncludesOriginals(context: common.Context): Promise<boolean> {
  const store = await openMigrationPreferences(context);
  return (await store.get(KEY, false)) === true;
}

export async function setReaderSystemMigrationIncludesOriginals(context: common.Context, included: boolean): Promise<void> {
  const store = await openMigrationPreferences(context);
  await store.put(KEY, included);
  await store.flush();
  if ((await store.get(KEY, false)) !== included) throw new Error('SYSTEM_MIGRATION_PREFERENCE_UNCONFIRMED');
  AppStorage.setOrCreate('readerSystemMigrationOriginals', included);
}
