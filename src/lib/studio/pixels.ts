/** Pixels packed 0xRRGGBBAA, row by row. */
export interface Pic {
  w: number;
  h: number;
  data: Uint32Array;
}

/** Canvas ImageData bytes (R, G, B, A per pixel) for a packed image. */
export function rgbaBytes(pic: Pic): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(pic.data.length * 4);
  for (let i = 0; i < pic.data.length; i++) {
    const c = pic.data[i];
    out[i * 4] = c >>> 24;
    out[i * 4 + 1] = (c >>> 16) & 255;
    out[i * 4 + 2] = (c >>> 8) & 255;
    out[i * 4 + 3] = c & 255;
  }
  return out;
}

/** "#rrggbb", or "#rrggbbaa" when not opaque. */
export function hexOf(color: number): string {
  const rgb = (color >>> 8).toString(16).padStart(6, "0");
  const a = color & 255;
  return `#${rgb}${a === 255 ? "" : a.toString(16).padStart(2, "0")}`;
}

/** Packed color -> palette key, preferring letters over digits when several keys share a color. */
export function paletteKeys(palette: Record<string, string>): Map<number, string> {
  const keys = new Map<number, string>();
  for (const [key, hex] of Object.entries(palette)) {
    const color = Number.parseInt(hex.slice(1).padEnd(8, "f"), 16) >>> 0;
    if (!keys.has(color) || /[A-Za-z]/.test(key)) { keys.set(color, key); }
  }
  return keys;
}
