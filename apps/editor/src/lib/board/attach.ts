import { MAX_ATTACHED_NODES } from "../agent/config.ts";
import type { BoardDoc, BoardNode, Form, NodeId, NodeKind, PageId, PaletteNode } from "./doc.ts";
import { findPage } from "./pages.ts";
import { linkedPalette } from "./palette.ts";
import type { PromptKind } from "./prompt-kind.ts";

const ONE_PER_PROMPT: Record<NodeKind, boolean> = { art: false, style: true, palette: true, sound: true };

const UNHEARD = "a sound node cannot be brought into a prompt";

const fromSound = <F extends Form>(doc: BoardDoc<F>, from: NodeId | null) => from !== null && doc.nodes[from]?.kind === "sound";

/** A prompt for a sound brings in a style and nothing else. */
const broughtToSound = (kind: NodeKind) => kind === "style";

const sentFromKind = <F extends Form>(doc: BoardDoc<F>, from: NodeId | null, kind: NodeKind) => ONE_PER_PROMPT[kind] && from !== null && doc.nodes[from]?.kind === kind;

const attachedOnPage = <F extends Form>(doc: BoardDoc<F>, attached: ReadonlyArray<NodeId>, page: PageId) => attached.filter((id) => doc.nodes[id]?.page === page);

export function toggleAttached<F extends Form>(doc: BoardDoc<F>, from: NodeId | null, attached: ReadonlyArray<NodeId>, id: NodeId, page: PageId): Array<NodeId> {
  const here = attachedOnPage(doc, attached, page);
  if (here.includes(id)) { return here.filter((a) => a !== id); }
  const node = doc.nodes[id];
  if (node?.page !== page || node.kind === "sound" || id === from || sentFromKind(doc, from, node.kind) || (fromSound(doc, from) && !broughtToSound(node.kind))) { return here; }
  const kept = ONE_PER_PROMPT[node.kind] ? here.filter((a) => doc.nodes[a]?.kind !== node.kind) : here;
  return kept.length < MAX_ATTACHED_NODES ? [...kept, id] : here;
}

export const SOUND_REFERENCES = "A prompt for a sound takes no reference images.";

/** Why the user cannot bring node `id` into a prompt from `from`, in words they see; null when it can, or is left out without a word. */
export function attachRefusal<F extends Form>(doc: BoardDoc<F>, from: NodeId | null, id: NodeId): string | null {
  const node = doc.nodes[id];
  if (node === undefined || id === from) { return null; }
  if (node.kind === "sound") { return "A sound cannot be brought into a prompt."; }
  if (fromSound(doc, from) && !broughtToSound(node.kind)) { return `A prompt for a sound brings in only a style, not ${node.kind === "art" ? "art" : `a ${node.kind}`}.`; }
  return null;
}

/** Why `attached` cannot be brought into a prompt from `from`, or null. `making` is what the prompt makes when it is known. */
export function attachedProblem<F extends Form>(doc: BoardDoc<F>, from: NodeId | null, attached: ReadonlyArray<NodeId>, page: PageId, making?: PromptKind): string | null {
  const gone = attached.filter((id) => doc.nodes[id] === undefined);
  if (gone.length > 0) { return `${gone.join(", ")} ${gone.length === 1 ? "is" : "are"} not on the board`; }
  const elsewhere = attached.find((id) => doc.nodes[id].page !== page);
  if (elsewhere !== undefined) {
    const title = (id: PageId) => JSON.stringify(findPage(doc, id)?.title ?? id);
    return `${elsewhere} is on page ${title(doc.nodes[elsewhere].page)}, and the prompt's nodes go on page ${title(page)}: a prompt brings in only nodes of its own page`;
  }
  if (making === "sound" || fromSound(doc, from)) {
    const other = attached.find((id) => !broughtToSound(doc.nodes[id].kind));
    if (other !== undefined) { return `a prompt for a sound brings in only a style, and ${other} is ${doc.nodes[other].kind === "art" ? "an art node" : `a ${doc.nodes[other].kind}`}`; }
  }
  const heard = attached.find((id) => doc.nodes[id].kind === "sound");
  if (heard !== undefined) { return `${UNHEARD}, and ${heard} is a sound`; }
  if (from !== null && attached.includes(from)) { return `the prompt is sent from ${from}, so it does not bring it in as well`; }
  const twice = attached.find((id, i) => attached.indexOf(id) !== i);
  if (twice !== undefined) { return `${twice} is brought in twice`; }
  if (attached.length > MAX_ATTACHED_NODES) { return `a prompt brings in at most ${MAX_ATTACHED_NODES} nodes`; }
  for (const kind of new Set(attached.map((id) => doc.nodes[id].kind))) {
    if (!ONE_PER_PROMPT[kind]) { continue; }
    const ofKind = attached.filter((id) => doc.nodes[id].kind === kind);
    if (sentFromKind(doc, from, kind)) { return `the prompt is sent from ${kind} ${from}, so it brings in no other ${kind}`; }
    if (ofKind.length > 1) { return `a prompt brings in one ${kind} at most, and ${ofKind.join(" and ")} are all ${kind}s`; }
  }
  return null;
}

export function promptAttachments<F extends Form>(doc: BoardDoc<F>, from: NodeId | null, attached: ReadonlyArray<NodeId>, page: PageId): Array<BoardNode<F>> {
  return attached.flatMap((id) => {
    const node = doc.nodes[id];
    return node?.page === page && node.kind !== "sound" && id !== from && !sentFromKind(doc, from, node.kind) && (!fromSound(doc, from) || broughtToSound(node.kind)) ? [node] : [];
  });
}

export function promptPalette<F extends Form>(doc: BoardDoc<F>, from: NodeId | null, attached: ReadonlyArray<NodeId>, page: PageId): PaletteNode | null {
  const brought = promptAttachments(doc, from, attached, page).find((node) => node.kind === "palette");
  if (brought?.kind === "palette") { return brought; }
  const sent = from === null ? undefined : doc.nodes[from];
  if (sent?.kind === "palette") { return sent; }
  return sent?.kind === "art" ? linkedPalette(doc, sent.id) : null;
}
