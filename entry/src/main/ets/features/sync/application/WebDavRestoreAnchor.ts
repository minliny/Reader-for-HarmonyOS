import fileIo from '@ohos.file.fs';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { replaceReaderAtomicSnapshot } from '../../../app/ReaderAtomicSnapshotFile';
import { readerHostFilesDirectory } from '../../../common/diagnostics/ReaderPublicFixtureScope';
import { errorMessageOf } from '../../../common/ErrorMessage';

const RESTORE_ANCHOR_FILE = 'reader-webdav-restore-anchor-v1.json';

export interface WebDavRestoreAnchor {
  version: number;
  operationId: string;
  checksum: string;
}

export function restoreAnchorPath(filesDir: string): string {
  return `${readerHostFilesDirectory(filesDir)}/${RESTORE_ANCHOR_FILE}`;
}

export function validateRestoreAnchor(value: WebDavRestoreAnchor): void {
  if (value?.version !== 1 || typeof value.operationId !== 'string' || value.operationId.length === 0 ||
    value.operationId.length > 128 || /[\u0000-\u001f\u007f]/.test(value.operationId) ||
    typeof value.checksum !== 'string' || !/^[0-9a-f]{64}$/.test(value.checksum)) {
    throw new Error('恢复记录无效');
  }
}

export async function readWebDavRestoreAnchor(filesDir: string): Promise<WebDavRestoreAnchor | undefined> {
  const path = restoreAnchorPath(filesDir);
  let raw: string;
  try {
    raw = await fileIo.readText(path);
  } catch (error) {
    if ((error as Record<string, unknown>)['code'] === 13900002) return undefined;
    throw error;
  }
  if (raw === '') return undefined;
  try {
    if (raw.length > 1024) throw new Error('WebDAV restore anchor exceeds capacity');
    const parsed = JSON.parse(raw) as WebDavRestoreAnchor;
    validateRestoreAnchor(parsed);
    return parsed;
  } catch (error) {
    hilog.warn(0x5244, 'Reader', 'WebDavRestoreAnchor quarantined corrupt anchor: %{public}s', errorMessageOf(error));
    try {
      await fileIo.rename(path, `${path}.corrupt.${Date.now()}`);
    } catch (_) {
      await replaceReaderAtomicSnapshot(path, path.substring(0, path.lastIndexOf('/')), '');
    }
    return undefined;
  }
}

export async function writeWebDavRestoreAnchor(filesDir: string, anchor: WebDavRestoreAnchor): Promise<void> {
  validateRestoreAnchor(anchor);
  const path = restoreAnchorPath(filesDir);
  const encoded = JSON.stringify(anchor);
  const existing = await readWebDavRestoreAnchor(filesDir);
  if (existing !== undefined && JSON.stringify(existing) !== encoded) {
    throw new Error('上一次恢复尚未完成');
  }
  await replaceReaderAtomicSnapshot(path, path.substring(0, path.lastIndexOf('/')), encoded);
}

export async function clearWebDavRestoreAnchor(filesDir: string, operationId: string): Promise<void> {
  const path = restoreAnchorPath(filesDir);
  const prior = await readWebDavRestoreAnchor(filesDir);
  if (prior === undefined) return;
  if (prior.operationId !== operationId) throw new Error('恢复记录已被替换');
  await replaceReaderAtomicSnapshot(path, path.substring(0, path.lastIndexOf('/')), '');
}
