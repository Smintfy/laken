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
  return "#" + ((c & 255) === 255 ? (c >>> 8).toString(16).padStart(6, "0") : (c >>> 0).toString(16).padStart(8, "0"));
}

/** Darken toward black by k (0..1); result is opaque. */
export function darken(c: Color, k: number): Color {
  const [r, g, b] = channels(c);
  return pack(r * (1 - k), g * (1 - k), b * (1 - k));
}

/** Whether a pixel's color is one of a few. It is asked once a pixel, so the answer has to be cheap. */
export interface ColorTest {
  has(c: Color): boolean;
}

/** Each color sits alone in the slot its hash names, so one probe answers for any pixel and a miss costs no more. */
class ColorTable implements ColorTest {
  readonly slots = new Uint32Array(4096);

  has(c: Color): boolean {
    return this.slots[Math.imul(c, 0x9e_37_79_b1) >>> 20] === c && c !== 0;
  }
}

/** Takes anything a Set does, and asks one only for a color that could be in it. */
class ColorSet implements ColorTest {
  private readonly colors = new Set<Color>();
  private readonly hashPrefilter = new Uint8Array(256);
  private last = -1;
  private hit = false;

  add(c: Color): void {
    this.colors.add(c);
    this.hashPrefilter[Math.imul(c, 0x9e_37_79_b1) >>> 24] = 1;
    this.last = -1;
  }

  has(c: Color): boolean {
    if (c === this.last) { return this.hit; }
    this.last = c;
    return (this.hit = this.hashPrefilter[Math.imul(c, 0x9e_37_79_b1) >>> 24] === 1 && this.colors.has(c));
  }
}

/**
 * A test for the colors `resolve` makes of `keys`, each resolved just before it is taken in, as the
 * loop this stands for did. A null is the palette's "leave the pixel" and is skipped. The table
 * serves when every color is a whole packed color in a slot of its own and none is transparent,
 * which an empty slot looks like; a color() of the art file's own can return anything else.
 */
export function colorSet<K>(keys: Iterable<K>, resolve: (key: K) => Color | null): ColorTest {
  const table = new ColorTable(), set = new ColorSet();
  let fits = true;
  for (const key of keys) {
    const c = resolve(key);
    if (c === null) { continue; }
    set.add(c);
    if (typeof c !== "number" || c >>> 0 !== c || c === 0) {
      fits = false;
      continue;
    }
    const i = Math.imul(c, 0x9e_37_79_b1) >>> 20, held = table.slots[i];
    if (held !== 0 && held !== c) { fits = false; }
    table.slots[i] = c;
  }
  return fits ? table : set;
}

/** Intern packed RGB or RGBA values in encounter order for quantization and statistics. */
export class Histogram {
  colors = new Uint32Array(256);
  count = new Float64Array(256);
  size = 0;
  private slots = new Int32Array(512);
  private shift = 23;

  /** GIF collapses nonzero alpha into RGB. Return whether any pixel needs a transparent entry. */
  add(data: Uint32Array, rgbOnly = false): boolean {
    let transparent = false;
    for (let i = 0; i < data.length;) {
      const start = i, c = data[i++];
      while (i < data.length && data[i] === c) { i++; }
      if (rgbOnly ? (c & 255) === 0 : c === TRANSPARENT) { transparent = true; continue; }
      const k = this.at(rgbOnly ? c >>> 8 : c);
      this.count[k] += i - start;
    }
    return transparent;
  }

  at(color: number): number {
    const mask = this.slots.length - 1;
    let i = Math.imul(color, 0x9e_37_79_b1) >>> this.shift;
    while (this.slots[i]) {
      const k = this.slots[i] - 1;
      if (this.colors[k] === color) { return k; }
      i = (i + 1) & mask;
    }
    if (this.size === this.colors.length) {
      this.grow();
      return this.at(color);
    }
    this.colors[this.size] = color;
    this.slots[i] = ++this.size;
    return this.size - 1;
  }

  private grow(): void {
    const colors = new Uint32Array(this.size * 2), counts = new Float64Array(this.size * 2);
    colors.set(this.colors);
    counts.set(this.count);
    this.colors = colors;
    this.count = counts;
    this.slots = new Int32Array(this.slots.length * 2);
    this.shift--;
    for (let k = 0; k < this.size; k++) {
      let i = Math.imul(colors[k], 0x9e_37_79_b1) >>> this.shift;
      while (this.slots[i]) { i = (i + 1) & (this.slots.length - 1); }
      this.slots[i] = k + 1;
    }
  }
}
