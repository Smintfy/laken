"use client";

import { Hint } from "@/components/editor/hint";
import { PanelLeft } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Segmented, SegmentedItem } from "@/components/segmented";
import type { NodeId } from "@/lib/board/doc";
import type { LiveProjectsSnapshot } from "@/lib/live/projects";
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
  return (
    <aside className="box-content flex w-75 shrink-0 flex-col border-r bg-popover text-popover-foreground" data-testid="sidebar">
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
      <PageList />
      <div className="shrink-0 px-4 py-2">
        <Segmented
          aria-label="Sidebar"
          value={[tab]}
          className="w-full"
          onValueChange={(value) => {
            const next = TAB_IDS.find((id) => id === value[0]);
            if (next !== undefined) { onTabChange(next); }
          }}
        >
          {TAB_IDS.map((id) => (
            <SegmentedItem key={id} value={id} data-testid={`sidebar-tab-${id}`}>
              {SIDEBAR_TABS[id]}
            </SegmentedItem>
          ))}
        </Segmented>
      </div>
      {tab === "components" && <ComponentsTab onShow={onShow} />}
      {tab === "assets" && <AssetsPanel />}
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
