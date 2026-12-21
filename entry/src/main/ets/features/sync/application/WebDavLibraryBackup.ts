import fileIo from '@ohos.file.fs';
import url from '@ohos.url';
import type { JsonObject } from '@reader/core-harmony';
import { safeDecodePathname } from './SyncOperationProjection';
import {
  isWebDavStorageLimitStatus,
  isWebDavTlsError,
  type WebDavBookArchiveRef,
  type WebDavBookVerificationMode,
  type WebDavMetaDocument,
} from './SyncWebDavCodec';
import { isWebDavBackupFileName, WEBDAV_BACKUP_NAME_TIME_PATTERN } from './WebDavAutoBackupPolicy';
import type { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import {
  compressToZip, decompressFromZip, LOCAL_RECOVERY_MAX_BYTES, openRecoveryFile, recoveryDigest, recoveryOutput,
  recoveryRead, recoveryReserve, recoveryText, recoveryUtf8, recoveryVisitFile, recoveryWithFile, sealRecoveryFile,
  zipOriginalSize,
} from '../../../platform/backup/LocalRecoveryFile';
import { HttpExecuteHost, type HttpBytesResponse } from '../../../platform/network/HttpExecuteHost';

export const WEBDAV_META_ARCHIVE_MAX_BYTES = 1 * 1024 * 1024;
export const WEBDAV_BOOK_CHUNK_BYTES = 1 * 1024 * 1024;

const BOOK_MANIFEST_FORMAT = 'reader.webdav.book';
const BOOK_PART_FILE_PATTERN = /^part-\d{3}\.bin$/;
const SHA256 = /^[0-9a-f]{64}$/;
const MAX_BOOK_MANIFEST_BYTES = 512 * 1024;
const MAX_LIST_BYTES = 2 * 1024 * 1024;
const MAX_META_JSON_BYTES = 20 * 1024 * 1024;
const BACKUPS_DIR = 'backups';
const BOOKS_DIR = 'books';
const WEBDAV_ORPHAN_VERSION_TTL_MS = 24 * 60 * 60 * 1000;
const WEBDAV_ORPHAN_SWEEP_LIMIT = 3;
const WEBDAV_ORPHAN_SWEEP_THROTTLE_MS = 60 * 60 * 1000;
const WEBDAV_ORPHAN_SWEEP_CACHE_LIMIT = 256;
const WEBDAV_CLEANUP_TIMEOUT_MS = 5_000;
const SKIP_COMPRESSION_FORMATS = new Set(['epub', 'mobi', 'azw', 'azw3', 'cbz', 'zip']);

export type WebDavLibraryBackupFailure = 'authentication' | 'readOnly' | 'missing' | 'corrupt' |
  'conflict' | 'unconfirmed' | 'cleanupFailed' | 'failed' | 'tooLarge' |
  'insufficientStorage' | 'passphraseError' | 'tlsError';

export interface WebDavArchiveMetaProbe {
  status: 'ok' | 'missing' | 'unreadable';
  fileName: string;
  etag?: string;
  libraryId?: string;
  writerInstanceId?: string;
  backupKind?: 'auto' | 'manual';
  packageSha256?: string;
  includeOriginals?: boolean;
  includedBooks?: string[];
  originalArchives?: WebDavBookArchiveRef[];
  version?: number;
  createdAt?: number;
}

export interface WebDavPublishBookOptions {
  verifyContent?: boolean;
}

export class WebDavLibraryBackupError extends Error {
  readonly reason: WebDavLibraryBackupFailure;

  constructor(reason: WebDavLibraryBackupFailure, message?: string) { super(message ?? reason); this.reason = reason; }
}

export interface WebDavBackupEndpoint {
  url: string;
  directory: string;
  allowInsecureTls?: boolean;
}

export interface WebDavLibraryIdentity {
  libraryId?: string;
  writerInstanceId?: string;
}

export interface WebDavLibraryPublicationMetadata extends WebDavLibraryIdentity {
  createdAt: number;
}

export interface WebDavArchiveRow {
  fileName: string;
  canDelete: boolean;
}

export interface WebDavBookChunkEntry {
  index: number;
  sha256: string;
  bytes: number;
}

export interface WebDavBookChunkManifest {
  format: string;
  version: number;
  bookSha256: string;
  sourceFormat: string;
  originalBytes: number;
  compressed: boolean;
  encryptedSha256: string;
  encryptedBytes: number;
  chunkBytes: number;
  chunks: WebDavBookChunkEntry[];
  passphraseSeal?: string;
}

const MAX_PASSPHRASE_SEAL_BYTES = 4096;

function encodeSealHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte: number): string => byte.toString(16).padStart(2, '0')).join('');
}

function decodeSealHex(raw: string): Uint8Array | undefined {
  if (raw.length === 0 || raw.length > MAX_PASSPHRASE_SEAL_BYTES * 2 || raw.length % 2 !== 0 ||
    !/^[0-9a-f]+$/i.test(raw)) {
    return undefined;
  }
  const out = new Uint8Array(raw.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Number.parseInt(raw.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

interface RemoteObject {
  bytes: Uint8Array;
  etag?: string;
}

interface ListingEntry { name: string; createdAt: number; lastModified: number; }

function object(value: unknown): JsonObject {
  if (value === undefined || value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new WebDavLibraryBackupError('failed');
  }
  return value as JsonObject;
}

function checkedUrl(value: string, base?: string): url.URL {
  try { return url.URL.parseURL(value, base); }
  catch (_) { throw new WebDavLibraryBackupError('failed'); }
}

function admittedTimestamp(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function admittedIdentity(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(value);
}

function strongEtag(headersInput: JsonObject): string | undefined {
  const values = Object.keys(headersInput).filter((name: string): boolean => name.toLowerCase() === 'etag');
  if (values.length !== 1) return undefined;
  const candidate = headersInput[values[0]];
  return typeof candidate === 'string' && /^"[\x21\x23-\x7e]{1,512}"$/.test(candidate) ? candidate : undefined;
}

function sameBytes(received: Uint8Array, expected: Uint8Array): boolean {
  if (received.length !== expected.length) return false;
  for (let index = 0; index < received.length; index++) {
    if (received[index] !== expected[index]) return false;
  }
  return true;
}

function partFileName(index: number): string {
  return `part-${index.toString().padStart(3, '0')}.bin`;
}

function padDigits(value: number, width: number = 2): string {
  return value.toString().padStart(width, '0');
}

function formatBackupFileName(createdAt: number, includeMilliseconds: boolean): string {
  const d = new Date(createdAt);
  const base = `reader-backup-${d.getUTCFullYear()}-${padDigits(d.getUTCMonth() + 1)}-${padDigits(d.getUTCDate())}_` +
    `${padDigits(d.getUTCHours())}-${padDigits(d.getUTCMinutes())}-${padDigits(d.getUTCSeconds())}`;
  return includeMilliseconds ? `${base}_${padDigits(d.getUTCMilliseconds(), 3)}Z.zip` : `${base}Z.zip`;
}

function parseLastModified(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value;
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return 0;
}

function parseBackupFileTimestamp(name: string): number | undefined {
  const match = WEBDAV_BACKUP_NAME_TIME_PATTERN.exec(name);
  if (match === null) return undefined;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  const ms = match[7] !== undefined ? Number(match[7]) : 0;
  const isUtc = match[8] === 'Z';
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59 || ms > 999) {
    return undefined;
  }
  const date = isUtc
    ? new Date(Date.UTC(year, month - 1, day, hour, minute, second, ms))
    : new Date(year, month - 1, day, hour, minute, second, ms);
  const valid = isUtc
    ? date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day &&
      date.getUTCHours() === hour && date.getUTCMinutes() === minute && date.getUTCSeconds() === second
    : date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day &&
      date.getHours() === hour && date.getMinutes() === minute && date.getSeconds() === second;
  if (!valid) {
    return undefined;
  }
  const ts = date.getTime();
  return admittedTimestamp(ts) ? ts : undefined;
}

function isLocalRecoveryAuthTagError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const candidate = error as { name?: unknown; authTagFailed?: unknown };
  return candidate.name === 'LocalRecoveryFileError' && candidate.authTagFailed === true;
}

/**
 * Split compressed WebDAV backup transport:
 * - Library metadata + settings + local-book index -> single compressed archive `<= 1 MB` under `backups/`
 * - Optional local original books -> independently compressed & encrypted `1 MB` binary chunks under `books/<sha256>/`
 * Works across strict RFC WebDAV, Jianguoyun, and FnOS via content-addressed object names and readback SHA-256 verification.
 */
export class WebDavLibraryBackup {
  private readonly runtime: ReaderRuntimeOwner;
  private readonly baseUrl: string;
  private readonly directory: string;
  private readonly collection: string;
  private readonly allowInsecureTls: boolean;
  private readonly authorization: string | undefined;
  private readonly assertCurrent: () => Promise<void>;
  private readonly isCancelled: () => boolean;
  private readonly assertProviderCurrent: (() => Promise<void>) | undefined;
  private readonly lastOrphanSweepAt: Map<string, number>;

  constructor(runtime: ReaderRuntimeOwner, config: WebDavBackupEndpoint, authorization: string | undefined,
    assertCurrent: () => Promise<void>, isCancelled: () => boolean = (): boolean => false,
    assertProviderCurrent?: () => Promise<void>,
    orphanSweepState?: Map<string, number>) {
    const base = checkedUrl(config.url);
    if (base.protocol !== 'https:' || base.hostname.length === 0 || base.username.length > 0 ||
      base.password.length > 0 || base.search.length > 0 || base.hash.length > 0 ||
      !config.directory.startsWith('/') || config.directory.includes('..') ||
      /[\\?#\u0000-\u001f\u007f]|%(?:25|2e|2f|5c)/i.test(config.directory)) {
      throw new WebDavLibraryBackupError('failed');
    }
    this.runtime = runtime;
    this.baseUrl = base.toString().replace(/\/+$/, '');
    this.directory = config.directory === '/' ? '/' : config.directory.replace(/\/+$/, '');
    this.collection = `${this.baseUrl}${this.directory === '/' ? '' : this.directory}`;
    this.allowInsecureTls = config.allowInsecureTls === true;
    this.authorization = authorization;
    this.assertCurrent = assertCurrent;
    this.isCancelled = isCancelled;
    this.assertProviderCurrent = assertProviderCurrent;
    this.lastOrphanSweepAt = orphanSweepState ?? new Map<string, number>();
  }

  /** Upload the single compressed library-metadata zip (`<= 1 MB`) to `backups/`. */
  async publishMetadataZip(zipPath: string, zipSha256: string, zipBytes: number,
    metadata: WebDavLibraryPublicationMetadata): Promise<string> {
    if (!SHA256.test(zipSha256) || !Number.isSafeInteger(zipBytes) || zipBytes <= 0) {
      throw new WebDavLibraryBackupError('corrupt');
    }
    if (zipBytes > WEBDAV_META_ARCHIVE_MAX_BYTES) {
      throw new WebDavLibraryBackupError('tooLarge');
    }
    if (!admittedTimestamp(metadata.createdAt) ||
      (metadata.libraryId !== undefined && !admittedIdentity(metadata.libraryId)) ||
      (metadata.writerInstanceId !== undefined && !admittedIdentity(metadata.writerInstanceId))) {
      throw new WebDavLibraryBackupError('corrupt');
    }
    await this.assertCurrent();
    const payload = await this.readBoundedFile(zipPath, zipBytes, zipSha256);
    await this.ensureDirectory(BACKUPS_DIR);
    for (let offset = -1; offset < 10; offset += 1) {
      const name = formatBackupFileName(metadata.createdAt + Math.max(0, offset), offset >= 0);
      const path = `${BACKUPS_DIR}/${name}`;
      try {
        await this.publishBinaryImmutable(path, payload, zipSha256, WEBDAV_META_ARCHIVE_MAX_BYTES);
        return name;
      } catch (error) {
        if (!(error instanceof WebDavLibraryBackupError) || error.reason !== 'conflict') throw error;
      }
    }
    throw new WebDavLibraryBackupError('conflict');
  }

  /** Compress, encrypt, and upload one local original book in 1 MB binary chunks, deduplicating by SHA-256. */
  async publishBookArchive(bookSha256: string, sourceFormat: string, originalPath: string, originalBytes: number,
    backupPassword: string, workDir: string,
    onVerification?: (mode: WebDavBookVerificationMode) => void,
    options?: WebDavPublishBookOptions): Promise<string> {
    if (!SHA256.test(bookSha256) || !Number.isSafeInteger(originalBytes) || originalBytes <= 0 ||
      originalBytes > LOCAL_RECOVERY_MAX_BYTES) {
      throw new WebDavLibraryBackupError('corrupt');
    }
    await this.assertCurrent();
    const bookDirRel = `${BOOKS_DIR}/${bookSha256}`;
    const versions = `${bookDirRel}/versions`;
    await this.ensureDirectory(versions);
    const listing = await this.listResponse(this.subCollectionPath(versions));
    if (listing['status'] !== 207) throw new WebDavLibraryBackupError('failed');
    const base = checkedUrl(`${this.collection}/${versions}/`);
    const versionResources = await this.parseListing(listing);
    await this.sweepOrphanBookVersions(bookSha256, versionResources);
    const corruptVersions: string[] = [];
    let verifiedGoodId: string | undefined;
    for (const resource of versionResources) {
      const tail = this.relativeEntryTail(base, object(resource)['href']);
      if (tail === undefined) continue;
      const match = /^([a-f0-9]{64})\.json$/.exec(tail);
      if (!match) continue;
      const existing = await this.tryReadBookManifest(bookSha256, originalBytes, match[1]);
      if (!existing || !await this.matchesBookPassword(existing, backupPassword, workDir)) continue;
      const complete = await this.hasCompleteBookChunks(`${versions}/${match[1]}`, existing, false);
      if (complete) {
        if (options?.verifyContent === true) {
          if (!await this.verifyRemoteBookChunks(existing, workDir)) {
            corruptVersions.push(match[1]);
            continue;
          }
          if (verifiedGoodId === undefined) {
            verifiedGoodId = match[1];
          }
          continue;
        }
        onVerification?.('metadataReused');
        return match[1];
      }
    }
    if (verifiedGoodId !== undefined) {
      if (corruptVersions.length > 0) {
        await this.cleanupCorruptBookVersions(versions, corruptVersions, verifiedGoodId);
      }
      onVerification?.('contentVerified');
      return verifiedGoodId;
    }

    const verifiedSha = await recoveryVisitFile(originalPath, async (): Promise<void> => {},
      (): boolean => !this.isCancelled(), originalBytes);
    if (verifiedSha !== bookSha256) {
      throw new WebDavLibraryBackupError('corrupt');
    }

    const zipPath = `${workDir}/book-${bookSha256.slice(0, 12)}.zip`;
    const encPath = `${workDir}/book-${bookSha256.slice(0, 12)}.enc`;
    const sealPath = `${workDir}/book-${bookSha256.slice(0, 12)}.seal`;
    let sourceForEncryption = originalPath;
    let payloadBytes = originalBytes;
    let compressed = false;

    try {
      if (!SKIP_COMPRESSION_FORMATS.has(sourceFormat.toLowerCase())) {
        await compressToZip(originalPath, zipPath);
        const zipSize = (await fileIo.stat(zipPath)).size;
        if (zipSize > 0 && zipSize < originalBytes) {
          sourceForEncryption = zipPath;
          payloadBytes = zipSize;
          compressed = true;
        }
      }
      await sealRecoveryFile(encPath, backupPassword, async (emit): Promise<void> => {
        await recoveryVisitFile(sourceForEncryption, emit, (): boolean => !this.isCancelled(), payloadBytes);
      });
      const encryptedBytes = (await fileIo.stat(encPath)).size;
      const encryptedSha256 = await recoveryVisitFile(encPath, async (): Promise<void> => {},
        (): boolean => !this.isCancelled(), encryptedBytes);

      await sealRecoveryFile(sealPath, backupPassword, async (emit): Promise<void> => {
        await emit(recoveryUtf8(`${bookSha256}:${encryptedSha256}`));
      });
      const passphraseSeal = encodeSealHex(await this.readSealBytes(sealPath));

      const versionDir = `${versions}/${encryptedSha256}`;
      await this.ensureDirectory(versionDir);
      const chunks: WebDavBookChunkEntry[] = [];
      const uploadedParts: string[] = [];
      let manifestPutAttempted = false;
      try {
        await recoveryWithFile(encPath, fileIo.OpenMode.READ_ONLY, async (file): Promise<void> => {
          let remaining = encryptedBytes;
          let index = 0;
          while (remaining > 0) {
            if (this.isCancelled()) throw new WebDavLibraryBackupError('failed');
            const length = Math.min(WEBDAV_BOOK_CHUNK_BYTES, remaining);
            const chunk = await recoveryRead(file.fd, length);
            const chunkSha = await recoveryDigest(chunk);
            const partPath = `${versionDir}/${partFileName(index)}`;
            const uploaded = await this.publishBinaryImmutable(partPath, chunk, chunkSha,
              WEBDAV_BOOK_CHUNK_BYTES);
            if (uploaded) uploadedParts.push(partPath);
            chunks.push({ index, sha256: chunkSha, bytes: length });
            remaining -= length;
            index += 1;
          }
        });

        const manifest: WebDavBookChunkManifest = {
          format: BOOK_MANIFEST_FORMAT,
          version: 4,
          bookSha256,
          sourceFormat,
          originalBytes,
          compressed,
          encryptedSha256,
          encryptedBytes,
          chunkBytes: WEBDAV_BOOK_CHUNK_BYTES,
          chunks,
          passphraseSeal,
        };
        const manifestBytes = recoveryUtf8(JSON.stringify(manifest));
        const manifestSha = await recoveryDigest(manifestBytes);
        manifestPutAttempted = true;
        await this.publishBinaryImmutable(`${versions}/${encryptedSha256}.json`, manifestBytes, manifestSha, MAX_BOOK_MANIFEST_BYTES);
        if (corruptVersions.length > 0) {
          await this.cleanupCorruptBookVersions(versions, corruptVersions, encryptedSha256);
        }
        onVerification?.('contentVerified');
        return encryptedSha256;
      } catch (error) {
        if (!manifestPutAttempted && uploadedParts.length > 0) {
          await this.cleanupFailedBookParts(versionDir, uploadedParts);
        }
        throw error;
      }
    } finally {
      await this.unlinkQuietly(zipPath);
      await this.unlinkQuietly(encPath);
      await this.unlinkQuietly(sealPath);
    }
  }

  private async verifyRemoteBookChunks(manifest: WebDavBookChunkManifest, workDir: string): Promise<boolean> {
    const directory = manifest.version === 4 ? `${BOOKS_DIR}/${manifest.bookSha256}/versions/${manifest.encryptedSha256}` :
      `${BOOKS_DIR}/${manifest.bookSha256}`;
    const probePath = `${workDir}/verify-${manifest.bookSha256.slice(0, 12)}.enc`;
    try {
      await recoveryReserve(workDir, manifest.encryptedBytes);
      await recoveryOutput(probePath, async (emit): Promise<void> => {
        for (const chunk of manifest.chunks) {
          if (this.isCancelled()) throw new WebDavLibraryBackupError('failed');
          const remote = await this.getBinary(`${directory}/${partFileName(chunk.index)}`, WEBDAV_BOOK_CHUNK_BYTES);
          if (remote === undefined || remote.bytes.length !== chunk.bytes ||
            await recoveryDigest(remote.bytes) !== chunk.sha256) {
            throw new WebDavLibraryBackupError('corrupt');
          }
          await emit(remote.bytes);
        }
      });
      const combinedSha = await recoveryVisitFile(probePath, async (): Promise<void> => {},
        (): boolean => !this.isCancelled(), manifest.encryptedBytes);
      return combinedSha === manifest.encryptedSha256;
    } catch (error) {
      if (this.isCancelled()) throw error;
      if (error instanceof WebDavLibraryBackupError && error.reason === 'corrupt') {
        return false;
      }
      throw error;
    } finally {
      await this.unlinkQuietly(probePath);
    }
  }

  /** Verify remote manifest (and v4 chunk files) presence without downloading chunk bodies. */
  async hasBookArchive(bookSha256: string, encryptedSha256?: string): Promise<boolean> {
    if (!SHA256.test(bookSha256) || (encryptedSha256 !== undefined && !SHA256.test(encryptedSha256))) {
      return false;
    }
    if (encryptedSha256 === undefined) {
      const manifestRel = `${BOOKS_DIR}/${bookSha256}/manifest.json`;
      const head = await this.request({
        url: `${this.collection}/${manifestRel}`,
        method: 'HEAD',
      }, MAX_BOOK_MANIFEST_BYTES);
      if (head.status === 404) return false;
      if (head.status === 405 || head.status === 501) {
        if (await this.getBinary(manifestRel, MAX_BOOK_MANIFEST_BYTES) === undefined) return false;
      } else if (head.status !== 200) {
        throw new WebDavLibraryBackupError('failed');
      }
      return true;
    }
    let manifest: WebDavBookChunkManifest | undefined;
    try {
      manifest = await this.tryReadBookManifest(bookSha256, undefined, encryptedSha256);
    } catch (error) {
      if (error instanceof WebDavLibraryBackupError && error.reason === 'corrupt') return false;
      throw error;
    }
    if (manifest === undefined) return false;
    return this.hasCompleteBookChunks(`${BOOKS_DIR}/${bookSha256}/versions/${encryptedSha256}`, manifest, true);
  }

  private async hasCompleteBookChunks(
    versionRel: string,
    manifest: WebDavBookChunkManifest,
    throwOnUnexpectedStatus: boolean,
  ): Promise<boolean> {
    const chunkListing = await this.listResponse(this.subCollectionPath(versionRel));
    if (chunkListing['status'] === 404) return false;
    if (chunkListing['status'] !== 207) {
      if (throwOnUnexpectedStatus) throw new WebDavLibraryBackupError('failed');
      return false;
    }
    const chunkEntries = new Map<string, number | undefined>();
    const chunkBase = checkedUrl(`${this.collection}/${versionRel}/`);
    for (const item of await this.parseListing(chunkListing)) {
      const entryObj = object(item);
      const partName = this.relativeEntryTail(chunkBase, entryObj['href']);
      if (partName === undefined || partName.length === 0 || partName.includes('/')) continue;
      const len = entryObj['contentLength'];
      chunkEntries.set(partName, typeof len === 'number' && Number.isSafeInteger(len) && len >= 0 ? len : undefined);
    }
    for (const chunk of manifest.chunks) {
      const name = partFileName(chunk.index);
      if (!chunkEntries.has(name)) return false;
      let remoteSize = chunkEntries.get(name);
      if (remoteSize === undefined) {
        const head = await this.request({
          url: `${this.collection}/${versionRel}/${name}`,
          method: 'HEAD',
        }, MAX_BOOK_MANIFEST_BYTES);
        if (head.status !== 200) return false;
        const contentLengthKey = Object.keys(head.headers)
          .find((key: string): boolean => key.toLowerCase() === 'content-length');
        const rawLen = contentLengthKey === undefined ? undefined : head.headers[contentLengthKey];
        if (typeof rawLen === 'string' && /^\d+$/.test(rawLen.trim())) {
          remoteSize = Number(rawLen.trim());
        }
      }
      if (remoteSize !== chunk.bytes) return false;
    }
    return true;
  }

  private async decryptBook(manifest: WebDavBookChunkManifest, encrypted: string, plain: string,
    backupPassword: string): Promise<void> {
    const directory = manifest.version === 4 ? `${BOOKS_DIR}/${manifest.bookSha256}/versions/${manifest.encryptedSha256}` :
      `${BOOKS_DIR}/${manifest.bookSha256}`;
    await recoveryOutput(encrypted, async (emit): Promise<void> => {
      for (const chunk of manifest.chunks) {
        const remote = await this.getBinary(`${directory}/${partFileName(chunk.index)}`, WEBDAV_BOOK_CHUNK_BYTES);
        if (remote === undefined || remote.bytes.length !== chunk.bytes ||
          await recoveryDigest(remote.bytes) !== chunk.sha256) throw new WebDavLibraryBackupError('corrupt');
        await emit(remote.bytes);
      }
    });
    if (await recoveryVisitFile(encrypted, async (): Promise<void> => {}, (): boolean => !this.isCancelled(),
      manifest.encryptedBytes) !== manifest.encryptedSha256) throw new WebDavLibraryBackupError('corrupt');
    try {
      await openRecoveryFile(encrypted, plain, backupPassword, (): boolean => !this.isCancelled());
    } catch (error) {
      if (isLocalRecoveryAuthTagError(error)) throw new WebDavLibraryBackupError('passphraseError');
      throw error;
    }
  }

  private async readSealBytes(path: string): Promise<Uint8Array> {
    const size = (await fileIo.stat(path)).size;
    if (!Number.isSafeInteger(size) || size <= 0 || size > MAX_PASSPHRASE_SEAL_BYTES) {
      throw new WebDavLibraryBackupError('corrupt');
    }
    return recoveryWithFile(path, fileIo.OpenMode.READ_ONLY,
      (file: fileIo.File): Promise<Uint8Array> => recoveryRead(file.fd, size));
  }

  private async matchesBookPassword(manifest: WebDavBookChunkManifest, backupPassword: string, workDir: string): Promise<boolean> {
    if (manifest.passphraseSeal !== undefined) {
      const sealedBytes = decodeSealHex(manifest.passphraseSeal);
      if (sealedBytes === undefined) return false;
      const sealEncPath = `${workDir}/seal-${manifest.bookSha256.slice(0, 12)}.enc`;
      const sealDecPath = `${workDir}/seal-${manifest.bookSha256.slice(0, 12)}.dec`;
      try {
        await recoveryOutput(sealEncPath, async (emit): Promise<void> => { await emit(sealedBytes); });
        await openRecoveryFile(sealEncPath, sealDecPath, backupPassword, (): boolean => !this.isCancelled());
        const plainBytes = await this.readSealBytes(sealDecPath);
        return recoveryText(plainBytes) === `${manifest.bookSha256}:${manifest.encryptedSha256}`;
      } catch (_) {
        if (this.isCancelled()) throw new WebDavLibraryBackupError('failed');
        return false;
      } finally {
        await this.unlinkQuietly(sealEncPath);
        await this.unlinkQuietly(sealDecPath);
      }
    }
    const path = `${workDir}/probe-${manifest.bookSha256.slice(0, 12)}`;
    try {
      await this.decryptBook(manifest, path + '.enc', path + '.dec', backupPassword);
      return true;
    } catch (_) {
      if (this.isCancelled()) throw new WebDavLibraryBackupError('failed');
      return false;
    } finally {
      await this.unlinkQuietly(path + '.enc');
      await this.unlinkQuietly(path + '.dec');
    }
  }

  /** List available compressed metadata backups under `backups/`. */
  async listArchives(): Promise<WebDavArchiveRow[]> {
    const relDir = `${this.subCollectionPath(BACKUPS_DIR)}`;
    const response = await this.listResponse(relDir);
    if (response['status'] === 404) {
      const rootCheck = await this.listResponse(this.directory);
      if (rootCheck['status'] === 404) throw new WebDavLibraryBackupError('missing');
      if (rootCheck['status'] !== 207) throw new WebDavLibraryBackupError('failed');
      return [];
    }
    if (response['status'] !== 207) throw new WebDavLibraryBackupError('failed');
    const resources = await this.parseListing(response);
    const entries = this.parseMetaListings(resources);
    entries.sort((a: ListingEntry, b: ListingEntry): number =>
      b.createdAt - a.createdAt || b.lastModified - a.lastModified || b.name.localeCompare(a.name, 'en'));
    return entries.map((entry: ListingEntry, index: number): WebDavArchiveRow =>
      ({ fileName: entry.name, canDelete: index > 0 }));
  }

  /** Read ownership and integrity header from a remote metadata archive without deleting anything. */
  async readArchiveMeta(fileName: string, workDir: string): Promise<WebDavArchiveMetaProbe> {
    if (!isWebDavBackupFileName(fileName)) return { status: 'unreadable', fileName };
    let remote: RemoteObject | undefined;
    try {
      remote = await this.getBinary(`${BACKUPS_DIR}/${fileName}`, WEBDAV_META_ARCHIVE_MAX_BYTES);
    } catch (error) {
      if (error instanceof WebDavLibraryBackupError && error.reason === 'corrupt') {
        return { status: 'unreadable', fileName };
      }
      throw error;
    }
    if (remote === undefined) return { status: 'missing', fileName };
    if (remote.bytes.length < 4 || remote.bytes.length > WEBDAV_META_ARCHIVE_MAX_BYTES ||
      remote.bytes[0] !== 0x50 || remote.bytes[1] !== 0x4b || remote.bytes[2] !== 0x03 || remote.bytes[3] !== 0x04) {
      return { status: 'unreadable', fileName };
    }
    const tag = fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
    const zipPath = `${workDir}/probe-${tag}.zip`;
    const unzipDir = `${workDir}/probe-${tag}`;
    try {
      await recoveryReserve(workDir, remote.bytes.length);
      await recoveryOutput(zipPath, async (emit): Promise<void> => {
        await emit(remote!.bytes);
      });
      const origSize = await zipOriginalSize(zipPath);
      if (!Number.isSafeInteger(origSize) || origSize <= 0 || origSize > MAX_META_JSON_BYTES) {
        return { status: 'unreadable', fileName };
      }
      await fileIo.mkdir(unzipDir, true);
      await decompressFromZip(zipPath, unzipDir);
      const files = await fileIo.listFile(unzipDir);
      const jsonName = files.find((name: string): boolean => name.endsWith('.json'));
      if (jsonName === undefined) return { status: 'unreadable', fileName };
      const meta = JSON.parse(await fileIo.readText(`${unzipDir}/${jsonName}`)) as WebDavMetaDocument;
      if (meta.format !== 'reader.webdav.meta' || (meta.version !== 3 && meta.version !== 4) ||
        typeof meta.content !== 'string' || typeof meta.packageSha256 !== 'string' ||
        !SHA256.test(meta.packageSha256) ||
        (meta.version === 4 && !Array.isArray(meta.originalArchives))) {
        return { status: 'unreadable', fileName };
      }
      let originalArchives: WebDavBookArchiveRef[] | undefined;
      if (meta.version === 4 && Array.isArray(meta.originalArchives)) {
        const seen = new Set<string>();
        const validated: WebDavBookArchiveRef[] = [];
        for (const ref of meta.originalArchives) {
          if (!ref || !SHA256.test(ref.bookSha256) || !SHA256.test(ref.encryptedSha256) || seen.has(ref.bookSha256)) {
            return { status: 'unreadable', fileName };
          }
          seen.add(ref.bookSha256);
          validated.push({ bookSha256: ref.bookSha256, encryptedSha256: ref.encryptedSha256 });
        }
        originalArchives = validated;
      }
      const includedBooks = Array.isArray(meta.includedBooks)
        ? meta.includedBooks.filter((id: unknown): id is string => typeof id === 'string' && SHA256.test(id))
        : undefined;
      return {
        status: 'ok',
        fileName,
        etag: remote.etag,
        libraryId: admittedIdentity(meta.libraryId) ? meta.libraryId : undefined,
        writerInstanceId: admittedIdentity(meta.writerInstanceId) ? meta.writerInstanceId : undefined,
        backupKind: meta.backupKind === 'auto' || meta.backupKind === 'manual' ? meta.backupKind : undefined,
        packageSha256: meta.packageSha256,
        includeOriginals: typeof meta.includeOriginals === 'boolean' ? meta.includeOriginals : undefined,
        includedBooks,
        originalArchives,
        version: meta.version,
        createdAt: admittedTimestamp(meta.createdAt) ? meta.createdAt : undefined,
      };
    } catch (_) {
      if (this.isCancelled()) throw new WebDavLibraryBackupError('failed');
      // Corrupt or unparseable archive headers are preserved and surfaced as unreadable rather than deleted.
      return { status: 'unreadable', fileName };
    } finally {
      await this.unlinkQuietly(zipPath);
      await this.unlinkDirEntriesQuietly(unzipDir);
      await this.rmdirQuietly(unzipDir);
    }
  }

  /** Download the selected (or latest) metadata zip (`<= 1 MB`) and verify its ZIP container signature. */
  async downloadLatest(destination: string, selectedFileName?: string): Promise<'downloaded' | 'empty'> {
    if (selectedFileName !== undefined && !isWebDavBackupFileName(selectedFileName)) {
      throw new WebDavLibraryBackupError('corrupt');
    }
    const archives = await this.listArchives();
    const target = selectedFileName === undefined ? archives[0] :
      archives.find((row: WebDavArchiveRow): boolean => row.fileName === selectedFileName);
    if (target === undefined) {
      if (selectedFileName !== undefined) throw new WebDavLibraryBackupError('missing');
      return 'empty';
    }
    const remote = await this.getBinary(`${BACKUPS_DIR}/${target.fileName}`, WEBDAV_META_ARCHIVE_MAX_BYTES);
    if (remote === undefined) throw new WebDavLibraryBackupError('missing');
    if (remote.bytes.length < 4 || remote.bytes.length > WEBDAV_META_ARCHIVE_MAX_BYTES ||
      remote.bytes[0] !== 0x50 || remote.bytes[1] !== 0x4b || remote.bytes[2] !== 0x03 || remote.bytes[3] !== 0x04) {
      throw new WebDavLibraryBackupError('corrupt');
    }
    await recoveryReserve(destination.slice(0, destination.lastIndexOf('/')), remote.bytes.length);
    await recoveryOutput(destination, async (emit): Promise<void> => {
      await emit(remote.bytes);
    });
    return 'downloaded';
  }

  /** Download, reassemble, decrypt, and optionally decompress a book from `books/<sha256>/`. */
  async downloadBookArchive(bookSha256: string, destinationPath: string, expectedOriginalBytes: number,
    backupPassword: string, workDir: string, version?: string): Promise<boolean> {
    if ((version !== undefined && !SHA256.test(version)) || !SHA256.test(bookSha256) || !Number.isSafeInteger(expectedOriginalBytes) || expectedOriginalBytes <= 0 ||
      expectedOriginalBytes > LOCAL_RECOVERY_MAX_BYTES) {
      return false;
    }
    const manifest = await this.tryReadBookManifest(bookSha256, expectedOriginalBytes, version);
    if (manifest === undefined) {
      if (version !== undefined) throw new WebDavLibraryBackupError('corrupt');
      return false;
    }

    const encPath = `${workDir}/dl-${bookSha256.slice(0, 12)}.enc`;
    const decPath = `${workDir}/dl-${bookSha256.slice(0, 12)}.dec`;
    const zipPath = `${workDir}/dl-${bookSha256.slice(0, 12)}.zip`;
    const unzipDir = `${workDir}/unzip-${bookSha256.slice(0, 12)}`;
    try {
      await recoveryReserve(workDir, manifest.encryptedBytes + expectedOriginalBytes);
      await this.decryptBook(manifest, encPath, decPath, backupPassword);

      let verifiedPath = decPath;
      if (manifest.compressed) {
        await fileIo.rename(decPath, zipPath);
        const origSize = await zipOriginalSize(zipPath);
        if (!Number.isSafeInteger(origSize) || origSize <= 0 || origSize !== expectedOriginalBytes) {
          throw new WebDavLibraryBackupError('corrupt');
        }
        await fileIo.mkdir(unzipDir, true);
        await decompressFromZip(zipPath, unzipDir);
        const extracted = await fileIo.listFile(unzipDir);
        if (extracted.length !== 1) throw new WebDavLibraryBackupError('corrupt');
        verifiedPath = `${unzipDir}/${extracted[0]}`;
      }
      if ((await fileIo.stat(verifiedPath)).size !== expectedOriginalBytes ||
        await recoveryVisitFile(verifiedPath, async (): Promise<void> => {}, (): boolean => !this.isCancelled(),
          expectedOriginalBytes) !== bookSha256) {
        throw new WebDavLibraryBackupError('corrupt');
      }
      await recoveryOutput(destinationPath, async (emit): Promise<void> => {
        await recoveryVisitFile(verifiedPath, emit, (): boolean => !this.isCancelled(), expectedOriginalBytes);
      });
      return true;
    } finally {
      await this.unlinkQuietly(encPath);
      await this.unlinkQuietly(decPath);
      await this.unlinkQuietly(zipPath);
      await this.rmdirQuietly(unzipDir);
    }
  }

  /** Delete an older metadata archive from `backups/` without touching shared `books/`.
   *  When `expectedEtag` is supplied (from `readArchiveMeta`), bind DELETE directly to that
   *  verified version with no second GET so a concurrent replacement triggers HTTP 412. */
  async deleteBackupArchive(fileName: string, expectedEtag?: string): Promise<void> {
    if (!isWebDavBackupFileName(fileName)) throw new WebDavLibraryBackupError('cleanupFailed');
    const archives = await this.listArchives();
    const target = archives.find((row: WebDavArchiveRow): boolean => row.fileName === fileName);
    if (target === undefined) throw new WebDavLibraryBackupError('missing');
    if (!target.canDelete) throw new WebDavLibraryBackupError('conflict');
    let matchEtag: string | undefined;
    if (expectedEtag !== undefined) {
      matchEtag = strongEtag({ etag: expectedEtag });
      if (matchEtag === undefined) throw new WebDavLibraryBackupError('conflict');
    } else {
      const current = await this.getBinary(`${BACKUPS_DIR}/${target.fileName}`, WEBDAV_META_ARCHIVE_MAX_BYTES);
      if (current === undefined) return;
      matchEtag = current.etag;
      if (matchEtag === undefined) throw new WebDavLibraryBackupError('conflict');
    }
    const headers: JsonObject = { 'If-Match': matchEtag };
    const deleted = await this.request({
      url: `${this.collection}/${BACKUPS_DIR}/${target.fileName}`,
      method: 'DELETE',
      headers,
    }, MAX_BOOK_MANIFEST_BYTES);
    if (deleted.status === 412) throw new WebDavLibraryBackupError('conflict');
    if (deleted.status === 405 || deleted.status === 501) throw new WebDavLibraryBackupError('readOnly');
    if (deleted.status !== 200 && deleted.status !== 204 && deleted.status !== 404) {
      throw new WebDavLibraryBackupError('cleanupFailed');
    }
    if (expectedEtag === undefined) {
      if (await this.getBinary(`${BACKUPS_DIR}/${target.fileName}`, WEBDAV_META_ARCHIVE_MAX_BYTES) !== undefined) {
        throw new WebDavLibraryBackupError('cleanupFailed');
      }
    }
  }

  private async tryReadBookManifest(bookSha256: string, expectedOriginalBytes?: number, version?: string): Promise<WebDavBookChunkManifest | undefined> {
    const file = version === undefined ? 'manifest.json' : `versions/${version}.json`;
    const remote = await this.getBinary(`${BOOKS_DIR}/${bookSha256}/${file}`, MAX_BOOK_MANIFEST_BYTES);
    if (remote === undefined) return undefined;
    try {
      const parsed = JSON.parse(recoveryText(remote.bytes)) as WebDavBookChunkManifest;
      const originalBytesValid = expectedOriginalBytes === undefined
        ? Number.isSafeInteger(parsed.originalBytes) && parsed.originalBytes > 0 && parsed.originalBytes <= LOCAL_RECOVERY_MAX_BYTES
        : parsed.originalBytes === expectedOriginalBytes;
      if (parsed.format !== BOOK_MANIFEST_FORMAT || parsed.version !== (version === undefined ? 3 : 4) ||
        (version !== undefined && parsed.encryptedSha256 !== version) ||
        parsed.bookSha256 !== bookSha256 || !originalBytesValid ||
        !SHA256.test(parsed.encryptedSha256) || !Number.isSafeInteger(parsed.encryptedBytes) || parsed.encryptedBytes <= 0 ||
        parsed.chunkBytes !== WEBDAV_BOOK_CHUNK_BYTES || !Array.isArray(parsed.chunks) ||
        parsed.chunks.length !== Math.ceil(parsed.encryptedBytes / WEBDAV_BOOK_CHUNK_BYTES) ||
        (parsed.passphraseSeal !== undefined && typeof parsed.passphraseSeal !== 'string')) {
        return undefined;
      }
      let sum = 0;
      for (let index = 0; index < parsed.chunks.length; index++) {
        const chunk = parsed.chunks[index];
        if (chunk.index !== index || !SHA256.test(chunk.sha256) ||
          !Number.isSafeInteger(chunk.bytes) || chunk.bytes <= 0 || chunk.bytes > WEBDAV_BOOK_CHUNK_BYTES) {
          return undefined;
        }
        sum += chunk.bytes;
      }
      return sum === parsed.encryptedBytes ? parsed : undefined;
    } catch (_) {
      return undefined;
    }
  }

  private async ensureDirectory(subDir?: string): Promise<void> {
    const targetSub = this.subCollectionPath(subDir);
    const probe = await this.listResponse(targetSub);
    if (probe['status'] === 207) return;
    if (probe['status'] !== 404) throw new WebDavLibraryBackupError('readOnly');
    const segments = targetSub.split('/').filter((segment: string): boolean => segment.length > 0);
    let currentDir = '';
    for (const segment of segments) {
      currentDir += `/${segment}`;
      const existing = await this.listResponse(currentDir);
      if (existing['status'] === 207) continue;
      if (existing['status'] !== 404) throw new WebDavLibraryBackupError('readOnly');
      const created = await this.request({ method: 'MKCOL', url: `${this.baseUrl}${currentDir}/` }, MAX_BOOK_MANIFEST_BYTES, undefined, true);
      if (![200, 201, 204, 405].includes(created.status)) {
        if (created.status === 409 || created.status === 403) throw new WebDavLibraryBackupError('missing');
        throw new WebDavLibraryBackupError('readOnly');
      }
    }
    const verify = await this.listResponse(targetSub);
    if (verify['status'] !== 207) {
      throw new WebDavLibraryBackupError(verify['status'] === 404 ? 'missing' : 'readOnly');
    }
  }

  private async cleanupFailedBookParts(versionDir: string, uploadedParts: ReadonlyArray<string>): Promise<void> {
    const deadline = Date.now() + WEBDAV_CLEANUP_TIMEOUT_MS;
    const isCleanupTimedOut = (): boolean => Date.now() >= deadline;
    try {
      await this.assertCleanupAuthorized();
      for (const partPath of uploadedParts) {
        if (isCleanupTimedOut()) return;
        await this.deletePathQuietly(partPath, deadline, isCleanupTimedOut);
      }
      if (!isCleanupTimedOut()) await this.deletePathQuietly(`${versionDir}/`, deadline, isCleanupTimedOut);
    } catch (_) {
      /* Cleanup is best-effort and must never mask the original upload error. */
    }
  }

  private async cleanupCorruptBookVersions(
    versions: string,
    corruptIds: ReadonlyArray<string>,
    excludeId: string,
  ): Promise<void> {
    const uniqueIds = Array.from(new Set(corruptIds)).filter((id: string): boolean => id !== excludeId);
    if (uniqueIds.length === 0) return;
    const deadline = Date.now() + WEBDAV_CLEANUP_TIMEOUT_MS;
    const isCleanupTimedOut = (): boolean => Date.now() >= deadline;
    await this.assertCleanupAuthorized();
    const failedManifests: string[] = [];
    for (const corruptId of uniqueIds) {
      const manifestPath = `${versions}/${corruptId}.json`;
      try {
        // Delete the manifest explicitly so subsequent PROPFINDs can never silently re-poison.
        await this.executeCleanupDelete(manifestPath, deadline, isCleanupTimedOut, true);
      } catch (error) {
        failedManifests.push(corruptId);
        console.warn(`[WebDavLibraryBackup] failed to delete corrupt manifest ${manifestPath}:`, error);
        continue;
      }
      const versionDir = `${versions}/${corruptId}`;
      try {
        if (!isCleanupTimedOut()) {
          const chunkListing = await this.listResponse(this.subCollectionPath(versionDir));
          if (chunkListing['status'] === 207) {
            const chunkBase = checkedUrl(`${this.collection}/${versionDir}/`);
            for (const item of await this.parseListing(chunkListing)) {
              if (isCleanupTimedOut()) break;
              const partName = this.relativeEntryTail(chunkBase, object(item)['href']);
              if (partName === undefined || !BOOK_PART_FILE_PATTERN.test(partName)) continue;
              await this.deletePathQuietly(`${versionDir}/${partName}`, deadline, isCleanupTimedOut);
            }
          }
        }
        if (!isCleanupTimedOut()) {
          await this.deletePathQuietly(`${versionDir}/`, deadline, isCleanupTimedOut);
        }
      } catch (error) {
        console.warn(`[WebDavLibraryBackup] best-effort cleanup of corrupt dir ${versionDir} failed:`, error);
      }
    }
    if (failedManifests.length > 0) {
      throw new WebDavLibraryBackupError(
        'cleanupFailed',
        `新完好版本已提交，但旧损坏清单删除失败（${failedManifests.join(', ')}），存在回毒风险需重试清理`,
      );
    }
  }

  private async assertCleanupAuthorized(): Promise<void> {
    if (this.assertProviderCurrent !== undefined) {
      await this.assertProviderCurrent();
      return;
    }
    if (this.isCancelled()) {
      throw new WebDavLibraryBackupError('failed');
    }
    await this.assertCurrent();
  }

  private async deletePathQuietly(
    relativePath: string,
    deadline?: number,
    isCleanupTimedOut?: () => boolean,
  ): Promise<void> {
    try {
      if (deadline !== undefined && isCleanupTimedOut !== undefined) {
        await this.executeCleanupDelete(relativePath, deadline, isCleanupTimedOut, false);
        return;
      }
      await this.request({
        url: `${this.collection}/${relativePath}`,
        method: 'DELETE',
      }, MAX_BOOK_MANIFEST_BYTES);
    } catch (error) {
      console.warn(`[WebDavLibraryBackup] best-effort DELETE failed for ${relativePath}:`, error);
    }
  }

  private async executeCleanupDelete(
    relativePath: string,
    deadline: number,
    isCleanupTimedOut: () => boolean,
    strict: boolean,
  ): Promise<void> {
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) {
      if (strict) throw new Error(`DELETE timeout before dispatch for ${relativePath}`);
      return;
    }
    await this.assertCleanupAuthorized();
    const postAuthRemainingMs = deadline - Date.now();
    if (postAuthRemainingMs <= 0 || isCleanupTimedOut()) {
      if (strict) throw new Error(`DELETE timeout after auth for ${relativePath}`);
      return;
    }
    const headers: JsonObject = {};
    if (this.authorization !== undefined) headers['Authorization'] = this.authorization;
    const outgoing: JsonObject = {
      url: `${this.collection}/${relativePath}`,
      method: 'DELETE',
      headers,
    };
    let timer: number | undefined;
    try {
      const request = HttpExecuteHost.instance.executeWebDav(
        this.baseUrl, outgoing, MAX_BOOK_MANIFEST_BYTES, isCleanupTimedOut, this.allowInsecureTls);
      if (!strict) {
        const timeout = new Promise<void>((resolve: () => void): void => {
          timer = setTimeout(resolve, postAuthRemainingMs) as unknown as number;
        });
        await Promise.race([request.catch((error: unknown): void => {
          console.warn(`[WebDavLibraryBackup] best-effort cleanup DELETE failed for ${relativePath}:`, error);
        }), timeout]);
        return;
      }
      const timeout = new Promise<never>((_resolve, reject: (reason: Error) => void): void => {
        timer = setTimeout((): void => reject(new Error(`DELETE timed out for ${relativePath}`)), postAuthRemainingMs) as unknown as number;
      });
      const response = await Promise.race([request, timeout]);
      if (response.status !== 200 && response.status !== 204 && response.status !== 404) {
        throw new Error(`DELETE ${relativePath} returned HTTP ${response.status}`);
      }
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }

  private relativeEntryTail(base: url.URL, href: unknown): string | undefined {
    if (typeof href !== 'string') return undefined;
    const entry = checkedUrl(href, base.toString());
    if (entry.protocol !== base.protocol || entry.host !== base.host ||
      !entry.pathname.startsWith(base.pathname)) {
      return undefined;
    }
    return entry.pathname.slice(base.pathname.length);
  }

  private async sweepOrphanBookVersions(
    bookSha256: string,
    resources: ReadonlyArray<unknown>,
    nowMs: number = Date.now(),
  ): Promise<void> {
    const versions = `${BOOKS_DIR}/${bookSha256}/versions`;
    const base = checkedUrl(`${this.collection}/${versions}/`);
    const manifests = new Set<string>();
    const dirs: Array<{ id: string; lastModified: number }> = [];
    for (const resource of resources) {
      const entryObj = object(resource);
      const tail = this.relativeEntryTail(base, entryObj['href']);
      if (tail === undefined) continue;
      const manifestMatch = /^([a-f0-9]{64})\.json$/.exec(tail);
      if (manifestMatch !== null) {
        manifests.add(manifestMatch[1]);
        continue;
      }
      const dirMatch = /^([a-f0-9]{64})\/?$/.exec(tail);
      if (dirMatch !== null) {
        dirs.push({ id: dirMatch[1], lastModified: parseLastModified(entryObj['lastModified']) });
      }
    }
    const sweepKey = `${this.collection}\n${bookSha256}`;
    const lastSweep = this.lastOrphanSweepAt.get(sweepKey);
    if (lastSweep !== undefined && nowMs - lastSweep < WEBDAV_ORPHAN_SWEEP_THROTTLE_MS) {
      return;
    }
    const candidates = dirs.filter((dir) =>
      !manifests.has(dir.id) && dir.lastModified > 0 && nowMs - dir.lastModified >= WEBDAV_ORPHAN_VERSION_TTL_MS);
    if (candidates.length === 0 || this.isCancelled()) return;
    let swept = 0;
    let attempted = false;
    for (const dir of candidates) {
      if (swept >= WEBDAV_ORPHAN_SWEEP_LIMIT || this.isCancelled()) break;
      attempted = true;
      try {
        await this.assertCurrent();
        // Re-check manifest directly before removing an aged directory to avoid racing a slow publisher.
        if (await this.getBinary(`${versions}/${dir.id}.json`, MAX_BOOK_MANIFEST_BYTES) !== undefined) continue;
        const versionDir = `${versions}/${dir.id}`;
        const chunkListing = await this.listResponse(this.subCollectionPath(versionDir));
        if (chunkListing['status'] !== 207) continue;
        const chunkBase = checkedUrl(`${this.collection}/${versionDir}/`);
        const staleParts: string[] = [];
        let safeToSweep = true;
        for (const item of await this.parseListing(chunkListing)) {
          const itemObj = object(item);
          const partName = this.relativeEntryTail(chunkBase, itemObj['href']);
          if (partName === undefined) {
            safeToSweep = false;
            break;
          }
          if (partName.length === 0) continue;
          const partModified = parseLastModified(itemObj['lastModified']);
          if (!BOOK_PART_FILE_PATTERN.test(partName) ||
            partModified <= 0 || nowMs - partModified < WEBDAV_ORPHAN_VERSION_TTL_MS) {
            safeToSweep = false;
            break;
          }
          staleParts.push(partName);
        }
        if (!safeToSweep) continue;
        for (const partName of staleParts) {
          await this.deletePathQuietly(`${versionDir}/${partName}`);
        }
        await this.deletePathQuietly(`${versionDir}/`);
        swept += 1;
      } catch (_) {
        /* Aged orphan reclamation is best-effort and must never abort a valid upload. */
      }
    }
    if (attempted && !this.isCancelled()) {
      this.lastOrphanSweepAt.delete(sweepKey);
      if (this.lastOrphanSweepAt.size >= WEBDAV_ORPHAN_SWEEP_CACHE_LIMIT) {
        const oldest = this.lastOrphanSweepAt.keys().next();
        if (!oldest.done) this.lastOrphanSweepAt.delete(oldest.value);
      }
      this.lastOrphanSweepAt.set(sweepKey, nowMs);
    }
  }

  private async publishBinaryImmutable(relativePath: string, payload: Uint8Array, expectedSha256: string,
    maxReadbackBytes: number): Promise<boolean> {
    const existing = await this.getBinary(relativePath, maxReadbackBytes);
    if (existing !== undefined) {
      if (sameBytes(existing.bytes, payload) && await recoveryDigest(existing.bytes) === expectedSha256) {
        return false;
      }
      throw new WebDavLibraryBackupError('conflict');
    }
    let status = 0;
    try {
      const headers: JsonObject = { 'Content-Type': 'application/octet-stream', 'If-None-Match': '*' };
      const written = await this.request({
        url: `${this.collection}/${relativePath}`,
        method: 'PUT',
        headers,
      }, maxReadbackBytes, payload);
      status = written.status;
    } catch (error) {
      if (!(error instanceof WebDavLibraryBackupError) || error.reason !== 'failed') throw error;
    }
    if (status === 405 || status === 501) throw new WebDavLibraryBackupError('readOnly');
    if (isWebDavStorageLimitStatus(status)) throw new WebDavLibraryBackupError('insufficientStorage');
    const readbackFailure = status === 409 || status === 412 ? 'conflict' : 'unconfirmed';
    let readback: RemoteObject | undefined;
    try {
      readback = await this.getBinary(relativePath, maxReadbackBytes);
    } catch (error) {
      if (error instanceof WebDavLibraryBackupError && error.reason === 'failed') {
        throw new WebDavLibraryBackupError(readbackFailure);
      }
      throw error;
    }
    if (readback === undefined) throw new WebDavLibraryBackupError(readbackFailure);
    if (readback.bytes.length !== payload.length || !sameBytes(readback.bytes, payload) ||
      await recoveryDigest(readback.bytes) !== expectedSha256) {
      throw new WebDavLibraryBackupError('conflict');
    }
    return true;
  }

  private async getBinary(relativePath: string, limit: number): Promise<RemoteObject | undefined> {
    const response = await this.request({
      url: `${this.collection}/${relativePath}`,
      method: 'GET',
      headers: { 'Cache-Control': 'no-cache', Accept: 'application/octet-stream' },
    }, Math.max(limit, MAX_BOOK_MANIFEST_BYTES));
    if (response.status === 404) return undefined;
    if (response.status !== 200) throw new WebDavLibraryBackupError('failed');
    if (response.bytes.length === 0 || response.bytes.length > limit) {
      throw new WebDavLibraryBackupError('corrupt');
    }
    return { bytes: response.bytes, etag: strongEtag(response.headers) };
  }

  private async listResponse(directoryPath: string): Promise<JsonObject> {
    await this.assertCurrent();
    const plan = await this.runtime.request('sync.webdav.directory.list.plan', {
      baseUrl: this.baseUrl,
      directory: directoryPath,
    });
    const req = object(plan.data['request']);
    const targetUrl = req['url'];
    const normalizedCollection = `${this.baseUrl}${directoryPath === '/' ? '' : directoryPath}`;
    if (req['method'] !== 'PROPFIND' || typeof targetUrl !== 'string' ||
      checkedUrl(targetUrl).toString().replace(/\/+$/, '') !== checkedUrl(normalizedCollection).toString().replace(/\/+$/, '')) {
      throw new WebDavLibraryBackupError('failed');
    }
    req['url'] = `${normalizedCollection}/`;
    const response = await this.request(req, MAX_LIST_BYTES);
    return {
      status: response.status,
      body: response.status === 207 ? recoveryText(response.bytes) : '',
      headers: response.headers,
    };
  }

  private async parseListing(response: JsonObject): Promise<unknown[]> {
    let resources: unknown;
    try {
      const parsed = await this.runtime.request('sync.webdav.multistatus.parse', { response });
      resources = parsed.data['resources'];
    } catch (_) {
      await this.assertCurrent();
      throw new WebDavLibraryBackupError('failed');
    }
    await this.assertCurrent();
    if (!Array.isArray(resources)) throw new WebDavLibraryBackupError('failed');
    return resources as unknown[];
  }

  private parseMetaListings(resources: unknown[]): ListingEntry[] {
    const entries: Map<string, ListingEntry> = new Map();
    const backupsCollection = checkedUrl(`${this.collection}/${BACKUPS_DIR}/`);
    const decodedCollection = safeDecodePathname(backupsCollection.pathname);
    if (decodedCollection === undefined) return [];
    for (const raw of resources) {
      const item = object(raw);
      const href = item['href'];
      if (typeof href !== 'string') continue;
      let candidate: url.URL;
      try { candidate = url.URL.parseURL(href, backupsCollection.toString()); }
      catch (_) { continue; }
      if (candidate.protocol !== backupsCollection.protocol || candidate.host !== backupsCollection.host) continue;
      const decodedCandidate = safeDecodePathname(candidate.pathname);
      if (decodedCandidate === undefined || !decodedCandidate.startsWith(decodedCollection)) continue;
      const name = decodedCandidate.slice(decodedCollection.length);
      if (name.includes('/')) continue;
      const createdAt = parseBackupFileTimestamp(name);
      if (createdAt === undefined) continue;
      entries.set(name, { name, createdAt, lastModified: parseLastModified(item['lastModified']) });
    }
    return Array.from(entries.values());
  }

  private subCollectionPath(subDir?: string): string {
    if (subDir === undefined || subDir.length === 0) return this.directory;
    return this.directory === '/' ? `/${subDir}` : `${this.directory}/${subDir}`;
  }

  private async readBoundedFile(path: string, expectedBytes: number, expectedSha256: string): Promise<Uint8Array> {
    const buffer = new Uint8Array(expectedBytes);
    let offset = 0;
    const sha = await recoveryVisitFile(path, async (chunk: Uint8Array): Promise<void> => {
      if (offset + chunk.length > expectedBytes) throw new WebDavLibraryBackupError('corrupt');
      buffer.set(chunk, offset);
      offset += chunk.length;
    }, (): boolean => !this.isCancelled(), expectedBytes);
    if (offset !== expectedBytes || sha !== expectedSha256) {
      throw new WebDavLibraryBackupError('corrupt');
    }
    return buffer;
  }

  private async request(descriptor: JsonObject, limit: number, binaryBody?: Uint8Array, allowForbidden: boolean = false): Promise<HttpBytesResponse> {
    await this.assertCurrent();
    const source = descriptor['headers'];
    const headers: JsonObject = {};
    if (source !== undefined) {
      const original = object(source);
      for (const key of Object.keys(original)) headers[key] = original[key];
    }
    if (this.authorization !== undefined) headers['Authorization'] = this.authorization;
    const outgoing: JsonObject = {};
    for (const key of Object.keys(descriptor)) outgoing[key] = descriptor[key];
    outgoing['headers'] = headers;
    let response: HttpBytesResponse;
    try {
      response = await HttpExecuteHost.instance.executeWebDav(
        this.baseUrl, outgoing, limit, this.isCancelled, this.allowInsecureTls, binaryBody);
    } catch (error) {
      await this.assertCurrent();
      const bodyless = error instanceof Error ?
        /^http\.execute: source returned HTTP ([45][0-9]{2}) without response content$/.exec(error.message) : null;
      if (bodyless === null) {
        if (isWebDavTlsError(error)) throw new WebDavLibraryBackupError('tlsError');
        throw new WebDavLibraryBackupError('failed');
      }
      response = { status: Number(bodyless[1]), bytes: new Uint8Array(0), headers: {}, finalUrl: '' };
    }
    await this.assertCurrent();
    const status = response.status;
    if (status === 401) throw new WebDavLibraryBackupError('authentication');
    if (status === 403 && !allowForbidden) {
      const method = descriptor['method'];
      throw new WebDavLibraryBackupError(method === 'GET' || method === 'PROPFIND' ? 'authentication' : 'readOnly');
    }
    if (isWebDavStorageLimitStatus(status)) throw new WebDavLibraryBackupError('insufficientStorage');
    if (typeof status !== 'number' || !Number.isInteger(status)) throw new WebDavLibraryBackupError('failed');
    return response;
  }

  private async unlinkQuietly(path: string): Promise<void> {
    try { await fileIo.unlink(path); } catch (_) { /* Temp file may already be absent; quiet cleanup by contract. */ }
  }

  private async unlinkDirEntriesQuietly(dirPath: string): Promise<void> {
    try {
      for (const name of await fileIo.listFile(dirPath)) {
        await this.unlinkQuietly(`${dirPath}/${name}`);
      }
    } catch (_) { /* Temp directory may not exist yet; quiet cleanup by contract. */ }
  }

  private async rmdirQuietly(path: string): Promise<void> {
    try { await fileIo.rmdir(path); } catch (_) { /* Temp directory may be absent or non-empty; quiet cleanup by contract. */ }
  }
}
