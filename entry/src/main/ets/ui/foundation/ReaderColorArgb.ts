/**
 * Parse `#RGB`, `#ARGB`, `#RRGGBB`, `#AARRGGBB`, `rgb(...)`, or `rgba(...)` into packed ARGB.
 * Falls back to opaque black (`0xFF000000`) when input cannot be parsed.
 */
export function readerParseArgbColor(color: string): number {
  const trimmed = color.trim();
  if (trimmed.startsWith('#')) {
    const hex = trimmed.slice(1);
    if (hex.length === 3) {
      const r = Number.parseInt(hex[0] + hex[0], 16);
      const g = Number.parseInt(hex[1] + hex[1], 16);
      const b = Number.parseInt(hex[2] + hex[2], 16);
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
        return ((0xFF << 24) | (r << 16) | (g << 8) | b) >>> 0;
      }
    } else if (hex.length === 4) {
      const a = Number.parseInt(hex[0] + hex[0], 16);
      const r = Number.parseInt(hex[1] + hex[1], 16);
      const g = Number.parseInt(hex[2] + hex[2], 16);
      const b = Number.parseInt(hex[3] + hex[3], 16);
      if (Number.isFinite(a) && Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
        return ((a << 24) | (r << 16) | (g << 8) | b) >>> 0;
      }
    } else if (hex.length === 6) {
      const rgb = Number.parseInt(hex, 16);
      if (Number.isFinite(rgb)) {
        return ((0xFF << 24) | rgb) >>> 0;
      }
    } else if (hex.length === 8) {
      const argb = Number.parseInt(hex, 16);
      if (Number.isFinite(argb)) {
        return argb >>> 0;
      }
    }
    return 0xFF000000;
  }
  const rgbaMatch = /^rgba?\(\s*([0-9.]+)\s*,\s*([0-9.]+)\s*,\s*([0-9.]+)(?:\s*,\s*([0-9.]+))?\s*\)$/i.exec(trimmed);
  if (rgbaMatch !== null) {
    const r = Math.max(0, Math.min(255, Math.round(Number(rgbaMatch[1]))));
    const g = Math.max(0, Math.min(255, Math.round(Number(rgbaMatch[2]))));
    const b = Math.max(0, Math.min(255, Math.round(Number(rgbaMatch[3]))));
    const alphaRaw = rgbaMatch[4] !== undefined ? Number(rgbaMatch[4]) : 1;
    const a = Math.max(0, Math.min(255, Math.round(alphaRaw * 255)));
    return ((a << 24) | (r << 16) | (g << 8) | b) >>> 0;
  }
  return 0xFF000000;
}
