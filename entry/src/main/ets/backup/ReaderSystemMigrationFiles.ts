import fileIo from '@ohos.file.fs';
import util from '@ohos.util';
import { replaceReaderAtomicSnapshot } from '../app/ReaderAtomicSnapshotFile';
import {
  applicationSystemMigrationExportDirectory,
  applicationSystemMigrationPendingDirectory,
} from '../platform/storage/ReaderSandboxTopology';
import {
  recoveryCopyBytes, recoveryOutput, recoveryRead, recoveryReserve, recoveryText,
  recoveryVisitFile, recoveryWithFile,
} from '../platform/backup/LocalRecoveryFile';
import {
  READER_SYSTEM_MIGRATION_EXPORT_WORK_DIRECTORY,
  READER_SYSTEM_MIGRATION_MANIFEST, READER_SYSTEM_MIGRATION_OUTBOUND_STAGE_PATTERN,
  READER_SYSTEM_MIGRATION_PAYLOAD,
  readReaderSystemMigrationManifest, sameReaderSystemMigration,
  type ReaderSystemMigrationManifest,
} from './ReaderSystemMigrationPolicy';

const MANIFEST_MAX_BYTES = 2048;
const INBOUND_STAGE_PATTERN = /^payload-[a-zA-Z0-9-]+\.stage$/;
const MILLIS_THRESHOLD = 10_000_000_000;
export const SYSTEM_MIGRATION_STALE_MAX_AGE_MS = 24 * 60 * 60 * 1000;
let stagingTail: Promise<void> = Promise.resolve();

function isMissingFileError(error: unknown): boolean {
  const code = (error as { code?: number | string } | undefined)?.code;
  return code === 13900002 || code === 'ENOENT';
}

async function unlinkIfPresent(path: string): Promise<void> {
  try {
    await fileIo.unlink(path);
  } catch (error) {
    if (!isMissingFileError(error)) throw error;
  }
}

export function isSystemMigrationManifestCorruptError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return error instanceof SyntaxError ||
    message.includes('SYSTEM_MIGRATION_MANIFEST') ||
    message.includes('SYSTEM_MIGRATION_DIRECTORY') ||
    message.includes('JSON');
}

function statMtimeMs(stat: { mtime?: number; mtimeNs?: bigint }): number | undefined {
  if (typeof stat.mtimeNs === 'bigint' && stat.mtimeNs > 0n) {
    return Number(stat.mtimeNs / 1_000_000n);
  }
  const raw = stat.mtime;
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) return undefined;
  return raw < MILLIS_THRESHOLD ? raw * 1000 : raw;
}

async function unlinkIfStaleFile(path: string, nowMs: number, maxAgeMs: number): Promise<void> {
  try {
    const info = await fileIo.lstat(path);
    if (!info.isFile()) return;
    const mtime = statMtimeMs(info);
    if (mtime === undefined || nowMs - mtime < maxAgeMs) return;
    await unlinkIfPresent(path);
  } catch (error) {
    if (!isMissingFileError(error)) {
      /* Best-effort startup cleanup leaves unreadable entries untouched. */
    }
  }
}

export async function ensureSystemMigrationDirectory(directory: string): Promise<void> {
  if (!(await fileIo.access(directory))) await fileIo.mkdir(directory, true);
  if (!(await fileIo.lstat(directory)).isDirectory()) throw new Error('SYSTEM_MIGRATION_DIRECTORY_INVALID');
}

export async function readSystemMigrationManifest(directory: string): Promise<ReaderSystemMigrationManifest | undefined> {
  if (!(await fileIo.access(directory))) return undefined;
  if (!(await fileIo.lstat(directory)).isDirectory()) throw new Error('SYSTEM_MIGRATION_DIRECTORY_INVALID');
  const path = `${directory}/${READER_SYSTEM_MIGRATION_MANIFEST}`;
  if (!(await fileIo.access(path))) return undefined;
  return recoveryWithFile(path, fileIo.OpenMode.READ_ONLY | fileIo.OpenMode.NOFOLLOW, async (file): Promise<ReaderSystemMigrationManifest> => {
    const info = await fileIo.stat(file.fd);
    if (!info.isFile() || info.size <= 0 || info.size > MANIFEST_MAX_BYTES) throw new Error('SYSTEM_MIGRATION_MANIFEST_INVALID');
    const raw = recoveryText(await recoveryRead(file.fd, info.size));
    if (await fileIo.read(file.fd, new ArrayBuffer(1)) !== 0) throw new Error('SYSTEM_MIGRATION_MANIFEST_INVALID');
    return readReaderSystemMigrationManifest(JSON.parse(raw) as ReaderSystemMigrationManifest);
  });
}

export async function copySystemMigrationPayload(source: string, destination: string, manifest: ReaderSystemMigrationManifest,
  current: () => boolean): Promise<void> {
  await recoveryWithFile(source, fileIo.OpenMode.READ_ONLY | fileIo.OpenMode.NOFOLLOW, async (file): Promise<void> => {
    const info = await fileIo.stat(file.fd);
    if (!info.isFile() || info.size !== manifest.packageBytes) throw new Error('SYSTEM_MIGRATION_PAYLOAD_INVALID');
    await recoveryOutput(destination, async (emit): Promise<void> => {
      if (await recoveryCopyBytes(file.fd, info.size, emit, current) !== manifest.packageSha256 ||
        await fileIo.read(file.fd, new ArrayBuffer(1)) !== 0) {
        throw new Error('SYSTEM_MIGRATION_PAYLOAD_CHANGED');
      }
    });
  });
  if (await recoveryVisitFile(destination, async (): Promise<void> => {}, current, manifest.packageBytes) !== manifest.packageSha256) {
    throw new Error('SYSTEM_MIGRATION_READBACK_INVALID');
  }
}

export function systemMigrationPendingDirectory(applicationFilesDir: string): string {
  return applicationSystemMigrationPendingDirectory(applicationFilesDir);
}

export function systemMigrationPayload(directory: string): string {
  return `${directory}/${READER_SYSTEM_MIGRATION_PAYLOAD}`;
}

export function systemMigrationPendingPayload(directory: string, manifest: ReaderSystemMigrationManifest): string {
  return `${directory}/${manifest.packageSha256}.readerbackup`;
}

/** The extension writes verified bytes to private staging and commits only the journal. */
export function stageSystemMigration(incoming: string, pending: string): Promise<void> {
  const staged = stagingTail.then((): Promise<void> => stageSystemMigrationOnce(incoming, pending));
  stagingTail = staged.catch((): void => {});
  return staged;
}

async function stageSystemMigrationOnce(incoming: string, pending: string): Promise<void> {
  const manifest = await readSystemMigrationManifest(incoming);
  if (manifest === undefined) throw new Error('SYSTEM_MIGRATION_MANIFEST_MISSING');
  await ensureSystemMigrationDirectory(pending);
  if (await hasQuarantinedSystemMigrationManifest(pending)) throw new Error('SYSTEM_MIGRATION_QUARANTINED');
  let existing: ReaderSystemMigrationManifest | undefined;
  try {
    existing = await readSystemMigrationManifest(pending);
  } catch (error) {
    if (isSystemMigrationManifestCorruptError(error)) {
      try { await quarantineCorruptSystemMigrationManifest(pending); } catch (_) { /* Preserve original error if rename fails. */ }
      throw new Error('SYSTEM_MIGRATION_QUARANTINED');
    }
    throw error;
  }
  const target = systemMigrationPendingPayload(pending, manifest);
  if (existing !== undefined) {
    if (!sameReaderSystemMigration(existing, manifest)) throw new Error('SYSTEM_MIGRATION_ALREADY_PENDING');
    if (await recoveryVisitFile(target, async (): Promise<void> => {}, () => true, existing.packageBytes) !== existing.packageSha256) {
      throw new Error('SYSTEM_MIGRATION_PENDING_PAYLOAD_CHANGED');
    }
    return;
  }
  await recoveryReserve(pending, manifest.packageBytes);
  const staging = `${pending}/payload-${util.generateRandomUUID(true)}.stage`;
  try {
    await copySystemMigrationPayload(systemMigrationPayload(incoming), staging, manifest, () => true);
    // A different restored package is never allowed to replace an accepted one.
    if (await readSystemMigrationManifest(pending) !== undefined) throw new Error('SYSTEM_MIGRATION_ALREADY_PENDING');
    await fileIo.rename(staging, target);
    await replaceReaderAtomicSnapshot(`${pending}/${READER_SYSTEM_MIGRATION_MANIFEST}`, pending, JSON.stringify(manifest));
  } finally {
    await unlinkIfPresent(staging);
  }
}

export async function finishSystemMigration(pending: string, expected: ReaderSystemMigrationManifest,
  current: () => boolean): Promise<void> {
  const manifest = await readSystemMigrationManifest(pending);
  if (manifest === undefined || !sameReaderSystemMigration(manifest, expected)) throw new Error('SYSTEM_MIGRATION_JOURNAL_CHANGED');
  if (!current()) throw new Error('SYSTEM_MIGRATION_RETIRED');
  await fileIo.unlink(`${pending}/${READER_SYSTEM_MIGRATION_MANIFEST}`);
  const folder = await fileIo.open(pending, fileIo.OpenMode.READ_ONLY);
  try { await fileIo.fsync(folder.fd); } finally { await fileIo.close(folder); }
  try { await unlinkIfPresent(systemMigrationPendingPayload(pending, manifest)); } catch (_) { /* Manifest removal already committed completion; leftover payload is reclaimed by later cleanup. */ }
}

export async function hasQuarantinedSystemMigrationManifest(directory: string): Promise<boolean> {
  try {
    if (!(await fileIo.access(directory))) return false;
    for (const entry of await fileIo.listFile(directory)) {
      if (entry.startsWith(`${READER_SYSTEM_MIGRATION_MANIFEST}.corrupt-`)) return true;
    }
    return false;
  } catch (error) {
    if (isMissingFileError(error)) return false;
    throw error;
  }
}

export async function quarantineCorruptSystemMigrationManifest(directory: string): Promise<void> {
  const manifestPath = `${directory}/${READER_SYSTEM_MIGRATION_MANIFEST}`;
  try {
    if (!(await fileIo.access(manifestPath))) return;
    await fileIo.rename(manifestPath, `${manifestPath}.corrupt-${Date.now()}`);
  } catch (error) {
    if (isMissingFileError(error)) return;
    throw error;
  }
}

export async function clearQuarantinedSystemMigrationManifest(directory: string): Promise<boolean> {
  try {
    if (!(await fileIo.access(directory))) return false;
    const entries = await fileIo.listFile(directory);
    const hasActiveManifest = entries.includes(READER_SYSTEM_MIGRATION_MANIFEST);
    const orphanPayloads: string[] = [];
    const corruptMarkers: string[] = [];
    for (const entry of entries) {
      if (entry.startsWith(`${READER_SYSTEM_MIGRATION_MANIFEST}.corrupt-`)) {
        corruptMarkers.push(entry);
      } else if ((entry.startsWith('payload-') && entry.endsWith('.stage')) ||
        (!hasActiveManifest && entry.endsWith('.readerbackup'))) {
        orphanPayloads.push(entry);
      }
    }
    for (const entry of orphanPayloads) {
      await unlinkIfPresent(`${directory}/${entry}`);
    }
    let removed = false;
    for (const entry of corruptMarkers) {
      const target = `${directory}/${entry}`;
      try {
        await fileIo.unlink(target);
        removed = true;
      } catch (error) {
        if (!isMissingFileError(error)) throw error;
      }
    }
    return removed;
  } catch (error) {
    if (isMissingFileError(error)) return false;
    throw error;
  }
}

/**
 * Best-effort startup safety net for stale outbound system-migration exports
 * (in case `onRelease` was never called) and abandoned inbound stage/payload files.
 * Never deletes active or quarantined inbound migration archives.
 */
export async function reclaimStaleSystemMigrationArtifacts(
  applicationFilesDir: string,
  moduleFilesDir?: string,
  nowMs: number = Date.now(),
  maxAgeMs: number = SYSTEM_MIGRATION_STALE_MAX_AGE_MS,
): Promise<void> {
  const outboundDir = applicationSystemMigrationExportDirectory(applicationFilesDir);
  try {
    if (await fileIo.access(outboundDir) && (await fileIo.lstat(outboundDir)).isDirectory()) {
      for (const entry of await fileIo.listFile(outboundDir)) {
        if (entry === READER_SYSTEM_MIGRATION_MANIFEST ||
          entry === READER_SYSTEM_MIGRATION_PAYLOAD ||
          READER_SYSTEM_MIGRATION_OUTBOUND_STAGE_PATTERN.test(entry)) {
          await unlinkIfStaleFile(`${outboundDir}/${entry}`, nowMs, maxAgeMs);
        }
      }
    }
  } catch (_) { /* Best-effort outbound cleanup never blocks startup. */ }

  if (typeof moduleFilesDir === 'string' && moduleFilesDir.length > 0) {
    const workDir = `${moduleFilesDir}/${READER_SYSTEM_MIGRATION_EXPORT_WORK_DIRECTORY}`;
    try {
      if (await fileIo.access(workDir)) {
        const info = await fileIo.lstat(workDir);
        if (info.isDirectory()) {
          for (const entry of await fileIo.listFile(workDir)) {
            await unlinkIfStaleFile(`${workDir}/${entry}`, nowMs, maxAgeMs);
          }
          const dirMtime = statMtimeMs(info);
          if ((await fileIo.listFile(workDir)).length === 0 &&
            dirMtime !== undefined && nowMs - dirMtime >= maxAgeMs) {
            await fileIo.rmdir(workDir).catch((): void => {});
          }
        }
      }
    } catch (_) { /* Best-effort export-work cleanup never blocks startup. */ }
  }

  const pendingDir = applicationSystemMigrationPendingDirectory(applicationFilesDir);
  try {
    if (await fileIo.access(pendingDir) && (await fileIo.lstat(pendingDir)).isDirectory()) {
      const entries = await fileIo.listFile(pendingDir);
      const hasActiveOrQuarantined = entries.includes(READER_SYSTEM_MIGRATION_MANIFEST) ||
        entries.some((entry: string): boolean => entry.startsWith(`${READER_SYSTEM_MIGRATION_MANIFEST}.corrupt-`));
      for (const entry of entries) {
        if (INBOUND_STAGE_PATTERN.test(entry) ||
          (!hasActiveOrQuarantined && entry.endsWith('.readerbackup'))) {
          await unlinkIfStaleFile(`${pendingDir}/${entry}`, nowMs, maxAgeMs);
        }
      }
    }
  } catch (_) { /* Best-effort pending-dir cleanup never blocks startup. */ }
}

export async function readerSystemMigrationNeedsRecovery(applicationFilesDir: string): Promise<boolean> {
  try {
    const directory = systemMigrationPendingDirectory(applicationFilesDir);
    if (await hasQuarantinedSystemMigrationManifest(directory)) return true;
    return await readSystemMigrationManifest(directory) !== undefined;
  } catch (_) {
    return true;
  }
}
