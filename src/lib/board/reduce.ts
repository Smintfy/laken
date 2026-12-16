// Every change to the board document goes through here. Async work (a build, a step of Claude's)
// may finish after its node was removed, so moving or patching a missing node does nothing.
// Anything that would corrupt the document throws.
import { KINDS, exportFolderSchema } from "./doc.ts";
import type { ArtData, ArtStructure, BoardDoc, BoardNode, Edge, EdgeId, NodeId, Position, Slot, SlotName, StyleData } from "./doc.ts";
import { baseOf, canConnect, inputTaken } from "./graph.ts";
import { findSlot, keepCopies, withSlot } from "./slots.ts";
import { builtOn } from "./thread.ts";

export type BoardAction =
  | { type: "board/rename"; title: string }
  /** The only way to wire a fixed input: together with the node it belongs to. Every edge leads into the node. */
  | { type: "node/add"; node: BoardNode; edges?: ReadonlyArray<Edge> }
  | { type: "node/move"; id: NodeId; position: Position }
  /** Art only. Undo leaves art as it is, but takes back what a node was built on together with its edges, and whether it is a component. */
  | { type: "art/patch"; id: NodeId; patch: Partial<Omit<ArtData, keyof ArtStructure>> }
  | { type: "art/component"; id: NodeId; component: boolean }
  | { type: "style/patch"; id: NodeId; patch: Partial<StyleData> }
  /** Takes the node and every edge that touches it, and nothing else. Each node made from it keeps the conversation it was built on. */
  | { type: "node/remove"; id: NodeId }
  | { type: "edge/add"; edge: Edge }
  | { type: "edge/remove"; id: EdgeId }
  /** An empty slot. Throws when a slot of the name in another case is there: on a case-blind disk both would write one file. */
  | { type: "slot/add"; name: SlotName }
  /** Makes the slot when it is missing, and takes the place of any other art in it. Throws unless `node` is an art node on the board. */
  | { type: "slot/fill"; name: SlotName; node: NodeId; asset: string }
  | { type: "slot/clear"; name: SlotName }
  | { type: "slot/remove"; name: SlotName }
  /** Throws when `to` names another slot, ignoring case. */
  | { type: "slot/rename"; name: SlotName; to: SlotName }
  /** Throws unless `folder` is "" or a relative path of file names. */
  | { type: "export/folder"; folder: string };

/** A change to the Assets panel's slots. */
export type SlotAction = Extract<BoardAction, { type: `slot/${string}` }>;

function checkNewEdge(doc: BoardDoc, edge: Edge): void {
  if (doc.edges.some((e) => e.id === edge.id)) { throw new Error(`edge ${edge.id} is already on the board`); }
  const from = doc.nodes[edge.from.node], to = doc.nodes[edge.to.node];
  if (!from || !to) { throw new Error(`edge ${edge.id} names a node that is not on the board`); }
  const output = KINDS[from.kind].outputs.find((o) => o.id === edge.from.port);
  const input = KINDS[to.kind].inputs.find((i) => i.id === edge.to.port);
  if (!output || !input) { throw new Error(`edge ${edge.id} names a port its node does not have`); }
  if (output.type !== input.type) { throw new Error(`edge ${edge.id} joins ${output.type} to ${input.type}`); }
  if (inputTaken(doc.edges, edge.from, edge.to, input)) { throw new Error(`edge ${edge.id} leads into '${edge.to.port}', which is already connected`); }
}

function withNode(doc: BoardDoc, node: BoardNode): BoardDoc {
  return { ...doc, nodes: { ...doc.nodes, [node.id]: node } };
}

/** Throws unless `name` is free for a slot of its own, or names `slot` itself. */
function checkSlotName(doc: BoardDoc, name: SlotName, slot?: Slot): void {
  const other = findSlot(doc, name);
  if (other && other !== slot) { throw new Error(`slot ${other.name} is already in Assets, and ${name} would write the same files`); }
}

/** `data` with `patch` applied, or null when the patch changes nothing. */
function patched<D extends object>(data: D, patch: Partial<NoInfer<D>>): D | null {
  const before = new Map(Object.entries(data));
  return Object.entries(patch).every(([key, value]) => before.get(key) === value) ? null : { ...data, ...patch };
}

export function reduce(doc: BoardDoc, action: BoardAction): BoardDoc {
  switch (action.type) {
    case "board/rename":
      return action.title === doc.title ? doc : { ...doc, title: action.title };

    case "node/add": {
      const { node, edges = [] } = action;
      if (doc.nodes[node.id]) { throw new Error(`node ${node.id} is already on the board`); }
      const next = withNode(doc, node);
      if (edges.length === 0) { return next; }
      const all = [...next.edges];
      for (const edge of edges) {
        if (edge.to.node !== node.id) { throw new Error(`edge ${edge.id} must lead into the node it is added with`); }
        checkNewEdge({ ...next, edges: all }, edge);
        all.push(edge);
      }
      return { ...next, edges: all };
    }

    case "node/move": {
      const node = doc.nodes[action.id];
      if (!node || (node.position.x === action.position.x && node.position.y === action.position.y)) { return doc; }
      return withNode(doc, { ...node, position: action.position });
    }

    case "art/patch": {
      const node = doc.nodes[action.id];
      if (node?.kind !== "art") { return doc; }
      const data = patched(node.data, action.patch);
      return data ? withNode(doc, { ...node, data }) : doc;
    }

    case "art/component": {
      const node = doc.nodes[action.id];
      if (node?.kind !== "art" || node.data.component === action.component) { return doc; }
      return withNode(doc, { ...node, data: { ...node.data, component: action.component } });
    }

    case "style/patch": {
      const node = doc.nodes[action.id];
      if (node?.kind !== "style") { return doc; }
      const data = patched(node.data, action.patch);
      return data ? withNode(doc, { ...node, data }) : doc;
    }

    case "node/remove": {
      const gone = doc.nodes[action.id];
      if (!gone) { return doc; }
      const nodes: Record<NodeId, BoardNode> = {};
      for (const node of Object.values(doc.nodes)) {
        if (node.id === action.id) { continue; }
        nodes[node.id] = node.kind === "art" && baseOf(doc, node.id) === action.id ? { ...node, data: { ...node.data, inherited: builtOn(doc, node.id) } } : node;
      }
      const edges = doc.edges.filter((e) => e.from.node !== action.id && e.to.node !== action.id);
      return { ...doc, nodes, edges, slots: gone.kind === "art" ? keepCopies(doc.slots, gone) : doc.slots };
    }

    case "edge/add": {
      checkNewEdge(doc, action.edge);
      const check = canConnect(doc, action.edge.from, action.edge.to);
      if (!check.ok) { throw new Error(check.reason); }
      return { ...doc, edges: [...doc.edges, action.edge] };
    }

    case "edge/remove": {
      const edge = doc.edges.find((e) => e.id === action.id);
      if (!edge) { return doc; }
      const target = doc.nodes[edge.to.node];
      if (target && KINDS[target.kind].inputs.find((i) => i.id === edge.to.port)?.fixed) {
        throw new Error(`edge ${edge.id} is a node's lineage; it goes only with the node`);
      }
      return { ...doc, edges: doc.edges.filter((e) => e !== edge) };
    }

    case "slot/add": {
      const slot = findSlot(doc, action.name);
      if (slot?.name === action.name) { return doc; }
      checkSlotName(doc, action.name);
      return { ...doc, slots: withSlot(doc.slots, { name: action.name, fill: null }) };
    }

    case "slot/fill": {
      const { name, node, asset } = action;
      if (doc.nodes[node]?.kind !== "art") { throw new Error(`node ${node} is not an art node on the board`); }
      const slot = findSlot(doc, name);
      if (slot?.name !== name) { checkSlotName(doc, name); }
      if (slot?.fill?.node === node && slot.fill.asset === asset) { return doc; }
      return { ...doc, slots: withSlot(doc.slots, { name, fill: { node, asset, kept: null } }) };
    }

    case "slot/clear": {
      const slot = findSlot(doc, action.name);
      return slot?.fill ? { ...doc, slots: withSlot(doc.slots, { ...slot, fill: null }) } : doc;
    }

    case "slot/remove": {
      const slot = findSlot(doc, action.name);
      return slot ? { ...doc, slots: doc.slots.filter((s) => s !== slot) } : doc;
    }

    case "slot/rename": {
      const slot = findSlot(doc, action.name);
      if (!slot || slot.name === action.to) { return doc; }
      checkSlotName(doc, action.to, slot);
      return { ...doc, slots: withSlot(doc.slots.filter((s) => s !== slot), { ...slot, name: action.to }) };
    }

    case "export/folder": {
      if (!exportFolderSchema.safeParse(action.folder).success) { throw new Error(`${JSON.stringify(action.folder)} is not a folder inside the export folder`); }
      return action.folder === doc.exportFolder ? doc : { ...doc, exportFolder: action.folder };
    }
  }
}
