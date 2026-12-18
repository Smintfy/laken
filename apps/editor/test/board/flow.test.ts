import { test } from "node:test";
import assert from "node:assert/strict";
import { createFlowMapping, tintOf } from "../../src/components/board/flow.ts";
import { lightDoc } from "../../src/lib/board/delta.ts";
import { KINDS, toSlotName } from "../../src/lib/board/doc.ts";
import { reduce } from "../../src/lib/board/reduce.ts";
import { art, board, componentEdge, id, styled, usesEdge } from "./support.ts";

const doc = board([art("a", {}, { x: 0, y: 0 })], [art("b", {}, { x: 304, y: 0 }), "a"], [art("c", {}, { x: 0, y: 296 })]);

test("a board node becomes a fixed-size flow node with all its handles, inputs spaced down the left of its card, and its edge a lineage one", () => {
  const mapping = createFlowMapping();
  const [a] = mapping.nodes(lightDoc(doc), [id("a")], []);
  assert.deepEqual(a, {
    id: "a",
    type: "art",
    position: { x: 0, y: 0 },
    data: { art: lightDoc(doc).nodes[id("a")].data, attached: false, wired: ["art"], slots: [] },
    width: 240,
    height: 264,
    measured: { width: 240, height: 264 },
    handles: [
      { id: "base", type: "target", position: "left", x: -4, y: 60, width: 8, height: 8 },
      { id: "component", type: "target", position: "left", x: -4, y: 100, width: 8, height: 8 },
      { id: "style", type: "target", position: "left", x: -4, y: 140, width: 8, height: 8 },
      { id: "palette", type: "target", position: "left", x: -4, y: 180, width: 8, height: 8 },
      { id: "uses", type: "target", position: "left", x: -4, y: 220, width: 8, height: 8 },
      { id: "art", type: "source", position: "right", x: 236, y: 140, width: 8, height: 8 },
    ],
    selected: true,
    ariaLabel: "a",
  });
  assert.deepEqual(mapping.edges(lightDoc(doc)), [
    { id: "a->b", type: "wire", source: "a", sourceHandle: "art", target: "b", targetHandle: "base", data: { tint: "art", label: null, dashed: false }, selectable: false, deletable: false, focusable: false },
  ]);
});

test("a style becomes a style flow node with its one output, and its edge into a piece a fixed one", () => {
  const doc = styled({ text: "16x16" });
  const mapping = createFlowMapping();
  const [look] = mapping.nodes(lightDoc(doc), [], []);
  assert.deepEqual(look, {
    id: "look",
    type: "style",
    position: { x: 0, y: 0 },
    data: { style: { title: "look", text: "16x16" }, attached: false, wired: ["style"], slots: [] },
    width: 240,
    height: 264,
    measured: { width: 240, height: 264 },
    handles: [{ id: "style", type: "source", position: "right", x: 236, y: 140, width: 8, height: 8 }],
    selected: false,
    ariaLabel: "look",
  });
  assert.deepEqual(mapping.edges(lightDoc(doc)), [
    { id: "look~>chef", type: "wire", source: "look", sourceHandle: "style", target: "chef", targetHandle: "style", data: { tint: "style", label: "style", dashed: false }, selectable: false, deletable: false, focusable: false },
  ]);
});

test("a wire takes the colour of what it carries; art brought in is dashed, and every input but the lineage names its wire", () => {
  const used = reduce(doc, { type: "edge/add", edge: usesEdge("c", "b") });
  assert.deepEqual(createFlowMapping().edges(lightDoc(used)).map((e) => [e.id, e.data]), [
    ["a->b", { tint: "art", label: null, dashed: false }],
    ["c=>b", { tint: "art", label: "uses", dashed: true }],
  ]);
});

test("a new piece's wire from its component is in the component colour, solid and named, and so is the port it leads into", () => {
  const piece = reduce(doc, { type: "node/add", node: art("knight", {}, { x: 304, y: 296 }), edges: [componentEdge("c", "knight")] });
  const mapping = createFlowMapping();
  assert.deepEqual(mapping.edges(lightDoc(piece)).map((e) => [e.id, e.targetHandle, e.data]), [
    ["a->b", "base", { tint: "art", label: null, dashed: false }],
    ["c#>knight", "component", { tint: "component", label: "component", dashed: false }],
  ]);
  assert.deepEqual(mapping.nodes(lightDoc(piece), [], []).map((n) => [n.id, n.data.wired]), [["a", ["art"]], ["b", ["base"]], ["c", ["art"]], ["knight", ["component"]]]);
  assert.deepEqual(KINDS.art.inputs.map((input) => [input.id, tintOf(input)]), [["base", "art"], ["component", "component"], ["style", "style"], ["palette", "palette"], ["uses", "art"]]);
});

test("an unchanged board maps to the same flow nodes and edges", () => {
  const mapping = createFlowMapping();
  const nodes = mapping.nodes(lightDoc(doc), [id("a")], []);
  const edges = mapping.edges(lightDoc(doc));
  const again = mapping.nodes(lightDoc(doc), [id("a")], []);
  assert.deepEqual(again.map((n, i) => n === nodes[i]), [true, true, true]);
  assert.equal(mapping.edges(lightDoc(doc))[0], edges[0]);
});

test("changing the selection replaces only the two nodes involved", () => {
  const mapping = createFlowMapping();
  const before = mapping.nodes(lightDoc(doc), [id("a")], []);
  const after = mapping.nodes(lightDoc(doc), [id("b")], []);
  assert.deepEqual(after.map((n, i) => n === before[i]), [false, false, true]);
  assert.deepEqual(after.map((n) => [n.id, n.selected]), [["a", false], ["b", true], ["c", false]]);
});

test("a node joining the selection is the only one replaced", () => {
  const mapping = createFlowMapping();
  const before = mapping.nodes(lightDoc(doc), [id("a")], []);
  const after = mapping.nodes(lightDoc(doc), [id("c"), id("a")], []);
  assert.deepEqual(after.map((n, i) => n === before[i]), [true, true, false]);
  assert.deepEqual(after.map((n) => [n.id, n.selected]), [["a", true], ["b", false], ["c", true]]);
});

test("moving a node replaces only that node", () => {
  const mapping = createFlowMapping();
  const before = mapping.nodes(lightDoc(doc), [], []);
  const moved = reduce(doc, { type: "node/move", id: id("c"), position: { x: 10, y: 400 } });
  const after = mapping.nodes(lightDoc(moved), [], []);
  assert.deepEqual(after.map((n, i) => n === before[i]), [true, true, false]);
  assert.deepEqual(after[2].position, { x: 10, y: 400 });
});

test("each node knows the ports its edges use, so only those are drawn", () => {
  const used = reduce(doc, { type: "edge/add", edge: usesEdge("c", "b") });
  assert.deepEqual(createFlowMapping().nodes(lightDoc(used), [], []).map((n) => [n.id, n.data.wired]), [["a", ["art"]], ["b", ["base", "uses"]], ["c", ["art"]]]);
  assert.deepEqual(createFlowMapping().nodes(lightDoc(reduce(used, { type: "node/remove", id: id("a") })), [], []).map((n) => [n.id, n.data.wired]), [["b", ["uses"]], ["c", ["art"]]]);
});

test("bringing a node into the prompt, or wiring it, replaces only that node", () => {
  const mapping = createFlowMapping();
  const before = mapping.nodes(lightDoc(doc), [], []);
  const attached = mapping.nodes(lightDoc(doc), [], [id("c")]);
  assert.deepEqual([attached.map((n, i) => n === before[i]), attached.map((n) => n.data.attached)], [[true, true, false], [false, false, true]]);
  const wired = mapping.nodes(lightDoc(reduce(doc, { type: "edge/add", edge: usesEdge("a", "b") })), [], [id("c")]);
  assert.deepEqual(wired.map((n, i) => n === attached[i]), [true, false, true]);
});

test("a node carries the names of the slots it is behind, in slot-name order; a deleted node's slot names no card", () => {
  const filled = [
    { type: "slot/fill", name: toSlotName("worker_walk"), node: id("b"), asset: "walk" },
    { type: "slot/fill", name: toSlotName("desk"), node: id("b"), asset: "desk" },
    { type: "slot/fill", name: toSlotName("chair"), node: id("c"), asset: "chair" },
    { type: "slot/add", name: toSlotName("lamp") },
  ] as const;
  const slotted = filled.reduce((next, action) => reduce(next, action), doc);
  assert.deepEqual(createFlowMapping().nodes(lightDoc(slotted), [], []).map((n) => [n.id, n.data.slots]), [["a", []], ["b", ["desk", "worker_walk"]], ["c", ["chair"]]]);
  const gone = reduce(slotted, { type: "node/remove", id: id("c") });
  assert.deepEqual(createFlowMapping().nodes(lightDoc(gone), [], []).map((n) => [n.id, n.data.slots]), [["a", []], ["b", ["desk", "worker_walk"]]]);
});

test("filling or clearing a slot replaces only the node behind it", () => {
  const mapping = createFlowMapping();
  const before = mapping.nodes(lightDoc(doc), [], []);
  const filled = reduce(doc, { type: "slot/fill", name: toSlotName("desk"), node: id("b"), asset: "desk" });
  const after = mapping.nodes(lightDoc(filled), [], []);
  assert.deepEqual(after.map((n, i) => n === before[i]), [true, false, true]);
  const named = mapping.nodes(lightDoc(reduce(filled, { type: "slot/add", name: toSlotName("lamp") })), [], []);
  assert.deepEqual(named.map((n, i) => n === after[i]), [true, true, true]);
  const cleared = mapping.nodes(lightDoc(reduce(filled, { type: "slot/clear", name: toSlotName("desk") })), [], []);
  assert.deepEqual([cleared.map((n, i) => n === after[i]), cleared[1].data.slots], [[true, false, true], []]);
});
