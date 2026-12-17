"use client";

import { Hint } from "@/components/editor/hint";
import { PanelLeft } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { NodeId } from "@/lib/board/doc";
import type { LiveProjectsSnapshot } from "@/lib/live/projects";
import { AssetsPanel } from "./assets-panel";
import { ComponentsTab } from "./components-tab";
import { NodesTab } from "./nodes-tab";
import { PaintingDots } from "./painting-dots";
import { ProjectMenu } from "./project-menu";
import { useRuns } from "./use-board";

type OpenProjects = Extract<LiveProjectsSnapshot, { status: "open" }>;

export const SIDEBAR_TABS = { nodes: "Nodes", components: "Components", assets: "Assets" } as const;
export type SidebarTab = keyof typeof SIDEBAR_TABS;
const TAB_IDS: ReadonlyArray<SidebarTab> = ["nodes", "components", "assets"];

type SidebarProps = {
  title: string;
  projects: OpenProjects;
  tab: SidebarTab;
  onTabChange: (tab: SidebarTab) => void;
  onClose: () => void;
  /** Selects nodes on the open page, as a click on the board does. */
  onSelect: (ids: ReadonlyArray<NodeId>) => void;
  /** Opens the page of a node and selects it there. */
  onShow: (id: NodeId) => void;
};

/** The project's title and menu over its Nodes, Components and Assets, docked on the left of the board. */
export function Sidebar({ title, projects, tab, onTabChange, onClose, onSelect, onShow }: SidebarProps) {
  return (
    <aside className="flex w-75 shrink-0 flex-col border-r bg-popover text-popover-foreground" data-testid="sidebar">
      <div className="flex h-12 shrink-0 items-center gap-0.5 border-b px-2">
        <ProjectMenu title={title} projects={projects} />
        <PaintingCount />
        <Hint
          label="Hide sidebar"
          side="bottom"
          render={<Button variant="ghost" size="icon-sm" aria-label="Hide sidebar" data-testid="sidebar-hide" className="ml-auto text-muted-foreground" onClick={onClose} />}
        >
          <PanelLeft />
        </Hint>
      </div>
      <div className="shrink-0 p-2">
        <ToggleGroup
          aria-label="Sidebar"
          size="sm"
          spacing={0}
          value={[tab]}
          className="w-full gap-0.5 bg-muted p-0.5"
          onValueChange={(value) => {
            const next = TAB_IDS.find((id) => id === value[0]);
            if (next !== undefined) { onTabChange(next); }
          }}
        >
          {TAB_IDS.map((id) => (
            <ToggleGroupItem
              key={id}
              value={id}
              data-testid={`sidebar-tab-${id}`}
              className="h-7 flex-1 border border-transparent text-[12.5px] text-muted-foreground hover:bg-transparent aria-pressed:border-border aria-pressed:bg-popover aria-pressed:text-foreground"
            >
              {SIDEBAR_TABS[id]}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      {tab === "nodes" && <NodesTab onSelect={onSelect} />}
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
    <span className="flex h-5 shrink-0 items-center gap-1.5 px-1.5 text-[11px] whitespace-nowrap text-muted-foreground tabular-nums" data-testid="painting-count">
      <PaintingDots />
      {count} painting
    </span>
  );
}
