import { test } from "node:test";
import assert from "node:assert/strict";
import type { ChatTransport } from "ai";
import type { StudioUIMessage } from "../../src/lib/agent/tools.ts";
import { createBoard } from "../../src/lib/board/board.ts";
import { FIRST_PAGE_ID, toPageId, toSlotName } from "../../src/lib/board/doc.ts";
import type { NodeId } from "../../src/lib/board/doc.ts";
import { decodeProject, encodeProject, projectFileName } from "../../src/lib/board/project-file.ts";
import { Projects, freeTitle, toProjectId } from "../../src/lib/board/projects.ts";
import type { ProjectId, ProjectsStorage } from "../../src/lib/board/projects.ts";
import { boardState, parseBoard, storedBoard, writesFor } from "../../src/lib/board/storage.ts";
import type { BoardMeta, BoardWrites, StoredBoard } from "../../src/lib/board/storage.ts";
import { inProcessClient } from "../engine/support/in-process.ts";
import { art, baseEdge, id, style, styleEdge, talk, usesEdge } from "./support.ts";

const png = (...bytes: Array<number>) => Uint8Array.from([137, 80, 78, 71, ...bytes]);

/**
 * A project with one of everything a file must keep: art marked as a component with its
 * conversation, versions, run and preview; a node made from it; a style and a node drawn in it that
 * uses the first; slots filled from the board, kept from a deleted node, and empty; and a second
 * page, open, with a style of its own.
 */
const game: StoredBoard = {
  title: "Startup Story",
  nodes: [
    art("desk", {
      source: "desk v2",
      component: true,
      turn: talk("desk"),
      preview: { asset: "desk", w: 2, h: 1, png: png(1, 2) },
      built: { assets: 1, errors: 0 },
      lastRun: { outcome: "done", started: 1, ended: 2 },
      versions: [{ source: "desk v1", by: "model", at: 1 }, { source: "desk by hand", by: null, at: null }],
      wrote: { by: "agent", at: 3 },
    }, { x: 0, y: 0 }),
    art("red desk", { source: "red", turn: talk("red desk"), lastRun: { outcome: "failed", started: 4, ended: 5, error: "overloaded" } }, { x: 304, y: 0 }),
    style("look", { text: "warm office pixels" }, { x: 0, y: 300 }),
    art("chair", { source: "chair", turn: talk("chair"), inherited: talk("seat"), unseen: true }, { x: 304, y: 300 }),
    style("menus", { text: "flat UI, 9-slice frames" }, { x: 40, y: 0 }, toPageId("ui")),
  ],
  pages: [{ id: FIRST_PAGE_ID, title: "Office" }, { id: toPageId("ui"), title: "UI" }],
  page: toPageId("ui"),
  viewports: { [FIRST_PAGE_ID]: { x: 10, y: -20, zoom: 1.5 }, [toPageId("ui")]: { x: 0, y: 0, zoom: 1 } },
  edges: [baseEdge("desk", "red desk"), styleEdge("look", "chair"), usesEdge("desk", "chair")],
  slots: [
    { name: toSlotName("chair"), fill: { node: id("chair"), asset: "chair", kept: null } },
    { name: toSlotName("desk"), fill: { node: id("desk"), asset: "desk", kept: null } },
    { name: toSlotName("lamp"), fill: { node: id("lamp"), asset: "lamp", kept: { title: "lamp", source: "lamp src", preview: { asset: "lamp", w: 1, h: 1, png: png(9) } } } },
    { name: toSlotName("window"), fill: null },
  ],
  exportFolder: "assets/sprites",
};

test("a project file is plain JSON that reads back as the project it was written from, ids and all", () => {
  const text = encodeProject(game);
  const json = JSON.parse(text);
  assert.deepEqual(
    [json.laken, json.version, json.title, json.exportFolder, json.page, json.pages[1], json.nodes[4].page, json.nodes[0].data.preview.png, json.slots[2].fill.kept.preview.png, json.turns.length],
    ["project", 2, "Startup Story", "assets/sprites", "ui", { id: "ui", title: "UI" }, "ui", "iVBORwEC", "iVBORwk=", 3],
  );
  assert.deepEqual(decodeProject(text), { ok: true, board: game });
});

test("the board a page holds is exported as storage would read it back", () => {
  assert.deepEqual(storedBoard(boardState(game)), game);
});

test("a file is named for its project and the day, with the Laken extension", () => {
  assert.equal(projectFileName("Startup Story", new Date(2026, 11, 6)), "Startup Story 2026-12-06.laken.json");
  assert.equal(projectFileName("  ", new Date(2026, 0, 31)), "Untitled 2026-01-31.laken.json");
});

/** `text` with one change made to its JSON. */
const changed = (text: string, change: (json: any) => void) => {
  const json = JSON.parse(text);
  change(json);
  return JSON.stringify(json);
};

test("a file that is not a project, from a newer Laken, or damaged is refused with a sentence, and gives no board", () => {
  const text = encodeProject(game);
  const refusals = [
    "a sprite sheet, not JSON",
    JSON.stringify({ laken: "nodes", version: 1, edges: [], nodes: [], turns: [] }),
    JSON.stringify([1, 2]),
    changed(text, (json) => { json.version = 3; }),
    text.slice(0, text.length / 2),
    changed(text, (json) => { json.nodes[1].data.source = 5; }),
    changed(text, (json) => { json.nodes[0].data.preview.png = "not base64!"; }),
    changed(text, (json) => { json.exportFolder = "../outside"; }),
    changed(text, (json) => { delete json.turns; }),
    changed(text, (json) => { json.turns[0].versions = "garbage"; }),
    changed(text, (json) => { json.nodes[1].data.lastRun = { outcome: "lost" }; }),
    changed(text, (json) => { json.nodes[4] = json.nodes[0]; }),
    changed(text, (json) => { json.edges[0].from.node = "nobody"; }),
    changed(text, (json) => { json.edges[2].to.port = "nowhere"; }),
    changed(text, (json) => { json.turns[3] = json.turns[0]; }),
    changed(text, (json) => { json.turns = []; }),
    changed(text, (json) => { json.slots[4] = { name: "Chair", fill: null }; }),
    changed(text, (json) => { json.slots[3].fill = { node: "nobody", asset: "window", kept: null }; }),
    changed(text, (json) => { json.pages = []; }),
    changed(text, (json) => { json.pages[1].id = FIRST_PAGE_ID; }),
    changed(text, (json) => { json.page = "npcs"; }),
    changed(text, (json) => { json.viewports.npcs = { x: 0, y: 0, zoom: 1 }; }),
    changed(text, (json) => { json.nodes[1].page = "npcs"; }),
    changed(text, (json) => { json.nodes[3].page = "ui"; }),
    changed(text, (json) => { delete json.viewports; }),
  ].map(decodeProject);
  assert.deepEqual(refusals, [
    { ok: false, error: "This file is not a Laken project." },
    { ok: false, error: "This file is not a Laken project." },
    { ok: false, error: "This file is not a Laken project." },
    { ok: false, error: "This project was saved by a newer version of Laken. Update Laken to import it." },
    { ok: false, error: "The file is damaged: it is cut short or is not valid JSON." },
    { ok: false, error: "The file is damaged at nodes[1].data.source." },
    { ok: false, error: "The file is damaged at nodes[0].data.preview.png." },
    { ok: false, error: "The file is damaged at exportFolder." },
    { ok: false, error: "The file is damaged at turns." },
    { ok: false, error: "The file is damaged at turns[0].versions." },
    { ok: false, error: "The file is damaged at nodes[1].data.lastRun.outcome." },
    { ok: false, error: "The file is damaged at nodes[4]." },
    { ok: false, error: "The file is damaged at nodes[1]." },
    { ok: false, error: "The file is damaged at edges[2]." },
    { ok: false, error: "The file is damaged at turns[3]." },
    { ok: false, error: "The file is damaged at turns." },
    { ok: false, error: "The file is damaged at slots[4]." },
    { ok: false, error: "The file is damaged at slots[3].fill." },
    { ok: false, error: "The file is damaged at pages." },
    { ok: false, error: "The file is damaged at pages[1]." },
    { ok: false, error: "The file is damaged at page." },
    { ok: false, error: "The file is damaged at viewports.npcs." },
    { ok: false, error: "The file is damaged at nodes[1].page." },
    { ok: false, error: "The file is damaged at edges[1]." },
    { ok: false, error: "The file is damaged at viewports." },
  ]);
});

test("a file saved before pages reads back with every node on one page, open at the view the file kept", () => {
  const v1 = changed(encodeProject(game), (json) => {
    json.version = 1;
    json.viewport = { x: 10, y: -20, zoom: 1.5 };
    delete json.pages;
    delete json.page;
    delete json.viewports;
    json.nodes.length = 4;
    for (const node of json.nodes) { delete node.page; }
  });
  const read = decodeProject(v1);
  assert.ok(read.ok);
  assert.deepEqual(
    [read.board.pages, read.board.page, read.board.viewports, read.board.nodes.map((n) => [n.id, n.page]), read.board.edges.length],
    [[{ id: "page-1", title: "Page 1" }], "page-1", { "page-1": { x: 10, y: -20, zoom: 1.5 } }, [["desk", "page-1"], ["red desk", "page-1"], ["look", "page-1"], ["chair", "page-1"]], 3],
  );
  assert.deepEqual(decodeProject(changed(v1, (json) => { json.viewport = "wide"; })), { ok: false, error: "The file is damaged at viewport." });
});

test("a file saved before components reads every art node as none; a mark that is not true or false is damage", () => {
  const text = encodeProject(game);
  const old = decodeProject(changed(text, (json) => { for (const node of json.nodes) { delete node.data.component; } }));
  assert.deepEqual(old.ok && old.board.nodes.map((n) => [n.id, n.kind === "art" ? n.data.component : n.kind]), [["desk", false], ["red desk", false], ["look", "style"], ["chair", false], ["menus", "style"]]);
  assert.deepEqual(decodeProject(changed(text, (json) => { json.nodes[0].data.component = "yes"; })), { ok: false, error: "The file is damaged at nodes[0].data.component." });
});

test("an imported title is the file's, or the first number free after it", () => {
  assert.equal(freeTitle("Startup Story", ["Other"]), "Startup Story");
  assert.equal(freeTitle("Startup Story", ["startup story", "Startup Story 2", "Other"]), "Startup Story 3");
  assert.equal(freeTitle("Café", ["Cafe"]), "Café 2");
});

type Tagged = { project: ProjectId; record: unknown };

/**
 * Projects kept the way IndexedDB keeps them (storage-idb.ts): meta records under the project,
 * slots under project and name, and nodes and turns under their node id alone, across every project.
 */
function indexedLike(projects: Array<[ProjectId, StoredBoard]>) {
  const meta = new Map<ProjectId, BoardMeta>();
  const nodes = new Map<NodeId, Tagged>();
  const turns = new Map<NodeId, Tagged>();
  const slots = new Map<string, Tagged>();
  const put = (project: ProjectId, writes: BoardWrites) => {
    if (writes.meta) { meta.set(project, writes.meta); }
    for (const node of writes.nodes) { nodes.set(node.id, { project, record: node }); }
    for (const turn of writes.turns) { turns.set(turn.id, { project, record: turn }); }
    for (const gone of writes.remove) {
      nodes.delete(gone);
      turns.delete(gone);
    }
    for (const slot of writes.slots) { slots.set(`${project}/${slot.name}`, { project, record: slot }); }
    for (const name of writes.unslot) { slots.delete(`${project}/${name}`); }
  };
  const of = (store: Map<unknown, Tagged>, project: ProjectId) => [...store.values()].flatMap((r) => (r.project === project ? [r.record] : []));
  for (const [project, board] of projects) { put(project, writesFor(board)); }
  const storage: ProjectsStorage = {
    open: async () => [...meta].map(([project, { title }]) => ({ id: project, title })),
    create: async (project, board) => put(project, writesFor(board)),
    remove: async (project) => {
      meta.delete(project);
      for (const store of [nodes, turns, slots]) {
        for (const [key, { project: owner }] of store) { if (owner === project) { store.delete(key); } }
      }
    },
    board: (project) => ({
      load: async () => parseBoard({ meta: meta.get(project), nodes: of(nodes, project), turns: of(turns, project), slots: of(slots, project) }),
      write: async (writes) => put(project, writes),
    }),
    watch: () => () => {},
    lastOpen: () => null,
    setLastOpen: () => {},
  };
  return storage;
}

const silent: ChatTransport<StudioUIMessage> = {
  sendMessages: async () => new ReadableStream(),
  reconnectToStream: async () => null,
};

async function opened(storage: ProjectsStorage): Promise<Projects> {
  const { client } = inProcessClient();
  const projects = new Projects(storage, (boardStorage) => createBoard({ storage: boardStorage, client, transport: silent, lingerMs: 0 }), null);
  await new Promise<void>((resolve) => {
    const stop = projects.subscribe(() => {
      if (projects.getSnapshot().status === "open") { stop(); resolve(); }
    });
  });
  return projects;
}

/** `board` with every id replaced by its place: nodes n0, n1…, edges e0, e1…, a node only a slot names g0… */
function byPlace(board: StoredBoard) {
  const names = new Map<string, string>(board.nodes.map((n, i) => [n.id, `n${i}`]));
  const name = (node: string) => {
    if (!names.has(node)) { names.set(node, `g${names.size - board.nodes.length}`); }
    return names.get(node);
  };
  return {
    ...board,
    nodes: board.nodes.map((n) => ({ ...n, id: name(n.id) })),
    edges: board.edges.map((e, i) => ({ id: `e${i}`, from: { ...e.from, node: name(e.from.node) }, to: { ...e.to, node: name(e.to.node) } })),
    slots: board.slots.map((s) => ({ ...s, fill: s.fill && { ...s.fill, node: name(s.fill.node) } })),
  };
}

/** Every node id and edge id `board` names, a slot's included. */
const idsOf = (board: StoredBoard) => new Set<string>([
  ...board.nodes.map((n) => n.id),
  ...board.edges.map((e) => e.id),
  ...board.slots.flatMap((s) => (s.fill ? [s.fill.node] : [])),
]);

const loaded = async (storage: ProjectsStorage, project: ProjectId) => {
  const board = await storage.board(project).load();
  if (board === null) { throw new Error(`project ${project} holds no board`); }
  return board;
};

test("importing the file of a project still stored makes a second project with ids of its own, and both keep everything", async () => {
  const source = toProjectId("source");
  const storage = indexedLike([[source, game]]);
  const projects = await opened(storage);
  const read = decodeProject(encodeProject(await loaded(storage, source)));
  if (!read.ok) { throw new Error(read.error); }
  const copy = await projects.import(read.board);

  const [kept, imported] = [await loaded(storage, source), await loaded(storage, copy)];
  assert.deepEqual(kept, game);
  assert.deepEqual(byPlace(imported), byPlace({ ...game, title: "Startup Story 2" }));
  assert.deepEqual([...idsOf(imported)].filter((x) => idsOf(game).has(x)), []);
  assert.deepEqual(
    [projects.getSnapshot(), imported.slots.map((s) => s.fill && imported.nodes.findIndex((n) => n.id === s.fill?.node))],
    [{ status: "open", projects: [{ id: source, title: "Startup Story" }, { id: copy, title: "Startup Story 2" }], current: copy, working: new Set(), storage: "ok" }, [3, 0, -1, null]],
  );
});

test("a project exported, deleted and imported comes back as it was, under its own title", async () => {
  const [source, other] = [toProjectId("source"), toProjectId("other")];
  const storage = indexedLike([[source, game], [other, { ...game, title: "Other", nodes: [], edges: [], slots: [] }]]);
  const projects = await opened(storage);
  const text = encodeProject(await loaded(storage, source));
  await projects.remove(source);
  const read = decodeProject(text);
  if (!read.ok) { throw new Error(read.error); }
  const back = await projects.import(read.board);

  assert.deepEqual(byPlace(await loaded(storage, back)), byPlace(game));
  assert.deepEqual(projects.getSnapshot(), { status: "open", projects: [{ id: other, title: "Other" }, { id: back, title: "Startup Story" }], current: back, working: new Set(), storage: "ok" });
});
