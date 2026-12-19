import { test } from "node:test";
import assert from "node:assert/strict";
import { clipOf, decodeClip, encodeClip } from "../../src/lib/board/clip.ts";
import { FIRST_PAGE, FIRST_PAGE_ID, toNodeId, toPageId, toSlotName } from "../../src/lib/board/doc.ts";
import type { BoardDoc, NodeId } from "../../src/lib/board/doc.ts";
import { lineage } from "../../src/lib/board/graph.ts";
import { decodeProject, encodeProject } from "../../src/lib/board/project-file.ts";
import { storedBoard } from "../../src/lib/board/storage.ts";
import type { BoardStorage, BoardWrites, StoredBoard } from "../../src/lib/board/storage.ts";
import { AgentStore } from "../../src/lib/board/agent-board.ts";
import { BoardStore } from "../../src/lib/board/store.ts";
import type { Asker } from "../../src/lib/board/store.ts";
import type { BoardView } from "../../src/lib/board/view.ts";
import { activeNode } from "../../src/lib/board/view.ts";
import { thread } from "../../src/lib/board/thread.ts";
import { paletteColorsSchema } from "../../src/lib/board/palette.ts";
import { art, artData, baseEdge, id, palette, paletteEdge, say, sound, style, styleEdge, take, talk, usesEdge } from "./support.ts";

function loaded(store: Pick<BoardStore, "getSnapshot" | "subscribe">): Promise<void> {
  return new Promise((resolve) => {
    const check = () => {
      if (store.getSnapshot().ready) { stop(); resolve(); }
    };
    const stop = store.subscribe(check);
    check();
  });
}

function memoryStorage(stored: StoredBoard | null = null) {
  const writes: Array<BoardWrites> = [];
  let onWrite: (() => void) | undefined;
  const storage: BoardStorage = { load: async () => stored, write: async (w) => { writes.push(w); onWrite?.(); } };
  const written = () => new Promise<void>((resolve) => { onWrite = resolve; });
  return { storage, writes, written };
}

async function ready(stored: StoredBoard | null = null) {
  const { storage, writes, written } = memoryStorage(stored);
  const store = new AgentStore(new BoardStore(storage));
  await loaded(store);
  return { store, writes, written, node: (nid: NodeId) => store.getSnapshot().doc.nodes[nid] };
}

const preview = { asset: "cat", w: 1, h: 1, png: new Uint8Array([1]) };
const ONE_PAGE = { pages: [FIRST_PAGE], viewports: {}, page: FIRST_PAGE_ID };
const saved: StoredBoard = {
  title: "Cats", pages: [FIRST_PAGE], viewports: { [FIRST_PAGE_ID]: { x: 0, y: 0, zoom: 2 } }, page: FIRST_PAGE_ID, slots: [], exportFolder: "",
  nodes: [
    { ...art("root", { source: "s", turn: [say("user", "draw")], unseen: true, preview, built: { assets: 1, errors: 0 }, lastRun: { outcome: "done", started: 1, ended: 2 } }) },
    art("kid", {}, { x: 336, y: 0 }),
  ],
  edges: [baseEdge("root", "kid")],
};

test("loads the stored board; until then nothing can change it", async () => {
  const store = new AgentStore(new BoardStore(memoryStorage(saved).storage));
  assert.equal(store.getSnapshot().ready, false);
  assert.throws(() => store.dispatch({ type: "board/rename", title: "x" }), /the board is still loading/);
  await loaded(store);
  const snap = store.getSnapshot();
  assert.deepEqual([snap.doc.title, Object.keys(snap.doc.nodes), snap.page, snap.viewports, snap.view], ["Cats", ["root", "kid"], "page-1", { "page-1": { x: 0, y: 0, zoom: 2 } }, { mode: "board", selected: [] }]);
  const fresh = (await ready(null)).store.getSnapshot();
  assert.deepEqual([fresh.doc, fresh.page, fresh.viewports], [{ title: "Untitled", pages: [{ id: "page-1", title: "Page 1" }], nodes: {}, edges: [], slots: [], exportFolder: "" }, "page-1", {}]);
});

test("branch copies the parent's art, links it, and makes it the active node", async () => {
  const { store, node } = await ready(saved);
  const [child] = store.branch(id("root"), "make it orange", 1);
  assert.deepEqual(node(child), {
    id: child, kind: "art", page: "page-1", position: { x: 336, y: 360 },
    data: { title: "make it orange", source: "s", preview, built: { assets: 1, errors: 0 }, unseen: true, turn: [], inherited: [], component: false, versions: [], lastRun: null, wrote: null, colors: null },
  });
  assert.deepEqual(store.getSnapshot().doc.edges.at(-1)?.from, { node: "root", port: "art" });
  assert.deepEqual(store.getSnapshot().doc.edges.at(-1)?.to, { node: child, port: "base" });
  assert.deepEqual(store.getSnapshot().view, { mode: "board", selected: [child] });

  store.focus(child);
  const [root] = store.branch(null, "a cat", 1);
  assert.deepEqual(node(root).data, { title: "a cat", source: "", turn: [], inherited: [], component: false, versions: [], lastRun: null, wrote: null, colors: null, unseen: false, preview: null, built: null });
  assert.deepEqual(store.getSnapshot().view, { mode: "focus", node: root });
  assert.equal(store.getSnapshot().doc.edges.length, 2);
});

test("a branch of several children is made in one change, below the parent's children, and the parent stays selected", async () => {
  const { store, node } = await ready(saved);
  store.select([id("root")]);
  let changes = 0;
  store.subscribe(() => changes++);
  const kids = store.branch(id("root"), "make it orange", 3);
  const copy = { title: "make it orange", source: "s", preview, built: { assets: 1, errors: 0 }, unseen: true, turn: [], inherited: [], component: false, versions: [], lastRun: null, wrote: null, colors: null };
  assert.deepEqual(kids.map((k) => [node(k).position, node(k).data]), [[{ x: 336, y: 360 }, copy], [{ x: 336, y: 720 }, copy], [{ x: 336, y: 1080 }, copy]]);
  assert.deepEqual(store.getSnapshot().doc.edges.slice(1).map((e) => [e.from, e.to]), kids.map((k) => [{ node: "root", port: "art" }, { node: k, port: "base" }]));
  assert.deepEqual([store.getSnapshot().view, changes], [{ mode: "board", selected: ["root"], reveal: kids }, 1]);

  store.focus(id("kid"));
  const hats = store.branch(id("kid"), "a hat", 2);
  assert.deepEqual(hats.map((h) => node(h).position), [{ x: 672, y: -180 }, { x: 672, y: 180 }]);
  assert.deepEqual(store.getSnapshot().view, { mode: "board", selected: ["kid"], reveal: hats });
});

test("a branch from a component makes new pieces that start as a copy of its art, wired into their component input and built on nothing", async () => {
  const { store, node } = await ready(saved);
  store.setComponent(id("root"), true);
  const pieces = store.branch(id("root"), "a dog", 2);
  const copy = { title: "a dog", source: "s", preview, built: { assets: 1, errors: 0 }, unseen: false, turn: [], inherited: [], component: false, versions: [], lastRun: null, wrote: null, colors: null };
  assert.deepEqual(pieces.map((p) => [node(p).position, node(p).data]), [[{ x: 336, y: 360 }, copy], [{ x: 336, y: 720 }, copy]]);
  const { doc, view } = store.getSnapshot();
  assert.deepEqual(doc.edges.slice(1).map((e) => [e.from, e.to]), pieces.map((p) => [{ node: "root", port: "art" }, { node: p, port: "component" }]));
  assert.deepEqual([pieces.map((p) => lineage(doc, p).map((n) => n.id)), view], [pieces.map((p) => [p]), { mode: "board", selected: ["root"], reveal: pieces }]);
});

test("a branch of several new pieces is a column of unlinked roots, and nothing becomes selected", async () => {
  const { store, node } = await ready(saved);
  const cats = store.branch(null, "a cat", 2);
  const blank = { title: "a cat", source: "", turn: [], inherited: [], component: false, versions: [], lastRun: null, wrote: null, colors: null, unseen: false, preview: null, built: null };
  assert.deepEqual(cats.map((c) => [node(c).position, node(c).data]), [[{ x: -336, y: -180 }, blank], [{ x: -336, y: 180 }, blank]]);
  assert.deepEqual([store.getSnapshot().doc.edges.length, store.getSnapshot().view], [1, { mode: "board", selected: [], reveal: cats }]);
});

test("every node of a branch is wired from each node the prompt brings in: art into `uses`, a style into `style`", async () => {
  const { store } = await ready(saved);
  const desk = store.addArt({ title: "desk", source: "d" });
  const look = store.addStyle();
  const kids = store.branch(id("root"), "put the desk in", 2, [desk, look, id("root"), id("gone")]);
  assert.deepEqual(store.getSnapshot().doc.edges.slice(1).map((e) => [e.from, e.to]), kids.flatMap((k) => [
    [{ node: "root", port: "art" }, { node: k, port: "base" }],
    [{ node: desk, port: "art" }, { node: k, port: "uses" }],
    [{ node: look, port: "style" }, { node: k, port: "style" }],
  ]));
  assert.deepEqual(kids.map((k) => store.getSnapshot().doc.nodes[k].position), [{ x: 336, y: 360 }, { x: 336, y: 720 }]);

  store.remove([desk]);
  assert.deepEqual([kids.every((k) => store.getSnapshot().doc.nodes[k] !== undefined), store.getSnapshot().doc.edges.filter((e) => e.to.port === "uses")], [true, []]);
});

test("a piece drawn from a style takes no other style it is given", async () => {
  const { store } = await ready(saved);
  const look = store.addStyle();
  const other = store.addStyle();
  const [piece] = store.branch(look, "a chef", 1, [other, id("kid")]);
  assert.deepEqual(store.getSnapshot().doc.edges.slice(1).map((e) => [e.from, e.to]), [
    [{ node: look, port: "style" }, { node: piece, port: "style" }],
    [{ node: "kid", port: "art" }, { node: piece, port: "uses" }],
  ]);
});

test("addArt makes a root, which becomes the active node; its art is unseen when there is any", async () => {
  const { store, node } = await ready(saved);
  const blank = store.addArt({ title: "Blank", source: "" });
  assert.deepEqual([node(blank).data, node(blank).position, activeNode(store.getSnapshot().view)], [{ title: "Blank", source: "", turn: [], inherited: [], component: false, versions: [], lastRun: null, wrote: null, colors: null, unseen: false, preview: null, built: null }, { x: 0, y: 360 }, blank]);
});

test("a copy of a node moved far from the rest goes directly below it", async () => {
  const { store, node } = await ready(saved);
  store.dispatch({ type: "node/move", id: id("kid"), position: { x: 3000, y: 2000 } });
  const [copy] = store.duplicate([id("kid")]);
  assert.deepEqual([node(copy).position, store.getSnapshot().view], [{ x: 3000, y: 2360 }, { mode: "board", selected: [copy] }]);
});

test("a new root goes in the middle of what the user can see", async () => {
  const { store, node } = await ready(saved);
  let changes = 0;
  store.subscribe(() => changes++);
  store.setSight({ x: 1000, y: 500 });
  store.setSight({ x: 1000, y: 500 });
  assert.deepEqual([changes, store.getSnapshot().sight], [1, { x: 1000, y: 500 }]);
  const blank = store.addArt({ title: "Blank", source: "" });
  const look = store.addStyle();
  assert.deepEqual([node(blank).position, node(look).position], [{ x: 880, y: 368 }, { x: 880, y: 728 }]);
});

test("a new style is a selected root; a piece made from it starts empty, right of it, wired from its style output", async () => {
  const { store, node } = await ready(saved);
  const look = store.addStyle();
  assert.deepEqual([node(look), store.getSnapshot().view], [{ id: look, kind: "style", page: "page-1", position: { x: 0, y: 360 }, data: { title: "Style", text: "" } }, { mode: "board", selected: [look] }]);
  const [piece] = store.branch(look, "a chef", 1);
  assert.deepEqual(node(piece), { id: piece, kind: "art", page: "page-1", position: { x: 336, y: 360 }, data: { title: "a chef", source: "", turn: [], inherited: [], component: false, versions: [], lastRun: null, wrote: null, colors: null, unseen: false, preview: null, built: null } });
  assert.deepEqual(store.getSnapshot().doc.edges.map((e) => [e.from, e.to]), [
    [{ node: "root", port: "art" }, { node: "kid", port: "base" }],
    [{ node: look, port: "style" }, { node: piece, port: "style" }],
  ]);
  assert.deepEqual(store.getSnapshot().view, { mode: "board", selected: [piece] });

  store.remove([look]);
  assert.deepEqual([Object.keys(store.getSnapshot().doc.nodes), store.getSnapshot().doc.edges], [["root", "kid", piece], [baseEdge("root", "kid")]]);
});

test("a style never opens: added while a node is open, it is selected on the board; its duplicate keeps its title and text", async () => {
  const { store, node } = await ready(saved);
  store.focus(id("root"));
  const look = store.addStyle();
  assert.deepEqual(store.getSnapshot().view, { mode: "board", selected: [look] });
  store.focus(look);
  assert.deepEqual(store.getSnapshot().view, { mode: "board", selected: [look] });

  store.dispatch({ type: "style/patch", id: look, patch: { title: "Kairosoft", text: "16x16" } });
  const [copy] = store.duplicate([look]);
  assert.deepEqual([node(copy).kind, node(copy).data, store.getSnapshot().view], ["style", { title: "Kairosoft", text: "16x16" }, { mode: "board", selected: [copy] }]);
});

test("removing a node keeps the node made from it with its thread, and a view on the removed node falls back to the board", async () => {
  const { store } = await ready(saved);
  store.focus(id("root"));
  store.remove([id("root")]);
  const { doc, view } = store.getSnapshot();
  assert.deepEqual([Object.keys(doc.nodes), doc.edges, view, thread(doc, id("kid"))], [["kid"], [], { mode: "board", selected: [] }, [say("user", "draw")]]);
});

test("removing several nodes is one change that takes only those nodes, and the selection keeps the rest", async () => {
  const { store } = await ready(saved);
  const look = store.addStyle();
  const blank = store.addArt({ title: "Blank", source: "" });
  store.select([id("kid"), look, blank]);
  const shown = store.getSnapshot().view;
  store.dispatch({ type: "node/move", id: id("kid"), position: { x: 9, y: 9 } });
  assert.equal(store.getSnapshot().view, shown);

  let changes = 0;
  store.subscribe(() => changes++);
  store.remove([id("root"), look]);
  const { doc, view } = store.getSnapshot();
  assert.deepEqual([Object.keys(doc.nodes), doc.edges, view, changes], [["kid", blank], [], { mode: "board", selected: ["kid", blank] }, 1]);
});

const flow: StoredBoard = {
  title: "Office", ...ONE_PAGE, slots: [], exportFolder: "",
  nodes: [
    style("look", { title: "Game Dev", text: "cozy" }),
    art("floor", { source: "f", turn: [say("user", "a floor")], preview, built: { assets: 1, errors: 0 } }, { x: 336, y: 0 }),
    art("small", { source: "s", turn: [say("user", "make it 6x6")], unseen: true }, { x: 672, y: 0 }),
  ],
  edges: [styleEdge("look", "floor"), baseEdge("floor", "small")],
};

const into = (store: AgentStore, to: NodeId) => store.getSnapshot().doc.edges.filter((e) => e.to.node === to).map((e) => [e.from, e.to.port]);

const chain: StoredBoard = {
  title: "Chain", ...ONE_PAGE, slots: [], exportFolder: "",
  nodes: ["1", "2", "3", "4"].map((n, i) => art(n, { turn: talk(n) }, { x: i * 336, y: 0 })),
  edges: [baseEdge("1", "2"), baseEdge("2", "3"), baseEdge("3", "4")],
};

test("removing two nodes of a chain in one change leaves the next node with the same thread, whichever is named first", async () => {
  for (const named of [["2", "3"], ["3", "2"]]) {
    const { store } = await ready(chain);
    store.remove(named.map(id));
    const { doc } = store.getSnapshot();
    assert.deepEqual([Object.keys(doc.nodes), doc.edges, artData(doc, id("4")).inherited, thread(doc, id("4"))], [["1", "4"], [], talk("1", "2", "3"), talk("1", "2", "3", "4")], `removing ${named.join(" and ")}`);
  }
});

test("undoing a removal links the next node again with its history once and the turn written since; redo cuts it off again", async () => {
  const { store } = await ready(chain);
  store.remove([id("2")]);
  const more = [...talk("3"), say("user", "bigger"), say("assistant", "Bigger.")];
  store.dispatch({ type: "art/patch", id: id("3"), patch: { turn: more } });
  const three = () => [into(store, id("3")), artData(store.getSnapshot().doc, id("3")).inherited, artData(store.getSnapshot().doc, id("3")).turn, thread(store.getSnapshot().doc, id("3"))];
  store.undo();
  assert.deepEqual(three(), [[[{ node: "2", port: "art" }, "base"]], [], more, [...talk("1", "2"), ...more]]);
  store.redo();
  assert.deepEqual(three(), [[], talk("1", "2"), more, [...talk("1", "2"), ...more]]);
});

test("a duplicate of a whole flow is an exact copy, wired among the copies and laid out as the originals, made in one change", async () => {
  const { store, node } = await ready(flow);
  assert.throws(() => store.duplicate([id("floor"), id("gone")]), /node gone is not on the board/);
  let changes = 0;
  store.subscribe(() => changes++);
  const [small, look, floor] = store.duplicate([id("small"), id("look"), id("floor")]);
  const originals = [id("small"), id("look"), id("floor")].map(node);
  assert.deepEqual([small, look, floor].map(node), originals.map((o, i) => ({ ...o, id: [small, look, floor][i], position: { ...o.position, y: 360 } })));
  assert.deepEqual([into(store, look), into(store, floor), into(store, small)], [[], [[{ node: look, port: "style" }, "style"]], [[{ node: floor, port: "art" }, "base"]]]);
  assert.deepEqual([store.getSnapshot().view, changes], [{ mode: "board", selected: [small, look, floor], reveal: [small, look, floor] }, 1]);
});

test("a copy of part of a flow is linked only among the copies, and each copy keeps the thread of its original", async () => {
  const { store } = await ready(flow);
  const [floor, small] = store.duplicate([id("floor"), id("small")]);
  const { doc } = store.getSnapshot();
  assert.deepEqual([into(store, floor), into(store, small)], [[], [[{ node: floor, port: "art" }, "base"]]]);
  assert.deepEqual([artData(doc, small).inherited, thread(doc, floor), thread(doc, small)], [[], [say("user", "a floor")], [say("user", "a floor"), say("user", "make it 6x6")]]);
});

test("a lone copy has no edges, and keeps the conversation its original was built on", async () => {
  const { store } = await ready(flow);
  const [small] = store.duplicate([id("small")]);
  const { doc } = store.getSnapshot();
  assert.deepEqual([into(store, small), artData(doc, small).inherited, thread(doc, small)], [[], [say("user", "a floor")], [say("user", "a floor"), say("user", "make it 6x6")]]);
});

test("tidying nodes moves them in one change, keeps them selected and brings them into sight; tidied again, nothing changes; one undo puts them back", async () => {
  const { store, node } = await ready(saved);
  store.dispatch({ type: "node/move", id: id("kid"), position: { x: -200, y: 500 } });
  store.select([id("root"), id("kid")]);
  let changes = 0;
  store.subscribe(() => changes++);
  store.tidy([id("root"), id("kid")]);
  const tidy = store.getSnapshot();
  assert.deepEqual([node(id("root")).position, node(id("kid")).position, tidy.view, changes], [{ x: -200, y: 0 }, { x: 136, y: 0 }, { mode: "board", selected: ["root", "kid"], reveal: ["root", "kid"] }, 1]);
  store.tidy([id("root"), id("kid")]);
  assert.deepEqual([store.getSnapshot() === tidy, changes], [true, 1]);
  store.undo();
  assert.deepEqual([node(id("root")).position, node(id("kid")).position, store.getSnapshot().view], [{ x: 0, y: 0 }, { x: -200, y: 500 }, { mode: "board", selected: ["root", "kid"] }]);
});

test("marking a node as a component is a step of its own: undo takes the mark back and keeps the art written since, and redo marks it again", async () => {
  const { store } = await ready(saved);
  const root = () => artData(store.getSnapshot().doc, id("root"));
  store.setComponent(id("root"), true);
  store.dispatch({ type: "art/patch", id: id("root"), patch: { source: "t" } });
  assert.deepEqual([root().component, root().source], [true, "t"]);
  store.undo();
  assert.deepEqual([root().component, root().source], [false, "t"]);
  store.redo();
  assert.deepEqual([root().component, root().source], [true, "t"]);
  store.setComponent(id("root"), false);
  store.setComponent(id("root"), false);
  store.undo();
  assert.deepEqual([root().component, root().source], [true, "t"]);
});

test("the view moves between the board and one open node", async () => {
  const { store } = await ready(saved);
  store.select([id("kid")]);
  assert.deepEqual(store.getSnapshot().view, { mode: "board", selected: ["kid"] });
  store.focus(id("root"));
  assert.deepEqual(store.getSnapshot().view, { mode: "focus", node: "root" });
  store.unfocus();
  assert.deepEqual(store.getSnapshot().view, { mode: "board", selected: ["root"] });
  store.select([id("gone")]);
  assert.deepEqual(store.getSnapshot().view, { mode: "board", selected: [] });
  store.focus(id("gone"));
  assert.deepEqual(store.getSnapshot().view, { mode: "board", selected: [] });
});

test("select takes the nodes on the board once each; the same nodes again change nothing; several leave no active node", async () => {
  const { store } = await ready(saved);
  store.select([id("kid"), id("gone"), id("root"), id("kid")]);
  assert.deepEqual([store.getSnapshot().view, activeNode(store.getSnapshot().view)], [{ mode: "board", selected: ["kid", "root"] }, null]);
  let changes = 0;
  store.subscribe(() => changes++);
  store.select([id("root"), id("kid")]);
  assert.equal(changes, 0);
  store.select([id("root")]);
  assert.deepEqual([changes, activeNode(store.getSnapshot().view)], [1, "root"]);
});

test("show selects the nodes on the board and brings them into sight, each time it is asked to", async () => {
  const { store } = await ready(saved);
  store.focus(id("kid"));
  store.show([id("root"), id("gone"), id("kid"), id("root")]);
  assert.deepEqual(store.getSnapshot().view, { mode: "board", selected: ["root", "kid"], reveal: ["root", "kid"] });
  let changes = 0;
  store.subscribe(() => changes++);
  store.show([id("root"), id("kid")]);
  store.show([id("kid")]);
  assert.deepEqual([changes, store.getSnapshot().view, activeNode(store.getSnapshot().view)], [2, { mode: "board", selected: ["kid"] }, "kid"]);
});

test("a run of changes is saved once, after a short pause", async () => {
  const { store, writes, written } = await ready(saved);
  const saving = written();
  for (let x = 1; x <= 20; x++) { store.dispatch({ type: "node/move", id: id("kid"), position: { x, y: 0 } }); }
  assert.equal(writes.length, 0);
  await saving;
  assert.deepEqual(writes.map((w) => [w.meta, w.nodes.map((n) => [n.id, n.position]), w.turns, w.remove]), [[undefined, [["kid", { x: 20, y: 0 }]], [], []]]);
  store.setViewport(FIRST_PAGE_ID, { x: 5, y: 5, zoom: 1 });
  await store.flush();
  assert.deepEqual(writes.at(-1)?.meta, { title: "Cats", edges: [baseEdge("root", "kid")], pages: [FIRST_PAGE], viewports: { "page-1": { x: 5, y: 5, zoom: 1 } }, page: "page-1", exportFolder: "" });
  await store.flush();
  assert.equal(writes.length, 2);
});

test("a board that could not be read is never saved over", async (t) => {
  const logged = t.mock.method(console, "error");
  const writes: Array<BoardWrites> = [];
  const store = new AgentStore(new BoardStore({ load: () => Promise.reject(new Error("blocked")), write: async (w) => { writes.push(w); } }));
  await loaded(store);
  assert.equal(store.getSnapshot().storage, "unreadable");
  assert.deepEqual(logged.mock.calls.map((call) => String(call.arguments[0])), ["[board] the saved board could not be read; changes will not be saved"]);
  store.addArt({ title: "x", source: "" });
  await store.flush();
  assert.equal(writes.length, 0);
});

test("a save that fails is reported, and the next change saves everything since the last good save", async (t) => {
  const logged = t.mock.method(console, "error");
  const writes: Array<BoardWrites> = [];
  let failing = true;
  const store = new BoardStore({
    load: async () => saved,
    write: async (w) => {
      if (failing) { throw new Error("quota"); }
      writes.push(w);
    },
  });
  await loaded(store);
  store.dispatch({ type: "board/rename", title: "Dogs" });
  await store.flush();
  assert.equal(store.getSnapshot().storage, "failing");
  assert.deepEqual(logged.mock.calls.map((call) => String(call.arguments[0])), ["[board] saving the board failed"]);

  failing = false;
  store.dispatch({ type: "node/move", id: id("kid"), position: { x: 9, y: 9 } });
  await store.flush();
  assert.equal(store.getSnapshot().storage, "ok");
  assert.deepEqual(writes.map((w) => [w.meta?.title, w.nodes.map((n) => n.id)]), [["Dogs", ["kid"]]]);
});

test("closing waits for the write under way, and nothing is saved after it, even once that write went through", async () => {
  const events: Array<string> = [];
  const started = Promise.withResolvers<void>();
  const held = Promise.withResolvers<void>();
  const store = new BoardStore({
    load: async () => saved,
    write: async (w) => {
      events.push(`write ${w.meta?.title}`);
      started.resolve();
      await held.promise;
      events.push("written");
    },
  });
  await loaded(store);
  store.dispatch({ type: "board/rename", title: "Dogs" });
  void store.flush();
  await started.promise;

  const closing = store.close().then(() => { events.push("closed"); });
  store.dispatch({ type: "board/rename", title: "Birds" });
  held.resolve();
  await closing;
  store.dispatch({ type: "board/rename", title: "Fish" });
  await store.flush();
  assert.deepEqual(events, ["write Dogs", "written", "closed"]);
});

const at = (store: AgentStore, ...ids: Array<NodeId>) => ids.map((nid) => store.getSnapshot().doc.nodes[nid].position);

test("undo puts moved nodes back and redo moves them again; a drag of several nodes is one step, and a seal ends it", async () => {
  const { store } = await ready(saved);
  for (let x = 1; x <= 3; x++) {
    store.dispatch({ type: "node/move", id: id("root"), position: { x, y: 0 } });
    store.dispatch({ type: "node/move", id: id("kid"), position: { x: 336 + x, y: 0 } });
  }
  store.seal();
  store.dispatch({ type: "node/move", id: id("kid"), position: { x: 900, y: 0 } });
  assert.deepEqual(at(store, id("root"), id("kid")), [{ x: 3, y: 0 }, { x: 900, y: 0 }]);
  store.undo();
  assert.deepEqual(at(store, id("root"), id("kid")), [{ x: 3, y: 0 }, { x: 339, y: 0 }]);
  store.undo();
  assert.deepEqual(at(store, id("root"), id("kid")), [{ x: 0, y: 0 }, { x: 336, y: 0 }]);
  store.redo();
  assert.deepEqual(at(store, id("root"), id("kid")), [{ x: 3, y: 0 }, { x: 339, y: 0 }]);
  store.redo();
  assert.deepEqual(at(store, id("root"), id("kid")), [{ x: 3, y: 0 }, { x: 900, y: 0 }]);
});

test("typing a style's name, down to the name it falls back to on blur, is one step", async () => {
  const { store, node } = await ready(saved);
  const look = store.addStyle();
  store.dispatch({ type: "style/patch", id: look, patch: { title: "Kairosoft" } });
  store.seal();
  for (const title of ["Kairo", "K", ""]) { store.dispatch({ type: "style/patch", id: look, patch: { title } }); }
  store.dispatch({ type: "style/patch", id: look, patch: { title: "Style" } });
  store.seal();
  store.undo();
  assert.equal(node(look).data.title, "Kairosoft");
  store.undo();
  assert.equal(node(look).data.title, "Style");
  store.undo();
  assert.equal(node(look), undefined);
});

const office: StoredBoard = {
  title: "Office", ...ONE_PAGE, slots: [], exportFolder: "",
  nodes: [
    style("look", { title: "Game Dev" }),
    art("cat", { source: "c" }),
    art("hat", { source: "h", turn: [say("user", "a hat")] }, { x: 336, y: 0 }),
    art("desk", { source: "d" }, { x: 672, y: 0 }),
  ],
  edges: [baseEdge("cat", "hat"), styleEdge("look", "desk"), usesEdge("hat", "desk"), styleEdge("look", "hat")],
};

test("a copy made without the style it was drawn in and the art it brought in has neither edge", async () => {
  const { store } = await ready(office);
  const [desk] = store.duplicate([id("desk")]);
  assert.deepEqual([into(store, desk), into(store, id("desk"))], [[], [[{ node: "look", port: "style" }, "style"], [{ node: "hat", port: "art" }, "uses"]]]);
});

test("undoing a delete brings back the nodes, the edges among them and to the rest in their order, and the selection", async () => {
  const { store } = await ready(office);
  store.select([id("cat")]);
  store.remove([id("cat")]);
  let { doc, view } = store.getSnapshot();
  assert.deepEqual([Object.keys(doc.nodes), doc.edges.map((e) => e.id), view], [["look", "hat", "desk"], ["look~>desk", "hat=>desk", "look~>hat"], { mode: "board", selected: [] }]);

  store.undo();
  ({ doc, view } = store.getSnapshot());
  assert.deepEqual([Object.keys(doc.nodes), doc.edges.map((e) => e.id), view], [["look", "cat", "hat", "desk"], ["cat->hat", "look~>desk", "hat=>desk", "look~>hat"], { mode: "board", selected: ["cat"] }]);
  assert.deepEqual([artData(doc, id("hat")).source, artData(doc, id("hat")).turn], ["h", [say("user", "a hat")]]);
});

test("undoing a move keeps the turn Claude wrote after it", async () => {
  const { store } = await ready(saved);
  store.dispatch({ type: "node/move", id: id("kid"), position: { x: 9, y: 9 } });
  store.dispatch({ type: "art/patch", id: id("kid"), patch: { turn: [say("user", "a hat")] } });
  store.undo();
  assert.deepEqual([at(store, id("kid")), artData(store.getSnapshot().doc, id("kid")).turn], [[{ x: 336, y: 0 }], [say("user", "a hat")]]);
});

test("undoing a prompt removes the node it made and shows its parent; redo brings the node back with the turn it had", async () => {
  const { store, node } = await ready(saved);
  store.select([id("root")]);
  const [child] = store.branch(id("root"), "make it orange", 1);
  const turn = [say("user", "make it orange"), say("assistant", "Orange.")];
  store.dispatch({ type: "art/patch", id: child, patch: { turn } });
  store.undo();
  assert.deepEqual([node(child), store.getSnapshot().doc.edges, store.getSnapshot().view], [undefined, [baseEdge("root", "kid")], { mode: "board", selected: ["root"] }]);
  store.redo();
  assert.deepEqual([artData(store.getSnapshot().doc, child).turn, store.getSnapshot().view], [turn, { mode: "board", selected: [child] }]);
});

test("a change by the user leaves nothing to redo, even a move after undoing a move; Claude's art neither does that nor ends a drag", async () => {
  const { store } = await ready(saved);
  store.dispatch({ type: "node/move", id: id("kid"), position: { x: 1, y: 0 } });
  store.dispatch({ type: "art/patch", id: id("root"), patch: { turn: [] } });
  store.dispatch({ type: "node/move", id: id("kid"), position: { x: 2, y: 0 } });
  store.undo();
  assert.deepEqual(at(store, id("kid")), [{ x: 336, y: 0 }]);
  store.dispatch({ type: "art/patch", id: id("root"), patch: { source: "s2" } });
  store.redo();
  assert.deepEqual([at(store, id("kid")), artData(store.getSnapshot().doc, id("root")).source], [[{ x: 2, y: 0 }], "s2"]);

  store.undo();
  store.dispatch({ type: "node/move", id: id("kid"), position: { x: 5, y: 0 } });
  store.redo();
  assert.deepEqual(at(store, id("kid")), [{ x: 5, y: 0 }]);
  store.undo();
  assert.deepEqual(at(store, id("kid")), [{ x: 336, y: 0 }]);
});

test("undo and redo with nothing to go to tell no one; a change that changes nothing is no step", async () => {
  const { store } = await ready(saved);
  let changes = 0;
  store.subscribe(() => changes++);
  store.undo();
  store.redo();
  store.dispatch({ type: "board/rename", title: "Cats" });
  store.undo();
  assert.equal(changes, 0);
  store.dispatch({ type: "board/rename", title: "Dogs" });
  store.undo();
  store.redo();
  store.redo();
  assert.deepEqual([changes, store.getSnapshot().doc.title], [3, "Dogs"]);
});

test("undo and redo show the board, with what was selected then; a node that was open counts as selected", async () => {
  const { store } = await ready(saved);
  store.focus(id("root"));
  const [hat] = store.branch(id("root"), "a hat", 1);
  assert.deepEqual(store.getSnapshot().view, { mode: "focus", node: hat });
  store.undo();
  assert.deepEqual([Object.keys(store.getSnapshot().doc.nodes), store.getSnapshot().view], [["root", "kid"], { mode: "board", selected: ["root"] }]);
  store.redo();
  assert.deepEqual([Object.keys(store.getSnapshot().doc.nodes), store.getSnapshot().view], [["root", "kid", hat], { mode: "board", selected: [hat] }]);
});

test("only the last 100 steps can be undone", async () => {
  const { store } = await ready(saved);
  for (let n = 1; n <= 101; n++) {
    store.dispatch({ type: "board/rename", title: `Cats ${n}` });
    store.seal();
  }
  for (let n = 1; n <= 100; n++) { store.undo(); }
  assert.equal(store.getSnapshot().doc.title, "Cats 1");
  store.undo();
  assert.equal(store.getSnapshot().doc.title, "Cats 1");
});

test("pasting a clip into another board adds copies with fresh ids, linked only among themselves, around the middle of the view and clear of the nodes there; one undo takes them away", async () => {
  const source = await ready(chain);
  const clip = decodeClip(encodeClip(clipOf(source.store.getSnapshot().doc, [id("3"), id("2")])));
  assert.notEqual(clip, null);
  if (clip === null) { return; }
  const { store, node } = await ready(saved);
  let changes = 0;
  store.subscribe(() => changes++);
  const [two, three] = store.paste(clip);
  assert.deepEqual([two, three].map(node), [
    { id: two, kind: "art", page: "page-1", position: { x: -168, y: 360 }, data: { title: "2", source: "", turn: talk("2"), inherited: talk("1"), component: false, versions: [], lastRun: null, wrote: null, colors: null, unseen: false, preview: null, built: null } },
    { id: three, kind: "art", page: "page-1", position: { x: 168, y: 360 }, data: { title: "3", source: "", turn: talk("3"), inherited: [], component: false, versions: [], lastRun: null, wrote: null, colors: null, unseen: false, preview: null, built: null } },
  ]);
  assert.deepEqual([[two, three].some((n) => n === id("2") || n === id("3")), into(store, two), into(store, three)], [false, [], [[{ node: two, port: "art" }, "base"]]]);
  assert.deepEqual([thread(store.getSnapshot().doc, three), store.getSnapshot().view, changes], [talk("1", "2", "3"), { mode: "board", selected: [two, three], reveal: [two, three] }, 1]);

  store.undo();
  assert.deepEqual([Object.keys(store.getSnapshot().doc.nodes), store.getSnapshot().doc.edges], [["root", "kid"], [baseEdge("root", "kid")]]);
  store.setSight({ x: 1000, y: 500 });
  assert.deepEqual(store.paste(clip).map((n) => node(n).position), [{ x: 712, y: 368 }, { x: 1048, y: 368 }]);
});

test("a copy of a component is a component, duplicated or pasted", async () => {
  const { store } = await ready(saved);
  store.setComponent(id("root"), true);
  const [copy] = store.duplicate([id("root")]);
  const clip = decodeClip(encodeClip(clipOf(store.getSnapshot().doc, [id("root"), id("kid")])));
  assert.notEqual(clip, null);
  if (clip === null) { return; }
  const pasted = store.paste(clip);
  assert.deepEqual([copy, ...pasted].map((n) => artData(store.getSnapshot().doc, n).component), [true, true, false]);
});

const keptPreview = (doc: BoardDoc) => {
  const fill = doc.slots[0].fill;
  return fill?.kind === "art" ? fill.kept?.preview : undefined;
};
const slotsOf = (doc: BoardDoc) => doc.slots.map((s) => [s.name, s.fill && [s.fill.kind === "art" ? s.fill.asset : "sound", s.fill.node, s.fill.kept && [s.fill.kept.title, "source" in s.fill.kept ? s.fill.kept.source : s.fill.kept.take.id]]]);

test("Add all fills several slots in one step, one undo empties them all, and a slot follows its node as its art changes", async () => {
  const { store } = await ready(saved);
  store.fillSlots([{ name: toSlotName("cat"), node: id("root"), asset: "cat" }, { name: toSlotName("kitten"), node: id("kid"), asset: "cat" }]);
  store.dispatch({ type: "art/patch", id: id("root"), patch: { source: "s2" } });
  assert.deepEqual(slotsOf(store.getSnapshot().doc), [["cat", ["cat", "root", null]], ["kitten", ["cat", "kid", null]]]);
  store.undo();
  assert.deepEqual([slotsOf(store.getSnapshot().doc), artData(store.getSnapshot().doc, id("root")).source], [[], "s2"]);
});

test("deleting a node keeps a copy of its art in its slots; undo brings the node back with its slots following it, and redo keeps the copy again", async () => {
  const { store } = await ready(saved);
  store.changeSlots([{ type: "slot/add", name: toSlotName("hat"), kind: "art" }, { type: "slot/fill", name: toSlotName("cat"), node: id("root"), asset: "cat" }]);
  store.remove([id("root")]);
  const kept = [["cat", ["cat", "root", ["root", "s"]]], ["hat", null]];
  assert.deepEqual(slotsOf(store.getSnapshot().doc), kept);
  assert.deepEqual(keptPreview(store.getSnapshot().doc), preview);
  store.undo();
  assert.deepEqual([Object.keys(store.getSnapshot().doc.nodes), slotsOf(store.getSnapshot().doc)], [["root", "kid"], [["cat", ["cat", "root", null]], ["hat", null]]]);
  store.redo();
  assert.deepEqual([Object.keys(store.getSnapshot().doc.nodes), slotsOf(store.getSnapshot().doc)], [["kid"], kept]);
  store.undo();
  store.undo();
  assert.deepEqual(slotsOf(store.getSnapshot().doc), []);
});

test("art written into a node brought back by undo is the art its slot keeps when redo deletes the node again", async () => {
  const { store } = await ready(saved);
  store.fillSlots([{ name: toSlotName("cat"), node: id("root"), asset: "cat" }]);
  store.remove([id("root")]);
  store.undo();
  store.dispatch({ type: "art/patch", id: id("root"), patch: { title: "an orange cat", source: "orange" } });
  store.redo();
  assert.deepEqual(slotsOf(store.getSnapshot().doc), [["cat", ["cat", "root", ["an orange cat", "orange"]]]]);
  store.undo();
  assert.deepEqual([artData(store.getSnapshot().doc, id("root")).source, slotsOf(store.getSnapshot().doc)], ["orange", [["cat", ["cat", "root", null]]]]);
});

test("a deleted sound's slot keeps its take; undo brings the node back, and redo keeps the take the node holds then, written once as a kept WAV", async () => {
  const first = take("t1", undefined, new Uint8Array([82, 73, 70, 70, 1]));
  const second = take("t2", undefined, new Uint8Array([82, 73, 70, 70, 2]));
  const { store, writes } = await ready({ ...saved, nodes: [...saved.nodes, sound("door", { title: "creak", take: first })] });
  const keptTake = () => {
    const fill = store.getSnapshot().doc.slots[0]?.fill;
    return fill?.kind === "sound" ? fill.kept?.take ?? null : undefined;
  };
  store.fillSlots([{ name: toSlotName("door_creak"), node: id("door") }]);
  store.remove([id("door")]);
  assert.deepEqual(keptTake(), first);
  store.undo();
  assert.deepEqual([store.getSnapshot().doc.nodes[id("door")]?.kind, keptTake()], ["sound", null]);
  store.dispatch({ type: "sound/take", id: id("door"), take: second });
  store.redo();
  assert.deepEqual([store.getSnapshot().doc.nodes[id("door")], keptTake()], [undefined, second]);
  await store.flush();
  assert.deepEqual(writes.flatMap((w) => w.keptWavs.map((k) => [k.take, [...k.wav]])), [["t2", [82, 73, 70, 70, 2]]]);
});

test("typing the export folder is one step, and a sealed field starts the next", async () => {
  const { store } = await ready(saved);
  for (const folder of ["a", "as", "assets"]) { store.dispatch({ type: "export/folder", folder }); }
  store.seal();
  store.dispatch({ type: "export/folder", folder: "assets/x" });
  store.undo();
  assert.equal(store.getSnapshot().doc.exportFolder, "assets");
  store.undo();
  assert.equal(store.getSnapshot().doc.exportFolder, "");
});

const tab = (session: string, view: BoardView = { mode: "board", selected: [] }, page = FIRST_PAGE_ID): Asker => ({ by: { kind: "tab", session }, page, view, sight: { x: 0, y: 0 } });
const agent: Asker = { by: { kind: "agent" }, page: FIRST_PAGE_ID, view: { mode: "board", selected: [] }, sight: { x: 0, y: 0 } };

async function shared(stored: StoredBoard | null = saved) {
  const store = new BoardStore(memoryStorage(stored).storage);
  await loaded(store);
  return store;
}

test("a drag joins only moves by the same asker: an agent's move in the middle of a tab's drag is a step of its own", async () => {
  const store = await shared();
  const where = () => store.getSnapshot().doc.nodes[id("root")].position;
  store.dispatch({ type: "node/move", id: id("root"), position: { x: 10, y: 0 } }, tab("a"));
  store.dispatch({ type: "node/move", id: id("root"), position: { x: 20, y: 0 } }, agent);
  store.dispatch({ type: "node/move", id: id("root"), position: { x: 30, y: 0 } }, tab("a"));
  store.undo(tab("a"));
  assert.deepEqual(where(), { x: 20, y: 0 });
  store.undo(tab("a"));
  assert.deepEqual(where(), { x: 10, y: 0 });
});

test("ids the asker gives name what a change makes, and asking again with them is refused, not done twice", async () => {
  const store = await shared(null);
  const [made, copy] = [toNodeId("11111111-1111-4111-8111-111111111111"), toNodeId("22222222-2222-4222-8222-222222222222")];
  assert.deepEqual(store.addArt({ title: "cat", source: "" }, tab("a"), made), { value: made, intent: { kind: "made", ids: [made], from: null, nodeKind: "art" } });
  assert.throws(() => store.addArt({ title: "cat", source: "" }, tab("a"), made), /already on the board/);
  assert.deepEqual(store.duplicate([made, made], tab("a"), [copy]), { value: [copy], intent: { kind: "shown", ids: [copy] } });
  assert.throws(() => store.duplicate([made], tab("a"), [copy]), /already on the board/);
  assert.throws(() => store.duplicate([made], tab("a"), [copy, made]), /2 ids were given for 1 copies/);
  assert.deepEqual(Object.keys(store.getSnapshot().doc.nodes), [made, copy]);
});

test("undo answers with what the asker of the step it takes back looked at then, whoever undoes it", async () => {
  const store = await shared();
  store.remove([id("kid")], tab("a", { mode: "focus", node: id("kid") }));
  assert.deepEqual(store.undo(tab("b")), { kind: "restored", then: { mode: "focus", node: id("kid") }, page: "page-1" });
  assert.equal(store.undo(tab("b")), null);
});

const NPCS = toPageId("npcs"), UI = toPageId("ui");
const town: StoredBoard = {
  title: "Town", slots: [], exportFolder: "",
  pages: [FIRST_PAGE, { id: NPCS, title: "NPCs" }, { id: UI, title: "UI" }], viewports: {}, page: FIRST_PAGE_ID,
  nodes: [
    art("cat", { turn: talk("cat") }),
    art("kid", { turn: talk("kid") }, { x: 336, y: 0 }),
    art("guard", { turn: talk("guard") }, { x: 0, y: 0 }, NPCS),
    art("vendor", {}, { x: 336, y: 0 }, NPCS),
  ],
  edges: [baseEdge("cat", "kid")],
};
const pageIds = (store: Pick<BoardStore, "getSnapshot">) => store.getSnapshot().doc.pages.map((p) => p.id);

test("only nodes of the open page are selected; switching pages opens one with nothing selected, and is saved", async () => {
  const { store, writes } = await ready(town);
  store.select([id("cat"), id("guard")]);
  assert.deepEqual(store.getSnapshot().view, { mode: "board", selected: ["cat"] });
  store.switchPage(NPCS);
  assert.deepEqual([store.getSnapshot().page, store.getSnapshot().view], ["npcs", { mode: "board", selected: [] }]);
  await store.flush();
  assert.deepEqual([writes.at(-1)?.meta?.page, writes.at(-1)?.nodes], ["npcs", []]);
  store.setViewport(UI, { x: 1, y: 2, zoom: 3 });
  assert.deepEqual(store.getSnapshot().viewports, { ui: { x: 1, y: 2, zoom: 3 } });
  assert.throws(() => store.switchPage(toPageId("gone")), /page gone is not on the board/);
});

test("undo and redo open the page where the change they take back is; opening a page is no step", async () => {
  const { store, node } = await ready(town);
  store.dispatch({ type: "node/move", id: id("cat"), position: { x: 0, y: 720 } });
  store.switchPage(NPCS);
  store.undo();
  assert.deepEqual([node(id("cat")).position, store.getSnapshot().page], [{ x: 0, y: 0 }, "page-1"]);
  store.switchPage(UI);
  store.redo();
  assert.deepEqual([node(id("cat")).position, store.getSnapshot().page], [{ x: 0, y: 720 }, "page-1"]);
});

test("a new page is Page N after the others and opens empty; one undo takes it away and opens the page it was added from, redo opens it again", async () => {
  const { store } = await ready(town);
  store.switchPage(NPCS);
  const made = store.addPage();
  assert.deepEqual([store.getSnapshot().doc.pages.at(-1), store.getSnapshot().page, store.getSnapshot().view], [{ id: made, title: "Page 4" }, made, { mode: "board", selected: [] }]);
  store.dispatch({ type: "page/rename", id: made, title: "M" });
  store.dispatch({ type: "page/rename", id: made, title: "Maps" });
  store.undo();
  assert.equal(store.getSnapshot().doc.pages.at(-1)?.title, "Page 4", "typing a title is one step");
  store.undo();
  assert.deepEqual([pageIds(store), store.getSnapshot().page], [["page-1", "npcs", "ui"], "npcs"]);
  store.redo();
  assert.equal(store.getSnapshot().page, made);
});

test("removing a page takes its nodes in one step and opens the page right of it, or left of the last; undo brings them back and shows them", async () => {
  const { store } = await ready(town);
  store.switchPage(NPCS);
  store.removePage(NPCS);
  assert.deepEqual([pageIds(store), Object.keys(store.getSnapshot().doc.nodes), store.getSnapshot().page], [["page-1", "ui"], ["cat", "kid"], "ui"]);
  store.removePage(UI);
  assert.deepEqual([pageIds(store), store.getSnapshot().page], [["page-1"], "page-1"]);
  assert.throws(() => store.removePage(FIRST_PAGE_ID), /the only page cannot be removed/);
  store.undo();
  assert.deepEqual([pageIds(store), store.getSnapshot().page], [["page-1", "ui"], "ui"], "a page brought back opens, even with nothing on it");
  store.undo();
  assert.deepEqual([pageIds(store), Object.keys(store.getSnapshot().doc.nodes), store.getSnapshot().page], [["page-1", "npcs", "ui"], ["cat", "kid", "guard", "vendor"], "npcs"]);
});

test("moving nodes to a page keeps their ids, puts them clear of the nodes there, cuts links left behind and leaves the user where they are; undo takes it back", async () => {
  const { store, node } = await ready(town);
  store.select([id("kid")]);
  assert.deepEqual(store.moveToPage([id("kid"), id("gone"), id("guard")], NPCS), { page: "npcs", moved: ["kid"] });
  const { doc } = store.getSnapshot();
  assert.deepEqual([node(id("kid")).page, node(id("kid")).position, doc.edges, artData(doc, id("kid")).inherited], ["npcs", { x: 336, y: 360 }, [], talk("cat")]);
  assert.deepEqual([store.getSnapshot().page, store.getSnapshot().view], ["page-1", { mode: "board", selected: [] }]);
  store.undo();
  assert.deepEqual([node(id("kid")).page, node(id("kid")).position, store.getSnapshot().doc.edges, store.getSnapshot().page], ["page-1", { x: 336, y: 0 }, [baseEdge("cat", "kid")], "page-1"]);

  const { page } = store.moveToPage([id("cat"), id("kid")], null);
  assert.deepEqual(
    [store.getSnapshot().doc.pages.at(-1), node(id("cat")).page, node(id("cat")).position, node(id("kid")).position, store.getSnapshot().doc.edges, store.getSnapshot().page],
    [{ id: page, title: "Page 4" }, page, { x: 0, y: 0 }, { x: 336, y: 0 }, [baseEdge("cat", "kid")], "page-1"],
  );
  store.undo();
  assert.deepEqual([pageIds(store), node(id("cat")).page], [["page-1", "npcs", "ui"], "page-1"], "the new page goes with the same undo");
  const guard = node(id("guard")).position;
  assert.deepEqual([store.moveToPage([id("guard")], NPCS).moved, node(id("guard")).position], [[], guard], "a node on the page already stays put");
});

test("moving other nodes to a page keeps what the user has open or selected", async () => {
  const { store } = await ready(town);
  store.focus(id("cat"));
  store.moveToPage([id("kid")], NPCS);
  assert.deepEqual([store.getSnapshot().view, store.getSnapshot().page], [{ mode: "focus", node: id("cat") }, "page-1"]);
  store.unfocus();
  store.moveToPage([id("kid")], UI);
  assert.deepEqual(store.getSnapshot().view, { mode: "board", selected: [id("cat")] });
});

test("a page's view goes out with the page: what is saved or exported holds views of listed pages only, and undo brings the page back as it was left", async () => {
  const { store, writes } = await ready(town);
  store.setViewport(UI, { x: 1, y: 2, zoom: 1 });
  store.removePage(UI);
  await store.flush();
  const { doc, viewports, page } = store.getSnapshot();
  assert.deepEqual(Object.keys(storedBoard({ doc, viewports, page }).viewports), []);
  assert.deepEqual(writes.at(-1)?.meta?.viewports, {});
  assert.equal(decodeProject(encodeProject(storedBoard({ doc, viewports, page }))).ok, true);
  store.undo();
  assert.deepEqual(store.getSnapshot().viewports[UI], { x: 1, y: 2, zoom: 1 });
});

test("show opens the page of the first node named and selects those of them on it; focus opens its node's page", async () => {
  const { store } = await ready(town);
  assert.deepEqual(store.show([id("gone"), id("guard"), id("cat"), id("vendor")]), ["guard", "vendor"]);
  assert.deepEqual([store.getSnapshot().page, store.getSnapshot().view], ["npcs", { mode: "board", selected: ["guard", "vendor"], reveal: ["guard", "vendor"] }]);
  store.focus(id("cat"));
  assert.deepEqual([store.getSnapshot().page, store.getSnapshot().view], ["page-1", { mode: "focus", node: "cat" }]);
});

test("a prompt's nodes go on the page of the node it is sent from, a new piece on the page named or the open one; that page opens, and only its nodes take room", async () => {
  const { store, node } = await ready(town);
  const [hat] = store.branch(id("guard"), "a hat", 1, [id("cat"), id("vendor")]);
  assert.deepEqual([node(hat).page, node(hat).position, store.getSnapshot().page, store.getSnapshot().view], ["npcs", { x: 336, y: 360 }, "npcs", { mode: "board", selected: [hat] }]);
  assert.deepEqual(into(store, hat), [[{ node: "guard", port: "art" }, "base"], [{ node: "vendor", port: "art" }, "uses"]]);
  const [menu] = store.branch(null, "a menu", 1, [], UI);
  assert.deepEqual([node(menu).page, node(menu).position, store.getSnapshot().page], ["ui", { x: 0, y: 0 }, "ui"]);
  const [button] = store.branch(null, "a button", 1);
  assert.equal(node(button).page, "ui");
  assert.throws(() => store.branch(id("cat"), "a hat", 1, [], NPCS), /node cat is on page page-1, so the nodes made from it go there, not on page npcs/);
});

test("paste puts a clip on the open page whatever page it names; duplicate puts each copy on its original's page and opens it", async () => {
  const { store, node } = await ready(town);
  const clip = clipOf(store.getSnapshot().doc, [id("guard")]);
  store.switchPage(UI);
  const [copy] = store.paste(clip);
  assert.deepEqual([node(copy).page, node(copy).position, store.getSnapshot().page], ["ui", { x: 0, y: 0 }, "ui"]);
  const [twin] = store.duplicate([id("vendor")]);
  assert.deepEqual([node(twin).page, node(twin).position, store.getSnapshot().page, store.getSnapshot().view], ["npcs", { x: 336, y: 360 }, "npcs", { mode: "board", selected: [twin] }]);
});

const npcs = toPageId("npcs");
const studio: StoredBoard = {
  title: "Studio", pages: [FIRST_PAGE, { id: npcs, title: "NPCs" }], viewports: {}, page: FIRST_PAGE_ID, slots: [], exportFolder: "",
  nodes: [
    art("cat", { source: "c" }, { x: 336, y: 0 }),
    art("hat", { source: "h" }, { x: 336, y: 360 }),
    art("desk", { source: "d" }, { x: 672, y: 0 }),
    art("elf", { source: "e" }, { x: 0, y: 0 }, npcs),
    palette("road", { title: "Road" }, { x: 0, y: 720 }),
    palette("dusk", { title: "Dusk" }, { x: 336, y: 720 }),
    style("look", {}, { x: 672, y: 720 }),
  ],
  edges: [paletteEdge("road", "desk")],
};

const paletteLinks = (doc: BoardDoc) => doc.edges.filter((e) => e.to.port === "palette").map((e) => `${e.from.node}>${e.to.node}`).sort();

test("linkPalette links each art node named, and a link to another palette takes the place of the one an art node had", async () => {
  const { store } = await ready(studio);
  store.linkPalette([id("cat"), id("desk")], id("dusk"));
  assert.deepEqual(paletteLinks(store.getSnapshot().doc), ["dusk>cat", "dusk>desk"]);
  store.linkPalette([id("desk")], null);
  assert.deepEqual(paletteLinks(store.getSnapshot().doc), ["dusk>cat"]);
});

test("linkPalette refuses a palette that is not one, art that is not art, and art on another page, and then changes nothing", async () => {
  const { store } = await ready(studio);
  const before = store.getSnapshot().doc;
  assert.throws(() => store.linkPalette([id("cat")], id("look")), /node look is not a palette on the board/);
  assert.throws(() => store.linkPalette([id("cat")], id("gone")), /node gone is not a palette on the board/);
  assert.throws(() => store.linkPalette([id("cat"), id("dusk")], id("road")), /node dusk is not an art node on the board/);
  assert.throws(() => store.linkPalette([id("cat"), id("elf")], id("road")), /art elf is on page npcs and palette road on page page-1/);
  assert.equal(store.getSnapshot().doc, before);
});

test("linkPalette changes only edges: the art nodes keep the very data they had", async () => {
  const { store, node } = await ready(studio);
  const data = [id("cat"), id("desk")].map((nid) => node(nid).data);
  store.linkPalette([id("cat"), id("desk")], id("dusk"));
  assert.deepEqual([node(id("cat")).data === data[0], node(id("desk")).data === data[1]], [true, true]);
});

test("linkPalette links all the art named in one undo step, and redo links them all again", async () => {
  const { store } = await ready(studio);
  store.linkPalette([id("cat"), id("hat"), id("desk")], id("road"));
  assert.deepEqual(paletteLinks(store.getSnapshot().doc), ["road>cat", "road>desk", "road>hat"]);
  store.undo();
  assert.deepEqual(paletteLinks(store.getSnapshot().doc), ["road>desk"]);
  store.redo();
  assert.deepEqual(paletteLinks(store.getSnapshot().doc), ["road>cat", "road>desk", "road>hat"]);
});

test("linkPalette asked twice changes nothing the second time and records no undo step", async () => {
  const { store } = await ready(studio);
  store.linkPalette([id("cat")], id("road"));
  const linked = store.getSnapshot().doc;
  store.linkPalette([id("cat"), id("cat")], id("road"));
  store.linkPalette([id("hat")], null);
  assert.equal(store.getSnapshot().doc, linked);
  store.undo();
  assert.deepEqual(paletteLinks(store.getSnapshot().doc), ["road>desk"]);
  store.undo();
  assert.equal(store.getSnapshot().doc.nodes[id("cat")].kind, "art");
  assert.deepEqual(paletteLinks(store.getSnapshot().doc), ["road>desk"]);
});

test("addPalette with links makes the palette left of the art, linked to it, selected, and one undo takes palette and links away", async () => {
  const { store, node } = await ready(studio);
  const colors = paletteColorsSchema.parse([{ key: "0", hex: "#1b1630", name: "outline" }]);
  const made = store.addPalette({ title: "Lantern Road", colors, link: [id("cat"), id("desk")] });
  assert.deepEqual(node(made), { id: made, kind: "palette", page: "page-1", position: { x: 0, y: 0 }, data: { title: "Lantern Road", colors } });
  assert.deepEqual([paletteLinks(store.getSnapshot().doc), store.getSnapshot().view], [[`${made}>cat`, `${made}>desk`], { mode: "board", selected: [made] }]);
  store.undo();
  assert.deepEqual([node(made), paletteLinks(store.getSnapshot().doc)], [undefined, ["road>desk"]]);
});

test("a palette added with no links is empty, named Palette, in sight on the open page; typing its name is one step", async () => {
  const { store, node } = await ready(studio);
  const made = store.addPalette();
  assert.deepEqual([node(made).page, node(made).data], ["page-1", { title: "Palette", colors: [] }]);
  for (const title of ["L", "La", "Lantern"]) { store.dispatch({ type: "palette/patch", id: made, patch: { title } }); }
  store.seal();
  store.undo();
  assert.equal(node(made).data.title, "Palette");
});
