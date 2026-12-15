// The board document as React Flow nodes and edges. React Flow reuses its internal node only when
// it is handed the same object again, and otherwise rebuilds it from that object alone, so an
// unchanged board node must map to the very same flow node, and every flow node must carry its
// size and handles instead of leaving them to be measured.
import { Position } from "@xyflow/react";
import type { Edge as FlowEdge, Node as FlowNode, NodeHandle } from "@xyflow/react";

import { KINDS, NODE_SIZE } from "../../lib/board/doc.ts";
import type { ArtData, BoardDoc, BoardNode, Edge, NodeId, StyleData } from "../../lib/board/doc.ts";

/** What every card shows besides its node: whether the next prompt brings it in, and the ports an edge uses, which are the only ones drawn. */
type CardData = { attached: boolean; wired: ReadonlyArray<string> };

export type ArtFlowNode = FlowNode<{ art: ArtData } & CardData, "art">;
export type StyleFlowNode = FlowNode<{ style: StyleData } & CardData, "style">;
export type BoardFlowNode = ArtFlowNode | StyleFlowNode;

/** Matches `.react-flow__handle` in the library's stylesheet. */
const HANDLE = 6;

/** How far down a side `length` long port `index` of `count` sits: each side spaces its ports evenly. */
export const portOffset = (length: number, index: number, count: number) => (length * (index + 1)) / (count + 1);

/** Inputs on the left edge, outputs on the right. */
function handles(node: BoardNode): Array<NodeHandle> {
  const { inputs, outputs } = KINDS[node.kind];
  const side = (ports: ReadonlyArray<{ id: string }>, type: "target" | "source", x: number, position: Position) =>
    ports.map((port, i): NodeHandle => ({
      id: port.id,
      type,
      position,
      x,
      y: portOffset(NODE_SIZE.height, i, ports.length) - HANDLE / 2,
      width: HANDLE,
      height: HANDLE,
    }));
  return [...side(inputs, "target", -HANDLE / 2, Position.Left), ...side(outputs, "source", NODE_SIZE.width - HANDLE / 2, Position.Right)];
}

function toFlowNode(node: BoardNode, selected: boolean, card: CardData): BoardFlowNode {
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

function toFlowEdge(edge: Edge): FlowEdge {
  return {
    id: edge.id,
    source: edge.from.node,
    sourceHandle: edge.from.port,
    target: edge.to.node,
    targetHandle: edge.to.port,
    selectable: false,
    deletable: false,
    focusable: false,
  };
}

function wiredPorts(doc: BoardDoc): Map<NodeId, Set<string>> {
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
  const nodes = new WeakMap<BoardNode, BoardFlowNode>();
  const edges = new WeakMap<Edge, FlowEdge>();
  return {
    nodes(doc: BoardDoc, selected: ReadonlyArray<NodeId>, attached: ReadonlyArray<NodeId>): Array<BoardFlowNode> {
      const wired = wiredPorts(doc);
      const chosen = new Set(selected);
      return Object.values(doc.nodes).map((node) => {
        const isSelected = chosen.has(node.id);
        const { inputs, outputs } = KINDS[node.kind];
        const card = { attached: attached.includes(node.id), wired: [...inputs, ...outputs].flatMap((p) => (wired.get(node.id)?.has(p.id) ? [p.id] : [])) };
        let flow = nodes.get(node);
        if (flow?.selected !== isSelected || flow.data.attached !== card.attached || !sameList(flow.data.wired, card.wired)) {
          flow = toFlowNode(node, isSelected, card);
          nodes.set(node, flow);
        }
        return flow;
      });
    },
    edges(doc: BoardDoc): Array<FlowEdge> {
      return doc.edges.map((edge) => {
        let flow = edges.get(edge);
        if (!flow) {
          flow = toFlowEdge(edge);
          edges.set(edge, flow);
        }
        return flow;
      });
    },
  };
}
