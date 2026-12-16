// Board nodes on the system clipboard, so they can be pasted into another project or tab. The
// clipboard names them and the host keeps them, conversations included, which a tab does not hold.
// They are written and read in the copy and paste events: navigator.clipboard asks for permission
// to read, and not every browser lets it write a type of our own.
import { toast } from "sonner";

import { handlesOwnKeys } from "@/components/studio/handles-own-keys";
import { CLIP_TYPE } from "@/lib/board/clip";
import type { NodeId } from "@/lib/board/doc";
import type { LiveStore } from "@/lib/live/client";
import { nodeContext, plural } from "@/lib/steer/outline";
import { getProjects } from "./use-board";

/**
 * Puts copies of `ids` in `data`: the nodes, for Laken to paste, and for anything else the note
 * Copy context makes. Whether they went in.
 */
function put(data: DataTransfer, store: LiveStore, ids: ReadonlyArray<NodeId>): boolean {
  try {
    data.setData(CLIP_TYPE, store.copy(ids));
    const projects = getProjects().getSnapshot();
    const project = projects.status === "open" ? projects.projects.find((p) => p.id === projects.current) : undefined;
    if (project) { data.setData("text/plain", nodeContext(store.getSnapshot().doc, project, ids)); }
    return true;
  } catch (error) {
    // oxlint-disable-next-line no-console -- the toast says the copy failed; the console keeps the cause
    console.error("[board] copying nodes failed", error);
    return false;
  }
}

function report(copied: boolean, count: number): void {
  if (copied) { toast.success(`Copied ${plural(count, "node")}`, { description: "Press ⌘V in any project to paste." }); }
  else { toast.error(`Could not copy the ${count === 1 ? "node" : "nodes"}`); }
}

/** A clipboard event is the board's when no text is selected and nothing that handles its own keys has focus, such as a text field or a menu. */
const onBoard = (event: Event) => !handlesOwnKeys(event.target) && (window.getSelection()?.isCollapsed ?? true);

/**
 * Copies the nodes selected on `store`'s board on Cmd+C, and pastes nodes copied in any project on
 * Cmd+V, while the board is shown. Anywhere else the browser keeps the clipboard. Returns how to stop.
 */
export function listenToClipboard(store: LiveStore): () => void {
  const onShownBoard = (event: Event) => store.getSnapshot().view.mode === "board" && onBoard(event);
  const selected = (event: Event) => {
    const { view } = store.getSnapshot();
    return view.mode === "board" && onBoard(event) ? view.selected : [];
  };
  // Safari offers Copy and Paste with no text selected and no text field focused only when these are cancelled.
  const beforeCopy = (event: Event) => {
    if (selected(event).length > 0) { event.preventDefault(); }
  };
  const beforePaste = (event: Event) => {
    if (onShownBoard(event)) { event.preventDefault(); }
  };
  const copy = (event: ClipboardEvent) => {
    const ids = selected(event);
    if (ids.length === 0 || event.clipboardData === null) { return; }
    const copied = put(event.clipboardData, store, ids);
    if (copied) { event.preventDefault(); }
    report(copied, ids.length);
  };
  const paste = (event: ClipboardEvent) => {
    const text = event.clipboardData?.getData(CLIP_TYPE);
    if (!text || !onShownBoard(event) || store.paste(text) === null) { return; }
    event.preventDefault();
  };
  document.addEventListener("beforecopy", beforeCopy);
  document.addEventListener("beforepaste", beforePaste);
  document.addEventListener("copy", copy);
  document.addEventListener("paste", paste);
  return () => {
    document.removeEventListener("beforecopy", beforeCopy);
    document.removeEventListener("beforepaste", beforePaste);
    document.removeEventListener("copy", copy);
    document.removeEventListener("paste", paste);
  };
}

const enableCopy = (event: Event) => event.preventDefault();

/**
 * Copies `ids` without a copy event to fill, as a menu item must: it has the browser start one,
 * and fills it before the board's own listener sees it.
 */
export function copyNodes(store: LiveStore, ids: ReadonlyArray<NodeId>): void {
  let copied = false;
  const fill = (event: ClipboardEvent) => {
    event.stopImmediatePropagation();
    copied = event.clipboardData !== null && put(event.clipboardData, store, ids);
    if (copied) { event.preventDefault(); }
  };
  document.addEventListener("beforecopy", enableCopy, true);
  document.addEventListener("copy", fill, true);
  try {
    document.execCommand("copy");
  } finally {
    document.removeEventListener("beforecopy", enableCopy, true);
    document.removeEventListener("copy", fill, true);
  }
  report(copied, ids.length);
}
