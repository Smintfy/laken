// The board document: nodes joined by edges. Plain immutable data, so it can be stored, diffed
// and reduced. Everything the board shows is here or derived from here.
import { z } from "zod";
import type { StudioUIMessage } from "../agent/tools.ts";
import { FILE_NAME, pathNames } from "../file-name.ts";

/** Ids are non-empty strings; the brands keep node ids and edge ids apart. */
export const nodeIdSchema = z.string().min(1).brand<"NodeId">();
export const edgeIdSchema = z.string().min(1).brand<"EdgeId">();
export type NodeId = z.infer<typeof nodeIdSchema>;
export type EdgeId = z.infer<typeof edgeIdSchema>;

export const toNodeId = (id: string): NodeId => nodeIdSchema.parse(id);
export const toEdgeId = (id: string): EdgeId => edgeIdSchema.parse(id);
export const newNodeId = (): NodeId => toNodeId(crypto.randomUUID());
export const newEdgeId = (): EdgeId => toEdgeId(crypto.randomUUID());

/** A page id is unique within its project only. */
export const pageIdSchema = z.string().min(1).brand<"PageId">();
export type PageId = z.infer<typeof pageIdSchema>;
export const toPageId = (id: string): PageId => pageIdSchema.parse(id);
export const newPageId = (): PageId => toPageId(crypto.randomUUID());

/** A canvas of its own inside a project, such as one for UI and one for characters. Its nodes are those whose `page` it is. */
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

/** Every node is drawn at this size, so layout can place nodes without measuring them. */
export const NODE_SIZE = { width: 240, height: 264 } as const;

/**
 * What can flow along an edge. `art` is an art file: source text the engine builds into assets.
 * `style` is a look for art to follow, which a prompt carries to Claude.
 */
export type PortType = "art" | "style";

export interface PortSpec {
  id: string;
  type: PortType;
}

export interface InputSpec extends PortSpec {
  /** Wired when the node is made and never rewired by hand. */
  fixed?: boolean;
  /** Takes any number of edges. */
  multiple?: boolean;
  /** Links a piece to the component it was made from. Its port and wires are in the component colour. */
  template?: boolean;
}

export interface KindSpec {
  /** An input takes at most one edge, unless it takes `multiple`. */
  inputs: ReadonlyArray<InputSpec>;
  outputs: ReadonlyArray<PortSpec>;
}

/** The main asset of a build, as a 1x PNG. */
export interface ArtPreview {
  asset: string;
  w: number;
  h: number;
  png: Uint8Array;
}

/**
 * How the latest run of a model on an art node ended, kept with the node so a reload still knows.
 * "running" is written when the run starts: read back with no run in this tab, it was cut off.
 * Times are epoch milliseconds.
 */
export type RunRecord =
  | { outcome: "running"; started: number }
  | { outcome: "done" | "stopped"; started: number; ended: number }
  | { outcome: "failed"; started: number; ended: number; error: string };
/** Who wrote an art file: Laken's model, an outside agent, or the user typing. */
export const AUTHORS = ["model", "agent", "user"] as const;
export type Author = (typeof AUTHORS)[number];

/** Art a node had before, and who wrote it when: both null for art written before versions were kept. */
export interface ArtVersion {
  source: string;
  by: Author | null;
  at: number | null;
}

export interface ArtData {
  /** Shown on the node: the prompt that made it, or a name for one made by hand. */
  title: string;
  /** The art file. This is the node's output. */
  source: string;
  /** The conversation turn that made this node: the user's prompt and Claude's replies. Empty when made by hand. */
  turn: ReadonlyArray<StudioUIMessage>;
  /**
   * The conversation this node was built on, kept in the node once there is no parent to read it
   * from: its parent was deleted, or it was copied without it. Empty while it has a parent.
   */
  inherited: ReadonlyArray<StudioUIMessage>;
  /** A component: a prompt from it makes a new piece that starts from its art, not its next version. */
  component: boolean;
  /** The source has content Claude has not seen: written by hand, or edited since Claude last read or wrote it. */
  unseen: boolean;
  /** From the last build that loaded, so the board can draw the node without building it. */
  preview: ArtPreview | null;
  /** Counts from the last build; null before the first. A file that does not load counts as one error. */
  built: { assets: number; errors: number } | null;
  /** Null when no model has run on the node, or it was saved before Laken kept this. A copy keeps its original's. */
  lastRun: RunRecord | null;
  /** The art this node had before, oldest first: see versions.ts. */
  versions: ReadonlyArray<ArtVersion>;
  /** Who wrote `source` and when; null before anyone did, or before this was kept. */
  wrote: { by: Author; at: number } | null;
}

/** What every holder of an art node has: the art, without the conversation and versions a tab does not hold. */
export type ArtFields = Omit<ArtData, "turn" | "inherited" | "versions">;

/**
 * The fields of art data that are the board's structure, not its art: board undo takes them back
 * together with the edges, and an art patch never writes them.
 */
export type ArtStructure = Pick<ArtData, "inherited" | "component">;

export const artStructure = ({ inherited, component }: ArtData): ArtStructure => ({ inherited, component });

export interface StyleData {
  /** Names the style on its node and in the composer. */
  title: string;
  /** The instructions Claude gets with a prompt sent from the node. */
  text: string;
}

interface NodeOf<K extends string, D> {
  id: NodeId;
  kind: K;
  page: PageId;
  position: Position;
  data: D;
}

/** One version of a piece of art. A prompt makes a new one from its `base`. */
export type ArtNode<A = ArtData> = NodeOf<"art", A>;

/** A look to draw in. A prompt sent from it makes a new piece that follows it. */
export type StyleNode = NodeOf<"style", StyleData>;

/** Grows by one member per node kind. `A` is what an art node holds: all of ArtData, or less where a reader needs less. */
export type BoardNode<A = ArtData> = ArtNode<A> | StyleNode;

export type NodeKind = BoardNode["kind"];

export const KINDS: Readonly<Record<NodeKind, KindSpec>> = {
  art: {
    // `component` is the component the node is a new piece of, and `uses` the art of other nodes brought into the prompt that
    // made it. Neither is a lineage: deleting one keeps the node.
    inputs: [
      { id: "base", type: "art", fixed: true },
      { id: "component", type: "art", template: true },
      { id: "style", type: "style" },
      { id: "uses", type: "art", multiple: true },
    ],
    outputs: [{ id: "art", type: "art" }],
  },
  style: {
    inputs: [],
    outputs: [{ id: "style", type: "style" }],
  },
};

export interface PortRef {
  node: NodeId;
  port: string;
}

/** Data flows from an output port to an input port. */
export interface Edge {
  id: EdgeId;
  from: PortRef;
  to: PortRef;
}

/** The name a game loads an asset by, and the stem of every file its slot exports. */
export const slotNameSchema = z.string().max(64).regex(FILE_NAME).brand<"SlotName">();
export type SlotName = z.infer<typeof slotNameSchema>;
export const toSlotName = (name: string): SlotName => slotNameSchema.parse(name);

/** Where a project's slots export to inside LAKEN_EXPORT_DIR: "" for that folder itself, else a relative path of file names such as assets/sprites. */
export const exportFolderSchema = z.string().refine((folder) => folder === "" || pathNames(folder) !== null);

/** What a slot keeps of its art once the node behind it is gone, so a delete on the board never loses a final. */
export interface KeptArt {
  title: string;
  source: string;
  preview: ArtPreview | null;
}

/**
 * One asset or sheet of an art node, by its name in the node's art file. `kept` is set exactly
 * while the node is not on the board; while it is, the slot reads the node.
 */
export interface SlotFill {
  node: NodeId;
  asset: string;
  kept: KeptArt | null;
}

/** A name the game loads, and the art behind it: null while it waits for art. */
export interface Slot {
  name: SlotName;
  fill: SlotFill | null;
}

export interface BoardDoc<A = ArtData> {
  title: string;
  /** In tab order, at least one, each id once. Every node is on one of them, and every edge joins two nodes of one page. */
  pages: ReadonlyArray<Page>;
  nodes: Readonly<Record<NodeId, BoardNode<A>>>;
  edges: ReadonlyArray<Edge>;
  /** The Assets panel, in slot-name order (numeric, case and accents ignored, then by code unit), each name once ignoring case. */
  slots: ReadonlyArray<Slot>;
  /** Where the slots export to inside LAKEN_EXPORT_DIR: "" for that folder, else a relative path such as assets/sprites. */
  exportFolder: string;
}

export const DEFAULT_BOARD_TITLE = "Untitled";
export const DEFAULT_STYLE_TITLE = "Style";

/** The page every project starts with. A board saved before pages has its nodes on it, under the same id at every load. */
export const FIRST_PAGE_ID = toPageId("page-1");
export const DEFAULT_PAGE_TITLE = "Page 1";
export const FIRST_PAGE: Page = { id: FIRST_PAGE_ID, title: DEFAULT_PAGE_TITLE };

export const EMPTY_BOARD: BoardDoc = { title: DEFAULT_BOARD_TITLE, pages: [FIRST_PAGE], nodes: {}, edges: [], slots: [], exportFolder: "" };
