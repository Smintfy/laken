import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Img } from "../../src/core/image.ts";
import type { Project } from "../../src/core/project.ts";
import { encodeGif as encodeGifBytes } from "../../src/runtime/gif.ts";
import type { GifFrame } from "../../src/runtime/gif.ts";
import { buildOutputs } from "../../src/runtime/outputs.ts";
import type { OutputOptions } from "../../src/runtime/outputs.ts";
import { encodePng as encodePngBytes } from "../../src/runtime/png.ts";

export function writeOutputs(p: Project, out: string, opts: OutputOptions = {}) {
  const r = buildOutputs(p, opts);
  for (const f of r.files) {
    mkdirSync(dirname(join(out, f.path)), { recursive: true });
    writeFileSync(join(out, f.path), f.bytes);
  }
  return { lines: r.lines, errors: r.errors };
}

export const encodeGif = (frames: Array<GifFrame>): Buffer => Buffer.from(encodeGifBytes(frames));
export const encodePng = (img: Img): Buffer => Buffer.from(encodePngBytes(img));
