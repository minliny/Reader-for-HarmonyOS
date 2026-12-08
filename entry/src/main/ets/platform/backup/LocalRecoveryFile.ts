import common from '@ohos.app.ability.common';
import fileIo from '@ohos.file.fs';
import picker from '@ohos.file.picker';
import statvfs from '@ohos.file.statvfs';
import crypto from '@ohos.security.cryptoFramework';
import util from '@ohos.util';
import zlib from '@ohos.zlib';
import { ReaderDocumentPickerActivity } from '../ReaderDocumentPickerActivity';
import { readerVmJourneyDocumentsEnabled, readerVmJourneyRecoveryDocument } from '../../common/diagnostics/ReaderVmJourneyDocuments';
import {
  classifyRecoveryFileHeader, LOCAL_RECOVERY_ENCRYPTED_MAGIC, LOCAL_RECOVERY_PLAIN_MAGIC,
  classifyRecoveryFileHeaderBytes,
  type LocalRecoveryFileFormat,
} from '../../common/LocalRecoveryFormat';

export const LOCAL_RECOVERY_MAX_BYTES = 512 * 1024 * 1024;
const CHUNK_BYTES = 1024 * 1024;
const MAGIC = LOCAL_RECOVERY_ENCRYPTED_MAGIC;
const PLAIN_MAGIC = LOCAL_RECOVERY_PLAIN_MAGIC;
const SALT_BYTES = 16;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const PLAIN_DIGEST_BYTES = 32;
const FILTER = 'Reader 本地恢复包|.readerbackup';

type ChunkSink = (bytes: Uint8Array) => Promise<void>;

export class LocalRecoveryFileError extends Error {
  readonly reason: 'rejected' | 'tooLarge' | 'cancelled';

  constructor(reason: 'rejected' | 'tooLarge' | 'cancelled') {
    super(reason);
    this.name = 'LocalRecoveryFileError';
    this.reason = reason;
  }
}

export function recoveryUtf8(text: string): Uint8Array {
  if (text.length === 0) return new Uint8Array(0);
  return new util.TextEncoder('utf-8').encodeInto(text) ?? new Uint8Array(0);
}

export function recoveryText(bytes: Uint8Array): string {
  return util.TextDecoder.create('utf-8', { fatal: true }).decodeToString(bytes);
}

export async function recoveryDigest(bytes: Uint8Array): Promise<string> {
  try {
    const md = crypto.createMd('SHA256');
    await md.update({ data: bytes });
    return hex((await md.digest()).data);
  } catch (error) {
    throw error as Error;
  }
}

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function recoveryRead(fd: number, length: number): Promise<Uint8Array> {
  const bytes = new Uint8Array(length);
  let cursor = 0;
  try {
    while (cursor < length) {
      const part = new ArrayBuffer(Math.min(CHUNK_BYTES, length - cursor));
      const read = await fileIo.read(fd, part);
      if (read <= 0 || read > part.byteLength) throw new LocalRecoveryFileError('rejected');
      bytes.set(new Uint8Array(part, 0, read), cursor);
      cursor += read;
    }
    return bytes;
  } catch (error) {
    throw error as Error;
  }
}

async function write(fd: number, bytes: Uint8Array): Promise<void> {
  let cursor = 0;
  try {
    while (cursor < bytes.length) {
      const part = bytes.slice(cursor, cursor + CHUNK_BYTES);
      const written = await fileIo.write(fd, part.buffer);
      if (written <= 0 || written > part.length) throw new Error('Recovery destination stopped accepting bytes');
      cursor += written;
    }
  } catch (error) {
    throw error as Error;
  }
}

export async function recoveryOutput(path: string, output: (emit: ChunkSink) => Promise<void>): Promise<void> {
  const mode = fileIo.OpenMode.WRITE_ONLY | fileIo.OpenMode.CREATE | fileIo.OpenMode.TRUNC;
  await recoveryWithFile(path, mode, async (file): Promise<void> => {
    await output((bytes) => write(file.fd, bytes));
    await fileIo.fsync(file.fd);
  });
}

/** Close once on both paths. A close failure can invalidate a successful
 * operation but cannot replace its rejection or cancellation. */
export async function recoveryWithFile<T>(path: string, mode: number, action: (file: fileIo.File) => Promise<T>): Promise<T> {
  let file: fileIo.File;
  try {
    file = await fileIo.open(path, mode);
  } catch (error) {
    throw error as Error;
  }
  let completed = false;
  try {
    const result = await action(file);
    completed = true;
    return result;
  } finally {
    try { await fileIo.close(file); }
    catch (error) { if (completed) throw error; }
  }
}

export async function recoveryCopyBytes(fd: number, size: number, emit: ChunkSink,
  current: () => boolean): Promise<string> {
  try {
    const digest = crypto.createMd('SHA256');
    for (let remaining = size; remaining > 0;) {
      if (!current()) throw new LocalRecoveryFileError('cancelled');
      const bytes = await recoveryRead(fd, Math.min(remaining, CHUNK_BYTES));
      await digest.update({ data: bytes });
      await emit(bytes);
      remaining -= bytes.length;
    }
    return hex((await digest.digest()).data);
  } catch (error) {
    throw error as Error;
  }
}

export async function recoveryHashFile(path: string): Promise<string> {
  return recoveryVisitFile(path, async () => {}, () => true);
}

export async function recoveryVisitFile(path: string, emit: ChunkSink, current: () => boolean,
  expectedSize?: number): Promise<string> {
  return recoveryWithRegularSource(path, async (file): Promise<string> => {
    const size = (await fileIo.stat(file.fd)).size;
    if (!Number.isSafeInteger(size) || size <= 0 || size > LOCAL_RECOVERY_MAX_BYTES) {
      throw new LocalRecoveryFileError(size > LOCAL_RECOVERY_MAX_BYTES ? 'tooLarge' : 'rejected');
    }
    if (expectedSize !== undefined && size !== expectedSize) throw new LocalRecoveryFileError('rejected');
    const digest = await recoveryCopyBytes(file.fd, size, emit, current);
    if ((await fileIo.read(file.fd, new ArrayBuffer(1))) !== 0) throw new LocalRecoveryFileError('rejected');
    return digest;
  });
}

export async function recoveryReserve(directory: string, bytes: number): Promise<void> {
  let freeBytes: number;
  try {
    freeBytes = await statvfs.getFreeSize(directory);
  } catch (error) {
    throw error as Error;
  }
  if (freeBytes < bytes + 16 * CHUNK_BYTES) {
    throw new Error('Insufficient space for local recovery staging');
  }
}

async function cipher(passphrase: string, header: Uint8Array, tag?: Uint8Array): Promise<crypto.Cipher> {
  try {
    const keySpec: crypto.PBKDF2Spec = {
      algName: 'PBKDF2', password: passphrase, salt: header.slice(MAGIC.length, MAGIC.length + SALT_BYTES),
      iterations: 600000, keySize: 32,
    };
    const material = await crypto.createKdf('PBKDF2|SHA256').generateSecret(keySpec);
    try {
      const gcm = crypto.createCipher('AES256|GCM|NoPadding');
      const spec: crypto.GcmParamsSpec = {
        algName: 'GcmParamsSpec',
        iv: { data: header.slice(MAGIC.length + SALT_BYTES) },
        aad: { data: header },
        authTag: { data: tag ?? new Uint8Array(TAG_BYTES) },
      };
      const key = await crypto.createSymKeyGenerator('AES256').convertKey(material);
      await gcm.init(tag === undefined ? crypto.CryptoMode.ENCRYPT_MODE : crypto.CryptoMode.DECRYPT_MODE, key, spec);
      return gcm;
    } finally { material.data.fill(0); }
  } catch (error) {
    throw error as Error;
  }
}

export async function sealRecoveryFile(path: string, passphrase: string,
  contents: (emit: ChunkSink) => Promise<void>): Promise<void> {
  if (passphrase.length === 0) throw new LocalRecoveryFileError('rejected');
  const header = new Uint8Array(MAGIC.length + SALT_BYTES + IV_BYTES);
  header.set(recoveryUtf8(MAGIC));
  try {
    header.set((await crypto.createRandom().generateRandom(SALT_BYTES + IV_BYTES)).data, MAGIC.length);
    const gcm = await cipher(passphrase, header);
    await recoveryOutput(path, async (emit): Promise<void> => {
      await emit(header);
      let total = header.length + TAG_BYTES;
      await contents(async (bytes): Promise<void> => {
        total += bytes.length;
        if (total > LOCAL_RECOVERY_MAX_BYTES) throw new LocalRecoveryFileError('tooLarge');
        for (let offset = 0; offset < bytes.length; offset += CHUNK_BYTES) {
          const chunk = bytes.slice(offset, offset + CHUNK_BYTES);
          const result = await gcm.update({ data: chunk });
          if (result !== null) await emit(result.data);
        }
      });
      await emit((await gcm.doFinal(null)).data);
    });
  } catch (error) {
    throw error as Error;
  }
}

/** Decryption writes only into private quarantine. No caller can read it until the tag verifies. */
async function unlinkQuietly(path: string): Promise<void> {
  try {
    await fileIo.unlink(path);
  } catch (error) {
    // Cleanup is best-effort after an unauthenticated or failed write.
    void error;
  }
}

async function assertSafeRegularRecoveryPath(path: string): Promise<void> {
  const linkInfo = await fileIo.lstat(path);
  if (linkInfo.isSymbolicLink() || (typeof linkInfo.isFile === 'function' && !linkInfo.isFile())) {
    throw new LocalRecoveryFileError('rejected');
  }
}

async function recoveryWithRegularSource<T>(path: string, work: (source: fileIo.File, size: number) => Promise<T>): Promise<T> {
  await assertSafeRegularRecoveryPath(path);
  return recoveryWithFile(path, fileIo.OpenMode.READ_ONLY, async (source): Promise<T> => {
    const info = await fileIo.stat(source.fd);
    if (typeof info.isFile === 'function' && !info.isFile()) {
      throw new LocalRecoveryFileError('rejected');
    }
    return work(source, info.size);
  });
}

async function withCheckedRegularRecoverySource<T>(path: string, minSize: number,
  work: (source: fileIo.File, size: number) => Promise<T>): Promise<T> {
  return recoveryWithRegularSource(path, async (source, size): Promise<T> => {
    if (!Number.isSafeInteger(size) || size <= minSize || size > LOCAL_RECOVERY_MAX_BYTES) {
      throw new LocalRecoveryFileError(size > LOCAL_RECOVERY_MAX_BYTES ? 'tooLarge' : 'rejected');
    }
    return work(source, size);
  });
}

export async function openRecoveryFile(path: string, plaintext: string, passphrase: string,
  current: () => boolean): Promise<void> {
  if (passphrase.length === 0) throw new LocalRecoveryFileError('rejected');
  const headerBytes = MAGIC.length + SALT_BYTES + IV_BYTES;
  await withCheckedRegularRecoverySource(path, headerBytes + TAG_BYTES, async (source, size): Promise<void> => {
    const header = await recoveryRead(source.fd, headerBytes);
    if (classifyRecoveryFileHeaderBytes(header) !== 'encrypted') throw new LocalRecoveryFileError('rejected');
    await fileIo.lseek(source.fd, -TAG_BYTES, fileIo.WhenceType.SEEK_END);
    const tag = await recoveryRead(source.fd, TAG_BYTES);
    await fileIo.lseek(source.fd, headerBytes, fileIo.WhenceType.SEEK_SET);
    const gcm = await cipher(passphrase, header, tag);
    try {
      await recoveryOutput(plaintext, async (emit): Promise<void> => {
        await recoveryCopyBytes(source.fd, size - headerBytes - TAG_BYTES, async (bytes): Promise<void> => {
          const result = await gcm.update({ data: bytes });
          if (result !== null) await emit(result.data);
        }, current);
        let final: crypto.DataBlob | null;
        try { final = await gcm.doFinal(null); }
        catch (_) { throw new LocalRecoveryFileError('rejected'); }
        if (final !== null) await emit(final.data);
      });
    } catch (error) {
      await unlinkQuietly(plaintext);
      throw error as Error;
    }
  });
}

export async function detectRecoveryFileFormat(path: string): Promise<LocalRecoveryFileFormat> {
  return recoveryWithRegularSource(path, async (file, size): Promise<LocalRecoveryFileFormat> => {
    if (!Number.isSafeInteger(size) || size < MAGIC.length) return 'invalid';
    const raw = await recoveryRead(file.fd, Math.min(size, PLAIN_MAGIC.length));
    return classifyRecoveryFileHeaderBytes(raw);
  });
}

export async function sealPlainRecoveryFile(path: string,
  contents: (emit: ChunkSink) => Promise<void>): Promise<void> {
  try {
    const header = recoveryUtf8(PLAIN_MAGIC);
    const md = crypto.createMd('SHA256');
    await md.update({ data: header });
    await recoveryOutput(path, async (emit): Promise<void> => {
      await emit(header);
      let total = header.length + PLAIN_DIGEST_BYTES;
      await contents(async (bytes): Promise<void> => {
        total += bytes.length;
        if (total > LOCAL_RECOVERY_MAX_BYTES) throw new LocalRecoveryFileError('tooLarge');
        for (let offset = 0; offset < bytes.length; offset += CHUNK_BYTES) {
          const chunk = bytes.slice(offset, offset + CHUNK_BYTES);
          await md.update({ data: chunk });
          await emit(chunk);
        }
      });
      await emit((await md.digest()).data);
    });
  } catch (error) {
    throw error as Error;
  }
}

export async function openPlainRecoveryFile(path: string, plaintext: string,
  current: () => boolean): Promise<void> {
  const headerBytes = PLAIN_MAGIC.length;
  await withCheckedRegularRecoverySource(path, headerBytes + PLAIN_DIGEST_BYTES, async (source, size): Promise<void> => {
    const header = await recoveryRead(source.fd, headerBytes);
    if (classifyRecoveryFileHeaderBytes(header) !== 'plain') throw new LocalRecoveryFileError('rejected');
    await fileIo.lseek(source.fd, -PLAIN_DIGEST_BYTES, fileIo.WhenceType.SEEK_END);
    const expectedDigest = await recoveryRead(source.fd, PLAIN_DIGEST_BYTES);
    await fileIo.lseek(source.fd, headerBytes, fileIo.WhenceType.SEEK_SET);
    const md = crypto.createMd('SHA256');
    await md.update({ data: header });
    try {
      await recoveryOutput(plaintext, async (emit): Promise<void> => {
        await recoveryCopyBytes(source.fd, size - headerBytes - PLAIN_DIGEST_BYTES, async (bytes): Promise<void> => {
          await md.update({ data: bytes });
          await emit(bytes);
        }, current);
      });
      const actualDigest = (await md.digest()).data;
      if (actualDigest.length !== expectedDigest.length) throw new LocalRecoveryFileError('rejected');
      for (let index = 0; index < actualDigest.length; index++) {
        if (actualDigest[index] !== expectedDigest[index]) throw new LocalRecoveryFileError('rejected');
      }
    } catch (error) {
      await unlinkQuietly(plaintext);
      throw error as Error;
    }
  });
}

export async function compressToZip(sourcePath: string, zipPath: string): Promise<void> {
  try {
    await zlib.compressFile(sourcePath, zipPath, {
      level: zlib.CompressLevel.COMPRESS_LEVEL_BEST_COMPRESSION,
    });
  } catch (error) {
    throw error as Error;
  }
}

export async function zipOriginalSize(zipPath: string): Promise<number> {
  try {
    return await zlib.getOriginalSize(zipPath);
  } catch (error) {
    throw error as Error;
  }
}

export async function decompressFromZip(zipPath: string, targetDir: string): Promise<void> {
  try {
    await zlib.decompressFile(zipPath, targetDir);
  } catch (error) {
    throw error as Error;
  }
}

export async function selectRecoveryDocument(context: common.UIAbilityContext, save: boolean):
  Promise<string | undefined> {
  if (readerVmJourneyDocumentsEnabled()) {
    return readerVmJourneyRecoveryDocument(context.cacheDir, save);
  }
  if (typeof canIUse === 'function' && !canIUse('SystemCapability.FileManagement.UserFileService')) {
    return undefined;
  }
  const activity = ReaderDocumentPickerActivity.begin();
  try {
    const document = new picker.DocumentViewPicker(context);
    if (save) {
      const options = new picker.DocumentSaveOptions();
      options.newFileNames = [`Reader-${new Date().toISOString().slice(0, 10)}.readerbackup`];
      options.fileSuffixChoices = [FILTER];
      return (await document.save(options))[0];
    }
    const options = new picker.DocumentSelectOptions();
    options.maxSelectNumber = 1;
    options.fileSuffixFilters = [FILTER];
    return (await document.select(options))[0];
  } finally { activity.finish(); }
}
