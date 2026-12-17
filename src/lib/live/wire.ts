// What a tab and the host say to each other about a project. A tab sends ops in order, numbered per
// tab: field writes, which are last-writer-wins and shown at once, and commands, which the host
// alone carries out. The host sends one stream of events per tab: the board whole, then each
// change to it, as every tab of the project gets them, and the turn of the node whose history the
// tab shows.
import { z } from "zod";
import { EFFORTS, VARIATIONS } from "../agent/config.ts";
import { base64, fromBase64 } from "../agent/reference.ts";
import { MODEL_IDS } from "../agent/models.ts";
import { studioDataSchemas } from "../agent/tools.ts";
import type { ArtCard, DocDelta, ViewDoc } from "../board/delta.ts";
import { exportFolderSchema, nodeIdSchema, pageIdSchema, slotNameSchema } from "../board/doc.ts";
import type { NodeId } from "../board/doc.ts";
import { projectIdSchema } from "../board/projects.ts";
import type { ProjectEntry, ProjectId } from "../board/projects.ts";
import type { RunState } from "../board/runs.ts";
import { viewportSchema } from "../board/storage.ts";
import type { StoreSnapshot } from "../board/store.ts";
import type { Intent } from "../board/view.ts";
import type { TurnPatch } from "./turn.ts";

/** Raised whenever a tab of this version would misread the host, or the host the tab. */
export const WIRE = 4;

const position = z.object({ x: z.number(), y: z.number() });
const ids = z.array(nodeIdSchema);

export const fieldWriteSchema = z.discriminatedUnion("field", [
  z.object({ field: z.literal("board.title"), value: z.string() }),
  z.object({ field: z.literal("board.exportFolder"), value: exportFolderSchema }),
  z.object({ field: z.literal("node.position"), node: nodeIdSchema, value: position }),
  z.object({ field: z.enum(["art.source", "style.title", "style.text"]), node: nodeIdSchema, value: z.string() }),
  /** Whether an art node is a component. */
  z.object({ field: z.literal("art.component"), node: nodeIdSchema, value: z.boolean() }),
  z.object({ field: z.literal("page.title"), page: pageIdSchema, value: z.string() }),
]);
export type FieldWrite = z.infer<typeof fieldWriteSchema>;

/** The field a write sets, so a later write to it takes the place of an earlier one not yet sent. */
export function fieldKey(write: FieldWrite): string {
  return "node" in write ? `${write.field}:${write.node}` : "page" in write ? `${write.field}:${write.page}` : write.field;
}

const slotAction = z.discriminatedUnion("type", [
  z.object({ type: z.literal("slot/add"), name: slotNameSchema }),
  z.object({ type: z.literal("slot/fill"), name: slotNameSchema, node: nodeIdSchema, asset: z.string().min(1) }),
  z.object({ type: z.literal("slot/clear"), name: slotNameSchema }),
  z.object({ type: z.literal("slot/remove"), name: slotNameSchema }),
  z.object({ type: z.literal("slot/rename"), name: slotNameSchema, to: slotNameSchema }),
]);

export const promptSchema = z.object({
  text: z.string(),
  references: z.array(studioDataSchemas.reference).optional(),
  attached: ids.optional(),
  model: z.enum(MODEL_IDS).optional(),
  effort: z.enum(EFFORTS).optional(),
  variations: z.union(VARIATIONS.map((n) => z.literal(n))).optional(),
  page: pageIdSchema.optional(),
});

/** What a tab asks the host to do. A command that makes nodes or a page names them, so sent twice it is refused, not done twice. */
export const commandSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("addArt"), id: nodeIdSchema, seed: z.object({ title: z.string(), source: z.string() }) }),
  z.object({ kind: z.literal("addStyle"), id: nodeIdSchema }),
  z.object({ kind: z.literal("duplicate"), ids, copies: ids }),
  /** The host keeps `ids` as they are now under `clip`, for a paste of them. */
  z.object({ kind: z.literal("copy"), clip: z.uuid(), ids: ids.min(1) }),
  /** `clip` is clipboard text, as encodeClip or encodeKept writes it. */
  z.object({ kind: z.literal("paste"), clip: z.string(), copies: ids }),
  z.object({ kind: z.literal("remove"), ids }),
  z.object({ kind: z.literal("tidy"), ids }),
  z.object({ kind: z.literal("addPage"), id: pageIdSchema, title: z.string().optional() }),
  z.object({ kind: z.literal("removePage"), page: pageIdSchema }),
  /** Moves `ids` to page `to`, which the move makes first when it is `fresh`. */
  z.object({ kind: z.literal("moveToPage"), ids, to: pageIdSchema, fresh: z.boolean() }),
  z.object({ kind: z.literal("slots"), actions: z.array(slotAction) }),
  z.object({ kind: z.literal("undo") }),
  z.object({ kind: z.literal("redo") }),
  z.object({ kind: z.literal("seal") }),
  z.object({ kind: z.literal("prompt"), from: nodeIdSchema.nullable(), prompt: promptSchema, ids }),
  z.object({ kind: z.literal("stop"), node: nodeIdSchema }),
  z.object({ kind: z.literal("dismiss"), node: nodeIdSchema }),
]);
export type Command = z.infer<typeof commandSchema>;

const viewSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("board"), selected: ids.readonly(), reveal: ids.readonly().optional() }),
  z.object({ mode: z.literal("focus"), node: nodeIdSchema }),
]);

/**
 * Where a tab looks: new nodes go on the page it has open, where it looks, and undo remembers what
 * it looked at. The page and where the tab left its view are kept for a browser that has not seen the project.
 */
export const presenceSchema = z.object({ page: pageIdSchema, view: viewSchema, sight: position, viewport: viewportSchema.nullable() });
export type Presence = z.infer<typeof presenceSchema>;

/** A field write, or a command with where the tab looked when it was asked, which may be another page by the time it is sent. */
export const opSchema = z.union([
  z.object({ seq: z.number().int().positive(), kind: z.literal("set"), write: fieldWriteSchema }),
  z.intersection(z.object({ seq: z.number().int().positive(), at: presenceSchema }), commandSchema),
]);
export type Op = z.infer<typeof opSchema>;

export const askSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("create") }),
  z.object({ kind: z.literal("import"), file: z.string() }),
  z.object({ kind: z.literal("adopt"), id: projectIdSchema, file: z.string() }),
  z.object({ kind: z.literal("remove"), project: projectIdSchema }),
  z.object({ kind: z.literal("projects") }),
  /** A tab opened `project`: the agent works there from now on, and so does a new tab. */
  z.object({ kind: z.literal("open"), project: projectIdSchema }),
  /** The project file of `project`, with the page the tab has open and its view of each page in it. */
  z.object({ kind: z.literal("file"), project: projectIdSchema, page: pageIdSchema, viewports: z.record(pageIdSchema, viewportSchema) }),
  /** Where the Assets panel's exports go. */
  z.object({ kind: z.literal("destination") }),
  /** Writes the game files of the slots `names`, or of every slot, into the export folder. */
  z.object({ kind: z.literal("export"), project: projectIdSchema, names: z.array(slotNameSchema).nullable() }),
]);
export type Ask = z.infer<typeof askSchema>;

/** A problem the panel shows, as a sentence that may start in lower case to follow a name. */
type Problem = { ok: false; problem: string };

export type Destination = { ok: true; root: string } | Problem;

/** `written` counts the slots that wrote files, into the project's export `folder`; each slot `skipped` says why, in words that follow its name. */
export type SlotsExported = { ok: true; written: number; folder: string; skipped: Array<{ slot: string; why: string }> } | Problem;

export type Adopted = { kind: "adopted"; title: string } | { kind: "already" } | { kind: "refused"; error: string };

/** What the host answers each ask. A refused ask answers `{ error }` with a status that is not ok. */
export interface AskAnswers {
  create: { id: ProjectId };
  import: { id: ProjectId };
  adopt: Adopted;
  remove: { removed: ProjectId };
  projects: { projects: Array<ProjectEntry>; current: ProjectId; working: Array<ProjectId> };
  open: { opened: ProjectId };
  file: { text: string };
  destination: Destination;
  export: SlotsExported;
}

export const opsBodySchema = z.object({
  session: z.string().min(1).max(64),
  project: projectIdSchema,
  epoch: z.string(),
  presence: presenceSchema,
  ops: z.array(opSchema).max(1000),
});
export type OpsBody = z.infer<typeof opsBodySchema>;

/** How each command went. `rev` is the board's revision once it was done, so the tab can follow its intent when its board has caught up. */
export type OpResult = { seq: number; ok: true; rev: number; intent: Intent | null } | { seq: number; ok: false; error: string };

/** The answer to ops: every op up to `applied` is done and in the board from revision `rev` on. A command's result is listed. */
export type OpsAnswer = { applied: number; rev: number; results: Array<OpResult> } | { epoch: string };

export type RunStates = Record<NodeId, RunState>;

/** An outside agent that has called the MCP endpoint since the host started. */
export type AgentSeen = {
  /** What it calls itself, such as "Claude Code" or "Codex", or null when it gave no name Laken can read. */
  name: string | null;
  /** When the host last heard from it, in ms since 1970. */
  seen: number;
  /** The tools it is waiting on, in the order it called them. */
  working: Array<string>;
};

/** What the host knows of the outside agents that call its MCP endpoint. There is no session to watch: a client calls when its agent uses a tool. */
export type AgentStatus = {
  /** Each agent heard since the host started, in the order first heard. */
  agents: Array<AgentSeen>;
  /** The project they work in. */
  project: ProjectId;
};

export type LiveEvent =
  | { type: "hello"; wire: number; epoch: string }
  | { type: "projects"; projects: Array<ProjectEntry>; working: Array<ProjectId> }
  /** `kept` is the page a viewer looked at last and where each page was last looked at: where a tab that has not seen the board starts. */
  | { type: "snapshot"; rev: number; doc: ViewDoc; runs: RunStates; storage: StoreSnapshot["storage"]; kept: Pick<StoreSnapshot, "page" | "viewports"> }
  | { type: "delta"; rev: number; delta: DocDelta<ArtCard> | null; runs?: RunStates; storage?: StoreSnapshot["storage"] }
  /** An outside agent made or showed something on this project: the tab's view follows it. */
  | { type: "follow"; intent: Intent }
  /** An outside agent opened project `project`. */
  | { type: "open"; project: ProjectId }
  /** What the host knows of the outside agent now: null until one has called since the host started. */
  | { type: "agent"; agent: AgentStatus | null }
  | { type: "gone" }
  | TurnEvent;

export type BoardEvent = Extract<LiveEvent, { type: "snapshot" | "delta" }>;

/** On a stream opened for a node's turn: the next change of that turn, the first one whole, and whether the model is reading the prompt. */
export type TurnEvent = { type: "turn"; reading: boolean } & TurnPatch;

/** JSON for the wire: bytes travel as base64. */
export function toWire(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) => (ArrayBuffer.isView(item) ? { $bytes: base64(new Uint8Array(item.buffer, item.byteOffset, item.byteLength)) } : item));
}

/** The value `toWire` wrote, its bytes as bytes again. Only for text from the host, which the tab trusts. */
export function fromWire<T>(text: string): T {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the host wrote it from a T
  return JSON.parse(text, (_key, item: unknown) => (isBytes(item) ? fromBase64(item.$bytes) : item)) as T;
}

function isBytes(item: unknown): item is { $bytes: string } {
  return typeof item === "object" && item !== null && "$bytes" in item && typeof item.$bytes === "string";
}
