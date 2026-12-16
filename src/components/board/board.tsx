"use client";

import { Library, Lock, Package, Palette, RefreshCw, SquarePlus, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Hint } from "@/components/editor/hint";
import { Island, IslandSeparator } from "@/components/island";
import type { PromptDraft } from "@/components/studio/chat-composer";
import { NodeStudio } from "@/components/studio/node-studio";
import { PromptDock } from "@/components/studio/prompt-dock";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { modelCatalog } from "@/components/studio/use-models";
import { Spinner } from "@/components/ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AGENT } from "@/lib/agent/config";
import { DEFAULT_MODEL } from "@/lib/agent/models";
import { toggleAttached } from "@/lib/board/attach";
import type { NodeId, Slot } from "@/lib/board/doc";
import type { OpenProjects } from "@/lib/board/projects";
import { activeNode } from "@/lib/board/store";
import type { BoardSnapshot } from "@/lib/board/store";
import { connectSteering } from "@/lib/steer/tab";
import { EXAMPLES } from "@/lib/engine/examples";
import { AssetsPanel } from "./assets-panel";
import { BoardCanvas } from "./board-canvas";
import { PaintingDots } from "./painting-dots";
import { ProjectMenu } from "./project-menu";
import { BOARD_TOOL_IDS, BOARD_TOOLS } from "./tools";
import type { BoardTool } from "./tools";
import { getBoard, getProjects, showInAddress, useBoardSnapshot, useProjects, useRuns } from "./use-board";

const STORAGE_PROBLEM: Record<Exclude<BoardSnapshot["storage"], "ok">, { title: string; text: string }> = {
  unreadable: {
    title: "The saved board could not be read",
    text: "Nothing you do will be saved during this session, so the saved board is not overwritten.",
  },
  failing: {
    title: "The last save failed",
    text: "Your work is still here. The next change tries to save again.",
  },
};

export function BoardPage() {
  const projects = useProjects();
  const open = projects.status === "open";
  // Here and not per project: an outside agent steers whichever project is open, and opens others.
  useEffect(() => (open ? connectSteering({ projects: getProjects(), catalog: modelCatalog }) : undefined), [open]);
  switch (projects.status) {
    case "loading":
      return <BoardLoading />;
    case "blocked":
      return <ProjectsBlocked />;
    case "outdated":
      return <ProjectsOutdated />;
    case "open":
      // Mounted afresh for each project: the prompt being written, the open node and the tool start over.
      return <ProjectBoard key={projects.current} projects={projects} />;
  }
}

function ProjectBoard({ projects }: { projects: OpenProjects }) {
  const { current, storage } = projects;
  useEffect(() => {
    // A project kept in the page only has no address worth keeping, so the one asked for stays.
    if (storage === "ok") { showInAddress(current); }
  }, [current, storage]);
  const snapshot = useBoardSnapshot();
  if (!snapshot.ready) { return <BoardLoading />; }
  return <LoadedBoard snapshot={snapshot} projects={projects} />;
}

function BoardLoading() {
  return (
    <div className="flex h-dvh items-center justify-center" data-testid="board-loading">
      <Spinner />
    </div>
  );
}

function ProjectsBlocked() {
  return (
    <div className="flex h-dvh" data-testid="projects-blocked">
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <Lock />
          </EmptyMedia>
          <EmptyTitle>Close Laken&apos;s other tabs</EmptyTitle>
          <EmptyDescription>Laken was updated. A tab that still runs the older version keeps your projects locked. Reload or close it, and this page goes on by itself.</EmptyDescription>
        </EmptyHeader>
      </Empty>
    </div>
  );
}

function ProjectsOutdated() {
  return (
    <div className="flex h-dvh" data-testid="projects-outdated">
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <RefreshCw />
          </EmptyMedia>
          <EmptyTitle>Laken was updated in another tab</EmptyTitle>
          <EmptyDescription>Reload this tab to keep working. Your saved work is kept.</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button data-testid="projects-reload" onClick={() => window.location.reload()}>
            Reload
          </Button>
        </EmptyContent>
      </Empty>
    </div>
  );
}

function LoadedBoard({ snapshot, projects }: { snapshot: BoardSnapshot; projects: OpenProjects }) {
  const { store } = getBoard();
  // Held here, so it outlasts the open node: a prompt of one from it opens the node the prompt makes.
  const [historyOpen, setHistoryOpen] = useState(false);
  // Held here too, so a half-written prompt and its images survive opening a node and going back.
  const dock = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState<PromptDraft>({ text: "", references: [], attached: [], model: DEFAULT_MODEL, effort: AGENT.effort, variations: 1 });
  // Not saved: a reload starts with Select, as Figma does.
  const [tool, setTool] = useState<BoardTool>("select");
  // Held here, so the panel is open again on the way back from an open node, which has no room for it.
  const [assetsOpen, setAssetsOpen] = useState(false);
  const { doc, view, storage } = snapshot;
  const problem = storage === "ok" ? null : STORAGE_PROBLEM[storage];
  const storageAlert = problem !== null && (
    <Alert variant="destructive" data-testid="storage-alert" className="pointer-events-auto w-auto max-w-lg shadow-island">
      <TriangleAlert />
      <AlertTitle>{problem.title}</AlertTitle>
      <AlertDescription>{problem.text}</AlertDescription>
    </Alert>
  );

  function toggleInPrompt(id: NodeId) {
    const current = store.getSnapshot();
    setDraft((d) => ({ ...d, attached: toggleAttached(current.doc, activeNode(current.view), d.attached, id) }));
  }

  return (
    <TooltipProvider delay={400}>
      <div className="relative flex h-dvh overflow-hidden">
        {view.mode === "focus" ? (
          <NodeStudio
            key={view.node}
            id={view.node}
            historyOpen={historyOpen}
            onHistoryOpenChange={setHistoryOpen}
            dock={<PromptDock draft={draft} onDraftChange={setDraft} className="pointer-events-auto" />}
            alert={storageAlert}
          />
        ) : (
          <>
            <main className="relative min-w-0 flex-1">
              <BoardCanvas coveredBy={dock} attached={draft.attached} onToggleAttached={toggleInPrompt} tool={tool} onToolChange={setTool} />
              <Island className="absolute top-4 left-4">
                <LakenMark />
                <ProjectMenu title={doc.title} projects={projects} />
                <PaintingCount />
                <IslandSeparator />
                <AssetsToggle slots={doc.slots} open={assetsOpen} onOpenChange={setAssetsOpen} />
              </Island>
              <ToolRail tool={tool} onToolChange={setTool} />
              <div ref={dock} className="pointer-events-none absolute inset-x-0 bottom-0 flex justify-center p-4">
                <PromptDock draft={draft} onDraftChange={setDraft} className="pointer-events-auto" />
              </div>
              {storageAlert && (
                // Under the islands, so a narrow window does not cover the project menu.
                <div className="pointer-events-none absolute inset-x-4 top-17 z-20 flex justify-center">{storageAlert}</div>
              )}
            </main>
            {assetsOpen && <AssetsPanel onClose={() => setAssetsOpen(false)} />}
          </>
        )}
      </div>
    </TooltipProvider>
  );
}

/** Laken's mark: a pixel L with one lit pixel. */
function LakenMark() {
  return (
    <span className="grid size-7 shrink-0 place-items-center" aria-hidden>
      <svg width="18" height="18" viewBox="0 0 9 9" shapeRendering="crispEdges">
        <path className="fill-foreground" d="M1 1h2v5h5v2H1z" />
        <rect className="fill-primary" x="6" y="1" width="2" height="2" />
      </svg>
    </span>
  );
}

/** How many nodes of this project Claude is painting, while there are any. */
function PaintingCount() {
  const count = [...useRuns().values()].filter((run) => run.state.status === "working").length;
  if (count === 0) { return null; }
  return (
    <span className="ml-1 flex h-5 shrink-0 items-center gap-1.5 border-l px-2 font-mono text-[11px] text-muted-foreground" data-testid="painting-count">
      <PaintingDots />
      {count} painting
    </span>
  );
}

/** Opens and closes the Assets panel, and counts its slots: those filled, of all. */
function AssetsToggle({ slots, open, onOpenChange }: { slots: ReadonlyArray<Slot>; open: boolean; onOpenChange: (open: boolean) => void }) {
  const filled = slots.filter((s) => s.fill !== null).length;
  return (
    <Button
      variant="ghost"
      size="sm"
      aria-pressed={open}
      data-testid="assets-toggle"
      className="text-muted-foreground aria-pressed:bg-muted aria-pressed:text-foreground"
      onClick={() => onOpenChange(!open)}
    >
      <Package data-icon="inline-start" />
      Assets
      {slots.length > 0 && (
        <span className="font-mono text-[11px] text-faint tabular-nums" data-testid="assets-count">
          {filled}/{slots.length}
        </span>
      )}
    </Button>
  );
}

/** The tools, then what can be added to the board: blank art, a style, or an example. */
function ToolRail({ tool, onToolChange }: { tool: BoardTool; onToolChange: (tool: BoardTool) => void }) {
  const { store } = getBoard();
  return (
    <Island className="absolute top-1/2 left-4 -translate-y-1/2 flex-col">
      <ToggleGroup
        aria-label="Tools"
        orientation="vertical"
        size="sm"
        spacing={0.5}
        value={[tool]}
        onValueChange={(value) => {
          const next = BOARD_TOOL_IDS.find((id) => id === value[0]);
          if (next !== undefined) { onToolChange(next); }
        }}
      >
        {BOARD_TOOL_IDS.map((id) => {
          const { label, shortcut, icon: Icon } = BOARD_TOOLS[id];
          return (
            <Hint
              key={id}
              label={label}
              shortcut={shortcut}
              side="right"
              render={<ToggleGroupItem value={id} aria-label={label} data-testid={`tool-${id}`} className="w-7 px-0 text-muted-foreground aria-pressed:text-foreground" />}
            >
              <Icon />
            </Hint>
          );
        })}
      </ToggleGroup>
      <IslandSeparator orientation="horizontal" />
      <Hint label="Blank art" side="right" render={<Button variant="ghost" size="icon-sm" aria-label="Add blank art" data-testid="add-blank" className="text-muted-foreground" onClick={() => store.addArt({ title: "Blank", source: "" })} />}>
        <SquarePlus />
      </Hint>
      <Hint label="Style" side="right" render={<Button variant="ghost" size="icon-sm" aria-label="Add a style" data-testid="add-style" className="text-muted-foreground" onClick={() => store.addStyle()} />}>
        <Palette />
      </Hint>
      <DropdownMenu>
        <Hint
          label="Examples"
          side="right"
          render={<DropdownMenuTrigger data-testid="add-examples" render={<Button variant="ghost" size="icon-sm" aria-label="Examples" className="text-muted-foreground" />} />}
        >
          <Library />
        </Hint>
        <DropdownMenuContent side="right" align="start" sideOffset={8} className="w-52">
          <DropdownMenuGroup>
            <DropdownMenuLabel>Examples</DropdownMenuLabel>
            {EXAMPLES.map((example) => (
              <DropdownMenuItem key={example.name} data-testid={`add-example-${example.name}`} onClick={() => store.addArt({ title: example.name, source: example.source })}>
                {example.name}
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </Island>
  );
}
