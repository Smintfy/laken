// The server's end of the wire to the tab that steers the board. In one browser a Web Lock keeps a
// single tab connected; with several browsers the newest stream takes new calls, and an older one
// takes them again once the newest is gone. Each call goes down one stream once and is settled
// once, so a prompt never runs twice. Server only.
import { fromTabSchema, newCallId } from "./contract.ts";
import type { CallId, SteerCall, SteerResult, ToTab } from "./contract.ts";

export type CallOutcome = { ok: true; result: SteerResult } | { ok: false; reason: "no-tab" | "tab-lost" | "timeout" | "cancelled" };

export interface HubTiming {
  /** How long a call waits for a tab to connect: long enough for a reload, or a board still loading. */
  tabWaitMs: number;
  /** How long past its own wait a tab has to answer a call. A first build can take 30 seconds. */
  marginMs: number;
  /** How often an idle stream gets a comment frame, so nothing on the way closes it. */
  keepAliveMs: number;
}

export interface Hub {
  /** Runs `call` in the tab and resolves with what came of it. Never rejects. */
  call(call: SteerCall, signal: AbortSignal): Promise<CallOutcome>;
  /** A tab's stream of calls (SSE). It takes new calls from the streams before it, which still answer the calls they hold. */
  connect(request: Request): Response;
  /** A tab's answer to a call: 204 when it settles one, 404 when no call waits for it, 400 when it is not an answer. */
  receive(body: string): Response;
}

/** One tab's stream. */
interface Link {
  send(message: ToTab): void;
}

interface Pending {
  call: SteerCall;
  /** The stream the call went down; null while it waits for a tab. */
  sentTo: Link | null;
  timer: ReturnType<typeof setTimeout>;
  settle(outcome: CallOutcome): void;
}

/** What the hub knows between requests. */
interface HubState {
  /** The open streams, oldest first. The last one steers. */
  links: Array<Link>;
  pending: Map<CallId, Pending>;
}

const freshState = (): HubState => ({ links: [], pending: new Map() });

const encoder = new TextEncoder();
const frame = (text: string) => encoder.encode(`${text}\n\n`);

export function createHub({ tabWaitMs = 8000, marginMs = 60_000, keepAliveMs = 15_000 }: Partial<HubTiming> = {}, { links, pending }: HubState = freshState()): Hub {
  function send(id: CallId, entry: Pending, link: Link): void {
    entry.sentTo = link;
    clearTimeout(entry.timer);
    const waitMs = "wait_seconds" in entry.call.input ? entry.call.input.wait_seconds * 1000 : 0;
    entry.timer = setTimeout(() => entry.settle({ ok: false, reason: "timeout" }), waitMs + marginMs);
    link.send({ id, call: entry.call });
  }

  /** `link` no longer reaches its tab: the calls sent down it can no longer be answered. */
  function lose(link: Link): void {
    links.splice(links.indexOf(link), 1);
    for (const entry of pending.values()) {
      if (entry.sentTo === link) { entry.settle({ ok: false, reason: "tab-lost" }); }
    }
  }

  return {
    call(call, signal) {
      if (signal.aborted) { return Promise.resolve({ ok: false, reason: "cancelled" }); }
      return new Promise((resolve) => {
        const id = newCallId();
        const cancel = () => entry.settle({ ok: false, reason: "cancelled" });
        const entry: Pending = {
          call,
          sentTo: null,
          timer: setTimeout(() => entry.settle({ ok: false, reason: "no-tab" }), tabWaitMs),
          settle(outcome) {
            if (!pending.delete(id)) { return; }
            clearTimeout(entry.timer);
            signal.removeEventListener("abort", cancel);
            resolve(outcome);
          },
        };
        pending.set(id, entry);
        signal.addEventListener("abort", cancel, { once: true });
        const steering = links.at(-1);
        if (steering) { send(id, entry, steering); }
      });
    },

    connect(request) {
      let open = true;
      let keepAlive: ReturnType<typeof setInterval> | undefined;
      let link: Link | null = null;
      const end = () => {
        if (!open) { return; }
        open = false;
        clearInterval(keepAlive);
        if (link) { lose(link); }
      };
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          const write = (text: string) => { if (open) { controller.enqueue(frame(text)); } };
          const mine: Link = { send: (message) => write(`data: ${JSON.stringify(message)}`) };
          link = mine;
          keepAlive = setInterval(() => write(": keep-alive"), keepAliveMs);
          write(": connected");
          links.push(mine);
          for (const [id, entry] of pending) {
            if (entry.sentTo === null) { send(id, entry, mine); }
          }
        },
        cancel: end,
      });
      request.signal.addEventListener("abort", end, { once: true });
      return new Response(body, { headers: { "content-type": "text/event-stream", "cache-control": "no-cache, no-transform" } });
    },

    receive(body) {
      let raw: unknown;
      try {
        raw = JSON.parse(body);
      } catch {
        return new Response("The answer is not JSON.", { status: 400 });
      }
      const parsed = fromTabSchema.safeParse(raw);
      if (!parsed.success) { return new Response("The answer is not a result for a call.", { status: 400 }); }
      const entry = pending.get(parsed.data.id);
      if (!entry?.sentTo) { return new Response("No call waits for this answer.", { status: 404 }); }
      entry.settle({ ok: true, result: parsed.data.result });
      return new Response(null, { status: 204 });
    },
  };
}

const STATE = Symbol.for("laken.steer.state");

/**
 * The process's hub. Its state is on globalThis, since each route may load its own copy of this
 * module and the tab must stay connected when the module reloads. The code is this copy's, so an
 * edit takes effect at once. Two kinds of edit wait: one to the shape of what the state holds
 * (HubState, Pending, Link) needs a restart of the server, and an open stream runs the code it
 * opened with until the tab connects again.
 */
export function steerHub(): Hub {
  const holder: typeof globalThis & { [STATE]?: HubState } = globalThis;
  return createHub({}, (holder[STATE] ??= freshState()));
}
