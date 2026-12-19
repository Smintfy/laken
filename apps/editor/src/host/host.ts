import { z } from "zod";
import { STATIC_CATALOG } from "../lib/agent/models.ts";
import type { ModelCatalog } from "../lib/agent/models.ts";
import type { Board } from "../lib/board/board.ts";
import { DEFAULT_BOARD_TITLE, nodeIdSchema } from "../lib/board/doc.ts";
import { decodeProject, encodeProject } from "../lib/board/project-file.ts";
import { takeWav } from "../lib/board/slots.ts";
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

const KEPT_RESULTS = 256;

export interface HostOptions {
  folders: ProjectFolders;
  makeBoard: (storage: BoardStorage) => Board;
  epoch?: string;
  catalog?: () => Promise<ModelCatalog>;
  exportDir?: string;
}

export interface Host {
  readonly epoch: string;
  fetch(request: Request): Promise<Response>;
  readonly desk: Desk;
  room(id: ProjectId): Promise<Room>;
  projects(): Promise<Array<ProjectEntry>>;
  idle(): Promise<void>;
  close(): Promise<void>;
}

const json = (body: unknown, status = 200) => new Response(toWire(body), { status, headers: { "content-type": "application/json" } });
const refuse = (error: string, status = 400) => json({ error }, status);
const closed = () => new Response(toWire({ error: "Laken's host is restarting." }), { status: 503, headers: { "content-type": "application/json", [CLOSING_HEADER]: "1" } });
const LISTEN = z.object({ method: z.literal("subscriptions/listen") });

function events(signal: AbortSignal, join: (send: Send) => (() => void) | Promise<() => void>): Response {
  const encoder = new TextEncoder();
  let leave: (() => void) | null = null;
  let ended = false;
  let cancelled = false;
  const stop = () => {
    ended = true;
    leave?.();
    leave = null;
  };
  const body = new ReadableStream<Uint8Array>({
    start: async (controller) => {
      const end = () => {
        stop();
        if (!cancelled) { controller.close(); }
      };
      leave = await join((text) => controller.enqueue(encoder.encode(`data: ${text}\n\n`)));
      if (ended || signal.aborted) {
        end();
        return;
      }
      signal.addEventListener("abort", end, { once: true });
    },
    cancel: () => {
      cancelled = true;
      stop();
    },
  });
  return new Response(body, { headers: { "content-type": "text/event-stream", "cache-control": "no-store" } });
}

async function closeLeavingRunsInterrupted(opening: Promise<Room>): Promise<void> {
  const opened = await opening.catch(() => null);
  if (!opened) { return; }
  opened.board.colorCounts.dispose();
  await opened.board.store.flush();
  await opened.board.store.close();
  opened.close();
}

export function createHost({ folders, makeBoard, epoch = crypto.randomUUID(), catalog = async () => STATIC_CATALOG, exportDir }: HostOptions): Host {
  const rooms = new Map<ProjectId, Promise<Room>>();
  const clips = new KeptClips();
  const open = new Map<ProjectId, Room>();
  const streams = new Set<Send>();
  const shut = new AbortController();
  const sessions = new Map<string, { applied: number; results: Map<number, OpResult> }>();
  let stored: Array<ProjectEntry> = [];
  let closing = false;
  let current: ProjectId | null = null;
  const started = (async () => {
    stored = await folders.open();
    const kept = await folders.current();
    current = stored.find((p) => p.id === kept)?.id ?? listOrder(stored)[0].id;
  })();

  function projects(): Array<ProjectEntry> {
    return listOrder(stored.map(({ id, title }) => ({ id, title: open.get(id)?.board.store.getSnapshot().doc.title ?? title })));
  }

  function working(): Array<ProjectId> {
    return [...open].flatMap(([id, opened]) => ([...opened.board.runs.getSnapshot().values()].some((run) => run.state.status === "working") ? [id] : []));
  }

  let busy = 0;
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
    if (streams.size > 0) { tellAll(agentEvent()); }
  }

  function opened(): ProjectId {
    const list = projects();
    return list.find((p) => p.id === current)?.id ?? list[0].id;
  }

  const agents = new Map<Room, { board: AgentBoard; took: Presence | null }>();
  function agentBoard(opened: Room): AgentBoard {
    let agent = agents.get(opened);
    if (agent === undefined) {
      const store = new AgentStore(opened.board.store, { kind: "agent" }, (intent) => opened.follow(intent));
      agent = { board: { store, runs: new AgentRuns(opened.board.runs, store), studios: opened.board.studios, colorCounts: opened.board.colorCounts, client: opened.board.client, sounds: opened.board.sounds }, took: null };
      agents.set(opened, agent);
    }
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

  const removing = new Set<ProjectId>();

  async function reread(): Promise<void> {
    stored = (await folders.open()).filter((p) => !removing.has(p.id));
    relisted();
  }

  function room(id: ProjectId): Promise<Room> {
    const opening = rooms.get(id);
    if (opening === undefined) {
      if (closing) { return Promise.reject(new Error("Laken's host is closing")); }
      const made = (async () => {
        await started;
        if (!stored.some((p) => p.id === id)) { throw new Error(`project ${id} is not listed`); }
        const board = makeBoard(folders.board(id));
        await loaded(board);
        if (!stored.some((p) => p.id === id)) {
          board.colorCounts.dispose();
          await board.store.close();
          throw new Error(`project ${id} is not listed`);
        }
        const opened = new Room(board, clips);
        open.set(id, opened);
        board.store.subscribe(relisted);
        board.runs.subscribe(relisted);
        return opened;
      })();
      rooms.set(id, made);
      made.catch(() => { if (rooms.get(id) === made) { rooms.delete(id); } });
      return made;
    }
    return opening;
  }

  async function present(id: ProjectId): Promise<Room | null> {
    const opened = await room(id).catch(() => null);
    return opened !== null && open.get(id) === opened ? opened : null;
  }

  async function presentBeforeClose(id: ProjectId): Promise<Room | null | "closing"> {
    const opened = await present(id);
    return closing ? "closing" : opened;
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
    const opened = await presentBeforeClose(project);
    if (opened === "closing") { return closed(); }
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
            opened.board.colorCounts.dispose();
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
      case "colors": {
        const opened = await present(asked.project);
        if (opened === null) { return refuse(`project ${asked.project} is gone`, 404); }
        return json({ counts: await opened.board.colorCounts.of(asked.nodes) } satisfies AskAnswers["colors"]);
      }
      case "sound": {
        const opened = await present(asked.project);
        if (opened === null) { return refuse(`project ${asked.project} is gone`, 404); }
        const wav = takeWav(opened.board.store.getSnapshot().doc, asked.take);
        if (wav === null) { return refuse(`no sound on the board or in Assets is take ${asked.take}`, 404); }
        return json({ take: asked.take, wav } satisfies AskAnswers["sound"]);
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
      // TypeScript's DOM types lack a transformer's cancel.
      const counted = { flush: end, cancel: end };
      return new Response(response.body.pipeThrough(new TransformStream(counted)), response);
    },

    idle,

    async close(): Promise<void> {
      closing = true;
      await Promise.all([...rooms.values()].map(closeLeavingRunsInterrupted));
      shut.abort();
    },
  };
}
