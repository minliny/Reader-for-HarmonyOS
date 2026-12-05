import { image } from '@kit.ImageKit';
import fs from '@ohos.file.fs';
import util from '@ohos.util';
import { AsyncSerialLane } from '../../common/AsyncSerialLane';
import { assertOperationCurrent, ensureDirectory, MAX_READING_IMAGE_BYTES, publishBytes, readBounded, sha256Bytes, sha256Text, statIfPresent, unlinkIfPresent,
  type ReadingImageDiskCache, type MangaStorageChapter, type MangaExternalFile } from './ReadingImageDiskCache';
import type { MangaBodyDiagnosticState, MangaPlatformObservation, MangaPlatformObserver } from './MangaImagePlatform';

export interface MangaImageDecodeProfile {
  format: 'jpeg' | 'png' | 'webp'; encodedWidth?: number; encodedHeight?: number;
  allocationClass: 'scanline' | 'pngInterlaced' | 'fullFrame';
}
export interface MangaImageMetadataProof {
  status: 'present' | 'absent'; orientation: number | null; sha256: string; bytes: number; transferId?: string; decodeProfile?: MangaImageDecodeProfile;
}
export type MangaImageMetadataInspector = (bytes: Uint8Array, sha256: string, current: () => boolean) => Promise<MangaImageMetadataProof>;

/** A display admission failure carries no evidence of damaged original bytes. */
export class ReadingImagePresentationPolicyError extends Error {
  constructor(code: 'READING_IMAGE_DECODE_WORKING_BUDGET' | 'READING_IMAGE_FRAME_COUNT_INVALID') {
    super(code);
    this.name = 'ReadingImagePresentationPolicyError';
  }
}

export interface ReadingBodyImagePayload {
  pixelMap: image.PixelMap | undefined; fileUri: string; width: number; height: number;
  intrinsicWidth: number; intrinsicHeight: number; regionY?: number; revision: string;
}

const MAX_READING_IMAGE_PIXELS = 4 * 1024 * 1024;
const MAX_READING_IMAGE_DIMENSION = 4096;
const MAX_NOVEL_IMAGE_SOURCE_DIMENSION = 16 * 1024;
const MAX_NOVEL_IMAGE_WORKING_BYTES = 64 * 1024 * 1024;
const MAX_MANGA_DECODE_WORKING_BYTES = 32 * 1024 * 1024;
const MAX_MANGA_OUTPUT_BYTES = 4 * 1024 * 1024;
const MAX_READING_DISPLAY_FILE_BYTES = 32 * 1024 * 1024;
type MangaDisplayPriority = 'foreground' | 'chapter' | 'background' | 'download';
interface MangaDisplayRecord {
  format: number; key: string; owner: MangaStorageChapter; payload: ReadingBodyImagePayload; fileHash: string; fileBytes: number;
}
interface ImageRead { consumers: Set<() => boolean>; promise: Promise<ReadingBodyImagePayload>; }
interface DisplayLease { references: number; owner?: MangaStorageChapter; }

const BODY_TEMPORARY = /^\.reading-body-tmp-[0-9a-f]{64}-[1-9][0-9]*$/;
const BODY_OUTPUT = /^reading-body-g(?:\d+-\d+x\d+-[0-9a-f]{64}|(?:manga-)?\d+-[0-9a-f]{64}(?:-preview|-region-\d+)?-\d+x\d+)\.(?:png|jpg|webp|img)$/;

function sameDisplayOwner(left: MangaStorageChapter, right: MangaStorageChapter): boolean {
  return left.sourceId === right.sourceId && left.bookId === right.bookId && left.chapterId === right.chapterId &&
    left.contentVersion === right.contentVersion;
}

export class ReadingBodyImageHost {
  static readonly instance: ReadingBodyImageHost = new ReadingBodyImageHost();
  private readonly leases = new Map<string, DisplayLease>();
  private readonly writes: AsyncSerialLane = new AsyncSerialLane();
  private readonly novelLanes: AsyncSerialLane[] = [new AsyncSerialLane(), new AsyncSerialLane()];
  private readonly resourceReads: Map<string, ImageRead> = new Map<string, ImageRead>();
  private writing: number = 0;
  private removing: number = 0;
  private serial: number = 0;
  private generation: number = 0;
  private directory: string = '';
  private mangaDirectory: string = '';
  private diagnosticObserver: MangaPlatformObserver | undefined;
  private mangaMetadataInspector: MangaImageMetadataInspector | undefined;
  private mangaMetadataProofs = new util.LRUCache<string, MangaImageMetadataProof>(128);
  private mangaNaturalSizes = new util.LRUCache<string, { naturalWidth: number; naturalHeight: number }>(128);
  private mangaStorage: ReadingImageDiskCache | undefined;

  attachDiagnosticObserver(observer: MangaPlatformObserver, debug: boolean = false, mode: string = ''): () => void {
    if (!debug || mode !== 'debug' || this.diagnosticObserver !== undefined) throw new Error('MANGA_DIAGNOSTIC_UNAVAILABLE');
    this.diagnosticObserver = observer;
    return (): void => { if (this.diagnosticObserver === observer) this.diagnosticObserver = undefined; };
  }
  diagnosticState(debug: boolean = false, mode: string = ''): MangaBodyDiagnosticState {
    if (!debug || mode !== 'debug') throw new Error('MANGA_DIAGNOSTIC_UNAVAILABLE');
    let leases = 0;
    for (const file of this.leases.values()) leases += file.references;
    return { files: this.leases.size, leases, writes: this.writing, removals: this.removing, reads: this.resourceReads.size };
  }
  private observeDiagnostic(event: MangaPlatformObservation): void {
    try { this.diagnosticObserver?.(event); } catch (_) { /* Diagnostic consumers do not own display work. */ }
  }
  setMangaMetadataInspector(inspector?: MangaImageMetadataInspector): void {
    this.mangaMetadataInspector = inspector;
    this.trimMangaMetadataProofs();
  }
  trimMangaMetadataProofs(): void {
    this.mangaMetadataProofs = new util.LRUCache<string, MangaImageMetadataProof>(128);
    this.mangaNaturalSizes = new util.LRUCache<string, { naturalWidth: number; naturalHeight: number }>(128);
  }
  configureDisplayCache(cacheDir: string): void {
    if (cacheDir.trim().length === 0) throw new Error('READING_IMAGE_DISPLAY_DIRECTORY');
    this.releaseAllDisplayFiles();
    this.directory = `${cacheDir}/reader-body-display-v1`;
    this.mangaDirectory = this.directory;
    this.mangaStorage = undefined;
    const directory = this.directory, generation = this.generation;
    void this.writes.enqueue(async (): Promise<void> => {
      if (!(await statIfPresent(directory))?.isDirectory()) return;
      for (const name of await fs.listFile(directory)) {
        if (generation !== this.generation) return;
        if (BODY_OUTPUT.test(name) || BODY_TEMPORARY.test(name)) await unlinkIfPresent(`${directory}/${name}`);
      }
    }).catch((): void => { /* Old render files are disposable and can be cleaned later. */ });
  }
  configureMangaDisplayCache(filesDir: string, storage: ReadingImageDiskCache): void {
    if (filesDir.trim().length === 0) throw new Error('MANGA_DISPLAY_DIRECTORY_REQUIRED');
    this.mangaDirectory = `${filesDir}/reader-manga-display-v1`;
    this.mangaStorage = storage;
  }
  private live(path: string): boolean { return this.leases.has(path); }
  private sidecar(directory: string, key: string): string { return `${directory}/manga-display-${key}.json`; }
  private async retained(directory: string, key: string, current: () => boolean): Promise<MangaDisplayRecord | undefined> {
    const raw = await readBounded(this.sidecar(directory, key), 65536, current, true);
    if (raw === undefined) return undefined;
    try {
      const record = JSON.parse(util.TextDecoder.create('utf-8').decodeToString(raw)) as MangaDisplayRecord;
      const payload = record.payload, owner = record.owner;
      const prefix = `file://${directory}/reading-body-manga-${key}-`;
      return record.format === 1 && record.key === key && /^[0-9a-f]{64}$/.test(record.fileHash) &&
        Number.isSafeInteger(record.fileBytes) && record.fileBytes > 0 && record.fileBytes <= MAX_READING_DISPLAY_FILE_BYTES &&
        typeof payload.fileUri === 'string' && payload.fileUri.startsWith(prefix) && !payload.fileUri.slice(prefix.length).includes('/') &&
        [payload.width, payload.height, payload.intrinsicWidth, payload.intrinsicHeight].every(value => Number.isSafeInteger(value) && value > 0) &&
        [owner.sourceId, owner.bookId, owner.chapterId, owner.contentVersion].every(value => typeof value === 'string' && value.length > 0) ?
        record : undefined;
    } catch (_) { return undefined; }
  }
  private async inventory(directory: string): Promise<MangaExternalFile[]> {
    if (directory === '') return [];
    const names = (await statIfPresent(directory))?.isDirectory() === true ? await fs.listFile(directory) : [];
    const files = new Map<string, MangaExternalFile>();
    for (const name of names) {
      const path = `${directory}/${name}`;
      files.set(path, { path, owners: [], live: this.live(path) });
    }
    for (const name of names) {
      const key = /^manga-display-([0-9a-f]{64})\.json$/.exec(name)?.[1];
      if (key === undefined) continue;
      const record = await this.retained(directory, key, (): boolean => true);
      if (record === undefined) continue;
      const path = record.payload.fileUri.slice(7), sidecar = this.sidecar(directory, key);
      if (files.has(path)) {
        files.set(path, { path, owners: [record.owner], live: this.live(path) });
        files.set(sidecar, { path: sidecar, owners: [record.owner], live: this.live(path) });
      }
    }
    for (const [path, lease] of this.leases.entries()) {
      if (lease.owner !== undefined && path.startsWith(`${directory}/`)) {
        files.set(path, { path, owners: [lease.owner], live: true });
      }
    }
    return Array.from(files.values());
  }
  mangaDisplayInventory(): Promise<MangaExternalFile[]> {
    const directory = this.mangaDirectory;
    return this.writes.enqueue(() => this.inventory(directory));
  }
  removeMangaDerived(owner: MangaStorageChapter, files: MangaExternalFile[],
    current: () => Promise<boolean> = async (): Promise<boolean> => true): Promise<boolean> {
    const directory = this.mangaDirectory;
    return this.writes.enqueue(async (): Promise<boolean> => {
      const paths = new Set<string>(files.map(file => file.path));
      const selected = (await this.inventory(directory)).filter(file => paths.has(file.path));
      if (selected.some(file => file.live || file.owners.length !== 1 || !sameDisplayOwner(owner, file.owners[0]))) return false;
      selected.sort((a, b) => Number(a.path.endsWith('.json')) - Number(b.path.endsWith('.json')));
      for (const file of selected) {
        if (!await current() || directory !== this.mangaDirectory || this.live(file.path)) return false;
        await unlinkIfPresent(file.path);
      }
      return true;
    });
  }
  clearOrphanMangaDisplay(current: () => boolean = (): boolean => true): Promise<number> {
    const directory = this.mangaDirectory;
    return this.writes.enqueue(async (): Promise<number> => {
      if (directory === '') return 0;
      let removed = 0;
      for (const file of await this.inventory(directory)) {
        if (!current() || directory !== this.mangaDirectory) break;
        if (!file.path.startsWith(`${directory}/`)) continue;
        const name = file.path.slice(directory.length + 1);
        if (file.owners.length === 0 && !this.live(file.path) &&
          (BODY_TEMPORARY.test(name) || /^\.manga-display-[0-9a-f]{64}\.tmp$/.test(name) ||
            name.startsWith('reading-body-manga-') || /^manga-display-[0-9a-f]{64}\.json$/.test(name))) {
          await unlinkIfPresent(file.path);
          removed++;
        }
      }
      return removed;
    });
  }

  private computeMangaRegionY(naturalWidth: number, naturalHeight: number, position: number): number {
    const tile = Math.min(naturalHeight, 2048, Math.max(1, Math.floor(1024 * 1024 / naturalWidth)));
    return Math.floor(Math.min(naturalHeight - 1, Math.floor(position * naturalHeight + 0.000001)) / tile) * tile;
  }

  private async resolveMangaRegionY(bytes: Uint8Array, hash: string, position: number, current: () => boolean): Promise<number> {
    const cacheKey = `${hash}:${bytes.byteLength}`;
    let size = this.mangaNaturalSizes.get(cacheKey);
    if (size === undefined) {
      assertOperationCurrent(current);
      const buffer = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? bytes.buffer : bytes.slice().buffer;
      const source = image.createImageSource(buffer);
      if (source === undefined) throw new Error('READING_IMAGE_FORMAT_UNSUPPORTED');
      this.observeDiagnostic({ stage: 'body', event: 'open', resource: 'source' });
      try {
        const info = await source.getImageInfo(0), width = info.size.width, height = info.size.height;
        if (!Number.isSafeInteger(width) || width <= 0 || !Number.isSafeInteger(height) || height <= 0 ||
          !Number.isSafeInteger(width * height)) throw new Error('READING_IMAGE_DIMENSIONS');
        const metadata = await this.assertMangaImageMetadata(source, info.mimeType, bytes, hash, current);
        const flippedAxes = (metadata.orientation ?? 1) >= 5;
        size = { naturalWidth: flippedAxes ? height : width, naturalHeight: flippedAxes ? width : height };
        this.mangaNaturalSizes.put(cacheKey, size);
      } finally {
        await this.releaseNative('source', () => source.release());
      }
    }
    return this.computeMangaRegionY(size.naturalWidth, size.naturalHeight, position);
  }

  async loadMangaBytes(bytes: Uint8Array, owner: MangaStorageChapter, admitted?: () => boolean, position: number = 0,
    preview: boolean = false, priority: MangaDisplayPriority = 'foreground', digest?: string): Promise<ReadingBodyImagePayload> {
    const generation = this.generation, directory = this.mangaDirectory, storage = this.mangaStorage;
    const current = (): boolean => generation === this.generation && directory === this.mangaDirectory &&
      storage === this.mangaStorage && admitted?.() !== false;
    this.admitBytes(bytes, current);
    if (directory === '') throw new Error('MANGA_DISPLAY_UNAVAILABLE');
    if (!Number.isFinite(position) || position < 0 || position > 1) throw new Error('MANGA_REGION_OUT_OF_RANGE');
    const hash = digest ?? await sha256Bytes(bytes);
    const regionY = preview ? 0 : await this.resolveMangaRegionY(bytes, hash, position, current);
    const key = await sha256Text(JSON.stringify(['manga-display-v1', owner.sourceId, owner.bookId, owner.chapterId,
      owner.contentVersion, hash, regionY, preview]));
    const cached = await this.writes.enqueue(async (): Promise<ReadingBodyImagePayload | undefined> => {
      const record = await this.retained(directory, key, current);
      if (record === undefined || !sameDisplayOwner(record.owner, owner)) return undefined;
      const path = record.payload.fileUri.slice(7), disk = await readBounded(path, record.fileBytes, current);
      if (disk?.length !== record.fileBytes || await sha256Bytes(disk) !== record.fileHash) return undefined;
      assertOperationCurrent(current);
      this.retain(path);
      return record.payload;
    });
    if (cached !== undefined) return cached;
    const reservation = await storage?.reserveExternalWrite(owner, Math.max(bytes.length, MAX_MANGA_OUTPUT_BYTES) + 65536,
      priority === 'foreground' ? 'foreground' : 'background', 'derived');
    let payload: ReadingBodyImagePayload | undefined;
    try {
      payload = await this.decodeBytes(bytes, current, position, preview, key, hash, owner);
      storage?.recordMangaDisplayPublication();
      assertOperationCurrent(current);
      return payload;
    } catch (error) {
      if (payload !== undefined) this.release(payload.fileUri);
      storage?.recordMangaDisplayPublication();
      throw error;
    } finally { reservation?.release(); }
  }

  async prepareMangaDisplay(bytes: Uint8Array, owner: MangaStorageChapter, current: () => boolean, priority: MangaDisplayPriority,
    onPrepared?: (payload: ReadingBodyImagePayload, position: number) => void): Promise<void> {
    const hash = await sha256Bytes(bytes);
    let height = 1, step = 1;
    for (let y = 0; y < height; y += step) {
      const position = y / height;
      const payload = await this.loadMangaBytes(bytes, owner, current, position, false, priority, hash);
      height = payload.intrinsicHeight;
      step = Math.min(height, 2048, Math.max(1, Math.floor(1024 * 1024 / payload.intrinsicWidth)));
      try { onPrepared?.(payload, position); } finally { this.release(payload.fileUri); }
    }
  }

  async loadDataUri(value: string, isCurrent?: () => boolean): Promise<ReadingBodyImagePayload> {
    return this.decodeBytes(this.readDataUriBytes(value, isCurrent), isCurrent);
  }

  readDataUriBytes(value: string, isCurrent?: () => boolean, maxBytes: number = MAX_READING_IMAGE_BYTES): Uint8Array {
    assertOperationCurrent(isCurrent);
    if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > MAX_READING_IMAGE_BYTES ||
      value.length > Math.ceil(maxBytes / 3) * 4 + 4096) throw new Error('READING_IMAGE_DECODE_BUDGET');
    const match = /^data:(image\/[a-z0-9.+-]+);base64,([\s\S]+)$/i.exec(value.trim());
    if (match === null) throw new Error('reading body image data URI must be base64 image data');
    return this.admitBytes(new util.Base64Helper().decodeSync(match[2], util.Type.MIME), isCurrent, maxBytes);
  }
  private admitBytes(bytes: Uint8Array, current?: () => boolean, limit: number = MAX_READING_IMAGE_BYTES): Uint8Array {
    assertOperationCurrent(current);
    if (bytes.length < 1 || bytes.length > limit) throw new Error('READING_IMAGE_DECODE_BUDGET');
    return bytes;
  }

  async loadBytes(bytes: Uint8Array, isCurrent?: () => boolean, mangaPosition?: number, mangaPreview: boolean = false): Promise<ReadingBodyImagePayload> {
    return this.decodeBytes(bytes, isCurrent, mangaPosition, mangaPreview);
  }


  async loadResource(key: string, readBytes: (current: () => boolean) => Promise<Uint8Array>, admitted?: () => boolean): Promise<ReadingBodyImagePayload> {
    const generation = this.generation;
    const current = (): boolean => generation === this.generation && admitted?.() !== false;
    assertOperationCurrent(current);
    let read = this.resourceReads.get(key);
    if (read === undefined) {
      const consumers = new Set<() => boolean>();
      const active = (): boolean => generation === this.generation && Array.from(consumers).some(consumer => consumer());
      const promise = Promise.resolve().then(() => readBytes(active)).then(bytes => this.loadBytes(bytes, active));
      read = { consumers, promise }; this.resourceReads.set(key, read);
    }
    read.consumers.add(current);
    let payload: ReadingBodyImagePayload | undefined;
    try {
      payload = await read.promise;
      assertOperationCurrent(current);
      this.retain(payload.fileUri.slice(7));
      return payload;
    } finally {
      read.consumers.delete(current);
      if (read.consumers.size === 0) {
        if (this.resourceReads.get(key) === read) this.resourceReads.delete(key);
        if (payload !== undefined) this.release(payload.fileUri);
      }
    }
  }
  private retain(path: string, owner?: MangaStorageChapter): void {
    const lease = this.leases.get(path);
    if (lease === undefined) this.leases.set(path, { references: 1, owner });
    else lease.references++;
  }
  retainMangaDisplay(payload: ReadingBodyImagePayload): ReadingBodyImagePayload | undefined {
    const path = payload.fileUri.slice(7);
    if (payload.pixelMap !== undefined || !this.live(path)) return undefined;
    this.retain(path);
    return payload;
  }
  release(uri: string, map?: image.PixelMap): void {
    if (map !== undefined) void map.release().catch((): void => {});
    if (!uri.startsWith('file://')) return;
    const path = uri.slice(7), lease = this.leases.get(path);
    if (lease !== undefined && --lease.references === 0) {
      this.leases.delete(path);
      this.retire(path, lease);
    }
  }
  releaseAllDisplayFiles(): void {
    this.generation++; this.trimMangaMetadataProofs(); this.resourceReads.clear();
    for (const [path, lease] of this.leases) this.retire(path, lease);
    this.leases.clear();
  }
  private retire(path: string, lease: DisplayLease): void {
    const transient = lease.owner !== undefined;
    if (!transient && path.startsWith(`${this.mangaDirectory}/reading-body-manga-`)) return;
    const storage = this.mangaStorage;
    this.removing++;
    void this.writes.enqueue(async (): Promise<void> => {
      if (!this.live(path)) await unlinkIfPresent(path);
    }).then((): void => {
      if (transient) storage?.recordMangaDisplayPublication();
    }).catch((): void => { /* Display files are rebuildable. */ }).finally((): void => { this.removing--; });
  }

  async validateBytes(bytes: Uint8Array, current?: () => boolean, position?: number): Promise<void> {
    this.admitBytes(bytes, current);
    const work = (): Promise<void> => this.withDecodedPixelMap(bytes, current, async (): Promise<void> => {}, position);
    if (position === undefined) await this.novelLanes[++this.serial % 2].enqueue(work);
    else await work();
  }
  private async decodeBytes(bytes: Uint8Array, admitted?: () => boolean, position?: number, preview: boolean = false,
    mangaKey?: string, digest?: string, owner?: MangaStorageChapter): Promise<ReadingBodyImagePayload> {
    const generation = this.generation;
    const current = (): boolean => generation === this.generation && admitted?.() !== false;
    this.admitBytes(bytes, current);
    const hash = digest ?? await sha256Bytes(bytes);
    const persistManga = mangaKey !== undefined && owner !== undefined;
    const targetDirectory = persistManga ? this.mangaDirectory : this.directory;
    const work = (): Promise<ReadingBodyImagePayload> =>
      this.withDecodedPixelMap(bytes, current, async (pixel: image.PixelMap, width: number, height: number, changed: boolean,
        intrinsicWidth: number, intrinsicHeight: number, regionY?: number): Promise<ReadingBodyImagePayload> => {
        const key = preview ? `${hash}-preview` : regionY === undefined ? hash : `${hash}-region-${regionY}`;
        const prefix = persistManga
          ? `${targetDirectory}/reading-body-manga-${mangaKey}-${width}x${height}`
          : `${targetDirectory}/reading-body-g${generation}-${key}-${width}x${height}`;
        const ext = changed || bytes[0] === 0x89 ? 'png' : bytes[0] === 0xff ? 'jpg' : bytes[0] === 0x52 ? 'webp' : 'img';
        const path = `${prefix}.${ext}`;
        const payload: ReadingBodyImagePayload = {
          pixelMap: undefined, fileUri: `file://${path}`, width, height, intrinsicWidth, intrinsicHeight, regionY,
          revision: `body-image-v2:${width}x${height}:${key}`,
        };
        await this.writeDisplay(path, mangaKey ?? hash, bytes, pixel, changed, current,
          persistManga ? { key: mangaKey, owner, payload, hash } : undefined);
        return payload;
      }, position, hash, preview);
    return position === undefined ? this.novelLanes[++this.serial % 2].enqueue(work) : work();
  }
  private async writeDisplay(path: string, hash: string, bytes: Uint8Array, pixel: image.PixelMap, pack: boolean,
    current: () => boolean, mangaSidecar?: { key: string; owner: MangaStorageChapter; payload: ReadingBodyImagePayload; hash: string }): Promise<void> {
    const directory = path.slice(0, path.lastIndexOf('/'));
    if (directory.length === 0) throw new Error('READING_IMAGE_DISPLAY_DIRECTORY');
    await this.writes.enqueue(async (): Promise<void> => {
      assertOperationCurrent(current);
      if (this.live(path)) { this.retain(path); return; }
      const temporary = `${directory}/.reading-body-tmp-${hash}-${++this.serial}`;
      this.writing++;
      try {
        await ensureDirectory(directory);
        if (pack) {
          const packer = image.createImagePacker();
          this.observeDiagnostic({ stage: 'body', event: 'open', resource: 'packer' });
          try {
            const file = await fs.open(temporary, fs.OpenMode.CREATE | fs.OpenMode.READ_WRITE | fs.OpenMode.TRUNC);
            try { await packer.packToFile(pixel, file.fd, { format: 'image/png', quality: 100 }); }
            finally { await fs.close(file); }
            const size = (await fs.stat(temporary)).size;
            if (size < 1 || size > MAX_READING_DISPLAY_FILE_BYTES) throw new Error('MANGA_DISPLAY_BUDGET');
            assertOperationCurrent(current);
            await fs.rename(temporary, path);
          } catch (error) {
            await unlinkIfPresent(temporary).catch((): void => { /* Clean failed packed display temp file. */ });
            throw error;
          } finally { await this.releaseNative('packer', () => packer.release()); }
        } else await publishBytes(path, temporary, bytes, current);
        if (mangaSidecar !== undefined) {
          let fileBytes: number;
          let fileHash: string;
          if (pack) {
            const packed = await readBounded(path, MAX_READING_DISPLAY_FILE_BYTES, current);
            if (packed === undefined) throw new Error('MANGA_DISPLAY_BUDGET');
            fileBytes = packed.length;
            fileHash = await sha256Bytes(packed);
          } else {
            fileBytes = bytes.length;
            fileHash = mangaSidecar.hash;
          }
          const sidecar = this.sidecar(directory, mangaSidecar.key);
          const sidecarTmp = `${directory}/.manga-display-${mangaSidecar.key}.tmp`;
          const record: MangaDisplayRecord = {
            format: 1, key: mangaSidecar.key, owner: mangaSidecar.owner, payload: mangaSidecar.payload, fileHash, fileBytes,
          };
          try {
            await publishBytes(sidecar, sidecarTmp, new util.TextEncoder().encodeInto(JSON.stringify(record)), current);
          } catch (error) {
            await unlinkIfPresent(path).catch((): void => { /* Clean orphan tile when sidecar write fails. */ });
            throw error;
          }
        }
        assertOperationCurrent(current); this.retain(path);
      } finally { this.writing--; }
    });
  }

  private async assertMangaImageMetadata(source: image.ImageSource, mimeType: string, bytes: Uint8Array,
    sha256: string, isCurrent?: () => boolean): Promise<MangaImageMetadataProof> {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(mimeType)) throw new Error('MANGA_REGION_FORMAT_UNSUPPORTED');
    const frames = await source.getFrameCount().catch((): never => { throw new Error('MANGA_REGION_METADATA_UNAVAILABLE'); });
    assertOperationCurrent(isCurrent);
    if (frames !== 1) throw new Error('MANGA_REGION_ANIMATION_UNSUPPORTED');
    const inspector = this.mangaMetadataInspector;
    if (inspector === undefined) throw new Error('MANGA_REGION_METADATA_UNAVAILABLE');
    const proofs = this.mangaMetadataProofs, key = `${sha256}:${bytes.byteLength}`;
    const current = (): boolean => inspector === this.mangaMetadataInspector && isCurrent?.() !== false;
    const cached = proofs.get(key);
    if (cached !== undefined) return cached;
    try {
      const proof = await inspector(bytes, sha256, current);
      assertOperationCurrent(current);
      const orientation = proof.orientation;
      if (proof.bytes !== bytes.byteLength || proof.sha256 !== sha256 || !/^[0-9a-f]{64}$/.test(proof.sha256) ||
        (proof.status === 'absent' ? orientation !== null : proof.status !== 'present' || orientation === null ||
          !Number.isSafeInteger(orientation) || orientation < 1 || orientation > 8)) throw new Error('MANGA_METADATA_PROOF_INVALID');
      if (proofs === this.mangaMetadataProofs) proofs.put(key, proof);
      return proof;
    } catch (_) {
      assertOperationCurrent(current);
      throw new Error('MANGA_REGION_METADATA_UNAVAILABLE');
    }
  }

  private async withDecodedPixelMap<T>(bytes: Uint8Array, current: (() => boolean) | undefined, consume: (
    map: image.PixelMap, width: number, height: number, changed: boolean, intrinsicWidth: number, intrinsicHeight: number,
    regionY?: number) => Promise<T>, position?: number, hash?: string, preview: boolean = false): Promise<T> {
    if (preview && position === undefined) throw new Error('MANGA_REGION_OUT_OF_RANGE');
    assertOperationCurrent(current);
    const buffer = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? bytes.buffer : bytes.slice().buffer;
    const source = image.createImageSource(buffer);
    if (source === undefined) throw new Error('READING_IMAGE_FORMAT_UNSUPPORTED');
    this.observeDiagnostic({ stage: 'body', event: 'open', resource: 'source' });
    let map: image.PixelMap | undefined;
    try {
      const info = await source.getImageInfo(0), size = info.size, width = size.width, height = size.height;
      if (!Number.isSafeInteger(width) || width <= 0 || !Number.isSafeInteger(height) || height <= 0 ||
        !Number.isSafeInteger(width * height)) throw new Error('READING_IMAGE_DIMENSIONS');
      const manga = position !== undefined;
      const metadata = manga ? await this.assertMangaImageMetadata(source, info.mimeType, bytes, hash ?? await sha256Bytes(bytes), current) : undefined;
      const profile = metadata?.decodeProfile, orientation = metadata?.orientation ?? 1, flippedAxes = orientation >= 5;
      this.observeDiagnostic({ stage: 'body', event: 'metadata', orientation, format: profile?.format,
        allocationClass: profile?.allocationClass, encodedWidth: profile?.encodedWidth, encodedHeight: profile?.encodedHeight });
      const naturalWidth = flippedAxes ? height : width, naturalHeight = flippedAxes ? width : height;
      const options: image.DecodingOptions = { editable: orientation !== 1 };
      let wanted: image.Size | undefined, regionY: number | undefined;
      if (position === undefined) {
        const target = this.boundedDecodeSize(width, height);
        if (width > MAX_NOVEL_IMAGE_SOURCE_DIMENSION || height > MAX_NOVEL_IMAGE_SOURCE_DIMENSION ||
          width * height * 8 + target.width * target.height * 4 > MAX_NOVEL_IMAGE_WORKING_BYTES)
          throw new ReadingImagePresentationPolicyError('READING_IMAGE_DECODE_WORKING_BUDGET');
        if (await source.getFrameCount() !== 1) throw new ReadingImagePresentationPolicyError('READING_IMAGE_FRAME_COUNT_INVALID');
        if (target.width !== width || target.height !== height) options.desiredSize = target;
      } else {
        if (!Number.isFinite(position) || position < 0 || position > 1 || naturalWidth > MAX_READING_IMAGE_DIMENSION)
          throw new Error('MANGA_REGION_OUT_OF_RANGE');
        options.desiredPixelFormat = image.PixelMapFormat.RGBA_8888;
        options.desiredDynamicRange = image.DecodingDynamicRange.SDR;
        const cropped = info.mimeType === 'image/png' || info.mimeType === 'image/jpeg';
        if (preview) {
          const target = this.boundedDecodeSize(naturalWidth, naturalHeight, 1024 * 1024, 2048);
          wanted = flippedAxes ? { width: target.height, height: target.width } : target;
          if (profile?.allocationClass === 'scanline') wanted = this.admitThumbnail(width, height, wanted);
          options.desiredSize = wanted;
          if (cropped) options.desiredRegion = { x: 0, y: 0, size };
        } else {
          const tile = Math.min(naturalHeight, 2048, Math.max(1, Math.floor(1024 * 1024 / naturalWidth)));
          regionY = Math.floor(Math.min(naturalHeight - 1, Math.floor(position * naturalHeight + 0.000001)) / tile) * tile;
          const extent = Math.min(tile, naturalHeight - regionY);
          wanted = flippedAxes ? { width: extent, height } : { width, height: extent };
          const reverse = orientation === 3 || orientation === 4 || orientation >= 7;
          const edge = reverse ? naturalHeight - regionY - extent : regionY;
          options.desiredRegion = { x: flippedAxes ? edge : 0, y: flippedAxes ? 0 : edge, size: wanted };
          if (cropped) options.desiredSize = wanted;
        }
        if (cropped) options.cropAndScaleStrategy = image.CropAndScaleStrategy.CROP_FIRST;
        this.admitMangaCodec(info, profile, options, preview);
      }
      assertOperationCurrent(current);
      this.observeDiagnostic({ stage: 'body', event: 'region',
        width: options.desiredRegion?.size.width ?? options.desiredSize?.width ?? width,
        height: options.desiredRegion?.size.height ?? options.desiredSize?.height ?? height, regionY });
      map = await source.createPixelMap(options);
      this.observeDiagnostic({ stage: 'body', event: 'open', resource: 'pixel' });
      assertOperationCurrent(current);
      const raw = await map.getImageInfo();
      if (manga) this.assertMangaPixelBudget(map, raw);
      if (wanted !== undefined && (raw.size.width !== wanted.width || raw.size.height !== wanted.height))
        throw new Error('MANGA_REGION_DECODE_MISMATCH');
      if (orientation === 2 || orientation === 4) await map.flip(orientation === 2, orientation === 4);
      else if (orientation === 3) await map.rotate(180);
      else if (flippedAxes) {
        await map.rotate(orientation === 8 ? 270 : 90);
        assertOperationCurrent(current);
        if (orientation === 5 || orientation === 7) await map.flip(orientation === 5, orientation === 7);
      }
      assertOperationCurrent(current);
      const actual = orientation === 1 ? raw : await map.getImageInfo();
      const outputWidth = actual.size.width, outputHeight = actual.size.height;
      if (manga && actual !== raw) this.assertMangaPixelBudget(map, actual);
      if (![outputWidth, outputHeight].every(value => Number.isSafeInteger(value) && value > 0 && value <= MAX_READING_IMAGE_DIMENSION) ||
        outputWidth * outputHeight > MAX_READING_IMAGE_PIXELS) throw new Error('READING_IMAGE_PIXEL_BUDGET');
      if (wanted !== undefined && (outputWidth !== (flippedAxes ? wanted.height : wanted.width) ||
        outputHeight !== (flippedAxes ? wanted.width : wanted.height))) throw new Error('MANGA_REGION_TRANSFORM_MISMATCH');
      const changed = orientation !== 1 || outputWidth !== width || outputHeight !== height;
      return await consume(map, outputWidth, outputHeight, changed, naturalWidth, naturalHeight, regionY);
    } finally {
      const owned = map;
      if (owned !== undefined) await this.releaseNative('pixel', () => owned.release());
      await this.releaseNative('source', () => source.release());
    }
  }

  private sample(scale: number): number { return scale > 0.5 ? 1 : scale > 0.25 ? 2 : scale > 0.125 ? 4 : 8; }
  private admitThumbnail(width: number, height: number, target: image.Size): image.Size {
    for (const bucket of [1, 2, 4, 8]) {
      const candidate: image.Size = { width: Math.min(target.width, Math.max(1, Math.floor(width / bucket))),
        height: Math.min(target.height, Math.max(1, Math.floor(height / bucket))) };
      const sample = this.sample(Math.max(candidate.width / width, candidate.height / height));
      if (Math.ceil(width / sample) * Math.ceil(height / sample) * 4 <= MAX_MANGA_DECODE_WORKING_BYTES) return candidate;
    }
    throw new Error('MANGA_REGION_MEMORY_BUDGET');
  }

  private admitMangaCodec(info: image.ImageInfo, profile: MangaImageDecodeProfile | undefined,
    options: image.DecodingOptions, preview: boolean): void {
    const format = info.mimeType.slice('image/'.length), width = info.size.width, height = info.size.height;
    const allocation = profile?.allocationClass;
    if (profile !== undefined && (profile.format !== format || (format !== 'webp' &&
      (profile.encodedWidth !== width || profile.encodedHeight !== height)) ||
      (format === 'webp' ? allocation !== 'fullFrame' : !['scanline', 'pngInterlaced', 'fullFrame'].includes(allocation ?? '')) ||
      (allocation === 'pngInterlaced' && format !== 'png'))) throw new Error('MANGA_REGION_METADATA_UNAVAILABLE');
    let working = format === 'jpeg' ? Math.ceil(width / 32) * 32 * Math.ceil(height / 32) * 32 * 8 :
      width * height * (format === 'webp' ? 4 : 8);
    if (allocation === 'pngInterlaced') working = width * (options.desiredRegion?.size.height ?? height) * 4;
    if (allocation === 'scanline') {
      const desired = options.desiredSize, region = options.desiredRegion?.size;
      if (region === undefined || desired === undefined) throw new Error('MANGA_REGION_METADATA_UNAVAILABLE');
      const sample = preview ? this.sample(Math.max(desired.width / width, desired.height / height)) : 1;
      working = Math.max(width * 4, preview ? Math.ceil(width / sample) * Math.ceil(height / sample) * 4 : region.width * region.height * 4);
    }
    if (!Number.isSafeInteger(working) || working <= 0 || working > MAX_MANGA_DECODE_WORKING_BYTES)
      throw new Error('MANGA_REGION_MEMORY_BUDGET');
  }

  private async releaseNative(resource: 'source' | 'pixel' | 'packer', release: () => Promise<void>): Promise<void> {
    try { await release(); this.observeDiagnostic({ stage: 'body', event: 'release', resource }); }
    catch (_) { this.observeDiagnostic({ stage: 'body', event: 'release-error', resource }); }
  }

  private assertMangaPixelBudget(map: image.PixelMap, info: image.ImageInfo): void {
    const rowBytes = map.getBytesNumberPerRow();
    const bytes = map.getPixelBytesNumber();
    const minimumRow = info.size.width * 4;
    if (info.pixelFormat !== image.PixelMapFormat.RGBA_8888 ||
      !Number.isSafeInteger(rowBytes) || rowBytes < minimumRow ||
      !Number.isSafeInteger(bytes) || bytes < minimumRow * info.size.height ||
      !Number.isSafeInteger(rowBytes * info.size.height) || rowBytes * info.size.height > MAX_MANGA_OUTPUT_BYTES || bytes > MAX_MANGA_OUTPUT_BYTES) {
      throw new Error('MANGA_REGION_MEMORY_BUDGET');
    }
  }

  private boundedDecodeSize(width: number, height: number, pixelBudget: number = MAX_READING_IMAGE_PIXELS, dimensionLimit: number = MAX_READING_IMAGE_DIMENSION): image.Size {
    const scale = Math.min(1, dimensionLimit / width, dimensionLimit / height, Math.sqrt(pixelBudget / (width * height)));
    return { width: Math.max(1, Math.floor(width * scale)), height: Math.max(1, Math.floor(height * scale)) };
  }
}
