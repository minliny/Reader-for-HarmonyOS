import fileIo from '@ohos.file.fs';
import util from '@ohos.util';

/** Thin adapter over the existing platform primitive. Domain owners keep
 * identity, serialization, recovery and admission. A published write whose
 * acknowledgement is lost is never rolled back by this IO adapter. */
export async function replaceReaderAtomicSnapshot(path: string, parent: string, raw: string): Promise<void> {
  const expectedBytes = raw.length === 0 ? 0 : (new util.TextEncoder('utf-8').encodeInto(raw)?.byteLength ?? 0);
  const writer = new fileIo.AtomicFile(path);
  let finishing = false;
  try {
    const stream = writer.startWrite();
    await new Promise<void>((resolve: () => void, reject: (reason?: Error) => void): void => {
      let settled = false;
      const rejectOnce = (err: Error): void => {
        if (settled) return;
        settled = true;
        reject(err);
      };
      stream.on('error', (): void => rejectOnce(new Error('atomic snapshot stream write failed')));
      try {
        const onDone = (): void => {
          if (settled) return;
          if (stream.bytesWritten !== expectedBytes) {
            rejectOnce(new Error('atomic snapshot incomplete write'));
            return;
          }
          settled = true;
          resolve();
        };
        if (raw.length === 0) {
          stream.end(undefined, undefined, onDone);
        } else {
          stream.end(raw, 'utf-8', onDone);
        }
      } catch (err) {
        rejectOnce(err as Error);
      }
    });
    finishing = true;
    writer.finishWrite();
    try {
      const base = await fileIo.open(path, fileIo.OpenMode.READ_WRITE);
      try { await fileIo.fsync(base.fd); } finally { await fileIo.close(base); }
      const directory = await fileIo.open(parent, fileIo.OpenMode.READ_ONLY);
      try { await fileIo.fsync(directory.fd); } finally { await fileIo.close(directory); }
    } catch (cause) {
      const error = new Error('Atomic snapshot is published but file or directory sync failed: ' + (cause as Error).message);
      error.name = 'ReaderSnapshotDurabilityError';
      throw error;
    }
  } catch (error) {
    if (!finishing) { try { writer.failWrite(); } catch (_) { /* Abort is best-effort; the original write error is rethrown below. */ } }
    throw error as Error;
  }
}

export function isReaderSnapshotDurabilityError(error: unknown): boolean {
  return error instanceof Error && error.name === 'ReaderSnapshotDurabilityError';
}

/** Quarantines a corrupt snapshot by renaming it aside. A failure leaves its original bytes available. */
export async function quarantineCorruptSnapshotFile(
  path: string,
  _parent: string,
  _fallbackContent?: string,
): Promise<void> {
  try {
    await fileIo.rename(path, `${path}.corrupt-${Date.now()}`);
    return;
  } catch (renameError) {
    if ((renameError as { code?: number })?.code === 13900002) return;
    throw renameError as Error;
  }
}
