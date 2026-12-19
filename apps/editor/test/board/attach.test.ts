import { test } from "node:test";
import assert from "node:assert/strict";
import { attachRefusal, attachedProblem, promptAttachments, promptPalette, toggleAttached } from "../../src/lib/board/attach.ts";
import { reduce } from "../../src/lib/board/reduce.ts";
import { FIRST_PAGE_ID as P1, toPageId } from "../../src/lib/board/doc.ts";
import { art, board, id, palette, paletteEdge, sound, style } from "./support.ts";

const doc = [style("look"), style("other")].reduce(
  (next, node) => reduce(next, { type: "node/add", node }),
  board([art("room")], [art("desk")], [art("chair")], [art("lamp")], [art("rug")], [art("plant")]),
);
const ids = (...names: Array<string>) => names.map(id);

test("a node is brought into a prompt, and let go of when it is brought in again", () => {
  assert.deepEqual(toggleAttached(doc, id("room"), [], id("desk"), P1), ids("desk"));
  assert.deepEqual(toggleAttached(doc, id("room"), ids("desk"), id("chair"), P1), ids("desk", "chair"));
  assert.deepEqual(toggleAttached(doc, id("room"), ids("desk", "chair"), id("desk"), P1), ids("chair"));
  assert.deepEqual(toggleAttached(doc, null, [], id("desk"), P1), ids("desk"));
});

test("the node a prompt is sent from, and one not on the board, are refused", () => {
  assert.deepEqual(toggleAttached(doc, id("room"), ids("desk"), id("room"), P1), ids("desk"));
  assert.deepEqual(toggleAttached(doc, id("room"), ids("desk"), id("gone"), P1), ids("desk"));
});

test("a prompt brings in one style: a second takes the place of the first, and a prompt from a style takes none", () => {
  assert.deepEqual(toggleAttached(doc, id("room"), ids("look", "desk"), id("other"), P1), ids("desk", "other"));
  assert.deepEqual(toggleAttached(doc, id("look"), ids("desk"), id("other"), P1), ids("desk"));
  assert.deepEqual(toggleAttached(doc, id("look"), [], id("desk"), P1), ids("desk"));
});

test("a prompt brings in at most four nodes; a style can still take the place of the one in", () => {
  assert.deepEqual(toggleAttached(doc, id("room"), ids("desk", "chair", "lamp", "rug"), id("plant"), P1), ids("desk", "chair", "lamp", "rug"));
  assert.deepEqual(toggleAttached(doc, id("room"), ids("desk", "chair", "lamp", "look"), id("other"), P1), ids("desk", "chair", "lamp", "other"));
});

test("a node deleted since it was brought in drops out, and frees its place", () => {
  const without = reduce(doc, { type: "node/remove", id: id("desk") });
  assert.deepEqual(promptAttachments(without, id("room"), ids("desk", "chair"), P1).map((n) => n.id), ids("chair"));
  assert.deepEqual(toggleAttached(without, id("room"), ids("desk", "chair", "lamp", "rug"), id("plant"), P1), ids("chair", "lamp", "rug", "plant"));
});

test("a prompt brings in the nodes other than its own, and no style when it is sent from one", () => {
  assert.deepEqual(promptAttachments(doc, id("room"), ids("desk", "room", "look"), P1).map((n) => n.id), ids("desk", "look"));
  assert.deepEqual(promptAttachments(doc, id("look"), ids("desk", "other"), P1).map((n) => n.id), ids("desk"));
  assert.deepEqual(promptAttachments(doc, null, ids("desk", "look"), P1).map((n) => n.id), ids("desk", "look"));
});

test("a list of nodes the composer would never build is refused with the reason", () => {
  assert.equal(attachedProblem(doc, id("room"), ids("desk", "look"), P1), null);
  assert.equal(attachedProblem(doc, null, ids("desk", "chair", "lamp", "look"), P1), null);
  assert.equal(attachedProblem(doc, id("room"), ids("desk", "gone", "lost"), P1), "gone, lost are not on the board");
  assert.equal(attachedProblem(doc, id("room"), ids("desk", "room"), P1), "the prompt is sent from room, so it does not bring it in as well");
  assert.equal(attachedProblem(doc, id("room"), ids("desk", "desk"), P1), "desk is brought in twice");
  assert.equal(attachedProblem(doc, id("room"), ids("desk", "chair", "lamp", "rug", "plant"), P1), "a prompt brings in at most 4 nodes");
  assert.equal(attachedProblem(doc, id("look"), ids("desk", "other"), P1), "the prompt is sent from style look, so it brings in no other style");
  assert.equal(attachedProblem(doc, id("room"), ids("look", "desk", "other"), P1), "a prompt brings in one style at most, and look and other are all styles");
});

const NPCS = toPageId("npcs");
const paged = [art("guard", {}, { x: 0, y: 0 }, NPCS), style("npc look", {}, { x: 0, y: 300 }, NPCS)].reduce(
  (next, node) => reduce(next, { type: "node/add", node }),
  reduce(doc, { type: "page/add", page: { id: NPCS, title: "NPCs" } }),
);

test("a prompt brings in only nodes of the page its nodes go on", () => {
  assert.deepEqual(toggleAttached(paged, id("room"), ids("desk"), id("guard"), P1), ids("desk"));
  assert.deepEqual(toggleAttached(paged, null, [], id("guard"), NPCS), ids("guard"));
  assert.deepEqual(promptAttachments(paged, id("room"), ids("desk", "guard", "npc look"), P1).map((n) => n.id), ids("desk"));
  assert.deepEqual(promptAttachments(paged, null, ids("desk", "guard", "npc look"), NPCS).map((n) => n.id), ids("guard", "npc look"));
  assert.equal(attachedProblem(paged, id("room"), ids("desk", "guard"), P1), 'guard is on page "NPCs", and the prompt\'s nodes go on page "Page 1": a prompt brings in only nodes of its own page');
  assert.equal(attachedProblem(paged, null, ids("guard", "npc look"), NPCS), null);
  const full = ids("desk", "chair", "lamp", "rug");
  assert.deepEqual(toggleAttached(paged, null, full, id("guard"), NPCS), ids("guard"), "nodes brought in on another page leave the list instead of filling it");
});

const painted = [palette("road"), palette("dusk"), palette("far", {}, undefined, toPageId("npcs"))].reduce(
  (next, node) => reduce(next, { type: "node/add", node }),
  reduce(doc, { type: "page/add", page: { id: toPageId("npcs"), title: "NPCs" } }),
);
const linked = reduce(painted, { type: "edge/add", edge: paletteEdge("road", "desk") });
const paletteId = (node: { id: string } | null) => node?.id ?? null;

test("a prompt's palette is the one it brings in, else the one it is sent from, else the one linked to the art it is sent from", () => {
  assert.deepEqual([
    paletteId(promptPalette(linked, id("desk"), ids("dusk", "chair"), P1)),
    paletteId(promptPalette(linked, id("road"), ids("chair"), P1)),
    paletteId(promptPalette(linked, id("desk"), ids("chair"), P1)),
    paletteId(promptPalette(linked, id("room"), ids("chair"), P1)),
    paletteId(promptPalette(linked, null, [], P1)),
  ], ["dusk", "road", "road", null, null]);
});

test("a prompt brings in one palette, a palette from another page is not brought in, and a prompt from a palette brings in no other", () => {
  assert.deepEqual(toggleAttached(painted, id("room"), ids("road", "desk"), id("dusk"), P1), ids("desk", "dusk"));
  assert.deepEqual(toggleAttached(painted, id("road"), ids("desk"), id("dusk"), P1), ids("desk"));
  assert.equal(paletteId(promptPalette(painted, null, ids("far"), P1)), null);
  assert.equal(attachedProblem(painted, id("road"), ids("dusk"), P1), "the prompt is sent from palette road, so it brings in no other palette");
  assert.equal(attachedProblem(painted, null, ids("road", "dusk"), P1), "a prompt brings in one palette at most, and road and dusk are all palettes");
});

test("the user is told why a sound is not brought into a prompt, and why a prompt from a sound brings in only a style", () => {
  const heard = [sound("beep"), sound("door"), palette("night")].reduce((next, node) => reduce(next, { type: "node/add", node }), doc);
  assert.equal(attachRefusal(heard, id("room"), id("beep")), "A sound cannot be brought into a prompt.");
  assert.equal(attachRefusal(heard, null, id("beep")), "A sound cannot be brought into a prompt.");
  assert.equal(attachRefusal(heard, id("beep"), id("desk")), "A prompt for a sound brings in only a style, not art.");
  assert.equal(attachRefusal(heard, id("beep"), id("night")), "A prompt for a sound brings in only a style, not a palette.");
  assert.deepEqual([attachRefusal(heard, id("beep"), id("look")), attachRefusal(heard, id("beep"), id("beep")), attachRefusal(heard, id("room"), id("desk")), attachRefusal(heard, id("room"), id("gone"))], [null, null, null, null]);
  assert.deepEqual(toggleAttached(heard, id("beep"), [], id("look"), P1), ids("look"));
  assert.deepEqual(toggleAttached(heard, id("beep"), [], id("desk"), P1), []);
});
