import { test } from "node:test";
import assert from "node:assert/strict";
import { EMPTY_BOARD } from "../../src/lib/board/doc.ts";
import type { ArtNode, BoardDoc, Edge } from "../../src/lib/board/doc.ts";
import { baseOf, canConnect, dependents, lineage, outputSource, placeChildren, placeCopies, placeInSight } from "../../src/lib/board/graph.ts";
import { reduce } from "../../src/lib/board/reduce.ts";
import { art, board, id, styleEdge, styled, usesEdge } from "./support.ts";

// root -> a -> a1, root -> b, and a separate root `solo`.
const doc = board([art("root", { source: "r" })], [art("a")], [art("a1"), "a"], [art("b"), "root"], [art("solo")]);
const wired = board([art("root", { source: "r" })], [art("a"), "root"], [art("a1"), "a"], [art("b"), "root"], [art("solo")]);

test("lineage runs from the root down to the node along base edges", () => {
  assert.deepEqual(lineage(wired, id("a1")).map((n) => n.id), ["root", "a", "a1"]);
  assert.deepEqual(lineage(wired, id("solo")).map((n) => n.id), ["solo"]);
  assert.deepEqual(lineage(wired, id("gone")), []);
  assert.deepEqual([baseOf(wired, id("a1")), baseOf(wired, id("root"))], ["a", null]);
  // In `doc`, a was added without an edge: it is a root of its own.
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

test("canConnect refuses missing nodes and ports, and any edge into a fixed input", () => {
  assert.equal(refuse(["gone", "art"], ["solo", "base"]), "that node is not on the board");
  assert.equal(refuse(["root", "out"], ["solo", "base"]), "art nodes have no output 'out'");
  assert.equal(refuse(["root", "art"], ["solo", "in"]), "art nodes have no input 'in'");
  assert.equal(refuse(["root", "art"], ["solo", "base"]), "'base' is set when the node is made and cannot be rewired");
});

/** Style `look`, art `chef` and `desk`, and art `room` with `edges` into it. */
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
  assert.deepEqual(placeChildren(parent, id("p"), 1), [{ x: 304, y: 0 }]);
  const one = board([art("p")], [art("c1", {}, { x: 304, y: 0 }), "p"]);
  assert.deepEqual(placeChildren(one, id("p"), 1), [{ x: 304, y: 296 }]);
  const blocked = board([art("p")], [art("c1", {}, { x: 304, y: 0 }), "p"], [art("other", {}, { x: 304, y: 296 })]);
  assert.deepEqual(placeChildren(blocked, id("p"), 1), [{ x: 304, y: 592 }]);
});

test("a node its art was brought into is not a child: the next child still goes beside the parent", () => {
  const used = reduce(board([art("p")], [art("room", {}, { x: 304, y: 900 })]), { type: "edge/add", edge: usesEdge("p", "room") });
  assert.deepEqual(placeChildren(used, id("p"), 1), [{ x: 304, y: 0 }]);
});

test("several children are a column centered on a parent that has none, and go below the children it has", () => {
  assert.deepEqual(placeChildren(board([art("p")]), id("p"), 2), [{ x: 304, y: -148 }, { x: 304, y: 148 }]);
  assert.deepEqual(placeChildren(board([art("p")]), id("p"), 3), [{ x: 304, y: -296 }, { x: 304, y: 0 }, { x: 304, y: 296 }]);
  const one = board([art("p")], [art("c1", {}, { x: 304, y: 0 }), "p"]);
  assert.deepEqual(placeChildren(one, id("p"), 2), [{ x: 304, y: 296 }, { x: 304, y: 592 }]);
});

test("a style is no one's base: art drawn in it is a root that does not depend on it, and it gives no art", () => {
  const doc = styled();
  assert.deepEqual([dependents(doc, [id("look")]), baseOf(doc, id("chef")), lineage(doc, id("chef")).map((n) => n.id), outputSource(doc, id("look"))], [[], null, ["chef"], null]);
});

test("a style's next piece goes right of it, below the pieces drawn in it, wherever they were moved", () => {
  assert.deepEqual(placeChildren(styled({}, { x: 304, y: 400 }), id("look"), 1), [{ x: 304, y: 696 }]);
});

/** Art `o` at the origin, with other nodes taking `spots`. */
const taken = (...spots: Array<{ x: number; y: number }>) => board([art("o")], ...spots.map((at, i): [ArtNode] => [art(`n${i}`, {}, at)]));

test("a copy goes directly below the original, or else right of it, above it, then left of it", () => {
  assert.deepEqual(placeCopies(taken(), [id("o")]), [{ x: 0, y: 296 }]);
  assert.deepEqual(placeCopies(taken({ x: 0, y: 296 }), [id("o")]), [{ x: 304, y: 0 }]);
  assert.deepEqual(placeCopies(taken({ x: 0, y: 296 }, { x: 304, y: 0 }), [id("o")]), [{ x: 0, y: -296 }]);
  assert.deepEqual(placeCopies(taken({ x: 0, y: 296 }, { x: 304, y: 0 }, { x: 0, y: -296 }), [id("o")]), [{ x: -304, y: 0 }]);
});

test("copies of several nodes keep their layout, and move together to the nearest spot with room for all of them", () => {
  const pair = taken({ x: 304, y: 0 });
  assert.deepEqual(placeCopies(pair, [id("o"), id("n0")]), [{ x: 0, y: 296 }, { x: 304, y: 296 }]);
  // Below the right one is taken, so the pair goes above rather than split up.
  assert.deepEqual(placeCopies(board([art("o")], [art("n0", {}, { x: 304, y: 0 })], [art("n1", {}, { x: 304, y: 296 })]), [id("o"), id("n0")]), [{ x: 0, y: -296 }, { x: 304, y: -296 }]);
});

test("new roots are a column centered on the point they are placed at", () => {
  assert.deepEqual(placeInSight(EMPTY_BOARD, { x: 120, y: 132 }, 1), [{ x: 0, y: 0 }]);
  assert.deepEqual(placeInSight(EMPTY_BOARD, { x: 1000, y: 500 }, 2), [{ x: 880, y: 220 }, { x: 880, y: 516 }]);
  assert.deepEqual(placeInSight(EMPTY_BOARD, { x: 1000, y: 500 }, 3), [{ x: 880, y: 72 }, { x: 880, y: 368 }, { x: 880, y: 664 }]);
});

test("new roots that do not fit at that point go to the nearest spot with room for all of them", () => {
  const one = board([art("a")]);
  assert.deepEqual(placeInSight(one, { x: 120, y: 132 }, 1), [{ x: 0, y: 296 }]);
  assert.deepEqual(placeInSight(one, { x: 120, y: 132 }, 2), [{ x: 304, y: -148 }, { x: 304, y: 148 }]);
  // A node off the grid still blocks every spot it comes near.
  assert.deepEqual(placeInSight(board([art("a", {}, { x: 100, y: 50 })]), { x: 120, y: 132 }, 1), [{ x: 0, y: -296 }]);
});
