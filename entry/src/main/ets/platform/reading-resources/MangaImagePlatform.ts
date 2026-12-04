import { image } from '@kit.ImageKit';
import { AsyncSerialLane } from '../../common/AsyncSerialLane';
import type { JsonObject, ReaderCoreAssetBridge, ReaderCoreErrorEvent, ReaderCoreHostRequestEvent, ReaderCoreResultEvent } from '@reader/core-harmony';

import type { MangaImageMetadataProof, MangaImageDecodeProfile } from './ReadingBodyImageHost';

const MAX_BYTES = 16 * 1024 * 1024;
const CHUNK_BYTES = 1024 * 1024;
interface DecodeRequestError extends Error { event?: ReaderCoreErrorEvent; }
interface ImageTransfer {
  current: () => boolean;
  requestId?: number;
}
interface DecodeTransfer extends ImageTransfer {
  resourceRef: string;
  bytes?: Uint8Array;
  maxBytes?: number;
  failure?: Error;
  graphicsRequested?: boolean;
}
export interface MangaImageDecodeTransport {
  graphics?: MangaImageGraphicsAdapter;
  fetch(request: JsonObject, current: () => boolean, maxBytes: number): Promise<Uint8Array>;
  validate(bytes: Uint8Array, current: () => boolean): Promise<void>;
}

class ImageTransfers<T extends ImageTransfer> {
  private readonly prefix: string;
  private readonly capacity: number;
  private sequence: number = 0;
  private readonly pending: Map<string, T> = new Map<string, T>();
  constructor(prefix: string, capacity: number) { this.prefix = prefix; this.capacity = capacity; }
  async run<R>(transfer: T, work: (id: string) => Promise<R>): Promise<R> {
    if (!transfer.current()) throw new Error(`${this.prefix}_CANCELLED`);
    if (this.pending.size >= this.capacity) throw new Error(`${this.prefix}_CAPACITY`);
    const id = `${this.prefix.toLowerCase().replace('_', '-')}-${++this.sequence}`;
    this.pending.set(id, transfer);
    try { return await work(id); }
    finally { this.pending.delete(id); }
  }
  get(event: ReaderCoreHostRequestEvent): T {
    const id = event.params['transferId'];
    const transfer = typeof id === 'string' ? this.pending.get(id) : undefined;
    if (transfer === undefined || (transfer.requestId !== undefined && transfer.requestId !== event.requestId))
      throw new Error(`${this.prefix}_OWNER`);
    return transfer;
  }
  current(event: ReaderCoreHostRequestEvent, transfer: T): boolean {
    const id = event.params['transferId'];
    return typeof id === 'string' && this.active(id, transfer);
  }
  active(id: string, transfer: T): boolean { return this.pending.get(id) === transfer && transfer.current(); }
  cancel(event: ReaderCoreHostRequestEvent): void {
    const id = event.params['transferId'];
    if (typeof id === 'string') {
      const transfer = this.pending.get(id);
      if (transfer?.requestId === undefined || transfer.requestId === event.requestId) this.pending.delete(id);
    }
  }
}

function publishImageInput(event: ReaderCoreHostRequestEvent, bridge: ReaderCoreAssetBridge, bytes: Uint8Array,
  current: () => boolean, cancelled: string, badCommit: string): number {
  const { requestId, operationId } = event;
  const assetId = bridge.begin(requestId, operationId, bytes.length);
  try {
    for (let offset = 0; offset < bytes.length; offset += CHUNK_BYTES) {
      if (!current()) throw new Error(cancelled);
      bridge.write(requestId, operationId, assetId, bytes.subarray(offset, Math.min(bytes.length, offset + CHUNK_BYTES)));
    }
    if (bridge.commit(requestId, operationId, assetId) !== bytes.length || !current()) throw new Error(badCommit);
    return assetId;
  } catch (error) {
    bridge.release(requestId, operationId, assetId);
    throw error;
  }
}

/** Only a caller-owned live transfer may receive native output. Bytes never
 * travel in JSON and are consumed before Host acknowledges the output event. */
export class MangaImageDecodeHost {
  static readonly instance: MangaImageDecodeHost = new MangaImageDecodeHost();
  private readonly transfers: ImageTransfers<DecodeTransfer> = new ImageTransfers<DecodeTransfer>('MANGA_DECODE', 2);

  async prepare(params: JsonObject, request: (params: JsonObject) => Promise<ReaderCoreResultEvent>,
    current: () => boolean): Promise<Uint8Array> {
    const resourceRef = params['resourceRef'];
    if (typeof resourceRef !== 'string' || resourceRef.length === 0) throw new Error('MANGA_DECODE_IDENTITY');
    const transfer: DecodeTransfer = { current, resourceRef };
    return this.transfers.run(transfer, (transferId: string) => this.request(transferId, transfer, params, request));
  }

  private async request(transferId: string, transfer: DecodeTransfer, params: JsonObject,
    request: (params: JsonObject) => Promise<ReaderCoreResultEvent>): Promise<Uint8Array> {
    try {
      const requestParams: JsonObject = {};
      for (const key of Object.keys(params)) requestParams[key] = params[key];
      requestParams['transferId'] = transferId;
      const result = await request(requestParams);
      const preparedBytes = result.data['bytes'];
      if (transfer.maxBytes !== undefined && typeof preparedBytes === 'number' && preparedBytes > transfer.maxBytes) this.rejectBudget(transfer);
      if (!this.transfers.active(transferId, transfer) || result.data['prepared'] !== true || result.data['transferId'] !== transferId ||
        result.data['resourceRef'] !== transfer.resourceRef || result.requestId !== transfer.requestId || transfer.bytes === undefined ||
        result.data['bytes'] !== transfer.bytes.length) {
        throw new Error('MANGA_DECODE_RECEIPT');
      }
      return transfer.bytes;
    } catch (error) {
      if (transfer.failure !== undefined) throw transfer.failure;
      // Online keys and libraries use Core's existing HTTP bridge. Keep their
      // typed status visible to the same login/retry flow as image requests.
      const details = error instanceof Error ? (error as DecodeRequestError).event?.error.details : undefined;
      if (details?.['reason'] === 'imageDecodeBudget') throw new Error('READING_IMAGE_DECODE_BUDGET');
      const status = details?.['httpStatus'];
      if (details?.['category'] === 'SOURCE_HTTP_FAILED' && typeof status === 'number') {
        if (status === 401) throw new Error('READING_IMAGE_AUTH_REQUIRED');
        if (status === 403) throw new Error('READING_IMAGE_ACCESS_DENIED');
        if (status === 429) throw new Error('READING_IMAGE_RATE_LIMITED');
        if (status >= 400 && status < 600) throw new Error('READING_IMAGE_HTTP_FAILED');
      }
      throw error;
    }
  }

  cancel(event: ReaderCoreHostRequestEvent): void { this.transfers.cancel(event); }

  async handle(event: ReaderCoreHostRequestEvent, bridge: ReaderCoreAssetBridge,
    transport: MangaImageDecodeTransport): Promise<JsonObject> {
    const transfer = this.transfers.get(event);
    if (event.params['resourceRef'] !== transfer.resourceRef) throw new Error('MANGA_DECODE_OWNER');
    const current = (): boolean => this.transfers.current(event, transfer);
    if (!current()) throw new Error('MANGA_DECODE_CANCELLED');
    if (event.params['stage'] === 'input') {
      const maxBytes = event.params['maxBytes'];
      if (transfer.maxBytes !== undefined || (maxBytes !== 8 * 1024 * 1024 && maxBytes !== MAX_BYTES))
        throw new Error('MANGA_DECODE_STAGE');
      transfer.requestId = event.requestId;
      transfer.maxBytes = maxBytes;
      const descriptor = event.params['request'];
      if (descriptor === null || typeof descriptor !== 'object' || Array.isArray(descriptor)) throw new Error('MANGA_DECODE_REQUEST');
      let bytes: Uint8Array;
      try { bytes = await transport.fetch(descriptor as JsonObject, current, maxBytes); }
      catch (error) { transfer.failure = error instanceof Error ? error : new Error(String(error)); throw error; }
      if (!current() || bytes.length < 1) throw new Error('MANGA_DECODE_INPUT');
      if (bytes.length > maxBytes) this.rejectBudget(transfer);
      const inspect = event.params['inspectGraphics'] === true;
      if (inspect && transport.graphics === undefined) throw new Error('MANGA_GRAPHICS_UNAVAILABLE');
      const dimensions = inspect ? await transport.graphics?.inspect(bytes, current) : undefined;
      if (!current() || bytes.length < 1 || bytes.length > maxBytes) throw new Error('MANGA_DECODE_INPUT');
      const assetId = publishImageInput(event, bridge, bytes, current, 'MANGA_DECODE_CANCELLED', 'MANGA_DECODE_COMMIT');
      transfer.graphicsRequested = inspect;
      return dimensions === undefined ? { assetId, operationId: event.operationId, bytes: bytes.length } :
        { assetId, operationId: event.operationId, bytes: bytes.length, width: dimensions.width, height: dimensions.height };
    }
    if (event.params['stage'] !== 'output' || transfer.graphicsRequested === undefined || transfer.bytes !== undefined || bridge.read === undefined) {
      throw new Error('MANGA_DECODE_STAGE');
    }
    const assetId = this.positiveInteger(event.params['assetId']);
    const operationId = this.positiveInteger(event.params['operationId']);
    const count = this.positiveInteger(event.params['bytes']);
    try {
      if (transfer.maxBytes === undefined || count > transfer.maxBytes) this.rejectBudget(transfer);
      const bytes = new Uint8Array(count);
      for (let offset = 0; offset < count;) {
        if (!current()) throw new Error('MANGA_DECODE_CANCELLED');
        const limit = Math.min(CHUNK_BYTES, count - offset);
        const chunk = await bridge.read(event.requestId, operationId, assetId, offset, limit);
        if (!current() || chunk.length !== limit) throw new Error('MANGA_DECODE_OUTPUT_LENGTH');
        bytes.set(chunk, offset);
        offset += chunk.length;
      }
      const plan = event.params['graphicsPlan'];
      let prepared = bytes;
      if (plan !== undefined && plan !== null) {
        if (!transfer.graphicsRequested || transport.graphics === undefined || typeof plan !== 'object' || Array.isArray(plan)) throw new Error('MANGA_GRAPHICS_STAGE');
        prepared = await transport.graphics.transform(bytes, plan as JsonObject, current);
        if (!current() || prepared.length < 1) throw new Error('MANGA_GRAPHICS_OUTPUT_BUDGET');
        if (prepared.length > transfer.maxBytes) this.rejectBudget(transfer);
      }
      await transport.validate(prepared, current);
      if (!current()) throw new Error('MANGA_DECODE_CANCELLED');
      transfer.bytes = prepared;
      return { consumed: true, assetId, bytes: count, preparedBytes: prepared.length };
    } finally { bridge.release(event.requestId, operationId, assetId); }
  }

  private rejectBudget(transfer: DecodeTransfer): never {
    const failure = new Error('READING_IMAGE_DECODE_BUDGET');
    transfer.failure = failure;
    throw failure;
  }

  private positiveInteger(value: unknown): number {
    if (!integer(value)) throw new Error('MANGA_DECODE_RECEIPT');
    return value;
  }
}

interface MetadataTransfer extends ImageTransfer {
  bytes: Uint8Array;
  sha256: string;
}
/** Metadata-only upload; never executes source rules or performs networking. */
export class MangaImageMetadataHost {
  static readonly instance: MangaImageMetadataHost = new MangaImageMetadataHost();
  private readonly transfers: ImageTransfers<MetadataTransfer> = new ImageTransfers<MetadataTransfer>('MANGA_INSPECT', 4);
  async inspect(bytes: Uint8Array, sha256: string, request: (params: JsonObject) => Promise<ReaderCoreResultEvent>,
    current: () => boolean): Promise<MangaImageMetadataProof> {
    if (bytes.length === 0 || bytes.length > MAX_BYTES || !/^[0-9a-f]{64}$/.test(sha256)) throw new Error('MANGA_INSPECT_IDENTITY');
    const transfer: MetadataTransfer = { bytes, sha256, current };
    return this.transfers.run(transfer, async (transferId: string): Promise<MangaImageMetadataProof> => {
      const result = await request({ transferId, sha256, bytes: bytes.length });
      const data = result.data;
      const status = data['status'];
      const orientation = data['orientation'];
      if (!this.transfers.active(transferId, transfer) || result.requestId !== transfer.requestId || data['transferId'] !== transferId ||
        data['sha256'] !== sha256 || data['bytes'] !== bytes.length ||
        (status !== 'present' && status !== 'absent') ||
        (status === 'absent' && orientation !== null) ||
        (status === 'present' && (typeof orientation !== 'number' || !Number.isSafeInteger(orientation) || orientation < 1 || orientation > 8))) {
        throw new Error('MANGA_INSPECT_RECEIPT');
      }
      const raw = data['decodeProfile'];
      let decodeProfile: MangaImageDecodeProfile | undefined;
      if (raw !== undefined) {
        if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('MANGA_INSPECT_RECEIPT');
        const profile = raw as JsonObject;
        const format = profile['format'];
        const allocationClass = profile['allocationClass'];
        const width = profile['encodedWidth'];
        const height = profile['encodedHeight'];
        if ((format !== 'jpeg' && format !== 'png' && format !== 'webp') ||
          (allocationClass !== 'scanline' && allocationClass !== 'pngInterlaced' && allocationClass !== 'fullFrame') ||
          (format === 'webp' && allocationClass !== 'fullFrame') ||
          (allocationClass === 'pngInterlaced' && format !== 'png') ||
          (width !== undefined && (typeof width !== 'number' || !Number.isSafeInteger(width) || width <= 0)) ||
          (height !== undefined && (typeof height !== 'number' || !Number.isSafeInteger(height) || height <= 0)) ||
          ((format === 'jpeg' || format === 'png') &&
            (typeof width !== 'number' || !Number.isSafeInteger(width) || width <= 0 || typeof height !== 'number' || !Number.isSafeInteger(height) || height <= 0))) throw new Error('MANGA_INSPECT_RECEIPT');
        decodeProfile = { format: format as 'jpeg' | 'png' | 'webp', allocationClass: allocationClass as 'scanline' | 'pngInterlaced' | 'fullFrame',
          encodedWidth: typeof width === 'number' ? width : undefined, encodedHeight: typeof height === 'number' ? height : undefined };
      }
      return { status: status as 'present' | 'absent', orientation: orientation as number | null, sha256, bytes: bytes.length, transferId, decodeProfile };
    });
  }
  cancel(event: ReaderCoreHostRequestEvent): void { this.transfers.cancel(event); }
  async handle(event: ReaderCoreHostRequestEvent, bridge: ReaderCoreAssetBridge): Promise<JsonObject> {
    const transfer = this.transfers.get(event);
    if (transfer.requestId !== undefined || event.params['stage'] !== 'inspectInput' || event.params['sha256'] !== transfer.sha256 ||
      event.params['bytes'] !== transfer.bytes.length || event.params['maxBytes'] !== MAX_BYTES) throw new Error('MANGA_INSPECT_OWNER');
    const current = (): boolean => this.transfers.current(event, transfer);
    if (!current()) throw new Error('MANGA_INSPECT_CANCELLED');
    const assetId = publishImageInput(event, bridge, transfer.bytes, current, 'MANGA_INSPECT_CANCELLED', 'MANGA_INSPECT_COMMIT');
    transfer.requestId = event.requestId;
    return { assetId, operationId: event.operationId, bytes: transfer.bytes.length };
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
export interface MangaImageGraphicsAdapter {
  inspect(bytes: Uint8Array, current: () => boolean): Promise<MangaGraphicsDimensions>;
  transform(bytes: Uint8Array, plan: JsonObject, current: () => boolean): Promise<Uint8Array>;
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
function covers(items: GraphicsRect[], size: MangaGraphicsDimensions): boolean {
  let area = 0;
  for (let i = 0; i < items.length; i++) {
    const rect = items[i];
    area += (rect.right - rect.left) * (rect.bottom - rect.top);
    for (let j = 0; j < i; j++) {
      const other = items[j];
      if (rect.left < other.right && other.left < rect.right && rect.top < other.bottom && other.top < rect.bottom) return false;
    }
  }
  return area === size.width * size.height;
}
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
  const swap = rotation === 90 || rotation === 270;
  if (output.width !== (swap ? source.height : source.width) || output.height !== (swap ? source.width : source.height))
    throw new Error('MANGA_GRAPHICS_FORMAT');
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
  if (!covers(tiles.map((tile: GraphicsTile): GraphicsRect => tile.source), source) ||
    !covers(tiles.map((tile: GraphicsTile): GraphicsRect => tile.target), output)) throw new Error('MANGA_GRAPHICS_COVERAGE');
  return { source, output, tiles, rotation, format, fullColor: pixelFormat === 'argb8888' };
}

const MAX_GRAPHICS_WORKING_BYTES = 32 * 1024 * 1024;
export class MangaImageGraphicsHost implements MangaImageGraphicsAdapter {
  static readonly instance: MangaImageGraphicsHost = new MangaImageGraphicsHost();
  private observer: MangaPlatformObserver | undefined;
  private pending: number = 0;
  private readonly lane: AsyncSerialLane = new AsyncSerialLane();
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
  private async release(resource: 'source' | 'pixel' | 'packer', dispose: () => Promise<void>): Promise<void> {
    try { await dispose(); this.observe({ stage: 'graphics', event: 'release', resource }); }
    catch (error) {
      this.observe({ stage: 'graphics', event: 'release-error', resource });
      throw error;
    }
  }
  private source(bytes: Uint8Array): image.ImageSource {
    if (bytes.length < 1 || bytes.length > MAX_BYTES) throw new Error('MANGA_GRAPHICS_BYTES');
    const source = image.createImageSource(bytes.byteOffset === 0 && bytes.length === bytes.buffer.byteLength ? bytes.buffer : bytes.slice().buffer);
    if (source === undefined) throw new Error('MANGA_GRAPHICS_SOURCE');
    this.observe({ stage: 'graphics', event: 'open', resource: 'source' });
    return source;
  }
  private assertCurrent(current: () => boolean): void { if (!current()) throw new Error('MANGA_DECODE_CANCELLED'); }
  private async dimensions(source: image.ImageSource, current: () => boolean): Promise<MangaGraphicsDimensions> {
    const info = await source.getImageInfo(0);
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(info.mimeType)) throw new Error('MANGA_GRAPHICS_FORMAT');
    if (await source.getFrameCount() !== 1) throw new Error('MANGA_GRAPHICS_ANIMATION');
    this.assertCurrent(current);
    return validateMangaGraphicsDimensions(info.size.width, info.size.height);
  }
  async inspect(bytes: Uint8Array, current: () => boolean): Promise<MangaGraphicsDimensions> {
    this.assertCurrent(current);
    const source = this.source(bytes);
    try { return await this.dimensions(source, current); }
    finally { await this.release('source', () => source.release()); }
  }
  async transform(bytes: Uint8Array, raw: JsonObject, current: () => boolean): Promise<Uint8Array> {
    this.assertCurrent(current);
    const plan = validateMangaGraphicsPlan(raw);
    if (this.pending >= 2) throw new Error('MANGA_GRAPHICS_CAPACITY');
    this.pending++;
    try { return await this.lane.enqueue(() => this.transformOwned(bytes, plan, current)); }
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
    this.assertCurrent(current);
    const expected = plan.source, width = plan.output.width, height = plan.output.height;
    const sourceBytes = expected.width * expected.height * 4;
    const pixelBytes = plan.fullColor ? 4 : 2;
    const scratch = plan.tiles.reduce((max: number, tile: GraphicsTile): number =>
      Math.max(max, this.direct(tile, plan.rotation) ? 0 : (tile.source.right - tile.source.left) *
        (tile.source.bottom - tile.source.top) * 4), 0);
    this.budget(expected, bytes.length, sourceBytes, width * height * pixelBytes, scratch);
    const source = this.source(bytes);
    let input: image.PixelMap | undefined;
    let pixels: ArrayBuffer;
    try {
      const size = await this.dimensions(source, current);
      if (size.width !== expected.width || size.height !== expected.height) throw new Error('MANGA_GRAPHICS_SIZE_CHANGED');
      input = await source.createPixelMap({ desiredPixelFormat: image.PixelMapFormat.RGBA_8888,
        desiredDynamicRange: image.DecodingDynamicRange.SDR, editable: false });
      this.observe({ stage: 'graphics', event: 'open', resource: 'pixel' });
      const allocated = this.checkedBytes(input, await input.getImageInfo(), size, image.PixelMapFormat.RGBA_8888, 4);
      this.budget(size, bytes.length, allocated, width * height * pixelBytes, scratch);
      pixels = new ArrayBuffer(width * height * 4);
      const target = new Uint8Array(pixels);
      const scratchPixels = new ArrayBuffer(scratch);
      for (const tile of plan.tiles) {
        this.assertCurrent(current);
        const w = tile.source.right - tile.source.left, h = tile.source.bottom - tile.source.top;
        const region: image.Region = { x: tile.source.left, y: tile.source.top, size: { width: w, height: h } };
        if (this.direct(tile, plan.rotation)) {
          await input.readPixels({ pixels, offset: (tile.target.top * width + tile.target.left) * 4, stride: width * 4, region });
        } else {
          await input.readPixels({ pixels: scratchPixels, offset: 0, stride: w * 4, region });
          this.blit(new Uint8Array(scratchPixels, 0, w * h * 4), w, h, target, width, tile.target, plan.rotation, current);
        }
      }
    } finally {
      const map = input;
      try { if (map !== undefined) await this.release('pixel', () => map.release()); }
      finally { await this.release('source', () => source.release()); }
    }
    this.assertCurrent(current);
    const pixelsView = new Uint8Array(pixels);
    if (plan.fullColor) for (let i = 0; i < pixelsView.length; i += 4) {
      const blue = pixelsView[i]; pixelsView[i] = pixelsView[i + 2]; pixelsView[i + 2] = blue;
    }
    this.observe({ stage: 'graphics', event: 'pre-encode', width, height, pixels: pixelsView,
      pixelFormat: plan.fullColor ? 'rgba8888' : 'bgra8888' });
    const format = plan.fullColor ? image.PixelMapFormat.RGBA_8888 : image.PixelMapFormat.RGB_565;
    const output = await image.createPixelMap(pixels, { size: plan.output, pixelFormat: format,
      srcPixelFormat: plan.fullColor ? image.PixelMapFormat.RGBA_8888 : image.PixelMapFormat.BGRA_8888, editable: false });
    this.observe({ stage: 'graphics', event: 'open', resource: 'pixel' });
    try {
      this.assertCurrent(current);
      const allocated = this.checkedBytes(output, await output.getImageInfo(), plan.output, format, pixelBytes);
      this.budget(expected, bytes.length, sourceBytes, allocated, scratch);
      const packer = image.createImagePacker();
      this.observe({ stage: 'graphics', event: 'open', resource: 'packer' });
      try {
        const jpeg = plan.format === 'jpeg';
        const packed = new Uint8Array(await packer.packToData(output,
          { format: jpeg ? 'image/jpeg' : 'image/png', quality: jpeg ? 90 : 100, bufferSize: MAX_BYTES }));
        this.assertCurrent(current);
        if (packed.length < 1 || packed.length > MAX_BYTES) throw new Error('MANGA_GRAPHICS_OUTPUT_BUDGET');
        return packed;
      } finally { await this.release('packer', () => packer.release()); }
    } finally { await this.release('pixel', () => output.release()); }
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
      if ((y & 31) === 0) this.assertCurrent(current);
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
