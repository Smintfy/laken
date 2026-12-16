// The projects kept in this browser, each with a board of its own, and the one that is open. A
// board opened in the page lives as long as the page, with its runs and its undo history, so Claude
// keeps working in a project the user switched away from. Other tabs change the list too: this one
// reads it again when told, or when a save finds its project gone. storage-idb.ts keeps them.
import { z } from "zod";
import type { PageBoard as Board } from "./page-board.ts";
import { DEFAULT_BOARD_TITLE } from "./doc.ts";
import { emptyBoard, freshIds, metaTitle } from "./storage.ts";
import type { BoardStorage, StoredBoard } from "./storage.ts";

export const projectIdSchema = z.string().min(1).brand<"ProjectId">();
export type ProjectId = z.infer<typeof projectIdSchema>;

export const toProjectId = (id: string): ProjectId => projectIdSchema.parse(id);
export const newProjectId = (): ProjectId => toProjectId(crypto.randomUUID());

export interface ProjectEntry {
  id: ProjectId;
  title: string;
}

/** A save refused because the project is no longer stored: a tab removed it. */
export class ProjectGoneError extends Error {
  constructor(id: ProjectId) {
    super(`project ${id} is no longer stored`);
    this.name = "ProjectGoneError";
  }
}

/** What becomes of the connection to storage, which other tabs share. */
export interface ProjectsEvents {
  /** A tab that still runs an older version holds storage at that version, so it cannot answer until that tab reloads or closes. */
  blocked(): void;
  /** Another tab is upgrading storage. Once this resolves, the connection closes: nothing is read or saved after. */
  outdated(): Promise<void>;
}

export interface ProjectsStorage {
  /**
   * Every project, at least one: when there is none, the first is made, from the single-file
   * studio's document when one is kept (legacyBoard). The first call connects, and `events` hears
   * from then on what becomes of the connection. Every other call goes through it.
   */
  open(events: ProjectsEvents): Promise<Array<ProjectEntry>>;
  /** A new project `id` holding `board`, all or nothing. Its node ids must be used by no other project. */
  create(id: ProjectId, board: StoredBoard): Promise<void>;
  /** The project and everything on its board, all or nothing. */
  remove(id: ProjectId): Promise<void>;
  /** The board of project `id`. Once the project is removed, in any tab, a write to it is refused with ProjectGoneError and writes nothing. */
  board(id: ProjectId): BoardStorage;
  /** Calls `listener` when another tab has made or removed a project, or renamed one. Returns how to stop. */
  watch(listener: () => void): () => void;
  /** The project open last in this browser, as stored; it may name one that is gone. */
  lastOpen(): string | null;
  setLastOpen(id: ProjectId): void;
}

export interface OpenProjects {
  status: "open";
  /** In the order the menu lists them. */
  projects: ReadonlyArray<ProjectEntry>;
  current: ProjectId;
  /** The projects where Claude is at work. */
  working: ReadonlySet<ProjectId>;
  /** "unreadable": the projects could not be read, so the one listed lives in the page only and nothing is saved. */
  storage: "ok" | "unreadable";
}

/**
 * "loading": storage has not answered yet. "blocked": a tab on an older version keeps it from
 * answering. "outdated": another tab upgraded storage, so this one reads and saves nothing more
 * until it reloads.
 */
export type ProjectsSnapshot = { status: "loading" | "blocked" | "outdated" } | OpenProjects;

/** The projects storage holds, from each meta record and the key it is under. A key that is no project id is skipped. */
export function storedProjects(records: ReadonlyArray<{ key: unknown; meta: unknown }>): Array<ProjectEntry> {
  return records.flatMap(({ key, meta }) => {
    const id = projectIdSchema.safeParse(key);
    return id.success ? [{ id: id.data, title: metaTitle(meta) }] : [];
  });
}

/** `title`, or when it is in `taken` (case and accents ignored) the first of "title 2", "title 3"… that is not. */
export function freeTitle(title: string, taken: ReadonlyArray<string>): string {
  const free = (candidate: string) => !taken.some((other) => other.localeCompare(candidate, undefined, { sensitivity: "base" }) === 0);
  let candidate = title;
  for (let n = 2; !free(candidate); n++) { candidate = `${title} ${n}`; }
  return candidate;
}

/** `projects` in list order: by title, with numbers in their order and case and accents ignored, then by id. */
export function listOrder(projects: Array<ProjectEntry>): Array<ProjectEntry> {
  return projects.toSorted((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: "base" }) || a.id.localeCompare(b.id));
}

/** Whether two snapshots show the same: the status, and once open the projects, titles and order, the open one, where Claude works, and the storage. */
function sameSnapshot(a: ProjectsSnapshot, b: ProjectsSnapshot): boolean {
  if (a.status !== "open" || b.status !== "open") { return a.status === b.status; }
  return a.current === b.current && a.storage === b.storage
    && a.projects.length === b.projects.length && a.projects.every((p, i) => p.id === b.projects[i].id && p.title === b.projects[i].title)
    && a.working.size === b.working.size && [...a.working].every((id) => b.working.has(id));
}

/** The list once storage has answered. */
interface Opened {
  status: "open";
  /** Every project, with the title storage gave it or it was made with. A board that is ready names its project instead. */
  listed: Map<ProjectId, string>;
  current: ProjectId;
  storage: "ok" | "unreadable";
  boardStorage: (id: ProjectId) => BoardStorage;
}

/** Where the projects are: as the snapshot says, holding the list once open. */
type Phase = Exclude<ProjectsSnapshot, OpenProjects> | Opened;

export class Projects {
  private snapshot: ProjectsSnapshot = { status: "loading" };
  private listeners = new Set<() => void>();
  private phase: Phase = { status: "loading" };
  /** Each board made so far, and how to stop following it. */
  private readonly boards = new Map<ProjectId, { board: Board; unsubscribe: () => void }>();
  /** The projects this tab removed. A list read from storage before a removal landed still has them, and ids are never used again. */
  private readonly removed = new Set<ProjectId>();
  /** Whether the list is being read again, and whether it is to be read once more after that. */
  private reconciling: "idle" | "running" | "again" = "idle";
  private readonly storage: ProjectsStorage;
  private readonly makeBoard: (storage: BoardStorage) => Board;

  private readonly events: ProjectsEvents = {
    blocked: () => {
      if (this.phase.status !== "loading") { return; }
      this.phase = { status: "blocked" };
      this.publish();
    },
    outdated: () => this.giveUp(),
  };

  /** The project that opens first is `wanted` when it is listed, else the one open last in this browser, else the first in the list. */
  constructor(storage: ProjectsStorage, makeBoard: (storage: BoardStorage) => Board, wanted: string | null) {
    this.storage = storage;
    this.makeBoard = makeBoard;
    storage.open(this.events).then(
      (projects) => {
        if (this.phase.status === "outdated") { return; }
        const last = storage.lastOpen();
        const current = projects.find((p) => p.id === wanted) ?? projects.find((p) => p.id === last) ?? listOrder(projects)[0];
        this.phase = { status: "open", listed: new Map(projects.map((p) => [p.id, p.title])), current: current.id, storage: "ok", boardStorage: (id) => storage.board(id) };
        storage.watch(() => this.reconcile());
        this.publish();
      },
      (error: unknown) => {
        if (this.phase.status === "outdated") { return; }
        // The board fails to load with the same error, so it shows that nothing is saved, and the console keeps the cause.
        const unreadable: BoardStorage = { load: () => Promise.reject(error), write: () => Promise.reject(error) };
        const id = newProjectId();
        this.phase = { status: "open", listed: new Map([[id, DEFAULT_BOARD_TITLE]]), current: id, storage: "unreadable", boardStorage: () => unreadable };
        this.publish();
      },
    );
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): ProjectsSnapshot => this.snapshot;

  /** The board of project `id`, made the first time it is asked for. It lives as long as the page, unless the project is removed. */
  board(id: ProjectId): Board {
    const kept = this.boards.get(id);
    if (kept) { return kept.board; }
    const { listed, boardStorage } = this.opened();
    if (!listed.has(id)) { throw new Error(`project ${id} is not listed`); }
    const board = this.makeBoard(boardStorage(id));
    let saving = board.store.getSnapshot().storage;
    const stops = [
      board.store.subscribe(() => {
        const was = saving;
        saving = board.store.getSnapshot().storage;
        // A save refused because another tab removed the project shows here, even when that tab's message never came.
        if (saving === "failing" && was !== "failing") { this.reconcile(); }
        this.publish();
      }),
      board.runs.subscribe(() => this.publish()),
    ];
    this.boards.set(id, { board, unsubscribe: () => { for (const stop of stops) { stop(); } } });
    return board;
  }

  /** The open project's board. */
  current(): Board {
    return this.board(this.opened().current);
  }

  /** Opens project `id`, and remembers it for the next visit. */
  switchTo(id: ProjectId): void {
    const state = this.opened();
    if (!state.listed.has(id)) { throw new Error(`project ${id} is not listed`); }
    if (state.current === id) { return; }
    state.current = id;
    this.storage.setLastOpen(id);
    this.publish();
  }

  /** A new project with an empty board, which opens once storage has it. */
  create(): Promise<ProjectId> {
    return this.add(emptyBoard(DEFAULT_BOARD_TITLE));
  }

  /**
   * A new project holding `board`, read from a file, which opens once storage has it. Its title is
   * the board's, numbered when a project has it already. Every node and edge gets a new id, so a
   * project with the same nodes, such as the one the file was saved from, keeps its own.
   */
  import(board: StoredBoard): Promise<ProjectId> {
    const title = freeTitle(board.title.trim() || DEFAULT_BOARD_TITLE, this.list().map((p) => p.title));
    return this.add(freshIds({ ...board, title }));
  }

  private async add(board: StoredBoard): Promise<ProjectId> {
    const state = this.opened();
    const id = newProjectId();
    await this.storage.create(id, board);
    state.listed.set(id, board.title);
    this.switchTo(id);
    return id;
  }

  /**
   * Removes project `id` and everything on its board: it leaves the list at once, Claude stops
   * working there, and its board saves nothing more. When it is open, the next project in the list
   * opens. The only project cannot be removed.
   */
  async remove(id: ProjectId): Promise<void> {
    const { listed } = this.opened();
    if (!listed.has(id)) { return; }
    if (listed.size === 1) { throw new Error("the only project cannot be removed"); }
    this.removed.add(id);
    // Its records go only after the last write to them.
    await this.drop([id]);
    try {
      await this.storage.remove(id);
    } catch (error) {
      // oxlint-disable-next-line no-console -- the project is gone from the list either way; the console keeps why its records are still stored
      console.error("[projects] removing the project from storage failed", error);
    }
  }

  /**
   * Reads the list again and follows it, after another tab changed it or a save failed: a project
   * no longer stored leaves the list as a removed one does, a new one is listed, and titles are
   * updated. One read at a time; asked again meanwhile, it reads once more after.
   */
  private reconcile(): void {
    // Given up to an upgrade in another tab: storage cannot be read any more.
    if (this.phase.status !== "open") { return; }
    if (this.reconciling === "idle") {
      this.reconciling = "running";
      void this.readAgain();
    } else {
      this.reconciling = "again";
    }
  }

  private async readAgain(): Promise<void> {
    try {
      await this.follow(await this.storage.open(this.events));
    } catch (error) {
      // oxlint-disable-next-line no-console -- the list stays as it was until the next change; the console keeps why
      console.error("[projects] reading the projects again failed", error);
    }
    if (this.reconciling === "again") {
      this.reconciling = "running";
      await this.readAgain();
    } else {
      this.reconciling = "idle";
    }
  }

  /** Makes the list the `stored` one, less the projects this tab removed. */
  private follow(stored: ReadonlyArray<ProjectEntry>): Promise<void> {
    if (this.phase.status !== "open") { return Promise.resolve(); }
    const kept = stored.filter((p) => !this.removed.has(p.id));
    // Read before this tab's own removals landed, and nothing else is stored yet: a later read settles the list.
    if (kept.length === 0) { return Promise.resolve(); }
    const { listed } = this.phase;
    const gone = [...listed.keys()].filter((id) => !kept.some((p) => p.id === id));
    for (const { id, title } of kept) { listed.set(id, title); }
    return this.drop(gone);
  }

  /**
   * Takes projects `ids` out of the list: Claude stops working there, and their boards save
   * nothing more. When the open one goes, the first in the list opens. Resolves once the last
   * write to their boards is done. Storage is left as it is.
   */
  private async drop(ids: ReadonlyArray<ProjectId>): Promise<void> {
    const state = this.opened();
    const dropped: Array<Board> = [];
    for (const id of ids) {
      state.listed.delete(id);
      const kept = this.boards.get(id);
      if (kept === undefined) { continue; }
      kept.unsubscribe();
      this.boards.delete(id);
      dropped.push(kept.board);
    }
    if (!state.listed.has(state.current)) {
      state.current = this.list()[0].id;
      this.storage.setLastOpen(state.current);
    }
    this.publish();
    await Promise.all(dropped.map(({ runs, store }) => {
      for (const node of runs.getSnapshot().keys()) { runs.stop(node); }
      return store.close();
    }));
  }

  /**
   * Another tab upgrades storage, and waits for this one to let go: Claude stops, each board saves
   * what it has not yet and then nothing more, and the page asks for a reload. The connection
   * closes once this resolves.
   */
  private async giveUp(): Promise<void> {
    const boards = [...this.boards.values()].map(({ board }) => board);
    // The node keeps what Claude did so far, which the flush saves; anything after would be lost with the page.
    for (const { runs } of boards) {
      for (const node of runs.getSnapshot().keys()) { runs.stop(node); }
    }
    await Promise.all(boards.map(async ({ store }) => {
      await store.flush();
      await store.close();
    }));
    this.phase = { status: "outdated" };
    this.publish();
  }

  /** Every project in list order, under the title its board has once that is ready. */
  private list(): Array<ProjectEntry> {
    return listOrder([...this.opened().listed].map(([id, stored]) => {
      const board = this.boards.get(id)?.board.store.getSnapshot();
      return { id, title: board?.ready ? board.doc.title : stored };
    }));
  }

  /** Tells the listeners, when what the list shows has changed. A drag changes the board every frame, and nothing here. */
  private publish(): void {
    const next = this.phase.status === "open" ? this.shown(this.phase) : { status: this.phase.status };
    if (sameSnapshot(this.snapshot, next)) { return; }
    this.snapshot = next;
    for (const listener of this.listeners) { listener(); }
  }

  private shown({ current, storage }: Opened): OpenProjects {
    const working = new Set<ProjectId>();
    for (const [id, { board }] of this.boards) {
      if ([...board.runs.getSnapshot().values()].some((run) => run.state.status === "working")) { working.add(id); }
    }
    return { status: "open", projects: this.list(), current, working, storage };
  }

  private opened(): Opened {
    if (this.phase.status !== "open") { throw new Error(`the projects are ${this.phase.status}`); }
    return this.phase;
  }
}
