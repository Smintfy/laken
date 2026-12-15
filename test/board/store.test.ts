import { test } from "node:test";
import assert from "node:assert/strict";
import type { NodeId } from "../../src/lib/board/doc.ts";
import type { BoardStorage, BoardWrites, StoredBoard } from "../../src/lib/board/storage.ts";
import { BoardStore, activeNode } from "../../src/lib/board/store.ts";
import { thread } from "../../src/lib/board/thread.ts";
import { art, baseEdge, id, say, style, styleEdge } from "./support.ts";

/** Resolves once the store has read the stored board, or failed to. */
function loaded(store: BoardStore): Promise<void> {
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
  /** Resolves at the next write. */
  const written = () => new Promise<void>((resolve) => { onWrite = resolve; });
  return { storage, writes, written };
}

async function ready(stored: StoredBoard | null = null) {
  const { storage, writes, written } = memoryStorage(stored);
  const store = new BoardStore(storage);
  await loaded(store);
  return { store, writes, written, node: (nid: NodeId) => store.getSnapshot().doc.nodes[nid] };
}

const preview = { asset: "cat", w: 1, h: 1, png: new Uint8Array([1]) };
const saved: StoredBoard = {
  title: "Cats", viewport: { x: 0, y: 0, zoom: 2 },
  nodes: [
    { ...art("root", { source: "s", turn: [say("user", "draw")], unseen: true, preview, built: { assets: 1, errors: 0 } }) },
    art("kid", {}, { x: 304, y: 0 }),
  ],
  edges: [baseEdge("root", "kid")],
};

test("loads the stored board; until then nothing can change it", async () => {
  const store = new BoardStore(memoryStorage(saved).storage);
  assert.equal(store.getSnapshot().ready, false);
  assert.throws(() => store.dispatch({ type: "board/rename", title: "x" }), /the board is still loading/);
  await loaded(store);
  const snap = store.getSnapshot();
  assert.deepEqual([snap.doc.title, Object.keys(snap.doc.nodes), snap.viewport, snap.view], ["Cats", ["root", "kid"], { x: 0, y: 0, zoom: 2 }, { mode: "board", selected: [] }]);
  assert.deepEqual((await ready(null)).store.getSnapshot().doc, { title: "Untitled", nodes: {}, edges: [] });
});

test("branch copies the parent's art, links it, and makes it the active node", async () => {
  const { store, node } = await ready(saved);
  const [child] = store.branch(id("root"), "make it orange", 1);
  assert.deepEqual(node(child), {
    id: child, kind: "art", position: { x: 304, y: 296 },
    data: { title: "make it orange", source: "s", preview, built: { assets: 1, errors: 0 }, unseen: true, turn: [] },
  });
  assert.deepEqual(store.getSnapshot().doc.edges.at(-1)?.from, { node: "root", port: "art" });
  assert.deepEqual(store.getSnapshot().doc.edges.at(-1)?.to, { node: child, port: "base" });
  assert.deepEqual(store.getSnapshot().view, { mode: "board", selected: [child] });

  store.focus(child);
  const [root] = store.branch(null, "a cat", 1);
  assert.deepEqual(node(root).data, { title: "a cat", source: "", turn: [], unseen: false, preview: null, built: null });
  assert.deepEqual(store.getSnapshot().view, { mode: "focus", node: root });
  assert.equal(store.getSnapshot().doc.edges.length, 2);
});

test("a branch of several children is made in one change, below the parent's children, and the parent stays selected", async () => {
  const { store, node } = await ready(saved);
  store.select([id("root")]);
  let changes = 0;
  store.subscribe(() => changes++);
  const kids = store.branch(id("root"), "make it orange", 3);
  const copy = { title: "make it orange", source: "s", preview, built: { assets: 1, errors: 0 }, unseen: true, turn: [] };
  assert.deepEqual(kids.map((k) => [node(k).position, node(k).data]), [[{ x: 304, y: 296 }, copy], [{ x: 304, y: 592 }, copy], [{ x: 304, y: 888 }, copy]]);
  assert.deepEqual(store.getSnapshot().doc.edges.slice(1).map((e) => [e.from, e.to]), kids.map((k) => [{ node: "root", port: "art" }, { node: k, port: "base" }]));
  assert.deepEqual([store.getSnapshot().view, changes], [{ mode: "board", selected: ["root"], made: kids }, 1]);

  store.focus(id("kid"));
  const hats = store.branch(id("kid"), "a hat", 2);
  assert.deepEqual(hats.map((h) => node(h).position), [{ x: 608, y: -148 }, { x: 608, y: 148 }]);
  assert.deepEqual(store.getSnapshot().view, { mode: "board", selected: ["kid"], made: hats });
});

test("a branch of several new pieces is a column of unlinked roots, and nothing becomes selected", async () => {
  const { store, node } = await ready(saved);
  const cats = store.branch(null, "a cat", 2);
  const blank = { title: "a cat", source: "", turn: [], unseen: false, preview: null, built: null };
  assert.deepEqual(cats.map((c) => [node(c).position, node(c).data]), [[{ x: -304, y: -148 }, blank], [{ x: -304, y: 148 }, blank]]);
  assert.deepEqual([store.getSnapshot().doc.edges.length, store.getSnapshot().view], [1, { mode: "board", selected: [], made: cats }]);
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
  assert.deepEqual(kids.map((k) => store.getSnapshot().doc.nodes[k].position), [{ x: 304, y: 296 }, { x: 304, y: 592 }]);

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
  assert.deepEqual([node(blank).data, node(blank).position, activeNode(store.getSnapshot().view)], [{ title: "Blank", source: "", turn: [], unseen: false, preview: null, built: null }, { x: 0, y: 296 }, blank]);
});

test("a copy of a node moved far from the rest goes directly below it", async () => {
  const { store, node } = await ready(saved);
  store.dispatch({ type: "node/move", id: id("kid"), position: { x: 3000, y: 2000 } });
  const [copy] = store.duplicate([id("kid")]);
  assert.deepEqual([node(copy).position, store.getSnapshot().view], [{ x: 3000, y: 2296 }, { mode: "board", selected: [copy] }]);
  assert.deepEqual(store.getSnapshot().doc.edges.at(-1), { ...store.getSnapshot().doc.edges.at(-1), from: { node: "root", port: "art" }, to: { node: copy, port: "base" } });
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
  assert.deepEqual([node(blank).position, node(look).position], [{ x: 880, y: 368 }, { x: 880, y: 664 }]);
});

test("a new style is a selected root; a piece made from it starts empty, right of it, wired from its style output", async () => {
  const { store, node } = await ready(saved);
  const look = store.addStyle();
  assert.deepEqual([node(look), store.getSnapshot().view], [{ id: look, kind: "style", position: { x: 0, y: 296 }, data: { title: "Style", text: "" } }, { mode: "board", selected: [look] }]);
  const [piece] = store.branch(look, "a chef", 1);
  assert.deepEqual(node(piece), { id: piece, kind: "art", position: { x: 304, y: 296 }, data: { title: "a chef", source: "", turn: [], unseen: false, preview: null, built: null } });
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

test("remove takes the dependents, and a view on a removed node falls back to the board", async () => {
  const { store } = await ready(saved);
  store.focus(id("kid"));
  store.remove([id("root")]);
  assert.deepEqual([Object.keys(store.getSnapshot().doc.nodes), store.getSnapshot().doc.edges, store.getSnapshot().view], [[], [], { mode: "board", selected: [] }]);
});

test("removing several nodes is one change that takes what was made from them, and the selection keeps the rest", async () => {
  const { store } = await ready(saved);
  const look = store.addStyle();
  const blank = store.addArt({ title: "Blank", source: "" });
  store.select([id("kid"), look, blank]);
  const shown = store.getSnapshot().view;
  store.dispatch({ type: "node/move", id: id("kid"), position: { x: 9, y: 9 } });
  assert.equal(store.getSnapshot().view, shown);

  let changes = 0;
  store.subscribe(() => changes++);
  store.remove([id("root"), look, id("kid")]);
  const { doc, view } = store.getSnapshot();
  assert.deepEqual([Object.keys(doc.nodes), doc.edges, view, changes], [[blank], [], { mode: "board", selected: [blank] }, 1]);
});

// Game Dev styles the floor, and a smaller floor is made from it.
const flow: StoredBoard = {
  title: "Office", viewport: null,
  nodes: [
    style("look", { title: "Game Dev", text: "cozy" }),
    art("floor", { source: "f", turn: [say("user", "a floor")], preview, built: { assets: 1, errors: 0 } }, { x: 304, y: 0 }),
    art("small", { source: "s", turn: [say("user", "make it 6x6")], unseen: true }, { x: 608, y: 0 }),
  ],
  edges: [styleEdge("look", "floor"), baseEdge("floor", "small")],
};

/** The edges into `to`, as `from` and the input they go into. */
const into = (store: BoardStore, to: NodeId) => store.getSnapshot().doc.edges.filter((e) => e.to.node === to).map((e) => [e.from, e.to.port]);

test("a duplicate of a whole flow is an exact copy, wired among the copies and laid out as the originals, made in one change", async () => {
  const { store, node } = await ready(flow);
  assert.throws(() => store.duplicate([id("floor"), id("gone")]), /node gone is not on the board/);
  let changes = 0;
  store.subscribe(() => changes++);
  const [small, look, floor] = store.duplicate([id("small"), id("look"), id("floor")]);
  const originals = [id("small"), id("look"), id("floor")].map(node);
  assert.deepEqual([small, look, floor].map(node), originals.map((o, i) => ({ ...o, id: [small, look, floor][i], position: { ...o.position, y: 296 } })));
  assert.deepEqual([into(store, look), into(store, floor), into(store, small)], [[], [[{ node: look, port: "style" }, "style"]], [[{ node: floor, port: "art" }, "base"]]]);
  assert.deepEqual([store.getSnapshot().view, changes], [{ mode: "board", selected: [small, look, floor], made: [small, look, floor] }, 1]);
});

test("a copy keeps its inputs from the nodes left out, so a lone copy is a sibling with the same history and style", async () => {
  const { store } = await ready(flow);
  const [small] = store.duplicate([id("small")]);
  assert.deepEqual(into(store, small), [[{ node: "floor", port: "art" }, "base"]]);
  assert.deepEqual(thread(store.getSnapshot().doc, small), [say("user", "a floor"), say("user", "make it 6x6")]);

  const [floor, small2] = store.duplicate([id("floor"), id("small")]);
  assert.deepEqual([into(store, floor), into(store, small2)], [[[{ node: "look", port: "style" }, "style"]], [[{ node: floor, port: "art" }, "base"]]]);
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

test("a run of changes is saved once, after a short pause", async () => {
  const { store, writes, written } = await ready(saved);
  const saving = written();
  for (let x = 1; x <= 20; x++) { store.dispatch({ type: "node/move", id: id("kid"), position: { x, y: 0 } }); }
  assert.equal(writes.length, 0);
  await saving;
  assert.deepEqual(writes.map((w) => [w.meta, w.nodes.map((n) => [n.id, n.position]), w.turns, w.remove]), [[undefined, [["kid", { x: 20, y: 0 }]], [], []]]);
  store.setViewport({ x: 5, y: 5, zoom: 1 });
  await store.flush();
  assert.deepEqual(writes.at(-1)?.meta, { title: "Cats", edges: [baseEdge("root", "kid")], viewport: { x: 5, y: 5, zoom: 1 } });
  await store.flush();
  assert.equal(writes.length, 2);
});

test("a board that could not be read is never saved over", async (t) => {
  const logged = t.mock.method(console, "error");
  const writes: Array<BoardWrites> = [];
  const store = new BoardStore({ load: () => Promise.reject(new Error("blocked")), write: async (w) => { writes.push(w); } });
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
