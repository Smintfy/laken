import { KINDS, exportFolderSchema } from "./doc.ts";
import type { ArtData, ArtStructure, BoardDoc, BoardNode, Edge, EdgeId, NodeId, Page, PageId, PaletteData, Position, RunRecord, Said, Slot, SlotFill, SlotKind, SlotName, SoundTake, StyleData } from "./doc.ts";
import { canConnect, inputSpec, inputTaken, reaches } from "./graph.ts";
import { findPage } from "./pages.ts";
import { emptySlot, filledSlot, fillTarget, findSlot, keepCopies, withSlot } from "./slots.ts";
import { builtOn } from "./thread.ts";

export type BoardAction =
  | { type: "board/rename"; title: string }
  | { type: "node/add"; node: BoardNode; edges?: ReadonlyArray<Edge> }
  | { type: "node/move"; id: NodeId; position: Position }
  | { type: "art/patch"; id: NodeId; patch: Partial<Omit<ArtData, keyof ArtStructure>> }
  | { type: "run/patch"; id: NodeId; patch: Partial<Pick<Said, "turn">> & { lastRun?: RunRecord } }
  | { type: "art/sound"; id: NodeId }
  | { type: "art/component"; id: NodeId; component: boolean }
  | { type: "style/patch"; id: NodeId; patch: Partial<StyleData> }
  | { type: "palette/patch"; id: NodeId; patch: Partial<PaletteData> }
  | { type: "sound/rename"; id: NodeId; title: string }
  | { type: "sound/take"; id: NodeId; take: SoundTake }
  | { type: "node/remove"; id: NodeId }
  | { type: "node/page"; page: PageId; nodes: ReadonlyArray<{ id: NodeId; position: Position }> }
  | { type: "page/add"; page: Page }
  | { type: "page/rename"; id: PageId; title: string }
  | { type: "page/remove"; id: PageId }
  | { type: "edge/add"; edge: Edge }
  | { type: "edge/remove"; id: EdgeId }
  | { type: "slot/add"; name: SlotName; kind: SlotKind }
  | { type: "slot/fill"; name: SlotName; node: NodeId; asset?: string }
  | { type: "slot/clear"; name: SlotName; kind: SlotKind }
  | { type: "slot/remove"; name: SlotName; kind: SlotKind }
  | { type: "slot/rename"; name: SlotName; kind: SlotKind; to: SlotName }
  | { type: "export/folder"; folder: string };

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
  if (from.page !== to.page) { throw new Error(`edge ${edge.id} joins page ${from.page} to page ${to.page}`); }
  if (reaches(doc.edges, edge.to.node, edge.from.node)) { throw new Error(`edge ${edge.id} would make a loop`); }
}

function cutEdges(doc: BoardDoc, cut: (edge: Edge) => boolean): BoardDoc {
  const gone = new Set(doc.edges.filter(cut));
  if (gone.size === 0) { return doc; }
  const nodes = { ...doc.nodes };
  for (const edge of gone) {
    const node = doc.nodes[edge.to.node];
    if (!inputSpec(node, edge.to.port)?.lineage) { continue; }
    const inherited = builtOn(doc, node.id);
    if (node.kind === "art") { nodes[node.id] = { ...node, data: { ...node.data, inherited } }; }
    if (node.kind === "sound") { nodes[node.id] = { ...node, data: { ...node.data, inherited } }; }
  }
  return { ...doc, nodes, edges: doc.edges.filter((e) => !gone.has(e)) };
}

export function cutAcrossPages(doc: BoardDoc): BoardDoc {
  return cutEdges(doc, (e) => doc.nodes[e.from.node].page !== doc.nodes[e.to.node].page);
}

function withNode(doc: BoardDoc, node: BoardNode): BoardDoc {
  return { ...doc, nodes: { ...doc.nodes, [node.id]: node } };
}

function checkSlotName(doc: BoardDoc, name: SlotName, kind: SlotKind, slot?: Slot): void {
  const other = findSlot(doc, name, kind);
  if (other && other !== slot) { throw new Error(`${kind} slot ${other.name} is already in Assets, and ${name} would write the same files`); }
}

/** The fill node `id` gives a slot: art names one of its assets, and a sound, which is one file, names none and must hold a take. */
function fillFor(doc: BoardDoc, id: NodeId, asset: string | undefined): SlotFill {
  const node = doc.nodes[id];
  if (node?.kind === "art") {
    if (asset === undefined) { throw new Error(`art ${id} fills a slot with one of its assets, and none was named`); }
    return { kind: "art", node: id, asset, kept: null };
  }
  if (node?.kind !== "sound") { throw new Error(`node ${id} is not an art or sound node on the board`); }
  if (asset !== undefined) { throw new Error(`sound ${id} is one file and has no asset ${asset}`); }
  if (node.data.take === null) { throw new Error(`sound ${id} holds no sound yet`); }
  return { kind: "sound", node: id, kept: null };
}

function patched<D extends object>(data: D, patch: Partial<NoInfer<D>>): D | null {
  const before = new Map(Object.entries(data));
  return Object.entries(patch).every(([key, value]) => before.get(key) === value) ? null : { ...data, ...patch };
}

/** Why art `id` cannot become a sound, or null: it holds something a sound cannot keep. */
export function keepsArt(doc: BoardDoc, id: NodeId): string | null {
  const node = doc.nodes[id];
  if (node?.kind !== "art") { return "it is not an art node on the board"; }
  const { source, versions, component } = node.data;
  return source !== "" ? "it has art"
    : versions.length > 0 ? "it keeps versions"
    : component ? "it is a component"
    : doc.slots.some((slot) => slot.fill?.node === id) ? "it fills a slot"
    : doc.edges.some((e) => e.from.node === id || (e.to.node === id && e.to.port !== "style")) ? "it is linked to other nodes"
    : null;
}

/**
 * The blank sound a run turns blank art `id` into, keeping its id, page, place, title and conversation.
 * Only art that holds nothing a sound cannot keep turns: no source or versions, not a component, in
 * no slot, and wired to nothing but a style.
 */
function soundFrom(doc: BoardDoc, id: NodeId): BoardNode {
  const why = keepsArt(doc, id);
  const node = doc.nodes[id];
  if (why !== null || node?.kind !== "art") { throw new Error(`art ${id} cannot become a sound: ${why ?? "it is not art"}`); }
  const { title, turn, inherited, lastRun } = node.data;
  return { id, kind: "sound", page: node.page, position: node.position, data: { title, take: null, lastRun, turn, inherited } };
}

export function reduce(doc: BoardDoc, action: BoardAction): BoardDoc {
  switch (action.type) {
    case "board/rename":
      return action.title === doc.title ? doc : { ...doc, title: action.title };

    case "node/add": {
      const { node, edges = [] } = action;
      if (doc.nodes[node.id]) { throw new Error(`node ${node.id} is already on the board`); }
      if (!findPage(doc, node.page)) { throw new Error(`node ${node.id} is on page ${node.page}, which is not on the board`); }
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

    case "run/patch": {
      const node = doc.nodes[action.id];
      if (node?.kind === "art") {
        const data = patched(node.data, action.patch);
        return data ? withNode(doc, { ...node, data }) : doc;
      }
      if (node?.kind === "sound") {
        const data = patched(node.data, action.patch);
        return data ? withNode(doc, { ...node, data }) : doc;
      }
      return doc;
    }

    case "art/sound":
      return withNode(doc, soundFrom(doc, action.id));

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

    case "palette/patch": {
      const node = doc.nodes[action.id];
      if (node?.kind !== "palette") { return doc; }
      const data = patched(node.data, action.patch);
      return data ? withNode(doc, { ...node, data }) : doc;
    }

    case "sound/rename": {
      const node = doc.nodes[action.id];
      if (node?.kind !== "sound" || node.data.title === action.title) { return doc; }
      return withNode(doc, { ...node, data: { ...node.data, title: action.title } });
    }

    case "sound/take": {
      const node = doc.nodes[action.id];
      if (node?.kind !== "sound") { throw new Error(`node ${action.id} is not a sound node on the board`); }
      return node.data.take === action.take ? doc : withNode(doc, { ...node, data: { ...node.data, take: action.take } });
    }

    case "node/remove": {
      const gone = doc.nodes[action.id];
      if (!gone) { return doc; }
      const cut = cutEdges(doc, (e) => e.from.node === action.id || e.to.node === action.id);
      const nodes: Record<NodeId, BoardNode> = {};
      for (const node of Object.values(cut.nodes)) { if (node.id !== action.id) { nodes[node.id] = node; } }
      return { ...cut, nodes, slots: keepCopies(doc.slots, gone) };
    }

    case "node/page": {
      if (!findPage(doc, action.page)) { throw new Error(`page ${action.page} is not on the board`); }
      const nodes = { ...doc.nodes };
      for (const { id, position } of action.nodes) {
        const node = doc.nodes[id];
        if (node && (node.page !== action.page || node.position.x !== position.x || node.position.y !== position.y)) { nodes[id] = { ...node, page: action.page, position }; }
      }
      if (action.nodes.every(({ id }) => nodes[id] === doc.nodes[id])) { return doc; }
      return cutAcrossPages({ ...doc, nodes });
    }

    case "page/add": {
      if (findPage(doc, action.page.id)) { throw new Error(`page ${action.page.id} is already on the board`); }
      return { ...doc, pages: [...doc.pages, action.page] };
    }

    case "page/rename": {
      const page = findPage(doc, action.id);
      if (!page || page.title === action.title) { return doc; }
      return { ...doc, pages: doc.pages.map((p) => (p === page ? { ...p, title: action.title } : p)) };
    }

    case "page/remove": {
      if (!findPage(doc, action.id)) { return doc; }
      if (doc.pages.length === 1) { throw new Error(`page ${action.id} is the board's only page`); }
      const left = Object.values(doc.nodes).filter((n) => n.page === action.id).reduce((next, node) => reduce(next, { type: "node/remove", id: node.id }), doc);
      return { ...left, pages: left.pages.filter((p) => p.id !== action.id) };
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
      if (target && KINDS[target.kind].inputs.find((i) => i.id === edge.to.port)?.lineage) {
        throw new Error(`edge ${edge.id} is a node's lineage; it goes only with the node`);
      }
      return { ...doc, edges: doc.edges.filter((e) => e !== edge) };
    }

    case "slot/add": {
      const slot = findSlot(doc, action.name, action.kind);
      if (slot?.name === action.name) { return doc; }
      checkSlotName(doc, action.name, action.kind);
      return { ...doc, slots: withSlot(doc.slots, emptySlot(action.name, action.kind)) };
    }

    case "slot/fill": {
      const { name, node: id, asset } = action;
      const fill = fillFor(doc, id, asset);
      const slot = fillTarget(doc, name, fill.kind);
      if (slot !== undefined && slot.name !== name) { throw new Error(`${name} names ${slot.kind} slot ${slot.name} in another case`); }
      if (slot?.fill?.node === id && (slot.fill.kind === "sound" || slot.fill.asset === asset)) { return doc; }
      return { ...doc, slots: withSlot(doc.slots.filter((s) => s !== slot), filledSlot(name, fill)) };
    }

    case "slot/clear": {
      const slot = findSlot(doc, action.name, action.kind);
      return slot?.fill ? { ...doc, slots: withSlot(doc.slots, emptySlot(slot.name, slot.kind)) } : doc;
    }

    case "slot/remove": {
      const slot = findSlot(doc, action.name, action.kind);
      return slot ? { ...doc, slots: doc.slots.filter((s) => s !== slot) } : doc;
    }

    case "slot/rename": {
      const slot = findSlot(doc, action.name, action.kind);
      if (!slot || slot.name === action.to) { return doc; }
      checkSlotName(doc, action.to, slot.kind, slot);
      return { ...doc, slots: withSlot(doc.slots.filter((s) => s !== slot), { ...slot, name: action.to }) };
    }

    case "export/folder": {
      if (!exportFolderSchema.safeParse(action.folder).success) { throw new Error(`${JSON.stringify(action.folder)} is not a folder inside the export folder`); }
      return action.folder === doc.exportFolder ? doc : { ...doc, exportFolder: action.folder };
    }
  }
}
