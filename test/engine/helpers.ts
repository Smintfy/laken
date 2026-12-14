import { TRANSPARENT } from "../../src/lib/engine/core/color.ts";
import { ArtError } from "../../src/lib/engine/core/errors.ts";
import type { Project } from "../../src/lib/engine/core/project.ts";
import { loadSource } from "../../src/lib/engine/runtime/load.ts";

/** Palette prelude on line 1 (no newline), so test sources keep their own line numbers. */
export const PAL = 'use("pico8"); pal({ k: 0, r: 8, w: 7, g: 11 }); ';

/** Build `name` from source and return its pixels as palette-key rows. */
export function art(src: string, name: string, trace = false): string {
  const p = loadSource(src, "t.js", { trace });
  return keys(p, name);
}

/** `name`'s pixels as palette-key rows: its image at time 0, or `img`. */
export function keys(p: Project, name: string, img = p.image(name)): string {
  const rev = p.assetDef(name).pal.reverse();
  const rows: Array<string> = [];
  for (let y = 0; y < img.h; y++) {
    let r = "";
    for (let x = 0; x < img.w; x++) {
      const c = img.data[y * img.w + x];
      r += c === TRANSPARENT ? "." : rev.get(c) ?? "?";
    }
    rows.push(r);
  }
  return rows.join("\n");
}

/** The error thrown while loading + building `name`. */
export function failure(src: string, name?: string): ArtError {
  try {
    const p = loadSource(src, "t.js");
    if (name) { p.image(name); }
  } catch (error) {
    if (error instanceof ArtError) { return error; }
    throw new Error("expected a ArtError, got " + String(error), { cause: error });
  }
  throw new Error("expected a failure");
}
