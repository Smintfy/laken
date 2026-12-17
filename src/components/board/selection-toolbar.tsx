"use client";

import { NodeToolbar, Position } from "@xyflow/react";
import { toast } from "sonner";

import { ArrowRight, Broom, ClipboardCopy, Component, Copy, Ellipsis, Expand, Files, MessageText, Plus, Trash } from "@/components/icons";
import { Hint } from "@/components/editor/hint";
import { Island, IslandSeparator } from "@/components/island";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { PageId } from "@/lib/board/doc";
import { findPage, nextPageTitle } from "@/lib/board/pages";
import { activeNode } from "@/lib/board/view";
import { nodeContext, plural } from "@/lib/steer/outline";
import { cn } from "@/lib/utils";
import { AddToAssets } from "./add-to-assets";
import { copyNodes } from "./node-clipboard";
import { getBoard, useBoardSnapshot, useProjects } from "./use-board";

const OFFSET = 10;

/** Puts `text` on the clipboard and says in a toast how that went. `what` names it: "Prompt". */
function copy(text: string, what: string): void {
  navigator.clipboard.writeText(text).then(() => toast.success(`${what} copied`), () => toast.error(`Could not copy the ${what.toLowerCase()}`));
}

/** The room the toolbar takes over the selection, in pixels at any zoom: its buttons, which are h-control, the island's padding, and the gap under them. */
export const TOOLBAR_ROOM = 32 + 2 * 4 + OFFSET;

/**
 * What can be done with the selected nodes, over all of them. Only one art node opens, goes into the
 * Assets panel and is marked as a component, and only several are tidied up. The rest waits in the
 * menu: copy the nodes to paste in any project, copy the prompt of one art node, copy a short note
 * that names the selection for an outside agent, move the nodes to another page, and delete. Delete
 * does not ask: undo brings the nodes back. It has to be rendered inside React Flow.
 */
export function SelectionToolbar() {
  const { store } = getBoard();
  const { doc, view, page } = useBoardSnapshot();
  const projects = useProjects();
  if (view.mode !== "board" || view.selected.length === 0) { return null; }
  const { selected } = view;
  const active = activeNode(view);
  const node = active === null ? undefined : doc.nodes[active];
  const art = node?.kind === "art" ? node : null;
  const prompt = art?.data.digest.prompt ?? null;
  const marking = art?.data.component ? "Remove component" : "Make component";
  const project = projects.status === "open" ? projects.projects.find((p) => p.id === projects.current) : undefined;

  /** Moves the selection to page `to`, or a new page, which stays closed: a toast offers to go there. */
  function moveTo(to: PageId | null) {
    // The host makes the move, and names a new page as nextPageTitle does.
    const title = to === null ? nextPageTitle(doc.pages) : (findPage(doc, to)?.title ?? "");
    store.moveToPage(selected, to);
    toast.success(`Moved ${plural(selected.length, "node")} to ${title}`, { action: { label: "Go to page", onClick: () => store.show(selected) } });
  }

  return (
    <NodeToolbar nodeId={[...selected]} isVisible position={Position.Top} offset={OFFSET}>
      <Island>
        {selected.length > 1 && (
          <Hint label="Tidy up" side="top" render={<Button variant="ghost" size="icon" className="text-muted-foreground" aria-label="Tidy up" data-testid="node-tidy" onClick={() => store.tidy(selected)} />}>
            <Broom />
          </Hint>
        )}
        {art !== null && (
          <Hint label="Open" side="top" render={<Button variant="ghost" size="icon" aria-label="Open" data-testid="node-open" onClick={() => store.focus(art.id)} />}>
            <Expand />
          </Hint>
        )}
        <Hint label="Duplicate" side="top" render={<Button variant="ghost" size="icon" className="text-muted-foreground" aria-label="Duplicate" data-testid="node-duplicate" onClick={() => store.duplicate(selected)} />}>
          <Copy />
        </Hint>
        {art !== null && (
          <Hint
            label={marking}
            side="top"
            render={
              <Button
                variant="ghost"
                size="icon"
                className="text-muted-foreground"
                aria-label={marking}
                aria-pressed={art.data.component}
                data-testid="node-component"
                onClick={() => store.setComponent(art.id, !art.data.component)}
              />
            }
          >
            <Component className={cn(art.data.component && "text-port-component")} />
          </Hint>
        )}
        {art !== null && <AddToAssets node={art} />}
        <IslandSeparator />
        <DropdownMenu>
          <DropdownMenuTrigger
            data-testid="node-more"
            aria-label="More"
            render={<Button variant="ghost" size="icon" className="text-muted-foreground" />}
          >
            <Ellipsis />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-44">
            <DropdownMenuItem data-testid="node-copy" onClick={() => copyNodes(store, selected)}>
              <Files />
              Copy
              <DropdownMenuShortcut>⌘C</DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuItem data-testid="node-copy-prompt" disabled={prompt === null} onClick={() => prompt !== null && copy(prompt, "Prompt")}>
              <MessageText />
              Copy prompt
            </DropdownMenuItem>
            <DropdownMenuItem
              data-testid="node-copy-context"
              disabled={project === undefined}
              onClick={() => project && copy(nodeContext(doc, project, selected), "Context")}
            >
              <ClipboardCopy />
              Copy context
            </DropdownMenuItem>
            <DropdownMenuSub>
              <DropdownMenuSubTrigger data-testid="node-move">
                <ArrowRight />
                Move to page
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="w-44">
                {doc.pages.filter((p) => p.id !== page).map((p) => (
                  <DropdownMenuItem key={p.id} data-testid="node-move-page" onClick={() => moveTo(p.id)}>
                    <span className="min-w-0 flex-1 truncate">{p.title}</span>
                  </DropdownMenuItem>
                ))}
                {doc.pages.length > 1 && <DropdownMenuSeparator />}
                <DropdownMenuItem data-testid="node-move-new" onClick={() => moveTo(null)}>
                  <Plus />
                  New page
                </DropdownMenuItem>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" data-testid="node-delete" onClick={() => store.remove(selected)}>
              <Trash />
              Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </Island>
    </NodeToolbar>
  );
}
