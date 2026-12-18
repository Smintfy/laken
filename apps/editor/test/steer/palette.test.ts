import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import type { AgentBoard as Board } from "../../src/lib/board/agent-board.ts";
import type { NodeId } from "../../src/lib/board/doc.ts";
import { revOf } from "../../src/lib/board/revision.ts";
import { parseCall } from "../../src/lib/steer/contract.ts";
import type { SteerResult } from "../../src/lib/steer/contract.ts";
import { steer } from "../../src/lib/steer/steer.ts";
import { setup, until } from "../board/chat.ts";
import { deskOf } from "./desk.ts";

const SLIME = `use("pico8")\nsprite("slime", "8b\\nb8")`;
const BROKEN = `sprite("slime", `;

const call = (board: Board, tool: string, input: object) => steer(deskOf([board]), parseCall({ tool, input }));

const read = (result: SteerResult) => ({
  error: result.isError ?? false,
  content: result.content.map((c) => (c.type === "text" ? c.text : `${c.mimeType} ${c.data.slice(0, 11)}`)),
});

const ofKind = (board: Board, kind: string): Array<NodeId> => Object.values(board.store.getSnapshot().doc.nodes).filter((n) => n.kind === kind).map((n) => n.id);

const lines = (result: SteerResult) => read(result).content.join("\n").split("\n");

const records = (result: SteerResult) => lines(result).map((line) => z.looseObject({}).parse(JSON.parse(line)));

async function art(board: Board, title: string, source: string): Promise<NodeId> {
  const id = board.store.addArt({ title, source });
  await until(() => { const node = board.store.getSnapshot().doc.nodes[id]; return node?.kind === "art" && node.data.built !== null; });
  return id;
}

async function palette(board: Board, input: object): Promise<NodeId> {
  const before = new Set(ofKind(board, "palette"));
  assert.equal(read(await call(board, "write_palette", input)).error, false);
  const made = ofKind(board, "palette").find((id) => !before.has(id));
  if (made === undefined) { throw new Error("no palette was made"); }
  return made;
}

test("write_palette makes a palette and answers with its code, then rewrites it keeping the keys of the colors that stay", async () => {
  const board = await setup();
  const made = read(await call(board, "write_palette", { title: "Lantern", colors: [{ hex: "#FF004D", name: "red" }, { hex: "00e436", name: "leaf" }, "#1d2b53"] }));
  const [id] = ofKind(board, "palette");
  assert.deepEqual(made, {
    error: false,
    content: [`Made palette ${id} "Lantern": 3 colors.\nuse([]);\npal({\n  "0": "#ff004d", // red\n  "1": "#00e436", // leaf\n  "2": "#1d2b53",\n});`],
  });

  const changed = read(await call(board, "write_palette", { id, colors: [{ hex: "#1d2b53", name: "navy" }, "#ff004d", "#ffffff", "#1D2B53"] }));
  assert.deepEqual(changed, {
    error: false,
    content: [`Changed palette ${id} "Lantern": 3 colors.\nuse([]);\npal({\n  "2": "#1d2b53", // navy\n  "0": "#ff004d", // red\n  "1": "#ffffff",\n});`],
  });

  const empty = read(await call(board, "write_palette", { title: "Night" }));
  assert.deepEqual(empty, { error: false, content: [`Made palette ${ofKind(board, "palette")[1]} "Night": no colors yet.`] });
});

test("write_palette with from_art adds the colors art draws, most used first, and says what did not fit or load", async () => {
  const board = await setup();
  const slime = await art(board, "slime", `use("pico8")\nsprite("slime", "88b\\nb88")`);
  const broken = await art(board, "broken", BROKEN);
  const id = await palette(board, { title: "Lantern", colors: ["#1d2b53"] });
  assert.deepEqual(lines(await call(board, "write_palette", { id, from_art: [slime, broken] })), [
    `Changed palette ${id} "Lantern": 3 colors.`,
    `art ${broken} "broken" was not read: its art.js does not load.`,
    "use([]);", "pal({", '  "0": "#1d2b53",', '  "1": "#ff004d",', '  "2": "#00e436",', "});",
  ]);

  const full = Array.from({ length: 61 }, (_, i) => `#0000${i.toString(16).padStart(2, "0")}`);
  const crowded = await palette(board, { title: "Full", colors: full });
  assert.deepEqual(lines(await call(board, "write_palette", { id: crowded, from_art: [slime] })).slice(0, 2), [
    `Changed palette ${crowded} "Full": 62 colors.`,
    "1 color from the art did not fit: a palette holds 62.",
  ]);

  await call(board, "write_style", { title: "Look", text: "flat" });
  const [style] = ofKind(board, "style");
  assert.deepEqual(read(await call(board, "write_palette", { id, from_art: [style] })), {
    error: true,
    content: [`Nothing was written: from_art takes art nodes, and style ${style} "Look" is not.`],
  });
  assert.deepEqual(read(await call(board, "write_palette", { id: style, title: "x" })), {
    error: true,
    content: [`style ${style} "Look" is not a palette. Give the id of a palette, or leave id out to make one.`],
  });
});

test("link_palette checks each node against its palette, relinks, unlinks, and refuses what it cannot link with nothing changed", async () => {
  const board = await setup();
  const slime = await art(board, "slime", SLIME);
  const red = await palette(board, { title: "Red", colors: ["#ff004d"] });
  const both = await palette(board, { title: "Both", colors: ["#ff004d", "#00e436"] });

  assert.deepEqual(read(await call(board, "link_palette", { nodes: [slime], palette: red })), {
    error: false,
    content: [`art ${slime} "slime": 1 of the 2 colors it writes is outside palette ${red} "Red": #00e436 (2 pixels).`],
  });
  assert.deepEqual(read(await call(board, "link_palette", { nodes: [slime], palette: both })), {
    error: false,
    content: [`art ${slime} "slime": All 2 colors it writes are in palette ${both} "Both".`],
  });
  const edges = board.store.getSnapshot().doc.edges.length;
  assert.equal(edges, 1);

  await call(board, "write_style", { title: "Look", text: "flat" });
  const [style] = ofKind(board, "style");
  assert.deepEqual(read(await call(board, "link_palette", { nodes: [slime, style], palette: red })), {
    error: true,
    content: [`Nothing was linked: only art nodes link to a palette, and style ${style} "Look" is not art.`],
  });
  assert.deepEqual(read(await call(board, "link_palette", { nodes: [slime], palette: style })), {
    error: true,
    content: [`Nothing was linked: style ${style} "Look" is not a palette. Give a palette, or null to unlink.`],
  });
  const page = board.store.addPage("Town");
  const away = await palette(board, { title: "Away", page, colors: ["#ff004d"] });
  assert.deepEqual(read(await call(board, "link_palette", { nodes: [slime], palette: away })), {
    error: true,
    content: [`Nothing was linked: palette ${away} "Away" is on page ${page} "Town", and a palette links only art of its own page. ${slime} is not. Move them with move_to_page, or copy the palette there with duplicate and move_to_page.`],
  });
  assert.equal(board.store.getSnapshot().doc.edges.find((e) => e.to.node === slime)?.from.node, both);

  assert.deepEqual(read(await call(board, "link_palette", { nodes: [slime], palette: null })), { error: false, content: [`Unlinked 1 node from their palette: ${slime}.`] });
  assert.deepEqual(read(await call(board, "link_palette", { nodes: [slime], palette: null })), { error: false, content: ["None of them was linked to a palette, so nothing changed."] });
  assert.equal(board.store.getSnapshot().doc.edges.length, 0);
});

test("read_board gives linked art its palette and offPalette, and a palette its colors", async () => {
  const board = await setup();
  const slime = await art(board, "slime", SLIME);
  const broken = await art(board, "broken", BROKEN);
  const red = await palette(board, { title: "Red", colors: [{ hex: "#ff004d", name: "red" }, "#1d2b53"] });
  await call(board, "link_palette", { nodes: [slime, broken], palette: red });
  const [, ...compact] = records(await call(board, "read_board", {}));
  assert.deepEqual(compact, [
    { id: slime, kind: "art", title: "slime", status: "unprompted", parent: null, palette: red, offPalette: 1, assets: ["slime"], errors: 0 },
    { id: broken, kind: "art", title: "broken", status: "unprompted", parent: null, palette: red, offPalette: "unreadable", assets: [], errors: 1 },
    { id: red, kind: "palette", title: "Red", colors: 2 },
  ]);
  const [, , , normal] = records(await call(board, "read_board", { detail: "normal" }));
  assert.deepEqual(normal, { id: red, kind: "palette", title: "Red", colors: 2, list: ["#ff004d red", "#1d2b53"] });
});

test("look gives a palette's links and code, and linked art its check", async () => {
  const board = await setup();
  const slime = await art(board, "slime", SLIME);
  const red = await palette(board, { title: "Red", colors: ["#ff004d"] });
  await call(board, "link_palette", { nodes: [slime], palette: red });
  assert.deepEqual(read(await call(board, "look", { nodes: [red, slime], as: "stats" })), {
    error: false,
    content: [
      `palette ${red} "Red": 1 color, 1 art node linked.\nA file drawn with it starts with:\nuse([]);\npal({\n  "0": "#ff004d",\n});`,
      `art ${slime} "slime": made without a prompt. 1 assets, 0 errors.\nrev ${revOf(SLIME)}\nAssets: sprite slime 2x2.\n1 of the 2 colors it writes is outside palette ${red} "Red": #00e436 (2 pixels).`,
      '{"name":"slime","kind":"sprite","size":[2,2],"layers":[],"bbox":[0,0,2,2],"transparent":0,"semi":0,"palette":[{"color":"#00e436","key":"b","count":2},{"color":"#ff004d","key":"8","count":2}]}',
    ],
  });
});

test("changing a palette leaves linked art as it is and answers with each node's check against it now", async () => {
  const board = await setup();
  const slime = await art(board, "slime", SLIME);
  const red = await palette(board, { title: "Red", colors: ["#ff004d"] });
  await call(board, "link_palette", { nodes: [slime], palette: red });
  assert.deepEqual(lines(await call(board, "write_palette", { id: red, colors: ["#ff004d", "#00e436"] })), [
    `Changed palette ${red} "Red": 2 colors.`,
    "Art linked to it keeps its colors. How it checks now:",
    `art ${slime} "slime": All 2 colors it writes are in palette ${red} "Red".`,
    "use([]);", "pal({", '  "0": "#ff004d",', '  "1": "#00e436",', "});",
  ]);
  const node = board.store.getSnapshot().doc.nodes[slime];
  assert.equal(node.kind === "art" ? node.data.source : null, SLIME);
});

test("draw from a palette applies edits to the file the palette starts, and links the new node", async () => {
  const board = await setup();
  const red = await palette(board, { title: "Red", colors: [{ hex: "#ff004d", name: "red" }] });
  const result = read(await call(board, "draw", { from: red, title: "dot", edits: [{ old_string: "});", new_string: '});\nsprite("dot", "00")' }] }));
  const [dot] = ofKind(board, "art");
  const source = 'use([]);\npal({\n  "0": "#ff004d", // red\n});\nsprite("dot", "00")';
  assert.deepEqual(result.content[0].split("\n").slice(0, 2), [`Drew art ${dot} "dot" from palette ${red} "Red".`, `rev ${revOf(source)}`]);
  const node = board.store.getSnapshot().doc.nodes[dot];
  assert.equal(node.kind === "art" ? node.data.source : null, source);
  assert.deepEqual(board.store.getSnapshot().doc.edges.map((e) => [e.from.node, e.to.node, e.to.port]), [[red, dot, "palette"]]);
});

test("validate checks art against a palette node's colors", async () => {
  const board = await setup();
  const slime = await art(board, "slime", SLIME);
  const red = await palette(board, { title: "Red", colors: ["#ff004d"] });
  const [header, ...findings] = records(await call(board, "validate", { nodes: [slime], palette: red, checks: ["palette"] }));
  assert.deepEqual(header, { checked: 1, findings: 1, checks: ["palette"], palette: `the colors of palette ${red} "Red"` });
  assert.deepEqual(findings.map((f) => [f.asset, f.message]), [["slime", `#00e436 (2 pixels) is not in the colors of palette ${red} "Red".`]]);
});
