import { test } from "node:test";
import assert from "node:assert/strict";
import { EMPTY_BOARD } from "../../src/lib/board/doc.ts";
import { reduce } from "../../src/lib/board/reduce.ts";
import { boardState, diffBoards, legacyBoard, parseBoard, writesFor } from "../../src/lib/board/storage.ts";
import type { BoardState } from "../../src/lib/board/storage.ts";
import { art, baseEdge, board, id, say, style, styleEdge, styled, usesEdge } from "./support.ts";

const saved: BoardState = { doc: board([art("a", { turn: [say("user", "hi")] })], [art("b"), "a"]), viewport: null };

test("nothing changed: nothing to write", () => {
  assert.equal(diffBoards(saved, saved), null);
  assert.equal(diffBoards(saved, { ...saved, doc: reduce(saved.doc, { type: "node/move", id: id("a"), position: { x: 0, y: 0 } }) }), null);
});

test("a moved node writes that node without its turn, and no turn", () => {
  const next = { ...saved, doc: reduce(saved.doc, { type: "node/move", id: id("a"), position: { x: 9, y: 9 } }) };
  assert.deepEqual(diffBoards(saved, next), {
    meta: undefined,
    nodes: [{ id: "a", kind: "art", position: { x: 9, y: 9 }, data: { title: "a", source: "", unseen: false, preview: null, built: null } }],
    turns: [],
    remove: [],
  });
});

test("a new turn writes the node and its turn; a new node writes both", () => {
  const turn = [say("user", "draw"), say("assistant", "done")];
  const next = { ...saved, doc: reduce(saved.doc, { type: "art/patch", id: id("b"), patch: { turn } }) };
  const writes = diffBoards(saved, next);
  assert.deepEqual([writes?.nodes.map((n) => n.id), writes?.turns, writes?.meta], [["b"], [{ id: "b", turn, inherited: [] }], undefined]);

  const added = { ...saved, doc: reduce(saved.doc, { type: "node/add", node: art("c") }) };
  assert.deepEqual(diffBoards(saved, added)?.turns, [{ id: "c", turn: [], inherited: [] }]);
});

test("a removal deletes the node and writes the edges that are left; the node made from it keeps what it was built on through a save and a load", () => {
  const next = { ...saved, doc: reduce(saved.doc, { type: "node/remove", id: id("a") }) };
  const writes = diffBoards(saved, next);
  assert.deepEqual(writes, {
    meta: { title: "Untitled", edges: [], viewport: null },
    nodes: [{ id: "b", kind: "art", position: { x: 0, y: 0 }, data: { title: "b", source: "", unseen: false, preview: null, built: null } }],
    turns: [{ id: "b", turn: [], inherited: [say("user", "hi")] }],
    remove: ["a"],
  });
  assert.deepEqual(parseBoard({ meta: writes?.meta, nodes: writes?.nodes ?? [], turns: writes?.turns ?? [] })?.nodes, [art("b", { turn: [], inherited: [say("user", "hi")] })]);
});

test("a rename or a new viewport writes only the meta record", () => {
  const viewport = { x: 1, y: 2, zoom: 1.5 };
  assert.deepEqual(diffBoards(saved, { ...saved, viewport }), { meta: { title: "Untitled", edges: saved.doc.edges, viewport }, nodes: [], turns: [], remove: [] });
  assert.deepEqual(diffBoards(saved, { ...saved, doc: reduce(saved.doc, { type: "board/rename", title: "Cats" }) })?.meta?.title, "Cats");
});

const png = new Uint8Array([1, 2, 3]);
const stored = (node: string, data: object = {}) => ({ id: node, kind: "art", position: { x: 0, y: 0 }, data: { title: node, source: "", unseen: false, preview: null, built: null, ...data } });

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
  });
  assert.deepEqual(board, {
    title: "Cats",
    edges: [baseEdge("a", "b")],
    viewport: { x: 1, y: 2, zoom: 1 },
    nodes: [{ ...a, data: { ...a.data, turn: [say("user", "draw a cat")], inherited: [] } }, { ...b, data: { ...b.data, turn: [], inherited: [] } }],
  });
});

test("what a node was built on is read back with its turn; a turn saved before nodes kept it reads as built on nothing", () => {
  const board = parseBoard({
    meta: { title: "t", edges: [], viewport: null },
    nodes: [stored("hat"), stored("dog")],
    turns: [{ id: "hat", turn: [say("user", "a hat")], inherited: [say("user", "a cat")] }, { id: "dog", turn: [say("user", "a dog")] }],
  });
  assert.deepEqual(board?.nodes, [art("hat", { turn: [say("user", "a hat")], inherited: [say("user", "a cat")] }), art("dog", { turn: [say("user", "a dog")], inherited: [] })]);
});

test("a node whose lineage points at a missing node is dropped, with everything made from it", () => {
  const board = parseBoard({
    meta: { title: "t", edges: [baseEdge("gone", "b"), baseEdge("b", "c"), baseEdge("a", "d")], viewport: null },
    nodes: [stored("a"), stored("b"), stored("c"), stored("d")],
    turns: [],
  });
  assert.deepEqual([board?.nodes.map((n) => n.id), board?.edges], [["a", "d"], [baseEdge("a", "d")]]);
});

test("a style and the edge into the piece drawn in it are written and read back; a style has no turn", () => {
  const look = { title: "Kairosoft", text: "16x16, black outline" };
  const writes = diffBoards({ doc: EMPTY_BOARD, viewport: null }, { doc: styled(look), viewport: null });
  assert.deepEqual(writes, {
    meta: { title: "Untitled", edges: [styleEdge("look", "chef")], viewport: null },
    nodes: [
      { id: "look", kind: "style", position: { x: 0, y: 0 }, data: look },
      { id: "chef", kind: "art", position: { x: 304, y: 0 }, data: { title: "chef", source: "", unseen: false, preview: null, built: null } },
    ],
    turns: [{ id: "chef", turn: [], inherited: [] }],
    remove: [],
  });
  assert.deepEqual(parseBoard({ meta: writes?.meta, nodes: writes?.nodes ?? [], turns: writes?.turns ?? [] }), {
    title: "Untitled",
    edges: [styleEdge("look", "chef")],
    viewport: null,
    nodes: [style("look", look), art("chef", {}, { x: 304, y: 0 })],
  });
});

/** `records` as IndexedDB keeps them: each tagged with its project. */
const tagged = <T extends object>(records: Array<T>) => records.map((record) => ({ ...record, project: "game-a" }));

test("records tagged with the project they are kept under read back without the tag", () => {
  const writes = writesFor({ title: "Cats", edges: [styleEdge("look", "chef")], viewport: null, nodes: [style("look"), art("chef", { turn: [say("user", "a chef")] })] });
  assert.deepEqual(parseBoard({ meta: writes.meta, nodes: tagged(writes.nodes), turns: tagged(writes.turns) })?.nodes, [style("look"), art("chef", { turn: [say("user", "a chef")] })]);
});

test("art drawn in a style that is gone stays, without the edge; a style record that does not fit is dropped", () => {
  const board = parseBoard({
    meta: { title: "t", edges: [styleEdge("gone", "a"), styleEdge("bad", "b")], viewport: null },
    nodes: [stored("a"), stored("b"), { id: "bad", kind: "style", position: { x: 0, y: 0 }, data: { title: "bad", text: 7 } }],
    turns: [],
  });
  assert.deepEqual([board?.nodes.map((n) => n.id), board?.edges], [["a", "b"], []]);
});

test("art brought in from two nodes is written and read back; a second edge into an input that takes one is dropped", () => {
  const doc = reduce(board([art("desk")], [art("lamp")], [art("room")]), { type: "node/add", node: art("lit"), edges: [baseEdge("room", "lit"), usesEdge("desk", "lit"), usesEdge("lamp", "lit")] });
  const writes = diffBoards({ doc: EMPTY_BOARD, viewport: null }, { doc, viewport: null });
  const edges = [baseEdge("room", "lit"), usesEdge("desk", "lit"), usesEdge("lamp", "lit")];
  assert.deepEqual(writes?.meta?.edges, edges);
  const read = parseBoard({ meta: { ...writes?.meta, edges: [...edges, { ...usesEdge("desk", "lit"), id: "again" }, baseEdge("desk", "lit")] }, nodes: writes?.nodes ?? [], turns: writes?.turns ?? [] });
  assert.deepEqual([read?.nodes.map((n) => n.id), read?.edges], [["desk", "lamp", "room", "lit"], edges]);
});

test("a board saved before nodes could be brought into a prompt reads back unchanged", () => {
  const meta = { title: "Old", edges: [baseEdge("a", "b"), styleEdge("look", "b")], viewport: { x: 0, y: 0, zoom: 1 } };
  const look = { id: "look", kind: "style", position: { x: 0, y: 300 }, data: { title: "Kairosoft", text: "16x16" } };
  assert.deepEqual(parseBoard({ meta, nodes: [stored("a"), stored("b"), look], turns: [{ id: "b", turn: [say("user", "hat")] }] }), {
    ...meta,
    nodes: [art("a"), art("b", { turn: [say("user", "hat")] }), style("look", { title: "Kairosoft", text: "16x16" }, { x: 0, y: 300 })],
  });
});

test("no records is no board; a damaged meta record still gives the nodes", () => {
  assert.equal(parseBoard({ meta: undefined, nodes: [], turns: [] }), null);
  const board = parseBoard({ meta: "garbage", nodes: [stored("a")], turns: [] });
  assert.deepEqual([board?.title, board?.edges, board?.viewport, board?.nodes.map((n) => n.id)], ["Untitled", [], null, ["a"]]);
});

test("the old studio's file becomes one unseen node; an empty or unreadable one is not imported", () => {
  const board = legacyBoard(JSON.stringify({ title: "Slime", source: `sprite("a", "8")` }));
  assert.equal(board?.nodes.length, 1);
  const [node] = board.nodes;
  assert.deepEqual({ ...board, nodes: [{ ...node, id: "" }] }, {
    title: "Untitled", edges: [], viewport: null,
    nodes: [{ id: "", kind: "art", position: { x: 0, y: 0 }, data: { title: "Slime", source: `sprite("a", "8")`, turn: [], inherited: [], unseen: true, preview: null, built: null } }],
  });
  assert.deepEqual(writesFor(board), {
    meta: { title: "Untitled", edges: [], viewport: null },
    nodes: [{ id: node.id, kind: "art", position: { x: 0, y: 0 }, data: { title: "Slime", source: `sprite("a", "8")`, unseen: true, preview: null, built: null } }],
    turns: [{ id: node.id, turn: [], inherited: [] }],
    remove: [],
  }, "the import is written whole, so it survives a later save that writes only what changed");
  assert.deepEqual([legacyBoard(null), legacyBoard(JSON.stringify({ title: "x", source: "" })), legacyBoard("{oops")], [null, null, null]);
});

test("a loaded board becomes the document the store holds", () => {
  const { doc } = boardState(parseBoard({ meta: { title: "t", edges: [baseEdge("a", "b")], viewport: null }, nodes: [stored("a"), stored("b")], turns: [] })!);
  assert.deepEqual([Object.keys(doc.nodes), doc.edges], [["a", "b"], [baseEdge("a", "b")]]);
});
