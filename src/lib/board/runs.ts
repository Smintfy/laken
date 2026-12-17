// Claude at work on the board: one chat per node a prompt made. Each of the prompt's nodes starts as
// a copy of the art node it was sent from, a new piece when that is a component, or empty with the
// style it was sent from; Claude's tools act on its studio, and the turn is written into the node
// after every step, so the document always holds the conversation so far. How the run ends is
// written into the node too.
import { Chat } from "@ai-sdk/react";
import { DefaultChatTransport, lastAssistantMessageIsCompleteWithToolCalls } from "ai";
import type { ChatTransport } from "ai";
import { MAX_ATTACHED_TITLE, NODE_HEADER } from "../agent/config.ts";
import type { Effort, Variations } from "../agent/config.ts";
import { createToolRunner, hostWhile } from "../agent/execute.ts";
import type { ImageAccess } from "../agent/execute.ts";
import { dropOldImages, shownReferences } from "../agent/messages.ts";
import type { ModelId } from "../agent/models.ts";
import type { AttachedArt, ReferenceImage, StudioMetadata, StudioUIMessage } from "../agent/tools.ts";
import { promptAttachments } from "./attach.ts";
import type { ArtNode, NodeId, PageId, RunRecord, StyleNode } from "./doc.ts";
import { promptPage } from "./store.ts";
import type { BoardStore } from "./store.ts";
import type { StudioLease, Studios } from "./studios.ts";
import { thread } from "./thread.ts";

/** `since` is when Claude started, in epoch milliseconds. */
export type RunState = { status: "working"; since: number } | { status: "failed"; error: string };

/**
 * What the user sends: text and reference images, either of which may be empty but not both, and
 * the other nodes of the board it brings in. It goes to `model`, Claude when it is not given, which
 * thinks at `effort`, or at its own default when it is not given. `variations` is how many nodes the
 * prompt makes, each its own run on the same model; one when it is not given. `page` is where a new
 * piece goes, the open page when it is not given; the nodes made from a node go on its page.
 */
export type Prompt = { text: string; references?: ReadonlyArray<ReferenceImage>; attached?: ReadonlyArray<NodeId>; model?: ModelId; effort?: Effort; variations?: Variations; page?: PageId };

export type Run = {
  chat: Chat<StudioUIMessage>;
  state: RunState;
  /** Where this node's turn starts in `chat.messages`. The messages before it are the thread it builds on; the chat only appends, so the rest is the turn. */
  turnStart: number;
};

interface Entry {
  run: Run;
  /** Turns false when the run is stopped or its node is removed: tool calls still queued can then no longer touch the node. */
  live: boolean;
  lease: StudioLease;
  error?: string;
}

/** The route answers configuration problems with `{ error }` JSON; everything else is plain text. */
export function chatErrorText(error: Error): string {
  try {
    const body: unknown = JSON.parse(error.message);
    if (typeof body === "object" && body !== null && "error" in body && typeof body.error === "string") { return body.error; }
  } catch {
    // Not JSON: the message is already readable.
  }
  return error.message;
}

/**
 * The chat route. Each request carries only the recent images; the chat keeps all of them for
 * display. A node's chat goes by the node's id, which each request names for the server log.
 */
export function studioTransport(): ChatTransport<StudioUIMessage> {
  return new DefaultChatTransport<StudioUIMessage>({
    api: "/api/chat",
    prepareSendMessagesRequest: ({ id, messages }) => ({ body: { messages: dropOldImages(messages) }, headers: { [NODE_HEADER]: id } }),
  });
}

/** A node's art file as a prompt carries it, its title cut to fit. None for an empty file: there is nothing in it to read. */
const artFile = ({ data }: ArtNode): Array<AttachedArt> => (data.source === "" ? [] : [{ title: data.title.slice(0, MAX_ATTACHED_TITLE), source: data.source }]);

export class Runs {
  private runs = new Map<NodeId, Entry>();
  private snapshot: ReadonlyMap<NodeId, Run> = new Map();
  private listeners = new Set<() => void>();
  private readonly store: BoardStore;
  private readonly studios: Studios;
  private readonly transport: ChatTransport<StudioUIMessage>;
  private readonly images: ImageAccess;

  constructor(store: BoardStore, studios: Studios, transport: ChatTransport<StudioUIMessage>, images: ImageAccess) {
    this.store = store;
    this.studios = studios;
    this.transport = transport;
    this.images = images;
    store.subscribe(() => this.dropOrphans());
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): ReadonlyMap<NodeId, Run> => this.snapshot;

  /**
   * Send a prompt from `from`: an art node to build on, a component to make a new piece from, a
   * style to draw new pieces in, or nothing for a new piece. The art and the style of the nodes it
   * brings in go with it. Returns the nodes it makes. A node Claude is still working on cannot be
   * prompted from: its turn is not written yet.
   */
  prompt(from: NodeId | null, { text, references = [], attached = [], model, effort, variations = 1, page: given }: Prompt): Array<NodeId> {
    if (from !== null && this.runs.get(from)?.run.state.status === "working") { throw new Error(`node ${from} is still working`); }
    const { doc } = this.store.getSnapshot();
    const page = promptPage(this.store.getSnapshot(), from, given);
    const parent = from === null ? undefined : doc.nodes[from];
    const art = parent?.kind === "art" ? parent : undefined;
    // A new piece from a component starts from its art, which goes with the prompt, and none of its conversation.
    const component = art?.data.component ? art : undefined;
    const base = component ? undefined : art;
    const history = base ? thread(doc, base.id) : [];
    const unseen = base?.data.unseen ?? false;
    const brought = promptAttachments(doc, from, attached, page);
    // The attach rules let at most one style into a prompt, counting the one it is sent from.
    const look = [parent, ...brought].find((node): node is StyleNode => node?.kind === "style");
    const style = look && look.data.text.trim() !== "" ? { title: look.data.title, text: look.data.text.trim() } : null;
    const files = brought.flatMap((node) => (node.kind === "art" ? artFile(node) : []));
    const ids = this.store.branch(from, text || (references.length === 1 ? "From a reference" : `From ${references.length} references`), variations, attached, page);
    // The style, then the component's art, then the art brought in, then images, then the text: Claude reads a prompt best that way.
    const parts = [
      ...(style ? [{ type: "data-style" as const, data: style }] : []),
      ...(component ? artFile(component) : []).map((data) => ({ type: "data-component" as const, data })),
      ...files.map((data) => ({ type: "data-art" as const, data })),
      ...references.map((data) => ({ type: "data-reference" as const, data })),
      ...(text ? [{ type: "text" as const, text }] : []),
    ];
    ids.forEach((id, i) => {
      const metadata: StudioMetadata = {
        ...(unseen && { artChanged: true }),
        ...(model && { model }),
        ...(effort && { effort }),
        ...(variations > 1 && { variation: { index: i + 1, of: variations } }),
      };
      this.start(id, [...history], { parts, metadata: Object.keys(metadata).length > 0 ? metadata : undefined });
    });
    return ids;
  }

  /** Claude's run on `id`: a chat from the thread the node builds on, started with the message the user sent. */
  private start(id: NodeId, history: Array<StudioUIMessage>, message: Pick<StudioUIMessage, "parts" | "metadata">): void {
    const lease = this.studios.acquire(id);
    const runTool = createToolRunner(hostWhile(lease.studio.host, () => entry.live), { ...this.images, shown: () => shownReferences(chat.messages) });

    const chat: Chat<StudioUIMessage> = new Chat<StudioUIMessage>({
      id,
      messages: history,
      transport: this.transport,
      sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithToolCalls,
      onToolCall: async ({ toolCall }) => {
        // The chat never hands over a call Anthropic runs; naming web_search tells the compiler so.
        if (toolCall.dynamic || toolCall.toolName === "web_search") { return; }
        const { toolCallId } = toolCall;
        // Awaited, so the output is in the messages before this step's onFinish writes the turn.
        const outcome = await runTool(toolCall);
        if (!entry.live) { return; }
        // Not awaited: addToolOutput waits for the stream that is delivering this very call.
        if (outcome.ok) { void chat.addToolOutput({ tool: outcome.toolName, toolCallId, output: outcome.output }); }
        else { void chat.addToolOutput({ tool: outcome.toolName, toolCallId, state: "output-error", errorText: outcome.errorText }); }
      },
      onError: (error) => {
        entry.error = chatErrorText(error);
      },
      onFinish: ({ messages, isAbort, isError, finishReason }) => {
        if (!entry.live || this.runs.get(id) !== entry) { return; }
        this.writeTurn(entry, id, messages);
        const continuing = !isAbort && !isError && finishReason !== "interrupted" && lastAssistantMessageIsCompleteWithToolCalls({ messages });
        if (continuing) { return; }
        if (isError) {
          const error = entry.error ?? "The model could not answer.";
          this.record(id, { outcome: "failed", started, ended: Date.now(), error });
          this.fail(entry, error);
        } else {
          this.record(id, { outcome: "done", started, ended: Date.now() });
          this.end(id, entry);
        }
      },
    });

    const started = Date.now();
    const entry: Entry = { run: { chat, state: { status: "working", since: started }, turnStart: history.length }, live: true, lease };
    this.runs.set(id, entry);
    this.publish();
    void chat.sendMessage(message);
    // The chat holds the prompt now. Written at once, so a page closed before Claude's first step does not lose it, and reads as cut off.
    this.writeTurn(entry, id, chat.messages);
    this.record(id, { outcome: "running", started });
  }

  /** Stop Claude. The node keeps what the turn did so far. A run that failed stays failed. */
  stop(id: NodeId): void {
    const entry = this.runs.get(id);
    if (!entry) { return; }
    this.writeTurn(entry, id, entry.run.chat.messages);
    const { state } = entry.run;
    if (state.status === "working") { this.record(id, { outcome: "stopped", started: state.since, ended: Date.now() }); }
    this.end(id, entry);
    // Not awaited: the chat waits for a tool that is running, and a build can take 30 seconds.
    void entry.run.chat.stop();
  }

  /** Drop a run that failed. The node keeps its turn. */
  dismiss(id: NodeId): void {
    const entry = this.runs.get(id);
    if (entry?.run.state.status === "failed") { this.end(id, entry); }
  }

  private writeTurn(entry: Entry, id: NodeId, messages: Array<StudioUIMessage>): void {
    this.store.dispatch({ type: "art/patch", id, patch: { turn: messages.slice(entry.run.turnStart) } });
  }

  /** Art, so board undo never takes it back. */
  private record(id: NodeId, lastRun: RunRecord): void {
    this.store.dispatch({ type: "art/patch", id, patch: { lastRun } });
  }

  private fail(entry: Entry, error: string): void {
    entry.live = false;
    entry.run = { ...entry.run, state: { status: "failed", error } };
    this.publish();
  }

  private end(id: NodeId, entry: Entry): void {
    entry.live = false;
    if (this.runs.get(id) !== entry) { return; }
    this.runs.delete(id);
    entry.lease.release();
    this.publish();
  }

  /** A run whose node was removed has nothing left to work on. */
  private dropOrphans(): void {
    const { doc } = this.store.getSnapshot();
    for (const [id, entry] of this.runs) {
      if (doc.nodes[id]) { continue; }
      this.end(id, entry);
      void entry.run.chat.stop();
    }
  }

  private publish(): void {
    this.snapshot = new Map([...this.runs].map(([id, entry]) => [id, entry.run]));
    for (const listener of this.listeners) { listener(); }
  }
}
