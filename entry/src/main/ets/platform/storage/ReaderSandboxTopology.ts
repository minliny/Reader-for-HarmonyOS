import type { common } from '@kit.AbilityKit';
import fileIo from '@ohos.file.fs';

declare const __brand: unique symbol;
export type ModuleFilesDir = string & { readonly [__brand]: 'ModuleFilesDir' };
export type ApplicationFilesDir = string & { readonly [__brand]: 'ApplicationFilesDir' };
export type SandboxPath = string & { readonly [__brand]: 'SandboxPath' };
export type PickerGrantUri = string & { readonly [__brand]: 'PickerGrantUri' };

export const READER_SYSTEM_MIGRATION_EXPORT_DIR = 'reader-system-migration-v1';
export const READER_SYSTEM_MIGRATION_PENDING_DIR = 'reader-system-migration-pending-v1';

export function asModuleFilesDir(dir: string): ModuleFilesDir {
  return dir as ModuleFilesDir;
}

export function asApplicationFilesDir(dir: string): ApplicationFilesDir {
  return dir as ApplicationFilesDir;
}

export function isExternalFileUri(target: string): boolean {
  return target.startsWith('file://');
}

export function applicationFilesDirOf(context: common.Context): string {
  const provider = context as { getApplicationContext?: () => { filesDir?: string } | undefined };
  const appFilesDir = provider.getApplicationContext?.()?.filesDir;
  if (typeof appFilesDir === 'string' && appFilesDir.length > 0) {
    return appFilesDir;
  }
  const fallback = (context as { filesDir?: string }).filesDir;
  if (typeof fallback === 'string' && fallback.length > 0) {
    return fallback;
  }
  throw new Error('READER_APPLICATION_FILES_DIR_UNAVAILABLE');
}

export function moduleCoreDataDirectory(moduleFilesDir: string): string {
  return `${moduleFilesDir}/reader-core`;
}

export function moduleLocalImportDirectory(moduleFilesDir: string): string {
  return `${moduleFilesDir}/reader-import`;
}

export function moduleLocalRecoveryDirectory(scopedModuleFilesDir: string): string {
  return `${scopedModuleFilesDir}/reader-local-recovery`;
}

export function applicationSystemMigrationExportDirectory(appFilesDir: string): string {
  return `${appFilesDir}/${READER_SYSTEM_MIGRATION_EXPORT_DIR}`;
}

export function applicationSystemMigrationPendingDirectory(appFilesDir: string): string {
  return `${appFilesDir}/${READER_SYSTEM_MIGRATION_PENDING_DIR}`;
}

/**
 * Open a document for read-only inspection and stat its opened descriptor.
 * - For sandbox paths: `lstat()` rejects symlinks and non-regular files before open.
 * - For `file://` picker/Want URIs: HarmonyOS `fileIo.stat(uri)` / `lstat(uri)` fail with 13900002,
 *   so we open the URI directly first and `fileIo.stat(file.fd)` afterward.
 */
export async function openAndStatReadOnly<T>(
  target: string,
  work: (file: fileIo.File, stat: fileIo.Stat) => Promise<T>,
  onNotRegular?: () => Error,
): Promise<T> {
  const rejectNonRegular = (): Error =>
    onNotRegular !== undefined ? onNotRegular() : new Error('Selected document is not a regular file');

  if (!isExternalFileUri(target)) {
    const linkInfo = await fileIo.lstat(target);
    if (linkInfo.isSymbolicLink() || (typeof linkInfo.isFile === 'function' && !linkInfo.isFile())) {
      throw rejectNonRegular();
    }
  }

  const openFlags: number = !isExternalFileUri(target) && typeof fileIo.OpenMode.NOFOLLOW === 'number'
    ? (fileIo.OpenMode.READ_ONLY | fileIo.OpenMode.NOFOLLOW)
    : fileIo.OpenMode.READ_ONLY;
  const opened = await fileIo.open(target, openFlags);
  let completed = false;
  try {
    const info = await fileIo.stat(opened.fd);
    if (typeof info.isFile === 'function' && !info.isFile()) {
      throw rejectNonRegular();
    }
    const result = await work(opened, info);
    completed = true;
    return result;
  } finally {
    try {
      await fileIo.close(opened);
    } catch (closeError) {
      if (completed) throw closeError as Error;
    }
  }
}
