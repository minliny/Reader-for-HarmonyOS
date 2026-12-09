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
import {
  flushRegisteredLibraryCaches,
  ReaderLibraryActivationScope,
  registerLibraryActivationCacheReset,
} from './ReaderLibraryActivationRegistry';

export { ReaderLibraryActivationScope, registerLibraryActivationCacheReset };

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
  'reader-rules-journey-steps-v1.json',
  'reader-source-cookie-cleanup-v1.json',
  'reader-offline/storage-cleanup-journal-v1.json',
  'reader-progress-pending-v1.json',
  'reader-import/pending-finalize-v1.json',
  'reader-restore-defaults-v1.json',
];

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

function recordMismatchesActivation(
  record: Record<string, unknown>,
  currentState: LibraryActivationReadResult,
  quarantineUnscopedOnRestore: boolean,
): boolean {
  if (hasSavedActivationFields(record) || quarantineUnscopedOnRestore) {
    return matchesLibraryActivation(extractSavedActivation(record), currentState) === 'mismatch';
  }
  return false;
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
  try {
    for (const relativePath of READER_LIBRARY_SCOPED_INTENT_PATHS) {
      const fullPath = `${baseDir}/${relativePath}`;
      let raw: string;
      try {
        raw = await fileIo.readText(fullPath);
      } catch (error) {
        if (isMissingFileError(error)) continue;
        const err = error instanceof Error ? error : new Error(errorMessageOf(error));
        hilog.error(LOG_DOMAIN, 'Reader', 'Activation fence read failure path=%{private}s err=%{private}s',
          relativePath, err.message);
        throw err;
      }
      if (raw.trim().length === 0) continue;

      let shouldQuarantine = false;
      try {
        const parsed: unknown = JSON.parse(raw);
        if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
          shouldQuarantine = recordMismatchesActivation(
            parsed as Record<string, unknown>,
            currentState,
            quarantineUnscopedOnRestore,
          );
        } else if (Array.isArray(parsed)) {
          for (const item of parsed) {
            if (item !== null && typeof item === 'object' && !Array.isArray(item)) {
              if (recordMismatchesActivation(
                item as Record<string, unknown>,
                currentState,
                quarantineUnscopedOnRestore,
              )) {
                shouldQuarantine = true;
                break;
              }
            } else if (quarantineUnscopedOnRestore) {
              shouldQuarantine = true;
              break;
            }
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
  } finally {
    if (quarantined.length > 0 || quarantineUnscopedOnRestore) {
      flushRegisteredLibraryCaches((error: unknown): void => {
        hilog.warn(LOG_DOMAIN, 'Reader', 'Library activation cache reset warning: %{private}s', errorMessageOf(error));
      });
    }
  }
  return quarantined;
}
