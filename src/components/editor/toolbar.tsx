"use client";

import { Redo2, Undo2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Hint } from "./hint";
import { TOOL_IDS, TOOLS, type ToolId } from "./tools";

type ToolbarProps = {
  tool: ToolId;
  onToolChange: (tool: ToolId) => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
};

function historyShortcuts() {
  return /Mac|iPhone|iPad/.test(navigator.userAgent)
    ? { undo: "⌘Z", redo: "⇧⌘Z" }
    : { undo: "Ctrl+Z", redo: "Ctrl+Y" };
}

export function Toolbar({ tool, onToolChange, canUndo, canRedo, onUndo, onRedo }: ToolbarProps) {
  const shortcuts = historyShortcuts();

  return (
    <div className="absolute bottom-4 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-xl border bg-background p-1 shadow-[0_1px_2px_rgb(0_0_0/0.04),0_8px_24px_-8px_rgb(0_0_0/0.16)]">
      <ToggleGroup
        aria-label="Tools"
        spacing={1}
        value={[tool]}
        onValueChange={(value) => {
          const next = TOOL_IDS.find((id) => id === value[0]);
          if (next !== undefined) onToolChange(next);
        }}
      >
        {TOOL_IDS.map((id) => {
          const { label, shortcut, icon: Icon } = TOOLS[id];
          return (
            <Hint
              key={id}
              label={label}
              shortcut={shortcut}
              render={
                <ToggleGroupItem
                  value={id}
                  size="lg"
                  aria-label={label}
                  className="w-9 px-0 aria-pressed:bg-foreground aria-pressed:text-background aria-pressed:hover:bg-foreground/85 aria-pressed:hover:text-background"
                />
              }
            >
              <Icon />
            </Hint>
          );
        })}
      </ToggleGroup>
      <Separator orientation="vertical" className="mx-1 my-2" />
      <Hint
        label="Undo"
        shortcut={shortcuts.undo}
        render={
          <Button variant="ghost" size="icon-lg" aria-label="Undo" disabled={!canUndo} onClick={onUndo} />
        }
      >
        <Undo2 />
      </Hint>
      <Hint
        label="Redo"
        shortcut={shortcuts.redo}
        render={
          <Button variant="ghost" size="icon-lg" aria-label="Redo" disabled={!canRedo} onClick={onRedo} />
        }
      >
        <Redo2 />
      </Hint>
    </div>
  );
}
