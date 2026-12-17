import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const SRC = new URL("../../src/", import.meta.url);

const SPACING = String.raw`-?(?:p[xytrblse]?|m[xytrblse]?|gap(?:-[xy])?|space-[xy])`;
/** A class starts after whitespace, a quote or a variant's colon, and ends before whitespace or a quote. */
const cls = (body: string) => new RegExp(String.raw`(?<=[\s"'\`:])${body}(?=[\s"'\`]|$)`, "g");

const FORBIDDEN = [
  cls(String.raw`${SPACING}-\d*\.\d+`),
  cls(String.raw`${SPACING}-\[-?[\d.]+(?:px|rem)\]`),
  cls(String.raw`(?:h|size)-[579]|min-h-7`),
];

const PIXEL_HEIGHT = cls(String.raw`(?:min-|max-)?h-\[(\d+)px\]`);
/** Pixel heights that are lines, not boxes. */
const LINES = new Set(["h-[1px]", "h-[2px]"]);

test("controls are 24, 32 or 40px tall, and padding, margin and gaps sit on the 4px grid", () => {
  const hits: Array<string> = [];
  for (const dir of ["components", "app"]) {
    for (const file of readdirSync(new URL(dir, SRC), { recursive: true, encoding: "utf8" })) {
      if (!file.endsWith(".tsx")) { continue; }
      const path = `src/${dir}/${file}`;
      const source = readFileSync(new URL(`${dir}/${file}`, SRC), "utf8");
      for (const pattern of FORBIDDEN) {
        for (const [name] of source.matchAll(pattern)) { hits.push(`${path}: ${name}`); }
      }
      for (const [name, px] of source.matchAll(PIXEL_HEIGHT)) {
        if (Number(px) % 4 !== 0 && !LINES.has(name)) { hits.push(`${path}: ${name}`); }
      }
    }
  }
  assert.deepEqual(hits, []);
});

/** Controls whose frame is drawn as an inset ring. A border would take a pixel of their padding and move their content off the grid. */
const RINGED = ["button", "toggle", "input", "input-group", "textarea", "item", "badge"];

test("control frames are inset rings, so they take no space from the content", () => {
  const hits: Array<string> = [];
  for (const name of RINGED) {
    const source = readFileSync(new URL(`components/ui/${name}.tsx`, SRC), "utf8");
    for (const [border] of source.matchAll(cls(String.raw`(?:[^\s"'\`]*:)?border(?:-(?:0|transparent|input|border|ring|destructive(?:\/\d+)?|inherit))?`))) {
      if (!border.startsWith("file:")) { hits.push(`src/components/ui/${name}.tsx: ${border}`); }
    }
  }
  assert.deepEqual(hits, []);
});
