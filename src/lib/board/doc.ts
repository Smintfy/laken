// The board document: nodes joined by edges. Plain immutable data, so it can be stored, diffed
// and reduced. Everything the board shows is here or derived from here.
import { z } from "zod";
import type { StudioUIMessage } from "../agent/tools.ts";

/** Ids are non-empty strings; the brands keep node ids and edge ids apart. */
export const nodeIdSchema = z.string().min(1).brand<"NodeId">();
export const edgeIdSchema = z.string().min(1).brand<"EdgeId">();
export type NodeId = z.infer<typeof nodeIdSchema>;
export type EdgeId = z.infer<typeof edgeIdSchema>;

export const toNodeId = (id: string): NodeId => nodeIdSchema.parse(id);
export const toEdgeId = (id: string): EdgeId => edgeIdSchema.parse(id);
export const newNodeId = (): NodeId => toNodeId(crypto.randomUUID());
export const newEdgeId = (): EdgeId => toEdgeId(crypto.randomUUID());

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
  /** The source has content Claude has not seen: written by hand, or edited since Claude last read or wrote it. */
  unseen: boolean;
  /** From the last build that loaded, so the board can draw the node without building it. */
  preview: ArtPreview | null;
  /** Counts from the last build; null before the first. A file that does not load counts as one error. */
  built: { assets: number; errors: number } | null;
}

export interface StyleData {
  /** Names the style on its node and in the composer. */
  title: string;
  /** The instructions Claude gets with a prompt sent from the node. */
  text: string;
}

interface NodeOf<K extends string, D> {
  id: NodeId;
  kind: K;
  position: Position;
  data: D;
}

/** One version of a piece of art. A prompt makes a new one from its `base`. */
export type ArtNode = NodeOf<"art", ArtData>;

/** A look to draw in. A prompt sent from it makes a new piece that follows it. */
export type StyleNode = NodeOf<"style", StyleData>;

/** Grows by one member per node kind. */
export type BoardNode = ArtNode | StyleNode;

export type NodeKind = BoardNode["kind"];

export const KINDS: Readonly<Record<NodeKind, KindSpec>> = {
  art: {
    // `uses` is the art of other nodes brought into the prompt that made the node. Not a lineage: deleting one keeps the node.
    inputs: [{ id: "base", type: "art", fixed: true }, { id: "style", type: "style" }, { id: "uses", type: "art", multiple: true }],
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

export interface BoardDoc {
  title: string;
  nodes: Readonly<Record<NodeId, BoardNode>>;
  edges: ReadonlyArray<Edge>;
}

export const DEFAULT_BOARD_TITLE = "Untitled";
export const DEFAULT_STYLE_TITLE = "Style";

export const EMPTY_BOARD: BoardDoc = { title: DEFAULT_BOARD_TITLE, nodes: {}, edges: [] };
