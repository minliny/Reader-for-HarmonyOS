import type { image } from '@kit.ImageKit';

export type ReadingBodyImagePayload = {
  /**
   * Kept optional for the shared DTO boundary. Production Harmony rendering
   * uses the file URI below; PixelMaps are decode-time validation/downsample
   * objects and are released before this payload is published.
   */
  pixelMap: image.PixelMap | undefined;
  /**
   * Decoded image materialized as an app-cache file. ArkUI renders the body
   * image from this `file://` URI: on this device Image(PixelMap) mounts but
   * never paints regardless of how the PixelMap is created, while file-backed
   * images render through the same loader as resource images.
   */
  fileUri: string;
  width: number;
  height: number;
  intrinsicWidth: number;
  intrinsicHeight: number;
  regionY?: number;
  revision: string;
};
