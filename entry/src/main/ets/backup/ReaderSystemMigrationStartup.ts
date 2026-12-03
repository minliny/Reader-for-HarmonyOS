import type { ReaderRuntimeOwner } from '../app/ReaderRuntimeOwner';
import { LocalRecoveryGateway } from '../features/bookshelf/application/LocalRecoveryGateway';
import {
  copySystemMigrationPayload, finishSystemMigration, quarantineCorruptSystemMigrationManifest,
  readSystemMigrationManifest, systemMigrationPendingDirectory, systemMigrationPendingPayload,
} from './ReaderSystemMigrationFiles';
import type { ReaderSystemMigrationManifest } from './ReaderSystemMigrationPolicy';

export type ReaderSystemMigrationStartupResult = 'none' | 'restored' | 'interrupted';

// Keep new replacements blocked even when an earlier startup recovery fails.
export async function readerSystemMigrationNeedsRecovery(applicationFilesDir: string): Promise<boolean> {
  try {
    return await readSystemMigrationManifest(systemMigrationPendingDirectory(applicationFilesDir)) !== undefined;
  } catch (_) {
    return true;
  }
}

/** Called after the app's storage admission, before publishing reading settings. */
export async function resumeReaderSystemMigration(applicationFilesDir: string, owner: ReaderRuntimeOwner,
  current: () => boolean): Promise<ReaderSystemMigrationStartupResult> {
  const directory = systemMigrationPendingDirectory(applicationFilesDir);
  let manifest: ReaderSystemMigrationManifest | undefined;
  try {
    manifest = await readSystemMigrationManifest(directory);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (error instanceof SyntaxError || message.includes('SYSTEM_MIGRATION_MANIFEST') ||
      message.includes('SYSTEM_MIGRATION_DIRECTORY') || message.includes('JSON')) {
      await quarantineCorruptSystemMigrationManifest(directory);
      return 'none';
    }
    return 'interrupted';
  }
  if (manifest === undefined) return 'none';
  try {
    if (!current()) return 'interrupted';
    const resolved = manifest;
    const outcome = await new LocalRecoveryGateway(owner).restoreSystemStagedPackage(
      resolved.secret, resolved.packageSha256, async (dest: string): Promise<boolean> => {
        await copySystemMigrationPayload(systemMigrationPendingPayload(directory, resolved), dest, resolved, current);
        return current();
      }, current);
    if (outcome.state !== 'restored' || !current()) return 'interrupted';
    await finishSystemMigration(directory, resolved);
    return 'restored';
  } catch (_) { return 'interrupted'; }
}
