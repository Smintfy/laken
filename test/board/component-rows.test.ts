import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRows } from "../../src/components/board/component-rows.ts";
import { EMPTY_BOARD, FIRST_PAGE_ID, toPageId } from "../../src/lib/board/doc.ts";
import type { BoardDoc } from "../../src/lib/board/doc.ts";
import { reduce } from "../../src/lib/board/reduce.ts";
import { art, baseEdge, componentEdge, id } from "./support.ts";

const SECOND = toPageId("page-2");

/** Page 1: `knight` low on the board with its version `knight2`, and `slime` above it. Page 2: `tree`. */
function sample(): BoardDoc {
  let doc = reduce(EMPTY_BOARD, { type: "page/add", page: { id: SECOND, title: "Page 2" } });
  doc = reduce(doc, { type: "node/add", node: art("knight", {}, { x: 0, y: 400 }) });
  doc = reduce(doc, { type: "node/add", node: art("knight2", {}, { x: 300, y: 400 }), edges: [baseEdge("knight", "knight2")] });
  doc = reduce(doc, { type: "node/add", node: art("slime", {}, { x: 0, y: 0 }) });
  return reduce(doc, { type: "node/add", node: art("tree", {}, { x: 0, y: 0 }, SECOND) });
}

test("components list page by page, top to bottom, with the pieces made from each; versions are not pieces, and pages without one are left out", () => {
  let doc = sample();
  for (const name of ["knight", "slime", "tree"]) { doc = reduce(doc, { type: "art/component", id: id(name), component: true }); }
  doc = reduce(doc, { type: "node/add", node: art("smith", {}, { x: 0, y: 1200 }), edges: [componentEdge("knight", "smith")] });
  doc = reduce(doc, { type: "node/add", node: art("guard", {}, { x: 300, y: 1200 }), edges: [componentEdge("knight", "guard")] });
  assert.deepEqual(componentRows(doc), [
    { page: FIRST_PAGE_ID, components: [{ id: "slime", pieces: 0 }, { id: "knight", pieces: 2 }] },
    { page: SECOND, components: [{ id: "tree", pieces: 0 }] },
  ]);
  assert.deepEqual(componentRows(sample()), []);
});
