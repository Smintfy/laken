import { test } from "node:test";
import assert from "node:assert/strict";
import { buildReport } from "../../src/lib/agent/report.ts";
import { Session } from "../../src/lib/pxl/runtime/session.ts";

const withoutTiming = (text: string) => text.replace(/in \d+ms/, "in Nms");

test("first build lists every asset; a rebuild lists only what changed", () => {
  const s = new Session();
  const src = `use("pico8")\nsprite("a", "8")\nsprite("b", "9")\nanim("c", { w: 1, h: 1, frames: 2 }, (c) => c.px(0, 0, c.frame ? "8" : "9"))`;
  assert.equal(withoutTiming(buildReport(s.build(src), "art.px.js").text),
    "art.px.js built in Nms: 3 assets, 0 errors.\nchanged (3):\n  sprite a 1x1\n  sprite b 1x1\n  anim c 1x1 (2 frames, 250ms)");
  assert.equal(withoutTiming(buildReport(s.build(src.replace('"a", "8"', '"a", "7"')), "art.px.js").text),
    "art.px.js built in Nms: 3 assets, 0 errors.\nchanged (1):\n  sprite a 1x1\n2 other assets are unchanged.");
  assert.equal(withoutTiming(buildReport(s.build(src.replace('"a", "8"', '"a", "7"') + "\n// note"), "art.px.js").text),
    "art.px.js built in Nms: 3 assets, 0 errors.\nNo asset's pixels changed.");
});

test("errors and console output are listed in full", () => {
  const report = buildReport(new Session().build(`use("pico8")\nconsole.log("w =", 3)\nsprite("ok", "8")\nsprite("bad", "z")\nsheet("s", ["none*"])`), "art.px.js");
  assert.deepEqual([report.assets, report.errors], [2, 2]);
  assert.equal(withoutTiming(report.text), [
    "art.px.js built in Nms: 2 assets, 2 errors.",
    "changed (1):",
    "  sprite ok 1x1",
    "error: art.px.js:4:1: sprite 'bad' > grid #1: unknown color key 'z' (have: 0123456789abcdef) at grid row 0, col 0",
    "error: art.px.js:5:1: sheet 's': sheet is empty (no entries matched)",
    "console:",
    "  w = 3",
  ].join("\n"));
});

test("a file that does not load says so", () => {
  assert.deepEqual(buildReport(new Session().build("sprite("), "art.px.js"), {
    text: "art.px.js did not load, so nothing was built.\nerror: art.px.js:1:8: Unexpected end of input",
    assets: 0,
    errors: 1,
  });
});
