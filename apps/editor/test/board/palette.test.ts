import { test } from "node:test";
import assert from "node:assert/strict";
import { NO_COLORS, PALETTE_KEYS, collected, countedFrom, hexSchema, hexesIn, paletteColorsSchema, renamed, repainted, sameColors, withColors, withPasted, without } from "../../src/lib/board/palette.ts";
import type { Counted } from "../../src/lib/board/palette.ts";

const hexes = (...list: Array<string>) => list.map((h) => hexSchema.parse(h));
const plain = (colors: ReadonlyArray<{ key: string; hex: string; name: string }>) => colors.map(({ key, hex, name }) => [key, hex, name]);
const counted = (written: Array<[string, number]>): Counted => ({ written: written.map(([hex, pixels]) => ({ hex: hexSchema.parse(hex), pixels })), more: 0, made: 0 });
const color = (key: string, hex: string, name = "") => ({ key, hex, name });
const nth = (i: number) => `#${i.toString(16).padStart(6, "0")}`;

test("hexesIn reads #rgb and #rrggbb anywhere and a line of six hex digits, lower case, each once, in order", () => {
  const text = "Outline #1B1630, leaf #8ccf63.\nglow #fa0 and #1b1630 again\nff0044\n#12345678 and #abcd are not colors\nab12cd is";
  assert.deepEqual(hexesIn(text), ["#1b1630", "#8ccf63", "#ffaa00", "#ff0044"]);
});

test("withColors gives each new color the first free key, skips one the palette holds, and counts what does not fit", () => {
  const { colors } = withColors(NO_COLORS, hexes("#000000", "#111111", "#222222"));
  const { colors: fewer } = withColors(without(colors, "1"), hexes("#222222", "#333333"));
  assert.deepEqual(plain(fewer), [["0", "#000000", ""], ["2", "#222222", ""], ["1", "#333333", ""]]);
  const full = withColors(NO_COLORS, Array.from({ length: 64 }, (_, i) => hexSchema.parse(nth(i))));
  assert.deepEqual([full.colors.length, full.left, full.colors.at(-1)?.key], [62, 2, "Z"]);
  assert.equal(PALETTE_KEYS.length, 62);
});

test("withPasted names a color from the words on its line, and leaves a line of several colors unnamed", () => {
  const note = "Colors:\n- outline: #1b1630\n* #4c8a44 oak dark,\nleaf #8ccf63 / glow #ffcc00\nffffff\n";
  const { colors, left } = withPasted(NO_COLORS, note);
  assert.deepEqual(plain(colors), [["0", "#1b1630", "outline"], ["1", "#4c8a44", "oak dark"], ["2", "#8ccf63", ""], ["3", "#ffcc00", ""], ["4", "#ffffff", ""]]);
  assert.equal(left, 0);
  const long = withPasted(NO_COLORS, `#123456 ${"a very long name for one color".repeat(2)}`);
  assert.deepEqual(plain(long.colors), [["0", "#123456", "a very long name for one"]]);
});

test("renamed, repainted and without change one color by its key and keep every other key", () => {
  const { colors } = withColors(NO_COLORS, hexes("#000000", "#111111"));
  assert.deepEqual(plain(renamed(colors, "1", "  rim\nlight ")), [["0", "#000000", ""], ["1", "#111111", "rim light"]]);
  const named = renamed(colors, "0", "outline");
  assert.deepEqual(plain(repainted(named, "0", hexSchema.parse("#0a0a0a"))), [["0", "#0a0a0a", "outline"], ["1", "#111111", ""]]);
  assert.equal(repainted(named, "0", hexSchema.parse("#111111")), named, "a color the palette holds is not taken twice");
  assert.deepEqual(plain(without(named, "0")), [["1", "#111111", ""]]);
});

test("sameColors compares key, color and name in order", () => {
  const { colors } = withColors(NO_COLORS, hexes("#000000", "#111111"));
  assert.equal(sameColors(colors, [{ key: "0", hex: "#000000", name: "" }, { key: "1", hex: "#111111", name: "" }]), true);
  assert.equal(sameColors(undefined, colors), false);
  assert.equal(sameColors(renamed(colors, "0", "ink"), colors), false);
  assert.equal(sameColors([...colors].reverse(), colors), false);
  assert.equal(sameColors([{ key: "2", hex: "#000000", name: "" }, colors[1]], colors), false);
});

test("a palette refuses a key twice, a color twice, a key outside 0-9a-zA-Z, a line break in a name, and a 63rd color", () => {
  assert.equal(paletteColorsSchema.safeParse([color("0", "#000000"), color("0", "#111111")]).success, false);
  assert.equal(paletteColorsSchema.safeParse([color("0", "#000000"), color("1", "#000000")]).success, false);
  assert.equal(paletteColorsSchema.safeParse([color("_", "#000000")]).success, false);
  assert.equal(paletteColorsSchema.safeParse([color("0", "#000000", "a\nb")]).success, false);
  assert.equal(paletteColorsSchema.safeParse([color("0", "#FFFFFF")]).success, false);
  assert.equal(paletteColorsSchema.safeParse(Array.from({ length: 63 }, (_, i) => color(PALETTE_KEYS[i % 62], nth(i)))).success, false);
  assert.equal(paletteColorsSchema.safeParse([color("Z", "#000000", "outline")]).success, true);
});

test("collected sums pixels per color across art, most used first, and keeps the first 62", () => {
  const { colors, left } = collected([counted([["#111111", 5], ["#222222", 1]]), counted([["#222222", 7], ["#333333", 5]])]);
  assert.deepEqual(plain(colors), [["0", "#222222", ""], ["1", "#111111", ""], ["2", "#333333", ""]]);
  assert.equal(left, 0);
  const many = collected([counted(Array.from({ length: 70 }, (_, i): [string, number] => [nth(i), 100 - i]))]);
  assert.deepEqual([many.colors.length, many.left, many.colors.at(-1)?.hex], [62, 8, nth(61)]);
});

test("countedFrom takes the engine's colors, reads a file that did not load as null, and refuses a color that is not #rrggbb", () => {
  assert.deepEqual(countedFrom({ status: "read", written: [{ color: "#1b1630", count: 4 }], more: 2, made: 3 }), { written: [{ hex: "#1b1630", pixels: 4 }], more: 2, made: 3 });
  assert.equal(countedFrom({ status: "failed", error: { message: "art.js:1:1: no" } }), null);
  assert.throws(() => countedFrom({ status: "read", written: [{ color: "#ff000080", count: 1 }], more: 0, made: 0 }));
});
