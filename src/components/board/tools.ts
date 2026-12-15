import { Hand, MousePointer2 } from "lucide-react";
import type { LucideIcon } from "lucide-react";

type ToolSpec = { label: string; shortcut: string; icon: LucideIcon };

/** What a drag on empty board does: Select draws a box that selects what it touches, Hand pans. */
export const BOARD_TOOLS = {
  select: { label: "Select", shortcut: "V", icon: MousePointer2 },
  hand: { label: "Hand", shortcut: "H", icon: Hand },
} as const satisfies Record<string, ToolSpec>;

export type BoardTool = keyof typeof BOARD_TOOLS;

export const BOARD_TOOL_IDS: ReadonlyArray<BoardTool> = ["select", "hand"];

export function boardToolForKey(key: string): BoardTool | undefined {
  return BOARD_TOOL_IDS.find((id) => BOARD_TOOLS[id].shortcut === key.toUpperCase());
}
