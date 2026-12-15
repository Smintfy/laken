import { test } from "node:test";
import assert from "node:assert/strict";
import { promptAttachments, toggleAttached } from "../../src/lib/board/attach.ts";
import { reduce } from "../../src/lib/board/reduce.ts";
import { art, board, id, style } from "./support.ts";

const doc = [style("look"), style("other")].reduce(
  (next, node) => reduce(next, { type: "node/add", node }),
  board([art("room")], [art("desk")], [art("chair")], [art("lamp")], [art("rug")], [art("plant")]),
);
const ids = (...names: Array<string>) => names.map(id);

test("a node is brought into a prompt, and let go of when it is brought in again", () => {
  assert.deepEqual(toggleAttached(doc, id("room"), [], id("desk")), ids("desk"));
  assert.deepEqual(toggleAttached(doc, id("room"), ids("desk"), id("chair")), ids("desk", "chair"));
  assert.deepEqual(toggleAttached(doc, id("room"), ids("desk", "chair"), id("desk")), ids("chair"));
  assert.deepEqual(toggleAttached(doc, null, [], id("desk")), ids("desk"));
});

test("the node a prompt is sent from, and one not on the board, are refused", () => {
  assert.deepEqual(toggleAttached(doc, id("room"), ids("desk"), id("room")), ids("desk"));
  assert.deepEqual(toggleAttached(doc, id("room"), ids("desk"), id("gone")), ids("desk"));
});

test("a prompt brings in one style: a second takes the place of the first, and a prompt from a style takes none", () => {
  assert.deepEqual(toggleAttached(doc, id("room"), ids("look", "desk"), id("other")), ids("desk", "other"));
  assert.deepEqual(toggleAttached(doc, id("look"), ids("desk"), id("other")), ids("desk"));
  assert.deepEqual(toggleAttached(doc, id("look"), [], id("desk")), ids("desk"));
});

test("a prompt brings in at most four nodes; a style can still take the place of the one in", () => {
  assert.deepEqual(toggleAttached(doc, id("room"), ids("desk", "chair", "lamp", "rug"), id("plant")), ids("desk", "chair", "lamp", "rug"));
  assert.deepEqual(toggleAttached(doc, id("room"), ids("desk", "chair", "lamp", "look"), id("other")), ids("desk", "chair", "lamp", "other"));
});

test("a node deleted since it was brought in drops out, and frees its place", () => {
  const without = reduce(doc, { type: "node/remove", id: id("desk") });
  assert.deepEqual(promptAttachments(without, id("room"), ids("desk", "chair")).map((n) => n.id), ids("chair"));
  assert.deepEqual(toggleAttached(without, id("room"), ids("desk", "chair", "lamp", "rug"), id("plant")), ids("chair", "lamp", "rug", "plant"));
});

test("a prompt brings in the nodes other than its own, and no style when it is sent from one", () => {
  assert.deepEqual(promptAttachments(doc, id("room"), ids("desk", "room", "look")).map((n) => n.id), ids("desk", "look"));
  assert.deepEqual(promptAttachments(doc, id("look"), ids("desk", "other")).map((n) => n.id), ids("desk"));
  assert.deepEqual(promptAttachments(doc, null, ids("desk", "look")).map((n) => n.id), ids("desk", "look"));
});
