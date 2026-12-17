import { Hand, Pointer } from "@laken/ui/components/icons";
import type { PixelIcon } from "@laken/ui/components/icons";

type ToolSpec = { label: string; shortcut: string; icon: PixelIcon };

export const BOARD_TOOLS = {
  select: { label: "Select", shortcut: "V", icon: Pointer },
  hand: { label: "Hand", shortcut: "H", icon: Hand },
} as const satisfies Record<string, ToolSpec>;

export type BoardTool = keyof typeof BOARD_TOOLS;

export const BOARD_TOOL_IDS: ReadonlyArray<BoardTool> = ["select", "hand"];

export function boardToolForKey(key: string): BoardTool | undefined {
  return BOARD_TOOL_IDS.find((id) => BOARD_TOOLS[id].shortcut === key.toUpperCase());
}
