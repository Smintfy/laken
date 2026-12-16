// A node's turn as it streams to the tab that shows it: each change is sent from the first part that
// changed, so a look image in a tool output crosses the wire once, not on every token after it.
import type { StudioUIMessage } from "../agent/tools.ts";
import type { NodeId } from "../board/doc.ts";
import type { ProjectId } from "../board/projects.ts";
import type { Link } from "./client.ts";
import { RETRY_MS, events, wait } from "./sse.ts";
import { fromWire } from "./wire.ts";
import type { TurnEvent } from "./wire.ts";

/** The messages before `keep` stay, and so do the first `part` parts of message `keep`; `tail` is the rest. */
export interface TurnPatch {
  keep: number;
  part: number;
  tail: Array<StudioUIMessage>;
}

/** What was sent, to compare the next turn with: each message's parts, and the rest of it, as JSON. */
export type TurnShape = ReadonlyArray<{ head: string; parts: ReadonlyArray<string> }>;

export const shapeOf = (messages: ReadonlyArray<StudioUIMessage>): TurnShape =>
  messages.map(({ parts, ...head }) => ({ head: JSON.stringify(head), parts: parts.map((part) => JSON.stringify(part)) }));

const leading = <T>(a: ReadonlyArray<T>, b: ReadonlyArray<T>, same: (x: T, y: T) => boolean): number => {
  let n = 0;
  while (n < a.length && n < b.length && same(a[n], b[n])) { n++; }
  return n;
};

/** How to get from the turn that was sent to `now`; null when nothing changed. */
export function turnPatch(was: TurnShape, now: ReadonlyArray<StudioUIMessage>): { patch: TurnPatch; shape: TurnShape } | null {
  const shape = shapeOf(now);
  const keep = leading(was, shape, (a, b) => a.head === b.head && a.parts.length === b.parts.length && leading(a.parts, b.parts, (x, y) => x === y) === a.parts.length);
  if (keep === was.length && keep === shape.length) { return null; }
  const part = keep < was.length && keep < shape.length && was[keep].head === shape[keep].head ? leading(was[keep].parts, shape[keep].parts, (x, y) => x === y) : 0;
  const tail = now.slice(keep).map((message, i) => (i === 0 ? { ...message, parts: message.parts.slice(part) } : message));
  return { patch: { keep, part, tail }, shape };
}

export function applyTurn(was: ReadonlyArray<StudioUIMessage>, { keep, part, tail }: TurnPatch): Array<StudioUIMessage> {
  const [first, ...rest] = tail;
  if (first === undefined) { return was.slice(0, keep); }
  return [...was.slice(0, keep), { ...first, parts: [...(was[keep]?.parts.slice(0, part) ?? []), ...first.parts] }, ...rest];
}

export interface TurnSnapshot {
  messages: Array<StudioUIMessage>;
  /** The model is reading the prompt: nothing of its answer has come yet. */
  reading: boolean;
}

/** A node's turn as the host streams it, for the panel that shows the node's history. */
export class TurnWatch {
  private snapshot: TurnSnapshot = { messages: [], reading: false };
  private readonly listeners = new Set<() => void>();
  private readonly abort = new AbortController();

  constructor(link: Link, project: ProjectId, node: NodeId) {
    void this.listen(link, `/turn?${new URLSearchParams({ project, node })}`);
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  getSnapshot = (): TurnSnapshot => this.snapshot;

  close(): void {
    this.abort.abort();
    this.listeners.clear();
  }

  private async listen(link: Link, path: string): Promise<void> {
    for (let failures = 0; !this.abort.signal.aborted; failures++) {
      try {
        const response = await link(path, { signal: this.abort.signal });
        // The project is gone, and stays gone.
        if (response.status === 404) { return; }
        if (!response.ok || response.body === null) { throw new Error(`the turn answered ${response.status}`); }
        // Each stream starts with the turn whole.
        let messages: Array<StudioUIMessage> = [];
        for await (const text of events(response.body)) {
          failures = 0;
          const event = fromWire<TurnEvent>(text);
          messages = applyTurn(messages, event);
          this.snapshot = { messages, reading: event.reading };
          for (const listener of this.listeners) { listener(); }
        }
      } catch {
        // Lost: asked again below.
      }
      if (this.abort.signal.aborted) { return; }
      await wait(RETRY_MS[Math.min(failures, RETRY_MS.length - 1)]);
    }
  }
}
