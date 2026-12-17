import { test } from "node:test";
import assert from "node:assert/strict";
import type { RunRecord } from "../../src/lib/board/doc.ts";
import { artStatus } from "../../src/lib/board/status.ts";
import { art, say } from "./support.ts";

const answered = [say("user", "draw a slime"), say("assistant", "A red slime.")];
const unanswered = [say("user", "draw a slime")];
const record = (lastRun: RunRecord, turn = unanswered) => art("slime", { turn, lastRun }).data;

test("a run in this tab speaks for the node, whatever its record says", () => {
  assert.deepEqual(artStatus(record({ outcome: "running", started: 5 }), { status: "working", since: 5 }), { kind: "working", since: 5 });
  assert.deepEqual(artStatus(record({ outcome: "failed", started: 5, ended: 9, error: "Overloaded." }), { status: "failed", error: "Overloaded." }), { kind: "failed", error: "Overloaded." });
});

test("with no run in this tab, the record says how the last run ended", () => {
  assert.deepEqual(artStatus(record({ outcome: "failed", started: 5, ended: 9, error: "This conversation has grown too large to send." }), undefined), { kind: "failed", error: "This conversation has grown too large to send." });
  assert.deepEqual(artStatus(record({ outcome: "stopped", started: 5, ended: 9 }), undefined), { kind: "stopped", model: "Claude Opus 5.5" });
  assert.deepEqual(artStatus(record({ outcome: "done", started: 5, ended: 9 }, answered), undefined), { kind: "done", model: "Claude Opus 5.5", reply: "A red slime." });
  assert.deepEqual(artStatus(record({ outcome: "done", started: 5, ended: 9 }), undefined), { kind: "unfinished", model: "Claude Opus 5.5" });
});

test("a record still running with no run in this tab was cut off by a reload or a closed tab", () => {
  assert.deepEqual(artStatus(record({ outcome: "running", started: 5 }), undefined), { kind: "interrupted", model: "Claude Opus 5.5" });
});

test("a node saved before Laken kept a run's outcome reads from its turn alone", () => {
  assert.deepEqual(
    [art("a", { turn: answered }), art("b", { turn: unanswered }), art("c")].map((node) => artStatus(node.data, undefined)),
    [{ kind: "done", model: "Claude Opus 5.5", reply: "A red slime." }, { kind: "unfinished", model: "Claude Opus 5.5" }, { kind: "unprompted" }],
  );
});
