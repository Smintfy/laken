"use client";

import { Redo, Undo } from "@laken/ui/components/icons";
import { Button } from "@laken/ui/components/ui/button";
import { Separator } from "@laken/ui/components/ui/separator";
import { ToggleGroup, ToggleGroupItem } from "@laken/ui/components/ui/toggle-group";
import { Hint } from "./hint";
import { TOOL_IDS, TOOLS } from "./tools";
import type { ToolId } from "./tools";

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
    <div className="absolute bottom-4 left-1/2 flex -translate-x-1/2 items-center gap-1 bg-card p-1 text-card-foreground shadow-island">
      <ToggleGroup
        aria-label="Tools"
        spacing={1}
        value={[tool]}
        onValueChange={(value) => {
          const next = TOOL_IDS.find((id) => id === value[0]);
          if (next !== undefined) { onToolChange(next); }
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
                />
              }
            >
              <Icon />
            </Hint>
          );
        })}
      </ToggleGroup>
      <Separator orientation="vertical" className="mx-1" />
      <Hint
        label="Undo"
        shortcut={shortcuts.undo}
        render={
          <Button variant="ghost" size="icon-lg" aria-label="Undo" disabled={!canUndo} onClick={onUndo} />
        }
      >
        <Undo />
      </Hint>
      <Hint
        label="Redo"
        shortcut={shortcuts.redo}
        render={
          <Button variant="ghost" size="icon-lg" aria-label="Redo" disabled={!canRedo} onClick={onRedo} />
        }
      >
        <Redo />
      </Hint>
    </div>
  );
}
