import type { ReaderRuntimeOwner } from '../app/ReaderRuntimeOwner';
import { LocalRecoveryGateway } from '../features/bookshelf/application/LocalRecoveryGateway';
import {
  clearQuarantinedSystemMigrationManifest, copySystemMigrationPayload, finishSystemMigration,
  hasQuarantinedSystemMigrationManifest, isSystemMigrationManifestCorruptError,
  quarantineCorruptSystemMigrationManifest, readerSystemMigrationNeedsRecovery,
  readSystemMigrationManifest, reclaimStaleSystemMigrationArtifacts,
  systemMigrationPendingDirectory, systemMigrationPendingPayload,
} from './ReaderSystemMigrationFiles';
export { readerSystemMigrationNeedsRecovery };
import type { ReaderSystemMigrationManifest } from './ReaderSystemMigrationPolicy';

export type ReaderSystemMigrationStartupResult = 'none' | 'restored' | 'restoredHistorical' | 'interrupted';

/** Called after the app's storage admission, before publishing reading settings. */
export async function resumeReaderSystemMigration(applicationFilesDir: string, owner: ReaderRuntimeOwner,
  current: () => boolean, moduleFilesDir?: string): Promise<ReaderSystemMigrationStartupResult> {
  const directory = systemMigrationPendingDirectory(applicationFilesDir);
  let manifest: ReaderSystemMigrationManifest | undefined;
  try {
    if (await hasQuarantinedSystemMigrationManifest(directory)) return 'interrupted';
    manifest = await readSystemMigrationManifest(directory);
  } catch (error) {
    if (isSystemMigrationManifestCorruptError(error)) {
      try { await quarantineCorruptSystemMigrationManifest(directory); } catch (_) { /* Keep interrupted state even if rename fails. */ }
    }
    return 'interrupted';
  }
  if (manifest === undefined) {
    if (current()) await reclaimStaleSystemMigrationArtifacts(applicationFilesDir, moduleFilesDir).catch((): void => {});
    return 'none';
  }
  try {
    if (!current()) return 'interrupted';
    const resolved = manifest;
    const outcome = await new LocalRecoveryGateway(owner).restoreSystemStagedPackage(
      resolved.secret, resolved.packageSha256, async (dest: string): Promise<boolean> => {
        await copySystemMigrationPayload(systemMigrationPendingPayload(directory, resolved), dest, resolved, current);
        return current();
      }, current);
    if ((outcome.state !== 'restored' && outcome.state !== 'restoredHistorical') || !current()) return 'interrupted';
    await finishSystemMigration(directory, resolved, current);
    await reclaimStaleSystemMigrationArtifacts(applicationFilesDir, moduleFilesDir).catch((): void => {});
    return outcome.state;
  } catch (_) { return 'interrupted'; }
}

export async function hasQuarantinedReaderSystemMigration(applicationFilesDir: string): Promise<boolean> {
  return hasQuarantinedSystemMigrationManifest(systemMigrationPendingDirectory(applicationFilesDir));
}

export async function discardQuarantinedReaderSystemMigration(applicationFilesDir: string): Promise<boolean> {
  const directory = systemMigrationPendingDirectory(applicationFilesDir);
  if (await hasQuarantinedSystemMigrationManifest(directory)) {
    return clearQuarantinedSystemMigrationManifest(directory);
  }
  try {
    await readSystemMigrationManifest(directory);
    return false;
  } catch (error) {
    if (isSystemMigrationManifestCorruptError(error)) {
      await quarantineCorruptSystemMigrationManifest(directory);
      return clearQuarantinedSystemMigrationManifest(directory);
    }
    throw error;
  }
}
