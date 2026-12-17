import { test } from "node:test";
import assert from "node:assert/strict";
import { basesOf, componentRows, treeRows } from "../../src/components/board/node-tree.ts";
import { EMPTY_BOARD, FIRST_PAGE_ID, toPageId } from "../../src/lib/board/doc.ts";
import type { BoardDoc } from "../../src/lib/board/doc.ts";
import { reduce } from "../../src/lib/board/reduce.ts";
import { art, baseEdge, componentEdge, id, style, styleEdge } from "./support.ts";

const SECOND = toPageId("page-2");

/**
 * Page 1: root `knight` with versions `knight2` (above `knight3`) and `knight3`, which has `knight4`;
 * root `slime` above `knight` on the board; style `look` with piece `chef` drawn in it.
 * Page 2: root `tree`.
 */
function sample(): BoardDoc {
  let doc = reduce(EMPTY_BOARD, { type: "page/add", page: { id: SECOND, title: "Page 2" } });
  const add = (node: Parameters<typeof reduce>[1] & { type: "node/add" }) => {
    doc = reduce(doc, node);
  };
  add({ type: "node/add", node: art("knight", {}, { x: 0, y: 400 }) });
  add({ type: "node/add", node: art("knight3", {}, { x: 300, y: 600 }), edges: [baseEdge("knight", "knight3")] });
  add({ type: "node/add", node: art("knight2", {}, { x: 300, y: 400 }), edges: [baseEdge("knight", "knight2")] });
  add({ type: "node/add", node: art("knight4", {}, { x: 600, y: 600 }), edges: [baseEdge("knight3", "knight4")] });
  add({ type: "node/add", node: art("slime", {}, { x: 0, y: 0 }) });
  add({ type: "node/add", node: style("look", {}, { x: 0, y: 900 }) });
  add({ type: "node/add", node: art("chef", {}, { x: 300, y: 900 }), edges: [styleEdge("look", "chef")] });
  add({ type: "node/add", node: art("tree", {}, { x: 0, y: 0 }, SECOND) });
  return doc;
}

test("a page's nodes list top to bottom, each followed by the versions made from it, one level deeper", () => {
  assert.deepEqual(treeRows(sample(), FIRST_PAGE_ID, new Set()), [
    { id: "slime", depth: 0, parent: false },
    { id: "knight", depth: 0, parent: true },
    { id: "knight2", depth: 1, parent: false },
    { id: "knight3", depth: 1, parent: true },
    { id: "knight4", depth: 2, parent: false },
    { id: "look", depth: 0, parent: false },
    { id: "chef", depth: 0, parent: false },
  ]);
  assert.deepEqual(treeRows(sample(), SECOND, new Set()), [{ id: "tree", depth: 0, parent: false }]);
});

test("a collapsed node keeps its row and hides every version under it", () => {
  assert.deepEqual(
    treeRows(sample(), FIRST_PAGE_ID, new Set([id("knight")])).map((row) => row.id),
    ["slime", "knight", "look", "chef"],
  );
  assert.deepEqual(
    treeRows(sample(), FIRST_PAGE_ID, new Set([id("knight3")])).map((row) => row.id),
    ["slime", "knight", "knight2", "knight3", "look", "chef"],
  );
});

test("the bases of a version run up to its root, nearest first", () => {
  const doc = sample();
  assert.deepEqual(basesOf(doc, id("knight4")), ["knight3", "knight"]);
  assert.deepEqual(basesOf(doc, id("slime")), []);
});

test("components list page by page with the pieces made from each, and pages without one are left out", () => {
  let doc = sample();
  doc = reduce(doc, { type: "art/component", id: id("knight"), component: true });
  doc = reduce(doc, { type: "art/component", id: id("tree"), component: true });
  doc = reduce(doc, { type: "node/add", node: art("smith", {}, { x: 0, y: 1200 }), edges: [componentEdge("knight", "smith")] });
  doc = reduce(doc, { type: "node/add", node: art("guard", {}, { x: 300, y: 1200 }), edges: [componentEdge("knight", "guard")] });
  assert.deepEqual(componentRows(doc), [
    { page: FIRST_PAGE_ID, components: [{ id: "knight", pieces: 2 }] },
    { page: SECOND, components: [{ id: "tree", pieces: 0 }] },
  ]);
  assert.deepEqual(componentRows(sample()), []);
});
