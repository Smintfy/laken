import { test } from "node:test";
import assert from "node:assert/strict";
import type { ChatTransport, UIMessageChunk } from "ai";
import type { ReferenceImage, StudioUIMessage } from "../../src/lib/agent/tools.ts";
import { createBoard } from "../../src/lib/board/board.ts";
import type { NodeId } from "../../src/lib/board/doc.ts";
import { inProcessClient } from "../engine/support/in-process.ts";

const SLIME = `use("pico8")\nsprite("slime", "8b\\nb8")`;
const pause = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms); });
const until = async (done: () => boolean) => { for (let i = 0; !done(); i++) { if (i > 500) { throw new Error("timed out"); } await pause(2); } };

/** One answer of the chat route: the chunks of a stream, a request that fails, or a stream that never ends. */
type Reply = Array<UIMessageChunk> | Error | "hang";

const writeArt = (source: string): Array<UIMessageChunk> => [
  { type: "start" },
  { type: "start-step" },
  { type: "tool-input-available", toolCallId: "call-1", toolName: "write_art", input: { source, view: ["slime"] } },
  { type: "finish-step" },
  { type: "finish", finishReason: "tool-calls" },
];

const say = (text: string): Array<UIMessageChunk> => [
  { type: "start" },
  { type: "start-step" },
  { type: "text-start", id: "t" },
  { type: "text-delta", id: "t", delta: text },
  { type: "text-end", id: "t" },
  { type: "finish-step" },
  { type: "finish", finishReason: "stop" },
];

/** A chat route that answers each request with the next reply. It keeps the messages each request carried; `aborted` resolves when a reply that hangs is cancelled. */
function scripted(...replies: Array<Reply>) {
  const requests: Array<Array<StudioUIMessage>> = [];
  const aborted = Promise.withResolvers<void>();
  const transport: ChatTransport<StudioUIMessage> = {
    sendMessages: async ({ messages, abortSignal }) => {
      requests.push(structuredClone(messages));
      const reply = replies.shift() ?? new Error("no more replies");
      if (reply instanceof Error) { throw reply; }
      return new ReadableStream<UIMessageChunk>({
        start(controller) {
          if (reply === "hang") {
            abortSignal?.addEventListener("abort", () => {
              controller.error(new DOMException("aborted", "AbortError"));
              aborted.resolve();
            });
            return;
          }
          for (const chunk of reply) { controller.enqueue(chunk); }
          controller.close();
        },
      });
    },
    reconnectToStream: async () => null,
  };
  return { transport, requests, aborted: aborted.promise };
}

/** What the board reads as the pixels of any reference: one red art pixel on gray, enlarged 8 times. */
const TRACED = { w: 24, h: 24, data: Uint8ClampedArray.from({ length: 24 * 24 * 4 }, (_, i) => { const x = (i >> 2) % 24, y = (i >> 2) / 24; return i % 4 === 3 ? 255 : x >= 8 && x < 16 && y >= 8 && y < 16 ? [226, 88, 94][i % 4] : 100; }) };

const CAT: ReferenceImage = { source: "https://example.com/cat.png", w: 32, h: 32, scale: 24, mediaType: "image/png", data: "iVBORw0KGgo=" };

async function setup(...replies: Array<Reply>) {
  const { transport, requests, aborted } = scripted(...replies);
  const fetched: Array<string> = [];
  const fetchImage = async (url: string) => {
    fetched.push(url);
    return CAT;
  };
  const board = createBoard({ storage: { load: async () => null, write: async () => {} }, client: inProcessClient().client, transport, images: { fetch: fetchImage, pixels: async () => TRACED }, lingerMs: 0 });
  await until(() => board.store.getSnapshot().ready);
  /** The art node `id` as the board holds it now; undefined once removed. */
  const node = (id: NodeId) => {
    const found = board.store.getSnapshot().doc.nodes[id];
    if (found?.kind === "style") { throw new Error(`node ${id} is a style node`); }
    return found;
  };
  return { ...board, requests, aborted, node, fetched };
}

/** Each message as its role and part types, with the text of its text parts. */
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

  // The next prompt from that node carries its whole thread, and makes a child of it.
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
  assert.deepEqual(requests.map((r) => r.map((m) => [m.parts, m.metadata])), [1, 2].map((index) => [[[style, { type: "text", text: "a chef" }], { variation: { index, of: 2 } }]]));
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

test("stop ends the run mid-turn and keeps the node with what it has", async () => {
  const { runs, requests, node } = await setup("hang");
  const [id] = runs.prompt(null, { text: "draw a slime" });
  await until(() => requests.length === 1);
  runs.stop(id);
  assert.equal(runs.getSnapshot().size, 0);
  assert.deepEqual(outline(node(id).data.turn), [["user", ["text:draw a slime"]]]);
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
  const sent = { model: "openai/gpt-6-luna", effort: "max" };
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
