"use client";

import { useState } from "react";
import { useDefaultLayout, usePanelRef } from "react-resizable-panels";

import { Hint } from "@/components/editor/hint";
import { PanelLeft } from "@laken/ui/components/icons";
import { Button } from "@laken/ui/components/ui/button";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@laken/ui/components/ui/resizable";
import { ToggleGroup, ToggleGroupItem } from "@laken/ui/components/ui/toggle-group";
import type { NodeId } from "@/lib/board/doc";
import type { LiveProjectsSnapshot } from "@/lib/live/projects";
import { cn } from "@laken/ui/lib/utils";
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

const PAGES_SHUT = 48;
const PAGES_MIN = 84;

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
  onShow: (id: NodeId) => void;
};

export function Sidebar({ title, projects, tab, onTabChange, onClose, onShow }: SidebarProps) {
  const layout = useDefaultLayout({ id: "laken:sidebar" });
  const pages = usePanelRef();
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
