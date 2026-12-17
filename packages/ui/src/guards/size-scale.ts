import { readFileSync, readdirSync } from "node:fs";

const SPACING = String.raw`-?(?:p[xytrblse]?|m[xytrblse]?|gap(?:-[xy])?|space-[xy])`;

/** Finds the class `body` in source text, where a class starts after a quote, a space or a variant's colon. */
export const cls = (body: string) => new RegExp(String.raw`(?<=[\s"'\`:])${body}(?=[\s"'\`]|$)`, "g");

const FORBIDDEN = [
  cls(String.raw`${SPACING}-\d*\.\d+`),
  cls(String.raw`${SPACING}-\[-?[\d.]+(?:px|rem)\]`),
  cls(String.raw`(?:h|size)-[579]|min-h-7`),
];

const PIXEL_HEIGHT = cls(String.raw`(?:min-|max-)?h-\[(\d+)px\]`);
const LINES = new Set(["h-[1px]", "h-[2px]"]);

/**
 * The classes in the .tsx files under `dirs` (folders of `root`) that leave the size scale: a control
 * height other than 24, 32 or 40px, or padding, margin or a gap off the 4px grid.
 */
export function offScale(root: URL, dirs: ReadonlyArray<string>): Array<string> {
  const hits: Array<string> = [];
  for (const dir of dirs) {
    for (const file of readdirSync(new URL(`${dir}/`, root), { recursive: true, encoding: "utf8" })) {
      if (!file.endsWith(".tsx")) { continue; }
      const path = `${dir}/${file}`;
      const source = readFileSync(new URL(path, root), "utf8");
      for (const pattern of FORBIDDEN) {
        for (const [name] of source.matchAll(pattern)) { hits.push(`${path}: ${name}`); }
      }
      for (const [name, px] of source.matchAll(PIXEL_HEIGHT)) {
        if (Number(px) % 4 !== 0 && !LINES.has(name)) { hits.push(`${path}: ${name}`); }
      }
    }
  }
  return hits;
}
