"use client";

import { ChevronDown, PanelLeft, PanelRight } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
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

const PANEL_TOGGLE = "text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground";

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
    <header className="grid h-12 shrink-0 grid-cols-[1fr_auto_1fr] items-center px-2">
      <Hint
        label={leftPanelOpen ? "Hide palette" : "Show palette"}
        side="bottom"
        render={
          <Button
            variant="ghost"
            size="icon"
            aria-label="Toggle palette"
            aria-pressed={leftPanelOpen}
            className={`justify-self-start ${PANEL_TOGGLE}`}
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
        className="h-8 w-72 border-transparent bg-transparent text-center text-sm font-medium shadow-none hover:bg-foreground/[0.05] focus-visible:bg-background md:text-sm dark:bg-transparent"
        onChange={(event) => onTitleChange(event.target.value)}
        onBlur={onTitleCommit}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === "Escape") event.currentTarget.blur();
        }}
      />

      <div className="flex items-center justify-self-end gap-1">
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button className="bg-brand px-3 text-brand-foreground hover:bg-brand/90 aria-expanded:bg-brand/90 focus-visible:ring-brand/40" />
            }
          >
            Export
            <ChevronDown data-icon="inline-end" className="opacity-80" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-44">
            <DropdownMenuGroup>
              <DropdownMenuLabel>Export PNG</DropdownMenuLabel>
              {EXPORT_SCALES.map((scale) => (
                <DropdownMenuItem key={scale} onClick={() => onExport(scale)}>
                  {scale}×
                  <DropdownMenuShortcut className="tracking-normal tabular-nums">
                    {SIZE * scale} px
                  </DropdownMenuShortcut>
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
              className={PANEL_TOGGLE}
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
