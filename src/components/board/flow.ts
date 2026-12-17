// The board document as React Flow nodes and edges. React Flow reuses its internal node only when
// it is handed the same object again, and otherwise rebuilds it from that object alone, so an
// unchanged board node must map to the very same flow node, and every flow node must carry its
// size and handles instead of leaving them to be measured.
import { Position } from "@xyflow/react";
import type { Edge as FlowEdge, Node as FlowNode, NodeHandle } from "@xyflow/react";

import { KINDS, NODE_SIZE } from "../../lib/board/doc.ts";
import type { ArtCard, ViewDoc } from "../../lib/board/delta.ts";
import type { BoardNode, Edge, InputSpec, NodeId, PortType, SlotName, StyleData } from "../../lib/board/doc.ts";
import { inputSpec } from "../../lib/board/graph.ts";
import { slotsByNode } from "../../lib/board/slots.ts";

/**
 * What every card shows besides its node: whether the next prompt brings it in, the ports an edge
 * uses, which are the only ones drawn, and the slots of the Assets panel it is behind.
 */
type CardData = { attached: boolean; wired: ReadonlyArray<string>; slots: ReadonlyArray<SlotName> };

const NO_SLOTS: ReadonlyArray<SlotName> = [];

export type ArtFlowNode = FlowNode<{ art: ArtCard } & CardData, "art">;
export type StyleFlowNode = FlowNode<{ style: StyleData } & CardData, "style">;
export type BoardFlowNode = ArtFlowNode | StyleFlowNode;

/** The colour a port is drawn in, and the wires into it: what it carries, or a component's for an input that starts a new piece from the art on it. */
export type Tint = PortType | "component";

export const tintOf = (port: Pick<InputSpec, "type" | "template">): Tint => (port.template ? "component" : port.type);

/**
 * An edge's wire: in the tint of its input, dashed for art brought into a prompt rather than built
 * on or started from, and named by its input unless that is the fixed one, the lineage.
 */
export type WireData = { tint: Tint; label: string | null; dashed: boolean };
export type WireFlowEdge = FlowEdge<WireData, "wire">;

/** The title bar along the top of each card, its ink line under it included. */
export const LABEL_ROW = 24;

/** The footer along the bottom of each card, its ink line over it included. */
export const CARD_FOOTER = 32;

/** The box between a card's title bar and its footer, less the 1px bevel around the card. */
export const CARD_BODY = { width: NODE_SIZE.width - 2, height: NODE_SIZE.height - 2 - LABEL_ROW - CARD_FOOTER };

/** The size globals.css draws a port at. An edge ends on its outer edge. */
const HANDLE = 8;

/** How far down the node port `index` of `count` on a side sits: each side spaces its ports evenly along the card, on whole pixels. */
export const portY = (index: number, count: number) => LABEL_ROW + Math.round(((NODE_SIZE.height - LABEL_ROW) * (index + 1)) / (count + 1));

/** Inputs on the left edge, outputs on the right. */
function handles(node: BoardNode<ArtCard>): Array<NodeHandle> {
  const { inputs, outputs } = KINDS[node.kind];
  const side = (ports: ReadonlyArray<{ id: string }>, type: "target" | "source", x: number, position: Position) =>
    ports.map((port, i): NodeHandle => ({
      id: port.id,
      type,
      position,
      x,
      y: portY(i, ports.length) - HANDLE / 2,
      width: HANDLE,
      height: HANDLE,
    }));
  return [...side(inputs, "target", -HANDLE / 2, Position.Left), ...side(outputs, "source", NODE_SIZE.width - HANDLE / 2, Position.Right)];
}

function toFlowNode(node: BoardNode<ArtCard>, selected: boolean, card: CardData): BoardFlowNode {
  const shared = {
    id: node.id,
    position: node.position,
    width: NODE_SIZE.width,
    height: NODE_SIZE.height,
    // Dragging reads `measured`, and a rebuilt node is never measured again: its element keeps its size.
    measured: { width: NODE_SIZE.width, height: NODE_SIZE.height },
    handles: handles(node),
    selected,
    ariaLabel: node.data.title,
  };
  switch (node.kind) {
    case "art":
      return { ...shared, type: "art", data: { art: node.data, ...card } };
    case "style":
      return { ...shared, type: "style", data: { style: node.data, ...card } };
  }
}

function wire(doc: ViewDoc, edge: Edge): WireData {
  const input = inputSpec(doc.nodes[edge.to.node], edge.to.port);
  const tint = input ? tintOf(input) : "art";
  const lineage = input?.fixed === true;
  return { tint, label: lineage ? null : edge.to.port, dashed: !lineage && tint === "art" };
}

function toFlowEdge(doc: ViewDoc, edge: Edge): WireFlowEdge {
  return {
    id: edge.id,
    type: "wire",
    source: edge.from.node,
    sourceHandle: edge.from.port,
    target: edge.to.node,
    targetHandle: edge.to.port,
    data: wire(doc, edge),
    selectable: false,
    deletable: false,
    focusable: false,
  };
}

function wiredPorts(doc: ViewDoc): Map<NodeId, Set<string>> {
  const wired = new Map<NodeId, Set<string>>();
  const mark = (node: NodeId, port: string) => wired.set(node, (wired.get(node) ?? new Set<string>()).add(port));
  for (const edge of doc.edges) {
    mark(edge.from.node, edge.from.port);
    mark(edge.to.node, edge.to.port);
  }
  return wired;
}

const sameList = (a: ReadonlyArray<string>, b: ReadonlyArray<string>) => a.length === b.length && a.every((x, i) => x === b[i]);

/** A mapping that remembers its last answers, so unchanged nodes and edges keep their identity. */
export function createFlowMapping() {
  const nodes = new WeakMap<BoardNode<ArtCard>, BoardFlowNode>();
  // An edge's wire never changes: a node keeps its kind, so its ports keep their types.
  const edges = new WeakMap<Edge, WireFlowEdge>();
  return {
    nodes(doc: ViewDoc, selected: ReadonlyArray<NodeId>, attached: ReadonlyArray<NodeId>): Array<BoardFlowNode> {
      const wired = wiredPorts(doc);
      const behind = slotsByNode(doc);
      const chosen = new Set(selected);
      return Object.values(doc.nodes).map((node) => {
        const isSelected = chosen.has(node.id);
        const { inputs, outputs } = KINDS[node.kind];
        const card = {
          attached: attached.includes(node.id),
          wired: [...inputs, ...outputs].flatMap((p) => (wired.get(node.id)?.has(p.id) ? [p.id] : [])),
          slots: behind.get(node.id) ?? NO_SLOTS,
        };
        let flow = nodes.get(node);
        if (flow?.selected !== isSelected || flow.data.attached !== card.attached || !sameList(flow.data.wired, card.wired) || !sameList(flow.data.slots, card.slots)) {
          flow = toFlowNode(node, isSelected, card);
          nodes.set(node, flow);
        }
        return flow;
      });
    },
    edges(doc: ViewDoc): Array<WireFlowEdge> {
      return doc.edges.map((edge) => {
        let flow = edges.get(edge);
        if (!flow) {
          flow = toFlowEdge(doc, edge);
          edges.set(edge, flow);
        }
        return flow;
      });
    },
  };
}
