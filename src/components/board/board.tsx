"use client";

import { ChevronDown, Lock, Plus, RefreshCw, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Hint } from "@/components/editor/hint";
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
  DropdownMenuSeparator,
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
import type { NodeId } from "@/lib/board/doc";
import type { OpenProjects } from "@/lib/board/projects";
import { activeNode } from "@/lib/board/store";
import type { BoardSnapshot } from "@/lib/board/store";
import { connectSteering } from "@/lib/steer/tab";
import { EXAMPLES } from "@/lib/engine/examples";
import { BoardCanvas } from "./board-canvas";
import { ProjectMenu } from "./project-menu";
import { BOARD_TOOL_IDS, BOARD_TOOLS } from "./tools";
import type { BoardTool } from "./tools";
import { getBoard, getProjects, showInAddress, useBoardSnapshot, useProjects } from "./use-board";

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
  const { doc, view, storage } = snapshot;
  const problem = storage === "ok" ? null : STORAGE_PROBLEM[storage];

  function toggleInPrompt(id: NodeId) {
    const current = store.getSnapshot();
    setDraft((d) => ({ ...d, attached: toggleAttached(current.doc, activeNode(current.view), d.attached, id) }));
  }

  return (
    <TooltipProvider delay={400}>
      <div className="flex h-dvh flex-col overflow-hidden">
        <header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b px-2">
          <div className="flex items-center gap-1">
            <DropdownMenu>
              <DropdownMenuTrigger data-testid="add-menu" render={<Button variant="ghost" />}>
                <Plus data-icon="inline-start" />
                Add
                <ChevronDown data-icon="inline-end" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-52">
                <DropdownMenuGroup>
                  <DropdownMenuItem data-testid="add-blank" onClick={() => store.addArt({ title: "Blank", source: "" })}>
                    Blank
                  </DropdownMenuItem>
                  <DropdownMenuItem data-testid="add-style" onClick={() => store.addStyle()}>
                    Style
                  </DropdownMenuItem>
                </DropdownMenuGroup>
                <DropdownMenuSeparator />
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
            {view.mode === "board" && (
              <ToggleGroup
                aria-label="Tools"
                spacing={1}
                value={[tool]}
                onValueChange={(value) => {
                  const next = BOARD_TOOL_IDS.find((id) => id === value[0]);
                  if (next !== undefined) { setTool(next); }
                }}
              >
                {BOARD_TOOL_IDS.map((id) => {
                  const { label, shortcut, icon: Icon } = BOARD_TOOLS[id];
                  return (
                    <Hint
                      key={id}
                      label={label}
                      shortcut={shortcut}
                      side="bottom"
                      render={<ToggleGroupItem value={id} aria-label={label} data-testid={`tool-${id}`} />}
                    >
                      <Icon />
                    </Hint>
                  );
                })}
              </ToggleGroup>
            )}
          </div>
          <ProjectMenu title={doc.title} projects={projects} />
        </header>
        {problem !== null && (
          <div className="shrink-0 border-b p-2">
            <Alert variant="destructive" data-testid="storage-alert">
              <TriangleAlert />
              <AlertTitle>{problem.title}</AlertTitle>
              <AlertDescription>{problem.text}</AlertDescription>
            </Alert>
          </div>
        )}
        <div className="flex min-h-0 flex-1">
          {view.mode === "focus" ? (
            <NodeStudio
              key={view.node}
              id={view.node}
              historyOpen={historyOpen}
              onHistoryOpenChange={setHistoryOpen}
              dock={<PromptDock draft={draft} onDraftChange={setDraft} />}
            />
          ) : (
            <main className="relative min-w-0 flex-1">
              <BoardCanvas coveredBy={dock} attached={draft.attached} onToggleAttached={toggleInPrompt} tool={tool} onToolChange={setTool} />
              <div ref={dock} className="pointer-events-none absolute inset-x-0 bottom-0 flex justify-center p-4">
                <PromptDock draft={draft} onDraftChange={setDraft} className="pointer-events-auto" />
              </div>
            </main>
          )}
        </div>
      </div>
    </TooltipProvider>
  );
}
