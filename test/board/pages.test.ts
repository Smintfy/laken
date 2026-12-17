import { test } from "node:test";
import assert from "node:assert/strict";
import { FIRST_PAGE, FIRST_PAGE_ID, toPageId, toSlotName } from "../../src/lib/board/doc.ts";
import type { BoardDoc } from "../../src/lib/board/doc.ts";
import { nextPageTitle, onPage, pageToShow } from "../../src/lib/board/pages.ts";
import { reduce } from "../../src/lib/board/reduce.ts";
import type { BoardAction } from "../../src/lib/board/reduce.ts";
import { nodeContext } from "../../src/lib/steer/outline.ts";
import { art, baseEdge, board, id, style } from "./support.ts";

const UI = toPageId("ui"), NPCS = toPageId("npcs");
const after = (doc: BoardDoc, ...actions: Array<BoardAction>) => actions.reduce(reduce, doc);

/** Three pages: the first holds root and kid, UI holds a menu and a style, NPCs holds nothing. A slot is filled from kid. */
const doc = after(
  board([art("root")], [art("kid"), "root"]),
  { type: "page/add", page: { id: UI, title: "UI" } },
  { type: "page/add", page: { id: NPCS, title: "NPCs" } },
  { type: "node/add", node: art("menu", {}, { x: 0, y: 0 }, UI) },
  { type: "node/add", node: art("button", {}, { x: 336, y: 0 }, UI), edges: [baseEdge("menu", "button")] },
  { type: "node/add", node: style("flat", {}, { x: 0, y: 360 }, UI) },
  { type: "slot/fill", name: toSlotName("kid"), node: id("kid"), asset: "kid" },
);

test("a page shows its own nodes and the edges between them, and keeps the rest of the board; a board on one page is shown as it is", () => {
  const ui = onPage(doc, UI);
  assert.deepEqual([Object.keys(ui.nodes), ui.edges, ui.pages, ui.slots], [["menu", "button", "flat"], [baseEdge("menu", "button")], doc.pages, doc.slots]);
  assert.deepEqual([Object.keys(onPage(doc, NPCS).nodes), onPage(doc, NPCS).edges], [[], []]);
  const one = board([art("root")], [art("kid"), "root"]);
  assert.equal(onPage(one, FIRST_PAGE_ID), one);
});

test("a new page is called Page N, the first number past the pages there are that no page has, case and accents ignored", () => {
  assert.equal(nextPageTitle([FIRST_PAGE]), "Page 2");
  assert.equal(nextPageTitle([{ id: UI, title: "UI" }, { id: NPCS, title: "NPCs" }]), "Page 3");
  assert.equal(nextPageTitle([FIRST_PAGE, { id: UI, title: "pâge 3" }]), "Page 4");
  assert.equal(nextPageTitle([{ id: FIRST_PAGE_ID, title: "Page 2" }]), "Page 3");
});

test("undo and redo stay on the open page when the change is on it or on no page, and else go to the page it touched", () => {
  const added = reduce(doc, { type: "node/add", node: art("guard", {}, { x: 0, y: 0 }, NPCS) });
  assert.equal(pageToShow(added, doc, UI, UI), NPCS, "undoing an add on NPCs while on UI shows NPCs");
  assert.equal(pageToShow(added, doc, NPCS, NPCS), NPCS);
  const moved = reduce(doc, { type: "node/move", id: id("menu"), position: { x: 5, y: 5 } });
  assert.equal(pageToShow(moved, doc, FIRST_PAGE_ID, FIRST_PAGE_ID), UI, "a node moved on UI");
  const relabeled = reduce(doc, { type: "page/rename", id: NPCS, title: "Villagers" });
  assert.equal(pageToShow(relabeled, doc, UI, UI), UI, "a rename touches no page");
  const restyled = reduce(doc, { type: "style/patch", id: id("flat"), patch: { text: "flat, 1px outline" } });
  assert.equal(pageToShow(restyled, doc, NPCS, NPCS), UI, "a style's new text");
  const repainted = reduce(doc, { type: "art/patch", id: id("menu"), patch: { source: "new art" } });
  assert.equal(pageToShow(repainted, doc, NPCS, NPCS), NPCS, "art is never history");
  const marked = reduce(doc, { type: "art/component", id: id("menu"), component: true });
  assert.equal(pageToShow(marked, doc, NPCS, NPCS), UI, "whether art is a component is");
});

test("undoing a page's removal shows it again, empty or not; undoing a page's add while on it goes back to the page open before", () => {
  const removed = reduce(doc, { type: "page/remove", id: UI });
  assert.equal(pageToShow(removed, doc, FIRST_PAGE_ID, UI), UI);
  assert.equal(pageToShow(removed, doc, NPCS, UI), UI);
  const emptied = reduce(doc, { type: "page/remove", id: NPCS });
  assert.equal(pageToShow(emptied, doc, UI, NPCS), NPCS, "an empty page brought back opens too");
  const page = toPageId("new");
  const added = reduce(doc, { type: "page/add", page: { id: page, title: "Page 4" } });
  assert.equal(pageToShow(added, doc, page, NPCS), NPCS, "undoing the add goes back to where the user added it from");
  assert.equal(pageToShow(added, doc, page, page), FIRST_PAGE_ID, "with nowhere known to go back to, the first page");
  assert.equal(pageToShow(doc, added, NPCS, page), page, "redoing it opens the page again");
});

test("undoing a move to another page stays on the page the user is on when it was one of the two", () => {
  const moved = reduce(doc, { type: "node/page", page: NPCS, nodes: [{ id: id("kid"), position: { x: 0, y: 0 } }] });
  assert.equal(pageToShow(moved, doc, FIRST_PAGE_ID, FIRST_PAGE_ID), FIRST_PAGE_ID);
  assert.equal(pageToShow(moved, doc, NPCS, NPCS), NPCS);
  assert.equal(pageToShow(moved, doc, UI, UI), FIRST_PAGE_ID);
});

test("copied context names each node's page once the board has several, and leaves pages out while it has one", () => {
  const project = { id: "p1", title: "Game" };
  assert.equal(nodeContext(doc, project, [id("kid"), id("menu")]), [
    'Laken project "Game" p1:',
    'art kid "kid" on page "Page 1" at (0, 0), made from root.',
    'art menu "menu" on page "UI" at (0, 0).',
  ].join("\n"));
  assert.equal(nodeContext(board([art("root")]), project, [id("root")]), 'Laken project "Game" p1:\nart root "root" at (0, 0).');
});
