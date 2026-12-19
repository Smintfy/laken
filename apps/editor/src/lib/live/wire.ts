import { z } from "zod";
import { EFFORTS, MAX_PALETTE_TITLE, MAX_SOUND_TITLE, VARIATIONS } from "../agent/config.ts";
import { base64, fromBase64 } from "../agent/reference.ts";
import { MODEL_IDS } from "../agent/models.ts";
import { studioDataSchemas } from "../agent/tools.ts";
import type { CardForm, DocDelta, ViewDoc } from "../board/delta.ts";
import { SLOT_KINDS, exportFolderSchema, nodeIdSchema, pageIdSchema, slotNameSchema, takeIdSchema } from "../board/doc.ts";
import type { NodeId } from "../board/doc.ts";
import { paletteColorsSchema } from "../board/palette.ts";
import type { Counted } from "../board/palette.ts";
import { projectIdSchema } from "../board/projects.ts";
import type { ProjectEntry, ProjectId } from "../board/projects.ts";
import type { RunState } from "../board/runs.ts";
import { viewportSchema } from "../board/storage.ts";
import type { StoreSnapshot } from "../board/store.ts";
import type { Intent } from "../board/view.ts";
import type { TurnPatch } from "./turn.ts";

export const WIRE = 9;

const position = z.object({ x: z.number(), y: z.number() });
const ids = z.array(nodeIdSchema);

export const fieldWriteSchema = z.discriminatedUnion("field", [
  z.object({ field: z.literal("board.title"), value: z.string() }),
  z.object({ field: z.literal("board.exportFolder"), value: exportFolderSchema }),
  z.object({ field: z.literal("node.position"), node: nodeIdSchema, value: position }),
  z.object({ field: z.enum(["art.source", "style.title", "style.text"]), node: nodeIdSchema, value: z.string() }),
  z.object({ field: z.literal("palette.title"), node: nodeIdSchema, value: z.string().max(MAX_PALETTE_TITLE) }),
  z.object({ field: z.literal("palette.colors"), node: nodeIdSchema, value: paletteColorsSchema }),
  z.object({ field: z.literal("sound.title"), node: nodeIdSchema, value: z.string().max(MAX_SOUND_TITLE) }),
  z.object({ field: z.literal("art.component"), node: nodeIdSchema, value: z.boolean() }),
  z.object({ field: z.literal("page.title"), page: pageIdSchema, value: z.string() }),
]);
export type FieldWrite = z.infer<typeof fieldWriteSchema>;

export function fieldKey(write: FieldWrite): string {
  return "node" in write ? `${write.field}:${write.node}` : "page" in write ? `${write.field}:${write.page}` : write.field;
}

const slotKind = z.enum(SLOT_KINDS);
const slotAction = z.discriminatedUnion("type", [
  z.object({ type: z.literal("slot/add"), name: slotNameSchema, kind: slotKind }),
  z.object({ type: z.literal("slot/fill"), name: slotNameSchema, node: nodeIdSchema, asset: z.string().min(1).optional() }),
  z.object({ type: z.literal("slot/clear"), name: slotNameSchema, kind: slotKind }),
  z.object({ type: z.literal("slot/remove"), name: slotNameSchema, kind: slotKind }),
  z.object({ type: z.literal("slot/rename"), name: slotNameSchema, kind: slotKind, to: slotNameSchema }),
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

export const commandSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("addArt"), id: nodeIdSchema, seed: z.object({ title: z.string(), source: z.string() }) }),
  z.object({ kind: z.literal("addStyle"), id: nodeIdSchema }),
  z.object({ kind: z.literal("addPalette"), id: nodeIdSchema, title: z.string().max(MAX_PALETTE_TITLE).optional(), colors: paletteColorsSchema.optional(), link: ids.optional() }),
  z.object({ kind: z.literal("addSound"), id: nodeIdSchema }),
  z.object({ kind: z.literal("linkPalette"), arts: ids.min(1), palette: nodeIdSchema.nullable() }),
  z.object({ kind: z.literal("duplicate"), ids, copies: ids }),
  z.object({ kind: z.literal("copy"), clip: z.uuid(), ids: ids.min(1) }),
  z.object({ kind: z.literal("paste"), clip: z.string(), copies: ids }),
  z.object({ kind: z.literal("remove"), ids }),
  z.object({ kind: z.literal("tidy"), ids }),
  z.object({ kind: z.literal("addPage"), id: pageIdSchema, title: z.string().optional() }),
  z.object({ kind: z.literal("removePage"), page: pageIdSchema }),
  z.object({ kind: z.literal("moveToPage"), ids, to: pageIdSchema, fresh: z.boolean() }),
  z.object({ kind: z.literal("slots"), actions: z.array(slotAction) }),
  z.object({ kind: z.literal("undo") }),
  z.object({ kind: z.literal("redo") }),
  z.object({ kind: z.literal("seal") }),
  z.object({ kind: z.literal("prompt"), from: nodeIdSchema.nullable(), prompt: promptSchema, ids }),
  z.object({ kind: z.literal("retry"), node: nodeIdSchema, text: z.string().optional(), model: promptSchema.shape.model, effort: promptSchema.shape.effort }),
  z.object({ kind: z.literal("stop"), node: nodeIdSchema }),
  z.object({ kind: z.literal("dismiss"), node: nodeIdSchema }),
]);
export type Command = z.infer<typeof commandSchema>;

const viewSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("board"), selected: ids.readonly(), reveal: ids.readonly().optional() }),
  z.object({ mode: z.literal("focus"), node: nodeIdSchema }),
]);

export const presenceSchema = z.object({ page: pageIdSchema, view: viewSchema, sight: position, viewport: viewportSchema.nullable() });
export type Presence = z.infer<typeof presenceSchema>;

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
  z.object({ kind: z.literal("open"), project: projectIdSchema }),
  z.object({ kind: z.literal("file"), project: projectIdSchema, page: pageIdSchema, viewports: z.record(pageIdSchema, viewportSchema) }),
  z.object({ kind: z.literal("destination") }),
  z.object({ kind: z.literal("export"), project: projectIdSchema, slots: z.array(z.object({ name: slotNameSchema, kind: slotKind.optional() })).nullable() }),
  z.object({ kind: z.literal("colors"), project: projectIdSchema, nodes: ids.min(1).max(200) }),
  z.object({ kind: z.literal("sound"), project: projectIdSchema, take: takeIdSchema }),
]);
export type Ask = z.infer<typeof askSchema>;

type Problem = { ok: false; problem: string };

export type Destination = { ok: true; root: string } | Problem;

export type SlotsExported = { ok: true; written: number; folder: string; skipped: Array<{ slot: string; why: string }> } | Problem;

export type Adopted = { kind: "adopted"; title: string } | { kind: "already" } | { kind: "refused"; error: string };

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
  colors: { counts: Array<Counted | null> };
  /** The WAV of a take, a sound node's or a slot's kept copy, which a tab keeps by take id. */
  sound: { take: string; wav: Uint8Array };
}

export const opsBodySchema = z.object({
  session: z.string().min(1).max(64),
  project: projectIdSchema,
  epoch: z.string(),
  presence: presenceSchema,
  ops: z.array(opSchema).max(1000),
});
export type OpsBody = z.infer<typeof opsBodySchema>;

export type OpResult = { seq: number; ok: true; rev: number; intent: Intent | null } | { seq: number; ok: false; error: string };

export type OpsAnswer = { applied: number; rev: number; results: Array<OpResult> } | { epoch: string };

const opsAnswerEnvelope = z.union([z.looseObject({ epoch: z.string() }), z.looseObject({ applied: z.number(), rev: z.number(), results: z.array(z.looseObject({ seq: z.number(), ok: z.boolean() })) })]);
export const opsAnswerSchema = z.custom<OpsAnswer>((value) => opsAnswerEnvelope.safeParse(value).success);

export const askAnswerSchema = <K extends Ask["kind"]>() => z.custom<AskAnswers[K]>((value) => typeof value === "object" && value !== null);

export type RunStates = Record<NodeId, RunState>;

export type AgentSeen = {
  name: string | null;
  seen: number;
  working: Array<string>;
};

export type AgentStatus = {
  agents: Array<AgentSeen>;
  project: ProjectId;
};

export type LiveEvent =
  | { type: "hello"; wire: number; epoch: string }
  | { type: "projects"; projects: Array<ProjectEntry>; working: Array<ProjectId> }
  | { type: "snapshot"; rev: number; doc: ViewDoc; runs: RunStates; storage: StoreSnapshot["storage"]; kept: Pick<StoreSnapshot, "page" | "viewports"> }
  | { type: "delta"; rev: number; delta: DocDelta<CardForm> | null; runs?: RunStates; storage?: StoreSnapshot["storage"] }
  | { type: "follow"; intent: Intent }
  | { type: "open"; project: ProjectId }
  | { type: "agent"; agent: AgentStatus | null }
  | { type: "gone" }
  | TurnEvent;

const LIVE_EVENT_TYPES = { hello: "hello", projects: "projects", snapshot: "snapshot", delta: "delta", follow: "follow", open: "open", agent: "agent", gone: "gone", turn: "turn" } as const satisfies { [K in LiveEvent["type"]]: K };
const liveEventEnvelope = z.looseObject({ type: z.enum(LIVE_EVENT_TYPES) });
export const liveEventSchema = z.custom<LiveEvent>((value) => liveEventEnvelope.safeParse(value).success);

export type BoardEvent = Extract<LiveEvent, { type: "snapshot" | "delta" }>;

export type TurnEvent = { type: "turn"; reading: boolean } & TurnPatch;

export function toWire(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) => (ArrayBuffer.isView(item) ? { $bytes: base64(new Uint8Array(item.buffer, item.byteOffset, item.byteLength)) } : item));
}

export function fromWire<T>(text: string, schema: z.ZodType<T>): T {
  return schema.parse(JSON.parse(text, (_key, item: unknown) => (isBytes(item) ? fromBase64(item.$bytes) : item)));
}

function isBytes(item: unknown): item is { $bytes: string } {
  return typeof item === "object" && item !== null && "$bytes" in item && typeof item.$bytes === "string";
}
