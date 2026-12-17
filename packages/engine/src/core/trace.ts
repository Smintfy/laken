import type { Img } from "./image.ts";

/**
 * One painting step. Either `full` (first frame or size change) or `changes` as a flat
 * [index, color, index, color, ...] list against the previous frame.
 */
export interface Frame {
  label: string;
  loc?: string;
  w: number;
  h: number;
  full?: Uint32Array;
  changes?: Uint32Array;
}

let scratchChanges = new Uint32Array(1024);
const SCRATCH_KEEP = 1 << 20;

interface LatePicture {
  data: Uint32Array;
  live: boolean;
  w: number;
  h: number;
}

/** Records the composite image after every painting step of one asset build. */
export class Trace {
  frames: Array<Frame> = [];
  /** Steps that happened after `max` was reached (folded into the last frame). */
  dropped = 0;
  private max: number;
  private shown?: Uint32Array;
  private w = 0;
  private h = 0;
  private late?: LatePicture;

  constructor(max = 4000) {
    this.max = max;
  }

  /** No more frames are being recorded: further steps only count. */
  get dropping(): boolean {
    return this.frames.length >= this.max - 1;
  }

  /** Record a whole image as the next step. */
  record(label: string, loc: string | undefined, img: Img): void {
    this.step(label, loc, img.w, img.h, img.data, true, 0, 0, img.w - 1, img.h - 1);
  }

  /**
   * Record the next step. Its picture is `data` inside the rectangle (inclusive bounds) and the
   * previous step's picture outside it, so only the rectangle is read: unless the size changed,
   * which takes all of `data`. `live` says `data` is the buffer the build keeps drawing into,
   * and not a composite made for this step.
   */
  step(label: string, loc: string | undefined, w: number, h: number, data: Uint32Array, live: boolean, x0: number, y0: number, x1: number, y1: number): void {
    if (!this.dropping) { return this.push(label, loc, w, h, data, x0, y0, x1, y1); }
    this.dropped++;
    if (live) {
      this.late = { data, live: true, w, h };
      return;
    }
    const prev = this.late, before = prev?.data ?? this.shown;
    const sameSize = prev ? w === prev.w && h === prev.h : w === this.w && h === this.h;
    const whole = x0 <= 0 && y0 <= 0 && x1 >= w - 1 && y1 >= h - 1;
    if (whole || !before || !sameSize) {
      this.late = { data: data.slice(), live: false, w, h };
      return;
    }
    const late = prev && !prev.live ? prev.data : before.slice();
    for (let y = y0; y <= y1; y++) { late.set(data.subarray(y * w + x0, y * w + x1 + 1), y * w + x0); }
    this.late = { data: late, live: false, w, h };
  }

  /** Make sure the last frame shows the final image. */
  finish(img: Img): void {
    const late = this.late;
    if (this.dropped && late) { this.push(`… ${this.dropped} more steps`, undefined, late.w, late.h, late.data, 0, 0, late.w - 1, late.h - 1); }
    const last = this.shown;
    if (!last || this.w !== img.w || this.h !== img.h || !sameData(last, img.data)) { this.push("final", undefined, img.w, img.h, img.data, 0, 0, img.w - 1, img.h - 1); }
    this.shown = this.late = undefined;
  }

  private push(label: string, loc: string | undefined, w: number, h: number, data: Uint32Array, x0: number, y0: number, x1: number, y1: number): void {
    const shown = this.shown;
    if (!shown || this.w !== w || this.h !== h) {
      this.frames.push({ label, loc, w, h, full: data.slice() });
      this.shown = data.slice();
      this.w = w;
      this.h = h;
      return;
    }
    let n = 0, out = scratchChanges;
    for (let y = y0; y <= y1; y++) {
      const end = y * w + x1;
      for (let i = y * w + x0; i <= end; i++) {
        const c = data[i];
        if (c === shown[i]) { continue; }
        if (n + 2 > out.length) {
          const grown = new Uint32Array(out.length * 2);
          grown.set(out);
          out = grown;
        }
        out[n++] = i;
        out[n++] = c;
        shown[i] = c;
      }
    }
    this.frames.push({ label, loc, w, h, changes: out.slice(0, n) });
    scratchChanges = out.length > SCRATCH_KEEP ? new Uint32Array(1024) : out;
  }
}

function sameData(a: Uint32Array, b: Uint32Array): boolean {
  if (a.length !== b.length) { return false; }
  for (let i = 0; i < a.length; i++) { if (a[i] !== b[i]) { return false; } }
  return true;
}
