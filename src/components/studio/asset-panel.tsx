"use client";

import type { ReactNode } from "react";

import { Search } from "@/components/icons";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import type { AssetPayload } from "@/lib/engine/runtime/protocol";
import type { Pic } from "@/lib/studio/replay";
import type { ArtStudio } from "@/lib/studio/art-studio";
import type { AssetGroup } from "./asset-groups";
import { AssetList } from "./asset-list";
import { PaletteInspector } from "./palette-inspector";
import { StepList } from "./step-list";
import type { Vec } from "./viewport";

type AssetPanelProps = {
  studio: ArtStudio;
  groups: Array<AssetGroup>;
  total: number;
  loadFailed: boolean;
  selected: string | null;
  version: number;
  filter: string;
  onFilterChange: (filter: string) => void;
  onNavigate: (direction: 1 | -1) => void;
  payload: AssetPayload | null;
  step: number | null;
  onInspect: (step: number | null) => void;
  pic: Pic | null;
  hover: Vec | null;
};

/** A panel's heading, with a quiet count or note at its end. */
export function Heading({ title, aside }: { title: string; aside?: ReactNode }) {
  return (
    <h3 className="flex items-baseline justify-between text-xs font-semibold">
      {title}
      {aside !== undefined && <span className="font-mono text-[11px] font-normal text-faint tabular-nums">{aside}</span>}
    </h3>
  );
}

export function AssetPanel({
  studio,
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
  onInspect,
  pic,
  hover,
}: AssetPanelProps) {
  const steps = payload?.steps ?? [];
  const assets = groups.flatMap((g) => g.assets);
  // When every asset changed (a file was opened or rewritten), the marks say nothing.
  const showChanges = version > 1 && assets.some((a) => !a.changed);

  return (
    <aside className="flex w-80 shrink-0 flex-col border-l bg-popover" data-testid="asset-panel">
      <div className="flex flex-col gap-2.5 px-3.5 pt-3 pb-2">
        <Heading title="Assets" aside={total} />
        <InputGroup className="h-[30px] border-border dark:bg-transparent">
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput
            className="text-xs md:text-xs"
            value={filter}
            placeholder="Filter assets"
            aria-label="Filter assets"
            spellCheck={false}
            autoComplete="off"
            onChange={(event) => onFilterChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                onNavigate(event.key === "ArrowDown" ? 1 : -1);
              }
              if (event.key === "Escape") { onFilterChange(""); }
            }}
          />
        </InputGroup>
      </div>

      <div className="min-h-24 flex-[3] overflow-y-auto overscroll-contain px-3.5 pb-3">
        {groups.length > 0 ? (
          <AssetList studio={studio} groups={groups} selected={selected} version={version} showChanges={showChanges} />
        ) : (
          <p className="px-2 py-6 text-center text-xs text-muted-foreground">
            {loadFailed ? "art.js did not load" : total === 0 ? "No assets yet" : `Nothing matches “${filter.trim()}”`}
          </p>
        )}
      </div>

      <section className="flex min-h-24 flex-[2] flex-col gap-2.5 border-t px-3.5 py-3">
        <Heading title="Steps" aside={steps.length > 0 ? steps.length : undefined} />
        {steps.length > 0 ? (
          <StepList steps={steps} current={step} onInspect={onInspect} />
        ) : (
          <p className="text-xs text-muted-foreground">Select an asset to see how it was painted.</p>
        )}
      </section>

      <section className="flex flex-col gap-2.5 border-t px-3.5 py-3">
        <Heading title="Palette" aside={payload ? Object.keys(payload.palette).length : undefined} />
        <PaletteInspector palette={payload?.palette ?? {}} pic={pic} hover={hover} />
      </section>
    </aside>
  );
}
