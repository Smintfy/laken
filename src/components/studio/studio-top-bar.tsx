"use client";

import { PanelLeft, PanelRight, Plus } from "lucide-react";

import { Hint } from "@/components/editor/hint";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { DEFAULT_TITLE, type StudioStore } from "@/lib/studio/store";
import { type Example, ExamplesMenu } from "./examples-menu";
import { ExportMenu, type ExportTarget } from "./export-menu";

export type Mode = "canvas" | "code";

type StudioTopBarProps = {
  store: StudioStore;
  title: string;
  mode: Mode;
  onModeChange: (mode: Mode) => void;
  onOpenExample: (example: Example) => void;
  /** Start over: a blank art file and an empty chat. */
  onNew: () => void;
  exportTarget: ExportTarget | null;
  canExportAll: boolean;
  onNotice: (notice: { tone: "error" | "info"; text: string }) => void;
  chatOpen: boolean;
  panelOpen: boolean;
  onToggleChat: () => void;
  onTogglePanel: () => void;
};

const PANEL_TOGGLE = "text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground";
const MODES: { value: Mode; label: string }[] = [
  { value: "canvas", label: "Canvas" },
  { value: "code", label: "Code" },
];

export function StudioTopBar({
  store,
  title,
  mode,
  onModeChange,
  onOpenExample,
  onNew,
  exportTarget,
  canExportAll,
  onNotice,
  chatOpen,
  panelOpen,
  onToggleChat,
  onTogglePanel,
}: StudioTopBarProps) {
  return (
    <header className="grid h-12 shrink-0 grid-cols-[1fr_auto_1fr] items-center px-2">
      <div className="flex items-center justify-self-start gap-1">
        <Hint
          label={chatOpen ? "Hide chat" : "Show chat"}
          side="bottom"
          render={
            <Button
              variant="ghost"
              size="icon"
              aria-label="Toggle chat"
              aria-pressed={chatOpen}
              className={PANEL_TOGGLE}
              onClick={onToggleChat}
            />
          }
        >
          <PanelLeft />
        </Hint>
        <Hint
          label="New blank canvas and chat"
          side="bottom"
          render={
            <Button variant="ghost" data-testid="new-canvas" className="px-2.5 text-muted-foreground hover:text-foreground" onClick={onNew} />
          }
        >
          <Plus data-icon="inline-start" />
          New
        </Hint>
      </div>

      <Input
        value={title}
        aria-label="Title"
        placeholder={DEFAULT_TITLE}
        spellCheck={false}
        autoComplete="off"
        className="h-8 w-72 border-transparent bg-transparent text-center text-sm font-medium shadow-none hover:bg-foreground/[0.05] focus-visible:bg-background md:text-sm dark:bg-transparent"
        onChange={(event) => store.setTitle(event.target.value)}
        onBlur={() => {
          if (title.trim() === "") store.setTitle(DEFAULT_TITLE);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === "Escape") event.currentTarget.blur();
        }}
      />

      <div className="flex items-center justify-self-end gap-1">
        <ToggleGroup
          aria-label="View"
          size="sm"
          spacing={0.5}
          value={[mode]}
          onValueChange={(value) => {
            const next = MODES.find((m) => m.value === value[0]);
            if (next) onModeChange(next.value);
          }}
          className="mr-1 rounded-lg bg-foreground/[0.05] p-0.5"
        >
          {MODES.map(({ value, label }) => (
            <ToggleGroupItem
              key={value}
              value={value}
              data-testid={`mode-${value}`}
              className="h-7 px-3 text-[13px] font-medium text-muted-foreground hover:bg-transparent hover:text-foreground aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-[0_1px_2px_rgb(0_0_0/0.08)]"
            >
              {label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <ExamplesMenu onOpen={onOpenExample} />
        <ExportMenu store={store} target={exportTarget} canExportAll={canExportAll} onNotice={onNotice} />
        <Hint
          label={panelOpen ? "Hide assets" : "Show assets"}
          side="bottom"
          render={
            <Button
              variant="ghost"
              size="icon"
              aria-label="Toggle assets"
              aria-pressed={panelOpen}
              className={PANEL_TOGGLE}
              onClick={onTogglePanel}
            />
          }
        >
          <PanelRight />
        </Hint>
      </div>
    </header>
  );
}
