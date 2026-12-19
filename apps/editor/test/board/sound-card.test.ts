import { test } from "node:test";
import assert from "node:assert/strict";
import { NO_SOUND, runOutcome, soundFace } from "../../src/components/board/run-outcome.ts";
import { lightDoc } from "../../src/lib/board/delta.ts";
import type { StudioUIMessage } from "../../src/lib/agent/tools.ts";
import { reduce } from "../../src/lib/board/reduce.ts";
import { EMPTY_BOARD } from "../../src/lib/board/doc.ts";
import type { SoundData } from "../../src/lib/board/doc.ts";
import { id, sound, take } from "./support.ts";

const asked: StudioUIMessage = { id: "u", role: "user", parts: [{ type: "text", text: "a beep" }] };
const answered: StudioUIMessage = { id: "a", role: "assistant", parts: [{ type: "text", text: "A beep." }] };

function card(data: Partial<SoundData>) {
  const doc = reduce(EMPTY_BOARD, { type: "node/add", node: sound("beep", data) });
  const node = lightDoc(doc).nodes[id("beep")];
  assert.ok(node.kind === "sound");
  return node.data;
}

test("a sound card shows its run while one works, the sound it holds, and how a run that did not finish ended", () => {
  assert.deepEqual(soundFace(card({}), undefined), { working: null, outcome: null, heard: false }, "a blank sound");
  assert.deepEqual(soundFace(card({}), { status: "working", since: 5 }), { working: 5, outcome: null, heard: false }, "a blank sound a prompt fills");
  assert.deepEqual(soundFace(card({ take: take("t"), turn: [asked, answered], lastRun: { outcome: "done", started: 1, ended: 2 } }), undefined), { working: null, outcome: null, heard: true });
  assert.deepEqual(soundFace(card({ turn: [asked], lastRun: { outcome: "failed", started: 1, ended: 2, error: "overloaded" } }), undefined), { working: null, outcome: { label: "Failed", detail: "overloaded", failed: true }, heard: false });
  assert.deepEqual(soundFace(card({ turn: [asked] }), { status: "failed", error: "no key" }), { working: null, outcome: { label: "Failed", detail: "no key", failed: true }, heard: false }, "a run failing now, before the card's record says so");
  assert.deepEqual(soundFace(card({ take: take("t"), turn: [asked], lastRun: { outcome: "stopped", started: 1, ended: 2 } }), undefined).outcome, { label: "Stopped", detail: "Stopped before Claude Opus 5.5 answered.", failed: false });
  assert.equal(NO_SOUND, "No sound yet");
});

test("a run that finished, never started or still works has no outcome to show", () => {
  assert.deepEqual([runOutcome({ kind: "done", model: "m", reply: "r" }), runOutcome({ kind: "unprompted" }), runOutcome({ kind: "working", since: 0 }), runOutcome({ kind: "unfinished", model: "m" })], [null, null, null, null]);
  assert.deepEqual(runOutcome({ kind: "interrupted", model: "Claude Opus 5.5" }), { label: "Interrupted", detail: "Laken stopped before Claude Opus 5.5 answered.", failed: false });
});
