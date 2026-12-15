import { test } from "node:test";
import assert from "node:assert/strict";
import type { Board } from "../../src/lib/board/board.ts";
import type { NodeId } from "../../src/lib/board/doc.ts";
import { parseCall } from "../../src/lib/steer/contract.ts";
import type { SteerResult } from "../../src/lib/steer/contract.ts";
import { steer } from "../../src/lib/steer/steer.ts";
import type { Desk } from "../../src/lib/steer/steer.ts";
import { STATIC_CATALOG } from "../../src/lib/agent/models.ts";
import { say, setup, until, writeArt } from "../board/chat.ts";
import { deskOf } from "./desk.ts";

const SLIME = `use("pico8")\nsprite("slime", "8b\\nb8")`;
const DESK = `sprite("desk", "44\\n44")`;

/** Runs a call as the tab does: parsed off the wire, then steered, on `board` as the one project or on a desk of several. */
const call = (on: Board | Desk, tool: string, input: object) => steer("projects" in on ? on : deskOf([on]), parseCall({ tool, input }));

/** A result as the agent reads it: each text block, each image as its type and the start of its data. */
const read = (result: SteerResult) => ({
  error: result.isError ?? false,
  content: result.content.map((c) => (c.type === "text" ? c.text : `${c.mimeType} ${c.data.slice(0, 11)}`)),
});

/** Every node on the board, oldest first. */
const nodeIds = (board: Board) => Object.values(board.store.getSnapshot().doc.nodes).map((n) => n.id);

/** The style the board made last. */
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
      ...made.flatMap((id) => [`art ${id} "a slime": done. 1 assets, 0 errors.\nClaude Opus 5.5: A red slime.\nAssets: sprite slime 2x2.`, "slime: 2x2, shown at 16x, rulers in art pixels", "image/png iVBORw0KGgo"]),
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
  assert.deepEqual(board.requests[0].at(-1)?.metadata, { model: "openai/gpt-6-luna", effort: "medium" });
  assert.deepEqual(lacking.content[1], `art ${first} "a slime": done. 1 assets, 0 errors.\nGPT-6 Luna: A red slime.\nAssets: sprite slime 2x2.`);
  const offered = read(await call(desk, "prompt", { from: null, text: "a slime", effort: "low", wait_seconds: 5 }));
  const second = nodeIds(board)[1];
  assert.deepEqual(offered.content[0], `Made 1 node with Claude Opus 5.5: ${second}.`);
  assert.deepEqual(board.requests[2].at(-1)?.metadata, { model: "claude", effort: "low" });
});

test("read_board lists the projects, and open_project opens another one for the tools to work on", async () => {
  const [game, other] = [await setup(), await setup()];
  game.store.addArt({ title: "a desk", source: DESK });
  const desk = deskOf([game, other]);
  const board = read(await call(desk, "read_board", {}));
  assert.equal(board.content[0].split("\n")[0], `Projects: "Untitled" p0 (open), "Untitled" p1.`);
  assert.deepEqual(read(await call(desk, "open_project", { id: "p9" })), { error: true, content: ["Project p9 is not one of the user's projects. Call read_board for the projects there are."] });
  const opened = read(await call(desk, "open_project", { id: "p1" }));
  assert.deepEqual([desk.open(), opened.content[0].split("\n").slice(0, 2)], [1, [`Projects: "Untitled" p0, "Untitled" p1 (open).`, `Board "Untitled": no nodes yet. Saved.`]]);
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
  assert.deepEqual(read(await call(board, "look", { nodes: [id] })), { error: false, content: [`art ${id} "a slime": unfinished (Claude Opus 5.5 stopped before its answer). 0 assets, 0 errors.\nAssets: none.`] });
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
  const header = `art ${desk} "a desk": made without a prompt. 1 assets, 0 errors.\nAssets: sprite slime 2x2.`;
  assert.deepEqual(read(await call(board, "look", { nodes: [desk], region: [1, 0, 1, 2] })), {
    error: false,
    content: [header, "slime: 2x2, region x 1..1, y 0..1, shown at 32x, rulers in art pixels", "image/png iVBORw0KGgo"],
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
      `art ${desk} "a desk": made without a prompt. 1 assets, 0 errors.\nAssets: sprite slime 2x2.`,
      "slime: 2x2, shown at 16x, rulers in art pixels",
      "image/png iVBORw0KGgo",
      `art.js:\n   1\tuse("pico8")\n   2\tsprite("slime", "8b\\nb8")`,
      `style ${look} "Kairosoft": "16x16\\nblack outline"`,
    ],
  });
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
  assert.deepEqual(read(await call(board, "show", { nodes: [look], open: true })), { error: true, content: ["open takes a single art node. Leave open out to select styles or several nodes."] });
  assert.deepEqual(read(await call(board, "show", { nodes: [desk], open: true })), { error: false, content: [`Opened art ${desk} "a desk" for the user.`] });
  assert.deepEqual(board.store.getSnapshot().view, { mode: "focus", node: desk });
});

test("read_board gives the board as an outline: what the user sees, then each node under the one it was made from", async () => {
  const board = await setup(writeArt(SLIME), say("A chef."), "hang");
  await call(board, "write_style", { title: "Kairosoft", text: "16x16" });
  const look = lastStyle(board);
  await call(board, "prompt", { from: look, text: "a chef", wait_seconds: 5 });
  const desk = board.store.addArt({ title: "a desk", source: DESK });
  await until(() => board.node(desk)?.data.built !== null);
  const chef = nodeIds(board)[1];
  await call(board, "prompt", { from: chef, text: "taller", attached: [desk], wait_seconds: 0 });
  const kid = nodeIds(board)[3];
  assert.deepEqual(read(await call(board, "read_board", {})), {
    error: false,
    content: [[
      `Projects: "Untitled" p0 (open).`,
      `Board "Untitled": 4 nodes. Saved.`,
      `Selected: ${kid}.`,
      `style ${look} "Kairosoft": "16x16"`,
      `art ${chef} "a chef": done. 1 assets, 0 errors. Style ${look}.`,
      `  art ${kid} "taller": working. 1 assets, 0 errors. Uses ${desk}.`,
      `art ${desk} "a desk": made without a prompt. 1 assets, 0 errors.`,
    ].join("\n")],
  });
});
