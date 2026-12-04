import fileIo from '@ohos.file.fs';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { replaceReaderAtomicSnapshot } from '../../../app/ReaderAtomicSnapshotFile';
import { readerHostFilesDirectory } from '../../../common/diagnostics/ReaderPublicFixtureScope';
import { errorMessageOf } from '../../../common/ErrorMessage';

export const RESTORE_ANCHOR_PREFERENCES_KEY = 'webdavRestoreJournal';
const LEGACY_RESTORE_ANCHOR_FILE = 'reader-webdav-restore-anchor-v1.json';

export interface WebDavRestoreAnchor {
  operationId: string;
  checksum: string;
}

export interface WebDavRestorePreferencesStore {
  get(key: string, defaultValue: string): Promise<unknown>;
  put(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
  flush(): Promise<void>;
}

interface VersionedRestoreAnchor extends WebDavRestoreAnchor { version: number; }

function validateRestoreAnchor(value: WebDavRestoreAnchor): void {
  if (typeof value?.operationId !== 'string' || value.operationId.length === 0 ||
    value.operationId.length > 128 || /[\u0000-\u001f\u007f]/.test(value.operationId) ||
    typeof value.checksum !== 'string' || !/^[0-9a-f]{64}$/.test(value.checksum)) {
    throw new Error('恢复记录无效');
  }
}

function decodeRestoreAnchor(raw: unknown): WebDavRestoreAnchor {
  if (typeof raw !== 'string' || raw.length > 1024) throw new Error('恢复记录无效');
  const parsed = JSON.parse(raw) as VersionedRestoreAnchor;
  if (parsed?.version !== 1) throw new Error('恢复记录无效');
  validateRestoreAnchor(parsed);
  return { operationId: parsed.operationId, checksum: parsed.checksum };
}

export function legacyRestoreAnchorPath(filesDir: string): string {
  return `${readerHostFilesDirectory(filesDir)}/${LEGACY_RESTORE_ANCHOR_FILE}`;
}

export async function readPreferencesRestoreAnchor(
  store: WebDavRestorePreferencesStore,
  onCorrupt?: (detail: string) => void,
  onFlushError?: () => void,
): Promise<WebDavRestoreAnchor | undefined> {
  const raw = await store.get(RESTORE_ANCHOR_PREFERENCES_KEY, '');
  if (raw === '') return undefined;
  try {
    return decodeRestoreAnchor(raw);
  } catch (error) {
    const detail = errorMessageOf(error);
    hilog.warn(0x5244, 'Reader', 'WebDavRestoreAnchor quarantined corrupt %{public}s: %{public}s',
      RESTORE_ANCHOR_PREFERENCES_KEY, detail);
    onCorrupt?.(detail);
    try {
      await store.delete(RESTORE_ANCHOR_PREFERENCES_KEY);
      await store.flush();
    } catch (flushError) {
      onFlushError?.();
      throw flushError as Error;
    }
    return undefined;
  }
}

export async function writePreferencesRestoreAnchor(
  store: WebDavRestorePreferencesStore,
  anchor: WebDavRestoreAnchor,
  onFlushError?: () => void,
): Promise<void> {
  validateRestoreAnchor(anchor);
  const prior = await store.get(RESTORE_ANCHOR_PREFERENCES_KEY, '');
  if (prior !== '') {
    const pending = decodeRestoreAnchor(prior);
    if (pending.operationId !== anchor.operationId || pending.checksum !== anchor.checksum) {
      throw new Error('上一次恢复尚未完成');
    }
  }
  // Preserve the version marker older builds require for this Preferences key.
  const wire: VersionedRestoreAnchor = { version: 1, operationId: anchor.operationId, checksum: anchor.checksum };
  try {
    await store.put(RESTORE_ANCHOR_PREFERENCES_KEY, JSON.stringify(wire));
    await store.flush();
  } catch (error) {
    onFlushError?.();
    throw error as Error;
  }
}

export async function clearPreferencesRestoreAnchor(
  store: WebDavRestorePreferencesStore,
  operationId: string,
  onFlushError?: () => void,
): Promise<void> {
  const raw = await store.get(RESTORE_ANCHOR_PREFERENCES_KEY, '');
  if (raw === '') return;
  const prior = decodeRestoreAnchor(raw);
  if (prior.operationId !== operationId) throw new Error('恢复记录已被替换');
  try {
    await store.delete(RESTORE_ANCHOR_PREFERENCES_KEY);
    await store.flush();
  } catch (error) {
    onFlushError?.();
    throw error as Error;
  }
}

export async function readLegacyFileRestoreAnchor(filesDir: string): Promise<WebDavRestoreAnchor | undefined> {
  const path = legacyRestoreAnchorPath(filesDir);
  let raw: string;
  try {
    raw = await fileIo.readText(path);
  } catch (error) {
    if ((error as Record<string, unknown>)['code'] === 13900002) return undefined;
    throw error;
  }
  if (raw === '') return undefined;
  try {
    return decodeRestoreAnchor(raw);
  } catch (error) {
    hilog.warn(0x5244, 'Reader', 'WebDavRestoreAnchor quarantined corrupt file anchor: %{public}s', errorMessageOf(error));
    try {
      await fileIo.rename(path, `${path}.corrupt.${Date.now()}`);
    } catch (_) {
      await replaceReaderAtomicSnapshot(path, path.substring(0, path.lastIndexOf('/')), '');
    }
    return undefined;
  }
}

export async function retireLegacyFileRestoreAnchor(filesDir: string): Promise<void> {
  const path = legacyRestoreAnchorPath(filesDir);
  try {
    await fileIo.readText(path);
  } catch (error) {
    if ((error as Record<string, unknown>)['code'] === 13900002) return;
    throw error;
  }
  await replaceReaderAtomicSnapshot(path, path.substring(0, path.lastIndexOf('/')), '');
}
