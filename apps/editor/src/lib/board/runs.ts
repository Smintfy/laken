import { Chat } from "@ai-sdk/react";
import { lastAssistantMessageIsCompleteWithToolCalls } from "ai";
import type { ChatTransport } from "ai";
import { MAX_ATTACHED_TITLE } from "../agent/config.ts";
import type { Effort, Variations } from "../agent/config.ts";
import { createToolRunner, hostWhile } from "../agent/execute.ts";
import type { ImageAccess } from "../agent/execute.ts";
import { lastPaletteTold, shownReferences } from "../agent/messages.ts";
import { paletteNote } from "../agent/palette-note.ts";
import type { ModelId } from "../agent/models.ts";
import type { AttachedArt, PaletteNote, ReferenceImage, StudioMetadata, StudioUIMessage, StyleNote } from "../agent/tools.ts";
import { promptAttachments, promptPalette } from "./attach.ts";
import { newNodeId } from "./doc.ts";
import type { ArtNode, BoardDoc, NodeId, PageId, RunRecord, StyleNode } from "./doc.ts";
import { addingTo, promptPage } from "./pages.ts";
import { sameColors, startsFromPalette } from "./palette.ts";
import type { Asker, BoardStore, Committed } from "./store.ts";
import { artStatus, retryable } from "./status.ts";
import type { StudioLease, Studios } from "./studios.ts";
import { builtOn, thread } from "./thread.ts";

export type RunState = { status: "working"; since: number } | { status: "failed"; error: string };

export type Prompt = { text: string; references?: ReadonlyArray<ReferenceImage>; attached?: ReadonlyArray<NodeId>; model?: ModelId; effort?: Effort; variations?: Variations; page?: PageId };

export type Retry = { text?: string; model?: ModelId; effort?: Effort };

export type Run = {
  chat: Chat<StudioUIMessage>;
  state: RunState;
  turnStart: number;
};

interface Entry {
  run: Run;
  live: boolean;
  lease: StudioLease;
  error?: string;
}

export function chatErrorText(error: Error): string {
  try {
    const body: unknown = JSON.parse(error.message);
    return typeof body === "object" && body !== null && "error" in body && typeof body.error === "string" ? body.error : error.message;
  } catch {
    return error.message;
  }
}

const artFile = ({ data }: ArtNode): Array<AttachedArt> => (data.source === "" ? [] : [{ title: data.title.slice(0, MAX_ATTACHED_TITLE), source: data.source }]);

type Start = { component: ArtNode | null; history: Array<StudioUIMessage>; unseen: boolean };

function startFrom(doc: BoardDoc, art: ArtNode | undefined): Start {
  if (art === undefined) { return { component: null, history: [], unseen: false }; }
  if (art.data.component) { return { component: art, history: [], unseen: false }; }
  return { component: null, history: thread(doc, art.id), unseen: art.data.unseen };
}

type PromptContent = { style: StyleNote | null; palette: PaletteNote | null; component: ArtNode | null; files: ReadonlyArray<AttachedArt>; references: ReadonlyArray<ReferenceImage>; text: string };

function promptParts({ style, palette, component, files, references, text }: PromptContent): StudioUIMessage["parts"] {
  return [
    ...(style ? [{ type: "data-style" as const, data: style }] : []),
    ...(palette ? [{ type: "data-palette" as const, data: palette }] : []),
    ...(component ? artFile(component) : []).map((data) => ({ type: "data-component" as const, data })),
    ...files.map((data) => ({ type: "data-art" as const, data })),
    ...references.map((data) => ({ type: "data-reference" as const, data })),
    ...(text ? [{ type: "text" as const, text }] : []),
  ];
}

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

  prompt(from: NodeId | null, { text, references = [], attached = [], model, effort, variations = 1, page: given }: Prompt, asker: Asker, ids: ReadonlyArray<NodeId> = Array.from({ length: variations }, newNodeId)): Committed<Array<NodeId>> {
    if (ids.length !== variations) { throw new Error(`${ids.length} ids were given for ${variations} variations`); }
    if (from !== null && this.runs.get(from)?.run.state.status === "working") { throw new Error(`node ${from} is still working`); }
    const { doc } = this.store.getSnapshot();
    const page = addingTo(doc, promptPage({ doc, page: asker.page }, from, given));
    const parent = from === null ? undefined : doc.nodes[from];
    const { component, history, unseen } = startFrom(doc, parent?.kind === "art" ? parent : undefined);
    const brought = promptAttachments(doc, from, attached, page);
    const look = [parent, ...brought].find((node): node is StyleNode => node?.kind === "style");
    const style = look && look.data.text.trim() !== "" ? { title: look.data.title, text: look.data.text.trim() } : null;
    const files = brought.flatMap((node) => (node.kind === "art" ? artFile(node) : []));
    const palette = promptPalette(doc, from, attached, page);
    const seeded = startsFromPalette(parent?.kind === "art" ? parent.data.source : "", palette);
    const note = palette && paletteNote(palette.data, seeded);
    const told = note !== null && !seeded && sameColors(lastPaletteTold(history)?.colors, note.colors);
    const made = this.store.branch(from, text || (references.length === 1 ? "From a reference" : `From ${references.length} references`), ids, attached, asker, page);
    const parts = promptParts({ style, palette: told ? null : note, component, files, references, text });
    ids.forEach((id, i) => {
      const metadata: StudioMetadata = {
        ...(unseen && { artChanged: true }),
        ...(model && { model }),
        ...(effort && { effort }),
        ...(variations > 1 && { variation: { index: i + 1, of: variations } }),
      };
      this.start(id, history, { parts, metadata: Object.keys(metadata).length > 0 ? metadata : undefined });
    });
    return made;
  }

  /** Continues the node's own turn in place: no new node, and the model sees what the run before got done. */
  retry(id: NodeId, { text = "", model, effort }: Retry): void {
    const { doc } = this.store.getSnapshot();
    const node = doc.nodes[id];
    if (node?.kind !== "art") { throw new Error(node ? `node ${id} is a ${node.kind} node, and only art runs` : `node ${id} is not on the board`); }
    const entry = this.runs.get(id);
    const can = retryable(artStatus(node.data, entry?.run.state));
    if (!can.ok) { throw new Error(`node ${id} cannot be retried: ${can.reason}`); }
    if (entry) { this.end(id, entry); }
    const asked = node.data.turn.findLast((m) => m.role === "user")?.metadata;
    const sent = { model: model ?? asked?.model, effort: effort ?? asked?.effort };
    const metadata: StudioMetadata = { ...(node.data.unseen && { artChanged: true }), ...(sent.model && { model: sent.model }), ...(sent.effort && { effort: sent.effort }) };
    const parts: StudioUIMessage["parts"] = [{ type: "data-retry", data: can.after }, ...(text ? [{ type: "text" as const, text }] : [])];
    this.start(id, builtOn(doc, id), { parts, metadata: Object.keys(metadata).length > 0 ? metadata : undefined }, node.data.turn);
  }

  private start(id: NodeId, history: Array<StudioUIMessage>, message: Pick<StudioUIMessage, "parts" | "metadata">, kept: ReadonlyArray<StudioUIMessage> = []): void {
    const lease = this.studios.acquire(id);
    const runTool = createToolRunner(hostWhile(lease.studio.host, () => entry.live), { ...this.images, shown: () => shownReferences(chat.messages) });

    const chat: Chat<StudioUIMessage> = new Chat<StudioUIMessage>({
      id,
      messages: [...history, ...kept],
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
    this.persistPrompt(id, entry, started);
  }

  private persistPrompt(id: NodeId, entry: Entry, started: number): void {
    this.writeTurn(entry, id, entry.run.chat.messages);
    this.record(id, { outcome: "running", started });
  }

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

  dismiss(id: NodeId): void {
    const entry = this.runs.get(id);
    if (entry?.run.state.status === "failed") { this.end(id, entry); }
  }

  private writeTurn(entry: Entry, id: NodeId, messages: Array<StudioUIMessage>): void {
    this.store.dispatch({ type: "art/patch", id, patch: { turn: messages.slice(entry.run.turnStart) } });
  }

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
