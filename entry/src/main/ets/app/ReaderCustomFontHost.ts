import { readerHostFilesDirectory } from '../common/diagnostics/ReaderPublicFixtureScope';
import { loadReaderFontChecked } from '../ui/platform/ReaderFontLoadHost';
import common from '@ohos.app.ability.common';
import fileIo from '@ohos.file.fs';
import picker from '@ohos.file.picker';
import { ReaderDocumentPickerActivity } from '../platform/ReaderDocumentPickerActivity';
import fileUri from '@ohos.file.fileuri';
import cryptoFramework from '@ohos.security.cryptoFramework';
import { Font } from '@ohos.arkui.UIContext';
import { hilog } from '@kit.PerformanceAnalysisKit';
import {
  ReaderCustomFontDescriptor,
  normalizeReaderCustomFontDescriptor,
} from '../features/reading/application/ReaderAppearanceState';

/** App-private, validated custom-font import boundary. */
export class ReaderCustomFontHost {
  private static readonly MaximumFontBytes = 32 * 1024 * 1024;
  private static readonly HashChunkBytes = 1024 * 1024;
  private static fileTail: Promise<void> = Promise.resolve();
  private static importSequence: number = 0;
  private readonly context: common.UIAbilityContext;

  constructor(context: common.UIAbilityContext) {
    this.context = context;
  }

  async selectAndRegister(font: Font,
    admit?: (descriptor: ReaderCustomFontDescriptor) => Promise<void>): Promise<ReaderCustomFontDescriptor | undefined> {
    const options = new picker.DocumentSelectOptions();
    options.fileSuffixFilters = ['字体文件|.ttf,.otf'];
    options.maxSelectNumber = 1;
    const pickerActivity = ReaderDocumentPickerActivity.begin();
    let uris: string[];
    try { uris = await new picker.DocumentViewPicker(this.context).select(options); }
    finally { pickerActivity.finish(); }
    if (uris.length === 0) {
      return undefined;
    }
    const selectedUri = uris[0];
    const selectedName = new fileUri.FileUri(selectedUri).name;
    const extension = this.requireFontExtension(selectedName);
    // Provider files can be much larger than the selected extension suggests.
    // Check before creating private storage, then enforce the same limit while
    // reading so a changing or inaccurate provider cannot bypass admission.
    const selectedSize = (await fileIo.stat(selectedUri)).size;
    this.requireFontSize(selectedSize);
    await this.ensureDirectory(this.fontDirectory());
    ReaderCustomFontHost.importSequence += 1;
    const temporaryPath = `${this.fontDirectory()}/.${Date.now()}-${ReaderCustomFontHost.importSequence}.font`;
    try {
      await this.stageBoundedFont(selectedUri, temporaryPath, selectedSize);
      await this.validateFontFile(temporaryPath);
      const fingerprint = await this.sha256File(temporaryPath);
      const finalPath = `${this.fontDirectory()}/${fingerprint}.${extension}`;
      // Keep the final-file decision, native check and appearance admission
      // in the same file lane as retirement. A checked-family cache entry
      // alone cannot keep a previously selected private file alive.
      return await this.withFontFiles(async (): Promise<ReaderCustomFontDescriptor> => {
        let newlyCreated = false;
        let checked = false;
        try {
          if (await this.pathAccessible(finalPath)) await this.unlinkIfPresent(temporaryPath);
          else { await fileIo.rename(temporaryPath, finalPath); newlyCreated = true; }
          const descriptor = new ReaderCustomFontDescriptor(this.displayName(selectedName),
            `ReaderCustom_${fingerprint.substring(0, 16)}`, finalPath, fingerprint);
          await loadReaderFontChecked(descriptor.familyName, `file://${descriptor.filePath}`);
          checked = true;
          await admit?.(descriptor);
          return descriptor;
        } catch (error) {
          // Admission can already have accepted a durable intent before a
          // later error. Only a failed native check owns removal here.
          if (newlyCreated && !checked) await this.cleanupFailedImport(finalPath);
          throw error;
        }
      });
    } catch (error) {
      await this.cleanupFailedImport(temporaryPath);
      throw error;
    }
  }

  /** Called only after the replacement descriptor has been durably saved. */
  async retireUnusedFont(
    retired: ReaderCustomFontDescriptor | undefined,
    isUnused: () => boolean,
  ): Promise<void> {
    const old = normalizeReaderCustomFontDescriptor(retired);
    if (old === undefined || !this.isOwnedFontPath(old.filePath)) return;
    await this.withFontFiles(async (): Promise<void> => {
      if (!isUnused()) return;
      if (await this.pathAccessible(old.filePath) && isUnused()) await this.unlinkIfPresent(old.filePath);
    });
  }

  private async withFontFiles<T>(operation: () => Promise<T>): Promise<T> {
    const prior = ReaderCustomFontHost.fileTail;
    let release: (() => void) | undefined;
    ReaderCustomFontHost.fileTail = new Promise<void>((resolve: () => void): void => { release = resolve; });
    await prior;
    try { return await operation(); }
    finally { release?.(); }
  }

  async registerPersisted(_font: Font | undefined, descriptor: ReaderCustomFontDescriptor | undefined): Promise<boolean> {
    const admitted = normalizeReaderCustomFontDescriptor(descriptor);
    if (admitted === undefined || !this.isOwnedFontPath(admitted.filePath) ||
      !(await this.pathAccessible(admitted.filePath))) {
      return false;
    }
    const fileName = admitted.filePath.substring(admitted.filePath.lastIndexOf('/') + 1);
    if (!fileName.startsWith(`${admitted.fingerprint}.`)) {
      return false;
    }
    await loadReaderFontChecked(admitted.familyName, `file://${admitted.filePath}`);
    return true;
  }

  private async validateFontFile(path: string): Promise<void> {
    const stat = await fileIo.stat(path);
    this.requireFontSize(stat.size);
    const header = new ArrayBuffer(4);
    const bytesRead = await this.withFontFile(path, fileIo.OpenMode.READ_ONLY,
      (file: fileIo.File): Promise<number> => fileIo.read(file.fd, header));
    if (bytesRead !== 4 || !this.isSupportedSfntHeader(new Uint8Array(header))) {
      throw new Error('Selected document is not a supported TTF/OTF font');
    }
  }

  private requireFontSize(size: number): void {
    if (!Number.isSafeInteger(size) || size < 12 || size > ReaderCustomFontHost.MaximumFontBytes) {
      throw new Error('Selected font must be between 12 bytes and 32 MiB');
    }
  }

  private async stageBoundedFont(uri: string, path: string, expectedBytes: number): Promise<void> {
    const buffer = new ArrayBuffer(ReaderCustomFontHost.HashChunkBytes);
    await this.withFontFile(uri, fileIo.OpenMode.READ_ONLY, async (source: fileIo.File): Promise<void> => {
      await this.withFontFile(path, fileIo.OpenMode.CREATE | fileIo.OpenMode.READ_WRITE | fileIo.OpenMode.TRUNC,
        async (destination: fileIo.File): Promise<void> => {
        let totalBytes = 0;
        while (true) {
          const bytesRead = await fileIo.read(source.fd, buffer);
          if (bytesRead === 0) break;
          totalBytes += bytesRead;
          if (totalBytes > expectedBytes || totalBytes > ReaderCustomFontHost.MaximumFontBytes) {
            throw new Error('Selected font changed or exceeded its import limit');
          }
          const chunk = new Uint8Array(buffer, 0, bytesRead);
          let writtenBytes = 0;
          while (writtenBytes < bytesRead) {
            const writable = chunk.slice(writtenBytes);
            const written = await fileIo.write(destination.fd, writable.buffer);
            if (!Number.isSafeInteger(written) || written <= 0 || written > writable.byteLength) {
              throw new Error('Selected font staging destination stopped accepting bytes');
            }
            writtenBytes += written;
          }
        }
        if (totalBytes !== expectedBytes) throw new Error('Selected font changed while being staged');
        await fileIo.fsync(destination.fd);
        });
    });
  }

  private isSupportedSfntHeader(header: Uint8Array): boolean {
    const trueType = header[0] === 0x00 && header[1] === 0x01 && header[2] === 0x00 && header[3] === 0x00;
    const openType = header[0] === 0x4f && header[1] === 0x54 && header[2] === 0x54 && header[3] === 0x4f;
    const appleTrueType = header[0] === 0x74 && header[1] === 0x72 && header[2] === 0x75 && header[3] === 0x65;
    return trueType || openType || appleTrueType;
  }

  private async sha256File(path: string): Promise<string> {
    const stat = await fileIo.stat(path);
    const digest = cryptoFramework.createMd('SHA256');
    const buffer = new ArrayBuffer(ReaderCustomFontHost.HashChunkBytes);
    const totalBytes = await this.withFontFile(path, fileIo.OpenMode.READ_ONLY, async (file: fileIo.File): Promise<number> => {
      let totalBytes = 0;
      while (true) {
        const bytesRead = await fileIo.read(file.fd, buffer);
        if (bytesRead === 0) {
          break;
        }
        totalBytes += bytesRead;
        await digest.update({ data: new Uint8Array(buffer, 0, bytesRead) });
      }
      return totalBytes;
    });
    if (totalBytes !== stat.size) {
      throw new Error('Selected font changed while being hashed');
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

  private requireFontExtension(fileName: string): string {
    const lower = fileName.trim().toLowerCase();
    if (lower.endsWith('.ttf')) {
      return 'ttf';
    }
    if (lower.endsWith('.otf')) {
      return 'otf';
    }
    throw new Error('Selected font must use a .ttf or .otf extension');
  }

  private displayName(fileName: string): string {
    const trimmed = fileName.trim();
    const dot = trimmed.lastIndexOf('.');
    const base = dot > 0 ? trimmed.substring(0, dot) : trimmed;
    return base.length > 64 ? base.substring(0, 64) : base;
  }

  private fontDirectory(): string {
    return `${readerHostFilesDirectory(this.context.filesDir)}/reader-fonts`;
  }

  private isOwnedFontPath(path: string): boolean {
    const prefix = `${this.fontDirectory()}/`;
    if (!path.startsWith(prefix)) {
      return false;
    }
    return /^[0-9a-f]{64}\.(ttf|otf)$/.test(path.substring(prefix.length));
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

  private async withFontFile<T>(path: string, mode: number, operation: (file: fileIo.File) => Promise<T>): Promise<T> {
    const file = await fileIo.open(path, mode);
    let result: T;
    try {
      result = await operation(file);
    } catch (error) {
      try { await fileIo.close(file); }
      catch (closeError) { this.reportCleanupFailure('close', closeError); }
      throw error;
    }
    await fileIo.close(file);
    return result;
  }

  private async pathAccessible(path: string): Promise<boolean> {
    try { return await fileIo.access(path); }
    catch (error) {
      if (this.isMissingFile(error)) return false;
      throw error;
    }
  }

  private async unlinkIfPresent(path: string): Promise<void> {
    try { await fileIo.unlink(path); }
    catch (error) {
      if (!this.isMissingFile(error)) throw error;
    }
  }

  private async cleanupFailedImport(path: string): Promise<void> {
    try { await this.unlinkIfPresent(path); }
    catch (error) { this.reportCleanupFailure('unlink', error); }
  }

  private isMissingFile(error: unknown): boolean {
    const code = (error as Record<string, unknown> | undefined)?.['code'];
    return code === 13900002 || code === 'ENOENT';
  }

  private reportCleanupFailure(operation: string, error: unknown): void {
    try { hilog.warn(0x5244, 'Reader', 'Custom font %{public}s failed: %{private}s', operation, `${error}`); }
    catch (_) { /* Diagnostics cannot replace the original import error. */ }
  }
}
