import fs from '@ohos.file.fs';
import taskpool from '@ohos.taskpool';
import { AsyncSerialLane } from '../../common/AsyncSerialLane';
import { bindMangaAtomicPayloadReader, type AtomicPayloadMetadata } from './ReadingImageDiskCache';

const pixels = new taskpool.SequenceRunner(taskpool.Priority.HIGH);
const metadata = new taskpool.SequenceRunner(taskpool.Priority.LOW);
const pixelAdmission = new AsyncSerialLane();
const metadataAdmission = new AsyncSerialLane();

@Concurrent
function readOwned(path: string, expected: number, maximum: number, textManifest: boolean): ArrayBuffer {
  if (!Number.isSafeInteger(expected) || !Number.isSafeInteger(maximum) || expected <= 0 || expected > maximum ||
    (textManifest ? maximum !== expected : maximum > 32 * 1024 * 1024)) throw new Error('MANGA_ATOMIC_PAYLOAD_BUDGET');
  const before = fs.statSync(path);
  if (!before.isFile() || before.size !== expected) throw new Error('MANGA_ATOMIC_PAYLOAD_CHANGED');
  const value = new fs.AtomicFile(path).readFully();
  const after = fs.statSync(path);
  if (!after.isFile() || after.size !== expected || value.byteLength !== expected) throw new Error('MANGA_ATOMIC_PAYLOAD_CHANGED');
  return value;
}

function readCurrent(path: string, expected: number, maximum: number, current: () => boolean,
  mode: AtomicPayloadMetadata = false): Promise<Uint8Array> {
  if (mode === true && maximum > 2 * 1024 * 1024) return Promise.reject(new Error('MANGA_ATOMIC_PAYLOAD_BUDGET'));
  const queue = mode === false ? pixelAdmission : metadataAdmission;
  const worker = mode === false ? pixels : metadata;
  return queue.enqueue(async (): Promise<Uint8Array> => {
    if (!current()) throw new Error('MANGA_RESOURCE_CANCELLED');
    const bytes = await worker.execute(new taskpool.Task(readOwned, path, expected, maximum, mode === 'text-manifest')) as ArrayBuffer;
    if (!current()) throw new Error('MANGA_RESOURCE_CANCELLED');
    // The worker may transfer a cross-realm buffer, so validate the byte count.
    if (bytes === undefined || bytes === null || bytes.byteLength !== expected || expected > maximum)
      throw new Error('MANGA_ATOMIC_PAYLOAD_CHANGED');
    return new Uint8Array(bytes);
  });
}

export function installMangaAtomicPayloadReader(): void {
  bindMangaAtomicPayloadReader(readCurrent);
}
