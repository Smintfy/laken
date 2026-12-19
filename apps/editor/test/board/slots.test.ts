import { test } from "node:test";
import assert from "node:assert/strict";
import { exportFolderSchema, slotNameSchema, toSlotName } from "../../src/lib/board/doc.ts";
import type { BoardDoc, Slot } from "../../src/lib/board/doc.ts";
import { findSlot, settleSlots, slotHeld, slotsByNode, withSlot } from "../../src/lib/board/slots.ts";
import { art, board, id } from "./support.ts";

const preview = { asset: "desk", w: 1, h: 1, png: new Uint8Array([1]) };
const empty = (name: string): Slot => ({ name: toSlotName(name), kind: "art", fill: null });
const filled = (name: string, node: string, asset = name): Slot => ({ name: toSlotName(name), kind: "art", fill: { kind: "art", node: id(node), asset, kept: null } });
const kept = { title: "old desk", source: `sprite("desk", "1")`, preview: null };
const copied = (name: string, node: string, asset = name): Slot => ({ name: toSlotName(name), kind: "art", fill: { kind: "art", node: id(node), asset, kept } });

test("a slot name is a file name Laken writes: no leading dot, no separators, at most 64 characters", () => {
  assert.equal(toSlotName("worker walk-2.v1"), "worker walk-2.v1");
  for (const name of ["", ".hidden", "../desk", "assets/desk", String.raw`a\b`, "desk:1", "é", "x".repeat(65)]) {
    assert.equal(slotNameSchema.safeParse(name).success, false, name);
  }
  assert.equal(slotNameSchema.safeParse("x".repeat(64)).success, true);
});

test("an export folder is the export folder itself or a relative path of file names", () => {
  assert.deepEqual(["", "assets", "assets/sprites", "my game/art 2"].map((f) => exportFolderSchema.safeParse(f).success), [true, true, true, true]);
  assert.deepEqual(["/assets", "assets/", "assets//sprites", "../assets", "assets/../..", "./assets"].map((f) => exportFolderSchema.safeParse(f).success), [false, false, false, false, false, false]);
});

test("slots keep slot-name order as they come: numbers by value, case ignored; a name in another case takes the slot's place", () => {
  const slots = ["desk10", "desk2", "Chair", "desk", "chair_1"].reduce<Array<Slot>>((all, name) => withSlot(all, empty(name)), []);
  assert.deepEqual(slots.map((s) => s.name), ["Chair", "chair_1", "desk", "desk2", "desk10"]);
  assert.deepEqual(withSlot(slots, filled("DESK", "n")).map((s) => s.name), ["Chair", "chair_1", "DESK", "desk2", "desk10"]);
  const doc: BoardDoc = { ...board(), slots };
  assert.deepEqual([findSlot(doc, "CHAIR", "art"), findSlot(doc, "CHAIR", "sound"), findSlot(doc, "lamp", "art")], [empty("Chair"), undefined, undefined]);
});

test("a fill reads its node's art while the node is on the board, else the copy it kept, else nothing", () => {
  const doc: BoardDoc = { ...board([art("desk", { title: "a desk", source: `sprite("desk", "2")`, preview })]), slots: [] };
  assert.deepEqual(slotHeld(doc, { kind: "art", node: id("desk"), asset: "desk", kept: null }), { kind: "art", node: doc.nodes[id("desk")], title: "a desk", source: `sprite("desk", "2")`, preview });
  assert.deepEqual(slotHeld(doc, { kind: "art", node: id("gone"), asset: "desk", kept }), { kind: "art", node: null, ...kept });
  assert.equal(slotHeld(doc, { kind: "art", node: id("gone"), asset: "desk", kept: null }), null);
});

test("each node on the board names the slots it is behind; an empty slot or a kept copy names no node", () => {
  const doc: BoardDoc = {
    ...board([art("desk")], [art("hero")]),
    slots: [filled("chair", "desk"), filled("desk", "desk"), empty("lamp"), copied("old", "gone", "desk"), filled("worker", "hero", "walk")],
  };
  assert.deepEqual([...slotsByNode(doc)], [[id("desk"), ["chair", "desk"]], [id("hero"), ["worker"]]]);
});

test("settling a restored board gives each slot whose node is leaving a copy of the art that node has now, and nothing else changes", () => {
  const live: BoardDoc = { ...board([art("desk", { title: "a desk v2", source: "v2", preview })], [art("lamp")]), slots: [filled("desk", "desk")] };
  const restored: BoardDoc = { ...board([art("lamp")]), slots: [copied("desk", "desk"), filled("light", "lamp")] };
  const settled = settleSlots(restored, live);
  assert.deepEqual(settled.slots, [{ name: "desk", kind: "art", fill: { kind: "art", node: "desk", asset: "desk", kept: { title: "a desk v2", source: "v2", preview } } }, filled("light", "lamp")]);
  assert.equal(settled.nodes, restored.nodes);
  assert.equal(settleSlots(live, restored), live);
});
