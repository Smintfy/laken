// Gives the upstream tests the Node-shaped API they were written against (files on disk,
// Buffers), backed by the in-memory runtime.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Img } from "../../../src/lib/pxl/core/image.ts";
import type { Project } from "../../../src/lib/pxl/core/project.ts";
import * as gif from "../../../src/lib/pxl/runtime/gif.ts";
import { type OutputOptions, buildOutputs } from "../../../src/lib/pxl/runtime/outputs.ts";
import * as png from "../../../src/lib/pxl/runtime/png.ts";

export function writeOutputs(p: Project, out: string, opts: OutputOptions = {}) {
  const r = buildOutputs(p, opts);
  for (const f of r.files) {
    mkdirSync(dirname(join(out, f.path)), { recursive: true });
    writeFileSync(join(out, f.path), f.bytes);
  }
  return { lines: r.lines, errors: r.errors };
}

export const encodeGif = (frames: gif.GifFrame[]): Buffer => Buffer.from(gif.encodeGif(frames));
export const encodePng = (img: Img): Buffer => Buffer.from(png.encodePng(img));
