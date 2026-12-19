"use client";

import { NodeToolbar, Position } from "@xyflow/react";
import { toast } from "sonner";

import { ArrowRight, Broom, ClipboardCopy, Component, Copy, Ellipsis, Expand, Files, MessageText, Plus, RotateCw, Swatches, Trash } from "@laken/ui/components/icons";
import { Hint } from "@/components/editor/hint";
import { Island } from "@laken/ui/components/island";
import { IslandSeparator } from "@laken/ui/components/island-separator";
import { Button } from "@laken/ui/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@laken/ui/components/ui/dropdown-menu";
import type { CardForm, ViewDoc } from "@/lib/board/delta";
import { talks } from "@/lib/board/doc";
import type { NodeId, PageId, TalkingNode } from "@/lib/board/doc";
import { findPage, nextPageTitle } from "@/lib/board/pages";
import { linkedPalette } from "@/lib/board/palette";
import { artStatus, retryable } from "@/lib/board/status";
import { activeNode, opens } from "@/lib/board/view";
import { nodeContext, plural } from "@/lib/steer/outline";
import { cn } from "@laken/ui/lib/utils";
import { AddToAssets, DownloadSound } from "./add-to-assets";
import { copyNodes } from "./node-clipboard";
import { paletteFromSelection } from "./palette-actions";
import { getBoard, useBoardSnapshot, useProjects, useRuns } from "./use-board";

const OFFSET = 10;

function copy(text: string, what: string): void {
  navigator.clipboard.writeText(text).then(() => toast.success(`${what} copied`), () => toast.error(`Could not copy the ${what.toLowerCase()}`));
}

export const TOOLBAR_ROOM = 32 + 2 * 4 + OFFSET;

export function SelectionToolbar() {
  const { store } = getBoard();
  const { doc, view, page } = useBoardSnapshot();
  const projects = useProjects();
  if (view.mode !== "board" || view.selected.length === 0) { return null; }
  const { selected } = view;
  const active = activeNode(view);
  const node = active === null ? undefined : doc.nodes[active];
  const art = node?.kind === "art" ? node : null;
  const sound = node?.kind === "sound" ? node : null;
  const prompt = art?.data.digest.prompt ?? null;
  const marking = art?.data.component ? "Remove component" : "Make component";
  const project = projects.status === "open" ? projects.projects.find((p) => p.id === projects.current) : undefined;

  function moveTo(to: PageId | null) {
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
        {node !== undefined && talks(node) && <RetryButton node={node} />}
        {node !== undefined && opens(node.kind) && (
          <Hint label="Open" side="top" render={<Button variant="ghost" size="icon" aria-label="Open" data-testid="node-open" onClick={() => store.focus(node.id)} />}>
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
        {sound !== null && <AddToAssets node={sound} />}
        {sound !== null && <DownloadSound node={sound} />}
        <PaletteMenu doc={doc} page={page} selected={selected} />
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

function RetryButton({ node }: { node: TalkingNode<CardForm> }) {
  const { runs } = getBoard();
  const run = useRuns().get(node.id);
  if (!retryable(artStatus(node.data, run?.state), node.kind).ok) { return null; }
  return (
    <Hint label="Retry" side="top" render={<Button variant="ghost" size="icon" aria-label="Retry" data-testid="node-retry" onClick={() => runs.retry(node.id)} />}>
      <RotateCw />
    </Hint>
  );
}

const MIXED = "mixed";
const NONE = "none";

function PaletteMenu({ doc, page, selected }: { doc: ViewDoc; page: PageId; selected: ReadonlyArray<NodeId> }) {
  const { store } = getBoard();
  const arts = selected.filter((id) => doc.nodes[id]?.kind === "art");
  if (arts.length === 0) { return null; }
  const palettes = Object.values(doc.nodes).filter((node) => node.kind === "palette" && node.page === page);
  const links = new Set(arts.map((id) => linkedPalette(doc, id)?.id ?? NONE));
  const value = links.size === 1 ? [...links][0] : MIXED;

  return (
    <DropdownMenu>
      <Hint
        label="Palette"
        side="top"
        render={<DropdownMenuTrigger data-testid="node-palette-menu" aria-label="Palette" render={<Button variant="ghost" size="icon" className="text-muted-foreground" />} />}
      >
        <Swatches className={cn(value !== NONE && "text-port-palette")} />
      </Hint>
      <DropdownMenuContent align="start" className="w-56">
        {palettes.length > 0 && (
          <>
            <DropdownMenuRadioGroup
              value={value}
              onValueChange={(next: string) => store.linkPalette(arts, next === NONE ? null : (palettes.find((p) => p.id === next)?.id ?? null))}
            >
              {palettes.map((palette) => (
                <DropdownMenuRadioItem key={palette.id} value={palette.id} closeOnClick data-testid="node-palette-option" data-title={palette.data.title}>
                  <span className="size-2 shrink-0 bg-port-palette ring-1 ring-ink" />
                  <span className="min-w-0 flex-1 truncate">{palette.data.title}</span>
                </DropdownMenuRadioItem>
              ))}
              <DropdownMenuRadioItem value={NONE} closeOnClick data-testid="node-palette-none">
                No palette
              </DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
            <DropdownMenuSeparator />
          </>
        )}
        <DropdownMenuItem data-testid="node-palette-new" onClick={() => void paletteFromSelection(store, arts)}>
          <Plus />
          New palette from selection
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
