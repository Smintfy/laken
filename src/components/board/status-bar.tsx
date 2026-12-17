"use client";

import type { Ref } from "react";

import { IslandSeparator } from "@/components/island";
import { AgentStatus } from "./agent-status";
import { BOARD_TOOLS } from "./tools";
import type { BoardTool } from "./tools";

type StatusBarProps = {
  tool: BoardTool;
  /** Where the board puts its zoom controls, which need the board's own React Flow. */
  zoomSlot: Ref<HTMLDivElement>;
};

/** Docked along the bottom of the board screen: the active tool on the left; the MCP status and the zoom on the right. */
export function StatusBar({ tool, zoomSlot }: StatusBarProps) {
  const { label, icon: Icon } = BOARD_TOOLS[tool];
  return (
    <footer className="box-content flex h-control-sm shrink-0 items-center gap-1 border-t border-ink bg-popover slab pr-1 whitespace-nowrap text-muted-foreground" data-testid="status-bar">
      <span className="flex items-center gap-2 px-2" data-testid="status-tool">
        <Icon />
        {label}
      </span>
      <span className="flex-1" />
      <AgentStatus />
      <IslandSeparator />
      <div ref={zoomSlot} className="flex items-center gap-1" />
    </footer>
  );
}
