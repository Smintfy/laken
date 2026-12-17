"use client";

import { useState } from "react";
import { useDefaultLayout, usePanelRef } from "react-resizable-panels";

import { Hint } from "@/components/editor/hint";
import { PanelLeft } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { NodeId } from "@/lib/board/doc";
import type { LiveProjectsSnapshot } from "@/lib/live/projects";
import { cn } from "@/lib/utils";
import { AssetsPanel } from "./assets-panel";
import { ComponentsTab } from "./components-tab";
import { PageList } from "./page-list";
import { PaintingDots } from "./painting-dots";
import { ProjectMenu } from "./project-menu";
import { useRuns } from "./use-board";

type OpenProjects = Extract<LiveProjectsSnapshot, { status: "open" }>;

const SIDEBAR_TABS = { components: "Components", assets: "Assets" } as const;
export type SidebarTab = keyof typeof SIDEBAR_TABS;
const TAB_IDS: ReadonlyArray<SidebarTab> = ["components", "assets"];

/** The Pages panel shut to its heading, and at its smallest open: the heading over one row. */
const PAGES_SHUT = 48;
const PAGES_MIN = 84;

/** A folder tab over the strip's ink line. The tabs share the strip's width equally. The open one covers the line, so it runs into the page below. */
const FOLDER_TAB = cn(
  "h-control flex-1 border border-b-0 border-ink bg-muted px-3 text-muted-foreground shadow-[inset_1px_1px_0_var(--card)] frame-none",
  "hover:frame-none hover:bg-accent hover:text-foreground",
  "aria-pressed:-mb-px aria-pressed:box-content aria-pressed:frame-none aria-pressed:bg-popover aria-pressed:text-foreground aria-pressed:shadow-[inset_1px_1px_0_var(--bevel-hi)]",
);

type SidebarProps = {
  title: string;
  projects: OpenProjects;
  tab: SidebarTab;
  onTabChange: (tab: SidebarTab) => void;
  onClose: () => void;
  /** Opens the page of a node and selects it there. */
  onShow: (id: NodeId) => void;
};

/** The project's title and menu, its pages, and its Components and Assets, docked on the left of the board. */
export function Sidebar({ title, projects, tab, onTabChange, onClose, onShow }: SidebarProps) {
  const layout = useDefaultLayout({ id: "laken:sidebar" });
  const pages = usePanelRef();
  // The Pages panel shuts to its heading, by its chevron or by dragging the handle up past one row.
  const [pagesShown, setPagesShown] = useState(true);
  return (
    <aside className="flex size-full flex-col bg-popover slab text-popover-foreground" data-testid="sidebar">
      <div className="box-content flex h-12 shrink-0 items-center gap-1 border-b px-2">
        <ProjectMenu title={title} projects={projects} />
        <PaintingCount />
        <Hint
          label="Hide sidebar"
          side="bottom"
          render={<Button variant="ghost" size="icon" aria-label="Hide sidebar" data-testid="sidebar-hide" className="ml-auto text-muted-foreground" onClick={onClose} />}
        >
          <PanelLeft />
        </Hint>
      </div>
      <ResizablePanelGroup orientation="vertical" className="min-h-0 flex-1" {...layout}>
        <ResizablePanel
          id="pages"
          panelRef={pages}
          defaultSize={120}
          minSize={PAGES_MIN}
          collapsible
          collapsedSize={PAGES_SHUT}
          groupResizeBehavior="preserve-pixel-size"
          onResize={() => setPagesShown(!(pages.current?.isCollapsed() ?? false))}
        >
          <PageList shown={pagesShown} onShownChange={(shown) => (shown ? pages.current?.expand() : pages.current?.collapse())} />
        </ResizablePanel>
        <ResizableHandle className="shadow-[0_1px_0_var(--bevel-hi)]" />
        <ResizablePanel id="tabs" minSize={120} className="flex flex-col">
          <ToggleGroup
            aria-label="Sidebar"
            spacing={1}
            value={[tab]}
            className="h-control-lg w-full shrink-0 items-end border-b border-ink px-2"
            onValueChange={(value) => {
              const next = TAB_IDS.find((id) => id === value[0]);
              if (next !== undefined) { onTabChange(next); }
            }}
          >
            {TAB_IDS.map((id) => (
              <ToggleGroupItem key={id} value={id} data-testid={`sidebar-tab-${id}`} className={FOLDER_TAB}>
                {SIDEBAR_TABS[id]}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          {tab === "components" && <ComponentsTab onShow={onShow} />}
          {tab === "assets" && <AssetsPanel />}
        </ResizablePanel>
      </ResizablePanelGroup>
    </aside>
  );
}

/** How many nodes of this project Claude is painting, while there are any. */
export function PaintingCount() {
  const count = [...useRuns().values()].filter((run) => run.state.status === "working").length;
  if (count === 0) { return null; }
  return (
    <span className="flex h-control-sm shrink-0 items-center gap-2 px-2 whitespace-nowrap text-muted-foreground tabular-nums" data-testid="painting-count">
      <PaintingDots />
      {count} painting
    </span>
  );
}
