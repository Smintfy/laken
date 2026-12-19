import { z } from "zod";
import type { SoundDefinition } from "@laken/sound/core/schema";
import type { SoundFacts } from "@laken/sound/core/stats";
import type { StudioUIMessage } from "../agent/tools.ts";
import { PATH_SAFE_NAME, pathNames } from "../file-name.ts";
import type { ArtColors, PaletteColors } from "./palette.ts";

export const nodeIdSchema = z.string().min(1).brand<"NodeId">();
export const edgeIdSchema = z.string().min(1).brand<"EdgeId">();
/** A take's id. It names the file a slot keeps a deleted sound's WAV in, so it is held to what can name one. */
export const takeIdSchema = z.string().regex(/^[\dA-Za-z][\w-]{0,63}$/);
export type NodeId = z.infer<typeof nodeIdSchema>;
export type EdgeId = z.infer<typeof edgeIdSchema>;

export const toNodeId = (id: string): NodeId => nodeIdSchema.parse(id);
export const toEdgeId = (id: string): EdgeId => edgeIdSchema.parse(id);
export const newNodeId = (): NodeId => toNodeId(crypto.randomUUID());
export const newEdgeId = (): EdgeId => toEdgeId(crypto.randomUUID());

export const pageIdSchema = z.string().min(1).brand<"PageId">();
export type PageId = z.infer<typeof pageIdSchema>;
export const toPageId = (id: string): PageId => pageIdSchema.parse(id);
export const newPageId = (): PageId => toPageId(crypto.randomUUID());

export interface Page {
  id: PageId;
  title: string;
}

export interface Position {
  x: number;
  y: number;
}

export interface Viewport extends Position {
  zoom: number;
}


export type PortType = "art" | "style" | "palette" | "sound";

export interface PortSpec {
  id: string;
  type: PortType;
}

export interface InputSpec extends PortSpec {
  lineage?: boolean;
  multiple?: boolean;
  template?: boolean;
}

export interface KindSpec {
  inputs: ReadonlyArray<InputSpec>;
  outputs: ReadonlyArray<PortSpec>;
  /** The kind holds a conversation with Laken's model: a turn, the conversation it inherited, and its last run. */
  conversation: boolean;
}

export interface ArtPreview {
  asset: string;
  w: number;
  h: number;
  png: Uint8Array;
}

export type RunRecord =
  | { outcome: "running"; started: number }
  | { outcome: "done" | "stopped"; started: number; ended: number }
  | { outcome: "failed"; started: number; ended: number; error: string };
export const AUTHORS = ["model", "agent", "user"] as const;
export type Author = (typeof AUTHORS)[number];

export interface ArtVersion {
  source: string;
  by: Author | null;
  at: number | null;
}

/** A node's conversation: its own turn, and what it was built on, kept when its parent goes. Stored apart from its record. */
export interface Said {
  turn: ReadonlyArray<StudioUIMessage>;
  inherited: ReadonlyArray<StudioUIMessage>;
}

export interface ArtData extends Said {
  title: string;
  source: string;
  component: boolean;
  unseen: boolean;
  preview: ArtPreview | null;
  built: { assets: number; errors: number } | null;
  lastRun: RunRecord | null;
  versions: ReadonlyArray<ArtVersion>;
  wrote: { by: Author; at: number } | null;
  colors: ArtColors | null;
}

export type ArtFields = Omit<ArtData, "turn" | "inherited" | "versions">;

export type ArtStructure = Pick<ArtData, "inherited" | "component">;

export const artStructure = ({ inherited, component }: ArtData): ArtStructure => ({ inherited, component });

export interface StyleData {
  title: string;
  text: string;
}

export interface PaletteData {
  title: string;
  colors: PaletteColors;
}

/** What a tab knows of a take: `id` names this render, so a tab fetches and keeps its WAV once. */
export interface TakeFields {
  id: string;
  facts: SoundFacts;
}

export interface StoredTake extends TakeFields {
  definition: SoundDefinition;
}

/** A render the host made and keeps: noise and reverb are random, so the WAV is the record and is never made again. */
export interface SoundTake extends StoredTake {
  wav: Uint8Array;
}

/** A sound node is blank, or holds one take: there is no render in progress or failed render to store. */
export interface SoundOf<T extends TakeFields> {
  title: string;
  take: T | null;
  lastRun: RunRecord | null;
}

export type SoundFields = SoundOf<TakeFields>;

export type SoundData = SoundOf<SoundTake> & Said;

/** What each kind's data holds in one form of the board: in full on the host, as stored, or as a tab's card. Kinds missing here hold the same data in every form. */
export interface Form {
  art: ArtFields;
  sound: SoundFields;
}

export interface FullForm extends Form {
  art: ArtData;
  sound: SoundData;
}

export interface NodeData<F extends Form = FullForm> {
  art: F["art"];
  style: StyleData;
  palette: PaletteData;
  sound: F["sound"];
}

export type NodeKind = keyof NodeData;

export interface NodeOf<K extends NodeKind, D> {
  id: NodeId;
  kind: K;
  page: PageId;
  position: Position;
  data: D;
}

export type NodeOfKind<K extends NodeKind, F extends Form = FullForm> = NodeOf<K, NodeData<F>[K]>;

export type BoardNode<F extends Form = FullForm> = { [K in NodeKind]: NodeOfKind<K, F> }[NodeKind];

export type ArtNode<F extends Form = FullForm> = NodeOfKind<"art", F>;

export type StyleNode = NodeOfKind<"style">;

export type PaletteNode = NodeOfKind<"palette">;

export type SoundNode<F extends Form = FullForm> = NodeOfKind<"sound", F>;

/** The kinds a prompt runs in: each holds a conversation. */
export type TalkingKind = "art" | "sound";

export type TalkingNode<F extends Form = FullForm> = { [K in TalkingKind]: NodeOfKind<K, F> }[TalkingKind];

type KindTable = { readonly [K in NodeKind]: KindSpec & { conversation: K extends TalkingKind ? true : false } };

/** The size of a node's card on the board, by kind: every card is as wide as art's, and a sound's is a short strip. */
export const NODE_SIZE = {
  art: { width: 240, height: 264 },
  style: { width: 240, height: 264 },
  palette: { width: 240, height: 264 },
  sound: { width: 240, height: 120 },
} as const satisfies Record<NodeKind, { width: number; height: number }>;

export const KINDS: KindTable = {
  art: {
    inputs: [
      { id: "base", type: "art", lineage: true },
      { id: "component", type: "art", template: true },
      { id: "style", type: "style" },
      { id: "palette", type: "palette" },
      { id: "uses", type: "art", multiple: true },
    ],
    outputs: [{ id: "art", type: "art" }],
    conversation: true,
  },
  style: {
    inputs: [],
    outputs: [{ id: "style", type: "style" }],
    conversation: false,
  },
  palette: {
    inputs: [],
    outputs: [{ id: "palette", type: "palette" }],
    conversation: false,
  },
  sound: {
    inputs: [
      { id: "base", type: "sound", lineage: true },
      { id: "style", type: "style" },
    ],
    outputs: [{ id: "sound", type: "sound" }],
    conversation: true,
  },
};

export const blankSound = (title: string): SoundData => ({ title, take: null, lastRun: null, turn: [], inherited: [] });

export const talks = <F extends Form>(node: BoardNode<F>): node is TalkingNode<F> => KINDS[node.kind].conversation;

/** A sound node a prompt fills in place: it holds no take and has no turn of its own. A tab reads the same from a card's digest. */
export const isBlankSound = (node: BoardNode | undefined): node is SoundNode => node?.kind === "sound" && node.data.take === null && node.data.turn.length === 0;

export interface PortRef {
  node: NodeId;
  port: string;
}

export interface Edge {
  id: EdgeId;
  from: PortRef;
  to: PortRef;
}

export const slotNameSchema = z.string().max(64).regex(PATH_SAFE_NAME).brand<"SlotName">();
export type SlotName = z.infer<typeof slotNameSchema>;
export const toSlotName = (name: string): SlotName => slotNameSchema.parse(name);

export const exportFolderSchema = z.string().refine((folder) => folder === "" || pathNames(folder) !== null);

export interface KeptArt {
  title: string;
  source: string;
  preview: ArtPreview | null;
}

/** The take a sound has in form `F`: in full on the host, so a slot's kept copy holds the WAV itself. */
export type SlotTake<F extends Form = FullForm> = NonNullable<F["sound"]["take"]>;

/** What a slot keeps of a deleted sound: its title and its take, never rendered again. */
export interface KeptSound<T extends TakeFields = SoundTake> {
  title: string;
  take: T;
}

export interface ArtFill {
  kind: "art";
  node: NodeId;
  asset: string;
  kept: KeptArt | null;
}

export interface SoundFill<T extends TakeFields = SoundTake> {
  kind: "sound";
  node: NodeId;
  kept: KeptSound<T> | null;
}

/** A slot's fill, with a kept sound's take as `T` has it: in full on the host, without its WAV in a tab. */
export type SlotFill<T extends TakeFields = SoundTake> = ArtFill | SoundFill<T>;

/** What a slot holds: art or a sound. An empty slot keeps its kind, so one art slot and one sound slot may share a name. */
export type SlotKind = SlotFill["kind"];

export const SLOT_KINDS = ["art", "sound"] as const satisfies ReadonlyArray<SlotKind>;

export interface ArtSlot {
  name: SlotName;
  kind: "art";
  fill: ArtFill | null;
}

export interface SoundSlot<T extends TakeFields = SoundTake> {
  name: SlotName;
  kind: "sound";
  fill: SoundFill<T> | null;
}

/** A slot is its name, any case, together with its kind: two slots of one kind never share a name. */
export type Slot<T extends TakeFields = SoundTake> = ArtSlot | SoundSlot<T>;

export interface SlotRef {
  name: SlotName;
  kind: SlotKind;
}

/** Slots asked for by name: the one of `kind`, or every slot of that name when it is left out. */
export interface SlotPick {
  name: SlotName;
  kind?: SlotKind;
}

export interface BoardDoc<F extends Form = FullForm> {
  title: string;
  pages: ReadonlyArray<Page>;
  nodes: Readonly<Record<NodeId, BoardNode<F>>>;
  edges: ReadonlyArray<Edge>;
  slots: ReadonlyArray<Slot<SlotTake<F>>>;
  exportFolder: string;
}

export const DEFAULT_BOARD_TITLE = "Untitled";
export const DEFAULT_STYLE_TITLE = "Style";
export const DEFAULT_PALETTE_TITLE = "Palette";
export const DEFAULT_SOUND_TITLE = "Sound";

export const FIRST_PAGE_ID = toPageId("page-1");
export const DEFAULT_PAGE_TITLE = "Page 1";
export const FIRST_PAGE: Page = { id: FIRST_PAGE_ID, title: DEFAULT_PAGE_TITLE };

export const EMPTY_BOARD: BoardDoc = { title: DEFAULT_BOARD_TITLE, pages: [FIRST_PAGE], nodes: {}, edges: [], slots: [], exportFolder: "" };
