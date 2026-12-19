"use client";

import { useEffect, useRef, useState } from "react";
import { useDefaultLayout } from "react-resizable-panels";
import { toast } from "sonner";
import { EXAMPLES } from "@laken/engine/examples";

import { Library, Palette, PanelLeft, Speaker, SquarePlus, Swatches, TriangleAlert } from "@laken/ui/components/icons";
import { Hint } from "@/components/editor/hint";
import { Island } from "@laken/ui/components/island";
import { IslandSeparator } from "@laken/ui/components/island-separator";
import type { PromptDraft } from "@/components/studio/chat-composer";
import { NodeStudio } from "@/components/studio/node-studio";
import { SoundStudio } from "@/components/studio/sound-studio";
import { PromptDock } from "@/components/studio/prompt-dock";
import { Alert, AlertDescription, AlertTitle } from "@laken/ui/components/ui/alert";
import { Button } from "@laken/ui/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@laken/ui/components/ui/dropdown-menu";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@laken/ui/components/ui/resizable";
import { Separator } from "@laken/ui/components/ui/separator";
import { Spinner } from "@laken/ui/components/ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "@laken/ui/components/ui/toggle-group";
import { TooltipProvider } from "@laken/ui/components/ui/tooltip";
import { AGENT } from "@/lib/agent/config";
import { DEFAULT_MODEL } from "@/lib/agent/models";
import { attachRefusal, toggleAttached } from "@/lib/board/attach";
import type { NodeId } from "@/lib/board/doc";
import { promptPage } from "@/lib/board/pages";
import type { LiveProjectsSnapshot } from "@/lib/live/projects";
import { activeNode } from "@/lib/board/view";
import type { LiveSnapshot } from "@/lib/live/client";
import { cn } from "@laken/ui/lib/utils";
import { BoardCanvas } from "./board-canvas";
import { PageMenu } from "./page-menu";
import { ProjectMenu } from "./project-menu";
import { Sidebar } from "./sidebar";
import { SoundPlayer } from "./sound-player";
import type { SidebarTab } from "./sidebar";
import { BOARD_TOOL_IDS, BOARD_TOOLS } from "./tools";
import type { BoardTool } from "./tools";
import { getBoard, showInAddress, useBoardSnapshot, useProjects } from "./use-board";

type OpenProjects = Extract<LiveProjectsSnapshot, { status: "open" }>;

const STORAGE_PROBLEM: Record<Exclude<LiveSnapshot["storage"], "ok">, { title: string; text: string }> = {
  unreadable: {
    title: "The saved board could not be read",
    text: "Nothing you do will be saved during this session, so the saved board is not overwritten.",
  },
  failing: {
    title: "The last save failed",
    text: "Your work is still here. The next change tries to save again.",
  },
};

const OUTDATED = {
  title: "Laken was updated",
  text: "Reload this page to keep working. Changes made since the update are not sent.",
};

export function BoardPage() {
  const projects = useProjects();
  if (projects.status === "loading") { return <BoardLoading problem={projects.problem} />; }
  return <ProjectBoard key={projects.current} projects={projects} />;
}

function ProjectBoard({ projects }: { projects: OpenProjects }) {
  const { current } = projects;
  useEffect(() => showInAddress(current), [current]);
  const snapshot = useBoardSnapshot();
  if (!snapshot.ready) { return <BoardLoading problem={snapshot.outdated ? `${OUTDATED.title}. ${OUTDATED.text}` : null} />; }
  return <LoadedBoard snapshot={snapshot} projects={projects} />;
}

function BoardLoading({ problem }: { problem: string | null }) {
  return (
    <div className="flex h-dvh flex-col items-center justify-center gap-3" data-testid="board-loading">
      <Spinner />
      {problem !== null && <p className="max-w-sm text-center text-muted-foreground" data-testid="board-loading-problem">{problem}</p>}
    </div>
  );
}

function LoadedBoard({ snapshot, projects }: { snapshot: LiveSnapshot; projects: OpenProjects }) {
  const { store } = getBoard();
  useEffect(() => {
    const tell = () => { for (const text of store.refusals()) { toast.error(text); } };
    tell();
    return store.subscribe(tell);
  }, [store]);
  const [historyOpen, setHistoryOpen] = useState(false);
  const dock = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState<PromptDraft>({ text: "", references: [], attached: [], model: DEFAULT_MODEL, effort: AGENT.effort, variations: 1, refused: null });
  const [tool, setTool] = useState<BoardTool>("select");
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>("components");
  const { doc, view, page, storage } = snapshot;
  const problem = snapshot.outdated ? OUTDATED : storage === "ok" ? null : STORAGE_PROBLEM[storage];
  const storageAlert = problem !== null && (
    <Alert variant="destructive" data-testid="storage-alert" className="pointer-events-auto w-auto max-w-lg border-0 shadow-island">
      <TriangleAlert />
      <AlertTitle>{problem.title}</AlertTitle>
      <AlertDescription>{problem.text}</AlertDescription>
    </Alert>
  );

  function toggleInPrompt(id: NodeId) {
    const current = store.getSnapshot();
    const active = activeNode(current.view);
    const refused = draft.attached.includes(id) ? null : attachRefusal(current.doc, active, id);
    setDraft((d) => (refused !== null ? { ...d, refused } : { ...d, attached: toggleAttached(current.doc, active, d.attached, id, promptPage(current, active)), refused: null }));
  }

  function letGoOfActive() {
    const active = activeNode(store.getSnapshot().view);
    if (draft.refused !== null) { setDraft((d) => ({ ...d, refused: null })); }
    if (active !== null && draft.attached.includes(active)) { toggleInPrompt(active); }
  }

  function select(ids: ReadonlyArray<NodeId>) {
    store.select(ids);
    letGoOfActive();
  }

  function show(id: NodeId) {
    store.show([id]);
    letGoOfActive();
  }

  const boardLayout = useDefaultLayout({ id: "laken:board", panelIds: sidebarOpen ? ["sidebar", "board"] : ["board"] });

  return (
    <TooltipProvider delay={400}>
      <SoundPlayer>
        <div className="relative flex h-dvh overflow-hidden">
          {view.mode === "focus" && doc.nodes[view.node]?.kind === "sound" ? (
            <SoundStudio
              key={view.node}
              id={view.node}
              historyOpen={historyOpen}
              onHistoryOpenChange={setHistoryOpen}
              dock={<PromptDock draft={draft} onDraftChange={setDraft} className="pointer-events-auto" />}
              alert={storageAlert}
            />
          ) : view.mode === "focus" ? (
            <NodeStudio
              key={view.node}
              id={view.node}
              historyOpen={historyOpen}
              onHistoryOpenChange={setHistoryOpen}
              dock={<PromptDock draft={draft} onDraftChange={setDraft} className="pointer-events-auto" />}
              alert={storageAlert}
            />
          ) : (
            <div className="flex min-w-0 flex-1 flex-col">
              <ResizablePanelGroup orientation="horizontal" className="min-h-0 flex-1" {...boardLayout}>
                {sidebarOpen && (
                  <>
                    <ResizablePanel id="sidebar" defaultSize={300} minSize={240} maxSize={480} groupResizeBehavior="preserve-pixel-size">
                      <Sidebar
                        title={doc.title}
                        projects={projects}
                        tab={sidebarTab}
                        onTabChange={setSidebarTab}
                        onClose={() => setSidebarOpen(false)}
                        onShow={show}
                      />
                    </ResizablePanel>
                    <ResizableHandle className="bg-ink" />
                  </>
                )}
                <ResizablePanel id="board" minSize={480} className="flex">
                  {sidebarOpen && <ToolColumn tool={tool} onToolChange={setTool} />}
                  <main className="relative min-w-0 flex-1">
                    <BoardCanvas key={page} page={page} coveredBy={dock} attached={draft.attached} onToggleAttached={toggleInPrompt} onSelect={select} tool={tool} onToolChange={setTool} />
                    {!sidebarOpen && (
                      <Island className="absolute top-4 left-4">
                        <Hint
                          label="Show sidebar"
                          side="bottom"
                          render={<Button variant="ghost" size="icon" aria-label="Show sidebar" data-testid="sidebar-show" className="text-muted-foreground" onClick={() => setSidebarOpen(true)} />}
                        >
                          <PanelLeft />
                        </Hint>
                        <IslandSeparator />
                        <ProjectMenu title={doc.title} projects={projects} />
                        <IslandSeparator />
                        <PageMenu />
                      </Island>
                    )}
                    {!sidebarOpen && (
                      // Centred by layout, which lands on whole pixels where a transform would not.
                      <div className="pointer-events-none absolute inset-y-0 left-4 flex items-center">
                        <ToolColumn tool={tool} onToolChange={setTool} floating />
                      </div>
                    )}
                    <div ref={dock} className="pointer-events-none absolute inset-x-0 bottom-0 flex justify-center p-4">
                      <PromptDock draft={draft} onDraftChange={setDraft} className="pointer-events-auto" />
                    </div>
                    {storageAlert && (
                      <div className="pointer-events-none absolute inset-x-4 top-17 z-20 flex justify-center">{storageAlert}</div>
                    )}
                  </main>
                </ResizablePanel>
              </ResizablePanelGroup>
            </div>
          )}
        </div>
      </SoundPlayer>
    </TooltipProvider>
  );
}

function ToolColumn({ tool, onToolChange, floating = false }: { tool: BoardTool; onToolChange: (tool: BoardTool) => void; floating?: boolean }) {
  const { store } = getBoard();
  return (
    <nav
      aria-label="Toolbar"
      data-testid="tool-column"
      className={cn(
        "flex shrink-0 flex-col items-center gap-1 bg-popover text-popover-foreground",
        floating ? "pointer-events-auto p-1 shadow-island" : "box-content w-12 border-r border-ink slab py-1",
      )}
    >
      <ToggleGroup
        aria-label="Tools"
        orientation="vertical"
        size="lg"
        spacing={1}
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
              render={<ToggleGroupItem value={id} aria-label={label} data-testid={`tool-${id}`} className="px-0 text-muted-foreground aria-pressed:text-foreground" />}
            >
              <Icon />
            </Hint>
          );
        })}
      </ToggleGroup>
      <Separator className="my-1 data-horizontal:w-6" />
      <Hint label="Blank art" side="right" render={<Button variant="ghost" size="icon-lg" aria-label="Add blank art" data-testid="add-blank" className="text-muted-foreground" onClick={() => store.addArt({ title: "Blank", source: "" })} />}>
        <SquarePlus />
      </Hint>
      <Hint label="Style" side="right" render={<Button variant="ghost" size="icon-lg" aria-label="Add a style" data-testid="add-style" className="text-muted-foreground" onClick={() => store.addStyle()} />}>
        <Palette />
      </Hint>
      <Hint label="Palette" side="right" render={<Button variant="ghost" size="icon-lg" aria-label="Add a palette" data-testid="add-palette" className="text-muted-foreground" onClick={() => store.addPalette()} />}>
        <Swatches />
      </Hint>
      <Hint label="Sound" side="right" render={<Button variant="ghost" size="icon-lg" aria-label="Add a sound" data-testid="add-sound" className="text-muted-foreground" onClick={() => store.addSound()} />}>
        <Speaker />
      </Hint>
      <DropdownMenu>
        <Hint
          label="Examples"
          side="right"
          render={<DropdownMenuTrigger data-testid="add-examples" render={<Button variant="ghost" size="icon-lg" aria-label="Examples" className="text-muted-foreground" />} />}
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
    </nav>
  );
}
