import { test } from "node:test";
import assert from "node:assert/strict";
import { toSlotName } from "../../src/lib/board/doc.ts";
import type { BoardDoc, SoundNode } from "../../src/lib/board/doc.ts";
import { reduce } from "../../src/lib/board/reduce.ts";
import type { BoardAction } from "../../src/lib/board/reduce.ts";
import { addChoices, checkSlotName, coarseOutline, fillOf, nameList, pngSize, replaceQuestion, slotFill, soundChoice, thumbSize } from "../../src/components/board/slot-view.ts";
import { inProcessClient } from "../support/in-process.ts";
import { art, board, id, sound, take } from "./support.ts";

const fill = (name: string, node: string, asset = name): BoardAction => ({ type: "slot/fill", name: toSlotName(name), node: id(node), asset });
const office = (...actions: Array<BoardAction>): BoardDoc =>
  actions.reduce(reduce, board([art("office", { title: "Office v2" })], [art("lamp", { title: "A lamp" })]));
const notPainting = () => false;
const fills = (doc: BoardDoc, painting: (id: string) => boolean) => doc.slots.map((slot) => [slot.name, slotFill(doc, slot, painting)]);
const ask = (doc: BoardDoc, names: Array<string>) => replaceQuestion(doc, names.map((name) => ({ name: toSlotName(name), node: id("lamp"), asset: name })));

test("a typed slot name is trimmed, and refused in words when it is no file name or another slot has it in any case", () => {
  const doc = office({ type: "slot/add", name: toSlotName("Desk"), kind: "art" });
  assert.deepEqual(
    ["  chair ", "", "   ", ".hidden", "a/b", "x".repeat(65), "desk", "Desk"].map((typed) => checkSlotName(doc, typed, "art")),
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
  assert.deepEqual(checkSlotName(doc, "desk", "art", doc.slots[0]), { ok: true, name: "desk" });
  assert.deepEqual(checkSlotName(doc, "desk", "sound"), { ok: true, name: "desk" });
});

test("a slot's fill says it is empty, names the art and the asset when it differs from the slot, the copy a deleted node left, painting, and lost art", () => {
  const doc = office(fill("desk", "office"), fill("worker_lamp", "lamp", "lamp"), { type: "slot/add", name: toSlotName("chair"), kind: "art" });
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
  const lost: BoardDoc = { ...doc, slots: [{ name: toSlotName("rug"), kind: "art", fill: { kind: "art", node: id("gone"), asset: "rug", kept: null } }] };
  assert.deepEqual(fills(lost, notPainting), [["rug", { status: "lost", from: null }]]);
});

test("adding a node's assets makes new slots, fills empty ones of any case, replaces other art, and leaves out names no slot can have", () => {
  const doc = office(fill("desk", "office"), fill("chair", "lamp", "lamp"), { type: "slot/add", name: toSlotName("Rug"), kind: "art" });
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
  const doc = office(fill("desk", "office"), fill("chair", "lamp"), fill("rug", "office"), { type: "slot/add", name: toSlotName("walk"), kind: "art" });
  assert.deepEqual(ask(doc, ["desk", "walk"]), { title: "Replace desk?", text: "desk holds “Office v2” now, and the board keeps that node." });
  assert.deepEqual(ask(doc, ["walk"]), null);
  assert.deepEqual(ask(reduce(doc, { type: "node/remove", id: id("office") }), ["desk", "chair", "rug"]), {
    title: "Replace desk and rug?",
    text: "desk holds a copy of “Office v2”, whose node was deleted. Undo brings the copy back. rug holds a copy of “Office v2”, whose node was deleted. Undo brings the copy back.",
  });
  const other = office(fill("chair", "office", "seat"));
  assert.deepEqual(ask(other, ["chair"]), { title: "Replace chair?", text: "chair holds seat of “Office v2” now, and the board keeps that node." });
});

const SOUNDS = (...actions: Array<BoardAction>): BoardDoc =>
  [sound("coin", { title: "Coin Pickup!", take: take("t1") }), sound("laser", { take: take("t2") })]
    .map((node): BoardAction => ({ type: "node/add", node }))
    .concat(actions)
    .reduce(reduce, board([art("office", { title: "Office v2" })]));
const soundNode = (doc: BoardDoc, name: string): SoundNode => { const node = doc.nodes[id(name)]; return node.kind === "sound" ? node : assert.fail(`${name} is no sound`); };
const coinIn = (doc: BoardDoc) => soundChoice(doc, soundNode(doc, "coin"));

test("a sound offers one slot named from its title, new, filling an empty one of either kind, added, or replacing another sound, never art", () => {
  assert.deepEqual(coinIn(SOUNDS()), { slot: "coin_pickup", does: "new" });
  assert.deepEqual(coinIn(SOUNDS({ type: "slot/add", name: toSlotName("Coin_Pickup"), kind: "art" })), { slot: "Coin_Pickup", does: "fills" });
  assert.deepEqual(coinIn(SOUNDS({ type: "slot/fill", name: toSlotName("coin_pickup"), node: id("coin") })), { slot: "coin_pickup", does: "added" });
  assert.deepEqual(coinIn(SOUNDS({ type: "slot/fill", name: toSlotName("coin_pickup"), node: id("laser") })), { slot: "coin_pickup", does: "replaces" });
  const held = SOUNDS({ type: "slot/fill", name: toSlotName("coin_pickup"), node: id("laser") }, fill("desk", "office"));
  assert.deepEqual(replaceQuestion(held, [{ name: toSlotName("coin_pickup"), node: id("coin") }, { name: toSlotName("desk"), node: id("coin") }]), {
    title: "Replace coin_pickup?",
    text: "coin_pickup holds “laser” now, and the board keeps that node.",
  });
  assert.deepEqual(replaceQuestion(held, [{ name: toSlotName("coin_pickup"), node: id("laser") }]), null);
  const art = SOUNDS(fill("coin_pickup", "office", "desk"));
  assert.deepEqual(coinIn(art), { slot: "coin_pickup", does: "new" });
  const both = reduce(art, { type: "slot/fill", name: toSlotName("coin_pickup"), node: id("laser") });
  assert.deepEqual(coinIn(both), { slot: "coin_pickup", does: "replaces" });
  assert.deepEqual(replaceQuestion(both, [{ name: toSlotName("coin_pickup"), node: id("coin") }]), {
    title: "Replace coin_pickup (sound)?",
    text: "coin_pickup (sound) holds “laser” now, and the board keeps that node.",
  });
  assert.deepEqual(addChoices(both, id("office"), ["coin_pickup", "desk"]), [{ asset: "coin_pickup", slot: "coin_pickup", does: "replaces" }, { asset: "desk", slot: "desk", does: "new" }]);
});

test("a sound's slot says the sound's title, working while a prompt runs, and the copy a deleted sound left", () => {
  const doc = SOUNDS({ type: "slot/fill", name: toSlotName("pickup"), node: id("coin") });
  assert.deepEqual(fills(doc, notPainting), [["pickup", { status: "filled", from: "Coin Pickup!" }]]);
  assert.deepEqual(fills(doc, (n) => n === "coin"), [["pickup", { status: "working", from: "Coin Pickup!" }]]);
  assert.deepEqual(fills(reduce(doc, { type: "node/remove", id: id("coin") }), notPainting), [["pickup", { status: "kept", from: "Kept from deleted “Coin Pickup!”" }]]);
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

test("a sound's thumb draws its outline in 16 bars, each the loudest of the four it covers", () => {
  const outline = Array.from({ length: 64 }, (_, i) => (i % 4 === 1 ? 1 - i / 64 : 0));
  assert.deepEqual(coarseOutline(outline), Array.from({ length: 16 }, (_, i) => 1 - (4 * i + 1) / 64));
  assert.deepEqual(coarseOutline([0.5, 0.25]), [0.5, 0.25]);
});
