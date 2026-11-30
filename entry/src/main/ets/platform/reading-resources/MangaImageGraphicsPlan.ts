import type { JsonObject } from '@reader/core-harmony';

export interface MangaGraphicsDimensions { width: number; height: number }
export interface MangaGraphicsStrip { sourceY: number; targetY: number; height: number }
export interface MangaGraphicsRect { left: number; top: number; right: number; bottom: number }
export interface MangaGraphicsTile { source: MangaGraphicsRect; target: MangaGraphicsRect }
export interface MangaGraphicsPlan extends MangaGraphicsDimensions {
  strips?: MangaGraphicsStrip[];
  version?: number;
  outputWidth?: number;
  outputHeight?: number;
  format?: 'jpeg' | 'png';
  quality?: number;
  pixelFormat?: 'rgb565' | 'argb8888';
  rotation?: 0 | 90 | 180 | 270;
  rects?: MangaGraphicsTile[];
}
export interface MangaImageGraphicsAdapter {
  inspect(bytes: Uint8Array, current: () => boolean): Promise<MangaGraphicsDimensions>;
  transform(bytes: Uint8Array, plan: JsonObject, current: () => boolean): Promise<Uint8Array>;
}
export function validateMangaGraphicsDimensions(width: unknown, height: unknown): MangaGraphicsDimensions {
  if (typeof width !== 'number' || typeof height !== 'number' || !Number.isSafeInteger(width) || !Number.isSafeInteger(height) ||
    width < 1 || height < 1 || width > 4096 || height > 65536 || width * height > 16 * 1024 * 1024) {
    throw new Error('MANGA_GRAPHICS_DIMENSIONS');
  }
  return { width, height };
}
export function validateMangaGraphicsPlan(value: JsonObject): MangaGraphicsPlan {
  const size = validateMangaGraphicsDimensions(value['width'], value['height']);
  if (value['__readerMangaGraphicsPlan'] !== true || value['format'] !== 'jpeg' || value['quality'] !== 90 || value['pixelFormat'] !== 'rgb565') {
    if (value['__readerMangaGraphicsPlan'] !== true || value['version'] !== 2) throw new Error('MANGA_GRAPHICS_FORMAT');
    const outputWidth = value['outputWidth'], outputHeight = value['outputHeight'];
    if (typeof outputWidth !== 'number' || typeof outputHeight !== 'number' || !Number.isSafeInteger(outputWidth) || !Number.isSafeInteger(outputHeight) ||
      outputWidth < 1 || outputHeight < 1 || outputWidth > 4096 || outputHeight > 65536 || outputWidth * outputHeight > 16 * 1024 * 1024) {
      throw new Error('MANGA_GRAPHICS_DIMENSIONS');
    }
    const formatValue = value['format'], pixelFormatValue = value['pixelFormat'], rotationValue = value['rotation'];
    const format = formatValue as 'jpeg' | 'png', pixelFormat = pixelFormatValue as 'rgb565' | 'argb8888', rotation = rotationValue as 0 | 90 | 180 | 270;
    if ((formatValue !== 'jpeg' && formatValue !== 'png') || (pixelFormatValue !== 'rgb565' && pixelFormatValue !== 'argb8888') ||
      (rotationValue !== 0 && rotationValue !== 90 && rotationValue !== 180 && rotationValue !== 270) ||
      (format === 'jpeg' && value['quality'] !== 90) || (format === 'png' && value['quality'] !== undefined && value['quality'] !== null) ||
      ((rotation === 90 || rotation === 270) && (outputWidth !== size.height || outputHeight !== size.width)) ||
      ((rotation === 0 || rotation === 180) && (outputWidth !== size.width || outputHeight !== size.height))) {
      throw new Error('MANGA_GRAPHICS_FORMAT');
    }
    const rawRects = value['rects'];
    if (!Array.isArray(rawRects) || rawRects.length < 1 || rawRects.length > 256) throw new Error('MANGA_GRAPHICS_RECTS');
    const rect = (raw: unknown, w: number, h: number): MangaGraphicsRect => {
      if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('MANGA_GRAPHICS_RECT');
      const item = raw as JsonObject, left = item['left'], top = item['top'], right = item['right'], bottom = item['bottom'];
      if (typeof left !== 'number' || typeof top !== 'number' || typeof right !== 'number' || typeof bottom !== 'number' ||
        !Number.isSafeInteger(left) || !Number.isSafeInteger(top) || !Number.isSafeInteger(right) || !Number.isSafeInteger(bottom) ||
        left < 0 || top < 0 || left >= right || top >= bottom || right > w || bottom > h) throw new Error('MANGA_GRAPHICS_RECT');
      return { left, top, right, bottom };
    };
    const tiles: MangaGraphicsTile[] = rawRects.map((raw: unknown): MangaGraphicsTile => {
      if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('MANGA_GRAPHICS_RECT');
      const item = raw as JsonObject;
      return { source: rect(item['source'], size.width, size.height), target: rect(item['target'], outputWidth, outputHeight) };
    });
    const covered = (items: MangaGraphicsRect[], w: number, h: number): boolean => {
      let area = 0;
      for (let i = 0; i < items.length; i++) {
        const current = items[i], currentArea = (current.right - current.left) * (current.bottom - current.top);
        area += currentArea;
        for (let j = 0; j < i; j++) {
          const other = items[j];
          if (current.left < other.right && other.left < current.right && current.top < other.bottom && other.top < current.bottom) return false;
        }
      }
      return area === w * h;
    };
    if (!covered(tiles.map((tile: MangaGraphicsTile): MangaGraphicsRect => tile.source), size.width, size.height) ||
      !covered(tiles.map((tile: MangaGraphicsTile): MangaGraphicsRect => tile.target), outputWidth, outputHeight)) throw new Error('MANGA_GRAPHICS_COVERAGE');
    return { width: size.width, height: size.height, version: 2, outputWidth, outputHeight,
      format, quality: format === 'jpeg' ? 90 : undefined, pixelFormat, rotation, rects: tiles };
  }
  const rows = value['strips'];
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > 64) throw new Error('MANGA_GRAPHICS_STRIPS');
  const strips: MangaGraphicsStrip[] = [];
  rows.forEach((raw): void => {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('MANGA_GRAPHICS_STRIP');
    const item = raw as JsonObject, sourceY = item['sourceY'], targetY = item['targetY'], height = item['height'];
    if (typeof sourceY !== 'number' || typeof targetY !== 'number' || typeof height !== 'number' ||
      !Number.isSafeInteger(sourceY) || !Number.isSafeInteger(targetY) || !Number.isSafeInteger(height) ||
      sourceY < 0 || targetY < 0 || height < 1 || sourceY + height > size.height || targetY + height > size.height) {
      throw new Error('MANGA_GRAPHICS_STRIP');
    }
    strips.push({ sourceY, targetY, height });
  });
  const source = [...strips].sort((a: MangaGraphicsStrip, b: MangaGraphicsStrip): number => a.sourceY - b.sourceY);
  const target = [...strips].sort((a: MangaGraphicsStrip, b: MangaGraphicsStrip): number => a.targetY - b.targetY);
  let sourceEnd = 0, targetEnd = 0;
  for (let i = 0; i < strips.length; i++) {
    if (source[i].sourceY !== sourceEnd || target[i].targetY !== targetEnd) throw new Error('MANGA_GRAPHICS_COVERAGE');
    sourceEnd += source[i].height; targetEnd += target[i].height;
  }
  if (sourceEnd !== size.height || targetEnd !== size.height) throw new Error('MANGA_GRAPHICS_COVERAGE');
  return { width: size.width, height: size.height, strips };
}
