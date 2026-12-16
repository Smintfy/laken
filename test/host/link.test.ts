// The Next server's link to the host, as its routes use it: the first request starts the host, a
// modern MCP client's headers reach it, and a host that ended is started again.
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { z } from "zod";
import { forward } from "../../src/lib/host/link.ts";

const data = await mkdtemp(join(tmpdir(), "laken-link-"));
process.env.LAKEN_DATA_DIR = data;

const owner = async () => z.object({ pid: z.number() }).parse(JSON.parse(await readFile(join(data, "owner.json"), "utf8"))).pid;

/** The first request a client on MCP's 2026 revision sends, with the headers that revision requires. */
const discover = () => new Request("http://127.0.0.1:3999/api/host-mcp", {
  method: "POST",
  headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-method": "server/discover", "mcp-protocol-version": "2026-07-28" },
  body: JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "server/discover",
    params: { _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientInfo": { name: "link-test", version: "1" }, "io.modelcontextprotocol/clientCapabilities": {} } },
  }),
});

let first: Response;
before(async () => { first = await forward(discover(), "/mcp"); });
after(async () => {
  process.kill(await owner(), "SIGKILL");
  await rm(data, { recursive: true, force: true });
});

test("the first request starts the host, and MCP's own headers reach it", async () => {
  const text = await first.text();
  assert.equal(first.status, 200, text);
  assert.match(text, /"result"/);
});

test("a request that finds its host gone reaches the host started after it", async () => {
  const gone = await owner();
  process.kill(gone, "SIGKILL");
  const answer = await forward(discover(), "/mcp");
  assert.equal(answer.status, 200, await answer.clone().text());
  assert.notEqual(await owner(), gone);
  await answer.body?.cancel();
});
