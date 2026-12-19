import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import type { AgentBoard as Board } from "../../src/lib/board/agent-board.ts";
import { FIRST_PAGE_ID, toSlotName } from "../../src/lib/board/doc.ts";
import type { NodeId } from "../../src/lib/board/doc.ts";
import { baseOf } from "../../src/lib/board/graph.ts";
import { revOf } from "../../src/lib/board/revision.ts";
import { parseCall } from "../../src/lib/steer/contract.ts";
import type { SteerAnswer, SteerResult } from "../../src/lib/steer/contract.ts";
import { nodeContext } from "../../src/lib/steer/outline.ts";
import { steer } from "../../src/lib/steer/steer.ts";
import type { Desk } from "../../src/lib/steer/steer.ts";
import { STATIC_CATALOG } from "../../src/lib/agent/models.ts";
import { say, setup, until, writeArt } from "../board/chat.ts";
import { deskOf } from "./desk.ts";

const SLIME = `use("pico8")\nsprite("slime", "8b\\nb8")`;
const DESK = `sprite("desk", "44\\n44")`;

const call = (on: Board | Desk, tool: string, input: object) => steer("projects" in on ? on : deskOf([on]), parseCall({ tool, input }));

const read = (result: SteerResult) => ({
  error: result.isError ?? false,
  content: result.content.map((c) => (c.type === "text" ? c.text : `${c.mimeType} ${c.data.slice(0, 11)}`)),
});

const readBuilt = (result: SteerResult) => {
  const { error, content } = read(result);
  return { error, content: content.map((c) => c.replace(/ built in \d+ms:/, " built in 0ms:")) };
};

const board_ = (result: SteerResult) => {
  const block = result.content[0];
  assert.equal(block.type, "text");
  const [{ cursor, ...header }, ...nodes] = (block.type === "text" ? block.text : "").split("\n").map((line) => z.looseObject({}).parse(JSON.parse(line)));
  assert.match(String(cursor), /^[0-9a-f]{8}$/);
  return { header, nodes, cursor: String(cursor) };
};

const nothing = (reason: string) => ({ error: true, content: [`Nothing was drawn: ${reason}`] });

const nodeIds = (board: Board) => Object.values(board.store.getSnapshot().doc.nodes).map((n) => n.id);

const holdings = (board: Board) => {
  const { nodes, edges } = board.store.getSnapshot().doc;
  return { nodes: Object.values(nodes).map((n) => [n.id, n.data.title, n.kind === "art" ? n.data.source : n.kind === "style" ? n.data.text : n.kind === "palette" ? n.data.colors.length : n.data.take?.id ?? null]), edges: edges.length };
};

const lastStyle = (board: Board): NodeId => {
  const style = Object.values(board.store.getSnapshot().doc.nodes).findLast((n) => n.kind === "style");
  if (!style) { throw new Error("no style on the board"); }
  return style.id;
};

test("a prompt of two makes two nodes in sight, waits for Claude, and reports each with its reply, its build and a preview", async () => {
  const board = await setup(writeArt(SLIME), writeArt(SLIME), say("A red slime."), say("A red slime."));
  const result = await call(board, "prompt", { from: null, text: " a slime ", variations: 2, wait_seconds: 5 });
  const made = nodeIds(board);
  assert.deepEqual(read(result), {
    error: false,
    content: [
      `Made 2 nodes with Claude Opus 5.5: ${made.join(", ")}.`,
      ...made.flatMap((id) => [`art ${id} "a slime": done. 1 assets, 0 errors.\nrev ${revOf(SLIME)}\nClaude Opus 5.5: A red slime.\nAssets: sprite slime 2x2.`, "slime: 2x2; shown at 16x, rulers in art pixels", "image/png iVBORw0KGgo"]),
    ],
  });
  assert.deepEqual([board.store.getSnapshot().view, board.runs.getSnapshot().size], [{ mode: "board", selected: [], reveal: made }, 0]);
});

test("a prompt goes to the model named, at the effort asked for when the model offers it, and says when it does not", async () => {
  const board = await setup(writeArt(SLIME), say("A red slime."), writeArt(SLIME), say("A red slime."));
  const catalog = { ...STATIC_CATALOG, "openai/gpt-6-luna": { efforts: ["low", "medium", "high"], default: "medium" } } as const;
  const desk = deskOf([board], catalog);
  const lacking = read(await call(desk, "prompt", { from: null, text: "a slime", model: "openai/gpt-6-luna", effort: "max", wait_seconds: 5 }));
  const [first] = nodeIds(board);
  assert.deepEqual(lacking.content[0], `Made 1 node with GPT-6 Luna: ${first}.\nGPT-6 Luna does not offer effort max, so it ran at effort medium.`);
  assert.deepEqual(board.requests[0].at(-1)?.metadata, { undecided: true, model: "openai/gpt-6-luna", effort: "medium" });
  assert.deepEqual(lacking.content[1], `art ${first} "a slime": done. 1 assets, 0 errors.\nrev ${revOf(SLIME)}\nGPT-6 Luna: A red slime.\nAssets: sprite slime 2x2.`);
  const offered = read(await call(desk, "prompt", { from: null, text: "a slime", effort: "low", wait_seconds: 5 }));
  const second = nodeIds(board)[1];
  assert.deepEqual(offered.content[0], `Made 1 node with Claude Opus 5.5: ${second}.`);
  assert.deepEqual(board.requests[2].at(-1)?.metadata, { undecided: true, model: "claude", effort: "low" });
});

test("read_board lists the projects, and open_project opens another one for the tools to work on", async () => {
  const [game, other] = [await setup(), await setup()];
  game.store.addArt({ title: "a desk", source: DESK });
  const desk = deskOf([game, other]);
  const board = board_(await call(desk, "read_board", {}));
  assert.deepEqual(board.header.projects, [{ id: "p0", title: "Untitled", open: true }, { id: "p1", title: "Untitled" }]);
  assert.deepEqual(read(await call(desk, "open_project", { id: "p9" })), { error: true, content: ["Project p9 is not one of the user's projects. Call read_board for the projects there are."] });
  const opened = board_(await call(desk, "open_project", { id: "p1" }));
  assert.deepEqual([desk.opened(), opened.header, opened.nodes], [1, {
    projects: [{ id: "p0", title: "Untitled" }, { id: "p1", title: "Untitled", open: true }],
    board: "Untitled", pages: [{ id: "page-1", title: "Page 1", nodes: 0, open: true }], slots: 0, storage: "ok", view: { selected: [] }, nodes: 0, shown: 0,
  }, []]);
  await call(desk, "prompt", { from: null, text: "a chef", wait_seconds: 0 });
  assert.deepEqual([nodeIds(game).length, nodeIds(other).length], [1, 1]);
  other.runs.stop(nodeIds(other)[0]);
});

test("a prompt that outlasts its wait reports the node still working, and the run goes on", async () => {
  const board = await setup("hang");
  const result = await call(board, "prompt", { from: null, text: "a slime", wait_seconds: 1 });
  const [id] = nodeIds(board);
  assert.deepEqual(read(result), { error: false, content: [`Made 1 node with Claude Opus 5.5: ${id}.`, `art ${id} "a slime": working. 0 assets, 0 errors.\nStill working. Call look with wait_seconds to wait for it.`] });
  assert.equal(board.runs.getSnapshot().get(id)?.state.status, "working");

  assert.deepEqual(read(await call(board, "prompt", { from: id, text: "bigger" })), { error: true, content: [`Laken could not do this: node ${id} is still working.`] });
  board.runs.stop(id);
  assert.deepEqual(read(await call(board, "look", { nodes: [id] })), { error: false, content: [`art ${id} "a slime": stopped (before Claude Opus 5.5 answered; retry continues it). 0 assets, 0 errors.\nrev ${revOf("")}\nAssets: none.`] });
});

test("retry continues a failed node in place with the model of the run before, and reports it as look does", async () => {
  const board = await setup(writeArt(SLIME), new Error(JSON.stringify({ error: "Overloaded" })), say("Done."));
  const failed = read(await call(board, "prompt", { from: null, text: "a slime", model: "openai/gpt-6-luna", wait_seconds: 5 }));
  const [id] = nodeIds(board);
  assert.deepEqual(failed.content[1], `art ${id} "a slime": failed (retry continues it): Overloaded. 1 assets, 0 errors.\nrev ${revOf(SLIME)}\nAssets: sprite slime 2x2.`);
  assert.deepEqual(readBuilt(await call(board, "retry", { node: id, text: "finish it", wait_seconds: 5 })), {
    error: false,
    content: [
      `Retried art ${id} "a slime" with GPT-6 Luna.`,
      `art ${id} "a slime": done. 1 assets, 0 errors.\nrev ${revOf(SLIME)}\nGPT-6 Luna: Done.\nAssets: sprite slime 2x2.`,
      "slime: 2x2; shown at 16x, rulers in art pixels",
      "image/png iVBORw0KGgo",
    ],
  });
  assert.deepEqual([nodeIds(board), board.requests[2].at(-1)?.parts, board.requests[2].at(-1)?.metadata], [
    [id],
    [{ type: "data-retry", data: { after: "failed", error: "Overloaded" } }, { type: "text", text: "finish it" }],
    { model: "openai/gpt-6-luna" },
  ]);
});

test("retry refuses a node whose run finished, a style, and a node not on the board, and sends nothing", async () => {
  const board = await setup(say("A slime."));
  await call(board, "prompt", { from: null, text: "a slime", wait_seconds: 5 });
  const [id] = nodeIds(board);
  await call(board, "write_style", { title: "Kairosoft", text: "16x16" });
  const style = lastStyle(board);
  assert.deepEqual(read(await call(board, "retry", { node: id })), { error: true, content: [`art ${id} "a slime" was not retried: its run finished; prompt from it to change its art.`] });
  assert.deepEqual(read(await call(board, "retry", { node: style })), { error: true, content: [`style ${style} "Kairosoft" was not retried: only art and sound nodes run.`] });
  assert.deepEqual(read(await call(board, "retry", { node: "gone" })), { error: true, content: ["Node gone is not on the board. Call read_board for the nodes it has."] });
  assert.equal(board.requests.length, 1);
});

test("a prompt that names a node not on the board, or brings in two styles, is not sent", async () => {
  const board = await setup();
  await call(board, "write_style", { title: "Kairosoft", text: "16x16" });
  const first = lastStyle(board);
  await call(board, "write_style", { title: "Gameboy", text: "4 greens" });
  const second = lastStyle(board);
  assert.deepEqual(read(await call(board, "prompt", { from: null, text: "a knight", attached: [first, second] })), {
    error: true,
    content: [`The prompt was not sent: a prompt brings in one style at most, and ${first} and ${second} are all styles.`],
  });
  assert.deepEqual(read(await call(board, "prompt", { from: "gone", text: "a knight" })), { error: true, content: ["Node gone is not on the board. Call read_board for the nodes it has."] });
  assert.deepEqual(nodeIds(board), [first, second]);
});

test("write_style makes a style with its text, then changes it; a new one without text, or a style id that is art, is refused", async () => {
  const board = await setup();
  assert.deepEqual(read(await call(board, "write_style", { title: "Kairosoft" })), { error: true, content: ["A new style needs its text. Give text, or the id of a style to change."] });
  const made = read(await call(board, "write_style", { title: "Kairosoft", text: "16x16" }));
  const look = lastStyle(board);
  assert.deepEqual(made, { error: false, content: [`Made style ${look} "Kairosoft".`] });
  assert.deepEqual(read(await call(board, "write_style", { id: look, text: "32x32, black outline" })), { error: false, content: [`Changed style ${look} "Kairosoft".`] });
  assert.deepEqual(board.store.getSnapshot().doc.nodes[look].data, { title: "Kairosoft", text: "32x32, black outline" });
  const art = board.store.addArt({ title: "a desk", source: DESK });
  assert.deepEqual(read(await call(board, "write_style", { id: art, text: "x" })), { error: true, content: [`art ${art} "a desk" is not a style. Give the id of a style, or leave id out to make one.`] });
});

test("remove takes only the nodes named; a node made from one stays", async () => {
  const board = await setup();
  const root = board.store.addArt({ title: "root", source: DESK });
  const [kid] = board.store.branch(root, "kid", 1);
  const other = board.store.addArt({ title: "other", source: DESK });
  assert.deepEqual(read(await call(board, "remove", { nodes: [root] })), { error: false, content: [`Removed 1 node: art ${root} "root".`] });
  assert.deepEqual(nodeIds(board), [kid, other]);
});

test("look can zoom into a region, or give each asset as rows of palette keys", async () => {
  const board = await setup();
  const desk = board.store.addArt({ title: "a desk", source: SLIME });
  const header = `art ${desk} "a desk": made without a prompt. 1 assets, 0 errors.\nrev ${revOf(SLIME)}\nAssets: sprite slime 2x2.`;
  assert.deepEqual(read(await call(board, "look", { nodes: [desk], region: [1, 0, 1, 2] })), {
    error: false,
    content: [header, "slime: 2x2; region x 1..1, y 0..1; shown at 32x, rulers in art pixels", "image/png iVBORw0KGgo"],
  });
  assert.deepEqual(read(await call(board, "look", { nodes: [desk], as: "text" })), { error: false, content: [header, "slime, as palette keys:\n    01\n  0 8b\n  1 b8"] });
  assert.deepEqual(read(await call(board, "look", { nodes: [desk], as: "text", region: [1, 1, 1, 1], assets: ["slime", "nope"] })), {
    error: false,
    content: [`${header}\nCould not print 'nope': unknown asset 'nope'`, "slime, as palette keys:\nregion x 1..1, y 1..1\n    1\n  1 8"],
  });
});

test("look with source gives the art file with line numbers, and a style's title and text", async () => {
  const board = await setup();
  const desk = board.store.addArt({ title: "a desk", source: SLIME });
  await call(board, "write_style", { title: "Kairosoft", text: "16x16\nblack outline" });
  const look = lastStyle(board);
  assert.deepEqual(read(await call(board, "look", { nodes: [desk, look], source: true })), {
    error: false,
    content: [
      `art ${desk} "a desk": made without a prompt. 1 assets, 0 errors.\nrev ${revOf(SLIME)}\nAssets: sprite slime 2x2.`,
      "slime: 2x2; shown at 16x, rulers in art pixels",
      "image/png iVBORw0KGgo",
      `art.js:\n   1\tuse("pico8")\n   2\tsprite("slime", "8b\\nb8")`,
      `style ${look} "Kairosoft": "16x16\\nblack outline"`,
    ],
  });
});

const ROOMS = [
  `use("pico8")`,
  `sprite("floor", "11\\n11")`,
  `for (const d of ["ne", "sw"]) {`,
  `  sprite("wall_" + d, "22")`,
  `}`,
  `sprite("door", "4")`,
].join("\n");

test("look gives the lines asked for, or the statements that define the assets named, once for assets one statement makes", async () => {
  const board = await setup();
  const rooms = board.store.addArt({ title: "rooms", source: ROOMS });
  const source = async (want: object) => read(await call(board, "look", { nodes: [rooms], as: "stats", assets: ["door"], source: want })).content.at(-1);
  assert.equal(await source({ lines: [2, 3] }), `art.js, lines 2 to 3 of 6:\n   2\tsprite("floor", "11\\n11")\n   3\tfor (const d of ["ne", "sw"]) {`);
  assert.equal(await source({ lines: [5, 99] }), `art.js, lines 5 to 6 of 6:\n   5\t}\n   6\tsprite("door", "4")`);
  assert.equal(await source({ lines: [9, 12] }), "art.js has 6 lines, so it has no line 9.");
  assert.equal(await source({ assets: ["door", "wall_sw", "wall_ne", "nope"] }), [
    `art.js, lines 3 to 5 of 6, defining wall_sw, wall_ne:`,
    `   3\tfor (const d of ["ne", "sw"]) {`,
    `   4\t  sprite("wall_" + d, "22")`,
    `   5\t}`,
    `art.js, lines 6 to 6 of 6, defining door:`,
    `   6\tsprite("door", "4")`,
    `Not defined in art.js: nope.`,
  ].join("\n"));
});

const WALK = `use("pico8")\nanim("walk", { w: 2, h: 2, fps: 10 }, px(0, 1, "8"), frame(), frame(px(1, 0, "7")), frame())\nsprite("idle", "8.\\n.8")`;

test("look as stats gives one JSON line per asset, with its colors by key and each frame's change", async () => {
  const board = await setup();
  const walk = board.store.addArt({ title: "a walk", source: WALK });
  const result = read(await call(board, "look", { nodes: [walk], assets: ["walk", "idle", "nope"], as: "stats" }));
  assert.equal(result.content.length, 2);
  assert.match(result.content[0], /\nCould not count 'nope': unknown asset 'nope'$/);
  const [walkStats, idleStats] = result.content[1].split("\n").map((line) => z.looseObject({}).parse(JSON.parse(line)));
  assert.deepEqual(idleStats, { name: "idle", kind: "sprite", size: [2, 2], layers: [], bbox: [0, 0, 2, 2], transparent: 2, semi: 0, palette: [{ color: "#ff004d", key: "8", count: 2 }] });
  assert.deepEqual(walkStats.anim, {
    frames: 3, loopMs: 300, durations: [[100, 3]],
    each: [
      { frame: 0, ms: 100, bbox: [0, 1, 1, 1], changed: 0, changedBox: null },
      { frame: 1, ms: 100, bbox: [0, 0, 2, 2], changed: 1, changedBox: [1, 0, 1, 1] },
      { frame: 2, ms: 100, bbox: [0, 1, 1, 1], changed: 1, changedBox: [1, 0, 1, 1] },
    ],
  });
});

test("look shows the frames asked for, in a grid, with an onion skin or without rulers, and a sheet of several nodes as one image", async () => {
  const board = await setup();
  const walk = board.store.addArt({ title: "a walk", source: WALK });
  const slime = board.store.addArt({ title: "a slime", source: SLIME });
  const captions = async (input: object) => read(await call(board, "look", input)).content.filter((c) => !c.startsWith("image/png") && !c.startsWith("art "));
  assert.deepEqual(await captions({ nodes: [walk], frames: [2, 1], layout: "grid", onion: true }), ["walk: 2x2, 3 frames over 300ms; frames 2, 1; shown at 16x, rulers in art pixels"]);
  assert.deepEqual(await captions({ nodes: [walk], assets: ["idle"], rulers: false }), ["idle: 2x2; shown at 16x"]);
  const sheet = read(await call(board, "look", { nodes: [walk, slime], assets: ["walk", "slime"], layout: "sheet" }));
  assert.deepEqual(sheet.content.slice(2), [
    `Could not show 'slime': unknown asset 'slime'\nCould not show 'walk': unknown asset 'walk'`,
    `A sheet of 2 assets, a row each, shown at 16x, rulers in art pixels:\n${walk.slice(0, 8)} walk: 2x2, 3 frames over 300ms; every frame\n${slime.slice(0, 8)} slime: 2x2`,
    "image/png iVBORw0KGgo",
  ]);
});

const compared = (result: SteerResult) => {
  const [lines, ...rest] = read(result).content;
  return { lines: lines.split("\n").map((line) => (line.startsWith("{") ? z.looseObject({}).parse(JSON.parse(line)) : line)), rest };
};

const EDITED_WALK = WALK.replace(`frame(px(1, 0, "7"))`, `frame(px(1, 0, "c"))`).replace(`sprite("idle", "8.\\n.8")`, `sprite("rock", "8")`);

test("compare two nodes pairs the assets they share, counts what differs frame by frame, and names the assets only one has", async () => {
  const board = await setup();
  const walk = board.store.addArt({ title: "a walk", source: WALK });
  const edited = board.store.addArt({ title: "a walk, recolored", source: EDITED_WALK });
  const { lines, rest } = compared(await call(board, "compare", { a: { node: walk }, b: { node: edited } }));
  assert.deepEqual(lines, [
    { a: { node: walk, rev: revOf(WALK) }, b: { node: edited, rev: revOf(EDITED_WALK) }, compared: 1, differ: 1, onlyA: ["idle"], onlyB: ["rock"] },
    {
      a: { asset: "walk", size: [2, 2], frames: 3 }, b: { asset: "walk", size: [2, 2], frames: 3 }, changed: 1, bbox: [1, 0, 1, 1],
      each: [{ frame: 1, changed: 1, bbox: [1, 0, 1, 1] }], added: [{ color: "#29adff", key: "c", count: 1 }], removed: [{ color: "#fff1e8", key: "7", count: 1 }], shown: { frame: 1 },
    },
  ]);
  assert.deepEqual(rest, ["A, then B, then B again faded with every pixel that differs from A in magenta; shown at 16x, rulers in art pixels", "image/png iVBORw0KGgo"]);
});

test("compare two frames of one asset, and art that matches, which has a line and no image", async () => {
  const board = await setup();
  const walk = board.store.addArt({ title: "a walk", source: WALK });
  const copy = board.store.addArt({ title: "the same walk", source: WALK });
  const frames = compared(await call(board, "compare", { a: { node: walk, asset: "walk", frame: 0 }, b: { frame: 1 } }));
  assert.deepEqual(frames.lines.slice(1), [{
    a: { asset: "walk", frame: 0, size: [2, 2] }, b: { asset: "walk", frame: 1, size: [2, 2] }, changed: 1, bbox: [1, 0, 1, 1],
    added: [{ color: "#fff1e8", key: "7", count: 1 }], removed: [], shown: {},
  }]);
  const same = compared(await call(board, "compare", { a: { node: walk }, b: { node: copy } }));
  assert.deepEqual([same.lines, same.rest], [[{ a: { node: walk, rev: revOf(WALK) }, b: { node: copy, rev: revOf(WALK) }, compared: 2, differ: 0, same: ["walk", "idle"] }], []]);
});

test("compare refuses the same art twice, B's asset without A's, a style, a node not on the board, and art that does not load", async () => {
  const board = await setup();
  const walk = board.store.addArt({ title: "a walk", source: WALK });
  const broken = board.store.addArt({ title: "broken", source: `sprite(` });
  const style = board.store.addStyle();
  const refusal = async (input: object) => { const r = read(await call(board, "compare", input)); assert.equal(r.error, true); return r.content[0]; };
  assert.equal(await refusal({ a: { node: walk }, b: {} }), "A and B are the same art. Give B another node, asset, frame or rev.");
  assert.equal(await refusal({ a: { node: walk }, b: { asset: "walk" } }), "Name A's asset too, or leave B's out to compare every asset both nodes have.");
  assert.match(await refusal({ a: { node: walk }, b: { node: style } }), /is a style, which has no art\. Compare art nodes\.$/);
  assert.match(await refusal({ a: { node: walk }, b: { node: "f0000000-0000-4000-8000-000000000000" } }), /is not on the board\. Call read_board/);
  assert.match(await refusal({ a: { node: walk }, b: { node: broken } }), /^art \S+ "broken" has no art to compare\. art\.js did not load: /);
});

const validated = (result: SteerResult) => {
  const [header, ...rest] = read(result).content[0].split("\n").map((line) => z.looseObject({}).parse(JSON.parse(line)));
  return { header, rest };
};

test("validate runs every check over the assets a node exports, and says what it found with the frames to look at", async () => {
  const board = await setup();
  const walk = board.store.addArt({ title: "a walk", source: WALK });
  assert.deepEqual(validated(await call(board, "validate", { nodes: [walk] })), {
    header: { checked: 2, findings: 1, checks: ["size", "palette", "baseline", "loop", "jump"], palette: "each file's own palettes" },
    rest: [{ check: "loop", node: walk, asset: "walk", frames: [2, 0], message: "The last frame is the same as frame 0, so the loop shows that pose twice in a row." }],
  });
  const asked = validated(await call(board, "validate", { nodes: [walk], assets: ["idle", "nope"], checks: ["loop"] }));
  assert.deepEqual(asked, { header: { checked: 1, findings: 0, checks: ["loop"], palette: "each file's own palettes" }, rest: [{ asset: "nope", error: "None of the nodes named has this asset." }] });
});

test("validate checks colors against a style's hex colors or an art node's palettes, and refuses a style that names none", async () => {
  const board = await setup();
  const walk = board.store.addArt({ title: "a walk", source: WALK });
  const slime = board.store.addArt({ title: "a slime", source: SLIME });
  const style = board.store.addStyle();
  board.store.dispatch({ type: "style/patch", id: style, patch: { text: "Red #FF004D and nothing else." } });
  const red = validated(await call(board, "validate", { nodes: [walk], palette: style, checks: ["palette"] }));
  assert.match(String(red.header.palette), /^the colors of style \S+ /);
  assert.deepEqual(red.rest.map((f) => [f.asset, f.message]), [["walk", `#fff1e8 (1 pixel over 3 frames) is not in ${String(red.header.palette)}.`]]);
  assert.deepEqual(validated(await call(board, "validate", { nodes: [walk], palette: slime, checks: ["palette"] })).header.findings, 0);
  board.store.dispatch({ type: "style/patch", id: style, patch: { text: "Warm reds." } });
  const refused = read(await call(board, "validate", { nodes: [walk], palette: style }));
  assert.equal(refused.error, true);
  assert.match(refused.content[0], /names no hex colors to check against\./);
});

test("duplicate names each copy, and show points the user at nodes or opens one", async () => {
  const board = await setup();
  const desk = board.store.addArt({ title: "a desk", source: DESK });
  await call(board, "write_style", { title: "Kairosoft", text: "16x16" });
  const look = lastStyle(board);
  const copied = read(await call(board, "duplicate", { nodes: [desk, look] }));
  const [deskCopy, lookCopy] = nodeIds(board).slice(2);
  assert.deepEqual(copied, { error: false, content: [`Made 2 copies: ${deskCopy} of ${desk}, ${lookCopy} of ${look}.`] });

  assert.deepEqual(read(await call(board, "show", { nodes: [desk, look] })), { error: false, content: [`Showed the user art ${desk} "a desk", style ${look} "Kairosoft".`] });
  assert.deepEqual(board.store.getSnapshot().view, { mode: "board", selected: [desk, look], reveal: [desk, look] });
  assert.deepEqual(read(await call(board, "show", { nodes: [look], open: true })), { error: true, content: ["open takes a single art node or sound. Leave open out to select styles, palettes or several nodes."] });
  assert.deepEqual(read(await call(board, "show", { nodes: [desk], open: true })), { error: false, content: [`Opened art ${desk} "a desk" for the user.`] });
  assert.deepEqual(board.store.getSnapshot().view, { mode: "focus", node: desk });
});

test("read_board lists the pages, how many nodes each holds, the open one and those Claude paints on; with several, each node names its page", async () => {
  const board = await setup("hang");
  const desk = board.store.addArt({ title: "a desk", source: DESK });
  await until(() => board.node(desk)?.data.built !== null);
  const added = read(await call(board, "add_page", { title: "NPCs" }));
  const npcs = board.store.getSnapshot().doc.pages[1].id;
  assert.deepEqual([added, board.store.getSnapshot().page], [{ error: false, content: [`Added page ${npcs} "NPCs" and opened it.`] }, npcs]);
  const made = read(await call(board, "prompt", { from: null, text: "a guard", wait_seconds: 0 }));
  const guard = nodeIds(board)[1];
  assert.equal(made.content[0], `Made 1 node on page ${npcs} "NPCs" with Claude Opus 5.5: ${guard}.`);
  const { header, nodes } = board_(await call(board, "read_board", {}));
  assert.deepEqual(header.pages, [{ id: "page-1", title: "Page 1", nodes: 1 }, { id: npcs, title: "NPCs", nodes: 1, open: true, working: true }]);
  assert.deepEqual(nodes.map((n) => [n.id, n.page]), [[desk, "page-1"], [guard, npcs]]);
  assert.deepEqual(board_(await call(board, "read_board", { page: npcs })).nodes.map((n) => n.id), [guard]);
  assert.deepEqual(read(await call(board, "read_board", { page: "nope" })), { error: true, content: ["Page nope is not on the board. Call read_board for the pages it has."] });
  board.runs.stop(guard);
});

test("prompt, draw and write_style put a new node on the page named, or from's page, and open it; another page than from's, or nodes brought in from another page, are refused", async () => {
  const board = await setup(writeArt(SLIME), say("A guard."));
  const desk = board.store.addArt({ title: "a desk", source: DESK });
  await until(() => board.node(desk)?.data.built !== null);
  const npcs = board.store.addPage("NPCs");
  board.store.switchPage(FIRST_PAGE_ID);

  const styled = read(await call(board, "write_style", { title: "Kairosoft", text: "16x16", page: npcs }));
  const look = lastStyle(board);
  assert.deepEqual([styled.content, board.store.getSnapshot().page], [[`Made style ${look} "Kairosoft" on page ${npcs} "NPCs".`], npcs]);
  assert.deepEqual(read(await call(board, "write_style", { id: look, text: "8x8", page: FIRST_PAGE_ID })), { error: true, content: ["page places a new style. To put this style on another page, use move_to_page."] });

  assert.deepEqual(read(await call(board, "prompt", { from: desk, text: "a chair", page: npcs })), {
    error: true,
    content: [`The prompt was not sent: art ${desk} "a desk" is on page page-1 "Page 1", and the nodes made from it go there. Leave page out, or give page: page-1.`],
  });
  assert.deepEqual(read(await call(board, "prompt", { from: null, text: "a guard", page: npcs, attached: [desk] })), {
    error: true,
    content: [`The prompt was not sent: ${desk} is on page "Page 1", and the prompt's nodes go on page "NPCs": a prompt brings in only nodes of its own page.`],
  });
  assert.deepEqual(read(await call(board, "prompt", { from: null, text: "a guard", page: "nope" })), { error: true, content: ["Page nope is not on the board. Call read_board for the pages it has."] });

  board.store.switchPage(FIRST_PAGE_ID);
  const made = read(await call(board, "prompt", { from: look, text: "a guard", wait_seconds: 5 }));
  const guard = nodeIds(board)[2];
  assert.deepEqual([made.content[0], board.node(guard)?.page, board.store.getSnapshot().page], [`Made 1 node from style ${look} "Kairosoft" on page ${npcs} "NPCs" with Claude Opus 5.5: ${guard}.`, npcs, npcs]);

  assert.deepEqual(read(await call(board, "draw", { from: guard, title: "a hat", source: DESK, page: FIRST_PAGE_ID })), nothing(
    `art ${guard} "a guard" is on page ${npcs} "NPCs", and the nodes made from it go there. Leave page out, or give page: ${npcs}.`,
  ));
  assert.deepEqual(read(await call(board, "draw", { node: desk, source: DESK, page: npcs })), nothing("with node, draw changes that node in place, so leave from, attached and page out."));
  const drawn = read(await call(board, "draw", { title: "a lamp", source: DESK, page: FIRST_PAGE_ID }));
  const lamp = nodeIds(board)[3];
  assert.match(drawn.content[0], new RegExp(`^Drew art ${lamp} "a lamp" on page page-1 "Page 1"\\.`));
  assert.deepEqual([board.node(lamp)?.page, board.store.getSnapshot().page], [FIRST_PAGE_ID, FIRST_PAGE_ID]);
});

test("move_to_page moves nodes and cuts their links to nodes left behind, leaving a node already there; show opens the first node's page and names those left out", async () => {
  const board = await setup();
  const room = board.store.addArt({ title: "an office", source: `sprite("office_floor", "44")` });
  const [chair] = board.store.branch(room, "a chair", 1, []);
  const lamp = board.store.addArt({ title: "a lamp", source: DESK });
  await until(() => nodeIds(board).every((id) => board.node(id)?.data.built !== null));
  const ui = board.store.addPage("UI");
  board.store.switchPage(FIRST_PAGE_ID);
  assert.deepEqual(read(await call(board, "move_to_page", { nodes: [chair, lamp], page: ui })), { error: false, content: [`Moved 2 nodes to page ${ui} "UI": ${chair}, ${lamp}. Cut 1 link.`] });
  assert.deepEqual([board.node(chair)?.page, board.store.getSnapshot().doc.edges, board.store.getSnapshot().page], [ui, [], FIRST_PAGE_ID]);
  assert.deepEqual(read(await call(board, "move_to_page", { nodes: [lamp], page: ui })), { error: false, content: [`${lamp} is on page ${ui} "UI" already.`] });
  assert.deepEqual(read(await call(board, "move_to_page", { nodes: [room], page: "nope" })), { error: true, content: ["Page nope is not on the board. Call read_board for the pages it has."] });

  assert.deepEqual(read(await call(board, "show", { nodes: [chair, room] })), {
    error: false,
    content: [`Showed the user art ${chair} "a chair" on page ${ui} "UI".\nLeft out ${room}: it is on another page, and the board shows one page at a time.`],
  });
  assert.deepEqual([board.store.getSnapshot().page, board.store.getSnapshot().view], [ui, { mode: "board", selected: [chair] }]);
});

test("read_board gives the board as JSON lines: what the user sees, then each node after the one it was made from", async () => {
  const board = await setup(writeArt(SLIME), say("A chef."), "hang");
  await call(board, "write_style", { title: "Kairosoft", text: "16x16" });
  const look = lastStyle(board);
  await call(board, "prompt", { from: look, text: "a chef", wait_seconds: 5 });
  const desk = board.store.addArt({ title: "a desk", source: DESK });
  await until(() => board.node(desk)?.data.built !== null);
  const chef = nodeIds(board)[1];
  await call(board, "prompt", { from: chef, text: "taller", attached: [desk], wait_seconds: 0 });
  const kid = nodeIds(board)[3];
  assert.deepEqual(board_(await call(board, "read_board", {})).nodes, [
    { id: look, kind: "style", title: "Kairosoft", text: "16x16" },
    { id: chef, kind: "art", title: "a chef", status: "done", parent: null, style: look, assets: ["slime"], errors: 0 },
    { id: kid, kind: "art", title: "taller", status: "working", parent: chef, uses: [desk], assets: ["slime"], errors: 0 },
    { id: desk, kind: "art", title: "a desk", status: "unprompted", parent: null, assets: ["desk"], errors: 0 },
  ]);
  const { header } = board_(await call(board, "read_board", {}));
  assert.deepEqual(header, {
    projects: [{ id: "p0", title: "Untitled", open: true }], board: "Untitled", pages: [{ id: "page-1", title: "Page 1", nodes: 4, open: true, working: true }],
    slots: 0, storage: "ok", view: { selected: [kid] }, nodes: 4, shown: 4,
  });
  board.runs.stop(kid);
  const [stopped] = board_(await call(board, "read_board", { branch: kid, detail: "full" })).nodes;
  assert.deepEqual([stopped.status, stopped.model], ["stopped", "Claude Opus 5.5"]);
});

test("read_board marks a component, and a new piece a prompt makes from it names the component as instanceOf, not as its parent", async () => {
  const board = await setup(say("A knight."));
  const hero = board.store.addArt({ title: "hero", source: SLIME });
  board.store.setComponent(hero, true);
  await until(() => board.node(hero)?.data.built !== null);
  await call(board, "prompt", { from: hero, text: "a knight", wait_seconds: 5 });
  const knight = nodeIds(board)[1];
  assert.deepEqual(board_(await call(board, "read_board", {})).nodes, [
    { id: hero, kind: "art", title: "hero", component: true, status: "unprompted", parent: null, assets: ["slime"], errors: 0 },
    { id: knight, kind: "art", title: "a knight", status: "done", parent: null, instanceOf: hero, assets: ["slime"], errors: 0 },
  ]);
  assert.equal(
    nodeContext(board.store.getSnapshot().doc, { id: "p0", title: "Untitled" }, [hero, knight]),
    `Laken project "Untitled" p0:\nart ${hero} "hero" at (0, 0), a component.\nart ${knight} "a knight" at (336, 0).`,
  );
});

const LONG = `Replace the grids with these rows. ${"....HHHH....\n".repeat(40)}`;

test("read_board clips titles and style text unless asked for normal detail, and full detail adds what the node was made with", async () => {
  const board = await setup(writeArt(`use("pico8")\nsprite("_eye", "8")\nsprite("slime", { w: 2, h: 2 }, stamp("_eye", 0, 0))\nsheet("all", ["slime"])`), say("Done."));
  await call(board, "write_style", { title: "Kairosoft", text: `Hard pixels. ${"Keep one sprite to 16 colors. ".repeat(5)}` });
  const look = lastStyle(board);
  await call(board, "prompt", { from: null, text: LONG, wait_seconds: 5 });
  const made = nodeIds(board)[1];
  const compact = board_(await call(board, "read_board", {})).nodes;
  assert.deepEqual(compact.map((n) => n.title), ["Kairosoft", "Replace the grids with these rows. ....HHHH.... ....HHHH...…"]);
  assert.equal(compact[0].text, "Hard pixels. Keep one sprite to 16 colors. Keep one sprite to 16 colors. Keep o…");
  assert.deepEqual(compact[1].assets, ["slime", "all"]);
  const normal = board_(await call(board, "read_board", { detail: "normal" })).nodes;
  assert.deepEqual([normal[0].text, normal[1].title], [`Hard pixels. ${"Keep one sprite to 16 colors. ".repeat(5)}`, LONG.trim()]);
  const [style, art] = board_(await call(board, "read_board", { detail: "full" })).nodes;
  assert.deepEqual(Object.keys(style), ["id", "kind", "title", "text", "at"]);
  const source = board.node(made).data.source;
  assert.deepEqual({ ...art, title: "", at: null }, {
    id: made, kind: "art", title: "", status: "done", parent: null, assets: ["slime", "all"], errors: 0,
    model: "Claude Opus 5.5", reply: "Done.", rev: revOf(source), chars: source.length, parts: ["_eye"], unseen: false, at: null,
  });
  assert.equal(look, style.id);
});

test("read_board keeps only the nodes a search, the selection or a branch names, and since a cursor only what changed", async () => {
  const board = await setup();
  const room = board.store.addArt({ title: "an office", source: `sprite("office_floor", "44")` });
  const [chair] = board.store.branch(room, "a chair", 1, []);
  const [seat] = board.store.branch(chair, "a seat", 1, []);
  const lamp = board.store.addArt({ title: "a lamp", source: `sprite("desk_lamp", "88")` });
  await until(() => nodeIds(board).every((id) => board.node(id)?.data.built !== null));
  const ids = (input: object) => call(board, "read_board", input).then((r) => board_(r).nodes.map((n) => n.id));
  assert.deepEqual(await ids({ search: "LAMP" }), [lamp]);
  assert.deepEqual(await ids({ search: "floor" }), [room, chair, seat]);
  assert.deepEqual(await ids({ branch: chair }), [chair, seat]);
  board.store.show([lamp, seat]);
  assert.deepEqual(await ids({ selected: true }), [seat, lamp]);
  assert.deepEqual(await ids({ selected: true, search: "seat" }), [seat]);
  assert.deepEqual(read(await call(board, "read_board", { branch: "nope" })), { error: true, content: ["Node nope is not on the board. Call read_board for the nodes it has."] });

  const { cursor } = board_(await call(board, "read_board", {}));
  board.store.dispatch({ type: "art/patch", id: lamp, patch: { title: "a desk lamp" } });
  board.store.dispatch({ type: "node/move", id: room, position: { x: 900, y: 900 } });
  board.store.remove([seat]);
  const later = board_(await call(board, "read_board", { since: cursor }));
  assert.deepEqual([later.header.since, later.header.removed, later.nodes.map((n) => n.id)], [cursor, [seat], [lamp]]);
  const again = board_(await call(board, "read_board", { since: later.cursor }));
  assert.deepEqual([again.header.removed, again.nodes], [[], []]);
  const lost = board_(await call(board, "read_board", { since: "0000beef" }));
  assert.deepEqual([lost.header.sinceUnknown, lost.nodes.length], [true, 3]);
});

test("draw with a title and source makes a new node, selected and unseen, without asking the model, and reports its build and a preview", async () => {
  const board = await setup();
  const result = readBuilt(await call(board, "draw", { title: "a slime", source: SLIME }));
  const [id] = nodeIds(board);
  assert.deepEqual(result, {
    error: false,
    content: [`Drew art ${id} "a slime".\nrev ${revOf(SLIME)}\nart.js built in 0ms: 1 assets, 0 errors.\nchanged (1):\n  sprite slime 2x2`, "slime: 2x2; shown at 16x, rulers in art pixels", "image/png iVBORw0KGgo"],
  });
  assert.deepEqual(board.store.getSnapshot().view, { mode: "board", selected: [id] });
  assert.deepEqual([board.node(id)?.data.source, board.node(id)?.data.unseen, board.requests], [SLIME, true, []]);
  assert.deepEqual(board_(await call(board, "read_board", {})).nodes, [{ id, kind: "art", title: "a slime", status: "unprompted", parent: null, assets: ["slime"], errors: 0 }]);
});

test("draw from an art node starts from its art, applies the edits in order, reports what changed from that art, and leaves that node as it was", async () => {
  const board = await setup();
  const parent = board.store.addArt({ title: "a slime", source: SLIME });
  const edits = [{ old_string: "8b", new_string: "cc" }, { old_string: String.raw`cc\nb8`, new_string: String.raw`cc\ncc` }];
  const result = readBuilt(await call(board, "draw", { from: parent, title: "a blue slime", edits }));
  const kid = nodeIds(board)[1];
  assert.equal(result.content[0], `Drew art ${kid} "a blue slime" from art ${parent} "a slime".\nrev ${revOf(`use("pico8")\nsprite("slime", "cc\\ncc")`)}\nart.js built in 0ms: 1 assets, 0 errors.\nchanged (1):\n  sprite slime 2x2`);
  assert.deepEqual([board.node(kid)?.data.source, baseOf(board.store.getSnapshot().doc, kid)], [`use("pico8")\nsprite("slime", "cc\\ncc")`, parent]);
  const noted = readBuilt(await call(board, "draw", { from: parent, title: "a noted slime", edits: [{ old_string: `use("pico8")`, new_string: `// noted\nuse("pico8")` }] }));
  assert.equal(noted.content[0], `Drew art ${nodeIds(board)[2]} "a noted slime" from art ${parent} "a slime".\nrev ${revOf(`// noted\n${SLIME}`)}\nart.js built in 0ms: 1 assets, 0 errors.\nNo asset's pixels changed.`);
  assert.equal(board.node(parent)?.data.source, SLIME);
});

test("draw with node changes that node in place and renames it, and a change that moves no pixel says so", async () => {
  const board = await setup();
  await call(board, "draw", { title: "a slime", source: SLIME });
  const [id] = nodeIds(board);
  const changed = readBuilt(await call(board, "draw", { node: id, title: "a green slime", edits: [{ old_string: String.raw`8b\nb8`, new_string: String.raw`3b\nb3` }] }));
  assert.deepEqual(changed, {
    error: false,
    content: [`Changed art ${id} "a green slime" in place.\nrev ${revOf(`use("pico8")\nsprite("slime", "3b\\nb3")`)}\nart.js built in 0ms: 1 assets, 0 errors.\nchanged (1):\n  sprite slime 2x2`, "slime: 2x2; shown at 16x, rulers in art pixels", "image/png iVBORw0KGgo"],
  });
  assert.deepEqual([nodeIds(board), board.node(id)?.data.title, board.node(id)?.data.source], [[id], "a green slime", `use("pico8")\nsprite("slime", "3b\\nb3")`]);
  const commented = readBuilt(await call(board, "draw", { node: id, edits: [{ old_string: `use("pico8")`, new_string: `// green\nuse("pico8")` }], assets: ["slime", "nope"] }));
  assert.deepEqual(commented.content, [
    `Changed art ${id} "a green slime" in place.\nrev ${revOf(`// green\nuse("pico8")\nsprite("slime", "3b\\nb3")`)}\nart.js built in 0ms: 1 assets, 0 errors.\nNo asset's pixels changed.\nCould not show 'nope': unknown asset 'nope'`,
    "slime: 2x2; shown at 16x, rulers in art pixels",
    "image/png iVBORw0KGgo",
  ]);
});

test("draw changes no node a prompt made and no style, draws nothing from a node still working, and says what to do instead", async () => {
  const board = await setup(writeArt(SLIME), say("A red slime."), "hang");
  await call(board, "prompt", { from: null, text: "a slime", wait_seconds: 5 });
  const [prompted] = nodeIds(board);
  await call(board, "write_style", { title: "Kairosoft", text: "16x16" });
  const look = lastStyle(board);
  await call(board, "prompt", { from: prompted, text: "bigger", wait_seconds: 0 });
  const busy = nodeIds(board)[2];
  const before = holdings(board);
  assert.deepEqual(read(await call(board, "draw", { node: prompted, source: DESK })), {
    error: true,
    content: [`Nothing was drawn: art ${prompted} "a slime" was made by a prompt, and draw never changes a node a prompt made. Draw from it with from: ${prompted} instead.`],
  });
  assert.deepEqual(read(await call(board, "draw", { node: look, source: DESK })), {
    error: true,
    content: [`Nothing was drawn: style ${look} "Kairosoft" is a style; write_style changes a style. To draw a new piece in it, give from: ${look}.`],
  });
  assert.deepEqual(read(await call(board, "draw", { node: busy, source: DESK })), {
    error: true,
    content: [`Nothing was drawn: art ${busy} "bigger" is still working, and draw never changes a node a prompt made. Once it is done, draw from it with from: ${busy}.`],
  });
  assert.deepEqual(read(await call(board, "draw", { from: busy, title: "a desk", source: DESK })), {
    error: true,
    content: [`Nothing was drawn: art ${busy} "bigger" is still working. Call look with wait_seconds to wait for it.`],
  });
  assert.deepEqual(holdings(board), before);
  board.runs.stop(busy);
});

test("draw without a title for a new node, without exactly one of source and edits, or with an edit that does not apply, draws nothing and says why", async () => {
  const board = await setup();
  const slime = board.store.addArt({ title: "a slime", source: SLIME });
  const before = holdings(board);
  const draw = async (input: object) => read(await call(board, "draw", input));
  assert.deepEqual(await draw({ source: SLIME }), nothing("a new node needs a title. Give title, or node to change a node no prompt made in place."));
  assert.deepEqual(await draw({ title: "a slime", source: SLIME, edits: [{ old_string: "8b", new_string: "cc" }] }), nothing("give one of source, the whole art.js; edits to it; or ops on its assets."));
  assert.deepEqual(await draw({ title: "a slime" }), nothing("give one of source, the whole art.js; edits to it; or ops on its assets."));
  assert.deepEqual(await draw({ title: "a slime", edits: [{ old_string: "8b", new_string: "cc" }] }), nothing("art.js is empty, so there is nothing to edit. Give source instead."));
  assert.deepEqual(await draw({ node: slime, from: null, source: SLIME }), nothing("with node, draw changes that node in place, so leave from, attached and page out."));
  const edits = [{ old_string: "8b", new_string: "cc" }, { old_string: "nope", new_string: "x" }, { old_string: "b8", new_string: "cc" }];
  assert.deepEqual(await draw({ from: slime, title: "a blue slime", edits }), nothing("edit 2 of 3: old_string was not found in art.js. Call look with source and copy the text exactly, including spaces and line breaks."));
  assert.deepEqual(await draw({ node: slime, edits: [{ old_string: "8", new_string: "9" }] }), nothing("edit 1 of 1: old_string occurs 3 times in art.js. Add surrounding text to make it unique, or set replace_all."));
  assert.deepEqual(await draw({ from: "gone", title: "a slime", source: SLIME }), { error: true, content: ["Node gone is not on the board. Call read_board for the nodes it has."] });
  assert.deepEqual(holdings(board), before);
});

test("draw from a style makes a new piece linked to the style and to the nodes it brings in", async () => {
  const board = await setup();
  await call(board, "write_style", { title: "Kairosoft", text: "16x16" });
  const look = lastStyle(board);
  const desk = board.store.addArt({ title: "a desk", source: DESK });
  const result = readBuilt(await call(board, "draw", { from: look, title: "a slime", source: SLIME, attached: [desk] }));
  const id = nodeIds(board)[2];
  assert.equal(result.content[0].split("\n")[0], `Drew art ${id} "a slime" from style ${look} "Kairosoft".`);
  await until(() => board.node(desk)?.data.built !== null);
  assert.deepEqual(board_(await call(board, "read_board", {})).nodes, [
    { id: look, kind: "style", title: "Kairosoft", text: "16x16" },
    { id: desk, kind: "art", title: "a desk", status: "unprompted", parent: null, assets: ["desk"], errors: 0 },
    { id, kind: "art", title: "a slime", status: "unprompted", parent: null, style: look, uses: [desk], assets: ["slime"], errors: 0 },
  ]);
});

const GREEN = `use("pico8")\nsprite("slime", "3b\\nb3")`;
const TYPED = `use("pico8")\nsprite("slime", "3b\\nbb")`;

const versionsOf = (result: SteerResult) => {
  const [header, ...lines] = read(result).content[0].split("\n").map((line) => z.looseObject({}).parse(JSON.parse(line)));
  return { header, lines: lines.map(({ at, ...line }) => { if (at !== null) { assert.match(String(at), /^\d{4}-\d\d-\d\dT[\d:.]+Z$/); } return { ...line, at: at === null ? null : "iso" }; }) };
};
const version = (source: string, by: string | null, current?: true) => ({ rev: revOf(source), ...(current && { current }), by, at: by === null ? null : "iso", lines: source.split("\n").length, chars: source.length });

async function type(board: Board, id: NodeId, source: string) {
  const lease = board.studios.acquire(id);
  lease.studio.edit(source);
  await until(() => !lease.studio.getSnapshot().building);
  lease.release();
}

test("history lists a node's art now and the versions it had, newest first, with who wrote each; restore puts one back in place on a node no prompt made", async () => {
  const board = await setup();
  await call(board, "draw", { title: "a slime", source: SLIME });
  const [id] = nodeIds(board);
  await call(board, "draw", { node: id, source: GREEN });
  await type(board, id, TYPED);
  assert.deepEqual(versionsOf(await call(board, "history", { node: id })), {
    header: { node: id, versions: 2, keeps: 20 },
    lines: [version(TYPED, "user", true), version(GREEN, "agent"), version(SLIME, "agent")],
  });
  const restored = readBuilt(await call(board, "history", { node: id, restore: revOf(SLIME) }));
  assert.deepEqual(restored, {
    error: false,
    content: [`Restored art ${id} "a slime" to ${revOf(SLIME)} in place.\nrev ${revOf(SLIME)}\nart.js built in 0ms: 1 assets, 0 errors.\nchanged (1):\n  sprite slime 2x2`, "slime: 2x2; shown at 16x, rulers in art pixels", "image/png iVBORw0KGgo"],
  });
  assert.deepEqual([nodeIds(board), board.node(id)?.data.source], [[id], SLIME]);
  assert.deepEqual(versionsOf(await call(board, "history", { node: id })).lines, [version(SLIME, "agent", true), version(TYPED, "user"), version(GREEN, "agent"), version(SLIME, "agent")]);
});

test("restore on a node a prompt made draws a new node from it with that art, and leaves the node as it was", async () => {
  const board = await setup(writeArt(SLIME), writeArt(GREEN), say("A green slime."));
  await call(board, "prompt", { from: null, text: "a slime", wait_seconds: 5 });
  const [prompted] = nodeIds(board);
  assert.deepEqual(versionsOf(await call(board, "history", { node: prompted })).lines, [version(GREEN, "model", true), version(SLIME, "model")]);
  const restored = readBuilt(await call(board, "history", { node: prompted, restore: revOf(SLIME), assets: ["slime"] }));
  const [, kid] = nodeIds(board);
  assert.equal(restored.content[0], `Drew art ${kid} "a slime" from art ${prompted} "a slime" with its art at ${revOf(SLIME)}. A prompt made art ${prompted} "a slime", so it was not changed.\nrev ${revOf(SLIME)}\nart.js built in 0ms: 1 assets, 0 errors.\nchanged (1):\n  sprite slime 2x2`);
  assert.deepEqual([board.node(prompted)?.data.source, board.node(kid)?.data.source, baseOf(board.store.getSnapshot().doc, kid)], [GREEN, SLIME, prompted]);
});

test("history refuses a style, a rev the node has now, a rev it never had, and a node still working", async () => {
  const board = await setup(writeArt(SLIME), say("A red slime."), "hang");
  await call(board, "prompt", { from: null, text: "a slime", wait_seconds: 5 });
  const [prompted] = nodeIds(board);
  await call(board, "write_style", { title: "Kairosoft", text: "16x16" });
  const refusal = async (input: object) => { const r = read(await call(board, "history", input)); assert.equal(r.error, true); return r.content[0]; };
  assert.equal(await refusal({ node: lastStyle(board) }), `style ${lastStyle(board)} "Kairosoft" is a style, which keeps no versions. Give an art node.`);
  assert.equal(await refusal({ node: prompted, restore: revOf(SLIME) }), `Nothing was restored: ${revOf(SLIME)} is the art art ${prompted} "a slime" has now.`);
  assert.equal(await refusal({ node: prompted, restore: revOf(DESK) }), `Nothing was restored: art ${prompted} "a slime" has no version ${revOf(DESK)}. Call history without restore for the revs it has.`);
  await call(board, "prompt", { from: prompted, text: "bigger", wait_seconds: 0 });
  assert.match(await refusal({ node: nodeIds(board).at(-1), restore: revOf(SLIME) }), /^Nothing was restored: art \S+ ".*" is still working\. Call look with wait_seconds to wait for it\.$/);
});

test("draw with the rev it read changes the art; with a rev the art has moved on from, or none to check, it draws nothing and says why", async () => {
  const board = await setup();
  await call(board, "draw", { title: "a slime", source: SLIME });
  const [id] = nodeIds(board);
  assert.equal(read(await call(board, "draw", { node: id, rev: revOf(SLIME), source: GREEN })).error, false);
  const moved = nothing(`art ${id} "a slime" has changed since rev ${revOf(SLIME)}: it is ${revOf(GREEN)} now. Call look with source to read it again, or history for who changed it.`);
  assert.deepEqual(read(await call(board, "draw", { node: id, rev: revOf(SLIME), source: TYPED })), moved);
  assert.deepEqual(read(await call(board, "draw", { from: id, title: "a copy", rev: revOf(SLIME), source: TYPED })), moved);
  assert.equal(read(await call(board, "draw", { from: id, title: "a copy", rev: revOf(GREEN), source: TYPED })).error, false);
  assert.deepEqual(read(await call(board, "draw", { title: "a new piece", rev: revOf(SLIME), source: SLIME })), nothing("this draw starts from no art, so there is no rev to check. Leave rev out."));
  assert.deepEqual([nodeIds(board).length, board.node(id)?.data.source], [2, GREEN]);
});

test("compare a node with an earlier version of its art by rev, and refuse a rev it never had", async () => {
  const board = await setup();
  await call(board, "draw", { title: "a slime", source: SLIME });
  const [id] = nodeIds(board);
  await call(board, "draw", { node: id, source: GREEN });
  const { lines, rest } = compared(await call(board, "compare", { a: { node: id, rev: revOf(SLIME) } }));
  assert.deepEqual(lines, [
    { a: { node: id, rev: revOf(SLIME) }, b: { node: id, rev: revOf(GREEN) }, compared: 1, differ: 1 },
    { a: { asset: "slime", size: [2, 2] }, b: { asset: "slime", size: [2, 2] }, changed: 2, bbox: [0, 0, 2, 2], added: [{ color: "#008751", key: "3", count: 2 }], removed: [{ color: "#ff004d", key: "8", count: 2 }], shown: {} },
  ]);
  assert.equal(rest.length, 2);
  const unknown = read(await call(board, "compare", { a: { node: id, rev: revOf(DESK) } }));
  assert.deepEqual(unknown, { error: true, content: [`art ${id} "a slime" has no version ${revOf(DESK)}. Call history for the revs it has.`] });
});

test("look names the retouch statements that change an asset after the statement that defines it", async () => {
  const board = await setup();
  const rooms = board.store.addArt({ title: "rooms", source: `${ROOMS}\nretouch("door", px(0, 0, "8"))` });
  const shown = read(await call(board, "look", { nodes: [rooms], as: "stats", assets: ["door"], source: { assets: ["door"] } })).content.at(-1);
  assert.equal(shown, [`art.js, lines 6 to 6 of 7, defining door:`, `   6\tsprite("door", "4")`, `art.js, lines 7 to 7 of 7, retouching door:`, `   7\tretouch("door", px(0, 0, "8"))`].join("\n"));
});

const DOT = [{ op: "px", asset: "slime", pixels: [[0, 0, "c"]] }];
const DOTTED = `${SLIME}\n\nretouch("slime", px(0, 0, "c"))\n`;

test("draw with ops writes the pixel edits into the file as retouch() calls at its end, and refuses edits the file cannot take", async () => {
  const board = await setup();
  await call(board, "draw", { title: "a slime", source: SLIME });
  const [id] = nodeIds(board);
  const result = readBuilt(await call(board, "draw", { node: id, ops: DOT }));
  assert.equal(result.content[0], `Changed art ${id} "a slime" in place.\nrev ${revOf(DOTTED)}\nart.js built in 0ms: 1 assets, 0 errors.\nchanged (1):\n  sprite slime 2x2`);
  assert.equal(board.node(id)?.data.source, DOTTED);
  assert.deepEqual(read(await call(board, "draw", { node: id, ops: [{ op: "px", asset: "slim", pixels: [[0, 0, "c"]] }] })), nothing(`op 1 (px): the art file has no asset "slim" (did you mean 'slime'?).`));
  assert.deepEqual(read(await call(board, "draw", { title: "a new piece", ops: DOT })), nothing("art.js is empty, so there is nothing to edit. Give source instead."));
  assert.deepEqual(read(await call(board, "draw", { node: id, source: SLIME, ops: DOT })), nothing("give one of source, the whole art.js; edits to it; or ops on its assets."));
  assert.equal(board.node(id)?.data.source, DOTTED);
});

test("draw with dry_run writes nothing, and reports the rev the art would have, its build, and how each asset would differ", async () => {
  const board = await setup();
  await call(board, "draw", { title: "a slime", source: SLIME });
  const [id] = nodeIds(board);
  const { lines, rest } = compared(await call(board, "draw", { node: id, ops: DOT, dry_run: true }));
  assert.deepEqual(lines, [
    `Nothing was drawn: this is a dry run. The draw would change art ${id} "a slime" in place.`,
    `rev ${revOf(DOTTED)}`,
    "art.js would build: 1 asset, 0 errors.",
    { compared: 1, differ: 1 },
    { a: { asset: "slime", size: [2, 2] }, b: { asset: "slime", size: [2, 2] }, changed: 1, bbox: [0, 0, 1, 1], added: [{ color: "#29adff", key: "c", count: 1 }], removed: [], shown: {} },
  ]);
  assert.deepEqual(rest, ["A, then B, then B again faded with every pixel that differs from A in magenta; shown at 16x, rulers in art pixels", "image/png iVBORw0KGgo"]);
  const fresh = read(await call(board, "draw", { title: "a desk", source: DESK, dry_run: true }));
  assert.deepEqual(fresh.content, [`Nothing was drawn: this is a dry run. The draw would draw a new node.\nrev ${revOf(DESK)}\nart.js would build: 1 asset, 0 errors.`, "desk: 2x2; shown at 16x, rulers in art pixels", "image/png iVBORw0KGgo"]);
  const broken = read(await call(board, "draw", { from: id, title: "broken", edits: [{ old_string: `sprite("slime"`, new_string: `sprite(` }], dry_run: true }));
  const BROKEN = SLIME.replace(`sprite("slime"`, "sprite(");
  assert.deepEqual(broken, { error: false, content: [`Nothing was drawn: this is a dry run. The draw would draw a new node from art ${id} "a slime".\nrev ${revOf(BROKEN)}\nart.js would not load: art.js:2:8: Unexpected token ','`] });
  assert.deepEqual([nodeIds(board), board.node(id)?.data.source, board.node(id)?.data.versions.length], [[id], SLIME, 0]);
});

test("draw refuses ops that would break the art, such as frames an asset lacks, or a name the file declares for itself", async () => {
  const board = await setup();
  await call(board, "draw", { title: "a slime", source: SLIME });
  const [id] = nodeIds(board);
  const framed = read(await call(board, "draw", { node: id, ops: [{ op: "px", asset: "slime", frames: [1], pixels: [[0, 0, "c"]] }] }));
  assert.deepEqual(framed, nothing("the ops would break art.js. art.js:4:1: sprite 'slime': retouch 'slime': frames is for animated assets, and 'slime' has one picture. Check them with dry_run."));
  const OWN = `${SLIME}\nfunction flip(rows) { return rows }`;
  await call(board, "draw", { node: id, source: OWN });
  const flipped = read(await call(board, "draw", { node: id, ops: [{ op: "flip", asset: "slime", region: [0, 0, 2, 2], axis: "x" }] }));
  assert.deepEqual(flipped, nothing("the art file declares its own flip, which the retouch() calls would run instead of the DSL's. Rename it first, with edits."));
  assert.equal(board.node(id)?.data.source, OWN);
});

test("draw writes and renames nothing when the user changes the node, or removes it, while the engine works on the edits", async () => {
  const board = await setup();
  await call(board, "draw", { title: "a slime", source: SLIME });
  const [id] = nodeIds(board);
  const { retouch } = board.client;
  board.client.retouch = async (...args) => { await type(board, id, TYPED); return retouch(...args); };
  const typed = read(await call(board, "draw", { node: id, title: "a red slime", ops: DOT }));
  assert.deepEqual(typed, { error: true, content: [`Nothing was drawn: art ${id} "a slime" changed while its build ran. Call look with source to read it again.`] });
  assert.deepEqual([board.node(id)?.data.title, board.node(id)?.data.source], ["a slime", TYPED]);
  board.client.retouch = async (...args) => { board.store.remove([id]); return retouch(...args); };
  const removed = read(await call(board, "draw", { node: id, ops: DOT }));
  assert.deepEqual(removed, { error: true, content: [`Node ${id} is not on the board. Call read_board for the nodes it has.`] });
});

test("read_board does not run a file whose last build loaded nothing, so a file that hung cannot stall it", async () => {
  const board = await setup();
  const desk = board.store.addArt({ title: "a desk", source: DESK });
  await until(() => board.node(desk)?.data.built?.assets === 1);
  board.store.dispatch({ type: "art/patch", id: desk, patch: { built: { assets: 0, errors: 1 } } });
  const ran: Array<string> = [];
  const { definitions } = board.client;
  board.client.definitions = async (source) => { ran.push(source); return definitions(source); };
  assert.deepEqual(board_(await call(board, "read_board", {})).nodes, [{ id: desk, kind: "art", title: "a desk", status: "unprompted", parent: null, assets: [], errors: 1 }]);
  assert.deepEqual(ran, []);
});

const exported = (result: SteerAnswer) => (result.files ?? []).map((f) => [f.path, Buffer.from(f.bytes).subarray(1, 4).toString() === "PNG"]);

test("export builds an art node's files for a game, flat and named after their assets, with a line for each output built", async () => {
  const board = await setup();
  const source = `${SLIME}\nanim("blink", { w: 1, h: 1, frames: 2 }, (c) => c.px(0, 0, c.frame ? "8" : "7"))\nsheet("all", ["slime", "blink"])`;
  const art = board.store.addArt({ title: "a slime", source });
  const all = await call(board, "export", { node: art });
  assert.deepEqual(read(all), { error: false, content: ["sprite slime 2x2\nanim blink 1x1 (2 frames, 250ms)\nsheet all 3x3 (3 frames)"] });
  assert.deepEqual(exported(all), [
    ["slime.png", true], ["blink.png", true], ["blink.json", false], ["blink.lua", false], ["all.png", true], ["all.json", false], ["all.lua", false],
  ]);
  const some = await call(board, "export", { node: art, assets: ["blink", "nope"] });
  assert.deepEqual(read(some), { error: false, content: ["anim blink 1x1 (2 frames, 250ms)\nerror: unknown asset or sheet 'nope'"] });
  assert.deepEqual(exported(some), [["blink.png", true], ["blink.json", false], ["blink.lua", false]]);
});

test("export refuses a node not on the board, a style, a node still working, and art that does not load, and builds no files", async () => {
  const board = await setup("hang");
  await call(board, "prompt", { from: null, text: "a slime", wait_seconds: 0 });
  const [busy] = nodeIds(board);
  await call(board, "write_style", { title: "Kairosoft", text: "16x16" });
  const look = lastStyle(board);
  const broken = board.store.addArt({ title: "broken", source: `sprite("slime", ` });
  const refusals = await Promise.all([{ node: "gone" }, { node: look }, { node: busy }, { node: broken }].map((input) => call(board, "export", input)));
  assert.deepEqual(refusals.map((r) => ({ ...read(r), files: r.files })), [
    { error: true, content: ["Node gone is not on the board. Call read_board for the nodes it has."], files: undefined },
    { error: true, content: [`Nothing was exported: style ${look} "Kairosoft" is a style, which has no files. Export an art or sound node.`], files: undefined },
    { error: true, content: [`Nothing was exported: art ${busy} "a slime" is still working. Call look with wait_seconds to wait for it, then export it.`], files: undefined },
    { error: true, content: ["Nothing was exported: art.js did not load: art.js:1:17: Unexpected end of input"], files: undefined },
  ]);
  board.runs.stop(busy);
});

const OFFICE = `use("pico8")\nsprite("desk", "44\\n44")\nanim("walk", { w: 1, h: 1, frames: 2 }, (c) => c.px(0, 0, c.frame ? "8" : "7"))\nsheet("all", ["desk", "walk"])`;

const slotsOn = (board: Board) => board.store.getSnapshot().doc.slots.map((s) => [s.name, s.fill && [s.fill.kind === "art" ? s.fill.asset : "sound", s.fill.node, s.fill.kept !== null]]);

test("read_slots gives the export folder and each slot: empty, an asset of a node, a deleted node's kept copy, or a node still painting", async () => {
  const board = await setup("hang");
  assert.deepEqual(read(await call(board, "read_slots", {})), { error: false, content: [`Assets of "Untitled": no slots yet. Export folder: LAKEN_EXPORT_DIR itself.`] });
  const office = board.store.addArt({ title: "an office", source: OFFICE });
  const old = board.store.addArt({ title: "an old desk", source: DESK });
  await call(board, "prompt", { from: null, text: "a chef", wait_seconds: 0 });
  const busy = nodeIds(board)[2];
  board.store.changeSlots([
    { type: "slot/add", name: toSlotName("chair"), kind: "art" },
    { type: "slot/fill", name: toSlotName("worker_walk"), node: office, asset: "walk" },
    { type: "slot/fill", name: toSlotName("old_desk"), node: old, asset: "desk" },
    { type: "slot/fill", name: toSlotName("chef"), node: busy, asset: "chef" },
  ]);
  board.store.dispatch({ type: "export/folder", folder: "assets/office" });
  board.store.remove([old]);
  assert.deepEqual(read(await call(board, "read_slots", {})), {
    error: false,
    content: [[
      `Assets of "Untitled": 4 slots, 3 filled, 1 empty. Export folder: assets/office, inside LAKEN_EXPORT_DIR.`,
      "chair (art): empty.",
      `chef (art): chef of art ${busy} "a chef", which is still painting.`,
      `old_desk (art): desk of deleted node ${old} "an old desk" (Laken keeps a copy of its art).`,
      `worker_walk (art): walk of art ${office} "an office".`,
    ].join("\n")],
  });
  board.runs.stop(busy);
});

test("add_slots adds empty slots in one step and names those already there, whatever their case", async () => {
  const board = await setup();
  await call(board, "add_slots", { names: ["lamp"] });
  assert.deepEqual(read(await call(board, "add_slots", { names: ["desk", "Chair", "DESK", "LAMP"] })), { error: false, content: ["Added 2 art slots: desk, Chair. Already in Assets as art slots: lamp."] });
  assert.deepEqual(slotsOn(board), [["Chair", null], ["desk", null], ["lamp", null]]);
  board.store.undo();
  assert.deepEqual(slotsOn(board), [["lamp", null]]);
  assert.deepEqual(read(await call(board, "add_slots", { names: ["lamp"] })), { error: false, content: ["Already in Assets as art slots: lamp."] });
  assert.throws(() => parseCall({ tool: "add_slots", input: { names: ["desk", "../desk"] } }), /must match pattern/);
});

test("fill_slot puts an asset behind a slot, by the slot's name or the asset named, making the slot when it is missing", async () => {
  const board = await setup();
  const office = board.store.addArt({ title: "an office", source: OFFICE });
  assert.deepEqual(read(await call(board, "fill_slot", { name: "desk", node: office })), { error: false, content: [`desk holds desk of art ${office} "an office".`] });
  await call(board, "add_slots", { names: ["Worker_Walk"] });
  assert.deepEqual(read(await call(board, "fill_slot", { name: "worker_walk", node: office, asset: "walk" })), { error: false, content: [`Worker_Walk holds walk of art ${office} "an office".`] });
  assert.deepEqual(read(await call(board, "fill_slot", { name: "desk", node: office })), { error: false, content: [`desk already holds desk of art ${office} "an office".`] });
  assert.deepEqual(slotsOn(board), [["desk", ["desk", office, false]], ["Worker_Walk", ["walk", office, false]]]);
  const { header, nodes } = board_(await call(board, "read_board", {}));
  assert.deepEqual([header.slots, nodes.map((n) => n.slots)], [2, [["desk", "Worker_Walk"]]]);
});

test("fill_slot replaces other art only when asked, and says what the slot holds and that the board keeps that node", async () => {
  const board = await setup();
  const office = board.store.addArt({ title: "an office", source: OFFICE });
  const other = board.store.addArt({ title: "a desk", source: DESK });
  await call(board, "fill_slot", { name: "desk", node: office });
  assert.deepEqual(read(await call(board, "fill_slot", { name: "desk", node: other })), {
    error: true,
    content: [`Nothing was filled: desk holds desk of art ${office} "an office". To put desk of art ${other} "a desk" there instead, call again with replace: true; that node stays on the board.`],
  });
  assert.deepEqual(read(await call(board, "fill_slot", { name: "DESK", node: other, replace: true })), { error: false, content: [`desk holds desk of art ${other} "a desk", in place of desk of art ${office} "an office".`] });
  board.store.remove([other]);
  assert.deepEqual(read(await call(board, "fill_slot", { name: "desk", node: office })), {
    error: true,
    content: [`Nothing was filled: desk holds desk of deleted node ${other} "a desk" (Laken keeps a copy of its art). To put desk of art ${office} "an office" there instead, call again with replace: true; the copy it keeps goes, though the user can undo that.`],
  });
  assert.deepEqual(slotsOn(board), [["desk", ["desk", other, true]]]);
});

test("fill_slot refuses an asset the art does not have, naming those it has, a style, a node still working, or art that does not load", async () => {
  const board = await setup("hang");
  const office = board.store.addArt({ title: "an office", source: `${OFFICE}\nsprite("_leg", "4")` });
  const broken = board.store.addArt({ title: "broken", source: `sprite("x", ` });
  await call(board, "write_style", { title: "Kairosoft", text: "16x16" });
  const look = lastStyle(board);
  await call(board, "prompt", { from: null, text: "a chef", wait_seconds: 0 });
  const busy = nodeIds(board)[3];
  const refusals = await Promise.all([
    { name: "chair", node: office },
    { name: "leg", node: office, asset: "_leg" },
    { name: "x", node: broken },
    { name: "look", node: look },
    { name: "chef", node: busy },
    { name: "desk", node: "gone" },
  ].map(async (input) => read(await call(board, "fill_slot", input)).content[0]));
  assert.deepEqual(refusals, [
    `Nothing was filled: art ${office} "an office" has no asset or sheet chair. Its art has desk, walk, all; give one of them as asset.`,
    `Nothing was filled: art ${office} "an office" has no asset or sheet _leg. Its art has desk, walk, all; give one of them as asset.`,
    `Nothing was filled: art ${broken} "broken" has not built. Call look on it for its errors.`,
    `Nothing was filled: style ${look} "Kairosoft" is a style, which has no files. Fill the slot from an art or sound node.`,
    `Nothing was filled: art ${busy} "a chef" is still working. Call look with wait_seconds to wait for it, then fill the slot.`,
    "Node gone is not on the board. Call read_board for the nodes it has.",
  ]);
  assert.deepEqual(slotsOn(board), []);
  board.runs.stop(busy);
});

test("clear_slots empties slots or takes them away in one step, keeps the nodes, and changes nothing when a name is no slot", async () => {
  const board = await setup();
  const office = board.store.addArt({ title: "an office", source: OFFICE });
  await call(board, "fill_slot", { name: "desk", node: office });
  await call(board, "fill_slot", { name: "walk", node: office });
  assert.deepEqual(read(await call(board, "clear_slots", { names: ["desk", "rug", "lamp"] })), { error: true, content: ["Nothing was changed: rug, lamp are not slots in Assets. Call read_slots for the slots there are."] });
  assert.deepEqual(read(await call(board, "clear_slots", { names: ["DESK", "walk"] })), { error: false, content: ["Emptied 2 slots: desk, walk. The nodes behind them stay on the board."] });
  assert.deepEqual(slotsOn(board), [["desk", null], ["walk", null]]);
  assert.deepEqual(read(await call(board, "clear_slots", { names: ["walk"], remove: true })), { error: false, content: ["Removed 1 slot: walk. The nodes behind them stay on the board."] });
  assert.deepEqual([slotsOn(board), nodeIds(board)], [[["desk", null]], [office]]);
  board.store.undo();
  board.store.undo();
  assert.deepEqual(slotsOn(board), [["desk", ["desk", office, false]], ["walk", ["walk", office, false]]]);
});

test("export_slots builds each slot's files named after it, inside the project's export folder, and says which slots it skipped", async () => {
  const board = await setup();
  const office = board.store.addArt({ title: "an office", source: OFFICE });
  await call(board, "fill_slot", { name: "worker_walk", node: office, asset: "walk" });
  await call(board, "fill_slot", { name: "desk", node: office });
  await call(board, "add_slots", { names: ["chair"] });
  board.store.dispatch({ type: "export/folder", folder: "art" });
  const all = await call(board, "export_slots", {});
  assert.deepEqual(read(all), { error: false, content: ["sprite desk 2x2\nanim walk as worker_walk 1x1 (2 frames, 250ms)\nSkipped: chair is empty."] });
  assert.deepEqual(exported(all), [["art/desk.png", true], ["art/worker_walk.png", true], ["art/worker_walk.json", false], ["art/worker_walk.lua", false]]);
  const some = await call(board, "export_slots", { names: ["DESK", "rug"] });
  assert.deepEqual([read(some), exported(some)], [{ error: false, content: ["sprite desk 2x2\nSkipped: rug is not in Assets."] }, [["art/desk.png", true]]]);
  const none = await call(board, "export_slots", { names: ["chair"] });
  assert.deepEqual({ ...read(none), files: none.files }, { error: true, content: ["Nothing was exported: chair is empty."], files: undefined });
});

test("export_slots with no slots says how to make them", async () => {
  const board = await setup();
  assert.deepEqual(read(await call(board, "export_slots", {})), { error: true, content: ["Nothing was exported: the Assets panel has no slots yet. Make them with add_slots or fill_slot."] });
});

const BEEP = { source: { type: "sine", frequency: 440 }, envelope: { decay: 0.2 }, gain: 0.5 };

async function writeBeep(board: Board, title: string): Promise<NodeId> {
  const wrote = read(await call(board, "write_sound", { title, definition: BEEP }));
  const id = /^Made sound ([\da-f-]{36})/.exec(wrote.content[0])?.[1] ?? assert.fail(wrote.content[0]);
  return nodeIds(board).find((n) => n === id) ?? assert.fail(`sound ${id} is not on the board`);
}

const wavSeconds = (wav: Uint8Array) => new DataView(wav.buffer, wav.byteOffset).getUint32(40, true) / 2 / 44_100;

const wavOf = (board: Board, id: NodeId) => {
  const node = board.store.getSnapshot().doc.nodes[id];
  return node?.kind === "sound" && node.data.take ? node.data.take.wav : assert.fail(`node ${id} holds no sound`);
};

test("a sound fills a slot as one WAV, which export_slots writes named after the slot, and read_slots and read_board name it", async () => {
  const board = await setup();
  const coin = await writeBeep(board, "Coin Pickup!");
  const office = board.store.addArt({ title: "an office", source: OFFICE });
  assert.deepEqual(read(await call(board, "fill_slot", { name: "pickup", node: coin })), { error: false, content: [`pickup holds sound ${coin} "Coin Pickup!", written as pickup.wav.`] });
  assert.deepEqual(read(await call(board, "fill_slot", { name: "pickup", node: coin })), { error: false, content: [`pickup already holds sound ${coin} "Coin Pickup!", written as pickup.wav.`] });
  await call(board, "fill_slot", { name: "desk", node: office });
  assert.deepEqual(slotsOn(board), [["desk", ["desk", office, false]], ["pickup", ["sound", coin, false]]]);
  const length = `${Number(wavSeconds(wavOf(board, coin)).toFixed(2))} s`;
  assert.deepEqual(read(await call(board, "read_slots", {})).content[0].split("\n").slice(1), [`desk (art): desk of art ${office} "an office".`, `pickup (sound): sound ${coin} "Coin Pickup!", written as pickup.wav.`]);
  const out = await call(board, "export_slots", {});
  assert.deepEqual(read(out), { error: false, content: [`sprite desk 2x2\nsound pickup.wav ${length}`] });
  assert.deepEqual(out.files?.map((f) => f.path), ["desk.png", "pickup.wav"]);
  assert.equal(out.files?.[1].bytes, wavOf(board, coin));
  const { header, nodes } = board_(await call(board, "read_board", {}));
  assert.deepEqual([header.slots, nodes.map((n) => [n.id, n.slots])], [2, [[coin, ["pickup"]], [office, ["desk"]]]]);
  board.store.remove([coin]);
  assert.deepEqual(read(await call(board, "read_slots", {})).content[0].split("\n").at(-1), `pickup (sound): the sound of deleted node ${coin} "Coin Pickup!" (Laken keeps a copy of its WAV), written as pickup.wav.`);
  const kept = await call(board, "export_slots", { names: ["pickup"] });
  assert.deepEqual([read(kept).content, kept.files?.map((f) => f.path)], [[`sound pickup.wav ${length}`], ["pickup.wav"]]);
});

test("an art slot and a sound slot share a name: each node fills its own kind, a refusal names the slot, clear_slots narrows by kind, and both export", async () => {
  const board = await setup();
  const coin = await writeBeep(board, "coin");
  const laser = await writeBeep(board, "laser");
  const office = board.store.addArt({ title: "an office", source: OFFICE });
  assert.deepEqual(read(await call(board, "add_slots", { names: ["desk", "jump"], kind: "sound" })), { error: false, content: ["Added 2 sound slots: desk, jump."] });
  assert.deepEqual(read(await call(board, "fill_slot", { name: "desk", node: office })), { error: false, content: [`desk holds desk of art ${office} "an office".`] });
  assert.deepEqual(slotsOn(board), [["desk", ["desk", office, false]], ["jump", null]]);
  assert.deepEqual(read(await call(board, "fill_slot", { name: "desk", node: coin })), { error: false, content: [`desk (sound) holds sound ${coin} "coin", written as desk.wav.`] });
  assert.deepEqual(read(await call(board, "fill_slot", { name: "desk", node: laser })).content, [
    `Nothing was filled: desk (sound) holds sound ${coin} "coin", written as desk.wav. To put sound ${laser} "laser", written as desk.wav there instead, call again with replace: true; that node stays on the board.`,
  ]);
  assert.deepEqual(read(await call(board, "read_slots", {})).content[0].split("\n").slice(1), [
    `desk (art): desk of art ${office} "an office".`,
    `desk (sound): sound ${coin} "coin", written as desk.wav.`,
    "jump (sound): empty.",
  ]);
  const out = await call(board, "export_slots", { names: ["DESK"] });
  assert.deepEqual([out.files?.map((f) => f.path), out.files?.[1].bytes === wavOf(board, coin)], [["desk.png", "desk.wav"], true]);
  assert.deepEqual(read(await call(board, "clear_slots", { names: ["desk"], kind: "sound" })), { error: false, content: ["Emptied 1 slot: desk (sound). The nodes behind them stay on the board."] });
  assert.deepEqual(read(await call(board, "clear_slots", { names: ["jump"], kind: "art" })).content, ["Nothing was changed: jump is not an art slot in Assets. Call read_slots for the slots there are."]);
  assert.deepEqual(read(await call(board, "clear_slots", { names: ["desk", "jump"], remove: true })), { error: false, content: ["Removed 3 slots: desk (art), desk (sound), jump. The nodes behind them stay on the board."] });
  assert.deepEqual(slotsOn(board), []);
});

test("export gives a sound's WAV under the name asked for or one made from its title, and refuses assets for a sound or a name for art", async () => {
  const board = await setup();
  const coin = await writeBeep(board, "Coin Pickup!");
  const office = board.store.addArt({ title: "an office", source: OFFICE });
  const titled = await call(board, "export", { node: coin });
  assert.deepEqual([titled.files?.map((f) => f.path), titled.files?.[0].bytes === wavOf(board, coin)], [["coin_pickup.wav"], true]);
  assert.match(read(titled).content[0], /^sound coin_pickup\.wav [\d.]+ s$/);
  const named = await call(board, "export", { node: coin, name: "coin" });
  assert.deepEqual(named.files?.map((f) => f.path), ["coin.wav"]);
  assert.deepEqual(read(await call(board, "export", { node: coin, assets: ["coin"] })).content, [`Nothing was exported: sound ${coin} "Coin Pickup!" is a sound, one WAV with no assets. Leave assets out, and give name to choose the file's name.`]);
  assert.deepEqual(read(await call(board, "export", { node: office, name: "desk" })).content, ["Nothing was exported: name is for a sound's WAV. Art files are named after their assets; to name them otherwise, put the asset in a slot with fill_slot."]);
});

test("fill_slot and export refuse a sound with no sound yet, a sound still working, and an asset for a sound, saying why", async () => {
  const board = await setup("hang");
  const blank = board.store.addSound({ title: "silence" });
  const coin = await writeBeep(board, "coin");
  await call(board, "prompt", { from: coin, text: "lower", wait_seconds: 0 });
  const busy = nodeIds(board).find((id) => id !== blank && id !== coin) ?? assert.fail("the prompt made no node");
  const fills = await Promise.all([{ name: "a", node: blank }, { name: "b", node: busy }, { name: "c", node: coin, asset: "coin" }].map(async (input) => read(await call(board, "fill_slot", input)).content[0]));
  assert.deepEqual(fills, [
    `Nothing was filled: sound ${blank} "silence" holds no sound yet. write_sound or a prompt from it fills it first.`,
    `Nothing was filled: sound ${busy} "lower" is still working. Call look with wait_seconds to wait for it, then fill the slot.`,
    `Nothing was filled: sound ${coin} "coin" is a sound, one WAV with no assets. Leave asset out.`,
  ]);
  assert.deepEqual(read(await call(board, "export", { node: blank })).content, [`Nothing was exported: sound ${blank} "silence" holds no sound yet. write_sound or a prompt from it fills it.`]);
  assert.deepEqual(slotsOn(board), []);
  board.runs.stop(busy);
});
