import { test } from "node:test";
import assert from "node:assert/strict";
import type { UIMessageChunk } from "ai";
import type { StudioUIMessage } from "../../src/lib/agent/tools.ts";
import { EMPTY_BOARD, FIRST_PAGE_ID } from "../../src/lib/board/doc.ts";
import type { ArtNode, BoardDoc, NodeId } from "../../src/lib/board/doc.ts";
import { withStudioNotes } from "../../src/lib/agent/messages.ts";
import { artStatus, turnDigest } from "../../src/lib/board/status.ts";
import { diffBoards, parseBoard } from "../../src/lib/board/storage.ts";
import { thread } from "../../src/lib/board/thread.ts";
import { paletteCode } from "../../src/lib/agent/palette-note.ts";
import { paletteColorsSchema, renamed } from "../../src/lib/board/palette.ts";
import { CAT, say, setup, until, writeArt } from "./chat.ts";

const SLIME = `use("pico8")\nsprite("slime", "8b\\nb8")`;

function reloaded(doc: BoardDoc, id: NodeId): ArtNode {
  const writes = diffBoards({ doc: EMPTY_BOARD, viewports: {}, page: FIRST_PAGE_ID }, { doc, viewports: {}, page: FIRST_PAGE_ID });
  const node = parseBoard({ meta: writes?.meta, nodes: writes?.nodes ?? [], turns: writes?.turns ?? [], slots: writes?.slots ?? [] })?.nodes.find((n) => n.id === id);
  if (node?.kind !== "art") { throw new Error(`art node ${id} did not read back`); }
  return node;
}

const outline = (messages: ReadonlyArray<StudioUIMessage>) =>
  messages.map((m) => [m.role, m.parts.map((p) => (p.type === "text" ? `text:${p.text}` : p.type === "tool-write_art" ? `${p.type}:${p.state}` : p.type))]);

test("a whole turn: the prompt makes a node, Claude's tool paints it, the chat goes back for more, and the reply ends it", async () => {
  const { runs, store, requests, node } = await setup(writeArt(SLIME), say("A red slime."), say("Now blue."));
  const [id] = runs.prompt(null, { text: "draw a slime" });
  assert.equal(runs.getSnapshot().get(id)?.state.status, "working");
  assert.deepEqual(store.getSnapshot().view, { mode: "board", selected: [id] });

  await until(() => runs.getSnapshot().size === 0);
  const turn = [
    ["user", ["text:draw a slime"]],
    ["assistant", ["step-start", "tool-write_art:output-available", "step-start", "text:A red slime."]],
  ];
  assert.deepEqual(outline(node(id).data.turn), turn);
  assert.deepEqual([node(id).data.source, node(id).data.unseen, node(id).data.built, node(id).data.title], [SLIME, false, { assets: 1, errors: 0 }, "draw a slime"]);
  assert.deepEqual(outline(requests[1]), [turn[0], ["assistant", ["step-start", "tool-write_art:output-available"]]]);
  const [tool] = requests[1][1].parts.filter((p) => p.type === "tool-write_art");
  assert.match(tool.state === "output-available" ? tool.output.report : "", /^art\.js built in \d+ms: 1 assets, 0 errors\.\nchanged \(1\):\n {2}sprite slime 2x2$/);

  const [next] = runs.prompt(id, { text: "make it blue" });
  await until(() => runs.getSnapshot().size === 0);
  assert.deepEqual(outline(requests[2]), [...turn, ["user", ["text:make it blue"]]]);
  assert.deepEqual(outline(node(next).data.turn), [["user", ["text:make it blue"]], ["assistant", ["step-start", "text:Now blue."]]]);
  assert.deepEqual([node(next).data.source, store.getSnapshot().doc.edges.map((e) => [e.from.node, e.to.node])], [SLIME, [[id, next]]]);
});

test("a prompt from a node whose parent was deleted sends the whole conversation it was built on", async () => {
  const { runs, store, requests } = await setup(say("A slime."), say("Now blue."), say("Round."));
  const [slime] = runs.prompt(null, { text: "draw a slime" });
  await until(() => runs.getSnapshot().size === 0);
  const [blue] = runs.prompt(slime, { text: "make it blue" });
  await until(() => runs.getSnapshot().size === 0);
  store.remove([slime]);

  const [round] = runs.prompt(blue, { text: "make it round" });
  await until(() => runs.getSnapshot().size === 0);
  assert.deepEqual(outline(requests[2]), [
    ["user", ["text:draw a slime"]],
    ["assistant", ["step-start", "text:A slime."]],
    ["user", ["text:make it blue"]],
    ["assistant", ["step-start", "text:Now blue."]],
    ["user", ["text:make it round"]],
  ]);
  assert.deepEqual(store.getSnapshot().doc.edges.map((e) => [e.from.node, e.to.node]), [[blue, round]]);
});

test("a prompt from a style draws a new piece wired from it, and carries the style ahead of the text into every later version", async () => {
  const { runs, store, requests } = await setup(say("A chef."), say("Taller."), say("A knight."));
  const look = store.addStyle();
  store.dispatch({ type: "style/patch", id: look, patch: { title: "Kairosoft", text: "  16x16, black outline\n" } });
  const [piece] = runs.prompt(look, { text: "a chef" });
  await until(() => runs.getSnapshot().size === 0);
  const style = { type: "data-style", data: { title: "Kairosoft", text: "16x16, black outline" } };
  assert.deepEqual(requests[0].map((m) => [m.role, m.parts]), [["user", [style, { type: "text", text: "a chef" }]]]);
  const { doc, view } = store.getSnapshot();
  assert.deepEqual([doc.edges.map((e) => [e.from, e.to]), doc.nodes[piece].position, view], [
    [[{ node: look, port: "style" }, { node: piece, port: "style" }]],
    { x: 336, y: 0 },
    { mode: "board", selected: [piece] },
  ]);

  runs.prompt(piece, { text: "make him taller" });
  await until(() => runs.getSnapshot().size === 0);
  assert.deepEqual(requests[1][0].parts, [style, { type: "text", text: "a chef" }]);

  store.dispatch({ type: "style/patch", id: look, patch: { text: " \n" } });
  const [blank] = runs.prompt(look, { text: "a knight" });
  await until(() => runs.getSnapshot().size === 0);
  assert.deepEqual(requests[2].map((m) => [m.role, m.parts]), [["user", [{ type: "text", text: "a knight" }]]]);
  assert.deepEqual(store.getSnapshot().doc.edges.at(-1)?.from, { node: look, port: "style" });
  assert.deepEqual(store.getSnapshot().doc.edges.at(-1)?.to, { node: blank, port: "style" });
});

test("a prompt of several from a style draws a piece wired from it for each, every one carrying the style", async () => {
  const { runs, store, requests } = await setup(say("A chef."), say("A cook."));
  const look = store.addStyle();
  store.dispatch({ type: "style/patch", id: look, patch: { title: "Kairosoft", text: "16x16" } });
  const pieces = runs.prompt(look, { text: "a chef", variations: 2 });
  await until(() => runs.getSnapshot().size === 0);
  const style = { type: "data-style", data: { title: "Kairosoft", text: "16x16" } };
  assert.deepEqual(requests.map((r) => r.map((m) => [m.parts, m.metadata])), [1, 2].map((index) => [[[style, { type: "text", text: "a chef" }], { undecided: true, variation: { index, of: 2 } }]]));
  const { doc, view } = store.getSnapshot();
  assert.deepEqual([doc.edges.map((e) => [e.from, e.to]), pieces.map((p) => doc.nodes[p].position), view], [
    pieces.map((p) => [{ node: look, port: "style" }, { node: p, port: "style" }]),
    [{ x: 336, y: -180 }, { x: 336, y: 180 }],
    { mode: "board", selected: [look], reveal: pieces },
  ]);
});

test("a prompt with variations makes a node for each, and each runs on its own on the same model from the same thread", async () => {
  const { runs, store, requests, node } = await setup(say("A slime."), say("Round."), say("Tall."), say("Flat."));
  const [slime] = runs.prompt(null, { text: "draw a slime" });
  await until(() => runs.getSnapshot().size === 0);

  const takes = runs.prompt(slime, { text: "make it bigger", model: "z-ai/glm-5.3-flash", variations: 3 });
  assert.deepEqual([takes.length, runs.getSnapshot().size, store.getSnapshot().view], [3, 3, { mode: "board", selected: [slime], reveal: takes }]);
  await until(() => runs.getSnapshot().size === 0);
  const thread = [["user", ["text:draw a slime"]], ["assistant", ["step-start", "text:A slime."]]];
  assert.deepEqual(requests.slice(1).map(outline), [1, 2, 3].map(() => [...thread, ["user", ["text:make it bigger"]]]));
  assert.deepEqual(requests.slice(1).map((r) => r.at(-1)?.metadata), [1, 2, 3].map((index) => ({ model: "z-ai/glm-5.3-flash", variation: { index, of: 3 } })));
  assert.deepEqual(takes.map((t) => [node(t).data.title, outline(node(t).data.turn), node(t).data.turn[0].metadata]), [
    ["make it bigger", [["user", ["text:make it bigger"]], ["assistant", ["step-start", "text:Round."]]], { model: "z-ai/glm-5.3-flash", variation: { index: 1, of: 3 } }],
    ["make it bigger", [["user", ["text:make it bigger"]], ["assistant", ["step-start", "text:Tall."]]], { model: "z-ai/glm-5.3-flash", variation: { index: 2, of: 3 } }],
    ["make it bigger", [["user", ["text:make it bigger"]], ["assistant", ["step-start", "text:Flat."]]], { model: "z-ai/glm-5.3-flash", variation: { index: 3, of: 3 } }],
  ]);
  assert.deepEqual(store.getSnapshot().doc.edges.map((e) => [e.from.node, e.to.node]), takes.map((t) => [slime, t]));
});

const DESK = `sprite("desk", "44\\n44")`;

test("a prompt that brings in another node sends its art ahead of the text, and every node it makes is wired from it", async () => {
  const { runs, store, requests } = await setup(say("A room."), say("Desk on 2,3."), say("Desk by the wall."));
  const [room] = runs.prompt(null, { text: "draw a room" });
  await until(() => runs.getSnapshot().size === 0);
  const desk = store.addArt({ title: "a desk", source: DESK });

  const takes = runs.prompt(room, { text: "put the desk facing left on tile 2,3", attached: [desk], variations: 2 });
  await until(() => runs.getSnapshot().size === 0);
  const thread = [["user", ["text:draw a room"]], ["assistant", ["step-start", "text:A room."]]];
  assert.deepEqual(requests.slice(1).map(outline), [1, 2].map(() => [...thread, ["user", ["data-art", "text:put the desk facing left on tile 2,3"]]]));
  assert.deepEqual(requests.slice(1).map((r) => r.at(-1)?.parts), [1, 2].map(() => [
    { type: "data-art", data: { title: "a desk", source: DESK } },
    { type: "text", text: "put the desk facing left on tile 2,3" },
  ]));
  assert.deepEqual(store.getSnapshot().doc.edges.map((e) => [e.from, e.to]), takes.flatMap((t) => [
    [{ node: room, port: "art" }, { node: t, port: "base" }],
    [{ node: desk, port: "art" }, { node: t, port: "uses" }],
  ]));
});

test("a style brought in goes first and is wired; an empty piece brought in sends nothing but is wired; a long title is cut", async () => {
  const { runs, store, requests } = await setup(say("Furnished."));
  const room = store.addArt({ title: "room", source: DESK });
  const blank = store.addArt({ title: "Blank", source: "" });
  const rug = store.addArt({ title: "r".repeat(300), source: DESK });
  const look = store.addStyle();
  store.dispatch({ type: "style/patch", id: look, patch: { title: "Kairosoft", text: "16x16 " } });
  const [made] = runs.prompt(room, { text: "furnish it", attached: [blank, rug, look] });
  await until(() => runs.getSnapshot().size === 0);
  assert.deepEqual(requests[0].map((m) => m.parts), [[
    { type: "data-style", data: { title: "Kairosoft", text: "16x16" } },
    { type: "data-art", data: { title: "r".repeat(200), source: DESK } },
    { type: "text", text: "furnish it" },
  ]]);
  assert.deepEqual(store.getSnapshot().doc.edges.map((e) => [e.from.node, e.to]), [
    [room, { node: made, port: "base" }],
    [blank, { node: made, port: "uses" }],
    [rug, { node: made, port: "uses" }],
    [look, { node: made, port: "style" }],
  ]);
});

test("a prompt from a component makes new pieces whose first message carries its art and none of its conversation; unmarked, it builds on it again", async () => {
  const { runs, store, requests, node } = await setup(writeArt(SLIME), say("A hero."), say("A knight."), say("A squire."), say("A cape."));
  const [hero] = runs.prompt(null, { text: "draw a hero" });
  await until(() => runs.getSnapshot().size === 0);
  store.dispatch({ type: "art/patch", id: hero, patch: { unseen: true } });
  store.setComponent(hero, true);

  const pieces = runs.prompt(hero, { text: "a knight", attached: [store.addArt({ title: "a desk", source: DESK })], variations: 2 });
  await until(() => runs.getSnapshot().size === 0);
  const sent = [{ type: "data-component", data: { title: "draw a hero", source: SLIME } }, { type: "data-art", data: { title: "a desk", source: DESK } }, { type: "text", text: "a knight" }];
  assert.deepEqual(requests.slice(2).map((r) => r.map((m) => [m.role, m.parts, m.metadata])), [1, 2].map((index) => [["user", sent, { variation: { index, of: 2 } }]]));
  const { doc } = store.getSnapshot();
  assert.deepEqual(pieces.map((p) => [node(p).data.source, node(p).data.unseen, doc.edges.filter((e) => e.to.node === p && e.to.port !== "uses").map((e) => [e.from, e.to.port]), outline(thread(doc, p))]), [
    [SLIME, false, [[{ node: hero, port: "art" }, "component"]], [["user", ["data-component", "data-art", "text:a knight"]], ["assistant", ["step-start", "text:A knight."]]]],
    [SLIME, false, [[{ node: hero, port: "art" }, "component"]], [["user", ["data-component", "data-art", "text:a knight"]], ["assistant", ["step-start", "text:A squire."]]]],
  ]);

  store.setComponent(hero, false);
  const [caped] = runs.prompt(hero, { text: "give him a cape" });
  await until(() => runs.getSnapshot().size === 0);
  assert.deepEqual([outline(requests[4]), requests[4].at(-1)?.metadata], [[...outline(node(hero).data.turn), ["user", ["text:give him a cape"]]], { artChanged: true }]);
  assert.deepEqual(store.getSnapshot().doc.edges.filter((e) => e.to.node === caped).map((e) => [e.from, e.to.port]), [[{ node: hero, port: "art" }, "base"]]);
});

test("a request that fails leaves a failed run, and the node keeps the prompt", async () => {
  const { runs, node } = await setup(new Error(JSON.stringify({ error: "Claude is not configured. Add ANTHROPIC_API_KEY to .env.local." })));
  const [id] = runs.prompt(null, { text: "draw a slime" });
  await until(() => runs.getSnapshot().get(id)?.state.status === "failed");
  assert.deepEqual(runs.getSnapshot().get(id)?.state, { status: "failed", error: "Claude is not configured. Add ANTHROPIC_API_KEY to .env.local." });
  assert.deepEqual(outline(node(id).data.turn), [["user", ["text:draw a slime"]]]);
  runs.dismiss(id);
  assert.equal(runs.getSnapshot().size, 0);
  assert.notEqual(node(id), undefined);
});

test("retry continues a failed node in place: same node, its turn keeps the partial work, and the model is told how the run ended", async () => {
  const { runs, store, requests, node } = await setup(writeArt(SLIME), new Error(JSON.stringify({ error: "Overloaded." })), say("Done."));
  const [id] = runs.prompt(null, { text: "draw a slime", model: "openai/gpt-6-luna", effort: "max" });
  await until(() => runs.getSnapshot().get(id)?.state.status === "failed");
  runs.retry(id);
  await until(() => runs.getSnapshot().size === 0);
  const turn = [
    ["user", ["text:draw a slime"]],
    ["assistant", ["step-start", "tool-write_art:output-available"]],
    ["user", ["data-retry"]],
    ["assistant", ["step-start", "text:Done."]],
  ];
  assert.deepEqual(outline(node(id).data.turn), turn);
  assert.deepEqual(outline(requests[2]), turn.slice(0, 3));
  assert.deepEqual([requests[2][2].parts, requests[2][2].metadata], [[{ type: "data-retry", data: { after: "failed", error: "Overloaded." } }], { model: "openai/gpt-6-luna", effort: "max" }]);
  assert.deepEqual(withStudioNotes(requests[2]).at(-1)?.parts, [{
    type: "text",
    text: "[Studio note: Your previous attempt at this request ended on an error: Overloaded.\nThe user asked you to carry on. art.js may hold work from that attempt: " +
      "call read_art to see it as it is now, then carry on from where your work stopped instead of starting over.]",
  }]);
  const { doc } = store.getSnapshot();
  assert.deepEqual([Object.keys(doc.nodes), doc.edges, node(id).data.source, node(id).data.lastRun?.outcome, turnDigest(node(id).data.turn).prompt], [[id], [], SLIME, "done", "draw a slime"]);
});

test("retry after a restart continues a run left running, and a stopped one with the text it is given", async () => {
  const { runs, store, requests, node } = await setup(say("Back."), "hang", say("Smaller."));
  const cut = store.addArt({ title: "slime", source: SLIME });
  const asked: StudioUIMessage = { id: "u1", role: "user", metadata: { model: "openai/gpt-6-luna" }, parts: [{ type: "text", text: "draw a slime" }] };
  store.dispatch({ type: "art/patch", id: cut, patch: { turn: [asked], lastRun: { outcome: "running", started: 1 } } });
  runs.retry(cut);
  await until(() => runs.getSnapshot().size === 0);
  assert.deepEqual(requests[0].map((m) => [m.role, m.parts, m.metadata]), [
    ["user", asked.parts, asked.metadata],
    ["user", [{ type: "data-retry", data: { after: "interrupted" } }], { artChanged: true, model: "openai/gpt-6-luna" }],
  ]);
  assert.deepEqual([outline(node(cut).data.turn).length, node(cut).data.lastRun?.outcome], [3, "done"]);

  const [stopped] = runs.prompt(null, { text: "draw a cat" });
  await until(() => requests.length === 2);
  runs.stop(stopped);
  runs.retry(stopped, { text: "keep it small" });
  await until(() => runs.getSnapshot().size === 0);
  assert.deepEqual(requests[2].map((m) => [m.role, m.parts]), [
    ["user", [{ type: "text", text: "draw a cat" }]],
    ["user", [{ type: "data-retry", data: { after: "stopped" } }, { type: "text", text: "keep it small" }]],
  ]);
  assert.deepEqual(outline(node(stopped).data.turn), [["user", ["text:draw a cat"]], ["user", ["data-retry", "text:keep it small"]], ["assistant", ["step-start", "text:Smaller."]]]);
});

test("retry is refused while the node works, once its run is done, and on a node no prompt made", async () => {
  const { runs, store, requests } = await setup("hang", say("A slime."));
  const [working] = runs.prompt(null, { text: "draw a cat" });
  await until(() => requests.length === 1);
  assert.throws(() => runs.retry(working), { message: `node ${working} cannot be retried: it is still working` });
  runs.stop(working);
  const [done] = runs.prompt(null, { text: "draw a slime" });
  await until(() => runs.getSnapshot().size === 0);
  assert.throws(() => runs.retry(done), { message: `node ${done} cannot be retried: its run finished; prompt from it to change its art` });
  const hand = store.addArt({ title: "mine", source: SLIME });
  assert.throws(() => runs.retry(hand), { message: `node ${hand} cannot be retried: no prompt made it, so it has no run to retry` });
  assert.deepEqual([requests.length, Object.keys(store.getSnapshot().doc.nodes).length, runs.getSnapshot().size], [2, 3, 0]);
});

test("a run's outcome is written into its node: running from the moment it is sent, then done, with when it started and ended", async () => {
  const { runs, node } = await setup(writeArt(SLIME), say("A red slime."));
  const [id] = runs.prompt(null, { text: "draw a slime" });
  const running = node(id).data.lastRun;
  assert.equal(running?.outcome, "running");
  await until(() => runs.getSnapshot().size === 0);
  const done = node(id).data.lastRun;
  assert.deepEqual([done?.outcome, done?.started === running?.started, done?.outcome === "done" && done.ended >= done.started], ["done", true, true]);
});

test("a failed run is kept failed with its error, after it is dismissed, after a stop, and after a reload", async () => {
  const error = "This conversation has grown too large to send. Duplicate the node to start a fresh conversation from its art.";
  const { runs, store, node } = await setup(new Error(JSON.stringify({ error })));
  const [id] = runs.prompt(null, { text: "draw a slime" });
  await until(() => runs.getSnapshot().get(id)?.state.status === "failed");
  runs.stop(id);
  assert.deepEqual([node(id).data.lastRun?.outcome, artStatus(node(id).data, runs.getSnapshot().get(id)?.state)], ["failed", { kind: "failed", error }]);
  assert.deepEqual(artStatus(reloaded(store.getSnapshot().doc, id).data, undefined), { kind: "failed", error });
});

test("stop keeps the run as stopped; a page closed mid-run leaves it running, which reads as cut off after a reload", async () => {
  const { runs, store, requests } = await setup("hang", "hang");
  const [stopped] = runs.prompt(null, { text: "draw a slime" });
  const [cut] = runs.prompt(null, { text: "draw a cat" });
  await until(() => requests.length === 2);
  runs.stop(stopped);
  const { doc } = store.getSnapshot();
  assert.deepEqual([stopped, cut].map((n) => artStatus(reloaded(doc, n).data, undefined)), [{ kind: "stopped", model: "Claude Opus 5.5" }, { kind: "interrupted", model: "Claude Opus 5.5" }]);
  runs.stop(cut);
});

test("board undo never takes back how a run ended", async () => {
  const { runs, store, requests, node } = await setup("hang");
  const [id] = runs.prompt(null, { text: "draw a slime" });
  await until(() => requests.length === 1);
  const at = node(id).position;
  store.dispatch({ type: "node/move", id, position: { x: at.x + 50, y: at.y } });
  runs.stop(id);
  store.undo();
  assert.deepEqual([node(id).position, node(id).data.lastRun?.outcome], [at, "stopped"]);
});

test("stop ends the run mid-turn and keeps the node with what it has", async () => {
  const { runs, requests, node } = await setup("hang");
  const [id] = runs.prompt(null, { text: "draw a slime" });
  await until(() => requests.length === 1);
  runs.stop(id);
  assert.equal(runs.getSnapshot().size, 0);
  assert.deepEqual(outline(node(id).data.turn), [["user", ["text:draw a slime"]]]);
});

test("the prompt is in the node's turn as soon as it is sent, so a page closed before Claude's first step keeps it", async () => {
  const { runs, node } = await setup("hang");
  const [id] = runs.prompt(null, { text: "draw a slime" });
  assert.deepEqual(outline(node(id).data.turn), [["user", ["text:draw a slime"]]]);
});

test("a node Claude is still working on cannot be prompted from until its run ends", async () => {
  const { runs, store, requests } = await setup("hang", say("Bigger."));
  const [id] = runs.prompt(null, { text: "draw a slime" });
  await until(() => requests.length === 1);
  assert.throws(() => runs.prompt(id, { text: "make it bigger" }), { message: `node ${id} is still working` });
  assert.deepEqual([runs.getSnapshot().size, Object.keys(store.getSnapshot().doc.nodes)], [1, [id]]);
  runs.stop(id);
  const [next] = runs.prompt(id, { text: "make it bigger" });
  await until(() => runs.getSnapshot().size === 0);
  assert.deepEqual(store.getSnapshot().doc.edges.map((e) => [e.from.node, e.to.node]), [[id, next]]);
});

test("removing the node mid-turn drops its run", async () => {
  const { runs, store, requests, aborted, node } = await setup("hang");
  const [id] = runs.prompt(null, { text: "draw a slime" });
  await until(() => requests.length === 1);
  store.remove([id]);
  assert.equal(runs.getSnapshot().size, 0);
  await aborted;
  assert.deepEqual([node(id), runs.getSnapshot().size, requests.length], [undefined, 0, 1]);
});

test("undoing a prompt mid-turn ends its run; redo brings the node back with what the turn had done, and no run", async () => {
  const { runs, store, requests, aborted, node } = await setup(writeArt(SLIME), "hang");
  const [id] = runs.prompt(null, { text: "draw a slime" });
  await until(() => requests.length === 2);
  store.undo();
  assert.deepEqual([node(id), runs.getSnapshot().size], [undefined, 0]);
  await aborted;
  store.redo();
  assert.deepEqual([outline(node(id).data.turn), node(id).data.source, runs.getSnapshot().size, requests.length], [
    [["user", ["text:draw a slime"]], ["assistant", ["step-start", "tool-write_art:output-available"]]],
    SLIME,
    0,
    2,
  ]);
});

test("a prompt from a node whose art Claude has not seen says so, until Claude reads it", async () => {
  const readArt: Array<UIMessageChunk> = [
    { type: "start" },
    { type: "start-step" },
    { type: "tool-input-available", toolCallId: "call-1", toolName: "read_art", input: {} },
    { type: "finish-step" },
    { type: "finish", finishReason: "tool-calls" },
  ];
  const { runs, store, requests, node } = await setup(say("Blue it is."), readArt, say("Read it."), say("Fine."));
  const hand = store.addArt({ title: "mine", source: SLIME });
  const [unread] = runs.prompt(hand, { text: "make it blue" });
  await until(() => runs.getSnapshot().size === 0);
  assert.deepEqual(requests[0].map((m) => m.metadata), [{ artChanged: true }]);
  assert.deepEqual([node(unread).data.turn[0].metadata, node(unread).data.unseen], [{ artChanged: true }, true]);

  const [read] = runs.prompt(unread, { text: "read it first" });
  await until(() => runs.getSnapshot().size === 0);
  assert.deepEqual(requests[1].map((m) => m.metadata), [{ artChanged: true }, undefined, { artChanged: true }]);
  assert.equal(node(read).data.unseen, false);

  runs.prompt(read, { text: "again" });
  await until(() => runs.getSnapshot().size === 0);
  assert.deepEqual(requests[3].map((m) => m.metadata), [{ artChanged: true }, undefined, { artChanged: true }, undefined, undefined]);
});

test("a prompt's model and effort ride on its message through every step of the turn, next to the unseen-art flag", async () => {
  const { runs, store, requests, node } = await setup(writeArt(SLIME), say("A slime."), say("Fine."));
  const [id] = runs.prompt(null, { text: "think hard", model: "openai/gpt-6-luna", effort: "max" });
  await until(() => runs.getSnapshot().size === 0);
  const sent = { undecided: true, model: "openai/gpt-6-luna", effort: "max" };
  assert.deepEqual(requests.map((request) => request.map((m) => m.metadata)), [[sent], [sent, undefined]]);
  assert.deepEqual(node(id).data.turn[0].metadata, sent);

  const hand = store.addArt({ title: "mine", source: SLIME });
  runs.prompt(hand, { text: "a quick look", effort: "low" });
  await until(() => runs.getSnapshot().size === 0);
  assert.deepEqual(requests[2].map((m) => m.metadata), [{ artChanged: true, effort: "low" }]);
});

test("reference images go after the prompt's text; a prompt of images alone is named for them", async () => {
  const { runs, requests, node } = await setup(say("A cat."), say("Another cat."));
  const [id] = runs.prompt(null, { text: "draw this", references: [CAT] });
  await until(() => runs.getSnapshot().size === 0);
  assert.deepEqual(requests[0].map((m) => [m.role, m.parts]), [["user", [{ type: "data-reference", data: CAT }, { type: "text", text: "draw this" }]]]);
  assert.deepEqual(node(id).data.turn[0].parts, [{ type: "data-reference", data: CAT }, { type: "text", text: "draw this" }]);

  const [bare] = runs.prompt(id, { text: "", references: [CAT] });
  await until(() => runs.getSnapshot().size === 0);
  assert.deepEqual(requests[1].at(-1)?.parts, [{ type: "data-reference", data: CAT }]);
  assert.equal(node(bare).data.title, "From a reference");
});

test("Claude's fetch_image call goes through the board's fetcher, and the image goes back to Claude", async () => {
  const fetchCat: Array<UIMessageChunk> = [
    { type: "start" },
    { type: "start-step" },
    { type: "tool-input-available", toolCallId: "call-1", toolName: "fetch_image", input: { url: "https://example.com/cat" } },
    { type: "finish-step" },
    { type: "finish", finishReason: "tool-calls" },
  ];
  const { runs, requests, fetched } = await setup(fetchCat, say("Got it."));
  runs.prompt(null, { text: "draw the cat at https://example.com/cat" });
  await until(() => runs.getSnapshot().size === 0);
  assert.deepEqual(fetched, ["https://example.com/cat"]);
  const [call] = requests[1][1].parts.filter((p) => p.type === "tool-fetch_image");
  assert.deepEqual(call.state === "output-available" && call.output, CAT);
});

test("Claude's trace_reference call reads the image the prompt brought, and its art becomes the node's", async () => {
  const traceCat: Array<UIMessageChunk> = [
    { type: "start" },
    { type: "start-step" },
    { type: "tool-input-available", toolCallId: "call-1", toolName: "trace_reference", input: { image: CAT.source, name: "cat" } },
    { type: "finish-step" },
    { type: "finish", finishReason: "tool-calls" },
  ];
  const { runs, requests, node } = await setup(traceCat, say("Traced."));
  const [id] = runs.prompt(null, { text: "draw this cat", references: [CAT] });
  await until(() => runs.getSnapshot().size === 0);
  const [call] = requests[1][1].parts.filter((p) => p.type === "tool-trace_reference");
  assert.match(call.state === "output-available" ? call.output.report : "", /^Traced https:\/\/example\.com\/cat\.png into sprite 'cat': 1x1 art pixels in 1 colors, read from pixel art enlarged 8x\./);
  assert.deepEqual([node(id).data.source, node(id).data.built], [`// Traced from https://example.com/cat.png.\npal({ a: "#e2585e" })\nsprite("cat", \`\n  a\n\`)\n`, { assets: 1, errors: 0 }]);
});

const ROAD = paletteColorsSchema.parse([{ key: "0", hex: "#1b1630", name: "outline" }, { key: "1", hex: "#8ccf63", name: "" }]);
const DUSK = paletteColorsSchema.parse([{ key: "0", hex: "#2a1d3b", name: "" }]);

const lastSent = (request: ReadonlyArray<StudioUIMessage> | undefined) => request?.at(-1)?.parts.map((p) => (p.type === "data-palette" ? [p.type, p.data] : p.type === "text" ? `text:${p.text}` : p.type));
const paletteInto = (doc: BoardDoc, id: NodeId) => doc.edges.filter((e) => e.to.node === id && e.to.port === "palette").map((e) => e.from.node);

test("a new piece from a palette starts as the palette's code, is linked to it, and its model is told the palette once", async () => {
  const { runs, store, requests, node } = await setup(say("A lamp."), say("Brighter."));
  const road = store.addPalette({ title: "Road", colors: ROAD });
  const [lamp] = runs.prompt(road, { text: "a lamp" });
  await until(() => runs.getSnapshot().size === 0);
  assert.deepEqual(lastSent(requests[0]), [["data-palette", { title: "Road", colors: [...ROAD], seeded: true }], "text:a lamp"]);
  assert.deepEqual([node(lamp).data.source, paletteInto(store.getSnapshot().doc, lamp)], [paletteCode(ROAD), [road]]);

  const [brighter] = runs.prompt(lamp, { text: "brighter" });
  await until(() => runs.getSnapshot().size === 0);
  assert.deepEqual(lastSent(requests[1]), ["text:brighter"]);
  assert.deepEqual([node(brighter).data.source, paletteInto(store.getSnapshot().doc, brighter)], [paletteCode(ROAD), [road]]);
});

test("art linked without a prompt has its model told the palette at its next prompt, and told again only after the palette changes", async () => {
  const { runs, store, requests } = await setup(say("Linked."), say("Same."), say("Changed."));
  const post = store.addArt({ title: "post", source: SLIME });
  const road = store.addPalette({ title: "Road", colors: ROAD });
  store.linkPalette([post], road);
  const [linked] = runs.prompt(post, { text: "a lamp on top" });
  await until(() => runs.getSnapshot().size === 0);
  assert.deepEqual(lastSent(requests[0]), [["data-palette", { title: "Road", colors: [...ROAD], seeded: false }], "text:a lamp on top"]);

  const [same] = runs.prompt(linked, { text: "taller" });
  await until(() => runs.getSnapshot().size === 0);
  assert.deepEqual(lastSent(requests[1]), ["text:taller"]);

  store.dispatch({ type: "palette/patch", id: road, patch: { title: "Road at night", colors: renamed(ROAD, "1", "leaf") } });
  runs.prompt(same, { text: "wider" });
  await until(() => runs.getSnapshot().size === 0);
  assert.deepEqual(lastSent(requests[2]), [["data-palette", { title: "Road at night", colors: [ROAD[0], { ...ROAD[1], name: "leaf" }], seeded: false }], "text:wider"]);
});

test("a palette brought into a prompt from linked art takes the place of its link and is told", async () => {
  const { runs, store, requests } = await setup(say("Dusk."));
  const post = store.addArt({ title: "post", source: SLIME });
  const road = store.addPalette({ title: "Road", colors: ROAD, link: [post] });
  const dusk = store.addPalette({ title: "Dusk", colors: DUSK });
  const [night] = runs.prompt(post, { text: "at dusk", attached: [dusk] });
  await until(() => runs.getSnapshot().size === 0);
  assert.deepEqual(lastSent(requests[0]), [["data-palette", { title: "Dusk", colors: [...DUSK], seeded: false }], "text:at dusk"]);
  assert.deepEqual([paletteInto(store.getSnapshot().doc, night), paletteInto(store.getSnapshot().doc, post)], [[dusk], [road]]);
});

test("a component's new piece starts as the component's art, not the palette's code, and its model is told the palette", async () => {
  const { runs, store, requests, node } = await setup(say("A knight."));
  const hero = store.addArt({ title: "hero", source: SLIME });
  store.setComponent(hero, true);
  const road = store.addPalette({ title: "Road", colors: ROAD, link: [hero] });
  const [knight] = runs.prompt(hero, { text: "a knight" });
  await until(() => runs.getSnapshot().size === 0);
  assert.deepEqual(lastSent(requests[0]), [["data-palette", { title: "Road", colors: [...ROAD], seeded: false }], "data-component", "text:a knight"]);
  assert.deepEqual([node(knight).data.source, paletteInto(store.getSnapshot().doc, knight)], [SLIME, [road]]);
});

test("a palette with no colors links the new piece but starts and tells nothing", async () => {
  const { runs, store, requests, node } = await setup(say("A lamp."));
  const empty = store.addPalette();
  const [lamp] = runs.prompt(empty, { text: "a lamp" });
  await until(() => runs.getSnapshot().size === 0);
  assert.deepEqual([lastSent(requests[0]), node(lamp).data.source, paletteInto(store.getSnapshot().doc, lamp)], [["text:a lamp"], "", [empty]]);
});
