import assert from "node:assert/strict";
import { test } from "node:test";
import { planMcp } from "../src/setup.ts";

const LAKEN = { type: "http", url: "http://127.0.0.1:3217/api/mcp" };

test("with no .mcp.json, init writes one that holds Laken alone", () => {
  assert.deepEqual(planMcp(null, 3217), { kind: "write", added: true, text: `${JSON.stringify({ mcpServers: { laken: LAKEN } }, null, 2)}\n` });
});

test("an existing .mcp.json keeps its other servers and settings, and its indent", () => {
  const text = `{\n    "mcpServers": {\n        "github": { "type": "http", "url": "https://example.test/mcp" }\n    },\n    "other": true\n}\n`;
  const plan = planMcp(text, 3217);
  assert.equal(plan.kind, "write");
  assert.ok(plan.kind === "write" && plan.added);
  assert.deepEqual(plan.kind === "write" && JSON.parse(plan.text), { mcpServers: { github: { type: "http", url: "https://example.test/mcp" }, laken: LAKEN }, other: true });
  assert.ok(plan.kind === "write" && plan.text.startsWith(`{\n    "mcpServers": {\n        "github": {`) && plan.text.endsWith("}\n"));
  assert.deepEqual(planMcp(`{ "other": 1 }`, 3217), { kind: "write", added: true, text: `{\n  "other": 1,\n  "mcpServers": {\n    "laken": {\n      "type": "http",\n      "url": "http://127.0.0.1:3217/api/mcp"\n    }\n  }\n}` });
});

test("only the laken entry changes, in its place, and a file that has it already is left as written", () => {
  const old = JSON.stringify({ mcpServers: { a: {}, laken: { type: "http", url: "http://localhost:3217/api/mcp", headers: { x: "1" } }, b: {} } });
  const plan = planMcp(old, 4100);
  assert.ok(plan.kind === "write" && !plan.added);
  assert.deepEqual(plan.kind === "write" && JSON.parse(plan.text), { mcpServers: { a: {}, laken: { type: "http", url: "http://127.0.0.1:4100/api/mcp" }, b: {} } });
  assert.deepEqual(plan.kind === "write" && Object.keys(JSON.parse(plan.text).mcpServers), ["a", "laken", "b"]);
  assert.deepEqual(planMcp(`{"mcpServers":{"laken":{"url":"http://127.0.0.1:3217/api/mcp","type":"http"}}}`, 3217), { kind: "same" });
});

test("a file init cannot read as an object of servers is left alone, with the reason", () => {
  assert.match(JSON.stringify(planMcp(`{ "mcpServers": { , } }`, 3217)), /"kind":"wrong","problem":"it is not valid JSON \(/);
  assert.deepEqual(planMcp(`[1, 2]`, 3217), { kind: "wrong", problem: "it does not hold a JSON object" });
  assert.deepEqual(planMcp(`{ "mcpServers": [] }`, 3217), { kind: "wrong", problem: "its mcpServers is not an object" });
});
