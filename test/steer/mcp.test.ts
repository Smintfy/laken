import { test } from "node:test";
import assert from "node:assert/strict";
import type { McpHttpHandler } from "@modelcontextprotocol/server";
import { z } from "zod";
import { steerResultSchema } from "../../src/lib/steer/contract.ts";
import type { SteerResult } from "../../src/lib/steer/contract.ts";
import { createHub } from "../../src/lib/steer/hub.ts";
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

test("the endpoint lists the eleven tools with no tab open, and a call to the tab then says to open Laken", async () => {
  const handler = steerMcpHandler(createHub({ tabWaitMs: 20 }));
  const listed = z.object({ tools: z.array(z.object({ name: z.string(), annotations: z.object({}).loose() })) });
  const { tools } = await rpc(handler, { method: "tools/list", params: {}, result: listed });
  assert.deepEqual(tools.map((t) => t.name), ["read_board", "open_project", "prompt", "look", "write_style", "duplicate", "remove", "show", "draw", "export", "draw_guide"]);
  assert.deepEqual(tools.find((t) => t.name === "remove")?.annotations, { readOnlyHint: false, destructiveHint: true });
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
  const stream = hub.connect(new Request("http://localhost:3001/api/steer", { signal: closed.signal }));
  if (!stream.body) { throw new Error("the stream has no body"); }
  const agent = createTabAgent(deskOf([board]), async (message) => { hub.receive(JSON.stringify(message)); });
  const frames = sseData(stream.body);
  void (async () => { for await (const data of frames) { void agent(data); } })();

  const prompted = read(await callTool(handler, "prompt", { from: null, text: "a slime", wait_seconds: 5 }));
  const [id] = Object.values(board.store.getSnapshot().doc.nodes).map((n) => n.id);
  assert.deepEqual(prompted, { error: false, content: [`Made 1 node with Claude Opus 5.5: ${id}.`, `art ${id} "a slime": done. 1 assets, 0 errors.\nClaude Opus 5.5: A red slime.\nAssets: sprite slime 2x2.`, "slime: 2x2, shown at 16x, rulers in art pixels", "image/png iVBORw0KGgo"] });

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
