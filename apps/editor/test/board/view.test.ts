import assert from "node:assert/strict";
import { test } from "node:test";
import { newNodeId, toPageId } from "../../src/lib/board/doc.ts";
import type { NodeId, NodeKind, PageId } from "../../src/lib/board/doc.ts";
import { lookAfter, surviving } from "../../src/lib/board/view.ts";
import type { BoardView, Look } from "../../src/lib/board/view.ts";

const art = newNodeId();
const other = newNodeId();
const style = newNodeId();
const far = newNodeId();
const gone = newNodeId();
const beep = newNodeId();
const HERE = toPageId("here"), THERE = toPageId("there"), LAST = toPageId("last");
const pages = [{ id: HERE }, { id: THERE }, { id: LAST }];
const doc: { pages: Array<{ id: PageId }>; nodes: Record<NodeId, { kind: NodeKind; page: PageId }> } = {
  pages,
  nodes: { [art]: { kind: "art", page: HERE }, [other]: { kind: "art", page: HERE }, [style]: { kind: "style", page: HERE }, [far]: { kind: "art", page: THERE }, [beep]: { kind: "sound", page: HERE } },
};
const here = (view: BoardView): Look => ({ page: HERE, view });
const board: BoardView = { mode: "board", selected: [] };

test("one art node made while another is open opens it; a style made then is selected on the board", () => {
  assert.deepEqual(lookAfter(here({ mode: "focus", node: other }), { kind: "made", ids: [art], from: other, nodeKind: "art" }, doc), here({ mode: "focus", node: art }));
  assert.deepEqual(lookAfter(here({ mode: "focus", node: other }), { kind: "made", ids: [style], from: null, nodeKind: "style" }, doc), here({ mode: "board", selected: [style] }));
  assert.deepEqual(lookAfter(here(board), { kind: "made", ids: [art], from: null, nodeKind: "art" }, doc), here({ mode: "board", selected: [art] }));
});

test("several nodes made go to the board with the node they came from selected, all in sight", () => {
  assert.deepEqual(lookAfter(here({ mode: "focus", node: other }), { kind: "made", ids: [art, style], from: other, nodeKind: "art" }, doc), here({ mode: "board", selected: [other], reveal: [art, style] }));
  assert.deepEqual(lookAfter(here({ mode: "focus", node: other }), { kind: "made", ids: [art, style], from: null, nodeKind: "art" }, doc), here({ mode: "board", selected: [], reveal: [art, style] }));
});

test("nodes made on another page open that page", () => {
  assert.deepEqual(lookAfter(here({ mode: "board", selected: [art] }), { kind: "made", ids: [far], from: null, nodeKind: "art" }, doc), { page: THERE, view: { mode: "board", selected: [far] } });
});

test("shown nodes are selected each once, without those not on the board, and only several are brought into sight", () => {
  assert.deepEqual(lookAfter(here({ mode: "focus", node: other }), { kind: "shown", ids: [art, art, gone] }, doc), here({ mode: "board", selected: [art] }));
  assert.deepEqual(lookAfter(here(board), { kind: "shown", ids: [art, style] }, doc), here({ mode: "board", selected: [art, style], reveal: [art, style] }));
});

test("showing nodes opens the page of the first on the board, and selects only those on it", () => {
  assert.deepEqual(lookAfter(here(board), { kind: "shown", ids: [gone, far, art] }, doc), { page: THERE, view: { mode: "board", selected: [far] } });
  assert.deepEqual(lookAfter({ page: THERE, view: board }, { kind: "shown", ids: [gone] }, doc), { page: THERE, view: board });
});

test("only an art node or a sound on the board opens, on its page", () => {
  const before = here({ mode: "board", selected: [other] });
  assert.deepEqual(lookAfter(before, { kind: "opened", node: beep }, doc), here({ mode: "focus", node: beep }));
  assert.deepEqual(lookAfter(before, { kind: "opened", node: art }, doc), here({ mode: "focus", node: art }));
  assert.deepEqual(lookAfter(before, { kind: "opened", node: far }, doc), { page: THERE, view: { mode: "focus", node: far } });
  assert.equal(lookAfter(before, { kind: "opened", node: style }, doc), before);
  assert.equal(lookAfter(before, { kind: "opened", node: gone }, doc), before);
});

test("a page to open opens with nothing selected, unless it is gone", () => {
  const before = here({ mode: "board", selected: [art] });
  assert.deepEqual(lookAfter(before, { kind: "paged", page: LAST }, doc), { page: LAST, view: board });
  assert.equal(lookAfter(before, { kind: "paged", page: toPageId("gone") }, doc), before);
});

test("undo goes back to the board with what was selected then, an open node counting as selected, nothing brought into sight, on the page that shows the change", () => {
  assert.deepEqual(lookAfter(here({ mode: "focus", node: other }), { kind: "restored", then: { mode: "focus", node: art }, page: HERE }, doc), here({ mode: "board", selected: [art] }));
  assert.deepEqual(lookAfter(here(board), { kind: "restored", then: { mode: "board", selected: [art, gone], reveal: [art, gone] }, page: HERE }, doc), here({ mode: "board", selected: [art] }));
  assert.deepEqual(lookAfter(here(board), { kind: "restored", then: { mode: "board", selected: [art, far] }, page: THERE }, doc), { page: THERE, view: { mode: "board", selected: [far] } });
});

test("a look keeps only nodes still on its page, and an open node that went leaves the board with nothing selected", () => {
  const kept = here({ mode: "board", selected: [art], reveal: [art] });
  assert.equal(surviving(kept, doc), kept);
  assert.deepEqual(surviving(here({ mode: "board", selected: [art, gone, far], reveal: [gone] }), doc), here({ mode: "board", selected: [art], reveal: [] }));
  assert.deepEqual(surviving(here({ mode: "focus", node: gone }), doc), here(board));
  assert.deepEqual(surviving(here({ mode: "focus", node: far }), doc), here(board));
});

test("a look whose page went opens the page that was right of it, or left of the last, and the first when no one knows where it was", () => {
  const without = (id: PageId) => ({ pages: pages.filter((page) => page.id !== id), nodes: doc.nodes });
  assert.deepEqual(surviving(here({ mode: "board", selected: [art] }), without(HERE), pages), { page: THERE, view: board });
  assert.deepEqual(surviving({ page: LAST, view: board }, without(LAST), pages), { page: THERE, view: board });
  assert.deepEqual(surviving({ page: LAST, view: board }, without(LAST)), { page: HERE, view: board });
  assert.deepEqual(surviving({ page: THERE, view: board }, { pages: [{ id: HERE }], nodes: doc.nodes }, pages), { page: HERE, view: board });
});

test("a sound made from the sound that is open opens in its place, as art made from open art does", () => {
  assert.deepEqual(lookAfter(here({ mode: "focus", node: other }), { kind: "made", ids: [beep], from: other, nodeKind: "sound" }, doc), here({ mode: "focus", node: beep }));
  assert.deepEqual(lookAfter(here({ mode: "focus", node: other }), { kind: "made", ids: [style], from: null, nodeKind: "style" }, doc), here({ mode: "board", selected: [style] }));
});
