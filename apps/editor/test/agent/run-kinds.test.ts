import { readFile } from "node:fs/promises";
import { test } from "node:test";
import assert from "node:assert/strict";
import { MockLanguageModelV4, convertArrayToReadableStream } from "ai/test";
import { inProcessTransport } from "../../src/lib/agent/chat-step.ts";
import { soundSystemPrompt, systemPrompt } from "../../src/lib/agent/prompt.ts";
import { agentBoard } from "../../src/lib/board/agent-board.ts";
import { createBoard } from "../../src/lib/board/board.ts";
import { CAT, until } from "../board/chat.ts";
import { inProcessClient } from "../support/in-process.ts";
import { standInRenderer } from "../support/sound-stand-in.ts";

const SLIME = `use("pico8")\nsprite("slime", "8b\\nb8")`;
const TONE = { source: { type: "sine", frequency: 440 }, envelope: { decay: 0.2 }, gain: 0.5 };
const ART_TOOLS = ["write_art", "edit_art", "view_assets", "ascii_asset", "read_art", "fetch_image", "trace_reference", "web_search"];

type LanguageModelV4CallOptions = MockLanguageModelV4["doStreamCalls"][number];
type LanguageModelV4StreamPart = Awaited<ReturnType<MockLanguageModelV4["doStream"]>>["stream"] extends ReadableStream<infer P> ? P : never;

const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } };

const calling = (toolName: string, input: unknown): Array<LanguageModelV4StreamPart> => [
  { type: "stream-start", warnings: [] },
  { type: "tool-call", toolCallId: `call-${toolName}`, toolName, input: JSON.stringify(input) },
  { type: "finish", finishReason: { unified: "tool-calls", raw: "tool_use" }, usage },
];

const saying = (text: string): Array<LanguageModelV4StreamPart> => [
  { type: "stream-start", warnings: [] },
  { type: "text-start", id: "t" },
  { type: "text-delta", id: "t", delta: text },
  { type: "text-end", id: "t" },
  { type: "finish", finishReason: { unified: "stop", raw: "end_turn" }, usage },
];

async function board(...replies: Array<Array<LanguageModelV4StreamPart>>) {
  const model = new MockLanguageModelV4({ doStream: async () => ({ stream: convertArrayToReadableStream(replies.shift() ?? saying("Done.")) }) });
  const made = agentBoard(createBoard({ storage: { load: async () => null, write: async () => {} }, client: inProcessClient().client, renderer: standInRenderer().renderer, transport: inProcessTransport(model), images: { fetch: async () => CAT, pixels: async () => { throw new Error("no pixels"); } }, lingerMs: 0 }));
  await until(() => made.store.getSnapshot().ready);
  return { ...made, calls: model.doStreamCalls };
}

const systemOf = (call: LanguageModelV4CallOptions) => {
  const first = call.prompt[0];
  return first.role === "system" ? first.content : null;
};
const toolsOf = (call: LanguageModelV4CallOptions) => (call.tools ?? []).map((tool) => tool.name);

test("a new piece is an art request offered make_sound, with the art system prompt as an ordinary art request has it and no sound guide", async () => {
  const { runs, calls } = await board(calling("write_art", { source: SLIME }), saying("A slime."), saying("Bluer."));
  const [slime] = runs.prompt(null, { text: "a slime" });
  await until(() => runs.getSnapshot().size === 0);
  runs.prompt(slime, { text: "bluer" });
  await until(() => runs.getSnapshot().size === 0);
  const guide = await readFile(new URL("../../../../packages/sound/src/docs/guide.md", import.meta.url), "utf8");
  assert.deepEqual(calls.map(toolsOf), [[...ART_TOOLS, "make_sound"], [...ART_TOOLS, "make_sound"], ART_TOOLS], "the run on the new piece keeps make_sound after it draws, and the prompt from it is never offered it");
  assert.deepEqual(calls.map(systemOf), [systemPrompt(), systemPrompt(), systemPrompt()]);
  assert.equal(systemPrompt().includes(guide.trim()), false);
});

test("every request of a new piece's run carries the same tools, so the prompt cache holds, and make_sound after the piece has art is refused and the art stays", async () => {
  const { runs, store, calls } = await board(calling("write_art", { source: SLIME }), calling("make_sound", {}), saying("A slime."));
  const [id] = runs.prompt(null, { text: "a slime" });
  await until(() => runs.getSnapshot().size === 0);
  assert.deepEqual(calls.map(toolsOf), Array.from({ length: 3 }, () => [...ART_TOOLS, "make_sound"]));
  assert.deepEqual(calls.map(systemOf), [systemPrompt(), systemPrompt(), systemPrompt()]);
  const node = store.getSnapshot().doc.nodes[id];
  assert.ok(node.kind === "art");
  assert.equal(node.data.source, SLIME);
  const refused = node.data.turn.flatMap((m) => m.parts).find((p) => p.type === "tool-make_sound");
  assert.deepEqual(refused && "errorText" in refused && refused.errorText, "This piece stays art: it has art, which a sound cannot keep. make_sound works only before anything is drawn. Finish the piece as art.");
});

test("after make_sound the next request is a sound's: the sound guide and none of the engine's docs, write_sound alone, and the history with the call to make_sound", async () => {
  const { runs, store, calls } = await board(calling("make_sound", {}), calling("write_sound", { definition: TONE }), saying("A beep."));
  const [id] = runs.prompt(null, { text: "a coin sound" });
  await until(() => runs.getSnapshot().size === 0);
  const engineGuide = await readFile(new URL("../../../../packages/engine/src/docs/guide.md", import.meta.url), "utf8");
  const soundGuide = await readFile(new URL("../../../../packages/sound/src/docs/guide.md", import.meta.url), "utf8");
  const sound = soundSystemPrompt();
  assert.deepEqual([calls.map(toolsOf), calls.map(systemOf).map((s) => s === sound)], [[[...ART_TOOLS, "make_sound"], ["write_sound"], ["write_sound"]], [false, true, true]]);
  assert.deepEqual([sound.includes(soundGuide.trim()), sound.includes(engineGuide.trim().slice(0, 200)), sound.includes("write_art")], [true, false, false]);
  const shown = calls[1].prompt.slice(1).map((m) => [m.role, typeof m.content === "string" ? [m.content] : m.content.map((part) => (part.type === "text" ? `text:${part.text}` : part.type === "tool-call" || part.type === "tool-result" ? `${part.type}:${part.toolName}` : part.type))]);
  assert.deepEqual(shown, [
    ["user", ["text:a coin sound", `text:[Studio note: This prompt starts a new piece with nothing to build on, and the piece can be a picture or a sound. If the user is asking for a sound effect or a jingle, something the game plays rather than shows, call make_sound first and draw nothing. Otherwise draw as usual. The choice is made once, at this prompt: after it the piece stays what it is, and the user gets the other kind by sending a new prompt with nothing selected.]`]],
    ["assistant", ["tool-call:make_sound"]],
    ["tool", ["tool-result:make_sound"]],
  ]);
  assert.equal(store.getSnapshot().doc.nodes[id].kind, "sound");
});

test("a variation of a sound is told to differ in what a sound leaves open", async () => {
  const { runs, store, calls } = await board(calling("write_sound", { definition: TONE }), calling("write_sound", { definition: TONE }), saying("One."), saying("Two."));
  const blank = store.addSound();
  runs.prompt(blank, { text: "a door", variations: 2 });
  await until(() => runs.getSnapshot().size === 0);
  const last = calls[1].prompt.at(-1);
  assert.deepEqual(last?.role === "user" && last.content.at(-1), {
    type: "text",
    providerOptions: undefined,
    text: "[Studio note: The user asked for 2 variations of this request. Each is worked on in its own conversation from the same starting point, and none can see the others. This is variation 2 of 2: keep everything the user asked for, but take a different reading from the most direct one in at least one major choice the request leaves open, such as the source, pitch, envelope, length or texture.]",
  });
});
