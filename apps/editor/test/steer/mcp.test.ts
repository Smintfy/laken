import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import type { Host } from "../../src/host/host.ts";
import { revOf } from "../../src/lib/board/revision.ts";
import { steerResultSchema } from "../../src/lib/steer/contract.ts";
import type { SteerResult } from "../../src/lib/steer/contract.ts";
import { refuseUnlessFetched, refuseUnlessLocal, refuseUnlessTab } from "../../src/lib/steer/local.ts";
import { config, proxy } from "../../src/proxy.ts";
import { say, scripted, writeArt } from "../board/chat.ts";
import { AGENT, world } from "../live/world.ts";
import { sseData } from "./sse.ts";

const SLIME = `use("pico8")\nsprite("slime", "8b\\nb8")`;
const BLINKING = `${SLIME}\nanim("blink", { w: 1, h: 1, frames: 2 }, (c) => c.px(0, 0, c.frame ? "8" : "7"))`;
const NO_FOLDER = "Nothing was exported: no export folder is set. Set LAKEN_EXPORT_DIR in .env.local to the absolute path of the game's folder, then restart Laken.";

const MODERN = { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientCapabilities": {} };

async function rpc<S extends z.ZodType>(host: Host, request: { method: string; params: { name?: string; arguments?: object }; result: S; modern?: boolean }): Promise<z.output<S>> {
  const { method, params, result, modern = false } = request;
  const headers = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    ...(modern && { "mcp-protocol-version": "2026-07-28", "mcp-method": method, ...(params.name !== undefined && { "mcp-name": params.name }) }),
  };
  const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: modern ? { ...params, _meta: MODERN } : params });
  const response = await host.fetch(new Request("http://laken.test/mcp", { method: "POST", headers, body }));
  assert.equal(response.headers.get("content-type"), "text/event-stream");
  if (!response.body) { throw new Error("the response has no body"); }
  const { value } = await sseData(response.body).next();
  return result.parse(z.object({ result: z.unknown() }).parse(JSON.parse(value ?? "null")).result);
}

const callTool = (host: Host, name: string, args: object, modern = false) =>
  rpc(host, { method: "tools/call", params: { name, arguments: args }, result: steerResultSchema, modern });

const callRaw = (host: Host, name: string, args: object) =>
  rpc(host, { method: "tools/call", params: { name, arguments: args }, result: z.record(z.string(), z.unknown()) });

const at = (path: string, headers: Record<string, string>) => new Request(`http://localhost:3001${path}`, { headers });

const read = ({ content, isError = false }: SteerResult) => {
  return { error: isError, content: content.map((c) => (c.type === "text" ? c.text : `${c.mimeType} ${c.data.slice(0, 11)}`)) };
};

function exportFolder(t: { after: (fn: () => void) => void }): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "laken-export-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("the endpoint lists the twenty-six tools, and answers a call with no tab open", async () => {
  const { host } = await world();
  const listed = z.object({ tools: z.array(z.object({ name: z.string(), annotations: z.object({}).loose() })) });
  const { tools } = await rpc(host, { method: "tools/list", params: {}, result: listed });
  assert.deepEqual(tools.map((t) => t.name), [
    "read_board", "open_project", "prompt", "retry", "look", "compare", "validate", "write_style", "write_palette", "link_palette", "duplicate", "remove", "show", "add_page",
    "move_to_page", "draw",
    "history", "export", "read_slots", "add_slots", "fill_slot", "clear_slots", "export_slots",
    "write_sound", "sound_guide", "draw_guide",
  ]);
  assert.deepEqual(tools.find((t) => t.name === "sound_guide")?.annotations, { readOnlyHint: true });
  assert.deepEqual(tools.find((t) => t.name === "remove")?.annotations, { readOnlyHint: false, destructiveHint: true });
  assert.deepEqual(tools.find((t) => t.name === "clear_slots")?.annotations, { readOnlyHint: false, destructiveHint: true });
  assert.deepEqual(tools.find((t) => t.name === "read_slots")?.annotations, { readOnlyHint: true });
  assert.deepEqual(tools.find((t) => t.name === "draw_guide")?.annotations, { readOnlyHint: true });
  assert.deepEqual(read(await callTool(host, "read_slots", {})), { error: false, content: ['Assets of "Untitled": no slots yet. Export folder: LAKEN_EXPORT_DIR itself.'] });
  await host.close();
});

test("the endpoint answers draw_guide: a preface for drawing by hand, then the DSL docs", async () => {
  const { host } = await world();
  const { error, content } = read(await callTool(host, "draw_guide", {}));
  assert.deepEqual([error, content.length], [false, 1]);
  const [guide] = content;
  assert.ok(guide.startsWith("# Drawing in Laken by hand\n\nEach art node holds one file, art.js"));
  assert.deepEqual([guide.indexOf("\n# DSL reference\n") > 0, guide.indexOf("\n# Lighting\n") > guide.indexOf("\n# DSL reference\n")], [true, true]);
  await host.close();
});

test("a prompt and a look go through the endpoint to the host's board and come back as the agent reads them", async () => {
  const { transport } = scripted(writeArt(SLIME), say("A red slime."));
  const { host, room } = await world({ transport });
  const prompted = read(await callTool(host, "prompt", { from: null, text: "a slime", wait_seconds: 5 }));
  const [id] = Object.keys(room.board.store.getSnapshot().doc.nodes);
  assert.deepEqual(prompted, { error: false, content: [`Made 1 node with Claude Opus 5.5: ${id}.`, `art ${id} "a slime": done. 1 assets, 0 errors.\nrev ${revOf(SLIME)}\nClaude Opus 5.5: A red slime.\nAssets: sprite slime 2x2.`, "slime: 2x2; shown at 16x, rulers in art pixels", "image/png iVBORw0KGgo"] });

  const looked = read(await callTool(host, "look", { nodes: [id], source: true }, true));
  assert.deepEqual(looked.content.at(-1), `art.js:\n   1\tuse("pico8")\n   2\tsprite("slime", "8b\\nb8")`);
  await host.close();
});

test("only this machine may use the endpoint, and only a page of this server may reach the board", async () => {
  assert.equal(refuseUnlessLocal(at("/api/mcp", { host: "localhost:3001" })), null);
  assert.equal(refuseUnlessLocal(at("/api/mcp", { host: "localhost:3001", origin: "http://localhost:3001" })), null);
  assert.equal(refuseUnlessLocal(at("/api/mcp", { host: "evil.test" }))?.status, 403);
  const elsewhere = refuseUnlessLocal(at("/api/mcp", { host: "localhost:3001", origin: "http://localhost:5173" }));
  assert.deepEqual([elsewhere?.status, await elsewhere?.json()], [403, { jsonrpc: "2.0", error: { code: -32_000, message: "Requests from http://localhost:5173 may not steer Laken." }, id: null }]);
  assert.equal(refuseUnlessTab(at("/api/live/ops", { host: "localhost:3001", "sec-fetch-site": "same-origin" })), null);
  assert.equal(refuseUnlessTab(at("/api/live/ops", { host: "localhost:3001", "sec-fetch-site": "same-site" }))?.status, 403);
  assert.equal(refuseUnlessTab(at("/api/live/ops", { host: "localhost:3001" }))?.status, 403);
});

// The headers headless Chrome sent: the tab's own requests, and an art file's import() from the engine worker.
const tab = { host: "localhost:3001", "sec-fetch-dest": "empty", "sec-fetch-site": "same-origin", "sec-fetch-mode": "cors" };
const imported = { host: "localhost:3001", "sec-fetch-dest": "script", "sec-fetch-site": "same-origin", "sec-fetch-mode": "cors", origin: "http://localhost:3001" };

test("every API request passes the proxy, which refuses any a browser sent for something other than a fetch, before a route can start the host", async () => {
  assert.equal(config.matcher, "/api/:path*");
  for (const path of ["/api/mcp", "/api/live/stream?project=p", "/api/models", "/api/live/ops", "/api/live/ask"]) {
    const refused = proxy(at(path, imported));
    assert.deepEqual([path, refused?.status, await refused?.json()], [path, 403, { jsonrpc: "2.0", error: { code: -32_000, message: "Laken's API answers only fetches, and this request is for a script." }, id: null }]);
    assert.equal(proxy(at(path, tab)), undefined);
  }
  assert.equal(proxy(at("/api/mcp", { host: "localhost:3001", accept: "application/json, text/event-stream" })), undefined);
  for (const dest of ["document", "iframe", "worker", "style", "image", "audio", "font", "object", "embed", "manifest", "report", "json"]) {
    assert.equal(refuseUnlessFetched(at("/api/models", { ...tab, "sec-fetch-dest": dest }))?.status, 403, dest);
  }
  assert.equal(refuseUnlessFetched(at("/api/models", tab)), null);
});

test("export and export_slots with no export folder set refuse at once", async () => {
  const { host } = await world();
  assert.deepEqual(read(await callTool(host, "export", { node: "slime" })), { error: true, content: [NO_FOLDER] });
  assert.deepEqual(read(await callTool(host, "export_slots", {})), { error: true, content: [NO_FOLDER] });
  await host.close();
});

test("export writes the node's files into the export folder and names them, and the agent never gets the files themselves", async (t) => {
  const root = exportFolder(t);
  const { host, room } = await world({ exportDir: root });
  const id = room.board.store.addArt({ title: "a slime", source: BLINKING }, AGENT).value;

  const result = await callRaw(host, "export", { node: id, dir: "assets/" });
  const paths = ["slime.png", "blink.png", "blink.json", "blink.lua"].map((name) => join(root, "assets", name));
  assert.deepEqual(result, {
    content: [
      { type: "text", text: "sprite slime 2x2\nanim blink 1x1 (2 frames, 250ms)" },
      { type: "text", text: `Wrote 4 files: ${paths.join(", ")}.` },
    ],
  });
  assert.deepEqual(readdirSync(join(root, "assets")).toSorted((a, b) => a.localeCompare(b)), ["blink.json", "blink.lua", "blink.png", "slime.png"]);
  assert.equal(readFileSync(join(root, "assets", "blink.lua"), "utf8").split("\n")[2], '\timage = "blink.png",');
  await host.close();
});

test("an export that builds no files writes nothing and says why", async (t) => {
  const root = exportFolder(t);
  const { host, room } = await world({ exportDir: root });
  const id = room.board.store.addArt({ title: "a slime", source: SLIME }, AGENT).value;
  assert.deepEqual(read(await callTool(host, "export", { node: id, assets: ["nope"] })), {
    error: true,
    content: ["error: unknown asset or sheet 'nope'", "Nothing was written: the art built no files."],
  });
  assert.deepEqual(readdirSync(root), []);
  await host.close();
});

test("export_slots writes each slot's files, named after the slot, into the project's folder inside the export folder", async (t) => {
  const root = exportFolder(t);
  const { host, room } = await world({ exportDir: root });
  const id = room.board.store.addArt({ title: "a slime", source: BLINKING }, AGENT).value;
  room.board.store.dispatch({ type: "export/folder", folder: "art/slimes" }, AGENT);

  assert.deepEqual(read(await callTool(host, "fill_slot", { name: "slime_idle", node: id, asset: "blink" })), { error: false, content: [`slime_idle holds blink of art ${id} "a slime".`] });
  await callTool(host, "add_slots", { names: ["hat"] });
  const result = await callRaw(host, "export_slots", {});
  const folder = join(root, "art", "slimes");
  assert.deepEqual(result, {
    content: [
      { type: "text", text: "anim blink as slime_idle 1x1 (2 frames, 250ms)\nSkipped: hat is empty." },
      { type: "text", text: `Wrote 3 files: ${["slime_idle.png", "slime_idle.json", "slime_idle.lua"].map((name) => join(folder, name)).join(", ")}.` },
    ],
  });
  assert.deepEqual(readFileSync(join(folder, "slime_idle.lua"), "utf8").split("\n").slice(2, 7), ['\timage = "slime_idle.png",', "\twidth = 2,", "\theight = 1,", "\tframes = {", '\t\t{ name = "slime_idle_0", x = 0, y = 0, w = 1, h = 1, duration = 125 },']);
  await host.close();
});
