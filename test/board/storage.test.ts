import { test } from "node:test";
import assert from "node:assert/strict";
import { EMPTY_BOARD, toSlotName } from "../../src/lib/board/doc.ts";
import type { BoardDoc } from "../../src/lib/board/doc.ts";
import { reduce } from "../../src/lib/board/reduce.ts";
import type { BoardAction } from "../../src/lib/board/reduce.ts";
import { boardState, diffBoards, legacyBoard, parseBoard, writesFor } from "../../src/lib/board/storage.ts";
import type { BoardState } from "../../src/lib/board/storage.ts";
import { art, baseEdge, board, componentEdge, id, say, style, styleEdge, styled, usesEdge } from "./support.ts";

const saved: BoardState = { doc: board([art("a", { turn: [say("user", "hi")] })], [art("b"), "a"]), viewport: null };

test("nothing changed: nothing to write", () => {
  assert.equal(diffBoards(saved, saved), null);
  assert.equal(diffBoards(saved, { ...saved, doc: reduce(saved.doc, { type: "node/move", id: id("a"), position: { x: 0, y: 0 } }) }), null);
});

test("a moved node writes that node without its turn, and no turn", () => {
  const next = { ...saved, doc: reduce(saved.doc, { type: "node/move", id: id("a"), position: { x: 9, y: 9 } }) };
  assert.deepEqual(diffBoards(saved, next), {
    meta: undefined,
    nodes: [{ id: "a", kind: "art", position: { x: 9, y: 9 }, data: { title: "a", source: "", component: false, unseen: false, preview: null, built: null, lastRun: null, wrote: null } }],
    turns: [],
    remove: [],
    slots: [],
    unslot: [],
  });
});

test("a new turn writes the node and its turn; a new node writes both", () => {
  const turn = [say("user", "draw"), say("assistant", "done")];
  const next = { ...saved, doc: reduce(saved.doc, { type: "art/patch", id: id("b"), patch: { turn } }) };
  const writes = diffBoards(saved, next);
  assert.deepEqual([writes?.nodes.map((n) => n.id), writes?.turns, writes?.meta], [["b"], [{ id: "b", turn, inherited: [], versions: [] }], undefined]);

  const added = { ...saved, doc: reduce(saved.doc, { type: "node/add", node: art("c") }) };
  assert.deepEqual(diffBoards(saved, added)?.turns, [{ id: "c", turn: [], inherited: [], versions: [] }]);
});

test("a removal deletes the node and writes the edges that are left; the node made from it keeps what it was built on through a save and a load", () => {
  const next = { ...saved, doc: reduce(saved.doc, { type: "node/remove", id: id("a") }) };
  const writes = diffBoards(saved, next);
  assert.deepEqual(writes, {
    meta: { title: "Untitled", edges: [], viewport: null, exportFolder: "" },
    nodes: [{ id: "b", kind: "art", position: { x: 0, y: 0 }, data: { title: "b", source: "", component: false, unseen: false, preview: null, built: null, lastRun: null, wrote: null } }],
    turns: [{ id: "b", turn: [], inherited: [say("user", "hi")], versions: [] }],
    remove: ["a"],
    slots: [],
    unslot: [],
  });
  assert.deepEqual(parseBoard({ meta: writes?.meta, nodes: writes?.nodes ?? [], turns: writes?.turns ?? [], slots: [] })?.nodes, [art("b", { turn: [], inherited: [say("user", "hi")] })]);
});

test("a rename or a new viewport writes only the meta record", () => {
  const viewport = { x: 1, y: 2, zoom: 1.5 };
  assert.deepEqual(diffBoards(saved, { ...saved, viewport }), { meta: { title: "Untitled", edges: saved.doc.edges, viewport, exportFolder: "" }, nodes: [], turns: [], remove: [], slots: [], unslot: [] });
  assert.deepEqual(diffBoards(saved, { ...saved, doc: reduce(saved.doc, { type: "board/rename", title: "Cats" }) })?.meta?.title, "Cats");
});

const png = new Uint8Array([1, 2, 3]);
const stored = (node: string, data: object = {}) => ({ id: node, kind: "art", position: { x: 0, y: 0 }, data: { title: node, source: "", unseen: false, preview: null, built: null, wrote: null, ...data } });

test("a loaded board joins each node with its turn, and trusts nothing that does not fit", () => {
  const a = stored("a", { preview: { asset: "cat", w: 1, h: 1, png }, built: { assets: 1, errors: 0 } }), b = stored("b");
  const board = parseBoard({
    meta: { title: "Cats", edges: [baseEdge("a", "b"), { id: "junk" }], viewport: { x: 1, y: 2, zoom: 1 } },
    nodes: [
      a,
      b,
      stored("bad", { source: 7 }),
      { id: "kind", kind: "filter", position: { x: 0, y: 0 }, data: {} },
    ],
    turns: [{ id: "a", turn: [say("user", "draw a cat")] }, { id: "b", turn: "nope" }],
    slots: [],
  });
  assert.deepEqual(board, {
    title: "Cats",
    edges: [baseEdge("a", "b")],
    viewport: { x: 1, y: 2, zoom: 1 },
    slots: [],
    exportFolder: "",
    nodes: [{ ...a, data: { ...a.data, component: false, lastRun: null, turn: [say("user", "draw a cat")], inherited: [], versions: [] } }, { ...b, data: { ...b.data, component: false, lastRun: null, turn: [], inherited: [], versions: [] } }],
  });
});

const kept = (nodes: Array<unknown>, turns: Array<unknown>) => parseBoard({ meta: undefined, nodes, turns, slots: [] })?.nodes.map((n) => (n.kind === "art" ? [n.data.versions, n.data.wrote] : null));

test("the art a node had and who wrote its art are written when they change and read back; records saved before have none", () => {
  const versions = [{ source: "old", by: null, at: null }, { source: "mid", by: "model" as const, at: 5 }];
  const next = { ...saved, doc: reduce(saved.doc, { type: "art/patch", id: id("b"), patch: { source: "new", versions, wrote: { by: "agent", at: 9 } } }) };
  const writes = diffBoards(saved, next);
  assert.deepEqual([writes?.nodes.map((n) => n.data), writes?.turns.map((t) => t.versions)], [
    [{ title: "b", source: "new", component: false, unseen: false, preview: null, built: null, lastRun: null, wrote: { by: "agent", at: 9 } }],
    [versions],
  ]);
  assert.deepEqual(kept(writes?.nodes ?? [], writes?.turns ?? []), [[versions, { by: "agent", at: 9 }]]);
  const before = { ...stored("b"), data: { title: "b", source: "", unseen: false, preview: null, built: null } };
  assert.deepEqual(kept([before], [{ id: "b", turn: [] }]), [[[], null]]);
});

test("what a node was built on is read back with its turn; a turn saved before nodes kept it reads as built on nothing", () => {
  const board = parseBoard({
    meta: { title: "t", edges: [], viewport: null },
    nodes: [stored("hat"), stored("dog")],
    turns: [{ id: "hat", turn: [say("user", "a hat")], inherited: [say("user", "a cat")] }, { id: "dog", turn: [say("user", "a dog")] }],
    slots: [],
  });
  assert.deepEqual(board?.nodes, [art("hat", { turn: [say("user", "a hat")], inherited: [say("user", "a cat")] }), art("dog", { turn: [say("user", "a dog")], inherited: [] })]);
});

test("how a node's last run ended is written with the node and read back", () => {
  const failed = { outcome: "failed", started: 5, ended: 9, error: "Overloaded." } as const;
  const writes = diffBoards(saved, { ...saved, doc: reduce(saved.doc, { type: "art/patch", id: id("b"), patch: { lastRun: failed } }) });
  assert.deepEqual([writes?.nodes.map((n) => n.kind === "art" && n.data.lastRun), writes?.turns], [[failed], []]);
  assert.deepEqual(parseBoard({ meta: writes?.meta, nodes: writes?.nodes ?? [], turns: [], slots: [] })?.nodes.map((n) => n.kind === "art" && n.data.lastRun), [failed]);
});

test("a node saved before Laken kept a run's outcome reads back with none; a record that does not fit loses only itself", () => {
  const board = parseBoard({
    meta: { title: "t", edges: [], viewport: null },
    nodes: [stored("old"), stored("odd", { lastRun: { outcome: "failed", started: 5 } }), stored("cut", { lastRun: { outcome: "running", started: 5 } })],
    turns: [],
    slots: [],
  });
  assert.deepEqual(board?.nodes.map((n) => [n.id, n.kind === "art" && n.data.lastRun]), [["old", null], ["odd", null], ["cut", { outcome: "running", started: 5 }]]);
});

test("marking a component writes only that node, without its turn, and reads back; a node saved before components, or with a mark that does not fit, is none", () => {
  const writes = diffBoards(saved, { ...saved, doc: reduce(saved.doc, { type: "art/component", id: id("b"), component: true }) });
  assert.deepEqual([writes?.meta, writes?.nodes.map((n) => [n.id, n.kind === "art" && n.data.component]), writes?.turns], [undefined, [["b", true]], []]);
  assert.deepEqual(parseBoard({ meta: undefined, nodes: writes?.nodes ?? [], turns: [], slots: [] })?.nodes.map((n) => n.kind === "art" && n.data.component), [true]);
  const board = parseBoard({ meta: undefined, nodes: [stored("old"), stored("odd", { component: "yes" })], turns: [], slots: [] });
  assert.deepEqual(board?.nodes.map((n) => [n.id, n.kind === "art" && n.data.component]), [["old", false], ["odd", false]]);
});

test("a node whose lineage points at a missing node is dropped, with everything made from it", () => {
  const board = parseBoard({
    meta: { title: "t", edges: [baseEdge("gone", "b"), baseEdge("b", "c"), baseEdge("a", "d")], viewport: null },
    nodes: [stored("a"), stored("b"), stored("c"), stored("d")],
    turns: [],
    slots: [],
  });
  assert.deepEqual([board?.nodes.map((n) => n.id), board?.edges], [["a", "d"], [baseEdge("a", "d")]]);
});

test("a slot whose node is dropped with its lineage keeps a copy of that node's art", () => {
  const board = parseBoard({
    meta: { title: "t", edges: [baseEdge("gone", "b")], viewport: null },
    nodes: [stored("b", { source: "sprite('desk', '1')" })],
    turns: [],
    slots: [{ name: "desk", fill: { node: "b", asset: "desk", kept: null } }],
  });
  assert.deepEqual([board?.nodes, board?.slots], [[], [{ name: "desk", fill: { node: "b", asset: "desk", kept: { title: "b", source: "sprite('desk', '1')", preview: null } } }]]);
});

test("a style and the edge into the piece drawn in it are written and read back; a style has no turn", () => {
  const look = { title: "Kairosoft", text: "16x16, black outline" };
  const writes = diffBoards({ doc: EMPTY_BOARD, viewport: null }, { doc: styled(look), viewport: null });
  assert.deepEqual(writes, {
    meta: { title: "Untitled", edges: [styleEdge("look", "chef")], viewport: null, exportFolder: "" },
    nodes: [
      { id: "look", kind: "style", position: { x: 0, y: 0 }, data: look },
      { id: "chef", kind: "art", position: { x: 304, y: 0 }, data: { title: "chef", source: "", component: false, unseen: false, preview: null, built: null, lastRun: null, wrote: null } },
    ],
    turns: [{ id: "chef", turn: [], inherited: [], versions: [] }],
    remove: [],
    slots: [],
    unslot: [],
  });
  assert.deepEqual(parseBoard({ meta: writes?.meta, nodes: writes?.nodes ?? [], turns: writes?.turns ?? [], slots: [] }), {
    title: "Untitled",
    edges: [styleEdge("look", "chef")],
    viewport: null,
    slots: [],
    exportFolder: "",
    nodes: [style("look", look), art("chef", {}, { x: 304, y: 0 })],
  });
});

/** `records` as IndexedDB keeps them: each tagged with its project. */
const tagged = <T extends object>(records: Array<T>) => records.map((record) => ({ ...record, project: "game-a" }));

test("records tagged with the project they are kept under read back without the tag", () => {
  const writes = writesFor({ title: "Cats", edges: [styleEdge("look", "chef")], viewport: null, slots: [], exportFolder: "", nodes: [style("look"), art("chef", { turn: [say("user", "a chef")] })] });
  assert.deepEqual(parseBoard({ meta: writes.meta, nodes: tagged(writes.nodes), turns: tagged(writes.turns), slots: tagged(writes.slots) })?.nodes, [style("look"), art("chef", { turn: [say("user", "a chef")] })]);
});

test("art drawn in a style that is gone stays, without the edge; a style record that does not fit is dropped", () => {
  const board = parseBoard({
    meta: { title: "t", edges: [styleEdge("gone", "a"), styleEdge("bad", "b")], viewport: null },
    nodes: [stored("a"), stored("b"), { id: "bad", kind: "style", position: { x: 0, y: 0 }, data: { title: "bad", text: 7 } }],
    turns: [],
    slots: [],
  });
  assert.deepEqual([board?.nodes.map((n) => n.id), board?.edges], [["a", "b"], []]);
});

test("art brought in from two nodes is written and read back; a second edge into an input that takes one is dropped", () => {
  const doc = reduce(board([art("desk")], [art("lamp")], [art("room")]), { type: "node/add", node: art("lit"), edges: [baseEdge("room", "lit"), usesEdge("desk", "lit"), usesEdge("lamp", "lit")] });
  const writes = diffBoards({ doc: EMPTY_BOARD, viewport: null }, { doc, viewport: null });
  const edges = [baseEdge("room", "lit"), usesEdge("desk", "lit"), usesEdge("lamp", "lit")];
  assert.deepEqual(writes?.meta?.edges, edges);
  const read = parseBoard({ meta: { ...writes?.meta, edges: [...edges, { ...usesEdge("desk", "lit"), id: "again" }, baseEdge("desk", "lit")] }, nodes: writes?.nodes ?? [], turns: writes?.turns ?? [], slots: [] });
  assert.deepEqual([read?.nodes.map((n) => n.id), read?.edges], [["desk", "lamp", "room", "lit"], edges]);
});

test("a new piece's edge from its component is written and read back; with the component gone, the piece stays without it", () => {
  const doc = reduce(board([art("hero", { component: true })]), { type: "node/add", node: art("knight"), edges: [componentEdge("hero", "knight")] });
  const writes = diffBoards({ doc: EMPTY_BOARD, viewport: null }, { doc, viewport: null });
  const read = parseBoard({ meta: writes?.meta, nodes: writes?.nodes ?? [], turns: writes?.turns ?? [], slots: [] });
  assert.deepEqual([read?.nodes, read?.edges], [[art("hero", { component: true }), art("knight")], [componentEdge("hero", "knight")]]);
  const alone = parseBoard({ meta: writes?.meta, nodes: writes?.nodes.filter((n) => n.id !== id("hero")) ?? [], turns: writes?.turns ?? [], slots: [] });
  assert.deepEqual([alone?.nodes, alone?.edges], [[art("knight")], []]);
});

test("a board saved before nodes could be brought into a prompt reads back unchanged", () => {
  const meta = { title: "Old", edges: [baseEdge("a", "b"), styleEdge("look", "b")], viewport: { x: 0, y: 0, zoom: 1 } };
  const look = { id: "look", kind: "style", position: { x: 0, y: 300 }, data: { title: "Kairosoft", text: "16x16" } };
  assert.deepEqual(parseBoard({ meta, nodes: [stored("a"), stored("b"), look], turns: [{ id: "b", turn: [say("user", "hat")] }], slots: [] }), {
    ...meta,
    slots: [],
    exportFolder: "",
    nodes: [art("a"), art("b", { turn: [say("user", "hat")] }), style("look", { title: "Kairosoft", text: "16x16" }, { x: 0, y: 300 })],
  });
});

test("no records is no board; a damaged meta record still gives the nodes", () => {
  assert.equal(parseBoard({ meta: undefined, nodes: [], turns: [], slots: [] }), null);
  const board = parseBoard({ meta: "garbage", nodes: [stored("a")], turns: [], slots: [] });
  assert.deepEqual([board?.title, board?.edges, board?.viewport, board?.nodes.map((n) => n.id)], ["Untitled", [], null, ["a"]]);
});

test("the old studio's file becomes one unseen node; an empty or unreadable one is not imported", () => {
  const board = legacyBoard(JSON.stringify({ title: "Slime", source: `sprite("a", "8")` }));
  assert.equal(board?.nodes.length, 1);
  const [node] = board.nodes;
  assert.deepEqual({ ...board, nodes: [{ ...node, id: "" }] }, {
    title: "Untitled", edges: [], viewport: null, slots: [], exportFolder: "",
    nodes: [{ id: "", kind: "art", position: { x: 0, y: 0 }, data: { title: "Slime", source: `sprite("a", "8")`, turn: [], inherited: [], component: false, unseen: true, preview: null, built: null, versions: [], lastRun: null, wrote: null } }],
  });
  assert.deepEqual(writesFor(board), {
    meta: { title: "Untitled", edges: [], viewport: null, exportFolder: "" },
    nodes: [{ id: node.id, kind: "art", position: { x: 0, y: 0 }, data: { title: "Slime", source: `sprite("a", "8")`, component: false, unseen: true, preview: null, built: null, lastRun: null, wrote: null } }],
    turns: [{ id: node.id, turn: [], inherited: [], versions: [] }],
    remove: [],
    slots: [],
    unslot: [],
  }, "the import is written whole, so it survives a later save that writes only what changed");
  assert.deepEqual([legacyBoard(null), legacyBoard(JSON.stringify({ title: "x", source: "" })), legacyBoard("{oops")], [null, null, null]);
});

test("a loaded board becomes the document the store holds", () => {
  const { doc } = boardState(parseBoard({ meta: { title: "t", edges: [baseEdge("a", "b")], viewport: null }, nodes: [stored("a"), stored("b")], turns: [], slots: [] })!);
  assert.deepEqual([Object.keys(doc.nodes), doc.edges], [["a", "b"], [baseEdge("a", "b")]]);
});

/** `doc` after each action, as the board's user makes them. */
const after = (doc: BoardDoc, ...actions: Array<BoardAction>) => actions.reduce(reduce, doc);
const desk = toSlotName("desk");

test("a slot added, filled, renamed or removed writes only that slot or deletes it by name; a new export folder writes the meta record", () => {
  const filled = { ...saved, doc: after(saved.doc, { type: "slot/add", name: toSlotName("lamp") }, { type: "slot/fill", name: desk, node: id("a"), asset: "desk" }) };
  assert.deepEqual(diffBoards(saved, filled), {
    meta: undefined, nodes: [], turns: [], remove: [],
    slots: [{ name: "desk", fill: { node: "a", asset: "desk", kept: null } }, { name: "lamp", fill: null }],
    unslot: [],
  });
  const renamed = { ...filled, doc: after(filled.doc, { type: "slot/rename", name: desk, to: toSlotName("Desk") }, { type: "slot/remove", name: toSlotName("lamp") }) };
  assert.deepEqual(diffBoards(filled, renamed), { meta: undefined, nodes: [], turns: [], remove: [], slots: [{ name: "Desk", fill: { node: "a", asset: "desk", kept: null } }], unslot: ["desk", "lamp"] });
  const moved = { ...renamed, doc: after(renamed.doc, { type: "export/folder", folder: "assets/sprites" }) };
  assert.deepEqual(diffBoards(renamed, moved), { meta: { title: "Untitled", edges: saved.doc.edges, viewport: null, exportFolder: "assets/sprites" }, nodes: [], turns: [], remove: [], slots: [], unslot: [] });
});

test("a node removed from behind a slot is deleted, and its slot is written with the copy it keeps", () => {
  const filled = { ...saved, doc: after(saved.doc, { type: "slot/fill", name: desk, node: id("b"), asset: "desk" }) };
  const writes = diffBoards(filled, { ...filled, doc: after(filled.doc, { type: "node/remove", id: id("b") }) });
  assert.deepEqual([writes?.remove, writes?.slots, writes?.unslot], [["b"], [{ name: "desk", fill: { node: "b", asset: "desk", kept: { title: "b", source: "", preview: null } } }], []]);
});

test("a board with slots and an export folder is written whole and reads back the same", () => {
  const doc = after(board([art("desk", { source: "d" })], [art("lamp")]), { type: "slot/fill", name: toSlotName("lamp"), node: id("lamp"), asset: "glow" }, { type: "slot/fill", name: desk, node: id("desk"), asset: "desk" }, { type: "slot/add", name: toSlotName("chair") }, { type: "node/remove", id: id("desk") }, { type: "export/folder", folder: "art" });
  const stored = { title: doc.title, edges: [...doc.edges], nodes: Object.values(doc.nodes), slots: [...doc.slots], exportFolder: doc.exportFolder, viewport: null };
  const writes = writesFor(stored);
  assert.deepEqual([writes.meta?.exportFolder, writes.slots.map((slot) => slot.name), writes.unslot], ["art", ["chair", "desk", "lamp"], []]);
  assert.deepEqual(parseBoard({ meta: writes.meta, nodes: tagged(writes.nodes), turns: tagged(writes.turns), slots: tagged(writes.slots) }), stored);
});

test("slots read back as the document holds them: a fill reads a node on the board, a node gone leaves its copy or an empty slot, and records that do not fit go", () => {
  const kept = { title: "old desk", source: "d0", preview: null };
  const board = parseBoard({
    meta: { title: "t", edges: [], viewport: null, exportFolder: "../out" },
    nodes: [stored("desk"), { id: "look", kind: "style", position: { x: 0, y: 0 }, data: { title: "look", text: "" } }],
    turns: [],
    slots: [
      { name: "lamp", fill: { node: "gone", asset: "lamp", kept: null }, project: "game-a" },
      { name: "desk", fill: { node: "desk", asset: "desk", kept } },
      { name: "chair10", fill: { node: "gone", asset: "chair", kept } },
      { name: "chair2", fill: null },
      { name: "Desk", fill: null },
      { name: "styled", fill: { node: "look", asset: "x", kept: null } },
      { name: "../escape", fill: null },
      { name: "nameless", fill: { node: "desk", asset: "", kept: null } },
      { name: "rug" },
    ],
  });
  assert.deepEqual([board?.exportFolder, board?.slots], ["", [
    { name: "chair2", fill: null },
    { name: "chair10", fill: { node: "gone", asset: "chair", kept } },
    { name: "desk", fill: { node: "desk", asset: "desk", kept: null } },
    { name: "lamp", fill: null },
    { name: "styled", fill: null },
  ]]);
});
