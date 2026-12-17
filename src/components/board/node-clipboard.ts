// navigator.clipboard asks for permission to read, and not every browser lets it write a type of
// our own, so nodes go through the copy and paste events.
import { toast } from "sonner";

import { handlesOwnKeys } from "@/components/studio/handles-own-keys";
import { CLIP_TYPE } from "@/lib/board/clip";
import type { NodeId } from "@/lib/board/doc";
import type { LiveStore } from "@/lib/live/client";
import { nodeContext, plural } from "@/lib/steer/outline";
import { getProjects } from "./use-board";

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

const onBoard = (event: Event) => !handlesOwnKeys(event.target) && (window.getSelection()?.isCollapsed ?? true);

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
