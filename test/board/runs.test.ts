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
  const id = runs.prompt("draw a slime", null);
  assert.equal(runs.getSnapshot().get(id)?.state.status, "working");
  assert.deepEqual(store.getSnapshot().view, { mode: "board", selected: id });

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
  const next = runs.prompt("make it blue", id);
  await until(() => runs.getSnapshot().size === 0);
  assert.deepEqual(outline(requests[2]), [...turn, ["user", ["text:make it blue"]]]);
  assert.deepEqual(outline(node(next).data.turn), [["user", ["text:make it blue"]], ["assistant", ["step-start", "text:Now blue."]]]);
  assert.deepEqual([node(next).data.source, store.getSnapshot().doc.edges.map((e) => [e.from.node, e.to.node])], [SLIME, [[id, next]]]);
});

test("a prompt from a style draws a new piece wired from it, and carries the style ahead of the text into every later version", async () => {
  const { runs, store, requests } = await setup(say("A chef."), say("Taller."), say("A knight."));
  const look = store.addStyle();
  store.dispatch({ type: "style/patch", id: look, patch: { title: "Kairosoft", text: "  16x16, black outline\n" } });
  const piece = runs.prompt("a chef", look);
  await until(() => runs.getSnapshot().size === 0);
  const style = { type: "data-style", data: { title: "Kairosoft", text: "16x16, black outline" } };
  assert.deepEqual(requests[0].map((m) => [m.role, m.parts]), [["user", [style, { type: "text", text: "a chef" }]]]);
  const { doc, view } = store.getSnapshot();
  assert.deepEqual([doc.edges.map((e) => [e.from, e.to]), doc.nodes[piece].position, view], [
    [[{ node: look, port: "style" }, { node: piece, port: "style" }]],
    { x: 304, y: 0 },
    { mode: "board", selected: piece },
  ]);

  runs.prompt("make him taller", piece);
  await until(() => runs.getSnapshot().size === 0);
  assert.deepEqual(requests[1][0].parts, [style, { type: "text", text: "a chef" }]);

  store.dispatch({ type: "style/patch", id: look, patch: { text: " \n" } });
  const blank = runs.prompt("a knight", look);
  await until(() => runs.getSnapshot().size === 0);
  assert.deepEqual(requests[2].map((m) => [m.role, m.parts]), [["user", [{ type: "text", text: "a knight" }]]]);
  assert.deepEqual(store.getSnapshot().doc.edges.at(-1)?.from, { node: look, port: "style" });
  assert.deepEqual(store.getSnapshot().doc.edges.at(-1)?.to, { node: blank, port: "style" });
});

test("a request that fails leaves a failed run, and the node keeps the prompt", async () => {
  const { runs, node } = await setup(new Error(JSON.stringify({ error: "Claude is not configured. Add ANTHROPIC_API_KEY to .env.local." })));
  const id = runs.prompt("draw a slime", null);
  await until(() => runs.getSnapshot().get(id)?.state.status === "failed");
  assert.deepEqual(runs.getSnapshot().get(id)?.state, { status: "failed", error: "Claude is not configured. Add ANTHROPIC_API_KEY to .env.local." });
  assert.deepEqual(outline(node(id).data.turn), [["user", ["text:draw a slime"]]]);
  runs.dismiss(id);
  assert.equal(runs.getSnapshot().size, 0);
  assert.notEqual(node(id), undefined);
});

test("stop ends the run mid-turn and keeps the node with what it has", async () => {
  const { runs, requests, node } = await setup("hang");
  const id = runs.prompt("draw a slime", null);
  await until(() => requests.length === 1);
  runs.stop(id);
  assert.equal(runs.getSnapshot().size, 0);
  assert.deepEqual(outline(node(id).data.turn), [["user", ["text:draw a slime"]]]);
});

test("removing the node mid-turn drops its run", async () => {
  const { runs, store, requests, aborted, node } = await setup("hang");
  const id = runs.prompt("draw a slime", null);
  await until(() => requests.length === 1);
  store.remove(id);
  assert.equal(runs.getSnapshot().size, 0);
  await aborted;
  assert.deepEqual([node(id), runs.getSnapshot().size, requests.length], [undefined, 0, 1]);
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
  const unread = runs.prompt("make it blue", hand);
  await until(() => runs.getSnapshot().size === 0);
  assert.deepEqual(requests[0].map((m) => m.metadata), [{ artChanged: true }]);
  assert.deepEqual([node(unread).data.turn[0].metadata, node(unread).data.unseen], [{ artChanged: true }, true]);

  const read = runs.prompt("read it first", unread);
  await until(() => runs.getSnapshot().size === 0);
  assert.deepEqual(requests[1].map((m) => m.metadata), [{ artChanged: true }, undefined, { artChanged: true }]);
  assert.equal(node(read).data.unseen, false);

  runs.prompt("again", read);
  await until(() => runs.getSnapshot().size === 0);
  assert.deepEqual(requests[3].map((m) => m.metadata), [{ artChanged: true }, undefined, { artChanged: true }, undefined, undefined]);
});

test("a prompt's effort rides on its message through every step of the turn, next to the unseen-art flag", async () => {
  const { runs, store, requests, node } = await setup(writeArt(SLIME), say("A slime."), say("Fine."));
  const id = runs.prompt("think hard", null, [], "max");
  await until(() => runs.getSnapshot().size === 0);
  assert.deepEqual(requests.map((request) => request.map((m) => m.metadata)), [[{ effort: "max" }], [{ effort: "max" }, undefined]]);
  assert.deepEqual(node(id).data.turn[0].metadata, { effort: "max" });

  const hand = store.addArt({ title: "mine", source: SLIME });
  runs.prompt("a quick look", hand, [], "low");
  await until(() => runs.getSnapshot().size === 0);
  assert.deepEqual(requests[2].map((m) => m.metadata), [{ artChanged: true, effort: "low" }]);
});

test("reference images go after the prompt's text; a prompt of images alone is named for them", async () => {
  const { runs, requests, node } = await setup(say("A cat."), say("Another cat."));
  const id = runs.prompt("draw this", null, [CAT]);
  await until(() => runs.getSnapshot().size === 0);
  assert.deepEqual(requests[0].map((m) => [m.role, m.parts]), [["user", [{ type: "data-reference", data: CAT }, { type: "text", text: "draw this" }]]]);
  assert.deepEqual(node(id).data.turn[0].parts, [{ type: "data-reference", data: CAT }, { type: "text", text: "draw this" }]);

  const bare = runs.prompt("", id, [CAT]);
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
  runs.prompt("draw the cat at https://example.com/cat", null);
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
  const id = runs.prompt("draw this cat", null, [CAT]);
  await until(() => runs.getSnapshot().size === 0);
  const [call] = requests[1][1].parts.filter((p) => p.type === "tool-trace_reference");
  assert.match(call.state === "output-available" ? call.output.report : "", /^Traced https:\/\/example\.com\/cat\.png into sprite 'cat': 1x1 art pixels in 1 colors, read from pixel art enlarged 8x\./);
  assert.deepEqual([node(id).data.source, node(id).data.built], [`// Traced from https://example.com/cat.png.\npal({ a: "#e2585e" })\nsprite("cat", \`\n  a\n\`)\n`, { assets: 1, errors: 0 }]);
});
