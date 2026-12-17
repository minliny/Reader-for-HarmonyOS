import { image } from '@kit.ImageKit';
import { AsyncSerialLane } from '../../common/AsyncSerialLane';
import { publishCoreResponseAsset } from '../network/HttpTransportPolicy';
import { CoverDecodeTransferStore } from './CoverDecodeTransferStore';
import type { JsonObject, ReaderCoreAssetBridge, ReaderCoreErrorEvent, ReaderCoreHostRequestEvent, ReaderCoreResultEvent } from '@reader/core-harmony';
import type { MangaImageMetadataProof, MangaImageDecodeProfile } from './ReadingBodyImageHost';

const MAX_BYTES = 16 * 1024 * 1024;
const CHUNK = 1024 * 1024;
type MangaGraphicsPriority = 'foreground' | 'background';
type ImagePhase = 'new' | 'fetching' | 'uploading' | 'uploaded' | 'downloading' | 'complete';
interface ImageTransfer {
  inspect: boolean;
  identity: string;
  current: () => boolean;
  phase: ImagePhase;
  bytes?: Uint8Array;
  requestId?: number;
  limit?: number;
  graphics?: boolean;
  priority?: MangaGraphicsPriority;
  failure?: Error;
}
interface CoverTransfer {
  transferId: string;
  requestId?: number;
  limit?: number;
  phase: 'fetching' | 'uploading' | 'uploaded' | 'downloading' | 'complete';
  failure?: Error;
}
export interface MangaImageDecodeTransport {
  fetch(request: JsonObject, current: () => boolean, maxBytes: number): Promise<Uint8Array>;
}
type ImageRpc = (params: JsonObject) => Promise<ReaderCoreResultEvent>;

function requireImageCurrent(current: () => boolean): void {
  if (!current()) throw new Error('MANGA_DECODE_CANCELLED');
}
function requireCoverCurrent(current: () => boolean): void {
  if (!current()) throw new Error('COVER_DECODE_CANCELLED');
}
function decodeProfile(raw: unknown): MangaImageDecodeProfile | undefined {
  if (raw === undefined) return undefined;
  const row = object(raw, 'MANGA_INSPECT_RECEIPT'), format = row['format'], allocation = row['allocationClass'];
  const width = row['encodedWidth'], height = row['encodedHeight'];
  if ((format !== 'jpeg' && format !== 'png' && format !== 'webp') ||
    (allocation !== 'scanline' && allocation !== 'pngInterlaced' && allocation !== 'fullFrame') ||
    (format === 'webp' && allocation !== 'fullFrame') || (allocation === 'pngInterlaced' && format !== 'png') ||
    ((format !== 'webp' || width !== undefined) && !integer(width)) ||
    ((format !== 'webp' || height !== undefined) && !integer(height))) throw new Error('MANGA_INSPECT_RECEIPT');
  return { format, allocationClass: allocation, encodedWidth: width as number | undefined, encodedHeight: height as number | undefined };
}
function decodeError(error: unknown): unknown {
  const details = (error as Error & { event?: ReaderCoreErrorEvent })?.event?.error.details;
  if (details?.['reason'] === 'imageDecodeBudget') return new Error('READING_IMAGE_DECODE_BUDGET');
  const status = details?.['httpStatus'];
  if (details?.['category'] !== 'SOURCE_HTTP_FAILED' || typeof status !== 'number' || status < 400 || status > 599) return error;
  return new Error(status === 401 ? 'READING_IMAGE_AUTH_REQUIRED' : status === 403 ? 'READING_IMAGE_ACCESS_DENIED' :
    status === 429 ? 'READING_IMAGE_RATE_LIMITED' : 'READING_IMAGE_HTTP_FAILED');
}

/** One owner admits the pinned Core asset phases and the matching receipts. */
export class MangaImageTransferHost {
  static readonly instance: MangaImageTransferHost = new MangaImageTransferHost();
  readonly coverStore: CoverDecodeTransferStore = new CoverDecodeTransferStore();
  private readonly pending: Map<string, ImageTransfer> = new Map<string, ImageTransfer>();
  private readonly coverPending: Map<string, CoverTransfer> = new Map<string, CoverTransfer>();
  private sequence: number = 0;
  private async use<T>(transfer: ImageTransfer, run: (id: string) => Promise<T>): Promise<T> {
    requireImageCurrent(transfer.current);
    const count = Array.from(this.pending.values()).filter(item => item.inspect === transfer.inspect).length;
    const capacity = transfer.inspect ? 4 : transfer.priority === 'background' ? 2 : 3;
    if (count >= capacity) throw new Error(transfer.inspect ? 'MANGA_INSPECT_CAPACITY' : 'MANGA_DECODE_CAPACITY');
    const id = `manga-${transfer.inspect ? 'inspect' : 'decode'}-${++this.sequence}`;
    this.pending.set(id, transfer);
    try { return await run(id); } finally { this.pending.delete(id); }
  }
  private owns(id: unknown, transfer: ImageTransfer): boolean {
    return typeof id === 'string' && this.pending.get(id) === transfer && transfer.current();
  }
  async prepare(params: JsonObject, request: ImageRpc, current: () => boolean,
    priority: MangaGraphicsPriority = 'foreground'): Promise<Uint8Array> {
    const resource = params['resourceRef'];
    if (typeof resource !== 'string' || resource.length === 0) throw new Error('MANGA_DECODE_IDENTITY');
    const transfer: ImageTransfer = { inspect: false, identity: resource, current, priority, phase: 'new' };
    return this.use(transfer, async (id: string): Promise<Uint8Array> => {
      try {
        const wire: JsonObject = { transferId: id };
        for (const key of Object.keys(params)) if (key !== 'transferId') wire[key] = params[key];
        const { data, requestId } = await request(wire);
        if (transfer.limit !== undefined && typeof data['bytes'] === 'number' && data['bytes'] > transfer.limit) this.rejectBudget(transfer);
        if (!this.owns(id, transfer) || transfer.phase !== 'complete' || transfer.bytes === undefined ||
          requestId !== transfer.requestId || data['prepared'] !== true || data['transferId'] !== id ||
          data['resourceRef'] !== resource || data['bytes'] !== transfer.bytes.length) throw new Error('MANGA_DECODE_RECEIPT');
        return transfer.bytes;
      } catch (error) { throw transfer.failure ?? decodeError(error); }
    });
  }
  async inspect(bytes: Uint8Array, sha256: string, request: ImageRpc, current: () => boolean): Promise<MangaImageMetadataProof> {
    if (bytes.length < 1 || bytes.length > MAX_BYTES || !/^[0-9a-f]{64}$/.test(sha256)) throw new Error('MANGA_INSPECT_IDENTITY');
    const transfer: ImageTransfer = { inspect: true, identity: sha256, bytes, current, phase: 'new' };
    return this.use(transfer, async (transferId: string): Promise<MangaImageMetadataProof> => {
      const { data, requestId } = await request({ transferId, sha256, bytes: bytes.length });
      const status = data['status'], orientation = data['orientation'];
      if (!this.owns(transferId, transfer) || requestId !== transfer.requestId || transfer.phase !== 'uploaded' ||
        data['transferId'] !== transferId || data['sha256'] !== sha256 || data['bytes'] !== bytes.length ||
        (status !== 'present' && status !== 'absent') || (status === 'absent' ? orientation !== null : !integer(orientation) || orientation > 8))
        throw new Error('MANGA_INSPECT_RECEIPT');
      return { status, orientation: orientation as number | null, sha256, bytes: bytes.length, transferId, decodeProfile: decodeProfile(data['decodeProfile']) };
    });
  }
  cancel(event: ReaderCoreHostRequestEvent): void {
    const id = event.params['transferId'];
    if (typeof id !== 'string') return;
    const cover = this.coverPending.get(id);
    if (cover !== undefined && (cover.requestId === undefined || cover.requestId === event.requestId)) {
      this.coverPending.delete(id);
    }
    const owner = this.pending.get(id);
    if (owner?.requestId === undefined || owner.requestId === event.requestId) this.pending.delete(id);
  }
  /** Releases one cover slot when Core fails or cancels between the two host
   * stages, or when the gateway/caller abandons the transfer. Deleting the map
   * entry makes any in-flight stage check fail closed. */
  releaseCoverPending(transferId: string): void {
    const transfer = this.coverPending.get(transferId);
    if (transfer === undefined) return;
    this.coverPending.delete(transferId);
    if (transfer.failure === undefined) transfer.failure = new Error('COVER_DECODE_CANCELLED');
  }
  /** Teardown release for every cover slot, including transfers with no active
   * Core host request to cancel. */
  releaseAllCoverPending(): void {
    const transfers = Array.from(this.coverPending.values());
    this.coverPending.clear();
    for (const transfer of transfers) {
      if (transfer.failure === undefined) transfer.failure = new Error('COVER_DECODE_CANCELLED');
    }
  }
  async handle(event: ReaderCoreHostRequestEvent, bridge: ReaderCoreAssetBridge, transport?: MangaImageDecodeTransport): Promise<JsonObject> {
    const { params, requestId } = event, id = params['transferId'], stage = params['stage'];
    if (stage === 'coverInput' || stage === 'coverOutput') return this.handleCover(event, bridge, transport);
    const transfer = typeof id === 'string' ? this.pending.get(id) : undefined;
    if (transfer === undefined || (transfer.requestId !== undefined && transfer.requestId !== requestId)) throw new Error('MANGA_DECODE_OWNER');
    const current = (): boolean => this.owns(id, transfer);
    requireImageCurrent(current);
    if (transfer.inspect) {
      const bytes = transfer.bytes;
      if (bytes === undefined || transfer.phase !== 'new' || stage !== 'inspectInput' || params['sha256'] !== transfer.identity ||
        params['bytes'] !== bytes.length || params['maxBytes'] !== MAX_BYTES) throw new Error('MANGA_INSPECT_OWNER');
      return this.upload(event, bridge, transfer, bytes, current);
    }
    if (transport === undefined || params['resourceRef'] !== transfer.identity) throw new Error('MANGA_DECODE_OWNER');
    if (stage === 'input') {
      const limit = params['maxBytes'];
      if (transfer.phase !== 'new' || (limit !== MAX_BYTES && limit !== 8 * CHUNK)) throw new Error('MANGA_DECODE_STAGE');
      transfer.requestId = requestId; transfer.limit = limit; transfer.phase = 'fetching';
      let bytes: Uint8Array;
      try { bytes = await transport.fetch(object(params['request'], 'MANGA_DECODE_REQUEST'), current, limit); }
      catch (error) { transfer.failure = error instanceof Error ? error : new Error(String(error)); throw transfer.failure; }
      if (bytes.length > limit) this.rejectBudget(transfer);
      if (bytes.length === 0) throw new Error('MANGA_DECODE_INPUT');
      transfer.graphics = params['inspectGraphics'] === true;
      const size = transfer.graphics ? await MangaImageGraphicsHost.instance.inspect(bytes, current) : undefined;
      return this.upload(event, bridge, transfer, bytes, current, size);
    }
    if (stage !== 'output' || transfer.phase !== 'uploaded' || bridge.read === undefined) throw new Error('MANGA_DECODE_STAGE');
    const asset = params['assetId'], operation = params['operationId'], count = params['bytes'];
    if (!integer(asset) || !integer(operation) || !integer(count)) throw new Error('MANGA_DECODE_RECEIPT');
    transfer.phase = 'downloading';
    let bytes: Uint8Array;
    let failed = false;
    try {
      if (transfer.limit === undefined || count > transfer.limit) this.rejectBudget(transfer);
      bytes = new Uint8Array(count);
      for (let offset = 0; offset < count; offset += CHUNK) {
        requireImageCurrent(current);
        const limit = Math.min(CHUNK, count - offset), chunk = await bridge.read(requestId, operation, asset, offset, limit);
        if (chunk.length !== limit) throw new Error('MANGA_DECODE_OUTPUT_LENGTH');
        bytes.set(chunk, offset);
      }
      requireImageCurrent(current);
      const plan = params['graphicsPlan'];
      if (plan !== undefined && plan !== null) {
        if (transfer.graphics !== true) throw new Error('MANGA_GRAPHICS_STAGE');
        bytes = await MangaImageGraphicsHost.instance.transform(bytes, object(plan, 'MANGA_GRAPHICS_STAGE'), current, transfer.priority);
        if (bytes.length > transfer.limit) this.rejectBudget(transfer);
      }
      requireImageCurrent(current);
    } catch (error) {
      failed = true;
      throw error;
    } finally {
      try { await bridge.release(requestId, operation, asset); }
      catch (error) { if (!failed) throw error; }
    }
    requireImageCurrent(current);
    transfer.bytes = bytes;
    transfer.phase = 'complete';
    return { consumed: true, assetId: asset, bytes: count, preparedBytes: bytes.length };
  }
  private async upload(event: ReaderCoreHostRequestEvent, bridge: ReaderCoreAssetBridge, transfer: ImageTransfer, bytes: Uint8Array,
    current: () => boolean, size?: MangaGraphicsDimensions): Promise<JsonObject> {
    const { requestId, operationId } = event;
    transfer.requestId = requestId;
    transfer.phase = 'uploading';
    const assetId = await publishCoreResponseAsset({ bridge, requestId, operationId }, bytes,
      (): void => requireImageCurrent(current));
    if (!current()) {
      try { await bridge.release(requestId, operationId, assetId); } catch (_) { /* Core teardown owns cleanup. */ }
      throw new Error('MANGA_DECODE_CANCELLED');
    }
    transfer.phase = 'uploaded';
    const response: JsonObject = { assetId, operationId, bytes: bytes.length };
    if (size !== undefined) { response['width'] = size.width; response['height'] = size.height; }
    return response;
  }
  private rejectBudget(transfer: ImageTransfer): never {
    const failure = new Error('READING_IMAGE_DECODE_BUDGET');
    transfer.failure = failure;
    throw failure;
  }
  private coverOwns(id: string, transfer: CoverTransfer): boolean {
    return this.coverPending.get(id) === transfer && transfer.failure === undefined;
  }
  private async handleCover(event: ReaderCoreHostRequestEvent, bridge: ReaderCoreAssetBridge,
    transport?: MangaImageDecodeTransport): Promise<JsonObject> {
    const { params, requestId } = event;
    const stage = params['stage'];
    const transferId = params['transferId'];
    if (typeof transferId !== 'string' || transferId.trim().length === 0 || transferId.length > 128) {
      throw new Error('COVER_DECODE_OWNER');
    }
    if (stage === 'coverInput') {
      if (transport === undefined) throw new Error('COVER_DECODE_STAGE');
      if (this.coverPending.has(transferId)) throw new Error('COVER_DECODE_OWNER');
      if (this.coverPending.size >= 4) throw new Error('COVER_DECODE_CAPACITY');
      const limit = params['maxBytes'];
      if (limit !== MAX_BYTES && limit !== 8 * CHUNK) throw new Error('COVER_DECODE_STAGE');
      if (typeof params['imageUrl'] !== 'string' || (params['imageUrl'] as string).trim().length === 0) {
        throw new Error('COVER_DECODE_REQUEST');
      }
      const request = object(params['request'], 'COVER_DECODE_REQUEST');
      if (!integer(event.operationId)) throw new Error('COVER_DECODE_OWNER');
      const transfer: CoverTransfer = { transferId, requestId, limit, phase: 'fetching' };
      this.coverPending.set(transferId, transfer);
      const current = (): boolean => this.coverOwns(transferId, transfer);
      let bytes: Uint8Array;
      try {
        bytes = await transport.fetch(request, current, limit);
      } catch (error) {
        if (this.coverPending.get(transferId) === transfer) this.coverPending.delete(transferId);
        throw error;
      }
      try {
        requireCoverCurrent(current);
        if (bytes.length > limit) {
          const failure = new Error('READING_IMAGE_DECODE_BUDGET');
          transfer.failure = failure;
          throw failure;
        }
        if (bytes.length === 0) throw new Error('COVER_DECODE_INPUT');
        transfer.phase = 'uploading';
        const operationId = event.operationId;
        const assetId = await publishCoreResponseAsset({ bridge, requestId, operationId }, bytes,
          (): void => requireCoverCurrent(current));
        if (!current()) {
          try { await bridge.release(requestId, operationId, assetId); }
          catch (_) { /* Core teardown owns cleanup. */ }
          throw new Error('COVER_DECODE_CANCELLED');
        }
        transfer.phase = 'uploaded';
        return { assetId, operationId, bytes: bytes.length };
      } catch (error) {
        if (this.coverPending.get(transferId) === transfer) this.coverPending.delete(transferId);
        throw error;
      }
    }
    const transfer = this.coverPending.get(transferId);
    if (transfer === undefined || transfer.requestId !== requestId) throw new Error('COVER_DECODE_OWNER');
    if (stage !== 'coverOutput' || transfer.phase !== 'uploaded' || bridge.read === undefined) {
      if (this.coverPending.get(transferId) === transfer) this.coverPending.delete(transferId);
      throw new Error('COVER_DECODE_STAGE');
    }
    const asset = params['assetId'], operation = params['operationId'], count = params['bytes'];
    if (!integer(asset) || !integer(operation) || !integer(count)) {
      if (this.coverPending.get(transferId) === transfer) this.coverPending.delete(transferId);
      throw new Error('COVER_DECODE_RECEIPT');
    }
    transfer.phase = 'downloading';
    const current = (): boolean => this.coverOwns(transferId, transfer);
    requireCoverCurrent(current);
    let failed = false;
    try {
      if (transfer.limit === undefined || count > transfer.limit) {
        const failure = new Error('READING_IMAGE_DECODE_BUDGET');
        transfer.failure = failure;
        throw failure;
      }
      const bytes = new Uint8Array(count);
      for (let offset = 0; offset < count; offset += CHUNK) {
        requireCoverCurrent(current);
        const length = Math.min(CHUNK, count - offset);
        const chunk = await bridge.read(requestId, operation, asset, offset, length);
        if (chunk.length !== length) throw new Error('COVER_DECODE_OUTPUT_LENGTH');
        bytes.set(chunk, offset);
      }
      requireCoverCurrent(current);
      await this.coverStore.publish(transferId, bytes, current);
      requireCoverCurrent(current);
      transfer.phase = 'complete';
      return { consumed: true, assetId: asset, bytes: count };
    } catch (error) {
      failed = true;
      throw error;
    } finally {
      try { await bridge.release(requestId, operation, asset); }
      catch (error) {
        await this.coverStore.forget(transferId);
        if (!failed) throw error;
      } finally {
        if (this.coverPending.get(transferId) === transfer) this.coverPending.delete(transferId);
        if (failed) await this.coverStore.forget(transferId);
      }
    }
  }
}
/** DEBUG-only synchronous observation. Buffers are borrowed for the callback;
 * the diagnostic owns any copy. No observer participates in normal rendering. */
export interface MangaPlatformObservation {
  stage: 'body' | 'graphics';
  event: 'open' | 'release' | 'release-error' | 'region' | 'pre-encode' | 'metadata';
  resource?: 'source' | 'pixel' | 'packer';
  width?: number;
  height?: number;
  regionY?: number;
  orientation?: number;
  format?: string; allocationClass?: string; encodedWidth?: number; encodedHeight?: number;
  pixels?: Uint8Array;
  pixelFormat?: 'bgra8888' | 'rgba8888';
}
export type MangaPlatformObserver = (event: MangaPlatformObservation) => void;
export interface MangaBodyDiagnosticState {
  files: number; leases: number; writes: number; removals: number; reads: number;
}


export interface MangaGraphicsDimensions { width: number; height: number }
interface GraphicsRect { left: number; top: number; right: number; bottom: number; }
interface GraphicsTile { source: GraphicsRect; target: GraphicsRect; }
interface GraphicsPlan {
  source: MangaGraphicsDimensions;
  output: MangaGraphicsDimensions;
  format: 'jpeg' | 'png';
  fullColor: boolean;
  rotation: 0 | 90 | 180 | 270;
  tiles: GraphicsTile[];
}
function integer(value: unknown, minimum: number = 1): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum;
}
function object(value: unknown, error: string): JsonObject {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error(error);
  return value as JsonObject;
}
export function validateMangaGraphicsDimensions(width: unknown, height: unknown): MangaGraphicsDimensions {
  if (!integer(width) || !integer(height) || width > 4096 || height > 65536 || width * height > 16 * 1024 * 1024)
    throw new Error('MANGA_GRAPHICS_DIMENSIONS');
  return { width, height };
}
function rectangle(raw: unknown, size: MangaGraphicsDimensions): GraphicsRect {
  const item = object(raw, 'MANGA_GRAPHICS_RECT');
  const left = item['left'], top = item['top'], right = item['right'], bottom = item['bottom'];
  if (!integer(left, 0) || !integer(top, 0) || !integer(right) || !integer(bottom) ||
    left >= right || top >= bottom || right > size.width || bottom > size.height) throw new Error('MANGA_GRAPHICS_RECT');
  return { left, top, right, bottom };
}
/** Core has already checked both complete partitions; the Host checks each allocation and native rectangle. */
export function validateMangaGraphicsPlan(value: JsonObject): GraphicsPlan {
  const source = validateMangaGraphicsDimensions(value['width'], value['height']);
  const version = value['version'], format = value['format'], pixelFormat = value['pixelFormat'];
  if (value['__readerMangaGraphicsPlan'] !== true || (version !== undefined && version !== 2) ||
    (format !== 'jpeg' && format !== 'png') || (pixelFormat !== 'rgb565' && pixelFormat !== 'argb8888') ||
    (format === 'jpeg' ? value['quality'] !== 90 : value['quality'] !== undefined && value['quality'] !== null) ||
    (version === undefined && (format !== 'jpeg' || pixelFormat !== 'rgb565'))) throw new Error('MANGA_GRAPHICS_FORMAT');
  const rotation = version === 2 ? value['rotation'] : 0;
  if (rotation !== 0 && rotation !== 90 && rotation !== 180 && rotation !== 270) throw new Error('MANGA_GRAPHICS_FORMAT');
  const output = version === 2 ? validateMangaGraphicsDimensions(value['outputWidth'], value['outputHeight']) : source;
  const rows = version === 2 ? value['rects'] : value['strips'];
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > (version === 2 ? 256 : 64)) throw new Error('MANGA_GRAPHICS_TILES');
  const tiles = rows.map((raw: unknown): GraphicsTile => {
    const tile = object(raw, 'MANGA_GRAPHICS_TILE');
    if (version === 2) return { source: rectangle(tile['source'], source), target: rectangle(tile['target'], output) };
    const sourceY = tile['sourceY'], targetY = tile['targetY'], height = tile['height'];
    if (!integer(sourceY, 0) || !integer(targetY, 0) || !integer(height) ||
      sourceY + height > source.height || targetY + height > source.height) throw new Error('MANGA_GRAPHICS_STRIP');
    return { source: { left: 0, top: sourceY, right: source.width, bottom: sourceY + height },
      target: { left: 0, top: targetY, right: source.width, bottom: targetY + height } };
  });
  return { source, output, tiles, rotation, format, fullColor: pixelFormat === 'argb8888' };
}

const MAX_GRAPHICS_WORKING_BYTES = 32 * 1024 * 1024;
export class MangaImageGraphicsHost {
  static readonly instance: MangaImageGraphicsHost = new MangaImageGraphicsHost();
  private observer: MangaPlatformObserver | undefined;
  private pending: number = 0;
  private readonly foreground = new AsyncSerialLane();
  private readonly background = new AsyncSerialLane();
  attachDiagnosticObserver(observer: MangaPlatformObserver, debug: boolean = false, mode: string = ''): () => void {
    if (!debug || mode !== 'debug' || this.observer !== undefined) throw new Error('MANGA_DIAGNOSTIC_UNAVAILABLE');
    this.observer = observer;
    return (): void => { if (this.observer === observer) this.observer = undefined; };
  }
  diagnosticPending(debug: boolean = false, mode: string = ''): number {
    if (!debug || mode !== 'debug') throw new Error('MANGA_DIAGNOSTIC_UNAVAILABLE');
    return this.pending;
  }
  private observe(event: MangaPlatformObservation): void {
    try { this.observer?.(event); } catch (_) { /* Diagnostic state cannot own host transfer. */ }
  }
  private async native<T>(resource: 'source' | 'pixel' | 'packer', release: () => Promise<void>, run: () => Promise<T>): Promise<T> {
    this.observe({ stage: 'graphics', event: 'open', resource });
    try { return await run(); }
    finally {
      try { await release(); this.observe({ stage: 'graphics', event: 'release', resource }); }
      catch (error) { this.observe({ stage: 'graphics', event: 'release-error', resource }); throw error; }
    }
  }
  private source<T>(bytes: Uint8Array, current: () => boolean,
    run: (source: image.ImageSource, size: MangaGraphicsDimensions) => Promise<T>): Promise<T> {
    requireImageCurrent(current);
    if (bytes.length < 1 || bytes.length > MAX_BYTES) return Promise.reject(new Error('MANGA_GRAPHICS_BYTES'));
    const source = image.createImageSource(bytes.byteOffset === 0 && bytes.length === bytes.buffer.byteLength ? bytes.buffer : bytes.slice().buffer);
    if (source === undefined) return Promise.reject(new Error('MANGA_GRAPHICS_SOURCE'));
    return this.native('source', () => source.release(), async (): Promise<T> => {
      const info = await source.getImageInfo(0);
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(info.mimeType)) throw new Error('MANGA_GRAPHICS_FORMAT');
      if (await source.getFrameCount() !== 1) throw new Error('MANGA_GRAPHICS_ANIMATION');
      requireImageCurrent(current);
      return run(source, validateMangaGraphicsDimensions(info.size.width, info.size.height));
    });
  }
  inspect(bytes: Uint8Array, current: () => boolean): Promise<MangaGraphicsDimensions> {
    return this.source(bytes, current, async (_source, size) => size);
  }
  async transform(bytes: Uint8Array, raw: JsonObject, current: () => boolean,
    priority: MangaGraphicsPriority = 'foreground'): Promise<Uint8Array> {
    requireImageCurrent(current);
    const plan = validateMangaGraphicsPlan(raw);
    if (this.pending >= (priority === 'background' ? 2 : 3)) throw new Error('MANGA_GRAPHICS_CAPACITY');
    this.pending++;
    try { return await (priority === 'foreground' ? this.foreground : this.background).enqueue(() => this.transformOwned(bytes, plan, current)); }
    finally { this.pending--; }
  }
  private budget(size: MangaGraphicsDimensions, encoded: number, input: number, output: number, scratch: number): void {
    const coefficients = Math.ceil(size.width / 32) * Math.ceil(size.height / 32) * 32 * 32 * 8;
    const canvas = size.width * size.height * 4;
    if (encoded * 3 + canvas + Math.max(coefficients + input + scratch, output + MAX_BYTES) > MAX_GRAPHICS_WORKING_BYTES)
      throw new Error('MANGA_GRAPHICS_MEMORY_BUDGET');
  }
  private checkedBytes(map: image.PixelMap, info: image.ImageInfo, size: MangaGraphicsDimensions,
    format: image.PixelMapFormat, bytesPerPixel: number): number {
    const row = map.getBytesNumberPerRow(), bytes = map.getPixelBytesNumber();
    if (info.size.width !== size.width || info.size.height !== size.height || info.pixelFormat !== format ||
      !integer(row, size.width * bytesPerPixel) || !integer(bytes, size.width * size.height * bytesPerPixel))
      throw new Error('MANGA_GRAPHICS_MEMORY_BUDGET');
    return Math.max(bytes, row * size.height);
  }
  private async transformOwned(bytes: Uint8Array, plan: GraphicsPlan, current: () => boolean): Promise<Uint8Array> {
    requireImageCurrent(current);
    const expected = plan.source, width = plan.output.width, height = plan.output.height;
    const sourceBytes = expected.width * expected.height * 4;
    const pixelBytes = plan.fullColor ? 4 : 2;
    const scratch = plan.tiles.reduce((max: number, tile: GraphicsTile): number =>
      Math.max(max, this.direct(tile, plan.rotation) ? 0 : (tile.source.right - tile.source.left) *
        (tile.source.bottom - tile.source.top) * 4), 0);
    this.budget(expected, bytes.length, sourceBytes, width * height * pixelBytes, scratch);
    const pixels = await this.source(bytes, current, async (source, size): Promise<ArrayBuffer> => {
      if (size.width !== expected.width || size.height !== expected.height) throw new Error('MANGA_GRAPHICS_SIZE_CHANGED');
      const format = image.PixelMapFormat.RGBA_8888;
      const input = await source.createPixelMap({ desiredPixelFormat: format, desiredDynamicRange: image.DecodingDynamicRange.SDR, editable: false });
      return this.native('pixel', () => input.release(), async (): Promise<ArrayBuffer> => {
        this.budget(size, bytes.length, this.checkedBytes(input, await input.getImageInfo(), size, format, 4), width * height * pixelBytes, scratch);
        const result = new ArrayBuffer(width * height * 4), target = new Uint8Array(result), temporary = new ArrayBuffer(scratch);
        for (const tile of plan.tiles) {
          requireImageCurrent(current);
          const w = tile.source.right - tile.source.left, h = tile.source.bottom - tile.source.top;
          const region: image.Region = { x: tile.source.left, y: tile.source.top, size: { width: w, height: h } };
          if (this.direct(tile, plan.rotation)) {
            await input.readPixels({ pixels: result, offset: (tile.target.top * width + tile.target.left) * 4, stride: width * 4, region });
          } else {
            await input.readPixels({ pixels: temporary, offset: 0, stride: w * 4, region });
            this.blit(new Uint8Array(temporary, 0, w * h * 4), w, h, target, width, tile.target, plan.rotation, current);
          }
        }
        return result;
      });
    });
    requireImageCurrent(current);
    const pixelsView = new Uint8Array(pixels);
    if (plan.fullColor) for (let i = 0; i < pixelsView.length; i += 4) {
      const blue = pixelsView[i]; pixelsView[i] = pixelsView[i + 2]; pixelsView[i + 2] = blue;
    }
    this.observe({ stage: 'graphics', event: 'pre-encode', width, height, pixels: pixelsView,
      pixelFormat: plan.fullColor ? 'rgba8888' : 'bgra8888' });
    const format = plan.fullColor ? image.PixelMapFormat.RGBA_8888 : image.PixelMapFormat.RGB_565;
    const output = await image.createPixelMap(pixels, { size: plan.output, pixelFormat: format,
      srcPixelFormat: plan.fullColor ? image.PixelMapFormat.RGBA_8888 : image.PixelMapFormat.BGRA_8888, editable: false });
    return this.native('pixel', () => output.release(), async (): Promise<Uint8Array> => {
      requireImageCurrent(current);
      const allocated = this.checkedBytes(output, await output.getImageInfo(), plan.output, format, pixelBytes);
      this.budget(expected, bytes.length, sourceBytes, allocated, scratch);
      const packer = image.createImagePacker(), jpeg = plan.format === 'jpeg';
      return this.native('packer', () => packer.release(), async (): Promise<Uint8Array> => {
        const packed = new Uint8Array(await packer.packToData(output,
          { format: jpeg ? 'image/jpeg' : 'image/png', quality: jpeg ? 90 : 100, bufferSize: MAX_BYTES }));
        requireImageCurrent(current);
        if (packed.length < 1 || packed.length > MAX_BYTES) throw new Error('MANGA_GRAPHICS_OUTPUT_BUDGET');
        return packed;
      });
    });
  }
  private direct(tile: GraphicsTile, rotation: number): boolean {
    // The strip path publishes complete rows using the native output stride.
    return rotation === 0 && tile.source.left === 0 && tile.target.left === 0 && tile.source.right === tile.target.right &&
      tile.source.bottom - tile.source.top === tile.target.bottom - tile.target.top;
  }
  private blit(source: Uint8Array, width: number, height: number, target: Uint8Array, stride: number,
    rect: GraphicsRect, rotation: number, current: () => boolean): void {
    const wide = rotation === 90 || rotation === 270;
    for (let y = rect.top; y < rect.bottom; y++) {
      if ((y & 31) === 0) requireImageCurrent(current);
      const ry = Math.floor((y - rect.top) * (wide ? width : height) / (rect.bottom - rect.top));
      for (let x = rect.left; x < rect.right; x++) {
        const rx = Math.floor((x - rect.left) * (wide ? height : width) / (rect.right - rect.left));
        const sx = rotation === 90 ? width - 1 - ry : rotation === 180 ? width - 1 - rx : rotation === 270 ? ry : rx;
        const sy = rotation === 90 ? rx : rotation === 180 ? height - 1 - ry : rotation === 270 ? height - 1 - rx : ry;
        const from = (sy * width + sx) * 4, to = (y * stride + x) * 4;
        target[to] = source[from]; target[to + 1] = source[from + 1];
        target[to + 2] = source[from + 2]; target[to + 3] = source[from + 3];
      }
    }
  }
}
