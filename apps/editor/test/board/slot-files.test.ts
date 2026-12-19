import { test } from "node:test";
import assert from "node:assert/strict";
import { toSlotName } from "../../src/lib/board/doc.ts";
import type { BoardDoc } from "../../src/lib/board/doc.ts";
import { reduce } from "../../src/lib/board/reduce.ts";
import type { BoardAction } from "../../src/lib/board/reduce.ts";
import { slotFiles } from "../../src/lib/board/slot-files.ts";
import type { SlotFiles } from "../../src/lib/board/slot-files.ts";
import { inProcessClient } from "../support/in-process.ts";
import { art, board, id, sound, take } from "./support.ts";

const OFFICE = [
  `use("pico8")`,
  `sprite("desk", "8b", normals(0, 0, "69"))`,
  `anim("walk", { w: 1, h: 1, frames: 2 }, (c) => c.px(0, 0, c.frame ? "8" : "7"))`,
  `sprite("_leg", "8")`,
  `sheet("all", ["desk", "walk"])`,
].join("\n");
const LAMP = `use("pico8")\nsprite("lamp", "a")`;

const fill = (name: string, node: string, asset = name): BoardAction => ({ type: "slot/fill", name: toSlotName(name), node: id(node), asset });
const office = (...actions: Array<BoardAction>): BoardDoc =>
  actions.reduce(reduce, board([art("office", { source: OFFICE })], [art("lamp", { title: "a lamp", source: LAMP })], [art("broken", { source: `sprite("x", ` })]));

async function exported(doc: BoardDoc, names?: Array<string>, painting: (id: string) => boolean = () => false): Promise<Omit<SlotFiles, "files"> & { files: Array<string> }> {
  const { client } = inProcessClient();
  const { files, lines, skipped, written } = await slotFiles(client, doc, painting, names?.map((name) => ({ name: toSlotName(name) })));
  return { files: files.map((f) => f.path), lines, skipped, written };
}

test("every slot writes its asset's files named after the slot, inside the project's export folder; an empty slot is skipped as empty", async () => {
  const doc = office(fill("desk", "office"), fill("worker_walk", "office", "walk"), fill("tiles", "office", "all"), { type: "slot/add", name: toSlotName("chair"), kind: "art" }, { type: "export/folder", folder: "assets/office" });
  assert.deepEqual(await exported(doc), {
    files: [
      "assets/office/desk.png", "assets/office/desk_n.png",
      "assets/office/tiles.png", "assets/office/tiles.json", "assets/office/tiles.lua",
      "assets/office/worker_walk.png", "assets/office/worker_walk.json", "assets/office/worker_walk.lua",
    ],
    lines: ["sprite desk 2x1", "sheet all as tiles 3x2 (3 frames)", "anim walk as worker_walk 1x1 (2 frames, 250ms)"],
    skipped: [{ slot: "chair", why: "is empty" }],
    written: 3,
  });
});

test("slots named, in any case, write only theirs; a name that is no slot is skipped and said", async () => {
  const doc = office(fill("desk", "office"), fill("lamp", "lamp"), { type: "slot/add", name: toSlotName("chair"), kind: "art" });
  assert.deepEqual(await exported(doc, ["LAMP", "rug", "lamp"]), { files: ["lamp.png"], lines: ["sprite lamp 1x1"], skipped: [{ slot: "rug", why: "is not in Assets" }], written: 1 });
});

test("a slot whose node was deleted writes the art it kept; a slot whose node is still painting waits", async () => {
  const doc = office(fill("light", "lamp", "lamp"), fill("desk", "office"), { type: "node/remove", id: id("lamp") });
  assert.deepEqual(await exported(doc, undefined, (node) => node === "office"), {
    files: ["light.png"],
    lines: ["sprite lamp as light 1x1"],
    skipped: [{ slot: "desk", why: "is still painting" }],
    written: 1,
  });
});

test("a slot whose asset left its art, whose art does not load, or that names a part writes nothing and says why", async () => {
  const doc = office(fill("desk", "office"), fill("chair", "office"), fill("x", "broken"), fill("leg", "office", "_leg"));
  assert.deepEqual(await exported(doc), {
    files: ["desk.png", "desk_n.png"],
    lines: ["sprite desk 2x1"],
    skipped: [
      { slot: "chair", why: "names chair, which its art no longer exports" },
      { slot: "leg", why: "names _leg, which its art no longer exports" },
      { slot: "x", why: "did not build: art.js:1:13: Unexpected end of input" },
    ],
    written: 1,
  });
});

test("of two slots that would write one file, case ignored, the later writes none of its files", async () => {
  const doc = office(fill("desk", "office"), fill("DESK_n", "lamp", "lamp"), fill("lamp", "lamp"));
  assert.deepEqual(await exported(doc), {
    files: ["desk.png", "desk_n.png", "lamp.png"],
    lines: ["sprite desk 2x1", "sprite lamp 1x1"],
    skipped: [{ slot: "DESK_n", why: "writes DESK_n.png, which desk writes too" }],
    written: 2,
  });
});

test("a sound's slot writes its WAV as is, named after the slot, and a deleted sound's slot writes the copy it kept; a sound still working waits", async () => {
  const actions: Array<BoardAction> = [
    { type: "node/add", node: sound("coin", { take: take("t1", undefined, new Uint8Array([82, 73, 70, 70, 9])) }) },
    { type: "node/add", node: sound("laser", { take: take("t2", undefined, new Uint8Array([82, 73, 70, 70, 8])) }) },
    { type: "slot/fill", name: toSlotName("pickup"), node: id("coin") },
    { type: "slot/fill", name: toSlotName("zap"), node: id("laser") },
    { type: "node/remove", id: id("laser") },
    { type: "export/folder", folder: "sfx" },
  ];
  const doc = actions.reduce(reduce, office());
  const { client } = inProcessClient();
  const out = await slotFiles(client, doc, () => false);
  assert.deepEqual(out.files.map((f) => [f.path, [...f.bytes]]), [["sfx/pickup.wav", [82, 73, 70, 70, 9]], ["sfx/zap.wav", [82, 73, 70, 70, 8]]]);
  assert.deepEqual([out.lines, out.skipped], [["sound pickup.wav 0.3 s", "sound zap.wav 0.3 s"], []]);
  assert.deepEqual(await exported(doc, ["pickup"], (node) => node === "coin"), { files: [], lines: [], skipped: [{ slot: "pickup", why: "is still working" }], written: 0 });
});

test("an art slot and a sound slot of one name both write, different files, and a pick by kind writes only that one", async () => {
  const actions: Array<BoardAction> = [
    { type: "node/add", node: sound("coin_sound", { take: take("t1", undefined, new Uint8Array([82, 73, 70, 70, 9])) }) },
    { type: "slot/fill", name: toSlotName("lamp"), node: id("coin_sound") },
    fill("lamp", "lamp"),
    { type: "slot/add", name: toSlotName("rug"), kind: "sound" },
    { type: "slot/add", name: toSlotName("rug"), kind: "art" },
  ];
  const doc = actions.reduce(reduce, office());
  assert.deepEqual(await exported(doc), {
    files: ["lamp.png", "lamp.wav"],
    lines: ["sprite lamp 1x1", "sound lamp.wav 0.3 s"],
    skipped: [{ slot: "rug (art)", why: "is empty" }, { slot: "rug (sound)", why: "is empty" }],
    written: 2,
  });
  const { client } = inProcessClient();
  const one = await slotFiles(client, doc, () => false, [{ name: toSlotName("LAMP"), kind: "sound" }, { name: toSlotName("rug"), kind: "sound" }, { name: toSlotName("door"), kind: "art" }]);
  assert.deepEqual([one.files.map((f) => f.path), one.skipped, one.written], [["lamp.wav"], [{ slot: "door (art)", why: "is not in Assets" }, { slot: "rug (sound)", why: "is empty" }], 1]);
});
