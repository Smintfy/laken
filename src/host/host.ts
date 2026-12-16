// The Laken host: the one process that holds the projects, their boards and the runs on them.
// Tabs reach it with web requests: a stream of events per tab, ops a tab sends in order, and
// asks that answer at once. The same handler serves a TCP port and, in tests, a call in process.
import { z } from "zod";
import type { Board } from "../lib/board/board.ts";
import { clipOf, encodeClip } from "../lib/board/clip.ts";
import { DEFAULT_BOARD_TITLE, nodeIdSchema } from "../lib/board/doc.ts";
import { decodeProject } from "../lib/board/project-file.ts";
import { freeTitle, listOrder, newProjectId, projectIdSchema } from "../lib/board/projects.ts";
import type { ProjectEntry, ProjectId } from "../lib/board/projects.ts";
import { emptyBoard, freshIds } from "../lib/board/storage.ts";
import type { BoardStorage } from "../lib/board/storage.ts";
import type { Asker } from "../lib/board/store.ts";
import { WIRE, opsBodySchema, toWire } from "../lib/live/wire.ts";
import type { LiveEvent, OpResult, OpsAnswer } from "../lib/live/wire.ts";
import type { ProjectFolders } from "./projects.ts";
import { Room, loaded } from "./room.ts";
import type { Send } from "./room.ts";

/** How many command results the host keeps per tab, for a tab that sends its ops again after losing an answer. */
const KEPT_RESULTS = 256;

export const askSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("clip"), project: projectIdSchema, ids: z.array(nodeIdSchema) }),
  z.object({ kind: z.literal("create") }),
  z.object({ kind: z.literal("import"), file: z.string() }),
  z.object({ kind: z.literal("adopt"), id: projectIdSchema, file: z.string() }),
  z.object({ kind: z.literal("remove"), project: projectIdSchema }),
]);
export type Ask = z.infer<typeof askSchema>;

export interface HostOptions {
  folders: ProjectFolders;
  makeBoard: (storage: BoardStorage) => Board;
  /** Names this run of the host, so a tab can tell it restarted. */
  epoch?: string;
}

export interface Host {
  readonly epoch: string;
  fetch(request: Request): Promise<Response>;
  /** The open room of project `id`, opened when no one has asked for it yet. */
  room(id: ProjectId): Promise<Room>;
  projects(): Promise<Array<ProjectEntry>>;
  /** Stops every run, saves every board and closes the streams. */
  close(): Promise<void>;
}

const json = (body: unknown, status = 200) => new Response(toWire(body), { status, headers: { "content-type": "application/json" } });
const refuse = (error: string, status = 400) => json({ error }, status);

export function createHost({ folders, makeBoard, epoch = crypto.randomUUID() }: HostOptions): Host {
  const rooms = new Map<ProjectId, Promise<Room>>();
  /** The rooms opened so far. */
  const open = new Map<ProjectId, Room>();
  /** Every open stream, to tell them when the list of projects changes. */
  const streams = new Set<Send>();
  /** Per tab: the last op it sent that the host carried out, and the results of its last commands. */
  const sessions = new Map<string, { applied: number; results: Map<number, OpResult> }>();
  /** The projects as the folders were last read. */
  let stored: Array<ProjectEntry> = [];
  const started = folders.open().then((found) => { stored = found; });

  /** Every project in list order, under the title its board has when it is open. */
  function projects(): Array<ProjectEntry> {
    return listOrder(stored.map(({ id, title }) => ({ id, title: open.get(id)?.board.store.getSnapshot().doc.title ?? title })));
  }

  function working(): Array<ProjectId> {
    return [...open].flatMap(([id, opened]) => ([...opened.board.runs.getSnapshot().values()].some((run) => run.state.status === "working") ? [id] : []));
  }

  /** What the list shows, to compare before telling every tab. */
  let shown = "";
  function relisted(): void {
    const event: LiveEvent = { type: "projects", projects: projects(), working: working() };
    const text = toWire(event);
    if (text === shown) { return; }
    shown = text;
    for (const send of streams) { send(text); }
  }

  async function reread(): Promise<void> {
    stored = await folders.open();
    relisted();
  }

  function room(id: ProjectId): Promise<Room> {
    let opening = rooms.get(id);
    if (opening === undefined) {
      opening = (async () => {
        await started;
        if (!stored.some((p) => p.id === id)) { throw new Error(`project ${id} is not listed`); }
        const board = makeBoard(folders.board(id));
        await loaded(board);
        const opened = new Room(board);
        open.set(id, opened);
        // A new title, or a run that starts or ends, changes the list.
        board.store.subscribe(relisted);
        board.runs.subscribe(relisted);
        return opened;
      })();
      rooms.set(id, opening);
      opening.catch(() => rooms.delete(id));
    }
    return opening;
  }

  async function stream(url: URL, signal: AbortSignal): Promise<Response> {
    const project = projectIdSchema.nullable().catch(null).parse(url.searchParams.get("project"));
    const since = url.searchParams.get("epoch") === epoch ? z.coerce.number().int().nullable().catch(null).parse(url.searchParams.get("since")) : null;
    const opened = project === null ? null : await room(project).catch(() => null);
    const encoder = new TextEncoder();
    let stop: (() => void) | undefined;
    const body = new ReadableStream<Uint8Array>({
      start: async (controller) => {
        const send: Send = (text) => controller.enqueue(encoder.encode(`data: ${text}\n\n`));
        send(toWire({ type: "hello", wire: WIRE, epoch } satisfies LiveEvent));
        await started;
        send(toWire({ type: "projects", projects: projects(), working: working() } satisfies LiveEvent));
        if (project !== null && opened === null) { send(toWire({ type: "gone" } satisfies LiveEvent)); }
        const leave = opened?.join(since, send);
        streams.add(send);
        stop = () => {
          leave?.();
          streams.delete(send);
        };
        signal.addEventListener("abort", () => {
          stop?.();
          try { controller.close(); } catch { /* closed already */ }
        });
      },
      cancel: () => stop?.(),
    });
    return new Response(body, { headers: { "content-type": "text/event-stream", "cache-control": "no-store" } });
  }

  async function ops(request: Request): Promise<Response> {
    const parsed = opsBodySchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) { return refuse("ops that do not fit"); }
    const { session, project, presence, ops: sent } = parsed.data;
    if (parsed.data.epoch !== epoch) { return json({ epoch } satisfies OpsAnswer, 409); }
    const opened = await room(project).catch(() => null);
    if (opened === null) { return refuse(`project ${project} is gone`, 404); }
    const kept = sessions.get(session) ?? { applied: 0, results: new Map<number, OpResult>() };
    sessions.set(session, kept);
    const fresh = sent.filter((op) => op.seq > kept.applied);
    const asker: Asker = { by: { kind: "tab", session }, view: presence.view, sight: presence.sight };
    const rev = (results: ReturnType<Room["apply"]>) => results.map((r): OpResult => (r.ok ? { ...r, rev: opened.revision() } : r));
    for (const result of rev(opened.apply(fresh, asker))) {
      if (fresh.find((op) => op.seq === result.seq)?.kind === "set") { continue; }
      kept.results.set(result.seq, result);
      if (kept.results.size > KEPT_RESULTS) { kept.results.delete(kept.results.keys().next().value ?? 0); }
    }
    kept.applied = Math.max(kept.applied, ...sent.map((op) => op.seq));
    const results = sent.flatMap((op) => kept.results.get(op.seq) ?? []);
    return json({ applied: kept.applied, rev: opened.revision(), results } satisfies OpsAnswer);
  }

  async function ask(request: Request): Promise<Response> {
    const parsed = askSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) { return refuse("an ask that does not fit"); }
    const asked = parsed.data;
    switch (asked.kind) {
      case "clip": {
        const opened = await room(asked.project);
        return json({ text: encodeClip(clipOf(opened.board.store.getSnapshot().doc, asked.ids)) });
      }
      case "create": {
        const id = newProjectId();
        await folders.create(id, emptyBoard(DEFAULT_BOARD_TITLE));
        await reread();
        return json({ id });
      }
      case "import": {
        const read = decodeProject(asked.file);
        if (!read.ok) { return refuse(read.error); }
        const id = newProjectId();
        const title = freeTitle(read.board.title.trim() || DEFAULT_BOARD_TITLE, projects().map((p) => p.title));
        await folders.create(id, freshIds({ ...read.board, title }));
        await reread();
        return json({ id });
      }
      case "adopt": {
        const adopted = await folders.adopt(asked.id, asked.file);
        if (adopted.kind === "adopted") { await reread(); }
        return json(adopted);
      }
      case "remove": {
        if (projects().length === 1) { return refuse("the only project cannot be removed"); }
        const opening = rooms.get(asked.project);
        rooms.delete(asked.project);
        open.delete(asked.project);
        const opened = await opening?.catch(() => null);
        if (opened) {
          for (const node of opened.board.runs.getSnapshot().keys()) { opened.board.runs.stop(node); }
          await opened.board.store.close();
          opened.tell({ type: "gone" });
          opened.close();
        }
        await folders.remove(asked.project);
        await reread();
        return json({ removed: asked.project });
      }
    }
  }

  return {
    epoch,
    room,
    projects: async () => {
      await started;
      return projects();
    },

    async fetch(request: Request): Promise<Response> {
      const url = new URL(request.url);
      try {
        await started;
        if (request.method === "GET" && url.pathname === "/stream") { return await stream(url, request.signal); }
        if (request.method === "POST" && url.pathname === "/ops") { return await ops(request); }
        if (request.method === "POST" && url.pathname === "/ask") { return await ask(request); }
        return refuse("not found", 404);
      } catch (error) {
        return refuse(error instanceof Error ? error.message : String(error), 500);
      }
    },

    async close(): Promise<void> {
      for (const opening of rooms.values()) {
        const opened = await opening.catch(() => null);
        if (!opened) { continue; }
        for (const node of opened.board.runs.getSnapshot().keys()) { opened.board.runs.stop(node); }
        await opened.board.store.flush();
        opened.close();
      }
      streams.clear();
    },
  };
}
