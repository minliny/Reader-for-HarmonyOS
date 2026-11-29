import fileIo from '@ohos.file.fs';
import cryptoFramework from '@ohos.security.cryptoFramework';
import { hilog } from '@kit.PerformanceAnalysisKit';
import {
  loadReaderFontChecked,
  registerVerifiedFontPackUriResolver,
} from './ReaderFontLoadHost';
import type { FontPackEntry } from '../../platform/fonts/ReaderFontPackManifest';
import {
  isSingleSegmentFileName,
  isSingleSegmentIdentifier,
  isValidSha256Hex,
} from '../../platform/fonts/ReaderFontPackManifest';
import type {
  FontPackRegistrarPort,
  FontPackStoragePort,
} from '../../platform/fonts/ReaderFontPackCoordinator';

const HASH_CHUNK_BYTES = 1024 * 1024;
const FONT_PACK_STORAGE_VERSION = 'v1';

/** App-private storage, streaming SHA-256 verification, atomic promotion, and
 * native FontCollection registration for downloaded on-demand font packs. */
export class ReaderFontPackStorageHost implements FontPackStoragePort, FontPackRegistrarPort {
  private readonly rootDirectory: string;
  private readonly verifiedUris: Map<string, string> = new Map();
  private stagingSequence = 0;

  constructor(filesDir: string) {
    const trimmed = filesDir.endsWith('/') ? filesDir.slice(0, -1) : filesDir;
    this.rootDirectory = `${trimmed}/font-packs/${FONT_PACK_STORAGE_VERSION}`;
  }

  bindToReaderFonts(): void {
    registerVerifiedFontPackUriResolver((family: string): string | undefined => this.verifiedUriFor(family));
  }

  verifiedUriFor(family: string): string | undefined {
    return this.verifiedUris.get(family);
  }

  stagingPathFor(packVersion: string, entry: FontPackEntry): string {
    this.assertSafeSegments(packVersion, entry);
    this.stagingSequence += 1;
    return `${this.rootDirectory}/.tmp/${packVersion}-${entry.id}-${this.stagingSequence}.part`;
  }

  finalPathFor(packVersion: string, entry: FontPackEntry): string {
    this.assertSafeSegments(packVersion, entry);
    return `${this.rootDirectory}/${packVersion}/${entry.fileName}`;
  }

  fileUriFor(finalPath: string): string {
    return finalPath.startsWith('file://') ? finalPath : `file://${finalPath}`;
  }

  async existsValid(finalPath: string, entry: FontPackEntry): Promise<boolean> {
    if (!this.isOwnedFinalPath(finalPath) || !(await this.pathAccessible(finalPath))) {
      return false;
    }
    try {
      await this.verifyFontBinary(finalPath, entry);
      return true;
    } catch (_) {
      await this.removeQuietly(finalPath);
      return false;
    }
  }

  async verifyStagedFile(stagingPath: string, entry: FontPackEntry): Promise<void> {
    if (!this.isOwnedStagingPath(stagingPath)) {
      throw new Error(`Refusing to verify font outside staging root: ${stagingPath}`);
    }
    await this.verifyFontBinary(stagingPath, entry);
  }

  async promoteStagedFile(stagingPath: string, finalPath: string): Promise<void> {
    if (!this.isOwnedStagingPath(stagingPath) || !this.isOwnedFinalPath(finalPath)) {
      throw new Error('Refusing to promote font pack outside owned storage paths');
    }
    const parent = this.parentDirectory(finalPath);
    await this.ensureDirectory(parent);
    await fileIo.rename(stagingPath, finalPath);
  }

  async removeIfPresent(path: string): Promise<void> {
    if (!this.isOwnedFinalPath(path) && !this.isOwnedStagingPath(path)) {
      return;
    }
    try {
      await fileIo.unlink(path);
    } catch (error) {
      if (!this.isMissingFile(error)) throw error;
    }
  }

  async registerVerifiedFont(family: string, uri: string): Promise<void> {
    await loadReaderFontChecked(family, uri);
    this.verifiedUris.set(family, uri);
  }

  private assertSafeSegments(packVersion: string, entry: FontPackEntry): void {
    if (!isSingleSegmentIdentifier(packVersion) || !isSingleSegmentIdentifier(entry.id) ||
      !isSingleSegmentFileName(entry.fileName) || !isValidSha256Hex(entry.sha256)) {
      throw new Error(`Invalid font pack storage descriptor for "${entry.id}"`);
    }
  }

  private isOwnedFinalPath(path: string): boolean {
    const prefix = `${this.rootDirectory}/`;
    if (!path.startsWith(prefix)) return false;
    const relative = path.slice(prefix.length);
    const slash = relative.indexOf('/');
    if (slash <= 0 || relative.indexOf('/', slash + 1) >= 0) return false;
    const version = relative.slice(0, slash);
    const fileName = relative.slice(slash + 1);
    return isSingleSegmentIdentifier(version) && isSingleSegmentFileName(fileName);
  }

  private isOwnedStagingPath(path: string): boolean {
    const prefix = `${this.rootDirectory}/.tmp/`;
    if (!path.startsWith(prefix)) return false;
    const fileName = path.slice(prefix.length);
    return fileName.length > 0 && !fileName.includes('/') && !fileName.includes('..');
  }

  private parentDirectory(path: string): string {
    const slash = path.lastIndexOf('/');
    return slash > 0 ? path.slice(0, slash) : this.rootDirectory;
  }

  private async verifyFontBinary(path: string, entry: FontPackEntry): Promise<void> {
    const stat = await fileIo.stat(path);
    if (stat.size !== entry.bytes) {
      throw new Error(`Font pack byte count mismatch for ${entry.id}: expected ${entry.bytes}, got ${stat.size}`);
    }
    const header = new ArrayBuffer(4);
    const headerRead = await this.withReadOnlyFile(path,
      (file: fileIo.File): Promise<number> => fileIo.read(file.fd, header));
    if (headerRead !== 4 || !this.isSupportedSfntHeader(new Uint8Array(header))) {
      throw new Error(`Font pack ${entry.id} does not have a valid TTF/OTF SFNT header`);
    }
    const actualSha = await this.sha256File(path, entry.bytes);
    if (actualSha !== entry.sha256.toLowerCase()) {
      throw new Error(`Font pack SHA-256 mismatch for ${entry.id}`);
    }
  }

  private isSupportedSfntHeader(header: Uint8Array): boolean {
    const trueType = header[0] === 0x00 && header[1] === 0x01 && header[2] === 0x00 && header[3] === 0x00;
    const openType = header[0] === 0x4f && header[1] === 0x54 && header[2] === 0x54 && header[3] === 0x4f;
    const appleTrueType = header[0] === 0x74 && header[1] === 0x72 && header[2] === 0x75 && header[3] === 0x65;
    return trueType || openType || appleTrueType;
  }

  private async sha256File(path: string, expectedBytes: number): Promise<string> {
    const digest = cryptoFramework.createMd('SHA256');
    const buffer = new ArrayBuffer(HASH_CHUNK_BYTES);
    const totalBytes = await this.withReadOnlyFile(path, async (file: fileIo.File): Promise<number> => {
      let readTotal = 0;
      while (true) {
        const bytesRead = await fileIo.read(file.fd, buffer);
        if (bytesRead === 0) break;
        readTotal += bytesRead;
        if (readTotal > expectedBytes) {
          throw new Error(`Font pack exceeded expected byte length (${expectedBytes}) during verification`);
        }
        await digest.update({ data: new Uint8Array(buffer, 0, bytesRead) });
      }
      return readTotal;
    });
    if (totalBytes !== expectedBytes) {
      throw new Error(`Font pack changed while hashing: expected ${expectedBytes}, got ${totalBytes}`);
    }
    const output = await digest.digest();
    const alphabet = '0123456789abcdef';
    let hex = '';
    for (const value of output.data) {
      hex += alphabet.charAt((value >>> 4) & 0x0f);
      hex += alphabet.charAt(value & 0x0f);
    }
    return hex;
  }

  private async withReadOnlyFile<T>(path: string, operation: (file: fileIo.File) => Promise<T>): Promise<T> {
    const file = await fileIo.open(path, fileIo.OpenMode.READ_ONLY);
    try {
      return await operation(file);
    } finally {
      try {
        await fileIo.close(file);
      } catch (closeError) {
        this.reportCleanupFailure('close', closeError);
      }
    }
  }

  private async ensureDirectory(path: string): Promise<void> {
    if (await this.pathAccessible(path)) return;
    try {
      await fileIo.mkdir(path, true);
    } catch (error) {
      try {
        if (await this.pathAccessible(path)) return;
      } catch (recheckError) {
        this.reportCleanupFailure('directory recheck', recheckError);
      }
      throw error;
    }
  }

  private async pathAccessible(path: string): Promise<boolean> {
    try {
      return await fileIo.access(path);
    } catch (error) {
      if (this.isMissingFile(error)) return false;
      throw error;
    }
  }

  private async removeQuietly(path: string): Promise<void> {
    try {
      await this.removeIfPresent(path);
    } catch (error) {
      this.reportCleanupFailure('remove corrupt file', error);
    }
  }

  private isMissingFile(error: unknown): boolean {
    const code = (error as Record<string, unknown> | undefined)?.['code'];
    return code === 13900002 || code === 'ENOENT';
  }

  private reportCleanupFailure(operation: string, error: unknown): void {
    try {
      hilog.warn(0x5244, 'Reader', 'Font pack %{public}s failed: %{private}s', operation, `${error}`);
    } catch (_) {
      // Best-effort diagnostics cannot obscure storage verification results.
    }
  }
}

export function createReaderFontPackStorageHost(filesDir: string): ReaderFontPackStorageHost {
  const host = new ReaderFontPackStorageHost(filesDir);
  host.bindToReaderFonts();
  return host;
}
