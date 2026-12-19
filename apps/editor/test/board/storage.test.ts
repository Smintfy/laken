import { test } from "node:test";
import assert from "node:assert/strict";
import { EMPTY_BOARD, FIRST_PAGE, FIRST_PAGE_ID, toPageId, toSlotName } from "../../src/lib/board/doc.ts";
import type { BoardDoc } from "../../src/lib/board/doc.ts";
import { reduce } from "../../src/lib/board/reduce.ts";
import type { BoardAction } from "../../src/lib/board/reduce.ts";
import { boardState, diffBoards, legacyBoard, parseBoard, storedBoard, writesFor } from "../../src/lib/board/storage.ts";
import type { BoardState } from "../../src/lib/board/storage.ts";
import { art, baseEdge, board, componentEdge, id, say, style, styleEdge, styled, usesEdge } from "./support.ts";

const ONE_PAGE = { pages: [FIRST_PAGE], viewports: {}, page: FIRST_PAGE_ID };
const NO_VIEW = { viewports: {}, page: FIRST_PAGE_ID };

const saved: BoardState = { doc: board([art("a", { turn: [say("user", "hi")] })], [art("b"), "a"]), ...NO_VIEW };

test("nothing changed: nothing to write", () => {
  assert.equal(diffBoards(saved, saved), null);
  assert.equal(diffBoards(saved, { ...saved, doc: reduce(saved.doc, { type: "node/move", id: id("a"), position: { x: 0, y: 0 } }) }), null);
});

test("a moved node writes that node without its turn, and no turn", () => {
  const next = { ...saved, doc: reduce(saved.doc, { type: "node/move", id: id("a"), position: { x: 9, y: 9 } }) };
  assert.deepEqual(diffBoards(saved, next), {
    meta: undefined,
    nodes: [{ id: "a", kind: "art", page: "page-1", position: { x: 9, y: 9 }, data: { title: "a", source: "", component: false, unseen: false, preview: null, built: null, lastRun: null, wrote: null, colors: null } }],
    turns: [],
    remove: [],
    slots: [],
    unslot: [],
    wavs: [],
    keptWavs: [],
    unkeep: [],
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
    meta: { title: "Untitled", edges: [], ...ONE_PAGE, exportFolder: "" },
    nodes: [{ id: "b", kind: "art", page: "page-1", position: { x: 0, y: 0 }, data: { title: "b", source: "", component: false, unseen: false, preview: null, built: null, lastRun: null, wrote: null, colors: null } }],
    turns: [{ id: "b", turn: [], inherited: [say("user", "hi")], versions: [] }],
    remove: ["a"],
    slots: [],
    unslot: [],
    wavs: [],
    keptWavs: [],
    unkeep: [],
  });
  assert.deepEqual(parseBoard({ meta: writes?.meta, nodes: writes?.nodes ?? [], turns: writes?.turns ?? [], slots: [] })?.nodes, [art("b", { turn: [], inherited: [say("user", "hi")] })]);
});

test("a rename, a page's new view or another page opened writes only the meta record", () => {
  const viewports = { [FIRST_PAGE_ID]: { x: 1, y: 2, zoom: 1.5 } };
  assert.deepEqual(diffBoards(saved, { ...saved, viewports }), { meta: { title: "Untitled", edges: saved.doc.edges, ...ONE_PAGE, viewports, exportFolder: "" }, nodes: [], turns: [], remove: [], slots: [], unslot: [], wavs: [], keptWavs: [], unkeep: [] });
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
    pages: [FIRST_PAGE],
    viewports: { "page-1": { x: 1, y: 2, zoom: 1 } },
    page: "page-1",
    slots: [],
    exportFolder: "",
    nodes: [{ ...a, page: "page-1", data: { ...a.data, component: false, lastRun: null, colors: null, turn: [say("user", "draw a cat")], inherited: [], versions: [] } }, { ...b, page: "page-1", data: { ...b.data, component: false, lastRun: null, colors: null, turn: [], inherited: [], versions: [] } }],
  });
});

const kept = (nodes: Array<unknown>, turns: Array<unknown>) => parseBoard({ meta: undefined, nodes, turns, slots: [] })?.nodes.map((n) => (n.kind === "art" ? [n.data.versions, n.data.wrote] : null));

test("the art a node had and who wrote its art are written when they change and read back; records saved before have none", () => {
  const versions = [{ source: "old", by: null, at: null }, { source: "mid", by: "model" as const, at: 5 }];
  const next = { ...saved, doc: reduce(saved.doc, { type: "art/patch", id: id("b"), patch: { source: "new", versions, wrote: { by: "agent", at: 9 } } }) };
  const writes = diffBoards(saved, next);
  assert.deepEqual([writes?.nodes.map((n) => n.data), writes?.turns.map((t) => t.versions)], [
    [{ title: "b", source: "new", component: false, unseen: false, preview: null, built: null, lastRun: null, wrote: { by: "agent", at: 9 }, colors: null }],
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
    slots: [{ name: "desk", fill: { kind: "art", node: "b", asset: "desk", kept: null } }],
  });
  assert.deepEqual([board?.nodes, board?.slots], [[], [{ name: "desk", kind: "art", fill: { kind: "art", node: "b", asset: "desk", kept: { title: "b", source: "sprite('desk', '1')", preview: null } } }]]);
});

test("a style and the edge into the piece drawn in it are written and read back; a style has no turn", () => {
  const look = { title: "Kairosoft", text: "16x16, black outline" };
  const writes = diffBoards({ doc: EMPTY_BOARD, ...NO_VIEW }, { doc: styled(look), ...NO_VIEW });
  assert.deepEqual(writes, {
    meta: { title: "Untitled", edges: [styleEdge("look", "chef")], ...ONE_PAGE, exportFolder: "" },
    nodes: [
      { id: "look", kind: "style", page: "page-1", position: { x: 0, y: 0 }, data: look },
      { id: "chef", kind: "art", page: "page-1", position: { x: 304, y: 0 }, data: { title: "chef", source: "", component: false, unseen: false, preview: null, built: null, lastRun: null, wrote: null, colors: null } },
    ],
    turns: [{ id: "chef", turn: [], inherited: [], versions: [] }],
    remove: [],
    slots: [],
    unslot: [],
    wavs: [],
    keptWavs: [],
    unkeep: [],
  });
  assert.deepEqual(parseBoard({ meta: writes?.meta, nodes: writes?.nodes ?? [], turns: writes?.turns ?? [], slots: [] }), {
    title: "Untitled",
    edges: [styleEdge("look", "chef")],
    ...ONE_PAGE,
    slots: [],
    exportFolder: "",
    nodes: [style("look", look), art("chef", {}, { x: 304, y: 0 })],
  });
});

const tagged = <T extends object>(records: Array<T>) => records.map((record) => ({ ...record, project: "game-a" }));

test("records tagged with the project they are kept under read back without the tag", () => {
  const writes = writesFor({ title: "Cats", edges: [styleEdge("look", "chef")], ...ONE_PAGE, slots: [], exportFolder: "", nodes: [style("look"), art("chef", { turn: [say("user", "a chef")] })] });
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
  const writes = diffBoards({ doc: EMPTY_BOARD, ...NO_VIEW }, { doc, ...NO_VIEW });
  const edges = [baseEdge("room", "lit"), usesEdge("desk", "lit"), usesEdge("lamp", "lit")];
  assert.deepEqual(writes?.meta?.edges, edges);
  const read = parseBoard({ meta: { ...writes?.meta, edges: [...edges, { ...usesEdge("desk", "lit"), id: "again" }, baseEdge("desk", "lit")] }, nodes: writes?.nodes ?? [], turns: writes?.turns ?? [], slots: [] });
  assert.deepEqual([read?.nodes.map((n) => n.id), read?.edges], [["desk", "lamp", "room", "lit"], edges]);
});

test("a loop among the edges read back is cut at the edge that closes it, so a loaded board has none", () => {
  const writes = diffBoards({ doc: EMPTY_BOARD, ...NO_VIEW }, { doc: board([art("desk")], [art("lamp")], [art("room")]), ...NO_VIEW });
  const edges = [usesEdge("desk", "lamp"), usesEdge("lamp", "desk"), usesEdge("room", "room"), usesEdge("lamp", "room"), usesEdge("room", "desk")];
  const read = parseBoard({ meta: { ...writes?.meta, edges }, nodes: writes?.nodes ?? [], turns: writes?.turns ?? [], slots: [] });
  assert.deepEqual(read?.edges, [usesEdge("desk", "lamp"), usesEdge("lamp", "room")]);
});

test("a new piece's edge from its component is written and read back; with the component gone, the piece stays without it", () => {
  const doc = reduce(board([art("hero", { component: true })]), { type: "node/add", node: art("knight"), edges: [componentEdge("hero", "knight")] });
  const writes = diffBoards({ doc: EMPTY_BOARD, ...NO_VIEW }, { doc, ...NO_VIEW });
  const read = parseBoard({ meta: writes?.meta, nodes: writes?.nodes ?? [], turns: writes?.turns ?? [], slots: [] });
  assert.deepEqual([read?.nodes, read?.edges], [[art("hero", { component: true }), art("knight")], [componentEdge("hero", "knight")]]);
  const alone = parseBoard({ meta: writes?.meta, nodes: writes?.nodes.filter((n) => n.id !== id("hero")) ?? [], turns: writes?.turns ?? [], slots: [] });
  assert.deepEqual([alone?.nodes, alone?.edges], [[art("knight")], []]);
});

test("a board saved before nodes could be brought into a prompt reads back unchanged", () => {
  const meta = { title: "Old", edges: [baseEdge("a", "b"), styleEdge("look", "b")], viewport: { x: 0, y: 0, zoom: 1 } };
  const look = { id: "look", kind: "style", position: { x: 0, y: 300 }, data: { title: "Kairosoft", text: "16x16" } };
  assert.deepEqual(parseBoard({ meta, nodes: [stored("a"), stored("b"), look], turns: [{ id: "b", turn: [say("user", "hat")] }], slots: [] }), {
    title: "Old",
    edges: meta.edges,
    pages: [FIRST_PAGE],
    viewports: { "page-1": { x: 0, y: 0, zoom: 1 } },
    page: "page-1",
    slots: [],
    exportFolder: "",
    nodes: [art("a"), art("b", { turn: [say("user", "hat")] }), style("look", { title: "Kairosoft", text: "16x16" }, { x: 0, y: 300 })],
  });
});

test("no records is no board; a damaged meta record still gives the nodes", () => {
  assert.equal(parseBoard({ meta: undefined, nodes: [], turns: [], slots: [] }), null);
  const board = parseBoard({ meta: "garbage", nodes: [stored("a")], turns: [], slots: [] });
  assert.deepEqual([board?.title, board?.edges, board?.pages, board?.viewports, board?.page, board?.nodes.map((n) => n.id)], ["Untitled", [], [FIRST_PAGE], {}, "page-1", ["a"]]);
});

test("the old studio's file becomes one unseen node; an empty or unreadable one is not imported", () => {
  const board = legacyBoard(JSON.stringify({ title: "Slime", source: `sprite("a", "8")` }));
  assert.equal(board?.nodes.length, 1);
  const [node] = board.nodes;
  assert.deepEqual({ ...board, nodes: [{ ...node, id: "" }] }, {
    title: "Untitled", edges: [], ...ONE_PAGE, slots: [], exportFolder: "",
    nodes: [{ id: "", kind: "art", page: "page-1", position: { x: 0, y: 0 }, data: { title: "Slime", source: `sprite("a", "8")`, turn: [], inherited: [], component: false, unseen: true, preview: null, built: null, versions: [], lastRun: null, wrote: null, colors: null } }],
  });
  assert.deepEqual(writesFor(board), {
    meta: { title: "Untitled", edges: [], ...ONE_PAGE, exportFolder: "" },
    nodes: [{ id: node.id, kind: "art", page: "page-1", position: { x: 0, y: 0 }, data: { title: "Slime", source: `sprite("a", "8")`, component: false, unseen: true, preview: null, built: null, lastRun: null, wrote: null, colors: null } }],
    turns: [{ id: node.id, turn: [], inherited: [], versions: [] }],
    remove: [],
    slots: [],
    unslot: [],
    wavs: [],
    keptWavs: [],
    unkeep: [],
  }, "the import is written whole, so it survives a later save that writes only what changed");
  assert.deepEqual([legacyBoard(null), legacyBoard(JSON.stringify({ title: "x", source: "" })), legacyBoard("{oops")], [null, null, null]);
});

test("a loaded board becomes the document the store holds", () => {
  const { doc } = boardState(parseBoard({ meta: { title: "t", edges: [baseEdge("a", "b")], viewport: null }, nodes: [stored("a"), stored("b")], turns: [], slots: [] })!);
  assert.deepEqual([Object.keys(doc.nodes), doc.edges], [["a", "b"], [baseEdge("a", "b")]]);
});

const after = (doc: BoardDoc, ...actions: Array<BoardAction>) => actions.reduce(reduce, doc);
const desk = toSlotName("desk");

test("a slot added, filled, renamed or removed writes only that slot or deletes it by name; a new export folder writes the meta record", () => {
  const filled = { ...saved, doc: after(saved.doc, { type: "slot/add", name: toSlotName("lamp"), kind: "art" }, { type: "slot/fill", name: desk, node: id("a"), asset: "desk" }) };
  assert.deepEqual(diffBoards(saved, filled), {
    meta: undefined, nodes: [], turns: [], remove: [],
    slots: [{ name: "desk", kind: "art", fill: { kind: "art", node: "a", asset: "desk", kept: null } }, { name: "lamp", kind: "art", fill: null }],
    unslot: [],
    wavs: [],
    keptWavs: [],
    unkeep: [],
  });
  const renamed = { ...filled, doc: after(filled.doc, { type: "slot/rename", name: desk, kind: "art", to: toSlotName("Desk") }, { type: "slot/remove", name: toSlotName("lamp"), kind: "art" }) };
  assert.deepEqual(diffBoards(filled, renamed), { meta: undefined, nodes: [], turns: [], remove: [], slots: [{ name: "Desk", kind: "art", fill: { kind: "art", node: "a", asset: "desk", kept: null } }], unslot: [{ name: "lamp", kind: "art" }], wavs: [], keptWavs: [], unkeep: [] });
  const moved = { ...renamed, doc: after(renamed.doc, { type: "export/folder", folder: "assets/sprites" }) };
  assert.deepEqual(diffBoards(renamed, moved), { meta: { title: "Untitled", edges: saved.doc.edges, ...ONE_PAGE, exportFolder: "assets/sprites" }, nodes: [], turns: [], remove: [], slots: [], unslot: [], wavs: [], keptWavs: [], unkeep: [] });
});

test("a node removed from behind a slot is deleted, and its slot is written with the copy it keeps", () => {
  const filled = { ...saved, doc: after(saved.doc, { type: "slot/fill", name: desk, node: id("b"), asset: "desk" }) };
  const writes = diffBoards(filled, { ...filled, doc: after(filled.doc, { type: "node/remove", id: id("b") }) });
  assert.deepEqual([writes?.remove, writes?.slots, writes?.unslot], [["b"], [{ name: "desk", kind: "art", fill: { kind: "art", node: "b", asset: "desk", kept: { title: "b", source: "", preview: null } } }], []]);
});

test("a board with slots and an export folder is written whole and reads back the same", () => {
  const doc = after(board([art("desk", { source: "d" })], [art("lamp")]), { type: "slot/fill", name: toSlotName("lamp"), node: id("lamp"), asset: "glow" }, { type: "slot/fill", name: desk, node: id("desk"), asset: "desk" }, { type: "slot/add", name: toSlotName("chair"), kind: "art" }, { type: "node/remove", id: id("desk") }, { type: "export/folder", folder: "art" });
  const stored = { title: doc.title, edges: [...doc.edges], nodes: Object.values(doc.nodes), slots: [...doc.slots], exportFolder: doc.exportFolder, ...ONE_PAGE };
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
      { name: "lamp", fill: { kind: "art", node: "gone", asset: "lamp", kept: null }, project: "game-a" },
      { name: "desk", fill: { kind: "art", node: "desk", asset: "desk", kept } },
      { name: "chair10", fill: { kind: "art", node: "gone", asset: "chair", kept } },
      { name: "chair2", fill: null },
      { name: "Desk", fill: null },
      { name: "styled", fill: { kind: "art", node: "look", asset: "x", kept: null } },
      { name: "../escape", fill: null },
      { name: "nameless", fill: { kind: "art", node: "desk", asset: "", kept: null } },
      { name: "rug" },
    ],
  });
  assert.deepEqual([board?.exportFolder, board?.slots], ["", [
    { name: "chair2", kind: "art", fill: null },
    { name: "chair10", kind: "art", fill: { kind: "art", node: "gone", asset: "chair", kept } },
    { name: "desk", kind: "art", fill: { kind: "art", node: "desk", asset: "desk", kept: null } },
    { name: "lamp", kind: "art", fill: null },
    { name: "styled", kind: "art", fill: null },
  ]]);
});

test("a board saved before pages loads as one Page 1 holding every node, open at the view the board had", () => {
  const view = { x: -40, y: 12, zoom: 0.75 };
  const board = parseBoard({ meta: { title: "Old", edges: [baseEdge("a", "b")], viewport: view, exportFolder: "" }, nodes: [stored("a"), stored("b")], turns: [], slots: [] });
  assert.deepEqual(
    [board?.pages, board?.page, board?.viewports, board?.nodes.map((n) => [n.id, n.page]), board?.edges],
    [[{ id: "page-1", title: "Page 1" }], "page-1", { "page-1": view }, [["a", "page-1"], ["b", "page-1"]], [baseEdge("a", "b")]],
  );
});

test("pages, the page open and each page's view are written to the meta record, each node's page with the node, and read back", () => {
  const ui = toPageId("ui");
  const doc = after(board([art("a")], [art("b"), "a"]), { type: "page/add", page: { id: ui, title: "UI" } }, { type: "node/add", node: style("flat", {}, { x: 0, y: 0 }, ui) });
  const state: BoardState = { doc, viewports: { [FIRST_PAGE_ID]: { x: 1, y: 2, zoom: 1 }, [ui]: { x: 3, y: 4, zoom: 2 } }, page: ui };
  const writes = writesFor(storedBoard(state));
  assert.deepEqual(
    [writes.meta?.pages, writes.meta?.page, writes.meta?.viewports, writes.nodes.map((n) => [n.id, n.page])],
    [[FIRST_PAGE, { id: "ui", title: "UI" }], "ui", state.viewports, [["a", "page-1"], ["b", "page-1"], ["flat", "ui"]]],
  );
  assert.deepEqual(boardState(parseBoard({ meta: writes.meta, nodes: tagged(writes.nodes), turns: tagged(writes.turns), slots: [] })!), state);
  assert.deepEqual(diffBoards(state, { ...state, page: FIRST_PAGE_ID })?.meta?.page, "page-1");
  assert.deepEqual(diffBoards(state, { ...state, doc: reduce(doc, { type: "page/rename", id: ui, title: "Menus" }) })?.meta?.pages, [FIRST_PAGE, { id: "ui", title: "Menus" }]);
});

test("an edge between pages read back is cut as a move cuts it: the node whose parent is on another page keeps the conversation", () => {
  const ask = [say("user", "draw a cat")];
  const board = parseBoard({
    meta: { title: "t", edges: [baseEdge("a", "b")], pages: [{ id: "page-1", title: "Page 1" }, { id: "ui", title: "UI" }] },
    nodes: [stored("a"), { ...stored("b"), page: "ui" }],
    turns: [{ id: "a", turn: ask }, { id: "b", turn: [] }],
    slots: [],
  });
  const b = board?.nodes.find((n) => n.id === id("b"));
  assert.deepEqual([board?.edges, b?.kind === "art" ? b.data.inherited : null], [[], ask]);
});

test("damaged pages read back as far as they fit: each page once, a node or the open page on a page not listed goes to the first, an edge between pages and a view of no page go", () => {
  const view = { x: 0, y: 0, zoom: 1 };
  const board = parseBoard({
    meta: {
      title: "t",
      edges: [baseEdge("a", "b"), styleEdge("look", "a"), baseEdge("a", "c")],
      pages: [{ id: "ui", title: "UI" }, { id: "ui", title: "UI again" }, { id: 5 }, { id: "page-1", title: "Rest" }],
      viewports: { ui: view, gone: view, "page-1": "wide" },
      page: "gone",
    },
    nodes: [{ ...stored("a"), page: "ui" }, { ...stored("b"), page: "nowhere" }, { ...stored("c"), page: "page-1" }, { id: "look", kind: "style", page: "ui", position: { x: 0, y: 0 }, data: { title: "look", text: "" } }],
    turns: [],
    slots: [],
  });
  assert.deepEqual(
    [board?.pages, board?.page, board?.viewports, board?.nodes.map((n) => [n.id, n.page]), board?.edges],
    [[{ id: "ui", title: "UI" }, { id: "page-1", title: "Rest" }], "ui", { ui: view }, [["a", "ui"], ["b", "ui"], ["c", "page-1"], ["look", "ui"]], [baseEdge("a", "b"), styleEdge("look", "a")]],
  );
  for (const pages of [[], "garbage"]) {
    assert.deepEqual(parseBoard({ meta: { title: "t", edges: [], pages }, nodes: [{ ...stored("a"), page: "ui" }], turns: [], slots: [] })?.nodes.map((n) => n.page), ["page-1"], `pages ${JSON.stringify(pages)}`);
  }
});
