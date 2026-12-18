import { test } from "node:test";
import assert from "node:assert/strict";
import { Engine } from "@laken/engine/runtime/engine";
import { paletteCode, paletteNote, paletteNoteText } from "../../src/lib/agent/palette-note.ts";
import { NO_COLORS, paletteColorSchema, paletteColorsSchema } from "../../src/lib/board/palette.ts";

const engine = new Engine();

const COLORS = [
  { key: "0", hex: "#1b1630", name: "outline */ \"x" },
  { key: "1", hex: "#8ccf63", name: "" },
  { key: "a", hex: "#4c8a44", name: "it's\nleaf" },
  { key: "Z", hex: "#ffffff", name: "/* open" },
];

test("paletteCode empties the stock palette and names each color by its key, a name in a comment on its line", () => {
  assert.equal(paletteCode(COLORS), [
    "use([]);",
    "pal({",
    '  "0": "#1b1630", // outline */ "x',
    '  "1": "#8ccf63",',
    '  "a": "#4c8a44", // it\'s leaf',
    '  "Z": "#ffffff", // /* open',
    "});",
  ].join("\n"));
});

test("paletteCode builds in the engine: each key draws its color, and no other key draws", () => {
  const source = `${paletteCode(COLORS)}\nsprite("row", "001aaaZ")`;
  assert.deepEqual(engine.stats(source, "row").palette, [
    { color: "#4c8a44", key: "a", count: 3 },
    { color: "#1b1630", key: "0", count: 2 },
    { color: "#8ccf63", key: "1", count: 1 },
    { color: "#ffffff", key: "Z", count: 1 },
  ]);
  const stock = engine.build(`${paletteCode(COLORS)}\nsprite("dot", "7")`);
  assert.deepEqual(stock.status === "loaded" && stock.assets.map((a) => a.result), [
    { ok: false, error: { message: "art.js:8:1: sprite 'dot' > grid #1: unknown color key '7' (have: 01aZ) at grid row 0, col 0", loc: "art.js:8:1" } },
  ]);
});

test("the note says the file starts with the palette when it was seeded from it, and to keep the piece's colors when it was not", () => {
  const colors = COLORS.slice(0, 2).map((color) => paletteColorSchema.parse(color));
  const code = paletteCode(colors);
  assert.equal(
    paletteNoteText({ title: 'Lantern "Road"', colors, seeded: true }),
    `[Palette "Lantern \\"Road\\"" from the user's board. art.js starts with it, below. Keep these two statements first in the file, their keys and colors unchanged, and draw the piece with its keys. Where the user named a color, its comment says what it is for.]\n\`\`\`js\n${code}\n\`\`\``,
  );
  assert.equal(
    paletteNoteText({ title: "Lantern Road", colors, seeded: false }),
    `[Palette "Lantern Road" from the user's board, as it is now. This piece is linked to it, and art.js has colors of its own. Draw what you add or change with the palette's colors. Leave the colors art.js already has unless the user asks to move the piece onto the palette.]\n\`\`\`js\n${code}\n\`\`\``,
  );
});

test("a palette with colors becomes a note of its title and colors; an empty one tells the model nothing", () => {
  const colors = paletteColorsSchema.parse([{ key: "3", hex: "#1b1630", name: "outline" }]);
  assert.deepEqual(paletteNote({ title: "Road", colors }, true), { title: "Road", colors: [{ key: "3", hex: "#1b1630", name: "outline" }], seeded: true });
  assert.equal(paletteNote({ title: "Empty", colors: NO_COLORS }, false), null);
});
