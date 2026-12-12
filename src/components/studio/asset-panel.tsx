"use client";

import { Search } from "lucide-react";
import type { ReactNode } from "react";

import { Input } from "@/components/ui/input";
import type { AssetPayload } from "@/lib/pxl/runtime/protocol";
import type { Pic } from "@/lib/studio/replay";
import type { StudioStore } from "@/lib/studio/store";
import type { AssetGroup } from "./asset-groups";
import { AssetList } from "./asset-list";
import { PaletteInspector } from "./palette-inspector";
import { StepList } from "./step-list";
import type { Vec } from "./viewport";

type AssetPanelProps = {
  store: StudioStore;
  groups: AssetGroup[];
  total: number;
  loadFailed: boolean;
  selected: string | null;
  version: number;
  filter: string;
  onFilterChange: (filter: string) => void;
  onNavigate: (direction: 1 | -1) => void;
  payload: AssetPayload | null;
  step: number;
  onSeek: (step: number) => void;
  pic: Pic | null;
  hover: Vec | null;
};

function Heading({ title, aside }: { title: string; aside?: ReactNode }) {
  return (
    <h3 className="flex items-baseline justify-between px-1 pb-1.5 text-[13px] font-semibold">
      {title}
      {aside !== undefined && <span className="text-xs font-normal text-muted-foreground tabular-nums">{aside}</span>}
    </h3>
  );
}

export function AssetPanel({
  store,
  groups,
  total,
  loadFailed,
  selected,
  version,
  filter,
  onFilterChange,
  onNavigate,
  payload,
  step,
  onSeek,
  pic,
  hover,
}: AssetPanelProps) {
  const steps = payload?.steps ?? [];
  const assets = groups.flatMap((g) => g.assets);
  // When every asset changed (a file was opened or rewritten), the marks say nothing.
  const showChanges = version > 1 && assets.some((a) => !a.changed);

  return (
    <aside className="flex w-72 shrink-0 flex-col border-l" data-testid="asset-panel">
      <div className="flex flex-col gap-2 p-2 pb-1">
        <div className="flex items-center justify-between">
          <div className="flex rounded-lg bg-muted p-0.5">
            <span className="rounded-md bg-background px-2.5 py-1 text-sm font-medium shadow-[0_1px_2px_rgb(0_0_0/0.06)]">
              Assets
            </span>
          </div>
          <span className="pr-1 text-xs text-muted-foreground tabular-nums">{total}</span>
        </div>
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={filter}
            placeholder="Filter assets"
            aria-label="Filter assets"
            spellCheck={false}
            autoComplete="off"
            className="h-8 border-transparent bg-muted pl-8 shadow-none focus-visible:bg-background dark:bg-muted"
            onChange={(event) => onFilterChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                onNavigate(event.key === "ArrowDown" ? 1 : -1);
              }
              if (event.key === "Escape") onFilterChange("");
            }}
          />
        </div>
      </div>

      <div className="min-h-24 flex-[3] overflow-y-auto overscroll-contain px-2 pb-2">
        {groups.length > 0 ? (
          <AssetList store={store} groups={groups} selected={selected} version={version} showChanges={showChanges} />
        ) : (
          <p className="px-2 py-6 text-center text-sm text-muted-foreground">
            {loadFailed ? "art.px.js did not load" : total === 0 ? "No assets yet" : `Nothing matches “${filter.trim()}”`}
          </p>
        )}
      </div>

      <section className="flex min-h-24 flex-[2] flex-col border-t px-2 pt-3">
        <Heading title="Steps" aside={steps.length > 0 ? steps.length : undefined} />
        {steps.length > 0 ? (
          <StepList steps={steps} current={step} onSeek={onSeek} />
        ) : (
          <p className="px-1 text-sm text-muted-foreground">Select an asset to see how it was painted.</p>
        )}
      </section>

      <section className="flex flex-col gap-2 border-t p-2 pt-3">
        <Heading title="Palette" aside={payload ? Object.keys(payload.palette).length : undefined} />
        <PaletteInspector palette={payload?.palette ?? {}} pic={pic} hover={hover} />
      </section>
    </aside>
  );
}
