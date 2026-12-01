import type { MangaPlatformObservation, MangaPlatformObserver } from './MangaPlatformObservation';
import { image } from '@kit.ImageKit';
import type { JsonObject } from '@reader/core-harmony';
import { validateMangaGraphicsDimensions, validateMangaGraphicsPlan } from './MangaImageGraphicsPlan';
import type { MangaImageGraphicsAdapter, MangaGraphicsDimensions, MangaGraphicsTile } from './MangaImageGraphicsPlan';

const MAX_BYTES: number = 16 * 1024 * 1024;
const MAX_GRAPHICS_WORKING_BYTES: number = 32 * 1024 * 1024;
/** Bounded Reader API mapping; ImageKit owns decode and encoding. */
export class MangaImageGraphicsHost implements MangaImageGraphicsAdapter {
  static readonly instance: MangaImageGraphicsHost = new MangaImageGraphicsHost();
  private diagnosticObserver: MangaPlatformObserver | undefined;
  attachDiagnosticObserver(observer: MangaPlatformObserver, debug: boolean = false, buildMode: string = ''): () => void {
    if (debug !== true || buildMode !== 'debug' || this.diagnosticObserver !== undefined) throw new Error('MANGA_DIAGNOSTIC_UNAVAILABLE');
    this.diagnosticObserver = observer;
    return (): void => { if (this.diagnosticObserver === observer) this.diagnosticObserver = undefined; };
  }
  diagnosticPending(debug: boolean = false, buildMode: string = ''): number {
    if (debug !== true || buildMode !== 'debug') throw new Error('MANGA_DIAGNOSTIC_UNAVAILABLE');
    return this.pending;
  }
  private observeDiagnostic(event: MangaPlatformObservation): void {
    try { this.diagnosticObserver?.(event); } catch (_) { /* Observation never changes the transform. */ }
  }
  private pending: number = 0;
  private tail: Promise<void> = Promise.resolve();

  private current(check: () => boolean): void {
    if (!check()) throw new Error('MANGA_DECODE_CANCELLED');
  }
  private encoded(bytes: Uint8Array): ArrayBuffer {
    if (bytes.length < 1 || bytes.length > MAX_BYTES) throw new Error('MANGA_GRAPHICS_BYTES');
    return bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? bytes.buffer as ArrayBuffer : bytes.slice().buffer as ArrayBuffer;
  }
  private workingSet(width: number, height: number, encodedBytes: number, inputBytes: number = width * height * 4, outputBytes: number = width * height * 2): void {
    const pixels = width * height;
    // Whole-frame decode plus readback used to permit two 64MiB RGBA surfaces.
    // Reserve known simultaneous surfaces and conservative codec/encoded copies.
    // This local gate is not a claim about the application's total memory peak.
    const encodedReserve = encodedBytes * 3;
    // Up to four sampling factors per 8-pixel DCT block require 32-pixel padding.
    const codecSurface = Math.ceil(width / 32) * 32 * Math.ceil(height / 32) * 32 * 8;
    const decodeStage = encodedReserve + codecSurface + inputBytes + pixels * 4;
    const packStage = encodedReserve + pixels * 4 + outputBytes + MAX_BYTES;
    if (!Number.isSafeInteger(decodeStage) || !Number.isSafeInteger(packStage) ||
      Math.max(decodeStage, packStage) > MAX_GRAPHICS_WORKING_BYTES) throw new Error('MANGA_GRAPHICS_MEMORY_BUDGET');
  }
  private drawTile(source: Uint8Array, sourceWidth: number, sourceHeight: number, target: Uint8Array,
    targetWidth: number, tile: MangaGraphicsTile, rotation: number, current: () => boolean): void {
    const sourceWidthRotated = rotation === 90 || rotation === 270 ? sourceHeight : sourceWidth;
    const sourceHeightRotated = rotation === 90 || rotation === 270 ? sourceWidth : sourceHeight;
    const targetWidthInPixels = tile.target.right - tile.target.left;
    const targetHeightInPixels = tile.target.bottom - tile.target.top;
    if (sourceWidthRotated < 1 || sourceHeightRotated < 1) throw new Error('MANGA_GRAPHICS_RECT');
    for (let y = 0; y < targetHeightInPixels; y++) {
      if ((y & 31) === 0) this.current(current);
      const rotatedY = Math.min(sourceHeightRotated - 1, Math.floor(y * sourceHeightRotated / targetHeightInPixels));
      for (let x = 0; x < targetWidthInPixels; x++) {
        const rotatedX = Math.min(sourceWidthRotated - 1, Math.floor(x * sourceWidthRotated / targetWidthInPixels));
        let sourceX: number, sourceY: number;
        if (rotation === 90) {
          sourceX = sourceHeight - 1 - rotatedY;
          sourceY = rotatedX;
        } else if (rotation === 180) {
          sourceX = sourceWidth - 1 - rotatedX;
          sourceY = sourceHeight - 1 - rotatedY;
        } else if (rotation === 270) {
          sourceX = rotatedY;
          sourceY = sourceWidth - 1 - rotatedX;
        } else {
          sourceX = rotatedX;
          sourceY = rotatedY;
        }
        const sourceOffset = (sourceY * sourceWidth + sourceX) * 4;
        const targetOffset = ((tile.target.top + y) * targetWidth + tile.target.left + x) * 4;
        target[targetOffset] = source[sourceOffset];
        target[targetOffset + 1] = source[sourceOffset + 1];
        target[targetOffset + 2] = source[sourceOffset + 2];
        target[targetOffset + 3] = source[sourceOffset + 3];
      }
    }
  }
  private async readTile(input: image.PixelMap, tile: MangaGraphicsTile, current: () => boolean): Promise<Uint8Array> {
    const width = tile.source.right - tile.source.left, height = tile.source.bottom - tile.source.top;
    const pixels = new ArrayBuffer(width * height * 4);
    await input.readPixels({ pixels, offset: 0, stride: width * 4,
      region: { x: tile.source.left, y: tile.source.top, size: { width, height } } });
    this.current(current);
    return new Uint8Array(pixels);
  }
  private async dimensions(source: image.ImageSource, current: () => boolean): Promise<MangaGraphicsDimensions> {
    const info = await source.getImageInfo(0);
    this.current(current);
    if (info.mimeType !== 'image/jpeg' && info.mimeType !== 'image/png' && info.mimeType !== 'image/webp') throw new Error('MANGA_GRAPHICS_FORMAT');
    if (await source.getFrameCount() !== 1) throw new Error('MANGA_GRAPHICS_ANIMATION');
    this.current(current);
    return validateMangaGraphicsDimensions(info.size.width, info.size.height);
  }
  async inspect(bytes: Uint8Array, current: () => boolean): Promise<MangaGraphicsDimensions> {
    this.current(current);
    const source = image.createImageSource(this.encoded(bytes));
    if (source === undefined) throw new Error('MANGA_GRAPHICS_SOURCE');
    if (this.diagnosticObserver !== undefined) this.observeDiagnostic({ stage: 'graphics', event: 'open', resource: 'source' });
    let inspectionFailed = false;
    try { return await this.dimensions(source, current); }
    catch (error) {
      inspectionFailed = true;
      throw error;
    } finally {
      try {
        await source.release();
        if (this.diagnosticObserver !== undefined) this.observeDiagnostic({ stage: 'graphics', event: 'release', resource: 'source' });
      } catch (error) {
        if (this.diagnosticObserver !== undefined) this.observeDiagnostic({ stage: 'graphics', event: 'release-error', resource: 'source' });
        if (!inspectionFailed) throw error;
      }
    }
  }
  async transform(bytes: Uint8Array, value: JsonObject, current: () => boolean): Promise<Uint8Array> {
    this.current(current);
    validateMangaGraphicsPlan(value);
    if (this.pending >= 2) throw new Error('MANGA_GRAPHICS_CAPACITY');
    this.pending++;
    const previous = this.tail;
    let release: () => void = (): void => {};
    this.tail = new Promise<void>((resolve: () => void): void => { release = resolve; });
    try {
      await previous;
      this.current(current);
      return await this.performTransform(bytes, value, current);
    } finally { this.pending--; release(); }
  }
  private async performTransform(bytes: Uint8Array, value: JsonObject, current: () => boolean): Promise<Uint8Array> {
    this.current(current);
    const plan = validateMangaGraphicsPlan(value);
    const source = image.createImageSource(this.encoded(bytes));
    if (source === undefined) throw new Error('MANGA_GRAPHICS_SOURCE');
    if (this.diagnosticObserver !== undefined) this.observeDiagnostic({ stage: 'graphics', event: 'open', resource: 'source' });
    let input: image.PixelMap | undefined = undefined;
    let output: image.PixelMap | undefined = undefined;
    let packer: image.ImagePacker | undefined = undefined;
    let transformFailed = false;
    let sourceOwned = true;
    const releaseSource = async (): Promise<void> => {
      if (!sourceOwned) return;
      sourceOwned = false;
      try {
        await source.release();
        if (this.diagnosticObserver !== undefined) this.observeDiagnostic({ stage: 'graphics', event: 'release', resource: 'source' });
      } catch (error) {
        if (this.diagnosticObserver !== undefined) this.observeDiagnostic({ stage: 'graphics', event: 'release-error', resource: 'source' });
        throw error;
      }
    };
    const releaseInput = async (): Promise<void> => {
      const owned = input;
      if (owned === undefined) return;
      input = undefined;
      try {
        await owned.release();
        if (this.diagnosticObserver !== undefined) this.observeDiagnostic({ stage: 'graphics', event: 'release', resource: 'pixel' });
      } catch (error) {
        if (this.diagnosticObserver !== undefined) this.observeDiagnostic({ stage: 'graphics', event: 'release-error', resource: 'pixel' });
        throw error;
      }
    };
    try {
      const size = await this.dimensions(source, current);
      if (size.width !== plan.width || size.height !== plan.height) throw new Error('MANGA_GRAPHICS_SIZE_CHANGED');
      const outputWidth = plan.outputWidth ?? size.width, outputHeight = plan.outputHeight ?? size.height;
      const rotation = plan.rotation ?? 0;
      const outputPixelFormat = plan.pixelFormat === 'argb8888' ? image.PixelMapFormat.RGBA_8888 : image.PixelMapFormat.RGB_565;
      const outputBytesPerPixel = plan.pixelFormat === 'argb8888' ? 4 : 2;
      this.workingSet(size.width, size.height, bytes.length, size.width * size.height * 4, outputWidth * outputHeight * outputBytesPerPixel);
      input = await source.createPixelMap({ desiredPixelFormat: image.PixelMapFormat.RGBA_8888, desiredDynamicRange: image.DecodingDynamicRange.SDR, editable: false });
      if (this.diagnosticObserver !== undefined) this.observeDiagnostic({ stage: 'graphics', event: 'open', resource: 'pixel' });
      this.current(current);
      const decoded = await input.getImageInfo();
      if (decoded.size.width !== plan.width || decoded.size.height !== plan.height || decoded.pixelFormat !== image.PixelMapFormat.RGBA_8888) {
        throw new Error('MANGA_GRAPHICS_DECODE_SIZE');
      }
      const rowBytes = input.getBytesNumberPerRow();
      const nativeBytes = input.getPixelBytesNumber();
      if (!Number.isSafeInteger(rowBytes) || rowBytes < plan.width * 4 || !Number.isSafeInteger(nativeBytes) ||
        nativeBytes < plan.width * plan.height * 4) throw new Error('MANGA_GRAPHICS_MEMORY_BUDGET');
      this.workingSet(plan.width, plan.height, bytes.length, Math.max(nativeBytes, rowBytes * plan.height), outputWidth * outputHeight * 4);
      // ImageKit regional ReadPixels converts to BGRA_8888 + UNPREMUL,
      // independently of the input PixelMap format (unlike readPixelsToBuffer).
      // Reader supplies coordinates only; ImageKit owns channel conversion.
      const pixels = new ArrayBuffer(outputWidth * outputHeight * 4);
      const targetPixels = new Uint8Array(pixels);
      if (plan.rects !== undefined) {
        for (let i = 0; i < plan.rects.length; i++) {
          this.current(current);
          const tile = plan.rects[i], sourcePixels = await this.readTile(input, tile, current);
          this.drawTile(sourcePixels, tile.source.right - tile.source.left, tile.source.bottom - tile.source.top,
            targetPixels, outputWidth, tile, rotation, current);
        }
      } else {
        const strips = plan.strips ?? [];
        for (let i = 0; i < strips.length; i++) {
          this.current(current);
          const strip = strips[i];
          await input.readPixels({ pixels, offset: strip.targetY * plan.width * 4, stride: plan.width * 4,
            region: { x: 0, y: strip.sourceY, size: { width: plan.width, height: strip.height } } });
          this.current(current);
        }
      }
      if (plan.pixelFormat === 'argb8888') {
        // ImageKit regional reads are BGRA_8888. Convert to RGBA_8888 before
        // creating the explicitly verified 32-bit output PixelMap.
        for (let i = 0; i < targetPixels.length; i += 4) {
          const blue = targetPixels[i]; targetPixels[i] = targetPixels[i + 2]; targetPixels[i + 2] = blue;
        }
      }
      if (this.diagnosticObserver !== undefined) this.observeDiagnostic({ stage: 'graphics', event: 'pre-encode', width: outputWidth, height: outputHeight, pixelFormat: plan.pixelFormat === 'argb8888' ? 'rgba8888' : 'bgra8888', pixels: targetPixels });
      await releaseInput();
      // Decoder coefficient/interlace surfaces belong to ImageSource and can
      // outlive its input PixelMap. End that ownership before the pack stage.
      await releaseSource();
      this.current(current);
      const outputSize = { width: outputWidth, height: outputHeight };
      output = await image.createPixelMap(pixels, { size: outputSize, srcPixelFormat: plan.pixelFormat === 'argb8888' ? image.PixelMapFormat.RGBA_8888 : image.PixelMapFormat.BGRA_8888,
        pixelFormat: outputPixelFormat, editable: false });
      if (this.diagnosticObserver !== undefined) this.observeDiagnostic({ stage: 'graphics', event: 'open', resource: 'pixel' });
      this.current(current);
      const packedInfo = await output.getImageInfo();
      const packedRow = output.getBytesNumberPerRow();
      const packedBytes = output.getPixelBytesNumber();
      if (packedInfo.size.width !== outputWidth || packedInfo.size.height !== outputHeight || packedInfo.pixelFormat !== outputPixelFormat ||
        !Number.isSafeInteger(packedRow) || packedRow < outputWidth * outputBytesPerPixel || !Number.isSafeInteger(packedBytes) || packedBytes < outputWidth * outputHeight * outputBytesPerPixel) throw new Error('MANGA_GRAPHICS_MEMORY_BUDGET');
      this.workingSet(size.width, size.height, bytes.length, size.width * size.height * 4, Math.max(packedBytes, packedRow * outputHeight));
      this.current(current);
      packer = image.createImagePacker();
      if (this.diagnosticObserver !== undefined) this.observeDiagnostic({ stage: 'graphics', event: 'open', resource: 'packer' });
      const encoded = plan.format === 'png'
        ? await packer.packToData(output, { format: 'image/png', quality: 100, bufferSize: MAX_BYTES })
        : await packer.packToData(output, { format: 'image/jpeg', quality: 90, bufferSize: MAX_BYTES });
      this.current(current);
      const result = new Uint8Array(encoded);
      if (result.length < 1 || result.length > MAX_BYTES) throw new Error('MANGA_GRAPHICS_OUTPUT_BUDGET');
      return result;
    } catch (error) {
      transformFailed = true;
      throw error;
    } finally {
      let cleanupFailed = false;
      let firstCleanupError: unknown;
      const release = async (dispose: () => Promise<void>, resource?: 'packer' | 'pixel'): Promise<void> => {
        try {
          await dispose();
          if (resource !== undefined && this.diagnosticObserver !== undefined)
            this.observeDiagnostic({ stage: 'graphics', event: 'release', resource });
        } catch (error) {
          if (resource !== undefined && this.diagnosticObserver !== undefined)
            this.observeDiagnostic({ stage: 'graphics', event: 'release-error', resource });
          if (!cleanupFailed) {
            cleanupFailed = true;
            firstCleanupError = error;
          }
        }
      };
      const ownedPacker = packer;
      const ownedOutput = output;
      if (ownedPacker !== undefined) await release((): Promise<void> => ownedPacker.release(), 'packer');
      if (ownedOutput !== undefined) await release((): Promise<void> => ownedOutput.release(), 'pixel');
      await release(releaseInput);
      await release(releaseSource);
      if (!transformFailed && cleanupFailed) throw firstCleanupError;
    }
  }
}
