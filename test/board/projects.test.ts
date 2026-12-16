import { test } from "node:test";
import { serverImages } from "../../src/lib/agent/server-images.ts";
import assert from "node:assert/strict";
import type { ChatTransport, UIMessageChunk } from "ai";
import type { StudioUIMessage } from "../../src/lib/agent/tools.ts";
import { createBoard } from "../../src/lib/board/board.ts";
import { pageBoard } from "../../src/lib/board/page-board.ts";
import type { PageBoard as Board } from "../../src/lib/board/page-board.ts";
import { ProjectGoneError, Projects, storedProjects, toProjectId } from "../../src/lib/board/projects.ts";
import type { OpenProjects, ProjectEntry, ProjectId, ProjectsEvents, ProjectsStorage } from "../../src/lib/board/projects.ts";
import { emptyBoard } from "../../src/lib/board/storage.ts";
import type { BoardWrites, StoredBoard } from "../../src/lib/board/storage.ts";
import { inProcessClient } from "../engine/support/in-process.ts";

const id = toProjectId;

/**
 * Projects kept in memory: each board as stored, every write that went through as [project, writes],
 * and what was made and removed. `others` changes storage as another tab would, and `tell` is its
 * message. `hold` makes the next reads answer only when released, with what was stored when asked.
 * `events` is what the first read was given to tell of the connection.
 */
function memory(entries: Array<ProjectEntry>, last: string | null = null) {
  const boards = new Map<ProjectId, StoredBoard>(entries.map((e) => [e.id, emptyBoard(e.title)]));
  const writes: Array<[ProjectId, BoardWrites]> = [];
  const created: Array<ProjectEntry> = [];
  const removed: Array<ProjectId> = [];
  const watchers = new Set<() => void>();
  let reads = 0;
  let held = Promise.resolve();
  let given: ProjectsEvents | undefined;
  const storage: ProjectsStorage = {
    open: async (events) => {
      given ??= events;
      reads++;
      const listed = [...boards].map(([id, board]) => ({ id, title: board.title }));
      await held;
      return listed;
    },
    create: async (project, board) => {
      created.push({ id: project, title: board.title });
      boards.set(project, board);
    },
    remove: async (project) => {
      removed.push(project);
      boards.delete(project);
    },
    board: (project) => ({
      load: async () => boards.get(project) ?? null,
      write: async (w) => {
        const board = boards.get(project);
        if (board === undefined) { throw new ProjectGoneError(project); }
        writes.push([project, w]);
        if (w.meta) { boards.set(project, { ...board, title: w.meta.title }); }
      },
    }),
    watch: (listener) => {
      watchers.add(listener);
      return () => watchers.delete(listener);
    },
    lastOpen: () => last,
    setLastOpen: (project) => { last = project; },
  };
  const others = {
    create: (entry: ProjectEntry) => { boards.set(entry.id, emptyBoard(entry.title)); },
    rename: (project: ProjectId, title: string) => {
      const board = boards.get(project);
      if (board) { boards.set(project, { ...board, title }); }
    },
    remove: (project: ProjectId) => { boards.delete(project); },
    tell: () => { for (const watcher of watchers) { watcher(); } },
  };
  const hold = () => {
    const { promise, resolve } = Promise.withResolvers<void>();
    held = promise;
    return resolve;
  };
  const events = () => {
    if (given === undefined) { throw new Error("the projects were never opened"); }
    return given;
  };
  return { storage, writes, created, removed, lastOpen: () => last, others, hold, reads: () => reads, events };
}

/** A chat route that never answers, so a run stays at work until it is stopped. */
const silent: ChatTransport<StudioUIMessage> = {
  sendMessages: async ({ abortSignal }) => new ReadableStream<UIMessageChunk>({
    start(controller) {
      abortSignal?.addEventListener("abort", () => controller.error(new DOMException("aborted", "AbortError")));
    },
  }),
  reconnectToStream: async () => null,
};

/** Resolves once `check` holds, checked now and at every change `subscribe` tells of. */
function when(subscribe: (listener: () => void) => () => void, check: () => boolean): Promise<void> {
  return new Promise((resolve) => {
    const stop = subscribe(() => {
      if (check()) { stop(); resolve(); }
    });
    if (check()) { stop(); resolve(); }
  });
}

/** The projects over `storage`, with project `wanted` asked for. Every board shares one engine client. */
function over(storage: ProjectsStorage, wanted: string | null = null): Projects {
  const { client } = inProcessClient();
  return new Projects(storage, (boardStorage) => pageBoard(createBoard({ storage: boardStorage, client, transport: silent, images: serverImages, lingerMs: 0 })), wanted);
}

/** The projects over `storage`, once storage has answered. */
async function opened(storage: ProjectsStorage, wanted: string | null = null): Promise<Projects> {
  const projects = over(storage, wanted);
  await when(projects.subscribe, () => projects.getSnapshot().status === "open");
  return projects;
}

const ready = (board: Board) => when(board.store.subscribe, () => board.store.getSnapshot().ready);

/** Resolves once every promise already settling has settled: the memory storage answers within one turn. */
const settled = () => new Promise((resolve) => { setImmediate(resolve); });

/** What `projects` shows. Throws until they are open. */
function shown(projects: Projects): OpenProjects {
  const snapshot = projects.getSnapshot();
  if (snapshot.status !== "open") { throw new Error(`the projects are ${snapshot.status}`); }
  return snapshot;
}

const games = [{ id: id("a"), title: "Game A" }, { id: id("b"), title: "Game B" }, { id: id("c"), title: "Game C" }];

test("opens the project open last, or the first in the list when that one is gone; the list goes by title, numbers in order, then by id", async () => {
  const entries = [
    { id: id("ten"), title: "Game 10" },
    { id: id("u2"), title: "Untitled" },
    { id: id("nine"), title: "Game 9" },
    { id: id("u1"), title: "untitled" },
    { id: id("two"), title: "game 2" },
  ];
  const remembered = await opened(memory(entries, "nine").storage);
  assert.deepEqual([shown(remembered).current, shown(remembered).projects.map((p) => p.id)], ["nine", ["two", "nine", "ten", "u1", "u2"]]);
  const gone = await opened(memory(entries, "deleted").storage);
  assert.equal(shown(gone).current, "two");
});

test("the project asked for opens when it is listed; else the one open last, else the first in the list", async () => {
  const asked = await opened(memory(games, "b").storage, "c");
  const unknown = await opened(memory(games, "b").storage, "zzz");
  const neither = await opened(memory(games, "gone").storage, "zzz");
  assert.deepEqual([shown(asked).current, shown(unknown).current, shown(neither).current], ["c", "b", "a"]);
});

test("a new project is an empty Untitled board, listed, opened and remembered", async () => {
  const kept = memory([games[0]]);
  const projects = await opened(kept.storage);
  const made = await projects.create();
  const board = projects.current();
  await ready(board);
  assert.deepEqual(
    [shown(projects).projects, shown(projects).current, kept.lastOpen(), kept.created, board.store.getSnapshot().doc],
    [[{ id: "a", title: "Game A" }, { id: made, title: "Untitled" }], made, made, [{ id: made, title: "Untitled" }], { title: "Untitled", nodes: {}, edges: [], slots: [], exportFolder: "" }],
  );
});

test("renaming the open board renames its project, and the list sorts again", async () => {
  const projects = await opened(memory([{ id: id("a"), title: "Alpha" }, { id: id("b"), title: "Beta" }]).storage);
  const board = projects.current();
  await ready(board);
  board.store.dispatch({ type: "board/rename", title: "Zeta" });
  assert.deepEqual(shown(projects).projects, [{ id: "b", title: "Beta" }, { id: "a", title: "Zeta" }]);
});

test("a project switched away from keeps its board: Claude keeps working there, and back again it is the same board with its undo history", async () => {
  const projects = await opened(memory(games.slice(0, 2), "a").storage);
  const a = projects.current();
  await ready(a);
  a.store.addArt({ title: "Slime", source: "" });
  const [cat] = a.runs.prompt(null, { text: "draw a cat" });

  projects.switchTo(id("b"));
  const b = projects.current();
  await ready(b);
  assert.deepEqual([shown(projects).current, shown(projects).working, a.runs.getSnapshot().get(cat)?.state.status, b === a], ["b", new Set(["a"]), "working", false]);

  projects.switchTo(id("a"));
  assert.equal(projects.current(), a);
  a.store.undo();
  assert.deepEqual([Object.values(a.store.getSnapshot().doc.nodes).map((n) => n.data.title), shown(projects).working], [["Slime"], new Set()]);
});

test("removing the open project opens the first other in the list, stops Claude there, and its board saves nothing more; the only project stays", async () => {
  const kept = memory(games, "b");
  const projects = await opened(kept.storage);
  const b = projects.current();
  await ready(b);
  b.runs.prompt(null, { text: "draw a cat" });
  await b.store.flush();

  await projects.remove(id("b"));
  b.store.dispatch({ type: "board/rename", title: "Gone" });
  await b.store.flush();
  assert.deepEqual(
    [shown(projects).projects.map((p) => p.id), shown(projects).current, kept.lastOpen(), shown(projects).working, b.runs.getSnapshot().size, b.store.getSnapshot().storage, kept.writes.map(([p]) => p), kept.removed],
    [["a", "c"], "a", "a", new Set(), 0, "ok", ["b"], ["b"]],
  );

  await projects.remove(id("c"));
  await assert.rejects(projects.remove(id("a")), /the only project cannot be removed/);
  assert.deepEqual([shown(projects).projects.map((p) => p.id), kept.removed], [["a"], ["b", "c"]]);
});

test("a save to a project another tab removed is refused as gone, and writes nothing", async (t) => {
  const logged = t.mock.method(console, "error", () => {});
  const kept = memory(games, "b");
  const projects = await opened(kept.storage);
  const b = projects.current();
  await ready(b);
  kept.others.remove(id("b"));
  b.store.dispatch({ type: "board/rename", title: "Still here?" });
  await b.store.flush();
  const [message, error] = logged.mock.calls[0].arguments;
  assert.deepEqual([message, error instanceof ProjectGoneError, String(error), kept.writes], ["[board] saving the board failed", true, "ProjectGoneError: project b is no longer stored", []]);
});

test("another tab removes the open project: told, this tab drops it, stops Claude there, saves nothing more to it, and opens the first other", async () => {
  const kept = memory(games, "b");
  const projects = await opened(kept.storage);
  const b = projects.current();
  await ready(b);
  const [cat] = b.runs.prompt(null, { text: "draw a cat" });
  await b.store.flush();
  const working = shown(projects).working;

  kept.others.remove(id("b"));
  kept.others.tell();
  await settled();
  b.store.dispatch({ type: "board/rename", title: "Gone" });
  await b.store.flush();
  assert.deepEqual(
    [working, shown(projects).projects.map((p) => p.id), shown(projects).current, kept.lastOpen(), shown(projects).working, b.runs.getSnapshot().has(cat), b.store.getSnapshot().storage, kept.writes.map(([p]) => p), kept.removed],
    [new Set(["b"]), ["a", "c"], "a", "a", new Set(), false, "ok", ["b"], []],
  );
});

test("another tab makes and renames projects: told, this tab lists them under their stored titles, and a ready board names its own project", async () => {
  const kept = memory(games.slice(0, 2), "a");
  const projects = await opened(kept.storage);
  await ready(projects.current());
  kept.others.create({ id: id("c"), title: "Game C" });
  kept.others.rename(id("b"), "Bee");
  kept.others.rename(id("a"), "Theirs");
  kept.others.tell();
  await settled();
  assert.deepEqual(shown(projects).projects, [{ id: "b", title: "Bee" }, { id: "a", title: "Game A" }, { id: "c", title: "Game C" }]);
});

test("a save refused because the project is gone drops it from the list, with no word from the tab that removed it", async (t) => {
  t.mock.method(console, "error", () => {});
  const kept = memory(games, "b");
  const projects = await opened(kept.storage);
  const b = projects.current();
  await ready(b);
  kept.others.remove(id("b"));
  b.store.dispatch({ type: "board/rename", title: "Still here?" });
  await b.store.flush();
  await settled();
  assert.deepEqual([shown(projects).projects.map((p) => p.id), shown(projects).current], [["a", "c"], "a"]);
});

test("a list read before this tab's own removal landed does not bring the project back", async () => {
  const kept = memory(games, "a");
  const projects = await opened(kept.storage);
  const release = kept.hold();
  kept.others.tell();
  await projects.remove(id("b"));
  release();
  await settled();
  assert.deepEqual([shown(projects).projects.map((p) => p.id), kept.removed, kept.reads()], [["a", "c"], ["b"], 2]);
});

test("word from other tabs while the list is read again reads it once more after, not once each", async () => {
  const kept = memory(games);
  const projects = await opened(kept.storage);
  const before = kept.reads();
  const release = kept.hold();
  kept.others.tell();
  kept.others.create({ id: id("d"), title: "Game D" });
  kept.others.tell();
  kept.others.tell();
  kept.others.tell();
  const during = kept.reads();
  release();
  await settled();
  assert.deepEqual([before, during, kept.reads(), shown(projects).projects.map((p) => p.id)], [1, 2, 3, ["a", "b", "c", "d"]]);
});

test("a tab on an older version holding storage shows the projects as blocked, and they open once storage answers", async () => {
  const kept = memory(games, "b");
  const release = kept.hold();
  const projects = over(kept.storage);
  kept.events().blocked();
  const blocked = projects.getSnapshot();
  release();
  await when(projects.subscribe, () => projects.getSnapshot().status === "open");
  assert.deepEqual([blocked, shown(projects).current], [{ status: "blocked" }, "b"]);
});

test("an upgrade in another tab stops Claude and saves every board before the projects show as outdated and storage may close", async () => {
  const kept = memory(games.slice(0, 2), "a");
  const projects = await opened(kept.storage);
  const a = projects.current();
  await ready(a);
  projects.switchTo(id("b"));
  const b = projects.current();
  await ready(b);
  a.store.dispatch({ type: "board/rename", title: "Alpha" });
  const [cat] = b.runs.prompt(null, { text: "draw a cat" });
  // Each write as its project, the title it saved, and how many messages each turn it saved holds.
  let savedWhenOutdated: Array<[ProjectId, string | null, Array<number>]> = [];
  projects.subscribe(() => {
    if (projects.getSnapshot().status === "outdated") { savedWhenOutdated = kept.writes.map(([p, w]) => [p, w.meta?.title ?? null, w.turns.map((t) => t.turn.length)]); }
  });

  await kept.events().outdated();
  const statusWhenClosing = projects.getSnapshot().status;
  b.store.dispatch({ type: "board/rename", title: "Too late" });
  await b.store.flush();
  assert.deepEqual(
    [savedWhenOutdated, statusWhenClosing, b.runs.getSnapshot().has(cat), kept.writes.length],
    [[["a", "Alpha", []], ["b", null, [1]]], "outdated", false, 2],
  );
});

test("a drag on the open board publishes no new list; a new title does", async () => {
  const projects = await opened(memory([games[0]]).storage);
  const board = projects.current();
  await ready(board);
  const slime = board.store.addArt({ title: "Slime", source: "" });
  const before = projects.getSnapshot();
  let published = 0;
  projects.subscribe(() => published++);
  for (let x = 1; x <= 30; x++) { board.store.dispatch({ type: "node/move", id: slime, position: { x, y: 0 } }); }
  assert.deepEqual([published, projects.getSnapshot() === before], [0, true]);
  board.store.dispatch({ type: "board/rename", title: "Game Z" });
  assert.equal(published, 1);
});

test("projects that cannot be read give one Untitled project, kept in the page only, whose board says nothing is saved", async (t) => {
  const logged = t.mock.method(console, "error");
  const projects = await opened({ ...memory(games).storage, open: () => Promise.reject(new Error("blocked")) });
  const board = projects.current();
  await ready(board);
  const { projects: list, current, storage } = shown(projects);
  assert.deepEqual([list.map((p) => p.title), list.map((p) => p.id), storage, board.store.getSnapshot().storage], [["Untitled"], [current], "unreadable", "unreadable"]);
  assert.deepEqual(logged.mock.calls.map((call) => [String(call.arguments[0]), String(call.arguments[1])]), [["[board] the saved board could not be read; changes will not be saved", "Error: blocked"]]);
});

test("stored projects come from each meta record and its key: a key that is no id is skipped, and a title that does not fit falls back", () => {
  assert.deepEqual(storedProjects([
    { key: "a", meta: { title: "Game A", edges: [], viewport: null } },
    { key: "b", meta: { title: 7 } },
    { key: "", meta: { title: "No id" } },
    { key: 3, meta: { title: "A number" } },
  ]), [{ id: "a", title: "Game A" }, { id: "b", title: "Untitled" }]);
});
