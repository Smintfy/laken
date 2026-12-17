// The Laken host: the one process that holds the projects, their boards and the runs on them.
// Tabs reach it with web requests: a stream of events per tab, ops a tab sends in order, and
// asks that answer at once. The same handler serves a TCP port and, in tests, a call in process.
import { z } from "zod";
import { STATIC_CATALOG } from "../lib/agent/models.ts";
import type { ModelCatalog } from "../lib/agent/models.ts";
import type { Board } from "../lib/board/board.ts";
import { DEFAULT_BOARD_TITLE, nodeIdSchema } from "../lib/board/doc.ts";
import { decodeProject, encodeProject } from "../lib/board/project-file.ts";
import { freeTitle, listOrder, newProjectId, projectIdSchema } from "../lib/board/projects.ts";
import type { ProjectEntry, ProjectId } from "../lib/board/projects.ts";
import { emptyBoard, freshIds, storedBoard } from "../lib/board/storage.ts";
import type { BoardStorage } from "../lib/board/storage.ts";
import type { Asker } from "../lib/board/store.ts";
import { AgentRuns, AgentStore } from "../lib/board/agent-board.ts";
import type { AgentBoard } from "../lib/board/agent-board.ts";
import { WIRE, askSchema, opsBodySchema, toWire } from "../lib/live/wire.ts";
import type { AskAnswers, LiveEvent, OpResult, OpsAnswer, Presence } from "../lib/live/wire.ts";
import { steerMcpHandler } from "../lib/steer/mcp.ts";
import type { Desk } from "../lib/steer/steer.ts";
import { CLOSING_HEADER } from "../lib/host/protocol.ts";
import type { ProjectFolders } from "./projects.ts";
import { AgentCalls } from "./agent-calls.ts";
import { destination, exportSlots } from "./export.ts";
import { KeptClips, Room, loaded } from "./room.ts";
import type { Send } from "./room.ts";

/** How many command results the host keeps per tab, for a tab that sends its ops again after losing an answer. */
const KEPT_RESULTS = 256;

export interface HostOptions {
  folders: ProjectFolders;
  makeBoard: (storage: BoardStorage) => Board;
  /** Names this run of the host, so a tab can tell it restarted. */
  epoch?: string;
  /** The efforts each model offers. */
  catalog?: () => Promise<ModelCatalog>;
  /** LAKEN_EXPORT_DIR: the folder export writes into, absolute. Unset, export refuses. */
  exportDir?: string;
}

export interface Host {
  readonly epoch: string;
  fetch(request: Request): Promise<Response>;
  /** What an outside agent works on: the open project, on the host's own boards. */
  readonly desk: Desk;
  /** The open room of project `id`, opened when no one has asked for it yet. */
  room(id: ProjectId): Promise<Room>;
  projects(): Promise<Array<ProjectEntry>>;
  /** Resolves once no run works and no request is being answered, streams aside. */
  idle(): Promise<void>;
  /**
   * Refuses every request from now on, saves every board, keeps none from then on, and closes the
   * streams. A run cut off here reads as interrupted.
   */
  close(): Promise<void>;
}

const json = (body: unknown, status = 200) => new Response(toWire(body), { status, headers: { "content-type": "application/json" } });
const refuse = (error: string, status = 400) => json({ error }, status);
/** The answer of a host that is closing: the request did nothing, so the Next server sends it to the next host. */
const closed = () => new Response(toWire({ error: "Laken's host is restarting." }), { status: 503, headers: { "content-type": "application/json", [CLOSING_HEADER]: "1" } });
/** An MCP stream that stays open for notifications, which a reload does not wait for. */
const LISTEN = z.object({ method: z.literal("subscriptions/listen") });

/**
 * An event stream that `join` sends into until the request is aborted or the reader cancels,
 * either of which may come before `join` is done.
 */
function events(signal: AbortSignal, join: (send: Send) => (() => void) | Promise<() => void>): Response {
  const encoder = new TextEncoder();
  let leave: (() => void) | null = null;
  let ended = false;
  const stop = () => {
    ended = true;
    leave?.();
    leave = null;
  };
  const body = new ReadableStream<Uint8Array>({
    start: async (controller) => {
      const end = () => {
        stop();
        try { controller.close(); } catch { /* cancelled */ }
      };
      leave = await join((text) => controller.enqueue(encoder.encode(`data: ${text}\n\n`)));
      if (ended || signal.aborted) {
        end();
        return;
      }
      signal.addEventListener("abort", end, { once: true });
    },
    cancel: stop,
  });
  return new Response(body, { headers: { "content-type": "text/event-stream", "cache-control": "no-store" } });
}

export function createHost({ folders, makeBoard, epoch = crypto.randomUUID(), catalog = async () => STATIC_CATALOG, exportDir }: HostOptions): Host {
  const rooms = new Map<ProjectId, Promise<Room>>();
  const clips = new KeptClips();
  /** The rooms opened so far. */
  const open = new Map<ProjectId, Room>();
  /** Every open stream, to tell them when the list of projects changes. */
  const streams = new Set<Send>();
  /** Aborted once the host has closed, ending every stream: a tab's reconnect reaches the next host. */
  const shut = new AbortController();
  /** Per tab: the last op it sent that the host carried out, and the results of its last commands. */
  const sessions = new Map<string, { applied: number; results: Map<number, OpResult> }>();
  /** The projects as the folders were last read. */
  let stored: Array<ProjectEntry> = [];
  let closing = false;
  /** The project an outside agent works in and a new tab opens; it may be gone since. */
  let current: ProjectId | null = null;
  const started = (async () => {
    stored = await folders.open();
    // Pinned at start: a project made later that sorts first does not take the agent elsewhere.
    const kept = await folders.current();
    current = stored.find((p) => p.id === kept)?.id ?? listOrder(stored)[0].id;
  })();

  /** Every project in list order, under the title its board has when it is open. */
  function projects(): Array<ProjectEntry> {
    return listOrder(stored.map(({ id, title }) => ({ id, title: open.get(id)?.board.store.getSnapshot().doc.title ?? title })));
  }

  function working(): Array<ProjectId> {
    return [...open].flatMap(([id, opened]) => ([...opened.board.runs.getSnapshot().values()].some((run) => run.state.status === "working") ? [id] : []));
  }

  /** Requests being answered, streams aside. */
  let busy = 0;
  /** Who waits for no run to work and no request to be in flight. */
  const quiet = new Set<() => void>();
  const still = () => busy === 0 && working().length === 0;
  function idle(): Promise<void> {
    if (still()) { return Promise.resolve(); }
    const { promise, resolve } = Promise.withResolvers<void>();
    quiet.add(resolve);
    return promise;
  }
  function settle(): void {
    if (!still()) { return; }
    for (const resolve of quiet) { resolve(); }
    quiet.clear();
  }
  /** Counts a request until the returned function is called, once. */
  function begin(): () => void {
    busy++;
    let ended = false;
    return () => {
      if (ended) { return; }
      ended = true;
      busy--;
      settle();
    };
  }

  /** What the list shows, to compare before telling every tab. */
  let shown = "";
  function relisted(): void {
    settle();
    const now = working();
    const event: LiveEvent = { type: "projects", projects: projects(), working: now };
    const text = toWire(event);
    if (text === shown) { return; }
    shown = text;
    for (const send of streams) { send(text); }
  }

  function tellAll(event: LiveEvent): void {
    const text = toWire(event);
    for (const send of streams) { send(text); }
  }

  const agent = new AgentCalls(toldAgent);
  function agentEvent(): LiveEvent {
    const status = agent.status();
    return { type: "agent", agent: status === null ? null : { ...status, project: opened() } };
  }
  function toldAgent(): void {
    // A stream joins only once the projects are read, and the event names one of them.
    if (streams.size > 0) { tellAll(agentEvent()); }
  }

  /** The open project: the one kept when it is listed, else the first. */
  function opened(): ProjectId {
    const list = projects();
    return list.find((p) => p.id === current)?.id ?? list[0].id;
  }

  /** Each room's board as the agent sees it, and the tab's look it last took. */
  const agents = new Map<Room, { board: AgentBoard; took: Presence | null }>();
  function agentBoard(opened: Room): AgentBoard {
    let agent = agents.get(opened);
    if (agent === undefined) {
      const store = new AgentStore(opened.board.store, { kind: "agent" }, (intent) => opened.follow(intent));
      agent = { board: { store, runs: new AgentRuns(opened.board.runs, store), studios: opened.board.studios, client: opened.board.client }, took: null };
      agents.set(opened, agent);
    }
    // The agent sees what the user looks at, and its own moves from there.
    const look = opened.presence();
    if (look !== null && look !== agent.took) {
      agent.took = look;
      agent.board.store.adopt(look);
    }
    return agent.board;
  }

  const desk: Desk = {
    board: async () => {
      await started;
      return agentBoard(await room(opened()));
    },
    projects: () => (stored.length === 0 ? null : { list: projects(), current: opened(), working: new Set(working()) }),
    open: async (id) => {
      await started;
      current = id;
      await folders.setCurrent(id);
      tellAll({ type: "open", project: id });
      toldAgent();
    },
    catalog,
  };
  const mcp = steerMcpHandler(desk, { exportDir });

  /** Projects being removed: unlisted until their folder is gone, whatever else reads the folders meanwhile. */
  const removing = new Set<ProjectId>();

  async function reread(): Promise<void> {
    stored = (await folders.open()).filter((p) => !removing.has(p.id));
    relisted();
  }

  function room(id: ProjectId): Promise<Room> {
    const opening = rooms.get(id);
    if (opening === undefined) {
      // close() saves the rooms open when it starts; none opens after.
      if (closing) { return Promise.reject(new Error("Laken's host is closing")); }
      const made = (async () => {
        await started;
        if (!stored.some((p) => p.id === id)) { throw new Error(`project ${id} is not listed`); }
        const board = makeBoard(folders.board(id));
        await loaded(board);
        if (!stored.some((p) => p.id === id)) {
          // Removed while it loaded.
          await board.store.close();
          throw new Error(`project ${id} is not listed`);
        }
        const opened = new Room(board, clips);
        open.set(id, opened);
        // A new title, or a run that starts or ends, changes the list.
        board.store.subscribe(relisted);
        board.runs.subscribe(relisted);
        return opened;
      })();
      rooms.set(id, made);
      // Only this opening: a later one for the same project may stand in its place by now.
      made.catch(() => { if (rooms.get(id) === made) { rooms.delete(id); } });
      return made;
    }
    return opening;
  }

  /** The room of project `id` while it is open, else null: a project removed meanwhile is gone. */
  async function present(id: ProjectId): Promise<Room | null> {
    const opened = await room(id).catch(() => null);
    return opened !== null && open.get(id) === opened ? opened : null;
  }

  async function stream(url: URL, signal: AbortSignal): Promise<Response> {
    const project = projectIdSchema.nullable().catch(null).parse(url.searchParams.get("project"));
    const since = url.searchParams.get("epoch") === epoch ? z.coerce.number().int().nullable().catch(null).parse(url.searchParams.get("since")) : null;
    const turn = nodeIdSchema.nullable().catch(null).parse(url.searchParams.get("turn"));
    const opened = project === null ? null : await present(project);
    if (closing) { return closed(); }
    return events(signal, async (send) => {
      send(toWire({ type: "hello", wire: WIRE, epoch } satisfies LiveEvent));
      await started;
      send(toWire({ type: "projects", projects: projects(), working: working() } satisfies LiveEvent));
      if (project !== null && opened === null) { send(toWire({ type: "gone" } satisfies LiveEvent)); }
      send(toWire(agentEvent()));
      const leave = opened?.join(since, send);
      // The turn of the node whose history the tab shows, after the board it belongs to.
      const unwatch = turn === null ? undefined : opened?.watch(turn, send);
      streams.add(send);
      return () => {
        leave?.();
        unwatch?.();
        streams.delete(send);
      };
    });
  }

  async function ops(request: Request): Promise<Response> {
    const parsed = opsBodySchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) { return refuse("ops that do not fit"); }
    const { session, project, presence, ops: sent } = parsed.data;
    if (parsed.data.epoch !== epoch) { return json({ epoch } satisfies OpsAnswer, 409); }
    const opened = await present(project);
    // Past this point the ops are on the board before close() saves it; refused, they are sent again to the next host.
    if (closing) { return closed(); }
    if (opened === null) { return refuse(`project ${project} is gone`, 404); }
    const kept = sessions.get(session) ?? { applied: 0, results: new Map<number, OpResult>() };
    sessions.set(session, kept);
    opened.see(presence);
    const fresh = sent.filter((op) => op.seq > kept.applied);
    const kinds = new Map(fresh.map((op) => [op.seq, op.kind]));
    const asker: Asker = { by: { kind: "tab", session }, ...presence };
    const rev = (results: ReturnType<Room["apply"]>) => results.map((r): OpResult => (r.ok ? { ...r, rev: opened.revision() } : r));
    for (const result of rev(opened.apply(fresh, asker))) {
      if (kinds.get(result.seq) === "set") { continue; }
      kept.results.set(result.seq, result);
      if (kept.results.size > KEPT_RESULTS) { kept.results.delete(kept.results.keys().next().value ?? 0); }
    }
    kept.applied = Math.max(kept.applied, ...sent.map((op) => op.seq));
    const results = sent.flatMap((op) => kept.results.get(op.seq) ?? []);
    return json({ applied: kept.applied, rev: opened.revision(), results } satisfies OpsAnswer);
  }

  async function answer(request: Request, url: URL): Promise<Response> {
    try {
      await started;
      if (request.method === "GET" && url.pathname === "/stream") { return await stream(url, AbortSignal.any([request.signal, shut.signal])); }
      if (request.method === "POST" && url.pathname === "/ops") { return await ops(request); }
      if (request.method === "POST" && url.pathname === "/ask") { return await ask(request); }
      if (url.pathname === "/mcp") { return await mcp.fetch(request); }
      return refuse("not found", 404);
    } catch (error) {
      return refuse(error instanceof Error ? error.message : String(error), 500);
    }
  }

  async function ask(request: Request): Promise<Response> {
    const parsed = askSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) { return refuse("an ask that does not fit"); }
    const asked = parsed.data;
    switch (asked.kind) {
      case "create": {
        const id = newProjectId();
        await folders.create(id, emptyBoard(DEFAULT_BOARD_TITLE));
        await reread();
        return json({ id } satisfies AskAnswers["create"]);
      }
      case "import": {
        const read = decodeProject(asked.file);
        if (!read.ok) { return refuse(read.error); }
        const id = newProjectId();
        const title = freeTitle(read.board.title.trim() || DEFAULT_BOARD_TITLE, projects().map((p) => p.title));
        await folders.create(id, freshIds({ ...read.board, title }));
        await reread();
        return json({ id } satisfies AskAnswers["import"]);
      }
      case "adopt": {
        const adopted = await folders.adopt(asked.id, asked.file);
        if (adopted.kind === "adopted") { await reread(); }
        return json(adopted satisfies AskAnswers["adopt"]);
      }
      case "remove": {
        if (projects().length === 1) { return refuse("the only project cannot be removed"); }
        // Unlisted at once, so no request opens it again while it goes.
        removing.add(asked.project);
        stored = stored.filter((p) => p.id !== asked.project);
        const opening = rooms.get(asked.project);
        rooms.delete(asked.project);
        open.delete(asked.project);
        try {
          const opened = await opening?.catch(() => null);
          if (opened) {
            agents.delete(opened);
            for (const node of opened.board.runs.getSnapshot().keys()) { opened.board.runs.stop(node); }
            await opened.board.store.close();
            opened.tell({ type: "gone" });
            opened.close();
          }
          await folders.remove(asked.project);
        } finally {
          removing.delete(asked.project);
          await reread();
        }
        return json({ removed: asked.project } satisfies AskAnswers["remove"]);
      }
      case "projects":
        return json({ projects: projects(), current: opened(), working: working() } satisfies AskAnswers["projects"]);
      case "open": {
        if (!stored.some((p) => p.id === asked.project)) { return refuse(`project ${asked.project} is gone`, 404); }
        current = asked.project;
        await folders.setCurrent(asked.project);
        return json({ opened: asked.project } satisfies AskAnswers["open"]);
      }
      case "destination":
        return json((await destination(exportDir)) satisfies AskAnswers["destination"]);
      case "export": {
        const opened = await present(asked.project);
        if (opened === null) { return refuse(`project ${asked.project} is gone`, 404); }
        return json((await exportSlots(opened.board, asked.names, exportDir)) satisfies AskAnswers["export"]);
      }
      case "file": {
        const opened = await present(asked.project);
        if (opened === null) { return refuse(`project ${asked.project} is gone`, 404); }
        const { doc } = opened.board.store.getSnapshot();
        const page = doc.pages.find((p) => p.id === asked.page)?.id ?? doc.pages[0].id;
        return json({ text: encodeProject(storedBoard({ doc, viewports: asked.viewports, page })) } satisfies AskAnswers["file"]);
      }
    }
  }

  return {
    epoch,
    desk,
    room,
    projects: async () => {
      await started;
      return projects();
    },

    async fetch(request: Request): Promise<Response> {
      if (closing) { return closed(); }
      const url = new URL(request.url);
      if (request.method === "GET" && url.pathname === "/stream") { return await answer(request, url); }
      const begun = begin();
      if (url.pathname !== "/mcp") {
        const response = await answer(request, url);
        begun();
        return response;
      }
      const sent: unknown = await request.clone().json().catch(() => null);
      const called = agent.heard(sent, request.headers.get("user-agent"));
      const end = () => {
        begun();
        called();
      };
      const response = await answer(request, url);
      if (response.body === null || LISTEN.safeParse(sent).success) {
        end();
        return response;
      }
      // An MCP answer streams while its tool works: counted until it ends. (TypeScript's DOM types lack a transformer's cancel.)
      const counted = { flush: end, cancel: end };
      return new Response(response.body.pipeThrough(new TransformStream(counted)), response);
    },

    idle,

    async close(): Promise<void> {
      closing = true;
      await Promise.all([...rooms.values()].map(async (opening) => {
        const opened = await opening.catch(() => null);
        if (!opened) { return; }
        // A run is not stopped: its record still says the model works, so it reads as interrupted when the host starts again.
        await opened.board.store.flush();
        await opened.board.store.close();
        opened.close();
      }));
      shut.abort();
    },
  };
}
