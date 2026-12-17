import assert from "node:assert/strict";
import { test } from "node:test";
import { FIRST_PAGE_ID, toPageId } from "../../src/lib/board/doc.ts";
import type { NodeId } from "../../src/lib/board/doc.ts";
import { LiveRuns, LiveStore } from "../../src/lib/live/client.ts";
import type { Link } from "../../src/lib/live/client.ts";
import type { Host } from "../../src/host/host.ts";
import { converged, direct, ready, when, world } from "./world.ts";

/** Two tabs on one project of a fresh host. */
async function pair() {
  const made = await world();
  const tabs = ["a", "b"].map((session) => new LiveStore(direct(made.host), session, made.project));
  await Promise.all(tabs.map(ready));
  const [a, b] = tabs;
  const end = async () => {
    for (const tab of tabs) { await tab.close(); }
    await made.host.close();
  };
  /** Waits until the host has every op sent so far, each run they started is done, and both tabs show the host's board. */
  const both = async () => {
    for (const tab of tabs) { await tab.settled(); }
    await converged(made.room, made.engine, tabs);
  };
  return { ...made, a, b, tabs, both, end };
}

const titles = (tab: LiveStore) => tab.getSnapshot().doc.pages.map((page) => page.title);
const looks = (tab: LiveStore) => [tab.getSnapshot().page, tab.getSnapshot().view];
const pageOf = (tab: LiveStore, id: NodeId) => tab.getSnapshot().doc.nodes[id]?.page;

/** A link to `host` whose answers to ops wait while held, as on a slow network. */
function slow(host: Host) {
  let gate: PromiseWithResolvers<void> | null = null;
  const link: Link = async (path, init) => {
    const response = await direct(host)(path, init);
    if (path === "/ops" && gate) { await gate.promise; }
    return response;
  };
  return { link, hold: () => { gate = Promise.withResolvers(); }, release: () => { gate?.resolve(); gate = null; } };
}

/** One tab on a fresh host, over a link whose answers to ops can be held. */
async function held() {
  const made = await world();
  const { link, hold, release } = slow(made.host);
  const tab = new LiveStore(link, "a", made.project);
  await ready(tab);
  const { store } = made.room.board;
  const onHost = (done: () => boolean) => when(done, [store.subscribe]);
  const end = async () => {
    await tab.close();
    await made.host.close();
  };
  return { ...made, tab, hold, release, onHost, end };
}

/** Whether `tab` shows node `id` as a component. */
function component(tab: LiveStore, id: NodeId): boolean {
  const node = tab.getSnapshot().doc.nodes[id];
  return node.kind === "art" && node.data.component;
}

test("a page one tab adds shows in both and opens only in that tab; its title shows as it is typed; removed, each tab that had it open opens the page left of it", async () => {
  const { a, b, both, end } = await pair();
  const made = a.addPage();
  await both();
  assert.deepEqual([titles(a), titles(b), a.getSnapshot().page, b.getSnapshot().page], [["Page 1", "Page 2"], ["Page 1", "Page 2"], made, "page-1"]);

  a.dispatch({ type: "page/rename", id: made, title: "NPCs" });
  assert.deepEqual(titles(a), ["Page 1", "NPCs"], "shown before the host has it");
  await both();
  assert.deepEqual(titles(b), ["Page 1", "NPCs"]);

  b.switchPage(made);
  const guard = b.addArt({ title: "guard", source: "" });
  await both();
  assert.deepEqual([pageOf(a, guard), looks(b)], [made, [made, { mode: "board", selected: [guard] }]]);
  a.removePage(made);
  await both();
  assert.deepEqual([titles(a), titles(b), looks(a), looks(b), pageOf(a, guard)], [["Page 1"], ["Page 1"], ["page-1", { mode: "board", selected: [] }], ["page-1", { mode: "board", selected: [] }], undefined]);

  a.undo();
  await both();
  assert.deepEqual([titles(b), pageOf(b, guard), a.getSnapshot().page, b.getSnapshot().page], [["Page 1", "NPCs"], made, made, "page-1"], "undo opens the page it brings back, in the tab that pressed it");
  a.removePage(FIRST_PAGE_ID);
  a.removePage(made);
  await both();
  assert.deepEqual([titles(a), a.refusals()], [["NPCs"], ["the only page cannot be removed"]]);
  await end();
});

test("two tabs show different pages of one project, and what each makes goes on the page it has open", async () => {
  const { a, b, room, both, end } = await pair();
  const ui = a.addPage("UI");
  await both();
  a.switchPage(FIRST_PAGE_ID);
  const [cat, menu, look] = [a.addArt({ title: "cat", source: "" }), b.addArt({ title: "menu", source: "" }), a.addStyle()];
  b.switchPage(ui);
  const button = b.addArt({ title: "button", source: "" });
  const [panel] = new LiveRuns(b).prompt(null, { text: "a panel" });
  await both();
  const { nodes } = room.board.store.getSnapshot().doc;
  assert.deepEqual([cat, menu, look, button, panel].map((id) => nodes[id].page), ["page-1", "page-1", "page-1", ui, ui]);
  assert.deepEqual([a.getSnapshot().page, b.getSnapshot().page], ["page-1", ui]);
  assert.deepEqual(b.getSnapshot().view, { mode: "board", selected: [panel] });

  b.select([cat, button]);
  assert.deepEqual(b.getSnapshot().view, { mode: "board", selected: [button] }, "only nodes of the open page are selected");
  b.tidy([cat, button, panel]);
  await both();
  assert.deepEqual(room.board.store.getSnapshot().doc.nodes[cat].position, nodes[cat].position, "Tidy up moves no node of another page");
  assert.throws(() => b.switchPage(toPageId("gone")), /page gone is not on the board/);
  await end();
});

test("moving nodes to another page cuts each link to a node left behind and moves no tab; a new page is made when none is named; one undo takes it all back", async () => {
  const { a, b, room, both, end } = await pair();
  const [root] = new LiveRuns(a).prompt(null, { text: "a knight" });
  await both();
  const [kid] = new LiveRuns(a).prompt(root, { text: "a hat" });
  await both();
  const edges = () => room.board.store.getSnapshot().doc.edges.map((edge) => [edge.from.node, edge.to.node, edge.to.port]);
  assert.deepEqual(edges(), [[root, kid, "base"]]);
  b.select([kid]);

  const page = a.moveToPage([kid], null);
  await both();
  assert.deepEqual([titles(b), pageOf(b, kid), pageOf(b, root), edges()], [["Page 1", "Page 2"], page, "page-1", []]);
  assert.deepEqual([looks(a), looks(b)], [["page-1", { mode: "board", selected: [] }], ["page-1", { mode: "board", selected: [] }]], "the node leaves both selections, and both tabs stay");
  const moved = room.board.store.getSnapshot().doc.nodes[kid];
  assert.ok(moved.kind === "art" && moved.data.inherited.length > 0, "cut from its parent, it keeps the conversation it was built on");
  b.show([kid]);
  assert.deepEqual(looks(b), [page, { mode: "board", selected: [kid] }]);

  a.moveToPage([root], page);
  await both();
  assert.deepEqual([pageOf(a, root), a.getSnapshot().page], [page, "page-1"]);
  a.undo();
  a.undo();
  await both();
  assert.deepEqual([titles(a), pageOf(a, kid), edges(), looks(b)], [["Page 1"], "page-1", [[root, kid, "base"]], ["page-1", { mode: "board", selected: [kid] }]], "the tab on the page that went opens the page before it, with the node it had selected");
  await end();
});

test("a component marked in one tab shows in both, and a prompt from it makes a new piece wired into its component input, with its art and none of its conversation", async () => {
  const { a, b, room, both, end } = await pair();
  const [knight] = new LiveRuns(a).prompt(null, { text: "a knight" });
  await both();
  a.setComponent(knight, true);
  assert.equal(component(a, knight), true, "shown before the host has it");
  await both();
  assert.equal(component(b, knight), true);

  const [piece] = new LiveRuns(b).prompt(knight, { text: "a red one" });
  await both();
  const { doc } = room.board.store.getSnapshot();
  assert.deepEqual(doc.edges.map((edge) => [edge.from.node, edge.to.node, edge.to.port]), [[knight, piece, "component"]]);
  const made = doc.nodes[piece], from = doc.nodes[knight];
  assert.ok(made.kind === "art" && from.kind === "art");
  assert.deepEqual([made.data.component, made.data.inherited, made.data.turn.map((message) => message.role)], [false, [], ["user", "assistant"]]);
  assert.deepEqual(made.data.turn[0].parts.map((part) => part.type), ["data-component", "text"], "the component's art goes with the prompt");
  assert.equal(component(a, piece), false);

  b.setComponent(knight, false);
  await both();
  assert.equal(component(a, knight), false);
  a.undo();
  await both();
  assert.equal(component(b, knight), true, "the mark is a step undo takes back");
  await end();
});

test("undo opens the page that shows what it took back, in the tab that pressed it", async () => {
  const { a, b, both, end } = await pair();
  const cat = a.addArt({ title: "cat", source: "" });
  await a.settled();
  const ui = a.addPage("UI");
  await both();
  b.switchPage(ui);
  assert.deepEqual([a.getSnapshot().page, b.getSnapshot().page], [ui, ui]);
  a.undo();
  await both();
  assert.deepEqual([titles(a), looks(a), looks(b)], [["Page 1"], ["page-1", { mode: "board", selected: [cat] }], ["page-1", { mode: "board", selected: [] }]]);
  a.redo();
  await both();
  assert.deepEqual([a.getSnapshot().page, b.getSnapshot().page], [ui, "page-1"]);
  await end();
});

test("an outside agent works on the page of the tab that spoke last; what it makes and shows opens that page in every tab", async () => {
  const { a, b, host, both, end } = await pair();
  const cat = a.addArt({ title: "cat", source: "" });
  const ui = a.addPage("UI");
  await both();
  a.switchPage(FIRST_PAGE_ID);
  b.switchPage(ui);
  await both();
  const agent = await host.desk.board();
  assert.equal(agent.store.getSnapshot().page, ui);
  const look = agent.store.addStyle();
  await both();
  assert.deepEqual([pageOf(a, look), looks(a), looks(b)], [ui, [ui, { mode: "board", selected: [look] }], [ui, { mode: "board", selected: [look] }]]);

  assert.deepEqual(agent.store.show([cat, look]), [cat]);
  await both();
  assert.deepEqual([looks(a), looks(b)], [["page-1", { mode: "board", selected: [cat] }], ["page-1", { mode: "board", selected: [cat] }]]);
  const made = agent.store.addPage("Maps");
  agent.store.moveToPage([cat], made);
  await both();
  assert.deepEqual([titles(a), pageOf(b, cat), a.getSnapshot().page, b.getSnapshot().page], [["Page 1", "UI", "Maps"], made, made, made]);
  await end();
});

test("a tab that has not seen the project opens the page looked at last; a browser that has opens its own, or the first when that is gone", async () => {
  const { a, host, project, both, end } = await pair();
  const ui = a.addPage("UI");
  await both();
  const opened = async (session: string, kept?: ConstructorParameters<typeof LiveStore>[3]) => {
    const tab = new LiveStore(direct(host), session, project, kept);
    await ready(tab);
    const { page, viewports } = tab.getSnapshot();
    await tab.close();
    return [page, viewports];
  };
  assert.deepEqual(await opened("new"), [ui, {}]);
  const view = { x: 1, y: 2, zoom: 3 };
  assert.deepEqual(await opened("back", { kept: { page: FIRST_PAGE_ID, viewports: { [ui]: view } } }), ["page-1", { [ui]: view }]);
  assert.deepEqual(await opened("stale", { kept: { page: toPageId("gone"), viewports: {} } }), ["page-1", {}]);
  await end();
});

test("what a tab asks for while its last change is on the way goes on the page it had open when it asked", async () => {
  const { host, project, room } = await world();
  const { link, hold, release } = slow(host);
  const tab = new LiveStore(link, "a", project);
  await ready(tab);
  const a = tab.addArt({ title: "a", source: "" });
  const b = tab.addArt({ title: "b", source: "" });
  const two = tab.addPage("Two");
  await tab.settled();
  tab.switchPage(FIRST_PAGE_ID);
  tab.dispatch({ type: "node/move", id: a, position: { x: 0, y: 0 } });
  tab.dispatch({ type: "node/move", id: b, position: { x: 900, y: 700 } });
  await tab.settled();

  hold();
  tab.dispatch({ type: "node/move", id: a, position: { x: 1, y: 1 } });
  tab.tidy([a, b]);
  const made = tab.addArt({ title: "made", source: "" });
  tab.switchPage(two);
  release();
  await tab.settled();
  const { nodes } = room.board.store.getSnapshot().doc;
  assert.deepEqual([nodes[b].position, nodes[made].page, tab.getSnapshot().page, tab.refusals()], [{ x: 1, y: 361 }, FIRST_PAGE_ID, two, []]);
  await tab.close();
  await host.close();
});

test("art and a prompt asked on a page another tab removes on the way are refused with a reason, and made on no other page", async () => {
  const { host, project, room } = await world();
  const { link, hold, release } = slow(host);
  const a = new LiveStore(link, "a", project);
  const b = new LiveStore(direct(host), "b", project);
  await Promise.all([ready(a), ready(b)]);
  const two = a.addPage("Two");
  a.addPage("Three");
  await a.settled();
  a.switchPage(two);
  const count = Object.keys(room.board.store.getSnapshot().doc.nodes).length;

  hold();
  a.dispatch({ type: "board/rename", title: "Garden" });
  const made = a.addArt({ title: "made on Two", source: "" });
  const [prompted] = new LiveRuns(a).prompt(null, { text: "a tree" });
  b.removePage(two);
  await b.settled();
  release();
  await a.settled();
  const { nodes } = room.board.store.getSnapshot().doc;
  assert.deepEqual([nodes[made], nodes[prompted], Object.keys(nodes).length], [undefined, undefined, count]);
  assert.deepEqual(a.refusals(), ["That page was removed, so nothing was added to it.", "That page was removed, so nothing was added to it."]);
  await a.close();
  await b.close();
  await host.close();
});

test("with no tab open, the next tab opens the page an outside agent went to last", async () => {
  const { host, project } = await world();
  const agent = await host.desk.board();
  const cat = agent.store.addArt({ title: "cat", source: "" });
  const ui = agent.store.addPage("UI");
  const opened = async () => {
    const tab = new LiveStore(direct(host), crypto.randomUUID(), project);
    await ready(tab);
    const { page } = tab.getSnapshot();
    await tab.settled();
    await tab.close();
    return page;
  };
  assert.equal(await opened(), ui);
  agent.store.show([cat]);
  assert.equal(await opened(), FIRST_PAGE_ID);
  await host.close();
});

test("where a tab leaves the view of a page is where a browser that has not seen the project opens it", async () => {
  const { a, host, project, both, end } = await pair();
  const ui = a.addPage("UI");
  await both();
  a.setViewport(ui, { x: 40, y: -20, zoom: 2 });
  a.setSight({ x: 300, y: 200 });
  await both();
  const fresh = new LiveStore(direct(host), "fresh", project);
  await ready(fresh);
  assert.deepEqual([fresh.getSnapshot().page, fresh.getSnapshot().viewports], [ui, { [ui]: { x: 40, y: -20, zoom: 2 } }]);
  await fresh.close();
  await end();
});

test("with no tab open, an outside agent that removes the page it has open lands where the next tab opens", async () => {
  const { host, project } = await world();
  const agent = await host.desk.board();
  const two = agent.store.addPage("Two");
  const three = agent.store.addPage("Three");
  agent.store.removePage(three);
  const tab = new LiveStore(direct(host), "next", project);
  await ready(tab);
  assert.deepEqual([agent.store.getSnapshot().page, tab.getSnapshot().page], [two, two]);
  await tab.close();
  await host.close();
});

test("a tab that opens another page while its undo is on the way stays on the page it opened", async () => {
  const { host, project } = await world();
  const { link, hold, release } = slow(host);
  const tab = new LiveStore(link, "a", project);
  await ready(tab);
  const two = tab.addPage("Two");
  await tab.settled();
  tab.switchPage(FIRST_PAGE_ID);
  tab.dispatch({ type: "board/rename", title: "Garden" });
  tab.seal();
  await tab.settled();

  hold();
  tab.dispatch({ type: "board/rename", title: "Orchard" });
  tab.undo();
  tab.switchPage(two);
  release();
  await tab.settled();
  assert.deepEqual([tab.getSnapshot().doc.title, tab.getSnapshot().page], ["Garden", two]);
  await tab.close();
  await host.close();
});

test("two pages added one right after the other open in turn, so the tab ends on the second", async () => {
  const { tab, room, hold, release, onHost, end } = await held();
  hold();
  tab.addPage("Two");
  await onHost(() => room.board.store.getSnapshot().doc.pages.length === 2);
  const three = tab.addPage("Three");
  release();
  await tab.settled();
  assert.equal(tab.getSnapshot().page, three);
  await end();
});

test("undo pressed right after removing the open page, before the removal shows, brings the page back and opens it", async () => {
  const { tab, hold, release, end } = await held();
  const two = tab.addPage("Two");
  const three = tab.addPage("Three");
  await tab.settled();
  tab.switchPage(two);
  await tab.settled();

  hold();
  tab.removePage(two);
  tab.undo();
  await when(() => tab.getSnapshot().page === three, [tab.subscribe]);
  release();
  await tab.settled();
  assert.deepEqual([titles(tab), tab.getSnapshot().page], [["Page 1", "Two", "Three"], two]);
  await end();
});

test("a page a tab adds opens, even when an outside agent removes the tab's page while the answer is on the way", async () => {
  const { host, room, tab, hold, release, onHost, end } = await held();
  const two = tab.addPage("Two");
  tab.addPage("Three");
  await tab.settled();
  tab.switchPage(two);
  await tab.settled();

  hold();
  const four = tab.addPage("Four");
  await onHost(() => room.board.store.getSnapshot().doc.pages.length === 4);
  (await host.desk.board()).store.removePage(two);
  await when(() => tab.getSnapshot().page !== two, [tab.subscribe]);
  release();
  await tab.settled();
  assert.equal(tab.getSnapshot().page, four);
  await end();
});
