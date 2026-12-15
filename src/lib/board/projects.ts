// The projects kept in this browser, each with a board of its own, and the one that is open. A
// board opened in the page lives as long as the page, with its runs and its undo history, so Claude
// keeps working in a project the user switched away from. storage-idb.ts keeps them.
import { z } from "zod";
import type { Board } from "./board.ts";
import { DEFAULT_BOARD_TITLE } from "./doc.ts";
import { metaTitle } from "./storage.ts";
import type { BoardStorage } from "./storage.ts";

export const projectIdSchema = z.string().min(1).brand<"ProjectId">();
export type ProjectId = z.infer<typeof projectIdSchema>;

export const toProjectId = (id: string): ProjectId => projectIdSchema.parse(id);
export const newProjectId = (): ProjectId => toProjectId(crypto.randomUUID());

export interface ProjectEntry {
  id: ProjectId;
  title: string;
}

export interface ProjectsStorage {
  /** Every project, at least one: when there is none, the first is made, from the single-file studio's document when one is kept (legacyBoard). */
  open(): Promise<Array<ProjectEntry>>;
  /** A new project with an empty board. */
  create(entry: ProjectEntry): Promise<void>;
  /** The project and everything on its board, all or nothing. */
  remove(id: ProjectId): Promise<void>;
  board(id: ProjectId): BoardStorage;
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

export type ProjectsSnapshot = { status: "loading" } | OpenProjects;

/** The projects storage holds, from each meta record and the key it is under. A key that is no project id is skipped. */
export function storedProjects(records: ReadonlyArray<{ key: unknown; meta: unknown }>): Array<ProjectEntry> {
  return records.flatMap(({ key, meta }) => {
    const id = projectIdSchema.safeParse(key);
    return id.success ? [{ id: id.data, title: metaTitle(meta) }] : [];
  });
}

/** `projects` in list order: by title, with numbers in their order and case and accents ignored, then by id. */
function listOrder(projects: Array<ProjectEntry>): Array<ProjectEntry> {
  return projects.toSorted((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: "base" }) || a.id.localeCompare(b.id));
}

/** Whether two snapshots show the same: projects, titles and order, the open one, where Claude works, and the storage. */
function sameProjects(a: OpenProjects, b: OpenProjects): boolean {
  return a.current === b.current && a.storage === b.storage
    && a.projects.length === b.projects.length && a.projects.every((p, i) => p.id === b.projects[i].id && p.title === b.projects[i].title)
    && a.working.size === b.working.size && [...a.working].every((id) => b.working.has(id));
}

/** The list once storage has answered. */
interface Opened {
  /** Every project, with the title storage gave it or it was made with. A board that is ready names its project instead. */
  listed: Map<ProjectId, string>;
  current: ProjectId;
  storage: "ok" | "unreadable";
  boardStorage: (id: ProjectId) => BoardStorage;
}

export class Projects {
  private snapshot: ProjectsSnapshot = { status: "loading" };
  private listeners = new Set<() => void>();
  private state: Opened | null = null;
  /** Each board made so far, and how to stop following it. */
  private readonly boards = new Map<ProjectId, { board: Board; unsubscribe: () => void }>();
  private readonly storage: ProjectsStorage;
  private readonly makeBoard: (storage: BoardStorage) => Board;

  constructor(storage: ProjectsStorage, makeBoard: (storage: BoardStorage) => Board) {
    this.storage = storage;
    this.makeBoard = makeBoard;
    storage.open().then(
      (projects) => {
        const last = storage.lastOpen();
        const current = projects.find((p) => p.id === last) ?? listOrder(projects)[0];
        this.state = { listed: new Map(projects.map((p) => [p.id, p.title])), current: current.id, storage: "ok", boardStorage: (id) => storage.board(id) };
        this.publish();
      },
      (error: unknown) => {
        // The board fails to load with the same error, so it shows that nothing is saved, and the console keeps the cause.
        const unreadable: BoardStorage = { load: () => Promise.reject(error), write: () => Promise.reject(error) };
        const id = newProjectId();
        this.state = { listed: new Map([[id, DEFAULT_BOARD_TITLE]]), current: id, storage: "unreadable", boardStorage: () => unreadable };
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
    const stops = [board.store.subscribe(() => this.publish()), board.runs.subscribe(() => this.publish())];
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
  async create(): Promise<ProjectId> {
    const state = this.opened();
    const id = newProjectId();
    await this.storage.create({ id, title: DEFAULT_BOARD_TITLE });
    state.listed.set(id, DEFAULT_BOARD_TITLE);
    this.switchTo(id);
    return id;
  }

  /**
   * Removes project `id` and everything on its board: it leaves the list at once, Claude stops
   * working there, and its board saves nothing more. When it is open, the next project in the list
   * opens. The only project cannot be removed.
   */
  async remove(id: ProjectId): Promise<void> {
    const state = this.opened();
    if (!state.listed.has(id)) { return; }
    if (state.listed.size === 1) { throw new Error("the only project cannot be removed"); }
    if (state.current === id) {
      const [next] = this.list().filter((p) => p.id !== id);
      this.switchTo(next.id);
    }
    const kept = this.boards.get(id);
    kept?.unsubscribe();
    this.boards.delete(id);
    state.listed.delete(id);
    this.publish();
    if (kept) {
      const { runs, store } = kept.board;
      for (const node of runs.getSnapshot().keys()) { runs.stop(node); }
      // Its records go only after the last write to them.
      await store.close();
    }
    try {
      await this.storage.remove(id);
    } catch (error) {
      // oxlint-disable-next-line no-console -- the project is gone from the list either way; the console keeps why its records are still stored
      console.error("[projects] removing the project from storage failed", error);
    }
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
    if (this.state === null) { return; }
    const working = new Set<ProjectId>();
    for (const [id, { board }] of this.boards) {
      if ([...board.runs.getSnapshot().values()].some((run) => run.state.status === "working")) { working.add(id); }
    }
    const next: OpenProjects = { status: "open", projects: this.list(), current: this.state.current, working, storage: this.state.storage };
    if (this.snapshot.status === "open" && sameProjects(this.snapshot, next)) { return; }
    this.snapshot = next;
    for (const listener of this.listeners) { listener(); }
  }

  private opened(): Opened {
    if (this.state === null) { throw new Error("the projects are still loading"); }
    return this.state;
  }
}
