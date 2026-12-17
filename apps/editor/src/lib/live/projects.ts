import type { EngineClientApi } from "@laken/engine/runtime/client";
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
  | { status: "loading"; problem: string | null }
  | {
    status: "open";
    projects: ReadonlyArray<ProjectEntry>;
    current: ProjectId;
    working: ReadonlySet<ProjectId>;
    agent: AgentStatus | null;
  };

export interface LiveProjectsOptions {
  client: EngineClientApi;
  wanted: string | null;
  before?: () => Promise<string | null>;
  follows?: () => boolean;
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

  current(): LiveBoard {
    if (this.shown === null) { throw new Error("the projects are loading"); }
    return this.shown.board;
  }

  switchTo(id: ProjectId): void {
    if (!this.list.some((p) => p.id === id)) { throw new Error(`project ${id} is not listed`); }
    if (this.shown?.id === id) { return; }
    this.enter(id);
  }

  async create(): Promise<ProjectId> {
    const { id } = await ask(this.link, { kind: "create" });
    this.enter(id);
    return id;
  }

  async import(file: string): Promise<ProjectId> {
    const { id } = await ask(this.link, { kind: "import", file });
    this.enter(id);
    return id;
  }

  async remove(id: ProjectId): Promise<void> {
    await ask(this.link, { kind: "remove", project: id });
  }

  async file(): Promise<string> {
    const { store } = this.current();
    await store.flush();
    const { page, viewports } = store.getSnapshot();
    const { text } = await ask(this.link, { kind: "file", project: store.project, page, viewports });
    return text;
  }

  async settled(): Promise<void> {
    await this.told;
    await this.current().store.settled();
  }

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
      // oxlint-disable-next-line no-console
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
        // A failed fetch is a TypeError whose message the browser words.
        this.show({ status: "loading", problem: error instanceof Error && !(error instanceof TypeError) ? error.message : "Laken's server cannot be reached." });
        await wait(RETRY_MS[Math.min(failures, RETRY_MS.length - 1)]);
      }
    }
  }

  private enter(id: ProjectId): void {
    const was = this.shown;
    if (was) {
      was.stop();
      void was.board.store.flush().then(() => was.board.store.close());
    }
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
    this.told = this.told.then(() => ask(this.link, { kind: "open", project: id })).then(() => undefined, (error: unknown) => {
      // oxlint-disable-next-line no-console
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
