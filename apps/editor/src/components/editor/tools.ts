import { Eraser, Pencil, ZoomIn } from "@laken/ui/components/icons";
import type { PixelIcon } from "@laken/ui/components/icons";

type ToolSpec = { label: string; shortcut: string; icon: PixelIcon };

export const TOOLS = {
  pencil: { label: "Pencil", shortcut: "B", icon: Pencil },
  eraser: { label: "Eraser", shortcut: "E", icon: Eraser },
  zoom: { label: "Zoom", shortcut: "Z", icon: ZoomIn },
} as const satisfies Record<string, ToolSpec>;

export type ToolId = keyof typeof TOOLS;

export const TOOL_IDS: ReadonlyArray<ToolId> = ["pencil", "eraser", "zoom"];

export function toolForKey(key: string): ToolId | undefined {
  return TOOL_IDS.find((id) => TOOLS[id].shortcut === key.toUpperCase());
}
