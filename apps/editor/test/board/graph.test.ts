import { test } from "node:test";
import assert from "node:assert/strict";
import { EMPTY_BOARD } from "../../src/lib/board/doc.ts";
import type { ArtNode, BoardDoc, BoardNode, Edge } from "../../src/lib/board/doc.ts";
import { toEdgeId } from "../../src/lib/board/doc.ts";
import { baseOf, canConnect, dependents, lineage, outputSource, placeChildren, placeCopies, placeInSight, placeShapeInSight, tidied } from "../../src/lib/board/graph.ts";
import { reduce } from "../../src/lib/board/reduce.ts";
import { art, baseEdge, board, componentEdge, id, sound, style, styleEdge, styled, usesEdge } from "./support.ts";

const doc = board([art("root", { source: "r" })], [art("a")], [art("a1"), "a"], [art("b"), "root"], [art("solo")]);
const wired = board([art("root", { source: "r" })], [art("a"), "root"], [art("a1"), "a"], [art("b"), "root"], [art("solo")]);

test("lineage runs from the root down to the node along base edges", () => {
  assert.deepEqual(lineage(wired, id("a1")).map((n) => n.id), ["root", "a", "a1"]);
  assert.deepEqual(lineage(wired, id("solo")).map((n) => n.id), ["solo"]);
  assert.deepEqual(lineage(wired, id("gone")), []);
  assert.deepEqual([baseOf(wired, id("a1")), baseOf(wired, id("root"))], ["a", null]);
  assert.deepEqual(lineage(doc, id("a1")).map((n) => n.id), ["a", "a1"]);
});

test("dependents are every node made from a node, at any depth", () => {
  assert.deepEqual(dependents(wired, [id("root")]), ["a", "b", "a1"]);
  assert.deepEqual(dependents(wired, [id("a")]), ["a1"]);
  assert.deepEqual(dependents(wired, [id("a1")]), []);
});

test("the dependents of several nodes leave those nodes out and name each node once", () => {
  assert.deepEqual(dependents(wired, [id("root"), id("a")]), ["b", "a1"]);
  assert.deepEqual(dependents(wired, [id("a"), id("root"), id("a")]), ["a1", "b"]);
  assert.deepEqual(dependents(wired, [id("b"), id("solo")]), []);
});

const refuse = (from: [string, string], to: [string, string]) => {
  const result = canConnect(wired, { node: id(from[0]), port: from[1] }, { node: id(to[0]), port: to[1] });
  return result.ok ? "ok" : result.reason;
};

test("canConnect refuses missing nodes and ports, and any edge into a lineage input", () => {
  assert.equal(refuse(["gone", "art"], ["solo", "base"]), "that node is not on the board");
  assert.equal(refuse(["root", "out"], ["solo", "base"]), "art nodes have no output 'out'");
  assert.equal(refuse(["root", "art"], ["solo", "in"]), "art nodes have no input 'in'");
  assert.equal(refuse(["root", "art"], ["solo", "base"]), "'base' is set when the node is made and cannot be rewired");
});

const room = (...edges: Array<Edge>) => reduce(reduce(styled(), { type: "node/add", node: art("desk") }), { type: "node/add", node: art("room"), edges });
const intoRoom = (doc: BoardDoc, from: [string, string], port: string) => {
  const result = canConnect(doc, { node: id(from[0]), port: from[1] }, { node: id("room"), port });
  return result.ok ? "ok" : result.reason;
};

test("canConnect lets `uses` take art from several nodes, once from each, and `style` take one style", () => {
  assert.deepEqual([intoRoom(room(usesEdge("chef", "room")), ["desk", "art"], "uses"), intoRoom(room(usesEdge("desk", "room")), ["desk", "art"], "uses")], ["ok", "'uses' is already connected"]);
  assert.deepEqual([intoRoom(room(), ["look", "style"], "style"), intoRoom(room(styleEdge("look", "room")), ["look", "style"], "style")], ["ok", "'style' is already connected"]);
});

test("outputSource is the art file at a node's output", () => {
  assert.deepEqual([outputSource(wired, id("root")), outputSource(wired, id("a")), outputSource(wired, id("gone"))], ["r", "", null]);
});

test("a child goes right of its parent, below the children it has, and never on top of a node", () => {
  const parent = board([art("p")]);
  assert.deepEqual(placeChildren(parent, id("p"), 1, "art"), [{ x: 336, y: 0 }]);
  const one = board([art("p")], [art("c1", {}, { x: 336, y: 0 }), "p"]);
  assert.deepEqual(placeChildren(one, id("p"), 1, "art"), [{ x: 336, y: 360 }]);
  const blocked = board([art("p")], [art("c1", {}, { x: 336, y: 0 }), "p"], [art("other", {}, { x: 336, y: 360 })]);
  assert.deepEqual(placeChildren(blocked, id("p"), 1, "art"), [{ x: 336, y: 720 }]);
});

test("a node its art was brought into is not a child: the next child still goes beside the parent", () => {
  const used = reduce(board([art("p")], [art("room", {}, { x: 336, y: 900 })]), { type: "edge/add", edge: usesEdge("p", "room") });
  assert.deepEqual(placeChildren(used, id("p"), 1, "art"), [{ x: 336, y: 0 }]);
});

test("several children are a column centered on a parent that has none, and go below the children it has", () => {
  assert.deepEqual(placeChildren(board([art("p")]), id("p"), 2, "art"), [{ x: 336, y: -180 }, { x: 336, y: 180 }]);
  assert.deepEqual(placeChildren(board([art("p")]), id("p"), 3, "art"), [{ x: 336, y: -360 }, { x: 336, y: 0 }, { x: 336, y: 360 }]);
  const one = board([art("p")], [art("c1", {}, { x: 336, y: 0 }), "p"]);
  assert.deepEqual(placeChildren(one, id("p"), 2, "art"), [{ x: 336, y: 360 }, { x: 336, y: 720 }]);
});

test("a style is no one's base: art drawn in it is a root that does not depend on it, and it gives no art", () => {
  const doc = styled();
  assert.deepEqual([dependents(doc, [id("look")]), baseOf(doc, id("chef")), lineage(doc, id("chef")).map((n) => n.id), outputSource(doc, id("look"))], [[], null, ["chef"], null]);
});

test("a style's next piece goes right of it, below the pieces drawn in it, wherever they were moved", () => {
  assert.deepEqual(placeChildren(styled({}, { x: 336, y: 400 }), id("look"), 1, "art"), [{ x: 336, y: 760 }]);
});

const artAt = (...at: Array<{ x: number; y: number }>) => at.map((position) => ({ kind: "art" as const, position }));

const taken = (...spots: Array<{ x: number; y: number }>) => board([art("o")], ...spots.map((at, i): [ArtNode] => [art(`n${i}`, {}, at)]));

test("a copy goes directly below the original, or else right of it, above it, then left of it", () => {
  assert.deepEqual(placeCopies(taken(), [id("o")]), [{ x: 0, y: 360 }]);
  assert.deepEqual(placeCopies(taken({ x: 0, y: 360 }), [id("o")]), [{ x: 336, y: 0 }]);
  assert.deepEqual(placeCopies(taken({ x: 0, y: 360 }, { x: 336, y: 0 }), [id("o")]), [{ x: 0, y: -360 }]);
  assert.deepEqual(placeCopies(taken({ x: 0, y: 360 }, { x: 336, y: 0 }, { x: 0, y: -360 }), [id("o")]), [{ x: -336, y: 0 }]);
});

test("copies of several nodes keep their layout, and move together to the nearest spot with room for all of them", () => {
  const pair = taken({ x: 336, y: 0 });
  assert.deepEqual(placeCopies(pair, [id("o"), id("n0")]), [{ x: 0, y: 360 }, { x: 336, y: 360 }]);
  assert.deepEqual(placeCopies(board([art("o")], [art("n0", {}, { x: 336, y: 0 })], [art("n1", {}, { x: 336, y: 360 })]), [id("o"), id("n0")]), [{ x: 0, y: -360 }, { x: 336, y: -360 }]);
});

test("new roots are a column centered on the point they are placed at", () => {
  assert.deepEqual(placeInSight(EMPTY_BOARD, { x: 120, y: 132 }, 1, "art"), [{ x: 0, y: 0 }]);
  assert.deepEqual(placeInSight(EMPTY_BOARD, { x: 1000, y: 500 }, 2, "art"), [{ x: 880, y: 188 }, { x: 880, y: 548 }]);
  assert.deepEqual(placeInSight(EMPTY_BOARD, { x: 1000, y: 500 }, 3, "art"), [{ x: 880, y: 8 }, { x: 880, y: 368 }, { x: 880, y: 728 }]);
});

test("new roots that do not fit at that point go to the nearest spot with room for all of them", () => {
  const one = board([art("a")]);
  assert.deepEqual(placeInSight(one, { x: 120, y: 132 }, 1, "art"), [{ x: 0, y: 360 }]);
  assert.deepEqual(placeInSight(one, { x: 120, y: 132 }, 2, "art"), [{ x: 336, y: -180 }, { x: 336, y: 180 }]);
  assert.deepEqual(placeInSight(board([art("a", {}, { x: 100, y: 50 })]), { x: 120, y: 132 }, 1, "art"), [{ x: 0, y: -360 }]);
});

test("nodes laid out as a shape keep their layout, with the middle of the room they take at the point", () => {
  assert.deepEqual(placeShapeInSight(EMPTY_BOARD, { x: 1000, y: 500 }, artAt({ x: 0, y: 0 }, { x: 336, y: 360 })), [{ x: 712, y: 188 }, { x: 1048, y: 548 }]);
  assert.deepEqual(placeShapeInSight(board([art("a", {}, { x: 712, y: 188 })]), { x: 1000, y: 500 }, artAt({ x: 0, y: 0 }, { x: 336, y: 360 })), [{ x: 712, y: 548 }, { x: 1048, y: 908 }]);
});

const tidy = (doc: BoardDoc, ...names: Array<string>) => Object.fromEntries(tidied(doc, names.map(id)));

const joined = (nodes: Array<BoardNode>, ...edges: Array<Edge>) =>
  nodes.reduce<BoardDoc>((doc, node) => reduce(doc, { type: "node/add", node, edges: edges.filter((e) => e.to.node === node.id) }), EMPTY_BOARD);

test("a root and its children tidy into a column right of it, centered on it, in their order top to bottom, and their top-left corner stays put", () => {
  const doc = board([art("root")], [art("far", {}, { x: -900, y: 100 }), "root"], [art("over", {}, { x: 10, y: 20 }), "root"], [art("high", {}, { x: 500, y: -50 }), "root"]);
  assert.deepEqual(tidy(doc, "root", "far", "over", "high"), {
    root: { x: -900, y: 310 },
    high: { x: -564, y: -50 },
    over: { x: -564, y: 310 },
    far: { x: -564, y: 670 },
  });
});

test("a node with children of its own is centered on them, and its parent on the rows both children's trees take", () => {
  const doc = board([art("root")], [art("a", {}, { x: 300, y: 400 }), "root"], [art("b", {}, { x: 300, y: 900 }), "root"], [art("a1", {}, { x: 700, y: 300 }), "a"], [art("a2", {}, { x: 650, y: 800 }), "a"]);
  assert.deepEqual(tidy(doc, "root", "a", "b", "a1", "a2"), {
    root: { x: 0, y: 450 },
    a: { x: 336, y: 180 },
    a1: { x: 672, y: 0 },
    a2: { x: 672, y: 360 },
    b: { x: 336, y: 720 },
  });
});

test("a style goes a column left of the pieces drawn in it, centered on them", () => {
  const doc = joined([style("look", {}, { x: 900, y: 0 }), art("chef", {}, { x: 0, y: 500 }), art("maid", {}, { x: 0, y: 100 })], styleEdge("look", "chef"), styleEdge("look", "maid"));
  assert.deepEqual(tidy(doc, "look", "chef", "maid"), { look: { x: 0, y: 180 }, maid: { x: 336, y: 0 }, chef: { x: 336, y: 360 } });
});

test("art brought into a node deep in a tree goes a column left of it, in rows of its own", () => {
  const doc = joined([art("root"), art("a", {}, { x: 336, y: 0 }), art("desk", {}, { x: 0, y: 400 }), art("b", {}, { x: 672, y: 0 })], baseEdge("root", "a"), baseEdge("a", "b"), usesEdge("desk", "b"));
  assert.deepEqual(tidy(doc, "root", "a", "b", "desk"), { root: { x: 0, y: 0 }, a: { x: 336, y: 0 }, b: { x: 672, y: 0 }, desk: { x: 336, y: 360 } });
});

test("a new piece of a component tidies as the component's child, even drawn in a style; a version of the piece goes right of it", () => {
  const doc = joined(
    [art("hero", { component: true }, { x: 0, y: 700 }), style("look", {}, { x: 0, y: 1200 }), art("knight", {}, { x: -400, y: 0 }), art("bigger", {}, { x: 900, y: 900 })],
    componentEdge("hero", "knight"), styleEdge("look", "knight"), baseEdge("knight", "bigger"),
  );
  assert.deepEqual(tidy(doc, "hero", "look", "knight", "bigger"), { hero: { x: -400, y: 0 }, knight: { x: -64, y: 0 }, bigger: { x: 272, y: 0 }, look: { x: -400, y: 360 } });
});

test("a component's next new piece goes right of it, below the pieces made from it", () => {
  const doc = joined([art("hero", { component: true }), art("knight", {}, { x: 336, y: 0 })], componentEdge("hero", "knight"));
  assert.deepEqual(placeChildren(doc, id("hero"), 1, "art"), [{ x: 336, y: 360 }]);
});

test("only the nodes named move, and edges to other nodes do not count: a node whose base is not named is a root", () => {
  const doc = board([art("root")], [art("a", {}, { x: 336, y: 0 }), "root"], [art("a1", {}, { x: 672, y: 300 }), "a"], [art("b", {}, { x: 336, y: 600 }), "root"]);
  assert.deepEqual(tidy(doc, "a", "a1", "b", "gone", "a1"), { a: { x: 336, y: 0 }, a1: { x: 672, y: 0 }, b: { x: 336, y: 360 } });
});

test("nodes already tidied stay where they are", () => {
  const doc = joined(
    [style("look", {}, { x: -500, y: -500 }), art("root"), art("a", {}, { x: 300, y: 400 }), art("b", {}, { x: 300, y: 900 }), art("a1", {}, { x: 700, y: 300 }), art("a2", {}, { x: 650, y: 800 })],
    baseEdge("root", "a"), baseEdge("root", "b"), baseEdge("a", "a1"), styleEdge("look", "a1"), baseEdge("a", "a2"), usesEdge("b", "a2"),
  );
  const laid = {
    look: { x: -164, y: -500 },
    root: { x: -500, y: 310 },
    a: { x: -164, y: 40 },
    a1: { x: 172, y: -140 },
    a2: { x: 172, y: 220 },
    b: { x: -164, y: 580 },
  };
  const names = Object.keys(laid);
  assert.deepEqual(tidy(doc, ...names), laid);
  const moved = [...tidied(doc, names.map(id))].reduce((d, [nid, position]) => reduce(d, { type: "node/move", id: nid, position }), doc);
  assert.deepEqual(tidy(moved, ...names), laid);
});

const soundEdge = (from: string, to: string): Edge => ({ id: toEdgeId(`${from}->${to}`), from: { node: id(from), port: "sound" }, to: { node: id(to), port: "base" } });

test("short sound cards stack a gap apart: new ones in sight, a sound's next versions, and a copy below", () => {
  assert.deepEqual(placeInSight(EMPTY_BOARD, { x: 1000, y: 500 }, 2, "sound"), [{ x: 880, y: 332 }, { x: 880, y: 548 }]);
  const one = joined([sound("s")]);
  assert.deepEqual(placeChildren(one, id("s"), 1, "sound"), [{ x: 336, y: 0 }]);
  assert.deepEqual(placeChildren(one, id("s"), 2, "sound"), [{ x: 336, y: -108 }, { x: 336, y: 108 }]);
  const versioned = joined([sound("s"), sound("v", {}, { x: 336, y: 0 })], soundEdge("s", "v"));
  assert.deepEqual(placeChildren(versioned, id("s"), 1, "sound"), [{ x: 336, y: 216 }]);
  assert.deepEqual(placeCopies(one, [id("s")]), [{ x: 0, y: 216 }]);
  assert.deepEqual(placeInSight(one, { x: 120, y: 60 }, 1, "sound"), [{ x: 0, y: 216 }]);
});

test("art and sound cards never overlap, each measured by its own height", () => {
  assert.deepEqual(placeInSight(joined([sound("s")]), { x: 120, y: 132 }, 1, "art"), [{ x: 0, y: 360 }]);
  assert.deepEqual(placeInSight(board([art("a")]), { x: 120, y: 132 }, 1, "sound"), [{ x: 336, y: 72 }]);
  assert.deepEqual(placeCopies(joined([art("a"), sound("s", {}, { x: 0, y: 360 })]), [id("s")]), [{ x: 0, y: 576 }]);
  assert.deepEqual(placeChildren(joined([style("look"), art("chef", {}, { x: 336, y: 0 })], styleEdge("look", "chef")), id("look"), 1, "sound"), [{ x: 336, y: 360 }]);
});

test("sounds tidy into a column of their own height, centered on the style they are made in", () => {
  const doc = joined([style("look", {}, { x: 900, y: 0 }), sound("s1", {}, { x: 0, y: 500 }), sound("s2", {}, { x: 0, y: 100 })], styleEdge("look", "s1"), styleEdge("look", "s2"));
  assert.deepEqual(tidy(doc, "look", "s1", "s2"), { look: { x: 0, y: 36 }, s2: { x: 336, y: 0 }, s1: { x: 336, y: 216 } });
});

test("a tall card over one short card keeps the trees below clear of it", () => {
  const doc = joined([style("look"), sound("s", {}, { x: 500, y: 0 }), art("x", {}, { x: 0, y: 400 }), sound("y", {}, { x: 0, y: 900 })], styleEdge("look", "s"));
  assert.deepEqual(tidy(doc, "look", "s", "x", "y"), { look: { x: 0, y: 0 }, s: { x: 336, y: 72 }, x: { x: 0, y: 360 }, y: { x: 0, y: 720 } });
  const chain = joined([sound("a"), sound("b", {}, { x: 0, y: 700 })], soundEdge("a", "b"));
  assert.deepEqual(tidy(chain, "a", "b"), { a: { x: 0, y: 0 }, b: { x: 336, y: 0 } });
});
