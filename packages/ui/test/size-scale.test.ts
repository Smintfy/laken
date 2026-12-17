import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { cls, offScale } from "../src/guards/size-scale.ts";

const ROOT = new URL("../", import.meta.url);

test("controls are 24, 32 or 40px tall, and padding, margin and gaps sit on the 4px grid", () => {
  assert.deepEqual(offScale(ROOT, ["src/components"]), []);
});

const RINGED = ["button", "toggle", "input", "input-group", "textarea", "item", "badge"];

test("control frames are inset rings, so they take no space from the content", () => {
  const hits: Array<string> = [];
  for (const name of RINGED) {
    const path = `src/components/ui/${name}.tsx`;
    const source = readFileSync(new URL(path, ROOT), "utf8");
    for (const [border] of source.matchAll(cls(String.raw`(?:[^\s"'\`]*:)?border(?:-(?:0|transparent|input|border|ring|destructive(?:\/\d+)?|inherit))?`))) {
      if (!border.startsWith("file:")) { hits.push(`${path}: ${border}`); }
    }
  }
  assert.deepEqual(hits, []);
});
