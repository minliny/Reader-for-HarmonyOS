import { image } from '@kit.ImageKit';
import fs from '@ohos.file.fs';
import util from '@ohos.util';
import xml from '@ohos.xml';
import url from '@ohos.url';
import { AsyncSerialLane } from '../../common/AsyncSerialLane';
import type { JsonObject } from '@reader/core-harmony';
import { HttpExecuteHost } from '../network/HttpExecuteHost';
import { ensureDirectory, MAX_READING_IMAGE_BYTES, publishBytes, readBounded, sha256Bytes, sha256Text, statIfPresent, unlinkIfPresent,
  type MangaStorageChapter, type MangaStorageGrant, type MangaExternalFile } from './ReadingImageDiskCache';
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
const MAX_READING_IMAGE_DATA_URI_CHARS = Math.ceil(MAX_READING_IMAGE_BYTES / 3) * 4 + 4096;
const MAX_NOVEL_IMAGE_SOURCE_DIMENSION = 16 * 1024;
const MAX_NOVEL_IMAGE_WORKING_BYTES = 64 * 1024 * 1024;
const MAX_MANGA_DECODE_WORKING_BYTES = 32 * 1024 * 1024;
const MAX_MANGA_OUTPUT_BYTES = 4 * 1024 * 1024;
const MAX_READING_DISPLAY_FILE_BYTES = 32 * 1024 * 1024;
type MangaDisplayPriority = 'foreground' | 'chapter' | 'background' | 'download';
type MangaDisplayInventoryFile = MangaExternalFile;
interface MangaDisplayRecord {
  format: number; key: string; owner: MangaStorageChapter; payload: ReadingBodyImagePayload; fileHash: string; fileBytes: number;
}
interface ImageRead { consumers: Set<() => boolean>; promise: Promise<ReadingBodyImagePayload>; }

class MangaDisplayRetention {
  private readonly directory: string;
  private readonly live: (path: string) => boolean;
  private readonly publishing: AsyncSerialLane = new AsyncSerialLane();
  private readonly records: util.LRUCache<string, MangaDisplayRecord> = new util.LRUCache<string, MangaDisplayRecord>(128);
  private readonly active: Set<string> = new Set<string>();
  constructor(directory: string, live: (path: string) => boolean) { this.directory = directory; this.live = live; }

  key(owner: MangaStorageChapter, source: string, position: number, preview: boolean): Promise<string> {
    return sha256Text(JSON.stringify(['manga-display-v1', owner.sourceId, owner.bookId, owner.chapterId, owner.contentVersion,
      source, position, preview]));
  }
  private recordPath(key: string): string { return `${this.directory}/manga-display-${key}.json`; }
  private payloadPath(payload: ReadingBodyImagePayload, key: string): string | undefined {
    const prefix = `file://${this.directory}/reading-body-manga-${key}-`;
    return typeof payload?.fileUri === 'string' && payload.fileUri.startsWith(prefix) &&
      !payload.fileUri.slice(prefix.length).includes('/') ? payload.fileUri.slice(7) : undefined;
  }
  private async record(key: string, current: () => boolean): Promise<MangaDisplayRecord | undefined> {
    const raw = await readBounded(this.recordPath(key), 65536, current, true);
    if (raw === undefined) return undefined;
    try {
      const record = JSON.parse(util.TextDecoder.create('utf-8').decodeToString(raw)) as MangaDisplayRecord;
      const payload = record.payload, owner = record.owner;
      return record.format === 1 && record.key === key && /^[0-9a-f]{64}$/.test(record.fileHash) &&
        Number.isSafeInteger(record.fileBytes) && record.fileBytes > 0 && record.fileBytes <= MAX_READING_DISPLAY_FILE_BYTES &&
        this.payloadPath(payload, key) !== undefined &&
        [payload.width, payload.height, payload.intrinsicWidth, payload.intrinsicHeight].every(value => Number.isSafeInteger(value) && value > 0) &&
        [owner.sourceId, owner.bookId, owner.chapterId, owner.contentVersion].every(value => typeof value === 'string' && value.length > 0) ?
        record : undefined;
    } catch (_) { return undefined; }
  }
  async lookup(key: string, owner: MangaStorageChapter, current: () => boolean,
    acquire: (payload: ReadingBodyImagePayload) => void): Promise<ReadingBodyImagePayload | undefined> {
    return this.publishing.enqueue(async (): Promise<ReadingBodyImagePayload | undefined> => {
      const record = this.records.get(key) ?? await this.record(key, current);
      if (record === undefined || !sameDisplayOwner(record.owner, owner)) return undefined;
      const path = this.payloadPath(record.payload, key);
      if (path === undefined) return undefined;
      const bytes = await readBounded(path, MAX_READING_DISPLAY_FILE_BYTES, current);
      if (bytes === undefined || bytes.length !== record.fileBytes || await sha256Bytes(bytes) !== record.fileHash) return undefined;
      if (!current()) throw new Error('MANGA_RESOURCE_CANCELLED');
      this.records.put(key, record);
      acquire(record.payload);
      return record.payload;
    });
  }
  async store(key: string, owner: MangaStorageChapter, payload: ReadingBodyImagePayload, current: () => boolean): Promise<MangaDisplayInventoryFile[]> {
    return this.publishing.enqueue(async (): Promise<MangaDisplayInventoryFile[]> => {
      const path = this.payloadPath(payload, key);
      if (path === undefined) throw new Error('MANGA_DISPLAY_IDENTITY');
      const bytes = await readBounded(path, MAX_READING_DISPLAY_FILE_BYTES, current);
      if (bytes === undefined) throw new Error('MANGA_DISPLAY_BUDGET');
      const record: MangaDisplayRecord = { format: 1, key, owner, payload, fileHash: await sha256Bytes(bytes), fileBytes: bytes.length };
      const destination = this.recordPath(key), temporary = `${this.directory}/.manga-display-${key}.tmp`;
      this.active.add(temporary);
      try {
        await publishBytes(destination, temporary, new util.TextEncoder().encodeInto(JSON.stringify(record)), current);
        this.records.put(key, record);
      } finally { this.active.delete(temporary); }
      return [{ path, owners: [owner], live: this.live(path) }, { path: destination, owners: [owner], live: this.live(path) }];
    });
  }
  private async names(): Promise<string[]> {
    return (await statIfPresent(this.directory))?.isDirectory() === true ? fs.listFile(this.directory) : [];
  }
  private async readInventory(): Promise<MangaDisplayInventoryFile[]> {
    const names = await this.names(), owners = new Map<string, MangaStorageChapter>();
    const leased = new Set<string>();
    for (const name of names) {
      const key = /^manga-display-([0-9a-f]{64})\.json$/.exec(name)?.[1];
      if (key === undefined) continue;
      const found = await this.record(key, (): boolean => true);
      if (found === undefined) continue;
      const path = this.payloadPath(found.payload, key);
      if (path === undefined) continue;
      owners.set(path, found.owner); owners.set(this.recordPath(key), found.owner);
      if (this.live(path)) leased.add(this.recordPath(key));
    }
    return names.map(name => {
      const path = `${this.directory}/${name}`, owner = owners.get(path);
      const file: MangaDisplayInventoryFile = { path, owners: owner === undefined ? [] : [owner],
        live: this.live(path) || this.active.has(path) || leased.has(path) };
      return file;
    });
  }
  inventory(): Promise<MangaDisplayInventoryFile[]> {
    return this.publishing.enqueue(() => this.readInventory());
  }
  async remove(owner: MangaStorageChapter, files: MangaDisplayInventoryFile[], current: () => Promise<boolean>): Promise<boolean> {
    return this.publishing.enqueue(async (): Promise<boolean> => {
      const snapshot = await this.readInventory();
      const selected = snapshot.filter(file => files.some(old => old.path === file.path));
      if (selected.some(file => file.live || file.owners.length !== 1 || !sameDisplayOwner(owner, file.owners[0]))) return false;
      for (const file of selected.filter(item => !item.path.endsWith('.json')).concat(selected.filter(item => item.path.endsWith('.json')))) {
        if (!await current() || this.live(file.path)) return false;
        await unlinkIfPresent(file.path);
      }
      this.records.clear();
      return true;
    });
  }
  async clearOrphans(current: () => boolean): Promise<number> {
    return this.publishing.enqueue(async (): Promise<number> => {
      let removed = 0;
      for (const file of await this.readInventory()) {
        if (!current()) return removed;
        const name = file.path.slice(this.directory.length + 1);
        if (!file.live && file.owners.length === 0 && /^\.(reading-body-tmp-|manga-display-)[0-9a-f]{64}(?:-[0-9]+|\.tmp)$/.test(name) &&
          !this.live(file.path)) {
          await unlinkIfPresent(file.path);
          removed++;
        }
      }
      return removed;
    });
  }
}
function sameDisplayOwner(left: MangaStorageChapter, right: MangaStorageChapter): boolean {
  return left.sourceId === right.sourceId && left.bookId === right.bookId && left.chapterId === right.chapterId &&
    left.contentVersion === right.contentVersion;
}

export class ReadingBodyImageHost {
  static readonly instance: ReadingBodyImageHost = new ReadingBodyImageHost();
  private readonly displayFileReferences: Map<string, number> = new Map<string, number>();
  private readonly writes: AsyncSerialLane = new AsyncSerialLane();
  private readonly novelLanes: AsyncSerialLane[] = [new AsyncSerialLane(), new AsyncSerialLane()];
  private readonly resourceReads: Map<string, ImageRead> = new Map<string, ImageRead>();
  private readonly liveWrites: Set<string> = new Set<string>();
  private readonly removals: Map<string, Promise<void>> = new Map<string, Promise<void>>();
  private serial: number = 0;
  private generation: number = 0;
  private directory: string = '';
  private mangaDirectory: string = '';
  private retention: MangaDisplayRetention | undefined;
  private diagnosticObserver: MangaPlatformObserver | undefined;
  private mangaMetadataInspector: MangaImageMetadataInspector | undefined;
  private readonly mangaMetadataProofs: util.LRUCache<string, MangaImageMetadataProof> = new util.LRUCache<string, MangaImageMetadataProof>(128);
  private mangaMetadataProofEpoch: number = 0;
  private mangaMetadataGeneration: number = 0;
  private reserve: ((chapter: MangaStorageChapter, bytes: number, priority: MangaDisplayPriority) => Promise<{ release(): void }>) | undefined;
  private publish: ((files?: MangaDisplayInventoryFile[]) => Promise<void>) | undefined;

  attachDiagnosticObserver(observer: MangaPlatformObserver, debug: boolean = false, mode: string = ''): () => void {
    if (!debug || mode !== 'debug' || this.diagnosticObserver !== undefined) throw new Error('MANGA_DIAGNOSTIC_UNAVAILABLE');
    this.diagnosticObserver = observer;
    return (): void => { if (this.diagnosticObserver === observer) this.diagnosticObserver = undefined; };
  }
  diagnosticState(debug: boolean = false, mode: string = ''): MangaBodyDiagnosticState {
    if (!debug || mode !== 'debug') throw new Error('MANGA_DIAGNOSTIC_UNAVAILABLE');
    let leases = 0;
    for (const count of this.displayFileReferences.values()) leases += count;
    return { files: this.displayFileReferences.size, leases, writes: this.liveWrites.size, removals: this.removals.size, reads: this.resourceReads.size };
  }
  private observeDiagnostic(event: MangaPlatformObservation): void {
    try { this.diagnosticObserver?.(event); } catch (_) { /* Diagnostic consumers do not own display work. */ }
  }
  setMangaMetadataInspector(inspector?: MangaImageMetadataInspector): void {
    this.mangaMetadataGeneration++; this.trimMangaMetadataProofs();
    this.mangaMetadataInspector = inspector;
  }
  trimMangaMetadataProofs(): void { this.mangaMetadataProofEpoch++; this.mangaMetadataProofs.clear(); }
  setMangaDisplayReserve(reserve: (chapter: MangaStorageChapter, bytes: number, priority: MangaDisplayPriority) => Promise<{ release(): void }>): void {
    this.reserve = reserve;
  }
  setMangaDisplayPublication(publish: (files?: MangaDisplayInventoryFile[]) => Promise<void>): void { this.publish = publish; }
  configureDisplayCache(cacheDir: string): void {
    if (cacheDir.trim().length === 0) throw new Error('READING_IMAGE_DISPLAY_DIRECTORY');
    this.releaseAllDisplayFiles();
    this.directory = `${cacheDir}/reader-body-display-v1`;
    this.configureRetention(this.directory);
  }
  configureMangaDisplayCache(filesDir: string): void {
    if (filesDir.trim().length === 0) throw new Error('MANGA_DISPLAY_DIRECTORY_REQUIRED');
    this.configureRetention(`${filesDir}/reader-manga-display-v1`);
  }
  private configureRetention(directory: string): void {
    this.mangaDirectory = directory;
    this.retention = new MangaDisplayRetention(directory, (path: string): boolean =>
      this.displayFileReferences.has(path) || this.liveWrites.has(path));
  }
  async mangaDisplayInventory(): Promise<MangaDisplayInventoryFile[]> { return this.retention?.inventory() ?? []; }
  async removeMangaDisplay(grant: MangaStorageGrant, files: MangaDisplayInventoryFile[]): Promise<boolean> {
    return this.retention?.remove(grant, files, async (): Promise<boolean> => true) ?? true;
  }
  async removeMangaDerived(owner: MangaStorageChapter, files: MangaDisplayInventoryFile[], current: () => Promise<boolean>): Promise<boolean> {
    return this.retention?.remove(owner, files, current) ?? true;
  }
  async clearOrphanMangaDisplay(current?: () => boolean): Promise<number> {
    return this.retention?.clearOrphans(current ?? ((): boolean => true)) ?? 0;
  }

  async loadMangaBytes(bytes: Uint8Array, owner: MangaStorageChapter, admitted?: () => boolean, position: number = 0,
    preview: boolean = false, priority: MangaDisplayPriority = 'foreground', digest?: string): Promise<ReadingBodyImagePayload> {
    const generation = this.generation, retention = this.retention, reserve = this.reserve;
    const current = (): boolean => generation === this.generation && retention === this.retention && reserve === this.reserve && admitted?.() !== false;
    this.assertCurrent(current);
    if (bytes.length === 0 || bytes.length > MAX_READING_IMAGE_BYTES) throw new Error('READING_IMAGE_DECODE_BUDGET');
    if (retention === undefined) throw new Error('MANGA_DISPLAY_UNAVAILABLE');
    const hash = digest ?? await sha256Bytes(bytes);
    const key = await retention.key(owner, hash, position, preview);
    const cached = await retention.lookup(key, owner, current, (payload: ReadingBodyImagePayload): void => this.retain(payload.fileUri.slice(7)));
    if (cached !== undefined) return cached;
    this.assertCurrent(current);
    const reservation = await reserve?.(owner, Math.max(bytes.length, MAX_MANGA_OUTPUT_BYTES) + 65536, priority);
    let payload: ReadingBodyImagePayload | undefined;
    try {
      payload = await this.decodeBytes(bytes, current, position, preview, key, hash);
      const files = await retention.store(key, owner, payload, current);
      await this.publish?.(files);
      this.assertCurrent(current);
      return payload;
    } catch (error) {
      if (payload !== undefined) this.release(payload.fileUri);
      await this.publish?.();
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

  async fetchRequestBytes(
    request: JsonObject,
    isCurrent?: () => boolean,
    maxBytes: number = MAX_READING_IMAGE_BYTES,
    beforeHttp?: () => void,
  ): Promise<Uint8Array> {
    this.assertCurrent(isCurrent);
    if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > MAX_READING_IMAGE_BYTES) throw new Error('READING_IMAGE_DECODE_BUDGET');
    beforeHttp?.();
    const response = await HttpExecuteHost.instance.executeBytes(
      request,
      maxBytes,
      undefined,
      (): boolean => isCurrent !== undefined && !isCurrent(),
    );
    this.assertCurrent(isCurrent);
    const status = response['status'];
    if (typeof status !== 'number' || !Number.isSafeInteger(status) || status < 200 || status >= 300) {
      throw readingImageHttpError(typeof status === 'number' && Number.isSafeInteger(status) ? status : 0,
        response.headers, response.bytes, typeof request['url'] === 'string' ? request['url'] : '');
    }
    const bytes = response.bytes;
    this.assertCurrent(isCurrent);
    if (bytes.length > maxBytes && maxBytes < MAX_READING_IMAGE_BYTES) throw new Error('READING_IMAGE_DECODE_BUDGET');
    if (bytes.length === 0 || bytes.length > maxBytes) {
      throw new Error(`reading body image must contain 1..${maxBytes} bytes`);
    }
    return bytes;
  }

  async loadDataUri(value: string, isCurrent?: () => boolean): Promise<ReadingBodyImagePayload> {
    return this.decodeBytes(this.readDataUriBytes(value, isCurrent), isCurrent);
  }

  readDataUriBytes(value: string, isCurrent?: () => boolean, maxBytes: number = MAX_READING_IMAGE_BYTES): Uint8Array {
    this.assertCurrent(isCurrent);
    if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > MAX_READING_IMAGE_BYTES) throw new Error('READING_IMAGE_DECODE_BUDGET');
    const maxChars = Math.min(MAX_READING_IMAGE_DATA_URI_CHARS, Math.ceil(maxBytes / 3) * 4 + 4096);
    if (value.length > maxChars && maxBytes < MAX_READING_IMAGE_BYTES) throw new Error('READING_IMAGE_DECODE_BUDGET');
    if (value.length > maxChars) {
      throw new Error(`reading body image data URI exceeds ${MAX_READING_IMAGE_BYTES} byte limit`);
    }
    const match = /^data:(image\/[a-z0-9.+-]+);base64,([\s\S]+)$/i.exec(value.trim());
    if (match === null) {
      throw new Error('reading body image data URI must be base64 image data');
    }
    if (match[2].length > maxChars) {
      throw new Error(`reading body image data URI exceeds ${MAX_READING_IMAGE_BYTES} byte limit`);
    }
    const bytes = new util.Base64Helper().decodeSync(match[2], util.Type.MIME);
    this.assertCurrent(isCurrent);
    if (bytes.length > maxBytes && maxBytes < MAX_READING_IMAGE_BYTES) throw new Error('READING_IMAGE_DECODE_BUDGET');
    if (bytes.length === 0 || bytes.length > maxBytes) throw new Error('reading body image data URI byte limit');
    return bytes;
  }

  async loadBytes(bytes: Uint8Array, isCurrent?: () => boolean, mangaPosition?: number, mangaPreview: boolean = false): Promise<ReadingBodyImagePayload> {
    return this.decodeBytes(bytes, isCurrent, mangaPosition, mangaPreview);
  }


  async loadResource(key: string, readBytes: (current: () => boolean) => Promise<Uint8Array>, admitted?: () => boolean): Promise<ReadingBodyImagePayload> {
    const generation = this.generation;
    const current = (): boolean => generation === this.generation && admitted?.() !== false;
    this.assertCurrent(current);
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
      this.assertCurrent(current);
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
  private retain(path: string): void {
    this.displayFileReferences.set(path, (this.displayFileReferences.get(path) ?? 0) + 1);
  }
  retainMangaDisplay(payload: ReadingBodyImagePayload): ReadingBodyImagePayload | undefined {
    const path = payload.fileUri.slice(7);
    if (payload.pixelMap !== undefined || !this.displayFileReferences.has(path)) return undefined;
    this.retain(path);
    return payload;
  }
  release(uri: string, map?: image.PixelMap): void {
    if (map !== undefined) void map.release().catch((): void => {});
    if (!uri.startsWith('file://')) return;
    const path = uri.slice(7), count = this.displayFileReferences.get(path);
    if (count === undefined) return;
    if (count > 1) this.displayFileReferences.set(path, count - 1);
    else {
      this.displayFileReferences.delete(path);
      if (!path.startsWith(`${this.mangaDirectory}/reading-body-manga-`)) this.remove(path);
    }
  }
  releaseAllDisplayFiles(): void {
    this.generation++; this.mangaMetadataGeneration++; this.trimMangaMetadataProofs(); this.resourceReads.clear();
    for (const path of this.displayFileReferences.keys())
      if (!path.startsWith(`${this.mangaDirectory}/reading-body-manga-`)) this.remove(path);
    this.displayFileReferences.clear();
  }
  private remove(path: string): void {
    const task = this.writes.enqueue(async (): Promise<void> => {
      if (!this.displayFileReferences.has(path)) await unlinkIfPresent(path);
    }).catch((): void => {});
    this.removals.set(path, task);
    void task.then((): void => { if (this.removals.get(path) === task) this.removals.delete(path); });
  }
  private assertCurrent(current?: () => boolean): void {
    if (current?.() === false) throw new Error('MANGA_RESOURCE_CANCELLED');
  }

  async validateBytes(bytes: Uint8Array, current?: () => boolean, position?: number): Promise<void> {
    this.assertCurrent(current);
    if (bytes.length < 1 || bytes.length > MAX_READING_IMAGE_BYTES) throw new Error('READING_IMAGE_DECODE_BUDGET');
    const work = (): Promise<void> => this.withDecodedPixelMap(bytes, current, async (): Promise<void> => {}, position);
    if (position === undefined) await this.novelLanes[++this.serial % 2].enqueue(work);
    else await work();
  }
  private async decodeBytes(bytes: Uint8Array, admitted?: () => boolean, position?: number, preview: boolean = false,
    mangaKey?: string, digest?: string): Promise<ReadingBodyImagePayload> {
    const generation = this.generation;
    const current = (): boolean => generation === this.generation && admitted?.() !== false;
    this.assertCurrent(current);
    if (bytes.length < 1 || bytes.length > MAX_READING_IMAGE_BYTES) throw new Error('READING_IMAGE_DECODE_BUDGET');
    const hash = digest ?? await sha256Bytes(bytes);
    const work = (): Promise<ReadingBodyImagePayload> =>
      this.withDecodedPixelMap(bytes, current, async (pixel: image.PixelMap, width: number, height: number, changed: boolean,
        intrinsicWidth: number, intrinsicHeight: number, regionY?: number): Promise<ReadingBodyImagePayload> => {
        const key = preview ? `${hash}-preview` : regionY === undefined ? hash : `${hash}-region-${regionY}`;
        const prefix = mangaKey === undefined ? `${this.directory}/reading-body-g${generation}-${width}x${height}-${key}` :
          `${this.mangaDirectory}/reading-body-manga-${mangaKey}-${width}x${height}`;
        const ext = changed || bytes[0] === 0x89 ? 'png' : bytes[0] === 0xff ? 'jpg' : bytes[0] === 0x52 ? 'webp' : 'img';
        const path = `${prefix}.${ext}`;
        await this.writeDisplay(path, mangaKey ?? hash, bytes, pixel, changed, current);
        return { pixelMap: undefined, fileUri: `file://${path}`, width, height, intrinsicWidth, intrinsicHeight, regionY,
          revision: `body-image-v2:${width}x${height}:${key}` };
      }, position, hash, preview);
    return position === undefined ? this.novelLanes[++this.serial % 2].enqueue(work) : work();
  }
  private async writeDisplay(path: string, hash: string, bytes: Uint8Array, pixel: image.PixelMap, pack: boolean,
    current: () => boolean): Promise<void> {
    const directory = path.slice(0, path.lastIndexOf('/'));
    if (directory.length === 0) throw new Error('READING_IMAGE_DISPLAY_DIRECTORY');
    await this.writes.enqueue(async (): Promise<void> => {
      this.assertCurrent(current);
      if (this.displayFileReferences.has(path)) { this.retain(path); return; }
      const temporary = `${directory}/.reading-body-tmp-${hash}-${++this.serial}`;
      this.liveWrites.add(path); this.liveWrites.add(temporary);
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
            this.assertCurrent(current);
            await fs.rename(temporary, path);
          } catch (error) {
            await unlinkIfPresent(temporary).catch((): void => {});
            throw error;
          } finally { await this.releaseNative('packer', () => packer.release()); }
        } else await publishBytes(path, temporary, bytes, current);
        this.assertCurrent(current); this.retain(path);
      } finally { this.liveWrites.delete(path); this.liveWrites.delete(temporary); }
    });
  }

  private async assertMangaImageMetadata(source: image.ImageSource, mimeType: string, bytes: Uint8Array,
    sha256: string, isCurrent?: () => boolean): Promise<MangaImageMetadataProof> {
    if (mimeType !== 'image/jpeg' && mimeType !== 'image/png' && mimeType !== 'image/webp') throw new Error('MANGA_REGION_FORMAT_UNSUPPORTED');
    let frames: number;
    try {
      frames = await source.getFrameCount();
      this.assertCurrent(isCurrent);
    } catch (error) {
      this.assertCurrent(isCurrent);
      throw new Error('MANGA_REGION_METADATA_UNAVAILABLE');
    }
    if (!Number.isSafeInteger(frames) || frames !== 1) throw new Error('MANGA_REGION_ANIMATION_UNSUPPORTED');
    const inspector = this.mangaMetadataInspector;
    if (inspector === undefined) throw new Error('MANGA_REGION_METADATA_UNAVAILABLE');
    const generation = this.mangaMetadataGeneration;
    const proofEpoch = this.mangaMetadataProofEpoch;
    const current = (): boolean => generation === this.mangaMetadataGeneration && isCurrent?.() !== false;
    const key = `${sha256}:${bytes.byteLength}`;
    try {
      this.assertCurrent(current);
      let proof = this.mangaMetadataProofs?.get(key);
      if (proof === undefined) {
        proof = await inspector(bytes, sha256, current);
        this.assertCurrent(current);
        if (proof.bytes !== bytes.byteLength || proof.sha256 !== sha256 || !/^[0-9a-f]{64}$/.test(proof.sha256) ||
          (proof.status !== 'present' && proof.status !== 'absent') ||
          (proof.status === 'absent' && proof.orientation !== null) ||
          (proof.orientation !== null && (!Number.isSafeInteger(proof.orientation) || proof.orientation < 1 || proof.orientation > 8))) throw new Error('MANGA_METADATA_PROOF_INVALID');
        if (proofEpoch === this.mangaMetadataProofEpoch) this.mangaMetadataProofs?.put(key, proof);
      }
      return proof;
    } catch (error) {
      this.assertCurrent(current);
      throw new Error('MANGA_REGION_METADATA_UNAVAILABLE');
    } finally {
      if (!current()) this.mangaMetadataProofs?.remove(key);
    }
  }

  private async withDecodedPixelMap<T>(bytes: Uint8Array, current: (() => boolean) | undefined, consume: (
    map: image.PixelMap, width: number, height: number, changed: boolean, intrinsicWidth: number, intrinsicHeight: number,
    regionY?: number) => Promise<T>, position?: number, hash?: string, preview: boolean = false): Promise<T> {
    if (preview && position === undefined) throw new Error('MANGA_REGION_OUT_OF_RANGE');
    this.assertCurrent(current);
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
          if (flippedAxes) {
            wanted = { width: extent, height };
            options.desiredRegion = { x: orientation >= 7 ? width - regionY - extent : regionY, y: 0, size: wanted };
          } else {
            wanted = { width, height: extent };
            options.desiredRegion = { x: 0, y: orientation === 3 || orientation === 4 ? height - regionY - extent : regionY, size: wanted };
          }
          if (cropped) options.desiredSize = wanted;
        }
        if (cropped) options.cropAndScaleStrategy = image.CropAndScaleStrategy.CROP_FIRST;
        this.admitMangaCodec(info, profile, options, preview);
      }
      this.assertCurrent(current);
      this.observeDiagnostic({ stage: 'body', event: 'region',
        width: options.desiredRegion?.size.width ?? options.desiredSize?.width ?? width,
        height: options.desiredRegion?.size.height ?? options.desiredSize?.height ?? height, regionY });
      map = await source.createPixelMap(options);
      this.observeDiagnostic({ stage: 'body', event: 'open', resource: 'pixel' });
      this.assertCurrent(current);
      const raw = await map.getImageInfo();
      if (manga) this.assertMangaPixelBudget(map, raw);
      if (wanted !== undefined && (raw.size.width !== wanted.width || raw.size.height !== wanted.height))
        throw new Error('MANGA_REGION_DECODE_MISMATCH');
      if (orientation === 2 || orientation === 4) await map.flip(orientation === 2, orientation === 4);
      else if (orientation === 3) await map.rotate(180);
      else if (flippedAxes) {
        await map.rotate(orientation === 8 ? 270 : 90);
        this.assertCurrent(current);
        if (orientation === 5 || orientation === 7) await map.flip(orientation === 5, orientation === 7);
      }
      this.assertCurrent(current);
      const actual = orientation === 1 ? raw : await map.getImageInfo();
      const outputWidth = actual.size.width, outputHeight = actual.size.height;
      if (manga) this.assertMangaPixelBudget(map, actual);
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
    const dimensionScale = Math.min(
      1,
      dimensionLimit / width,
      dimensionLimit / height,
    );
    const pixelScale = Math.min(1, Math.sqrt(pixelBudget / (width * height)));
    const scale = Math.min(dimensionScale, pixelScale);
    return {
      width: Math.max(1, Math.floor(width * scale)),
      height: Math.max(1, Math.floor(height * scale)),
    };
  }

  /** Configure and recover the app-cache directory used for display files. */
}

/** Response diagnostics only. Never retain an image URL, cookie or error body. */
class ReadingImageHttpError extends Error {
  readonly status: number;
  constructor(code: string, status: number) { super(code); this.status = status; }
}

function header(headers: Record<string, string>, name: string): string {
  for (const key of Object.keys(headers)) if (key.toLowerCase() === name) return headers[key];
  return '';
}

function signedRequest(requestUrl: string): boolean {
  try {
    const query = url.URL.parseURL(requestUrl).params;
    return (query.has('X-Amz-Signature') && query.has('X-Amz-Credential')) ||
      (query.has('X-Goog-Signature') && query.has('X-Goog-Credential')) ||
      (query.has('Signature') && query.has('Expires') && (query.has('Key-Pair-Id') || query.has('AWSAccessKeyId')));
  } catch (_) { return false; }
}

/** Use the platform XML parser for the documented object-storage Error envelope.
 * Bounded input, no DTD; absence/malformed/ambiguous data never permits refresh. */
function expiredEnvelope(headers: Record<string, string>, bytes: Uint8Array): boolean {
  if (bytes.length === 0 || bytes.length > 8192) return false;
  const contentType = header(headers, 'content-type').split(';')[0].trim().toLowerCase();
  if (contentType !== 'application/xml' && contentType !== 'text/xml') return false;
  let code = ''; let message = ''; let codes = 0; let messages = 0;
  try {
    const parser = new xml.XmlPullParser(bytes.slice().buffer, 'UTF-8');
    parser.parseXml({ supportDoctype: false, ignoreNameSpace: false,
      tagValueCallbackFunction: (name: string, value: string): boolean => {
        if (name === 'Code') { code = value.trim(); codes++; }
        if (name === 'Message') { message = value.trim(); messages++; }
        return codes <= 1 && messages <= 1;
      } });
    return codes === 1 && messages <= 1 && (code === 'RequestExpired' || code === 'ExpiredToken' ||
      (code === 'AccessDenied' && message === 'Request has expired'));
  } catch (_) { return false; }
}

function readingImageHttpError(status: number, headers: Record<string, string>, bytes: Uint8Array,
  requestUrl: string): ReadingImageHttpError {
  if (status === 401) return new ReadingImageHttpError('READING_IMAGE_AUTH_REQUIRED', status);
  const serviceCode = header(headers, 'x-amz-error-code');
  if ((status === 400 || status === 403) && signedRequest(requestUrl) &&
    (serviceCode === 'RequestExpired' || serviceCode === 'ExpiredToken' || expiredEnvelope(headers, bytes))) {
    return new ReadingImageHttpError('READING_IMAGE_SIGNATURE_EXPIRED', status);
  }
  if (status === 403) return new ReadingImageHttpError(header(headers, 'www-authenticate').trim().length > 0 ?
    'READING_IMAGE_AUTH_REQUIRED' : 'READING_IMAGE_ACCESS_DENIED', status);
  if (status === 429) return new ReadingImageHttpError('READING_IMAGE_RATE_LIMITED', status);
  return new ReadingImageHttpError('READING_IMAGE_HTTP_FAILED', status);
}
