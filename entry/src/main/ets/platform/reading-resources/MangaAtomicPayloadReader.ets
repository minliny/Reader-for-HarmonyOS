import fs from '@ohos.file.fs';
import taskpool from '@ohos.taskpool';
import type { BusinessError } from '@kit.BasicServicesKit';
import { bindMangaAtomicPayloadReader, createAtomicPayloadReaderAdapter, type AtomicPayloadLane, type MangaAtomicPayloadReader } from './ReadingImageDiskCache';

@Concurrent
function readOwned(path: string, expected: number, maximum: number, textManifest: boolean): ArrayBuffer {
  if (!Number.isSafeInteger(expected) || !Number.isSafeInteger(maximum) || expected <= 0 || expected > maximum ||
    (textManifest ? maximum !== expected : maximum > 32 * 1024 * 1024)) throw new Error('MANGA_ATOMIC_PAYLOAD_BUDGET');
  try {
    const before = fs.statSync(path);
    if (!before.isFile() || before.size !== expected) throw new Error('MANGA_ATOMIC_PAYLOAD_CHANGED');
    const value = new fs.AtomicFile(path).readFully();
    const after = fs.statSync(path);
    if (!after.isFile() || after.size !== expected || after.ino !== before.ino || after.mtimeNs !== before.mtimeNs ||
      value.byteLength !== expected) throw new Error('MANGA_ATOMIC_PAYLOAD_CHANGED');
    return value;
  } catch (error) {
    // TaskPool preserves Error.message when returning failures to the Host.
    if ((error as BusinessError).code === 13900002) throw new Error('ENOENT');
    throw error as Error;
  }
}

const pixels = new taskpool.SequenceRunner(taskpool.Priority.HIGH);
const metadata = new taskpool.SequenceRunner(taskpool.Priority.HIGH);
const maintenance = new taskpool.SequenceRunner(taskpool.Priority.LOW);
const productionReader: MangaAtomicPayloadReader = createAtomicPayloadReaderAdapter(
  async (lane: AtomicPayloadLane, path: string, expected: number, maximum: number,
    textManifest: boolean): Promise<ArrayBuffer> => {
    const worker = lane === 'maintenance' ? maintenance : lane === 'metadata' ? metadata : pixels;
    return await worker.execute(new taskpool.Task(readOwned, path, expected, maximum, textManifest)) as ArrayBuffer;
  });

export function installMangaAtomicPayloadReader(): void {
  bindMangaAtomicPayloadReader(productionReader);
}
