// The projects as a tab sees them: the host's list, and the one this tab shows, with its board. A
// tab opens the project its address names, else the one the agent works in, and tells the host
// when it opens another. It follows the agent to a project the agent opens, and leaves a project
// that is removed. Runs belong to the host, so a tab holds the board of one project only.
import type { EngineClientApi } from "../engine/runtime/client.ts";
import type { ProjectEntry, ProjectId } from "../board/projects.ts";
import { LiveRuns, LiveStore, ask } from "./client.ts";
import type { KeptLook, Link, ListEvent } from "./client.ts";
import { RETRY_MS, wait } from "./sse.ts";
import type { AgentStatus } from "./wire.ts";
import { TabStudios } from "./studios.ts";

export interface LiveBoard {
  store: LiveStore;
  runs: LiveRuns;
  studios: TabStudios;
  client: EngineClientApi;
}

export type LiveProjectsSnapshot =
  /** `problem` says why the host has not answered yet, while the tab keeps asking. */
  | { status: "loading"; problem: string | null }
  | {
    status: "open";
    /** In the order the menu lists them. */
    projects: ReadonlyArray<ProjectEntry>;
    current: ProjectId;
    /** The projects where a model is at work. */
    working: ReadonlySet<ProjectId>;
    /** The outside agent that steers Laken over MCP, null until one has called. */
    agent: AgentStatus | null;
  };

export interface LiveProjectsOptions {
  client: EngineClientApi;
  /** The project the address names, opened when it is listed. */
  wanted: string | null;
  /** Done once before the list is read, such as moving this browser's projects to the host. It may name a project to open when the address names none. */
  before?: () => Promise<string | null>;
  /** Whether this tab follows the agent into a project it opens. */
  follows?: () => boolean;
  /** Where this browser last looked at each project: the page it had open and its view of each page, which only it keeps. */
  looks?: { load(id: ProjectId): KeptLook; save(id: ProjectId, look: KeptLook): void };
}

function same(a: LiveProjectsSnapshot, b: LiveProjectsSnapshot): boolean {
  if (a.status === "loading" && b.status === "loading") { return a.problem === b.problem; }
  if (a.status !== "open" || b.status !== "open") { return false; }
  return a.current === b.current
    && a.projects.length === b.projects.length && a.projects.every((p, i) => p.id === b.projects[i].id && p.title === b.projects[i].title)
    && a.working.size === b.working.size && [...a.working].every((id) => b.working.has(id))
    && sameAgent(a.agent, b.agent);
}

function sameAgent(a: AgentStatus | null, b: AgentStatus | null): boolean {
  if (a === null || b === null) { return a === b; }
  return a.project === b.project && a.agents.length === b.agents.length && a.agents.every((one, i) => {
    const other = b.agents[i];
    return one.name === other.name && one.seen === other.seen
      && one.working.length === other.working.length && one.working.every((tool, j) => tool === other.working[j]);
  });
}

export class LiveProjects {
  private readonly link: Link;
  private readonly options: LiveProjectsOptions;
  private snapshot: LiveProjectsSnapshot = { status: "loading", problem: null };
  private readonly listeners = new Set<() => void>();
  private shown: { board: LiveBoard; id: ProjectId; stop: () => void } | null = null;
  private list: ReadonlyArray<ProjectEntry> = [];
  private working: ReadonlyArray<ProjectId> = [];
  private agent: AgentStatus | null = null;
  /** The host has heard which project this tab opened last. */
  private told: Promise<void> = Promise.resolve();
  private closed = false;
  private visible = true;

  constructor(link: Link, options: LiveProjectsOptions) {
    this.link = link;
    this.options = options;
    void this.start();
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): LiveProjectsSnapshot => this.snapshot;

  /** The open project's board. Throws while the projects load. */
  current(): LiveBoard {
    if (this.shown === null) { throw new Error("the projects are loading"); }
    return this.shown.board;
  }

  /** Opens project `id`, and tells the host, so the agent and a new tab open it too. */
  switchTo(id: ProjectId): void {
    if (!this.list.some((p) => p.id === id)) { throw new Error(`project ${id} is not listed`); }
    if (this.shown?.id === id) { return; }
    this.enter(id);
  }

  /** A new project with an empty board, opened once the host has it. */
  async create(): Promise<ProjectId> {
    const { id } = await ask(this.link, { kind: "create" });
    this.enter(id);
    return id;
  }

  /** A new project from project file `file`, opened once the host has it. Throws with why the file was refused. */
  async import(file: string): Promise<ProjectId> {
    const { id } = await ask(this.link, { kind: "import", file });
    this.enter(id);
    return id;
  }

  /** Removes project `id`. A tab that shows it opens another. The only project cannot be removed. */
  async remove(id: ProjectId): Promise<void> {
    await ask(this.link, { kind: "remove", project: id });
  }

  /** The project file of the open project, as the host keeps it, with the page this tab has open and its view of each page. */
  async file(): Promise<string> {
    const { store } = this.current();
    await store.flush();
    const { page, viewports } = store.getSnapshot();
    const { text } = await ask(this.link, { kind: "file", project: store.project, page, viewports });
    return text;
  }

  /** Resolves once the host has heard which project this tab opened, and has answered its ops. */
  async settled(): Promise<void> {
    await this.told;
    await this.current().store.settled();
  }

  /** Whether the tab shows. A hidden tab holds no stream to the host, and catches up once it shows again. */
  setVisible(visible: boolean): void {
    this.visible = visible;
    this.shown?.board.store.setVisible(visible);
  }

  close(): void {
    this.closed = true;
    void this.shown?.board.store.close();
    this.shown?.stop();
  }

  private async start(): Promise<void> {
    const named = await this.options.before?.().catch((error: unknown) => {
      // oxlint-disable-next-line no-console -- the projects load all the same; the console keeps why the step before failed
      console.error("[projects] the step before loading failed", error);
      return null;
    });
    const wanted = this.options.wanted ?? named;
    for (let failures = 0; !this.closed; failures++) {
      try {
        const { projects, current, working } = await ask(this.link, { kind: "projects" });
        if (this.closed) { return; }
        this.list = projects;
        this.working = working;
        this.enter(projects.find((p) => p.id === wanted)?.id ?? current);
        return;
      } catch (error) {
        // A failed fetch is a TypeError whose message the browser words; the Next server's own answers say what is wrong.
        this.show({ status: "loading", problem: error instanceof Error && !(error instanceof TypeError) ? error.message : "Laken's server cannot be reached." });
        await wait(RETRY_MS[Math.min(failures, RETRY_MS.length - 1)]);
      }
    }
  }

  private enter(id: ProjectId): void {
    const was = this.shown;
    if (was) {
      was.stop();
      // What the tab sent last still reaches the host before its stream closes.
      void was.board.store.flush().then(() => was.board.store.close());
    }
    // A session per store: the host counts each session's ops from one.
    const { looks } = this.options;
    const store: LiveStore = new LiveStore(this.link, crypto.randomUUID(), id, { heard: (event) => this.heard(store, event), visible: this.visible, kept: looks?.load(id) });
    const board: LiveBoard = { store, runs: new LiveRuns(store), studios: new TabStudios(store, this.options.client), client: this.options.client };
    let kept = store.getSnapshot();
    const stop = store.subscribe(() => {
      const now = store.getSnapshot();
      if (now.ready && (now.page !== kept.page || now.viewports !== kept.viewports)) { looks?.save(id, { page: now.page, viewports: now.viewports }); }
      kept = now;
      this.left(store);
    });
    this.shown = { board, id, stop };
    // In order: a quick second switch must not reach the host before the first.
    this.told = this.told.then(() => ask(this.link, { kind: "open", project: id })).then(() => undefined, (error: unknown) => {
      // oxlint-disable-next-line no-console -- the tab shows the project all the same; the agent stays where it was
      console.error("[projects] the host did not hear which project opened", error);
    });
    this.publish();
  }

  private heard(store: LiveStore, event: ListEvent): void {
    if (this.shown?.board.store !== store) { return; }
    if (event.type === "projects") {
      this.list = event.projects;
      this.working = event.working;
      this.publish();
    } else if (event.type === "agent") {
      this.agent = event.agent;
      this.publish();
    } else if (event.project !== store.project && this.list.some((p) => p.id === event.project) && (this.options.follows?.() ?? true)) {
      this.enter(event.project);
    }
  }

  /** A project removed while the tab shows it: the tab opens another. */
  private left(store: LiveStore): void {
    if (this.shown?.board.store !== store || !store.getSnapshot().gone) { return; }
    const next = this.list.find((p) => p.id !== store.project);
    if (next) { this.enter(next.id); }
  }

  private publish(): void {
    if (this.shown === null) { return; }
    this.show({ status: "open", projects: this.list, current: this.shown.id, working: new Set(this.working), agent: this.agent });
  }

  private show(next: LiveProjectsSnapshot): void {
    if (same(this.snapshot, next)) { return; }
    this.snapshot = next;
    for (const listener of this.listeners) { listener(); }
  }
}
