// React Flow reuses its internal node only when it is handed the same object again, and otherwise
// rebuilds it from that object alone, so an unchanged board node must map to the very same flow
// node, and every flow node must carry its size and handles instead of leaving them to be measured.
import { Position } from "@xyflow/react";
import type { Edge as FlowEdge, Node as FlowNode, NodeHandle } from "@xyflow/react";

import { KINDS, NODE_SIZE } from "../../lib/board/doc.ts";
import type { ArtCard, CardForm, SoundCard, ViewDoc } from "../../lib/board/delta.ts";
import type { BoardNode, Edge, InputSpec, NodeId, NodeKind, PaletteData, PortType, SlotName, StyleData } from "../../lib/board/doc.ts";
import { inputSpec } from "../../lib/board/graph.ts";
import { paletteCheck } from "../../lib/board/palette.ts";
import type { PaletteCheck } from "../../lib/board/palette.ts";
import { slotsByNode } from "../../lib/board/slots.ts";

type CardData = { attached: boolean; wired: ReadonlyArray<string>; slots: ReadonlyArray<SlotName> };

const NO_SLOTS: ReadonlyArray<SlotName> = [];

export type PaletteMark = { check: PaletteCheck; title: string };

const UNLINKED: PaletteMark = { check: { kind: "unlinked" }, title: "" };

export type ArtFlowNode = FlowNode<{ art: ArtCard; mark: PaletteMark } & CardData, "art">;
export type StyleFlowNode = FlowNode<{ style: StyleData } & CardData, "style">;
export type PaletteFlowNode = FlowNode<{ palette: PaletteData; linked: number } & CardData, "palette">;
export type SoundFlowNode = FlowNode<{ sound: SoundCard } & CardData, "sound">;

type Links = { mark: PaletteMark; linked: number };
export type BoardFlowNode = ArtFlowNode | StyleFlowNode | PaletteFlowNode | SoundFlowNode;

export type Tint = PortType | "component";

export const tintOf = (port: Pick<InputSpec, "type" | "template">): Tint => (port.template ? "component" : port.type);

export type WireData = { tint: Tint; label: string | null; dashed: boolean };
export type WireFlowEdge = FlowEdge<WireData, "wire">;

export const LABEL_ROW = 24;

export const CARD_FOOTER = 32;

export const CARD_BODY = { width: NODE_SIZE.art.width - 2, height: NODE_SIZE.art.height - 2 - LABEL_ROW - CARD_FOOTER };

const HANDLE = 8;

export const portY = (kind: NodeKind, index: number, count: number) => LABEL_ROW + Math.round(((NODE_SIZE[kind].height - LABEL_ROW) * (index + 1)) / (count + 1));

function handles(node: BoardNode<CardForm>): Array<NodeHandle> {
  const { inputs, outputs } = KINDS[node.kind];
  const side = (ports: ReadonlyArray<{ id: string }>, type: "target" | "source", x: number, position: Position) =>
    ports.map((port, i): NodeHandle => ({
      id: port.id,
      type,
      position,
      x,
      y: portY(node.kind, i, ports.length) - HANDLE / 2,
      width: HANDLE,
      height: HANDLE,
    }));
  return [...side(inputs, "target", -HANDLE / 2, Position.Left), ...side(outputs, "source", NODE_SIZE[node.kind].width - HANDLE / 2, Position.Right)];
}

function toFlowNode(node: BoardNode<CardForm>, selected: boolean, card: CardData, links: Links): BoardFlowNode {
  const size = NODE_SIZE[node.kind];
  const shared = {
    id: node.id,
    position: node.position,
    width: size.width,
    height: size.height,
    // Dragging reads `measured`, and a rebuilt node is never measured again: its element keeps its size.
    measured: { width: size.width, height: size.height },
    handles: handles(node),
    selected,
    ariaLabel: node.data.title,
  };
  switch (node.kind) {
    case "art":
      return { ...shared, type: "art", data: { art: node.data, mark: links.mark, ...card } };
    case "style":
      return { ...shared, type: "style", data: { style: node.data, ...card } };
    case "palette":
      return { ...shared, type: "palette", data: { palette: node.data, linked: links.linked, ...card } };
    case "sound":
      return { ...shared, type: "sound", data: { sound: node.data, ...card } };
  }
}

function wire(doc: ViewDoc, edge: Edge): WireData {
  const input = inputSpec(doc.nodes[edge.to.node], edge.to.port);
  const tint = input ? tintOf(input) : "art";
  const lineage = input?.lineage === true;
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

function sameCheck(a: PaletteCheck, b: PaletteCheck): boolean {
  if (a.kind === "unlinked" || b.kind === "unlinked") { return a.kind === b.kind; }
  if (a.kind !== b.kind || a.palette !== b.palette) { return false; }
  if (a.kind !== "checked" || b.kind !== "checked") { return true; }
  return a.inside === b.inside && a.more === b.more && a.made === b.made && a.off.length === b.off.length && a.off.every((c, i) => c.hex === b.off[i].hex && c.pixels === b.off[i].pixels);
}

function sameLinks(flow: BoardFlowNode, links: Links): boolean {
  switch (flow.type) {
    case "art": return flow.data.mark.title === links.mark.title && sameCheck(flow.data.mark.check, links.mark.check);
    case "palette": return flow.data.linked === links.linked;
    case "style":
    case "sound": return true;
  }
}

function paletteLinks(doc: ViewDoc): Map<NodeId, NodeId> {
  const links = new Map<NodeId, NodeId>();
  for (const edge of doc.edges) {
    if (edge.to.port === "palette") { links.set(edge.to.node, edge.from.node); }
  }
  return links;
}

function linksOf(doc: ViewDoc, node: BoardNode<CardForm>, palettes: Map<NodeId, NodeId>, linked: Map<NodeId, number>): Links {
  const palette = node.kind === "art" ? palettes.get(node.id) : undefined;
  const from = palette === undefined ? undefined : doc.nodes[palette];
  const mark = from?.kind === "palette" ? { check: paletteCheck(doc, node.id), title: from.data.title } : UNLINKED;
  return { mark, linked: linked.get(node.id) ?? 0 };
}

export function createFlowMapping() {
  const nodes = new WeakMap<BoardNode<CardForm>, BoardFlowNode>();
  const edges = new WeakMap<Edge, WireFlowEdge>();
  return {
    nodes(doc: ViewDoc, selected: ReadonlyArray<NodeId>, attached: ReadonlyArray<NodeId>): Array<BoardFlowNode> {
      const wired = wiredPorts(doc);
      const behind = slotsByNode(doc);
      const chosen = new Set(selected);
      const palettes = paletteLinks(doc);
      const linked = new Map<NodeId, number>();
      for (const palette of palettes.values()) { linked.set(palette, (linked.get(palette) ?? 0) + 1); }
      return Object.values(doc.nodes).map((node) => {
        const isSelected = chosen.has(node.id);
        const { inputs, outputs } = KINDS[node.kind];
        const card = {
          attached: attached.includes(node.id),
          wired: [...inputs, ...outputs].flatMap((p) => (wired.get(node.id)?.has(p.id) ? [p.id] : [])),
          slots: behind.get(node.id) ?? NO_SLOTS,
        };
        const links = linksOf(doc, node, palettes, linked);
        let flow = nodes.get(node);
        if (flow?.selected !== isSelected || flow.data.attached !== card.attached || !sameList(flow.data.wired, card.wired) || !sameList(flow.data.slots, card.slots) || !sameLinks(flow, links)) {
          flow = toFlowNode(node, isSelected, card, links);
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
