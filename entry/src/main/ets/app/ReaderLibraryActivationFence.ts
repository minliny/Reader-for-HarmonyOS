import fileIo from '@ohos.file.fs';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { readerHostFilesDirectory } from '../common/diagnostics/ReaderPublicFixtureScope';
import { errorMessageOf } from '../common/ErrorMessage';
import {
  matchesLibraryActivation,
  type LibraryActivationIdentity,
  type LibraryActivationReadResult,
} from '../common/ReaderRuntimeOwnerPort';
import { quarantineCorruptSnapshotFile } from './ReaderAtomicSnapshotFile';

const LOG_DOMAIN = 0x5244;

/** Single authoritative registry of library-scoped Host recovery sidecars. */
export const READER_LIBRARY_SCOPED_INTENT_PATHS: ReadonlyArray<string> = [
  'reader-source-switch-intent-v1.json',
  'reader-manga-source-switch-intent-v1.json',
  'reader-bookmark-intent-v1.json',
  'reader-cache-clear-intent-v1.json',
  'reader-bookshelf-management-intent-v1.json',
  'reader-bookshelf-local-import-intent-v1.json',
  'reader-rules-journey-v1.json',
  'reader-source-cookie-cleanup-v1.json',
  'reader-offline/storage-cleanup-journal-v1.json',
];

const cacheResetCallbacks: Set<() => void> = new Set<() => void>();

export function registerLibraryActivationCacheReset(callback: () => void): () => void {
  cacheResetCallbacks.add(callback);
  return (): void => {
    cacheResetCallbacks.delete(callback);
  };
}

function flushRegisteredLibraryCaches(): void {
  for (const callback of Array.from(cacheResetCallbacks)) {
    try {
      callback();
    } catch (error) {
      hilog.warn(LOG_DOMAIN, 'Reader', 'Library activation cache reset warning: %{private}s', errorMessageOf(error));
    }
  }
}

function isMissingFileError(error: unknown): boolean {
  return (error as { code?: number } | undefined)?.code === 13900002;
}

function hasSavedActivationFields(record: Record<string, unknown>): boolean {
  return typeof record['libraryId'] === 'string' || typeof record['writerInstanceId'] === 'string';
}

function extractSavedActivation(record: Record<string, unknown>): { libraryId?: string; writerInstanceId?: string } {
  const libraryId = typeof record['libraryId'] === 'string' ? record['libraryId'] : undefined;
  const writerInstanceId = typeof record['writerInstanceId'] === 'string' ? record['writerInstanceId'] : undefined;
  return { libraryId, writerInstanceId };
}

function parentDirectoryOf(filePath: string): string {
  const index = filePath.lastIndexOf('/');
  return index <= 0 ? '/' : filePath.slice(0, index);
}

/** Reconcile all library-scoped Host sidecars against the verified Core activation identity.
 * Mismatched files (and, immediately after a storage restore, legacy unscoped files) are
 * atomically quarantined so stale pre-restore intents cannot replay or lock the new library. */
export async function reconcileLibraryScopedIntents(
  filesDir: string,
  current: LibraryActivationIdentity,
  quarantineUnscopedOnRestore: boolean = false,
): Promise<string[]> {
  const baseDir = readerHostFilesDirectory(filesDir);
  const currentState: LibraryActivationReadResult = { status: 'ok', identity: current };
  const quarantined: string[] = [];

  for (const relativePath of READER_LIBRARY_SCOPED_INTENT_PATHS) {
    const fullPath = `${baseDir}/${relativePath}`;
    let raw: string;
    try {
      raw = await fileIo.readText(fullPath);
    } catch (error) {
      if (isMissingFileError(error)) continue;
      hilog.warn(LOG_DOMAIN, 'Reader', 'Activation fence read warning path=%{private}s err=%{private}s',
        relativePath, errorMessageOf(error));
      continue;
    }
    if (raw.trim().length === 0) continue;

    let shouldQuarantine = false;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const record = parsed as Record<string, unknown>;
        if (hasSavedActivationFields(record) || quarantineUnscopedOnRestore) {
          shouldQuarantine = matchesLibraryActivation(extractSavedActivation(record), currentState) === 'mismatch';
        }
      } else if (quarantineUnscopedOnRestore) {
        shouldQuarantine = true;
      }
    } catch (_) {
      if (quarantineUnscopedOnRestore) {
        shouldQuarantine = true;
      }
    }

    if (shouldQuarantine) {
      await quarantineCorruptSnapshotFile(fullPath, parentDirectoryOf(fullPath));
      quarantined.push(relativePath);
    }
  }

  if (quarantined.length > 0 || quarantineUnscopedOnRestore) {
    flushRegisteredLibraryCaches();
  }
  return quarantined;
}
