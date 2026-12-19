import { test } from "node:test";
import assert from "node:assert/strict";
import { blocks, foldSteps, isToolPart, refusedCall } from "../../src/components/studio/turn-parts.ts";
import type { Part } from "../../src/components/studio/turn-parts.ts";

const STEP: Part = { type: "step-start" };
const text = (value: string): Part => ({ type: "text", text: value, state: "done" });
const built = { report: "art.js built in 4ms: 1 assets, 0 errors.", assets: 1, errors: 0, previews: [] };

test("a plain answer has no steps to fold: only the step marker goes before the reply", () => {
  assert.deepEqual(foldSteps([STEP, text("A red slime.")]), { steps: [STEP], stepCount: 0, reply: [text("A red slime.")] });
});

test("reasoning and a tool call fold away; reasoning with nothing to show is not counted", () => {
  const silent: Part = { type: "reasoning", text: " ", state: "done" };
  const thought: Part = { type: "reasoning", text: "Read the file first.", state: "done" };
  const read: Part = { type: "tool-read_art", toolCallId: "call-1", state: "output-available", input: {}, output: "1\tuse(\"pico8\")" };
  assert.deepEqual(foldSteps([STEP, silent, thought, read, STEP, text("It uses pico8.")]), {
    steps: [STEP, silent, thought, read, STEP],
    stepCount: 2,
    reply: [text("It uses pico8.")],
  });
});

test("a message still ending in a tool call has no reply yet, and reasoning that streams counts before it has text", () => {
  const thinking: Part = { type: "reasoning", text: "", state: "streaming" };
  const writing: Part = { type: "tool-write_art", toolCallId: "call-1", state: "input-streaming", input: { source: "use(" } };
  assert.deepEqual(foldSteps([STEP, thinking, writing]), { steps: [STEP, thinking, writing], stepCount: 2, reply: [] });
});

test("text between tool calls stays with the steps; only the text after the last call is the reply", () => {
  const write: Part = { type: "tool-write_art", toolCallId: "call-1", state: "output-available", input: { source: "use(\"pico8\")" }, output: built };
  const edit: Part = { type: "tool-edit_art", toolCallId: "call-2", state: "output-available", input: { old_string: "8", new_string: "c" }, output: built };
  assert.deepEqual(foldSteps([STEP, text("First the body."), write, STEP, text("Now the eyes."), edit, STEP, text("Done.")]), {
    steps: [STEP, text("First the body."), write, STEP, text("Now the eyes."), edit, STEP],
    stepCount: 2,
    reply: [text("Done.")],
  });
});

test("a call to a tool the studio does not have counts as a step and shows as the error Claude read, in either shape the chat keeps it", () => {
  const errorText = "AI_NoSuchToolError: Model tried to call unavailable tool 'web_fetch'.";
  const dynamic: Part = { type: "dynamic-tool", toolName: "web_fetch", toolCallId: "call-1", state: "output-error", input: { url: "https://example.com" }, errorText };
  assert.deepEqual(foldSteps([STEP, dynamic, STEP, text("I cannot fetch pages.")]), { steps: [STEP, dynamic, STEP], stepCount: 1, reply: [text("I cannot fetch pages.")] });
  assert.deepEqual(refusedCall(dynamic), { toolName: "web_fetch", errorText });
  assert.deepEqual(refusedCall({ type: "tool-web_fetch", state: "output-error", errorText }), { toolName: "web_fetch", errorText });
  assert.equal(refusedCall({ type: "dynamic-tool", toolName: "web_fetch", state: "output-available" }), undefined);
  assert.equal(refusedCall({ type: "reasoning", state: "done" }), undefined);
});

test("a reply that cites search results comes in a part per citation and reads as one text", () => {
  assert.deepEqual(blocks([STEP, text("The first result is https://example.com/quokka, with titles like "), text("\"The Smiling Quokka\""), text(".")]), [
    { kind: "trace", key: 0, parts: [STEP] },
    { kind: "text", key: 1, text: "The first result is https://example.com/quokka, with titles like \"The Smiling Quokka\"." },
  ]);
});

test("a call to any of Laken's tools, art or sound, is shown as a chip, and nothing else is", () => {
  const made: Part = { type: "tool-make_sound", toolCallId: "call-1", state: "output-available", input: {}, output: "This piece is now a sound node." };
  const wrote: Part = { type: "tool-write_sound", toolCallId: "call-2", state: "output-error", input: { definition: {} }, errorText: "source: missing" };
  const read: Part = { type: "tool-read_art", toolCallId: "call-3", state: "output-available", input: {}, output: "" };
  const told: Part = { type: "data-style", data: { title: "soft", text: "soft" } };
  assert.deepEqual([made, wrote, read, text("x"), STEP, told].map(isToolPart), [true, true, true, false, false, false]);
});
