import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { McpHttpHandler } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { Board } from "../../src/lib/board/board.ts";
import { revOf } from "../../src/lib/board/revision.ts";
import { steerResultSchema, toTabSchema } from "../../src/lib/steer/contract.ts";
import type { SteerResult, TabResult } from "../../src/lib/steer/contract.ts";
import { createHub } from "../../src/lib/steer/hub.ts";
import type { Hub } from "../../src/lib/steer/hub.ts";
import { refuseUnlessLocal, refuseUnlessTab, serveAnswer } from "../../src/lib/steer/local.ts";
import { steerMcpHandler } from "../../src/lib/steer/mcp.ts";
import { answerUrls, createTabAgent } from "../../src/lib/steer/tab.ts";
import { say, setup, writeArt } from "../board/chat.ts";
import { deskOf } from "./desk.ts";
import { sseData } from "./sse.ts";

const SLIME = `use("pico8")\nsprite("slime", "8b\\nb8")`;

/** The envelope a client of protocol revision 2026-07-28 puts on every request. */
const MODERN = { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientCapabilities": {} };

/** One JSON-RPC request to the endpoint, as a 2025 client sends it or, with `modern`, a 2026-07-28 one. Resolves with its result, parsed by `result`. */
async function rpc<S extends z.ZodType>(handler: McpHttpHandler, request: { method: string; params: { name?: string; arguments?: object }; result: S; modern?: boolean }): Promise<z.output<S>> {
  const { method, params, result, modern = false } = request;
  const headers = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    ...(modern && { "mcp-protocol-version": "2026-07-28", "mcp-method": method, ...(params.name !== undefined && { "mcp-name": params.name }) }),
  };
  const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: modern ? { ...params, _meta: MODERN } : params });
  const response = await handler.fetch(new Request("http://localhost:3001/api/mcp", { method: "POST", headers, body }));
  assert.equal(response.headers.get("content-type"), "text/event-stream");
  if (!response.body) { throw new Error("the response has no body"); }
  const { value } = await sseData(response.body).next();
  return result.parse(z.object({ result: z.unknown() }).parse(JSON.parse(value ?? "null")).result);
}

/** One tools/call, as `rpc` sends it. */
const callTool = (handler: McpHttpHandler, name: string, args: object, modern = false) =>
  rpc(handler, { method: "tools/call", params: { name, arguments: args }, result: steerResultSchema, modern });

const at = (path: string, headers: Record<string, string>) => new Request(`http://localhost:3001${path}`, { headers });

/** A tool result as the agent reads it: each text block, each image as its type and the start of its data. */
const read = ({ content, isError = false }: SteerResult) => {
  return { error: isError, content: content.map((c) => (c.type === "text" ? c.text : `${c.mimeType} ${c.data.slice(0, 11)}`)) };
};

test("the endpoint lists the twenty-one tools with no tab open, and a call to the tab then says to open Laken", async () => {
  const handler = steerMcpHandler(createHub({ tabWaitMs: 20 }));
  const listed = z.object({ tools: z.array(z.object({ name: z.string(), annotations: z.object({}).loose() })) });
  const { tools } = await rpc(handler, { method: "tools/list", params: {}, result: listed });
  assert.deepEqual(tools.map((t) => t.name), [
    "read_board", "open_project", "prompt", "look", "compare", "validate", "write_style", "duplicate", "remove", "show", "add_page",
    "move_to_page", "draw",
    "history", "export", "read_slots", "add_slots", "fill_slot", "clear_slots", "export_slots", "draw_guide",
  ]);
  assert.deepEqual(tools.find((t) => t.name === "remove")?.annotations, { readOnlyHint: false, destructiveHint: true });
  assert.deepEqual(tools.find((t) => t.name === "clear_slots")?.annotations, { readOnlyHint: false, destructiveHint: true });
  assert.deepEqual(tools.find((t) => t.name === "read_slots")?.annotations, { readOnlyHint: true });
  assert.deepEqual(tools.find((t) => t.name === "draw_guide")?.annotations, { readOnlyHint: true });
  assert.deepEqual(read(await callTool(handler, "read_board", {})), {
    error: true,
    content: ["Laken is not open. Open http://localhost:3001 in a browser and call this again."],
  });
});

test("the endpoint answers draw_guide itself with no tab open: a preface for drawing by hand, then the DSL docs", async () => {
  const handler = steerMcpHandler(createHub({ tabWaitMs: 20 }));
  const { error, content } = read(await callTool(handler, "draw_guide", {}));
  assert.deepEqual([error, content.length], [false, 1]);
  const [guide] = content;
  assert.ok(guide.startsWith("# Drawing in Laken by hand\n\nEach art node holds one file, art.js"));
  assert.deepEqual([guide.indexOf("\n# DSL reference\n") > 0, guide.indexOf("\n# Lighting\n") > guide.indexOf("\n# DSL reference\n")], [true, true]);
});

test("a prompt and a look go through the endpoint to the tab's board and come back as the agent reads them", async () => {
  const board = await setup(writeArt(SLIME), say("A red slime."));
  const hub = createHub({ tabWaitMs: 1000 });
  const handler = steerMcpHandler(hub);
  const closed = new AbortController();
  steeringTab(hub, board, closed.signal);

  const prompted = read(await callTool(handler, "prompt", { from: null, text: "a slime", wait_seconds: 5 }));
  const [id] = Object.values(board.store.getSnapshot().doc.nodes).map((n) => n.id);
  assert.deepEqual(prompted, { error: false, content: [`Made 1 node with Claude Opus 5.5: ${id}.`, `art ${id} "a slime": done. 1 assets, 0 errors.\nrev ${revOf(SLIME)}\nClaude Opus 5.5: A red slime.\nAssets: sprite slime 2x2.`, "slime: 2x2; shown at 16x, rulers in art pixels", "image/png iVBORw0KGgo"] });

  const looked = read(await callTool(handler, "look", { nodes: [id], source: true }, true));
  assert.deepEqual(looked.content.at(-1), `art.js:\n   1\tuse("pico8")\n   2\tsprite("slime", "8b\\nb8")`);
  closed.abort();
});

test("only this machine may use the endpoint, and only a page of this server may be the tab", async () => {
  assert.equal(refuseUnlessLocal(at("/api/mcp", { host: "localhost:3001" })), null);
  assert.equal(refuseUnlessLocal(at("/api/mcp", { host: "localhost:3001", origin: "http://localhost:3001" })), null);
  assert.equal(refuseUnlessLocal(at("/api/mcp", { host: "evil.test" }))?.status, 403);
  const elsewhere = refuseUnlessLocal(at("/api/mcp", { host: "localhost:3001", origin: "http://localhost:5173" }));
  assert.deepEqual([elsewhere?.status, await elsewhere?.json()], [403, { jsonrpc: "2.0", error: { code: -32_000, message: "Requests from http://localhost:5173 may not steer Laken." }, id: null }]);
  assert.equal(refuseUnlessTab(at("/api/steer", { host: "localhost:3001", "sec-fetch-site": "same-origin" })), null);
  assert.equal(refuseUnlessTab(at("/api/steer", { host: "localhost:3001", "sec-fetch-site": "same-site" }))?.status, 403);
  assert.equal(refuseUnlessTab(at("/api/steer", { host: "localhost:3001" }))?.status, 403);
});

/** What the answer endpoint makes of a request with `headers`: its status and the origin it lets read it. */
async function answer(headers: Record<string, string>) {
  const response = await serveAnswer(at("/api/steer", headers), () => new Response(null, { status: 204 }));
  return [response.status, response.headers.get("access-control-allow-origin")];
}

test("the tab's answers come from a Laken page of this server under either loopback name, and carry CORS for it", async () => {
  assert.deepEqual(await answer({ host: "127.0.0.1:3001", origin: "http://localhost:3001" }), [204, "http://localhost:3001"]);
  assert.deepEqual(await answer({ host: "localhost:3001", origin: "http://127.0.0.1:3001" }), [204, "http://127.0.0.1:3001"]);
  assert.deepEqual(await answer({ host: "[::1]:3001", origin: "http://[::1]:3001" }), [204, "http://[::1]:3001"]);
  for (const origin of ["http://[::1]:3001", "http://localhost:5173", "https://localhost:3001", "null", "https://evil.test"]) {
    assert.deepEqual(await answer({ host: "localhost:3001", origin }), [403, null], origin);
  }
  assert.deepEqual(await answer({ host: "localhost:3001" }), [403, null]);
  assert.deepEqual(await answer({ host: "evil.test", origin: "http://localhost:3001" }), [403, null]);
});

test("a page posts its answers under its server's other loopback name, where chats hold none of the browser's connections, then under its own", () => {
  assert.deepEqual(answerUrls(new URL("http://localhost:3001/")), ["http://127.0.0.1:3001/api/steer", "http://localhost:3001/api/steer"]);
  assert.deepEqual(answerUrls(new URL("http://127.0.0.1:3001/?board=1")), ["http://localhost:3001/api/steer", "http://127.0.0.1:3001/api/steer"]);
  assert.deepEqual(answerUrls(new URL("http://[::1]:3001/")), ["http://[::1]:3001/api/steer"]);
});

/** The tab on `hub`'s stream as the board runs it, until `closed` aborts. */
function steeringTab(hub: Hub, board: Board, closed: AbortSignal): void {
  const stream = hub.connect(new Request("http://localhost:3001/api/steer", { signal: closed }));
  if (!stream.body) { throw new Error("the stream has no body"); }
  const agent = createTabAgent(deskOf([board]), async (message) => { hub.receive(JSON.stringify(message)); });
  const frames = sseData(stream.body);
  void (async () => { for await (const data of frames) { void agent(data); } })();
}

/** A tab that answers every call with `result`, whatever it asks. */
function fakeTab(hub: Hub, result: TabResult, closed: AbortSignal): void {
  const stream = hub.connect(new Request("http://localhost:3001/api/steer", { signal: closed }));
  if (!stream.body) { throw new Error("the stream has no body"); }
  const frames = sseData(stream.body);
  void (async () => { for await (const data of frames) { hub.receive(JSON.stringify({ id: toTabSchema.parse(JSON.parse(data)).id, result })); } })();
}

/** A fresh export folder for one test, as its real path, removed after. */
function exportFolder(t: { after: (fn: () => void) => void }): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "laken-export-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** A tools/call whose whole result comes back, so a field the agent must not get would show. */
const callRaw = (handler: McpHttpHandler, name: string, args: object) =>
  rpc(handler, { method: "tools/call", params: { name, arguments: args }, result: z.record(z.string(), z.unknown()) });

test("export with no export folder set refuses at once, before it reaches the tab", async () => {
  const handler = steerMcpHandler(createHub({ tabWaitMs: 20 }));
  assert.deepEqual(read(await callTool(handler, "export", { node: "slime" })), {
    error: true,
    content: ["Nothing was exported: no export folder is set. Set LAKEN_EXPORT_DIR in .env.local to the absolute path of the game's folder, then restart Laken."],
  });
});

test("export writes the files the tab built into the export folder and names them, and the agent never gets the files themselves", async (t) => {
  const board = await setup();
  const id = board.store.addArt({ title: "a slime", source: `${SLIME}\nanim("blink", { w: 1, h: 1, frames: 2 }, (c) => c.px(0, 0, c.frame ? "8" : "7"))` });
  const root = exportFolder(t);
  const hub = createHub({ tabWaitMs: 1000 });
  const handler = steerMcpHandler(hub, { exportDir: root });
  const closed = new AbortController();
  steeringTab(hub, board, closed.signal);

  const result = await callRaw(handler, "export", { node: id, dir: "assets/" });
  const paths = ["slime.png", "blink.png", "blink.json", "blink.lua"].map((name) => join(root, "assets", name));
  assert.deepEqual(result, {
    content: [
      { type: "text", text: "sprite slime 2x2\nanim blink 1x1 (2 frames, 250ms)" },
      { type: "text", text: `Wrote 4 files: ${paths.join(", ")}.` },
    ],
  });
  assert.deepEqual(readdirSync(join(root, "assets")).sort(), ["blink.json", "blink.lua", "blink.png", "slime.png"]);
  assert.equal(readFileSync(join(root, "assets", "blink.lua"), "utf8").split("\n")[2], '\timage = "blink.png",');
  closed.abort();
});

test("an export answer with a path out of the folder, or with no files, writes nothing and says why", async (t) => {
  const root = exportFolder(t);
  const hub = createHub({ tabWaitMs: 1000 });
  const handler = steerMcpHandler(hub, { exportDir: root });
  const lines = { type: "text", text: "sprite slime 2x2" } as const;
  const escape = new AbortController();
  fakeTab(hub, { content: [lines], files: [{ path: "slime.png", data: "AAAA" }, { path: "../slime.png", data: "AAAA" }] }, escape.signal);
  assert.deepEqual(read(await callTool(handler, "export", { node: "slime" })), {
    error: true,
    content: ["sprite slime 2x2", `Nothing was written: "../slime.png" is not a file name Laken writes: names are letters, digits, _, -, . and spaces. Rename that asset or sheet, or leave it out with assets.`],
  });
  escape.abort();
  const none = new AbortController();
  fakeTab(hub, { content: [{ type: "text", text: "error: unknown asset or sheet 'nope'" }] }, none.signal);
  assert.deepEqual(read(await callTool(handler, "export", { node: "slime", assets: ["nope"] })), {
    error: true,
    content: ["error: unknown asset or sheet 'nope'", "Nothing was written: the art built no files."],
  });
  none.abort();
  assert.deepEqual(readdirSync(root), []);
});

test("export_slots with no export folder set refuses at once, before it reaches the tab", async () => {
  const handler = steerMcpHandler(createHub({ tabWaitMs: 20 }));
  assert.deepEqual(read(await callTool(handler, "export_slots", {})), {
    error: true,
    content: ["Nothing was exported: no export folder is set. Set LAKEN_EXPORT_DIR in .env.local to the absolute path of the game's folder, then restart Laken."],
  });
});

test("export_slots writes each slot's files, named after the slot, into the project's folder inside the export folder", async (t) => {
  const board = await setup();
  const id = board.store.addArt({ title: "a slime", source: `${SLIME}\nanim("blink", { w: 1, h: 1, frames: 2 }, (c) => c.px(0, 0, c.frame ? "8" : "7"))` });
  board.store.dispatch({ type: "export/folder", folder: "art/slimes" });
  const root = exportFolder(t);
  const hub = createHub({ tabWaitMs: 1000 });
  const handler = steerMcpHandler(hub, { exportDir: root });
  const closed = new AbortController();
  t.after(() => closed.abort());
  steeringTab(hub, board, closed.signal);

  assert.deepEqual(read(await callTool(handler, "fill_slot", { name: "slime_idle", node: id, asset: "blink" })), { error: false, content: [`slime_idle holds blink of art ${id} "a slime".`] });
  await callTool(handler, "add_slots", { names: ["hat"] });
  const result = await callRaw(handler, "export_slots", {});
  const folder = join(root, "art", "slimes");
  assert.deepEqual(result, {
    content: [
      { type: "text", text: "anim blink as slime_idle 1x1 (2 frames, 250ms)\nSkipped: hat is empty." },
      { type: "text", text: `Wrote 3 files: ${["slime_idle.png", "slime_idle.json", "slime_idle.lua"].map((name) => join(folder, name)).join(", ")}.` },
    ],
  });
  assert.deepEqual(readFileSync(join(folder, "slime_idle.lua"), "utf8").split("\n").slice(2, 7), ['\timage = "slime_idle.png",', "\twidth = 2,", "\theight = 1,", "\tframes = {", '\t\t{ name = "slime_idle_0", x = 0, y = 0, w = 1, h = 1, duration = 125 },']);
});
