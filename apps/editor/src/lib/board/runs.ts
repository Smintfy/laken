import { Chat } from "@ai-sdk/react";
import { lastAssistantMessageIsCompleteWithToolCalls } from "ai";
import type { ChatTransport } from "ai";
import { MAX_ATTACHED_TITLE } from "../agent/config.ts";
import type { Effort, Variations } from "../agent/config.ts";
import { createToolRunner, hostWhile } from "../agent/execute.ts";
import type { ImageAccess, SoundHost } from "../agent/execute.ts";
import { lastPaletteTold, shownReferences } from "../agent/messages.ts";
import { paletteNote } from "../agent/palette-note.ts";
import type { ModelId } from "../agent/models.ts";
import type { AttachedArt, PaletteNote, ReferenceImage, RunAsk, SoundNote, StudioMetadata, StudioUIMessage, StyleNote } from "../agent/tools.ts";
import { attachedProblem, promptAttachments, promptPalette } from "./attach.ts";
import { isBlankSound, talks } from "./doc.ts";
import type { ArtNode, BoardDoc, BoardNode, NodeId, PageId, RunRecord, StyleNode } from "./doc.ts";
import { addingTo, promptPage } from "./pages.ts";
import { sameColors, startsFromPalette } from "./palette.ts";
import { planPrompt, promptIds } from "./prompt-kind.ts";
import { keepsArt } from "./reduce.ts";
import type { PromptKind } from "./prompt-kind.ts";
import { factsLine } from "./sound-facts.ts";
import type { Sounds } from "./sounds.ts";
import type { Asker, BoardStore, Committed } from "./store.ts";
import { artStatus, retryable } from "./status.ts";
import type { StudioLease, Studios } from "./studios.ts";
import { builtOn, thread } from "./thread.ts";

export type RunState = { status: "working"; since: number } | { status: "failed"; error: string };

/** `kind` says what a new piece is; left out, the model decides. A prompt from a node makes what that node makes. */
export type Prompt = { text: string; references?: ReadonlyArray<ReferenceImage>; attached?: ReadonlyArray<NodeId>; model?: ModelId; effort?: Effort; variations?: Variations; page?: PageId; kind?: PromptKind };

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
  /** The run started a new piece the model may turn into a sound. */
  undecided: boolean;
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

/** A sound starts from the conversation of the sound it comes from; a blank it fills, or a new one, from none. */
function soundStart(doc: BoardDoc, parent: BoardNode | undefined, fill: NodeId | null): Start {
  return { component: null, history: parent?.kind === "sound" && fill === null ? thread(doc, parent.id) : [], unseen: false };
}

const wiredStyles = (doc: BoardDoc, id: NodeId): Array<BoardNode> => doc.edges.flatMap((e) => (e.to.node === id && e.to.port === "style" ? [doc.nodes[e.from.node]] : []));

function startFrom(doc: BoardDoc, art: ArtNode | undefined): Start {
  if (art === undefined) { return { component: null, history: [], unseen: false }; }
  if (art.data.component) { return { component: art, history: [], unseen: false }; }
  return { component: null, history: thread(doc, art.id), unseen: art.data.unseen };
}

type PromptContent = { style: StyleNote | null; palette: PaletteNote | null; component: ArtNode | null; files: ReadonlyArray<AttachedArt>; references: ReadonlyArray<ReferenceImage>; sound: SoundNote | null; text: string };

function promptParts({ style, palette, component, files, references, sound, text }: PromptContent): StudioUIMessage["parts"] {
  return [
    ...(style ? [{ type: "data-style" as const, data: style }] : []),
    ...(sound ? [{ type: "data-sound" as const, data: sound }] : []),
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
  private readonly sounds: Sounds;

  constructor(store: BoardStore, studios: Studios, transport: ChatTransport<StudioUIMessage>, images: ImageAccess, sounds: Sounds) {
    this.store = store;
    this.studios = studios;
    this.transport = transport;
    this.images = images;
    this.sounds = sounds;
    store.subscribe(() => this.dropOrphans());
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): ReadonlyMap<NodeId, Run> => this.snapshot;

  prompt(from: NodeId | null, { text, references = [], attached = [], model, effort, variations = 1, page: given, kind }: Prompt, asker: Asker, ids?: ReadonlyArray<NodeId>): Committed<Array<NodeId>> {
    if (from !== null && this.runs.get(from)?.run.state.status === "working") { throw new Error(`node ${from} is still working`); }
    const { doc } = this.store.getSnapshot();
    const page = addingTo(doc, promptPage({ doc, page: asker.page }, from, given));
    const plan = planPrompt(doc, from, { kind, attached, references: references.length }, isBlankSound);
    if ("problem" in plan) { throw new Error(plan.problem); }
    const named = ids ?? promptIds(plan, variations);
    if (named.length !== variations) { throw new Error(`${named.length} ids were given for ${variations} variations`); }
    if (plan.made === "sound" && plan.fill !== null && named[0] !== plan.fill) { throw new Error(`a prompt from blank sound ${plan.fill} runs its first variation in it, so its first id is ${plan.fill}`); }
    const making = plan.made === "sound" ? attachedProblem(doc, from, attached, page, "sound") : null;
    if (making !== null) { throw new Error(making); }
    const parent = from === null ? undefined : doc.nodes[from];
    const { component, history, unseen } = plan.made === "sound" ? soundStart(doc, parent, plan.fill) : startFrom(doc, parent?.kind === "art" ? parent : undefined);
    const brought = promptAttachments(doc, from, attached, page);
    const look = [parent, ...brought, ...(plan.made === "sound" && plan.fill !== null ? wiredStyles(doc, plan.fill) : [])].find((node): node is StyleNode => node?.kind === "style");
    const style = look && look.data.text.trim() !== "" ? { title: look.data.title, text: look.data.text.trim() } : null;
    const files = brought.flatMap((node) => (node.kind === "art" ? artFile(node) : []));
    const palette = plan.made === "art" ? promptPalette(doc, from, attached, page) : null;
    const seeded = startsFromPalette(parent?.kind === "art" ? parent.data.source : "", palette);
    const note = palette && paletteNote(palette.data, seeded);
    const told = note !== null && !seeded && sameColors(lastPaletteTold(history)?.colors, note.colors);
    const sound = parent?.kind === "sound" && parent.data.take !== null ? { title: parent.data.title, definition: parent.data.take.definition, facts: parent.data.take.facts } : null;
    const made = this.store.branch(from, text || (references.length === 1 ? "From a reference" : `From ${references.length} references`), named, attached, asker, page, plan.made);
    const parts = promptParts({ style, palette: told ? null : note, component, files, references, sound, text });
    const undecided = plan.made === "art" && plan.undecided;
    named.forEach((id, i) => {
      const metadata: StudioMetadata = {
        ...(unseen && { artChanged: true }),
        ...(undecided && { undecided: true }),
        ...(model && { model }),
        ...(effort && { effort }),
        ...(variations > 1 && { variation: { index: i + 1, of: variations } }),
      };
      this.start(id, history, { parts, metadata: Object.keys(metadata).length > 0 ? metadata : undefined }, undecided);
    });
    return made;
  }

  /**
   * Continues the node's own turn in place: no new node, and the model sees what the run before got done.
   * A new piece retried before it chose is offered make_sound again, as its first run was.
   */
  retry(id: NodeId, { text = "", model, effort }: Retry): void {
    const { doc } = this.store.getSnapshot();
    const node = doc.nodes[id];
    if (node === undefined || !talks(node)) { throw new Error(node ? `node ${id} is a ${node.kind} node, and only art and sound runs` : `node ${id} is not on the board`); }
    const entry = this.runs.get(id);
    const can = retryable(artStatus(node.data, entry?.run.state), node.kind);
    if (!can.ok) { throw new Error(`node ${id} cannot be retried: ${can.reason}`); }
    if (entry) { this.end(id, entry); }
    const { turn } = node.data;
    const asked = turn.findLast((m) => m.role === "user")?.metadata;
    const sent = { model: model ?? asked?.model, effort: effort ?? asked?.effort };
    const unseen = node.kind === "art" && node.data.unseen;
    const metadata: StudioMetadata = { ...(unseen && { artChanged: true }), ...(sent.model && { model: sent.model }), ...(sent.effort && { effort: sent.effort }) };
    const parts: StudioUIMessage["parts"] = [{ type: "data-retry", data: can.after }, ...(text ? [{ type: "text" as const, text }] : [])];
    const undecided = turn.some((m) => m.role === "user" && m.metadata?.undecided === true);
    this.start(id, builtOn(doc, id), { parts, metadata: Object.keys(metadata).length > 0 ? metadata : undefined }, undecided, turn);
  }

  /**
   * What a request from run `id` is for, read from its node as it is now. An undecided run is offered
   * make_sound for as long as its node is art, whatever it holds, so its tool list, the start of the
   * prompt cache, stays the same from one request to the next.
   */
  private ask(id: NodeId, entry: Entry): RunAsk {
    const node = this.store.getSnapshot().doc.nodes[id];
    if (node?.kind === "sound") { return { kind: "sound" }; }
    return { kind: "art", handOff: entry.undecided };
  }

  /** `entry` is read when a tool runs: the run's entry is made after its tool runner. */
  private soundHost(id: NodeId, entry: () => Entry): SoundHost {
    const closed = "This conversation was closed before the change was made.";
    return {
      write: async (definition) => {
        const heard = await this.sounds.take(definition);
        if (!heard.ok) { return heard; }
        if (!entry().live) { throw new Error(closed); }
        if (this.store.getSnapshot().doc.nodes[id]?.kind !== "sound") { return { ok: false, problems: ["this node is not a sound, so the sound has nowhere to go"] }; }
        this.store.dispatch({ type: "sound/take", id, take: heard.take });
        return { ok: true, text: `Stored the sound: ${factsLine(heard.take.facts)}` };
      },
      becomeSound: () => {
        if (!entry().live) { return { ok: false, reason: closed }; }
        if (this.store.getSnapshot().doc.nodes[id]?.kind === "sound") { return { ok: true, text: "This piece is a sound already. Write it with write_sound." }; }
        if (!entry().undecided) { return { ok: false, reason: "This piece was asked for as art, so it stays art. Draw it." }; }
        const kept = keepsArt(this.store.getSnapshot().doc, id);
        if (kept !== null) { return { ok: false, reason: `This piece stays art: ${kept}, which a sound cannot keep. make_sound works only before anything is drawn. Finish the piece as art.` }; }
        this.store.dispatch({ type: "art/sound", id });
        return { ok: true, text: "This piece is now a sound node, with no sound yet. Write it with write_sound: the next step gives you the tool and the guide." };
      },
    };
  }

  private start(id: NodeId, history: Array<StudioUIMessage>, message: Pick<StudioUIMessage, "parts" | "metadata">, undecided: boolean, kept: ReadonlyArray<StudioUIMessage> = []): void {
    const lease = this.studios.acquire(id);
    const runTool = createToolRunner(hostWhile(lease.studio.host, () => entry.live), { ...this.images, shown: () => shownReferences(chat.messages) }, this.soundHost(id, () => entry));
    const asking: ChatTransport<StudioUIMessage> = {
      sendMessages: (options) => this.transport.sendMessages({ ...options, body: { ...options.body, ask: this.ask(id, entry) } }),
      reconnectToStream: (options) => this.transport.reconnectToStream(options),
    };

    const chat: Chat<StudioUIMessage> = new Chat<StudioUIMessage>({
      id,
      messages: [...history, ...kept],
      transport: asking,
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
    const entry: Entry = { run: { chat, state: { status: "working", since: started }, turnStart: history.length }, live: true, lease, undecided };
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
    this.store.dispatch({ type: "run/patch", id, patch: { turn: messages.slice(entry.run.turnStart) } });
  }

  private record(id: NodeId, lastRun: RunRecord): void {
    this.store.dispatch({ type: "run/patch", id, patch: { lastRun } });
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
