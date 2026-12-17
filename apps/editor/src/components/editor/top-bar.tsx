"use client";

import { ChevronDown, PanelLeft, PanelRight } from "@laken/ui/components/icons";
import { Button } from "@laken/ui/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@laken/ui/components/ui/dropdown-menu";
import { Input } from "@laken/ui/components/ui/input";
import { SIZE } from "@/lib/sprite";
import { Hint } from "./hint";

const EXPORT_SCALES = [1, 8, 16] as const;
export type ExportScale = (typeof EXPORT_SCALES)[number];

type TopBarProps = {
  title: string;
  onTitleChange: (title: string) => void;
  onTitleCommit: () => void;
  onExport: (scale: ExportScale) => void;
  leftPanelOpen: boolean;
  rightPanelOpen: boolean;
  onToggleLeftPanel: () => void;
  onToggleRightPanel: () => void;
};

export function TopBar({
  title,
  onTitleChange,
  onTitleCommit,
  onExport,
  leftPanelOpen,
  rightPanelOpen,
  onToggleLeftPanel,
  onToggleRightPanel,
}: TopBarProps) {
  return (
    <header className="box-content grid h-12 shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-2 border-b border-ink bg-card px-2 slab">
      <Hint
        label={leftPanelOpen ? "Hide palette" : "Show palette"}
        side="bottom"
        render={
          <Button
            variant="ghost"
            size="icon"
            aria-label="Toggle palette"
            aria-pressed={leftPanelOpen}
            className="justify-self-start"
            onClick={onToggleLeftPanel}
          />
        }
      >
        <PanelLeft />
      </Hint>

      <Input
        value={title}
        aria-label="Sprite title"
        placeholder="Untitled"
        spellCheck={false}
        autoComplete="off"
        className="w-72 text-center"
        onChange={(event) => onTitleChange(event.target.value)}
        onBlur={onTitleCommit}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === "Escape") { event.currentTarget.blur(); }
        }}
      />

      <div className="flex items-center justify-self-end gap-1">
        <DropdownMenu>
          <DropdownMenuTrigger
            render={<Button />}
          >
            Export
            <ChevronDown data-icon="inline-end" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-44">
            <DropdownMenuGroup>
              <DropdownMenuLabel>Export PNG</DropdownMenuLabel>
              {EXPORT_SCALES.map((scale) => (
                <DropdownMenuItem key={scale} onClick={() => onExport(scale)}>
                  {scale}×
                  <DropdownMenuShortcut>{SIZE * scale} px</DropdownMenuShortcut>
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        <Hint
          label={rightPanelOpen ? "Hide properties" : "Show properties"}
          side="bottom"
          render={
            <Button
              variant="ghost"
              size="icon"
              aria-label="Toggle properties"
              aria-pressed={rightPanelOpen}
              onClick={onToggleRightPanel}
            />
          }
        >
          <PanelRight />
        </Hint>
      </div>
    </header>
  );
}
