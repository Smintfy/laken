import { test } from "node:test";
import assert from "node:assert/strict";
import { toSlotName } from "../../src/lib/board/doc.ts";
import type { BoardDoc } from "../../src/lib/board/doc.ts";
import { reduce } from "../../src/lib/board/reduce.ts";
import type { BoardAction } from "../../src/lib/board/reduce.ts";
import { addChoices, checkSlotName, fillOf, nameList, pngSize, replaceQuestion, slotFill, thumbSize } from "../../src/components/board/slot-view.ts";
import { inProcessClient } from "../engine/support/in-process.ts";
import { art, board, id } from "./support.ts";

const fill = (name: string, node: string, asset = name): BoardAction => ({ type: "slot/fill", name: toSlotName(name), node: id(node), asset });
const office = (...actions: Array<BoardAction>): BoardDoc =>
  actions.reduce(reduce, board([art("office", { title: "Office v2" })], [art("lamp", { title: "A lamp" })]));
const notPainting = () => false;
/** Each slot's name and fill. */
const fills = (doc: BoardDoc, painting: (id: string) => boolean) => doc.slots.map((slot) => [slot.name, slotFill(doc, slot, painting)]);
/** The question before node lamp's assets of the names go into the slots of those names. */
const ask = (doc: BoardDoc, names: Array<string>) => replaceQuestion(doc, names.map((name) => ({ name: toSlotName(name), node: id("lamp"), asset: name })));

test("a typed slot name is trimmed, and refused in words when it is no file name or another slot has it in any case", () => {
  const doc = office({ type: "slot/add", name: toSlotName("Desk") });
  assert.deepEqual(
    ["  chair ", "", "   ", ".hidden", "a/b", "x".repeat(65), "desk", "Desk"].map((typed) => checkSlotName(doc, typed)),
    [
      { ok: true, name: "chair" },
      { ok: false, why: null },
      { ok: false, why: null },
      { ok: false, why: "Use letters, digits, _, -, . and spaces, not starting with a dot" },
      { ok: false, why: "Use letters, digits, _, -, . and spaces, not starting with a dot" },
      { ok: false, why: "Use at most 64 characters" },
      { ok: false, why: "Desk is already in Assets" },
      { ok: false, why: "Desk is already in Assets" },
    ],
  );
  assert.deepEqual(checkSlotName(doc, "desk", doc.slots[0]), { ok: true, name: "desk" });
});

test("a slot's fill says it is empty, names the art and the asset when it differs from the slot, the copy a deleted node left, painting, and lost art", () => {
  const doc = office(fill("desk", "office"), fill("worker_lamp", "lamp", "lamp"), { type: "slot/add", name: toSlotName("chair") });
  assert.deepEqual(fills(doc, (n) => n === "lamp"), [
    ["chair", { status: "empty", from: null }],
    ["desk", { status: "filled", from: "Office v2" }],
    ["worker_lamp", { status: "painting", from: "lamp · A lamp" }],
  ]);
  assert.deepEqual(fills(reduce(doc, { type: "node/remove", id: id("office") }), notPainting), [
    ["chair", { status: "empty", from: null }],
    ["desk", { status: "kept", from: "Kept from deleted “Office v2”" }],
    ["worker_lamp", { status: "filled", from: "lamp · A lamp" }],
  ]);
  const lost: BoardDoc = { ...doc, slots: [{ name: toSlotName("rug"), fill: { node: id("gone"), asset: "rug", kept: null } }] };
  assert.deepEqual(fills(lost, notPainting), [["rug", { status: "lost", from: null }]]);
});

test("adding a node's assets makes new slots, fills empty ones of any case, replaces other art, and leaves out names no slot can have", () => {
  const doc = office(fill("desk", "office"), fill("chair", "lamp", "lamp"), { type: "slot/add", name: toSlotName("Rug") });
  const choices = addChoices(doc, id("office"), ["desk", "chair", "rug", "walk", "my lamp!"]);
  assert.deepEqual(choices, [
    { asset: "desk", slot: "desk", does: "added" },
    { asset: "chair", slot: "chair", does: "replaces" },
    { asset: "rug", slot: "Rug", does: "fills" },
    { asset: "walk", slot: "walk", does: "new" },
    { asset: "my lamp!", does: "rename" },
  ]);
  assert.deepEqual(choices.map((c) => fillOf(c, id("office"))), [
    null,
    { name: "chair", node: "office", asset: "chair" },
    { name: "Rug", node: "office", asset: "rug" },
    { name: "walk", node: "office", asset: "walk" },
    null,
  ]);
});

test("replacing asks about each slot that holds other art, saying the board keeps that node or that undo brings a deleted node's copy back", () => {
  const doc = office(fill("desk", "office"), fill("chair", "lamp"), fill("rug", "office"), { type: "slot/add", name: toSlotName("walk") });
  assert.deepEqual(ask(doc, ["desk", "walk"]), { title: "Replace desk?", text: "desk holds “Office v2” now, and the board keeps that node." });
  assert.deepEqual(ask(doc, ["walk"]), null);
  assert.deepEqual(ask(reduce(doc, { type: "node/remove", id: id("office") }), ["desk", "chair", "rug"]), {
    title: "Replace desk and rug?",
    text: "desk holds a copy of “Office v2”, whose node was deleted. Undo brings the copy back. rug holds a copy of “Office v2”, whose node was deleted. Undo brings the copy back.",
  });
  const other = office(fill("chair", "office", "seat"));
  assert.deepEqual(ask(other, ["chair"]), { title: "Replace chair?", text: "chair holds seat of “Office v2” now, and the board keeps that node." });
});

test("a list of names reads as words, and stops naming after three", () => {
  assert.deepEqual([[], ["desk"], ["desk", "chair"], ["desk", "chair", "rug"], ["a", "b", "c", "d", "e"]].map(nameList), ["", "desk", "desk and chair", "desk, chair and rug", "a, b and 3 more"]);
});

test("a thumbnail enlarges art that fits by a whole number and fits larger art, from the size in its PNG", async () => {
  assert.deepEqual([thumbSize(8, 8), thumbSize(10, 4), thumbSize(20, 16), thumbSize(64, 32), thumbSize(200, 1)], [
    { width: 32, height: 32 },
    { width: 30, height: 12 },
    { width: 20, height: 16 },
    { width: 32, height: 16 },
    { width: 32, height: 1 },
  ]);
  const { client } = inProcessClient();
  const png = await client.exportAsset(`use("pico8")\nsprite("bar", "8b8")`, "bar", "png", 1);
  assert.deepEqual(pngSize(png.bytes), { w: 3, h: 1 });
});
