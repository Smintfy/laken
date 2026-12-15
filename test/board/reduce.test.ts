import { test } from "node:test";
import assert from "node:assert/strict";
import { toEdgeId } from "../../src/lib/board/doc.ts";
import { reduce } from "../../src/lib/board/reduce.ts";
import { thread } from "../../src/lib/board/thread.ts";
import { art, baseEdge, board, id, say, style, styleEdge, styled, usesEdge } from "./support.ts";

const doc = board([art("root")], [art("a"), "root"], [art("a1"), "a"], [art("b"), "root"], [art("solo")]);

test("rename, move and patch change what they name, and return the same board when nothing changes", () => {
  assert.equal(reduce(doc, { type: "board/rename", title: "Mine" }).title, "Mine");
  assert.equal(reduce(doc, { type: "board/rename", title: "Untitled" }), doc);

  const moved = reduce(doc, { type: "node/move", id: id("a"), position: { x: 5, y: 6 } });
  assert.deepEqual(moved.nodes[id("a")].position, { x: 5, y: 6 });
  assert.equal(moved.nodes[id("b")], doc.nodes[id("b")]);
  assert.equal(moved.edges, doc.edges);
  assert.equal(reduce(doc, { type: "node/move", id: id("a"), position: { x: 0, y: 0 } }), doc);

  const patched = reduce(doc, { type: "art/patch", id: id("a"), patch: { source: "x", unseen: true } });
  assert.deepEqual(patched.nodes[id("a")], art("a", { source: "x", unseen: true }));
  assert.equal(reduce(doc, { type: "art/patch", id: id("a"), patch: { source: "", unseen: false } }), doc);
});

test("moving or patching a node that is gone does nothing, because async work can outlive its node", () => {
  assert.equal(reduce(doc, { type: "node/move", id: id("gone"), position: { x: 1, y: 1 } }), doc);
  assert.equal(reduce(doc, { type: "art/patch", id: id("gone"), patch: { source: "x" } }), doc);
  assert.equal(reduce(doc, { type: "node/remove", id: id("gone") }), doc);
  assert.equal(reduce(doc, { type: "edge/remove", id: toEdgeId("nope") }), doc);
});

test("style/patch changes a style, and returns the same board for an art node, a missing one, or equal values", () => {
  const doc = styled({ text: "16x16" });
  const patched = reduce(doc, { type: "style/patch", id: id("look"), patch: { title: "Kairosoft", text: "32x32, no outline" } });
  assert.deepEqual(patched.nodes[id("look")], style("look", { title: "Kairosoft", text: "32x32, no outline" }));
  assert.equal(reduce(doc, { type: "style/patch", id: id("look"), patch: { title: "look", text: "16x16" } }), doc);
  assert.equal(reduce(doc, { type: "style/patch", id: id("chef"), patch: { text: "x" } }), doc);
  assert.equal(reduce(doc, { type: "style/patch", id: id("gone"), patch: { text: "x" } }), doc);
  assert.equal(reduce(doc, { type: "art/patch", id: id("look"), patch: { source: "x" } }), doc);
});

test("removing a style keeps the art drawn in it and drops the edge between them", () => {
  const doc = styled();
  assert.deepEqual(doc.edges, [styleEdge("look", "chef")]);
  const next = reduce(doc, { type: "node/remove", id: id("look") });
  assert.deepEqual([Object.keys(next.nodes), next.edges], [["chef"], []]);
});

test("node/add wires the new node's inputs together with the node", () => {
  const next = reduce(doc, { type: "node/add", node: art("a2"), edges: [baseEdge("a", "a2"), usesEdge("b", "a2"), usesEdge("solo", "a2")] });
  assert.deepEqual(next.edges.slice(-3), [baseEdge("a", "a2"), usesEdge("b", "a2"), usesEdge("solo", "a2")]);
  assert.deepEqual(next.nodes[id("a2")], art("a2"));
  assert.equal(reduce(doc, { type: "node/add", node: art("a2") }).edges, doc.edges);
  assert.throws(() => reduce(doc, { type: "node/add", node: art("a2"), edges: [baseEdge("a", "a2"), baseEdge("a", "b")] }), /must lead into the node it is added with/);
});

test("an input that takes one edge refuses a second; `uses` takes one from each node", () => {
  const looks = reduce(reduce(doc, { type: "node/add", node: style("s1") }), { type: "node/add", node: style("s2") });
  assert.throws(() => reduce(looks, { type: "node/add", node: art("c"), edges: [styleEdge("s1", "c"), styleEdge("s2", "c")] }), /edge s2~>c leads into 'style', which is already connected/);
  const used = reduce(doc, { type: "node/add", node: art("c"), edges: [usesEdge("a", "c")] });
  assert.deepEqual(reduce(used, { type: "edge/add", edge: usesEdge("b", "c") }).edges.slice(-2), [usesEdge("a", "c"), usesEdge("b", "c")]);
  assert.throws(() => reduce(used, { type: "edge/add", edge: { ...usesEdge("a", "c"), id: toEdgeId("again") } }), /edge again leads into 'uses', which is already connected/);
});

test("removing a node whose art another was made with keeps that node and drops the edge between them", () => {
  const next = reduce(reduce(doc, { type: "node/add", node: art("room"), edges: [baseEdge("b", "room"), usesEdge("solo", "room")] }), { type: "node/remove", id: id("solo") });
  assert.deepEqual([Object.keys(next.nodes), next.edges.slice(-1)], [["root", "a", "a1", "b", "room"], [baseEdge("b", "room")]]);
});

test("node/remove takes every dependent and every edge touching them", () => {
  const next = reduce(doc, { type: "node/remove", id: id("a") });
  assert.deepEqual(Object.keys(next.nodes), ["root", "b", "solo"]);
  assert.deepEqual(next.edges, [baseEdge("root", "b")]);
});

test("edges into a fixed input are neither drawn nor removed by hand", () => {
  assert.throws(() => reduce(doc, { type: "edge/add", edge: baseEdge("solo", "root") }), /'base' is set when the node is made and cannot be rewired/);
  assert.throws(() => reduce(doc, { type: "edge/remove", id: baseEdge("root", "a").id }), /is a node's lineage; it goes only with the node/);
});

test("anything that would corrupt the board throws", () => {
  assert.throws(() => reduce(doc, { type: "node/add", node: art("a") }), /node a is already on the board/);
  assert.throws(() => reduce(doc, { type: "node/add", node: art("c"), edges: [baseEdge("gone", "c")] }), /names a node that is not on the board/);
  assert.throws(() => reduce(doc, { type: "node/add", node: art("c"), edges: [{ ...baseEdge("a", "c"), from: { node: id("a"), port: "nope" } }] }), /names a port its node does not have/);
  assert.throws(() => reduce(doc, { type: "edge/add", edge: baseEdge("gone", "solo") }), /names a node that is not on the board/);
  assert.throws(() => reduce(doc, { type: "edge/add", edge: baseEdge("root", "a") }), /edge root->a is already on the board/);
});

test("a node's thread is the turn of every node from its root down to it", () => {
  let next = doc;
  for (const [node, text] of [["root", "draw a cat"], ["a", "make it orange"], ["a1", "add a hat"], ["b", "make it blue"]] as const) {
    next = reduce(next, { type: "art/patch", id: id(node), patch: { turn: [say("user", text), say("assistant", `ok: ${text}`)] } });
  }
  const texts = (node: string) => thread(next, id(node)).map((m) => (m.parts[0].type === "text" ? m.parts[0].text : ""));
  assert.deepEqual(texts("a1"), ["draw a cat", "ok: draw a cat", "make it orange", "ok: make it orange", "add a hat", "ok: add a hat"]);
  assert.deepEqual(texts("b"), ["draw a cat", "ok: draw a cat", "make it blue", "ok: make it blue"]);
  assert.deepEqual(texts("solo"), []);
});
