import { test } from "node:test";
import assert from "node:assert/strict";
import { MockLanguageModelV4, convertArrayToReadableStream } from "ai/test";
import { ChatStepError, chatStep, inProcessTransport } from "../../src/lib/agent/chat-step.ts";
import type { StudioUIMessage } from "../../src/lib/agent/tools.ts";
import { createBoard } from "../../src/lib/board/board.ts";
import { agentBoard } from "../../src/lib/board/agent-board.ts";
import { inProcessClient } from "../support/in-process.ts";
import { CAT, until } from "../board/chat.ts";
import { standInRenderer } from "../support/sound-stand-in.ts";

const SLIME = `use("pico8")\nsprite("slime", "8b\\nb8")`;

const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } };

function drawingModel() {
  let step = 0;
  return new MockLanguageModelV4({
    doStream: async () => ({
      stream: step++ === 0
        ? convertArrayToReadableStream([
            { type: "stream-start", warnings: [] },
            { type: "tool-call", toolCallId: "call-1", toolName: "write_art", input: JSON.stringify({ source: SLIME, view: ["slime"] }) },
            { type: "finish", finishReason: { unified: "tool-calls", raw: "tool_use" }, usage },
          ])
        : convertArrayToReadableStream([
            { type: "stream-start", warnings: [] },
            { type: "text-start", id: "t" },
            { type: "text-delta", id: "t", delta: "A red slime." },
            { type: "text-end", id: "t" },
            { type: "finish", finishReason: { unified: "stop", raw: "end_turn" }, usage },
          ]),
    }),
  });
}

test("a run with the in-process transport goes through every step of a turn in this process, with no route", async () => {
  const model = drawingModel();
  const board = agentBoard(createBoard({ storage: { load: async () => null, write: async () => {} }, client: inProcessClient().client, renderer: standInRenderer().renderer, transport: inProcessTransport(model), images: { fetch: async () => CAT, pixels: async () => { throw new Error("no pixels"); } }, lingerMs: 0 }));
  await until(() => board.store.getSnapshot().ready);
  const [id] = board.runs.prompt(null, { text: "draw a slime" });
  await until(() => board.runs.getSnapshot().size === 0);
  const node = board.store.getSnapshot().doc.nodes[id];
  assert.equal(node.kind, "art");
  if (node.kind !== "art") { return; }
  const parts = node.data.turn.map((m) => [m.role, m.parts.map((p) => (p.type === "text" ? `text:${p.text}` : p.type === "tool-write_art" ? `${p.type}:${p.state}` : p.type))]);
  assert.deepEqual(parts, [["user", ["text:draw a slime"]], ["assistant", ["step-start", "tool-write_art:output-available", "step-start", "text:A red slime."]]]);
  assert.deepEqual([node.data.source, node.data.built, node.data.lastRun?.outcome, model.doStreamCalls.length], [SLIME, { assets: 1, errors: 0 }, "done", 2]);
});

test("a conversation that does not parse, and a provider with no key, are refused before the model", async (t) => {
  const signal = new AbortController().signal;
  await assert.rejects(chatStep([{ id: "x", role: "system", parts: [] }], { node: "n", signal }), (e: unknown) => e instanceof ChatStepError && e.status === 400 && e.message.startsWith("Invalid chat request: "));
  const key = process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
  t.after(() => { if (key !== undefined) { process.env.ANTHROPIC_API_KEY = key; } });
  const user: StudioUIMessage = { id: "u", role: "user", parts: [{ type: "text", text: "draw" }] };
  await assert.rejects(chatStep([user], { node: "n", signal }), { name: "ChatStepError", status: 503, message: "Claude is not configured. Add ANTHROPIC_API_KEY to .env.local." });
});
