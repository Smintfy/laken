import assert from "node:assert/strict";
import { test } from "node:test";
import { AgentCalls } from "../../src/host/agent-calls.ts";
import { LiveProjects } from "../../src/lib/live/projects.ts";
import type { AgentStatus } from "../../src/lib/live/wire.ts";
import { inProcessClient } from "../engine/support/in-process.ts";
import { direct, when, world } from "../live/world.ts";

const toolCall = (name: string, meta?: object) => ({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: {}, ...(meta && { _meta: meta }) } });
const CLAUDE = { "io.modelcontextprotocol/clientInfo": { name: "claude-code", title: "Claude Code", version: "2.1.348" } };

test("the host keeps each agent that calls its MCP endpoint apart: its name, its last call, and its tools still running", () => {
  let clock = 1000;
  let changes = 0;
  const calls = new AgentCalls(() => changes++, () => clock);
  assert.equal(calls.status(), null, "no agent before any request");

  calls.heard({ jsonrpc: "2.0", id: 0, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "codex-mcp-client", version: "1" } } });
  clock = 2000;
  const prompt = calls.heard(toolCall("prompt"), "codex_cli_rs/0.40.0 (Mac OS 15.0; arm64)");
  clock = 2500;
  const look = calls.heard(toolCall("look", CLAUDE), "claude-code/2.1.348 (cli)");
  assert.deepEqual(calls.status(), {
    agents: [
      { name: "Codex", seen: 2000, working: ["prompt"] },
      { name: "Claude Code", seen: 2500, working: ["look"] },
    ],
  }, "a call that names no client is told apart by its user agent");

  clock = 9000;
  prompt();
  prompt();
  look();
  calls.heard({ jsonrpc: "2.0", id: 2, method: "tools/list", params: { _meta: { "io.modelcontextprotocol/clientInfo": { name: "my-agent", title: "My Agent", version: "1" } } } });
  calls.heard(null, "curl/8.7.1");
  assert.deepEqual(calls.status(), {
    agents: [
      { name: "Codex", seen: 9000, working: [] },
      { name: "Claude Code", seen: 9000, working: [] },
      { name: "My Agent", seen: 9000, working: [] },
      { name: null, seen: 9000, working: [] },
    ],
  }, "a call ends once; an agent Laken does not know goes by its own title, and one with no name at all by none");
  assert.equal(changes, 7);
});

test("a tab's projects show the agent while its call runs, and after", async () => {
  const { host, project } = await world();
  const tab = new LiveProjects(direct(host), { client: inProcessClient().client, wanted: null });
  const seen: Array<AgentStatus | null> = [];
  tab.subscribe(() => {
    const snapshot = tab.getSnapshot();
    if (snapshot.status === "open") { seen.push(snapshot.agent); }
  });
  await when(() => seen.length > 0, [tab.subscribe]);
  assert.equal(seen.at(-1), null);

  const body = JSON.stringify(toolCall("read_board"));
  const headers = { "content-type": "application/json", accept: "application/json, text/event-stream", "user-agent": "claude-code/2.1.348 (cli)" };
  const answer = await host.fetch(new Request("http://laken.test/mcp", { method: "POST", headers, body }));
  await answer.text();
  await when(() => seen.at(-1)?.agents[0].working.length === 0, [tab.subscribe]);
  assert.deepEqual(seen.flatMap((s) => (s === null ? [] : [{ agents: s.agents.map(({ name, working }) => ({ name, working })), where: s.project }])), [
    { agents: [{ name: "Claude Code", working: ["read_board"] }], where: project },
    { agents: [{ name: "Claude Code", working: [] }], where: project },
  ]);
  await tab.settled();
  tab.close();
  await host.close();
});
