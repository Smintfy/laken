import { test } from "node:test";
import assert from "node:assert/strict";
import { EMPTY_BOARD } from "../../src/lib/board/doc.ts";
import { baseOf, canConnect, dependents, lineage, outputSource, placeChildren, placeRoots } from "../../src/lib/board/graph.ts";
import { art, board, id, styled } from "./support.ts";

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
  assert.deepEqual(dependents(wired, id("root")), ["a", "b", "a1"]);
  assert.deepEqual(dependents(wired, id("a")), ["a1"]);
  assert.deepEqual(dependents(wired, id("a1")), []);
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

test("several children are a column centered on a parent that has none, and go below the children it has", () => {
  assert.deepEqual(placeChildren(board([art("p")]), id("p"), 2), [{ x: 304, y: -148 }, { x: 304, y: 148 }]);
  assert.deepEqual(placeChildren(board([art("p")]), id("p"), 3), [{ x: 304, y: -296 }, { x: 304, y: 0 }, { x: 304, y: 296 }]);
  const one = board([art("p")], [art("c1", {}, { x: 304, y: 0 }), "p"]);
  assert.deepEqual(placeChildren(one, id("p"), 2), [{ x: 304, y: 296 }, { x: 304, y: 592 }]);
});

test("a style is no one's base: art drawn in it is a root that does not depend on it, and it gives no art", () => {
  const doc = styled();
  assert.deepEqual([dependents(doc, id("look")), baseOf(doc, id("chef")), lineage(doc, id("chef")).map((n) => n.id), outputSource(doc, id("look"))], [[], null, ["chef"], null]);
});

test("a style's next piece goes right of it, below the pieces drawn in it, wherever they were moved", () => {
  assert.deepEqual(placeChildren(styled({}, { x: 304, y: 400 }), id("look"), 1), [{ x: 304, y: 696 }]);
});

test("a root goes in the left column, in the first free spot", () => {
  assert.deepEqual(placeRoots(EMPTY_BOARD, 1), [{ x: 0, y: 0 }]);
  assert.deepEqual(placeRoots(board([art("a", {}, { x: 40, y: 0 })]), 1), [{ x: 40, y: 296 }]);
});

test("a column of roots goes in the first gap with room for all of it", () => {
  const gap = board([art("a")], [art("b", {}, { x: 0, y: 888 })]);
  assert.deepEqual(placeRoots(gap, 2), [{ x: 0, y: 296 }, { x: 0, y: 592 }]);
  assert.deepEqual(placeRoots(gap, 3), [{ x: 0, y: 1184 }, { x: 0, y: 1480 }, { x: 0, y: 1776 }]);
});
