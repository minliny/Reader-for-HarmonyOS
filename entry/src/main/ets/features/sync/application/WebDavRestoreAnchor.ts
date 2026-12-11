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
  hostDelivered?: boolean;
}

interface RestoreAnchorStore {
  has?(key: string): Promise<boolean>;
  get(key: string, fallback: string): Promise<unknown>;
  put(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
  flush(): Promise<void>;
}

interface VersionedRestoreAnchor extends WebDavRestoreAnchor { version: number; }
interface FileError { code?: number; }

function validate(anchor: WebDavRestoreAnchor): void {
  if (typeof anchor?.operationId !== 'string' || anchor.operationId.length === 0 ||
    anchor.operationId.length > 128 || /[\u0000-\u001f\u007f]/.test(anchor.operationId) ||
    typeof anchor.checksum !== 'string' || !/^[0-9a-f]{64}$/.test(anchor.checksum)) throw new Error('恢复记录无效');
}

function decode(raw: unknown): WebDavRestoreAnchor | undefined {
  if (raw === '') return undefined;
  if (typeof raw !== 'string' || raw.length > 1024) throw new Error('恢复记录无效');
  const record = JSON.parse(raw) as VersionedRestoreAnchor;
  if (record?.version !== 1) throw new Error('恢复记录无效');
  validate(record);
  if (record.hostDelivered !== undefined && record.hostDelivered !== true) throw new Error('恢复记录无效');
  const anchor: WebDavRestoreAnchor = { operationId: record.operationId, checksum: record.checksum };
  if (record.hostDelivered) anchor.hostDelivered = true;
  return anchor;
}

async function update(store: RestoreAnchorStore, value: string | undefined, onFlushError?: () => void): Promise<void> {
  try {
    if (value === undefined) await store.delete(RESTORE_ANCHOR_PREFERENCES_KEY);
    else await store.put(RESTORE_ANCHOR_PREFERENCES_KEY, value);
    await store.flush();
  } catch (error) {
    onFlushError?.();
    throw error;
  }
}

export class WebDavRestoreAnchorCorruptError extends Error {
  constructor(message: string = 'WebDAV 恢复记录已损坏并隔离，请核对后再试') {
    super(message);
    this.name = 'WebDavRestoreAnchorCorruptError';
  }
}

export async function readPreferencesRestoreAnchor(store: RestoreAnchorStore, onCorrupt?: (detail: string) => void,
  onFlushError?: () => void): Promise<WebDavRestoreAnchor | undefined> {
  const hasEntry = typeof store.has === 'function' ? await store.has(RESTORE_ANCHOR_PREFERENCES_KEY) : undefined;
  const raw = await store.get(RESTORE_ANCHOR_PREFERENCES_KEY, '');
  if (hasEntry === false) return undefined;
  try {
    if (hasEntry === true && raw === '') throw new Error('恢复记录为空');
    return decode(raw);
  } catch (error) {
    const detail = errorMessageOf(error);
    hilog.warn(0x5244, 'Reader', 'WebDavRestoreAnchor quarantined corrupt %{public}s: %{private}s',
      RESTORE_ANCHOR_PREFERENCES_KEY, detail);
    onCorrupt?.(detail);
    try {
      const preserved = JSON.stringify({
        quarantinedAt: Date.now(),
        raw: typeof raw === 'string' ? raw.slice(0, 1024) : String(raw).slice(0, 1024),
      });
      await store.put(`${RESTORE_ANCHOR_PREFERENCES_KEY}.corrupt`, preserved);
    } catch (preserveError) {
      onFlushError?.();
      throw preserveError;
    }
    await update(store, undefined, onFlushError);
    throw new WebDavRestoreAnchorCorruptError();
  }
}

export async function writePreferencesRestoreAnchor(store: RestoreAnchorStore, anchor: WebDavRestoreAnchor,
  onFlushError?: () => void): Promise<void> {
  validate(anchor);
  const prior = await readPreferencesRestoreAnchor(store, undefined, onFlushError);
  if (prior !== undefined && (prior.operationId !== anchor.operationId || prior.checksum !== anchor.checksum)) {
    throw new Error('上一次恢复尚未完成');
  }
  if (anchor.hostDelivered && prior === undefined) throw new Error('恢复记录已被替换');
  // Older builds require this fixed marker for the same two-field identity.
  const wire: VersionedRestoreAnchor = { version: 1, operationId: anchor.operationId, checksum: anchor.checksum };
  if (prior?.hostDelivered || anchor.hostDelivered) wire.hostDelivered = true;
  await update(store, JSON.stringify(wire), onFlushError);
}

export async function clearPreferencesRestoreAnchor(store: RestoreAnchorStore, operationId: string,
  onFlushError?: () => void): Promise<void> {
  const prior = await readPreferencesRestoreAnchor(store, undefined, onFlushError);
  if (prior === undefined) return;
  if (prior.operationId !== operationId) throw new Error('恢复记录已被替换');
  await update(store, undefined, onFlushError);
}

function legacyPath(filesDir: string): string {
  return `${readerHostFilesDirectory(filesDir)}/${LEGACY_RESTORE_ANCHOR_FILE}`;
}

async function readFile(path: string): Promise<string | undefined> {
  try { return await fileIo.readText(path); } catch (error) {
    if ((error as FileError | undefined)?.code === 13900002) return undefined;
    throw error;
  }
}

function blankFile(path: string): Promise<void> {
  return replaceReaderAtomicSnapshot(path, path.substring(0, path.lastIndexOf('/')), '');
}

export async function readLegacyFileRestoreAnchor(filesDir: string): Promise<WebDavRestoreAnchor | undefined> {
  const path = legacyPath(filesDir);
  const raw = await readFile(path);
  if (raw === undefined) return undefined;
  try { return decode(raw); } catch (error) {
    hilog.warn(0x5244, 'Reader', 'WebDavRestoreAnchor quarantined corrupt file anchor: %{private}s', errorMessageOf(error));
    await fileIo.rename(path, `${path}.corrupt.${Date.now()}`);
    throw new WebDavRestoreAnchorCorruptError();
  }
}

export async function archiveLegacyFileRestoreAnchor(filesDir: string): Promise<void> {
  const path = legacyPath(filesDir);
  await fileIo.rename(path, `${path}.retired.${Date.now()}`);
}

export async function retireLegacyFileRestoreAnchor(filesDir: string): Promise<void> {
  const path = legacyPath(filesDir);
  if (await readFile(path) !== undefined) await blankFile(path);
}
