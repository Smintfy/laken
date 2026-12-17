import assert from "node:assert/strict";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { z } from "zod";
import { toNodeId } from "../../src/lib/board/doc.ts";
import type { NodeId } from "../../src/lib/board/doc.ts";
import { steerResultSchema } from "../../src/lib/steer/contract.ts";
import type { SteerResult } from "../../src/lib/steer/contract.ts";
import type { Host } from "../../src/host/host.ts";
import { LiveStore } from "../../src/lib/live/client.ts";
import { sseData } from "../steer/sse.ts";
import { converged, direct, ready, when, world } from "../live/world.ts";

const exports = await mkdtemp(join(tmpdir(), "laken-export-"));
after(() => rm(exports, { recursive: true, force: true }));

/** One tools/call to the host's MCP endpoint, as an outside agent sends it. */
async function call(host: Host, name: string, args: object): Promise<{ error: boolean; content: Array<string> }> {
  const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });
  const response = await host.fetch(new Request("http://laken.test/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body }));
  if (!response.body) { throw new Error("the response has no body"); }
  const { value } = await sseData(response.body).next();
  const { content, isError = false }: SteerResult = steerResultSchema.parse(z.object({ result: z.unknown() }).parse(JSON.parse(value ?? "null")).result);
  return { error: isError, content: content.map((c) => (c.type === "text" ? c.text : `${c.mimeType} ${c.data.slice(0, 11)}`)) };
}

const idsIn = (text: string): Array<NodeId> => [...text.matchAll(/[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}/g)].map(([id]) => toNodeId(id));

test("with no tab open, an agent prompts, looks, and exports on the host's board", async () => {
  const { host, room, drawer } = await world({ exportDir: exports });
  const prompted = await call(host, "prompt", { from: null, text: "a slime", wait_seconds: 5 });
  const [made] = idsIn(prompted.content[0]);
  assert.deepEqual([prompted.error, prompted.content[0], prompted.content.at(-1)], [false, `Made 1 node with Claude Opus 5.5: ${made}.`, "image/png iVBORw0KGgo"]);
  const node = room.board.store.getSnapshot().doc.nodes[made];
  assert.deepEqual(node.kind === "art" && [node.data.source, node.data.lastRun?.outcome], [drawer.wrote.get(made), "done"]);

  const looked = await call(host, "look", { nodes: [made], as: "text" });
  assert.equal(looked.error, false);

  const exported = await call(host, "export", { node: made });
  assert.deepEqual([exported.error, exported.content.at(-1)?.startsWith("Wrote ")], [false, true]);
  assert.ok((await readdir(exports, { recursive: true })).some((name) => name.endsWith(".png")));
  await host.close();
});

test("read_board lists the projects, and open_project opens another one, kept in the data folder", async () => {
  const { host, project, folders } = await world();
  const asked = await host.fetch(new Request("http://laken.test/ask", { method: "POST", body: JSON.stringify({ kind: "create" }) }));
  const second = z.object({ id: z.string() }).parse(await asked.json());
  const listed = await call(host, "read_board", {});
  const header = z.object({ projects: z.array(z.object({ id: z.string(), open: z.boolean().optional() })) }).parse(JSON.parse(listed.content[0].split("\n")[0]));
  assert.deepEqual(header.projects.filter((p) => p.open).map((p) => p.id), [project]);
  const opened = await call(host, "open_project", { id: second.id });
  assert.equal(opened.error, false);
  assert.equal(await folders.current(), second.id);
  await host.close();
});

test("a tab open on the project follows what the agent makes and shows, and the agent starts from what the tab looks at", async () => {
  const { host, project, room, engine } = await world();
  const tab = new LiveStore(direct(host), "a", project);
  await ready(tab);
  const piece = tab.addArt({ title: "slime", source: "" });
  const other = tab.addArt({ title: "bat", source: "" });
  await tab.settled();
  tab.select([piece]);
  tab.seal();
  await tab.settled();

  const selected = await call(host, "read_board", { selected: true });
  assert.deepEqual(selected.content[0].split("\n").slice(1).map((line) => z.object({ id: z.string() }).parse(JSON.parse(line)).id), [piece]);

  await call(host, "show", { nodes: [other] });
  await when(() => {
    const { view } = tab.getSnapshot();
    return view.mode === "board" && view.selected[0] === other;
  }, [tab.subscribe]);

  const prompted = await call(host, "prompt", { from: other, text: "a bigger bat", variations: 2, wait_seconds: 5 });
  const made = idsIn(prompted.content[0]).filter((id) => id !== other);
  await converged(room, engine, [tab]);
  assert.deepEqual(tab.getSnapshot().view, { mode: "board", selected: [other], reveal: made });
  await tab.close();
  await host.close();
});
