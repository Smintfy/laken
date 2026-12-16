// The board as an outside agent reads it: plain lines of text, one per node. Pure functions of the
// board's snapshot and its runs.
import { DEFAULT_MODEL, MODELS, isModelId } from "../agent/models.ts";
import type { StudioUIMessage } from "../agent/tools.ts";
import type { ArtNode, BoardDoc, BoardNode, NodeId, SlotFill, SlotName, StyleNode } from "../board/doc.ts";
import { baseOf } from "../board/graph.ts";
import type { Run } from "../board/runs.ts";
import { slotsByNode } from "../board/slots.ts";
import type { BoardSnapshot } from "../board/store.ts";

/** Where an art node stands. Derived from its run and its turn; nothing more is stored. */
export type ArtStatus =
  | { kind: "working" }
  | { kind: "failed"; error: string }
  /** `model` names the model that answered, as the composer's menu does. */
  | { kind: "done"; model: string; reply: string }
  /** No run, and the turn has no answer at its end: the model was stopped, or the tab reloaded mid-run. */
  | { kind: "unfinished"; model: string }
  /** Made by hand, or a copy: no prompt made it. */
  | { kind: "unprompted" };

/**
 * The model a turn was sent to, by its menu label; by the id it was stored under when Laken no
 * longer offers that model. A prompt from before Laken offered a choice went to Claude.
 */
function turnModel(turn: ReadonlyArray<StudioUIMessage>): string {
  const model = turn.findLast((m) => m.role === "user")?.metadata?.model ?? DEFAULT_MODEL;
  return isModelId(model) ? MODELS[model].label : model;
}

/** The text the model ends its turn on: the text parts after its last tool call or other step. Null when there are none. */
function finalReply(turn: ReadonlyArray<StudioUIMessage>): string | null {
  const parts = turn.findLast((m) => m.role === "assistant")?.parts ?? [];
  const reply = parts.slice(parts.findLastIndex((p) => p.type !== "text") + 1).map((p) => (p.type === "text" ? p.text : "")).join("").trim();
  return reply === "" ? null : reply;
}

export function artStatus(node: ArtNode, run: Run | undefined): ArtStatus {
  if (run) { return run.state.status === "working" ? { kind: "working" } : { kind: "failed", error: run.state.error }; }
  if (node.data.turn.length === 0) { return { kind: "unprompted" }; }
  const reply = finalReply(node.data.turn);
  const model = turnModel(node.data.turn);
  return reply === null ? { kind: "unfinished", model } : { kind: "done", model, reply };
}

function statusText(status: ArtStatus): string {
  switch (status.kind) {
    case "working":
      return "working";
    case "failed":
      return `failed: ${status.error}`;
    case "done":
      return "done";
    case "unfinished":
      return `unfinished (${status.model} stopped before its answer)`;
    case "unprompted":
      return "made without a prompt";
  }
}

/** A node as other lines name it: kind, id and title. */
export function named(node: BoardNode): string {
  return `${node.kind} ${node.id} ${JSON.stringify(node.data.title)}`;
}

/** The first line about an art node: what it is, where it stands, and what its last build made. */
export function artHeader(node: ArtNode, status: ArtStatus, built = node.data.built): string {
  return `${named(node)}: ${statusText(status)}. ${built ? `${built.assets} assets, ${built.errors} errors` : "Not built yet"}.`;
}

export function styleLine(node: StyleNode): string {
  return `${named(node)}: ${JSON.stringify(node.data.text)}`;
}

/** The prompt that made an art node, as the user typed it. Null when no prompt made it, or the prompt was only references. */
export function promptText(node: ArtNode): string | null {
  const parts = node.data.turn.findLast((m) => m.role === "user")?.parts ?? [];
  const text = parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n").trim();
  return text === "" ? null : text;
}

/** `text` on one line, cut to `max` characters. */
function clip(text: string, max: number): string {
  const line = text.replaceAll(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
}

/**
 * The nodes `ids`, named for an outside agent the user hands them to: the project they are in,
 * then one short line per node with its kind, id, title, place on the board and the node it was made from.
 */
export function nodeContext(doc: BoardDoc, project: { id: string; title: string }, ids: ReadonlyArray<NodeId>): string {
  const lines = ids.flatMap((id) => {
    const node = doc.nodes[id];
    if (!node) { return []; }
    const base = baseOf(doc, id);
    const { x, y } = node.position;
    return [`${node.kind} ${id} ${JSON.stringify(clip(node.data.title, 60))} at (${Math.round(x)}, ${Math.round(y)})${base ? `, made from ${base}` : ""}.`];
  });
  return [`Laken project ${JSON.stringify(project.title)} ${project.id}:`, ...lines].join("\n");
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Where the board stands with the user: what is open or selected. */
function viewLine({ view, doc }: BoardSnapshot): string {
  if (view.mode === "focus") { return `Open: ${named(doc.nodes[view.node])}.`; }
  return view.selected.length === 0 ? "Nothing is selected." : `Selected: ${view.selected.join(", ")}.`;
}

const STORAGE: Record<BoardSnapshot["storage"], string> = {
  ok: "Saved.",
  unreadable: "Not saved: the stored board could not be read, so nothing is saved over it.",
  failing: "The last save failed. The next change tries again.",
};

/** The edges into `id`'s input `port`, by the node they come from. */
const into = (doc: BoardDoc, id: NodeId, port: string) => doc.edges.filter((e) => e.to.node === id && e.to.port === port).map((e) => e.from.node);

function nodeLine(doc: BoardDoc, node: BoardNode, runs: ReadonlyMap<NodeId, Run>, behind: ReadonlyMap<NodeId, ReadonlyArray<SlotName>>): string {
  if (node.kind === "style") { return styleLine(node); }
  const [style] = into(doc, node.id, "style");
  const uses = into(doc, node.id, "uses");
  const slots = behind.get(node.id) ?? [];
  return [
    artHeader(node, artStatus(node, runs.get(node.id))),
    ...(style ? [`Style ${style}.`] : []),
    ...(uses.length ? [`Uses ${uses.join(", ")}.`] : []),
    ...(slots.length ? [`In Assets as ${slots.join(", ")}.`] : []),
  ].join(" ");
}

/** The whole board: its title, slots and save state, what the user looks at, then every node, each under the one it was made from. */
export function outline(snapshot: BoardSnapshot, runs: ReadonlyMap<NodeId, Run>): string {
  const { doc } = snapshot;
  const all = Object.values(doc.nodes);
  const slots = doc.slots.length === 0 ? "" : `, ${plural(doc.slots.length, "slot")} in Assets`;
  const lines = [
    `Board ${JSON.stringify(doc.title)}: ${all.length === 0 ? "no nodes yet" : plural(all.length, "node")}${slots}. ${STORAGE[snapshot.storage]}`,
    viewLine(snapshot),
  ];
  const behind = slotsByNode(doc);
  const children = Map.groupBy(all, (node) => baseOf(doc, node.id));
  const walk = (node: BoardNode, depth: number) => {
    lines.push(`${"  ".repeat(depth)}${nodeLine(doc, node, runs, behind)}`);
    for (const child of children.get(node.id) ?? []) { walk(child, depth + 1); }
  };
  for (const root of children.get(null) ?? []) { walk(root, 0); }
  return lines.join("\n");
}

/** What fills a slot: an asset or sheet of an art node on the board, or of a deleted node whose art the slot keeps. */
export function fillText(doc: BoardDoc, fill: SlotFill): string {
  const node = doc.nodes[fill.node];
  if (node?.kind === "art") { return `${fill.asset} of ${named(node)}`; }
  return `${fill.asset} of deleted node ${fill.node} ${JSON.stringify(fill.kept?.title ?? "")} (Laken keeps a copy of its art)`;
}

/** The Assets panel: how many slots, where they export to, then one line per slot with what fills it. */
export function slotsOutline(doc: BoardDoc, runs: ReadonlyMap<NodeId, Run>): string {
  const filled = doc.slots.filter((slot) => slot.fill !== null).length;
  const counts = doc.slots.length === 0 ? "no slots yet" : `${plural(doc.slots.length, "slot")}, ${filled} filled, ${doc.slots.length - filled} empty`;
  const folder = doc.exportFolder === "" ? "LAKEN_EXPORT_DIR itself" : `${doc.exportFolder}, inside LAKEN_EXPORT_DIR`;
  const lines = doc.slots.map(({ name, fill }) => {
    if (fill === null) { return `${name}: empty.`; }
    const painting = runs.get(fill.node)?.state.status === "working" ? ", which is still painting" : "";
    return `${name}: ${fillText(doc, fill)}${painting}.`;
  });
  return [`Assets of ${JSON.stringify(doc.title)}: ${counts}. Export folder: ${folder}.`, ...lines].join("\n");
}
