import type { Definition } from "@laken/engine/runtime/protocol";
import { ART_FILE } from "../agent/config.ts";
import { paletteCode } from "../agent/palette-note.ts";
import type { ArtNode, BoardDoc, BoardNode, Form, NodeId, NodeKind, NodeOfKind, PageId, PaletteNode, SlotFill, SlotName, SlotTake, SoundNode, StyleNode } from "../board/doc.ts";
import { baseOf } from "../board/graph.ts";
import { findPage } from "../board/pages.ts";
import { linkedArt, linkedPalette, paletteCheck } from "../board/palette.ts";
import type { PaletteCheck } from "../board/palette.ts";
import { revOf } from "../board/revision.ts";
import type { Rev } from "../board/revision.ts";
import type { Run } from "../board/runs.ts";
import { factsLine } from "../board/sound-facts.ts";
import { slotsByNode } from "../board/slots.ts";
import { artStatus, lastPrompt } from "../board/status.ts";
import type { ArtStatus } from "../board/status.ts";
import type { BoardSnapshot } from "../board/agent-board.ts";
import type { Detail } from "./contract.ts";
import type { Prints } from "./memory.ts";

function statusText(status: ArtStatus): string {
  switch (status.kind) {
    case "working":
      return "working";
    case "failed":
      return `failed (retry continues it): ${status.error}`;
    case "stopped":
      return `stopped (before ${status.model} answered; retry continues it)`;
    case "interrupted":
      return `interrupted (Laken stopped before ${status.model} answered; retry continues it)`;
    case "done":
      return "done";
    case "unfinished":
      return `unfinished (${status.model} stopped before its answer)`;
    case "unprompted":
      return "made without a prompt";
  }
}

export function named(node: BoardNode<Form>): string {
  return `${node.kind} ${node.id} ${JSON.stringify(node.data.title)}`;
}

const rounded = (value: number, places: number) => Number(value.toFixed(places));

/** A sound node for look: how its last prompt went when a prompt made it, then its facts and its definition as JSON, or that it is blank. */
export function soundLines(node: SoundNode, status: ArtStatus): Array<string> {
  if (status.kind === "working") { return [`${named(node)}: working.`, "Still working. Call look with wait_seconds to wait for it."]; }
  const { take } = node.data;
  const run = status.kind === "unprompted" ? "" : `${statusText(status)}. `;
  const said = status.kind === "done" ? [`${status.model}: ${status.reply}`] : [];
  if (take !== null) { return [`${named(node)}: ${run}${factsLine(take.facts)}`, ...said, "Its definition:", JSON.stringify(take.definition)]; }
  const fill = status.kind === "unprompted" ? `write_sound with id: ${node.id} writes one, or a prompt from it makes one.` : "A prompt or write_sound from it makes a new sound.";
  return [`${named(node)}: ${run}No sound yet. ${fill}`, ...said];
}

export function artHeader(node: ArtNode, status: ArtStatus, built = node.data.built): string {
  return `${named(node)}: ${statusText(status)}. ${built ? `${built.assets} assets, ${built.errors} errors` : "Not built yet"}.`;
}

export function styleLine(node: StyleNode): string {
  return `${named(node)}: ${JSON.stringify(node.data.text)}`;
}

/** The prompt that made an art or sound node, as the user typed it. Null when no prompt made it, or the prompt was only references. */
export function promptText(node: ArtNode | SoundNode): string | null {
  return lastPrompt(node.data.turn);
}

function clip(text: string, max: number): string {
  const line = text.replaceAll(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
}

export function nodeContext<F extends Form>(doc: BoardDoc<F>, project: { id: string; title: string }, ids: ReadonlyArray<NodeId>): string {
  const lines = ids.flatMap((id) => {
    const node = doc.nodes[id];
    if (!node) { return []; }
    const base = baseOf(doc, id);
    const { x, y } = node.position;
    const page = doc.pages.length > 1 ? ` on page ${JSON.stringify(findPage(doc, node.page)?.title)}` : "";
    const component = node.kind === "art" && node.data.component ? ", a component" : "";
    return [`${node.kind} ${id} ${JSON.stringify(clip(node.data.title, 60))}${page} at (${Math.round(x)}, ${Math.round(y)})${component}${base ? `, made from ${base}` : ""}.`];
  });
  return [`Laken project ${JSON.stringify(project.title)} ${project.id}:`, ...lines].join("\n");
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const COMPACT = { title: 60, text: 80, error: 120 } as const;

export interface BoardQuery {
  detail: Detail;
  search?: string;
  selected?: boolean;
  branch?: NodeId;
  page?: PageId;
  since?: { cursor: string; prints: Prints | "unknown" };
}

/** An art node as one line of read_board. The fields after `errors` come only with full detail. */
interface ArtRecord {
  id: NodeId;
  kind: "art";
  /** Left out while the board has one page. */
  page?: PageId;
  title: string;
  /** A prompt from it makes a new piece that starts from its art, not its next version. */
  component?: true;
  status: ArtStatus["kind"];
  error?: string;
  /** The node it was made from. */
  parent: NodeId | null;
  /** The component it is a new piece of. */
  instanceOf?: NodeId;
  style?: NodeId;
  palette?: NodeId;
  /** Only with `palette`: how many colors its file writes that the palette lacks, or why there is no number. */
  offPalette?: number | "counting" | "unreadable";
  uses?: Array<NodeId>;
  slots?: Array<SlotName>;
  /** The assets and sheets it exports, by name. */
  assets: Array<string>;
  /** Errors in its last build; null before its first. */
  errors: number | null;
  prompt?: string;
  model?: string;
  reply?: string;
  rev?: Rev;
  chars?: number;
  /** Assets named with a leading "_", which others use and the game does not get. */
  parts?: Array<string>;
  /** Its art has changes Laken's model has not read. */
  unseen?: boolean;
  at?: [number, number];
}

interface StyleRecord {
  id: NodeId;
  kind: "style";
  page?: PageId;
  title: string;
  text: string;
  at?: [number, number];
}

interface PaletteRecord {
  id: NodeId;
  kind: "palette";
  page?: PageId;
  title: string;
  colors: number;
  list?: Array<string>;
  at?: [number, number];
}

interface SoundRecord {
  id: NodeId;
  kind: "sound";
  page?: PageId;
  title: string;
  /** How its last prompt went, for a sound with a conversation. */
  status?: ArtStatus["kind"];
  error?: string;
  /** No sound yet: write_sound or a prompt from it fills it. */
  blank?: true;
  seconds?: number;
  /** Some sample of the sound went past full scale and is clamped in its WAV. */
  clips?: true;
  parent?: NodeId;
  style?: NodeId;
  /** The slots it fills, each written as `<slot>.wav`. */
  slots?: Array<SlotName>;
  prompt?: string;
  model?: string;
  reply?: string;
  peak?: number;
  rms?: number;
  at?: [number, number];
}

interface Records {
  art: ArtRecord;
  style: StyleRecord;
  palette: PaletteRecord;
  sound: SoundRecord;
}

export type NodeRecord = Records[NodeKind];

export interface BoardHeader {
  board: string;
  /** In tab order, each with how many nodes it holds, the one the user has open, and those Claude paints on. */
  pages: Array<{ id: PageId; title: string; nodes: number; open?: true; working?: true }>;
  slots: number;
  storage: BoardSnapshot["storage"];
  view: { open: NodeId } | { selected: ReadonlyArray<NodeId> };
  nodes: number;
  shown: number;
  since?: string;
  /** The cursor given was not found, so every node is listed. */
  sinceUnknown?: true;
  removed?: Array<NodeId>;
}

const into = (doc: BoardDoc, id: NodeId, port: string) => doc.edges.filter((e) => e.to.node === id && e.to.port === port).map((e) => e.from.node);

const cut = (text: string, max: number | undefined) => (max === undefined ? text : clip(text, max));

function offPalette(check: PaletteCheck): Pick<ArtRecord, "palette" | "offPalette"> {
  switch (check.kind) {
    case "unlinked":
      return {};
    case "counting":
    case "unreadable":
      return { palette: check.palette, offPalette: check.kind };
    case "checked":
      return { palette: check.palette, offPalette: check.off.length };
  }
}

const SHOWN_OFF = 16;

/** How an art node's colors sit against its palette, as a sentence or a few. Null when it is linked to none. */
export function paletteCheckText<F extends Form>(doc: BoardDoc<F>, node: ArtNode<F>): string | null {
  const check = paletteCheck(doc, node.id);
  const palette = linkedPalette(doc, node.id);
  if (check.kind === "unlinked" || palette === null) { return null; }
  const of = named(palette);
  switch (check.kind) {
    case "counting":
      return `Linked to ${of}, still counting its colors.`;
    case "unreadable":
      return `Linked to ${of}, but its ${ART_FILE} does not load, so its colors are not checked.`;
    case "checked":
      break;
  }
  const { off, inside, made, more } = check;
  const written = off.length + inside;
  const shown = off.slice(0, SHOWN_OFF).map((c) => `${c.hex} (${plural(c.pixels, "pixel")})`);
  const head = off.length > 0 ? `${off.length} of the ${plural(written, "color")} it writes ${off.length === 1 ? "is" : "are"} outside ${of}: ${shown.join(", ")}${off.length > SHOWN_OFF ? ` and ${off.length - SHOWN_OFF} more` : ""}.`
    : written === 0 ? `Linked to ${of}, and it writes no colors to check.`
    : written === 1 ? `Its one color is in ${of}.`
    : `All ${written} colors it writes are in ${of}.`;
  const unchecked = [
    ...(made > 0 ? [`${plural(made, "color")} from lighting, glow, blending or transparency ${made === 1 ? "is" : "are"} not checked.`] : []),
    ...(more > 0 ? [`${plural(more, "more color")} past the limit of 256 ${more === 1 ? "is" : "are"} not checked.`] : []),
  ];
  return [head, ...unchecked].join(" ");
}

export function checkLine<F extends Form>(doc: BoardDoc<F>, node: ArtNode<F>): string | null {
  const text = paletteCheckText(doc, node);
  return text === null ? null : `${named(node)}: ${text}`;
}

/** A palette node for look: its size, the art linked to it, and the two statements a file drawn with it starts with. */
export function paletteLines<F extends Form>(doc: BoardDoc<F>, node: PaletteNode): Array<string> {
  const { colors } = node.data;
  const linked = linkedArt(doc, node.id).length;
  const head = `${named(node)}: ${colors.length === 0 ? "no colors yet" : plural(colors.length, "color")}, ${plural(linked, "art node")} linked.`;
  return colors.length === 0 ? [head] : [head, `A file drawn with it starts with:`, paletteCode(colors)];
}

function artRecord(doc: BoardDoc, node: ArtNode, run: Run | undefined, defined: ReadonlyArray<Definition>, slots: ReadonlyArray<SlotName>, detail: Detail): ArtRecord {
  const compact = detail === "compact" ? COMPACT : undefined;
  const status = artStatus(node.data, run?.state);
  const [instanceOf] = into(doc, node.id, "component");
  const [style] = into(doc, node.id, "style");
  const uses = into(doc, node.id, "uses");
  const record: ArtRecord = {
    id: node.id, kind: "art", page: node.page, title: cut(node.data.title, compact?.title),
    ...(node.data.component && { component: true }),
    status: status.kind,
    ...(status.kind === "failed" && { error: cut(status.error, compact?.error) }),
    parent: baseOf(doc, node.id),
    ...(instanceOf && { instanceOf }),
    ...(style && { style }),
    ...offPalette(paletteCheck(doc, node.id)),
    ...(uses.length > 0 && { uses }),
    ...(slots.length > 0 && { slots: [...slots] }),
    assets: defined.flatMap((d) => (d.part ? [] : [d.name])),
    errors: node.data.built?.errors ?? null,
  };
  if (detail !== "full") { return record; }
  const prompt = promptText(node);
  return {
    ...record,
    ...(prompt !== null && prompt !== node.data.title && { prompt }),
    ...("model" in status && { model: status.model }),
    ...(status.kind === "done" && { reply: status.reply }),
    rev: revOf(node.data.source),
    chars: node.data.source.length,
    parts: defined.flatMap((d) => (d.part ? [d.name] : [])),
    unseen: node.data.unseen,
    at: [Math.round(node.position.x), Math.round(node.position.y)],
  };
}

interface Sources {
  runs: ReadonlyMap<NodeId, Run>;
  definitions: ReadonlyMap<NodeId, ReadonlyArray<Definition>>;
  behind: ReadonlyMap<NodeId, ReadonlyArray<SlotName>>;
}

const RECORD: { [K in NodeKind]: (doc: BoardDoc, node: NodeOfKind<K>, sources: Sources, detail: Detail) => Records[K] } = {
  art: (doc, node, { runs, definitions, behind }, detail) => artRecord(doc, node, runs.get(node.id), definitions.get(node.id) ?? [], behind.get(node.id) ?? [], detail),
  style: (_doc, node, _sources, detail) => {
    const compact = detail === "compact" ? COMPACT : undefined;
    const { x, y } = node.position;
    return { id: node.id, kind: "style", page: node.page, title: cut(node.data.title, compact?.title), text: cut(node.data.text, compact?.text), ...(detail === "full" && { at: [Math.round(x), Math.round(y)] }) };
  },
  sound: (doc, node, { runs, behind }, detail) => {
    const { x, y } = node.position;
    const { title, take } = node.data;
    const compact = detail === "compact" ? COMPACT : undefined;
    const parent = baseOf(doc, node.id);
    const [style] = into(doc, node.id, "style");
    const status = artStatus(node.data, runs.get(node.id)?.state);
    const prompt = promptText(node);
    const slots = behind.get(node.id) ?? [];
    return {
      id: node.id, kind: "sound", page: node.page, title: cut(title, compact?.title),
      ...(status.kind !== "unprompted" && { status: status.kind }),
      ...(status.kind === "failed" && { error: cut(status.error, compact?.error) }),
      ...(take === null ? { blank: true as const } : { seconds: rounded(take.facts.seconds, 3), ...(take.facts.clips && { clips: true as const }) }),
      ...(parent !== null && { parent }),
      ...(style && { style }),
      ...(slots.length > 0 && { slots: [...slots] }),
      ...(detail === "full" && prompt !== null && prompt !== title && { prompt }),
      ...(detail === "full" && "model" in status && { model: status.model }),
      ...(detail === "full" && status.kind === "done" && { reply: status.reply }),
      ...(detail === "full" && take !== null && { peak: rounded(take.facts.peak, 3), rms: rounded(take.facts.rms, 3) }),
      ...(detail === "full" && { at: [Math.round(x), Math.round(y)] }),
    };
  },
  palette: (_doc, node, _sources, detail) => {
    const { x, y } = node.position;
    const { title, colors } = node.data;
    return {
      id: node.id, kind: "palette", page: node.page, title: cut(title, detail === "compact" ? COMPACT.title : undefined), colors: colors.length,
      ...(detail !== "compact" && { list: colors.map((c) => (c.name === "" ? c.hex : `${c.hex} ${c.name}`)) }),
      ...(detail === "full" && { at: [Math.round(x), Math.round(y)] }),
    };
  },
};

function nodeRecord<K extends NodeKind>(doc: BoardDoc, node: NodeOfKind<K>, sources: Sources, detail: Detail): Records[K] {
  return RECORD[node.kind](doc, node, sources, detail);
}

function print(record: NodeRecord): string {
  const { at: _at, ...rest } = record;
  return revOf(JSON.stringify(rest));
}

function treeOrder(doc: BoardDoc): Array<BoardNode> {
  const all = Object.values(doc.nodes);
  const children = Map.groupBy(all, (node) => baseOf(doc, node.id));
  const order: Array<BoardNode> = [];
  const walk = (node: BoardNode) => {
    order.push(node);
    for (const child of children.get(node.id) ?? []) { walk(child); }
  };
  for (const root of children.get(null) ?? []) { walk(root); }
  return order;
}

function branchOf(doc: BoardDoc, id: NodeId): Set<NodeId> {
  const kept = new Set([id]);
  for (const node of treeOrder(doc)) {
    const parent = baseOf(doc, node.id);
    if (parent !== null && kept.has(parent)) { kept.add(node.id); }
  }
  return kept;
}

function pageWhenSeveral(doc: BoardDoc, record: NodeRecord): NodeRecord {
  if (doc.pages.length > 1) { return record; }
  const { page: _page, ...rest } = record;
  return rest;
}

export function readBoard(snapshot: BoardSnapshot, runs: ReadonlyMap<NodeId, Run>, definitions: ReadonlyMap<NodeId, ReadonlyArray<Definition>>, query: BoardQuery): { header: BoardHeader; records: Array<NodeRecord>; prints: Prints } {
  const { doc, view } = snapshot;
  const order = treeOrder(doc);
  const sources: Sources = { runs, definitions, behind: slotsByNode(doc) };
  const full = new Map(order.map((node) => [node.id, nodeRecord(doc, node, sources, "full")]));
  const prints: Prints = new Map([...full].map(([id, record]) => [id, print(record)]));
  const before = query.since?.prints;
  const looking = view.mode === "focus" ? [view.node] : view.selected;
  const branch = query.branch === undefined ? null : branchOf(doc, query.branch);
  const needle = query.search?.toLowerCase();
  const keep = (node: BoardNode) => {
    if (before !== undefined && before !== "unknown" && before.get(node.id) === prints.get(node.id)) { return false; }
    if (query.selected && !looking.includes(node.id)) { return false; }
    if (branch && !branch.has(node.id)) { return false; }
    if (query.page !== undefined && node.page !== query.page) { return false; }
    if (needle === undefined) { return true; }
    const names = node.kind === "art" ? (definitions.get(node.id) ?? []).map((d) => d.name) : [];
    return [node.data.title, ...names].some((text) => text.toLowerCase().includes(needle));
  };
  const records = order.filter(keep).map((node) => pageWhenSeveral(doc, (query.detail === "full" ? full.get(node.id) : undefined) ?? nodeRecord(doc, node, sources, query.detail)));
  const onEach = Map.groupBy(order, (node) => node.page);
  const painting = new Set(order.flatMap((node) => (runs.get(node.id)?.state.status === "working" ? [node.page] : [])));
  const since = query.since;
  const header: BoardHeader = {
    board: doc.title,
    pages: doc.pages.map(({ id, title }) => ({
      id, title, nodes: onEach.get(id)?.length ?? 0,
      ...(id === snapshot.page && { open: true as const }),
      ...(painting.has(id) && { working: true as const }),
    })),
    slots: doc.slots.length,
    storage: snapshot.storage,
    view: view.mode === "focus" ? { open: view.node } : { selected: view.selected },
    nodes: order.length,
    shown: records.length,
    ...(since && { since: since.cursor }),
    ...(since?.prints === "unknown" && { sinceUnknown: true }),
    ...(since && since.prints !== "unknown" && { removed: [...since.prints.keys()].filter((id) => !doc.nodes[id]) }),
  };
  return { header, records, prints };
}

/** What a slot named `slot` holds, for an agent: an asset of art, or a sound and the WAV it writes, from its node or from the copy kept of a deleted one. */
export function fillText<F extends Form>(doc: BoardDoc<F>, fill: SlotFill<SlotTake<F>>, slot: string): string {
  const node = doc.nodes[fill.node];
  if (fill.kind === "sound") {
    if (node?.kind === "sound") { return `${named(node)}, written as ${slot}.wav`; }
    return `the sound of deleted node ${fill.node} ${JSON.stringify(fill.kept?.title ?? "")} (Laken keeps a copy of its WAV), written as ${slot}.wav`;
  }
  if (node?.kind === "art") { return `${fill.asset} of ${named(node)}`; }
  return `${fill.asset} of deleted node ${fill.node} ${JSON.stringify(fill.kept?.title ?? "")} (Laken keeps a copy of its art)`;
}

export function slotsOutline<F extends Form>(doc: BoardDoc<F>, runs: ReadonlyMap<NodeId, Run>): string {
  const filled = doc.slots.filter((slot) => slot.fill !== null).length;
  const counts = doc.slots.length === 0 ? "no slots yet" : `${plural(doc.slots.length, "slot")}, ${filled} filled, ${doc.slots.length - filled} empty`;
  const folder = doc.exportFolder === "" ? "LAKEN_EXPORT_DIR itself" : `${doc.exportFolder}, inside LAKEN_EXPORT_DIR`;
  const lines = doc.slots.map(({ name, kind, fill }) => {
    if (fill === null) { return `${name} (${kind}): empty.`; }
    const working = runs.get(fill.node)?.state.status !== "working" ? "" : fill.kind === "art" ? ", which is still painting" : ", which is still working";
    return `${name} (${kind}): ${fillText(doc, fill, name)}${working}.`;
  });
  return [`Assets of ${JSON.stringify(doc.title)}: ${counts}. Export folder: ${folder}.`, ...lines].join("\n");
}
