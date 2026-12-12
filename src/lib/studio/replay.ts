// Painting replay: the image after any step of an asset's build. Ported from the step decoder
// in claude-pxl's viewer (src/viewer/app.ts).
import type { AssetPayload, PaintStep } from "../pxl/runtime/protocol.ts";

/** Pixels packed 0xRRGGBBAA, row by row. */
export interface Pic {
  w: number;
  h: number;
  data: Uint32Array;
}

const CHECKPOINT_EVERY = 32;

export class Replay {
  private readonly steps: PaintStep[];
  private readonly final: Pic;
  private readonly checkpoints = new Map<number, Pic>();

  constructor(asset: Pick<AssetPayload, "steps" | "w" | "h" | "image">) {
    this.steps = asset.steps;
    this.final = { w: asset.w, h: asset.h, data: asset.image };
  }

  /** Number of steps. The last one shows the finished image. */
  get length(): number {
    return this.steps.length;
  }

  /** The image after step `n`, clamped to the steps there are. The caller owns the result. */
  at(n: number): Pic {
    if (!this.steps.length) return this.final;
    const target = Math.max(0, Math.min(Math.floor(n), this.steps.length - 1));
    let from = target;
    while (from > 0 && !this.checkpoints.has(from)) from--;
    const start = this.checkpoints.get(from);
    let pic: Pic = start
      ? { ...start, data: start.data.slice() }
      : { w: this.steps[0].w, h: this.steps[0].h, data: this.steps[0].full?.slice() ?? new Uint32Array(this.steps[0].w * this.steps[0].h) };
    if (!start) this.checkpoints.set(0, { ...pic, data: pic.data.slice() });
    for (let i = from + 1; i <= target; i++) {
      const step = this.steps[i];
      if (step.full) pic = { w: step.w, h: step.h, data: step.full.slice() };
      else if (step.changes) for (let j = 0; j < step.changes.length; j += 2) pic.data[step.changes[j]] = step.changes[j + 1];
      if (i % CHECKPOINT_EVERY === 0 && !this.checkpoints.has(i)) this.checkpoints.set(i, { ...pic, data: pic.data.slice() });
    }
    return pic;
  }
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
    const color = parseInt(hex.slice(1).padEnd(8, "f"), 16) >>> 0;
    if (!keys.has(color) || /[A-Za-z]/.test(key)) keys.set(color, key);
  }
  return keys;
}
