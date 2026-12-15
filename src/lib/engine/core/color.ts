// Colors are packed 0xRRGGBBAA unsigned integers. 0 is fully transparent.
export type Color = number;

export const TRANSPARENT: Color = 0;

export function pack(r: number, g: number, b: number, a = 255): Color {
  return (((r & 255) << 24) | ((g & 255) << 16) | ((b & 255) << 8) | (a & 255)) >>> 0;
}

export function channels(c: Color): [number, number, number, number] {
  return [(c >>> 24) & 255, (c >>> 16) & 255, (c >>> 8) & 255, c & 255];
}

/** "#rgb", "#rgba", "#rrggbb", "#rrggbbaa" (leading # optional). */
export function parseHex(s: string): Color | undefined {
  let h = s.startsWith("#") ? s.slice(1) : s;
  if (!/^[0-9a-fA-F]+$/.test(h)) { return undefined; }
  if (h.length === 3 || h.length === 4) { h = h.replaceAll(/./g, (d) => d + d); }
  if (h.length === 6) { h += "ff"; }
  if (h.length !== 8) { return undefined; }
  const c = Number.parseInt(h, 16) >>> 0;
  return (c & 255) === 0 ? TRANSPARENT : c;
}

export function toHex(c: Color): string {
  const [r, g, b, a] = channels(c);
  return "#" + hexByte(r) + hexByte(g) + hexByte(b) + (a === 255 ? "" : hexByte(a));
}

function hexByte(n: number): string {
  return n.toString(16).padStart(2, "0");
}

/** Darken toward black by k (0..1); result is opaque. */
export function darken(c: Color, k: number): Color {
  const [r, g, b] = channels(c);
  return pack(r * (1 - k), g * (1 - k), b * (1 - k));
}

/**
 * A few colors to test many pixels against. A pixel like the one before it reuses that answer.
 * Most others are none of the colors, and one table read says so; only the rest go on to the Set.
 */
export class ColorSet {
  private readonly colors = new Set<Color>();
  private readonly maybe = new Uint8Array(256);
  private last = -1;
  private hit = false;

  add(c: Color): void {
    this.colors.add(c);
    this.maybe[Math.imul(c, 0x9e_37_79_b1) >>> 24] = 1;
    this.last = -1;
  }

  has(c: Color): boolean {
    if (c === this.last) { return this.hit; }
    this.last = c;
    return (this.hit = this.maybe[Math.imul(c, 0x9e_37_79_b1) >>> 24] === 1 && this.colors.has(c));
  }
}
