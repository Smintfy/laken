"use client";

import type { ReactNode } from "react";
import { useDefaultLayout } from "react-resizable-panels";

import { Search } from "@/components/icons";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import type { AssetPayload } from "@/lib/engine/runtime/protocol";
import type { Pic } from "@/lib/studio/pixels";
import type { ArtStudio } from "@/lib/studio/art-studio";
import type { AssetGroup } from "./asset-groups";
import { AssetList } from "./asset-list";
import { PaletteInspector } from "./palette-inspector";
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
  pic: Pic | null;
  hover: Vec | null;
};

/** A panel's heading, with a quiet count or note at its end. */
export function Heading({ title, aside }: { title: string; aside?: ReactNode }) {
  return (
    <h3 className="flex h-control items-center justify-between">
      {title}
      {aside !== undefined && <span className="text-faint tabular-nums">{aside}</span>}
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
  pic,
  hover,
}: AssetPanelProps) {
  const assets = groups.flatMap((g) => g.assets);
  // When every asset changed (a file was opened or rewritten), the marks say nothing.
  const showChanges = version > 1 && assets.some((a) => !a.changed);
  const layout = useDefaultLayout({ id: "laken:assets" });

  return (
    <aside className="flex size-full flex-col bg-card slab" data-testid="asset-panel">
      <ResizablePanelGroup orientation="vertical" {...layout}>
        <ResizablePanel id="list" minSize={160} className="flex flex-col">
      <div className="flex flex-col gap-2 px-4 py-2">
        <Heading title="Assets" aside={total} />
        <InputGroup>
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput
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

      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        {groups.length > 0 ? (
          <AssetList studio={studio} groups={groups} selected={selected} version={version} showChanges={showChanges} />
        ) : (
          <p className="px-2 py-6 text-center text-muted-foreground">
            {loadFailed ? "art.js did not load" : total === 0 ? "No assets yet" : `Nothing matches “${filter.trim()}”`}
          </p>
        )}
      </div>

        </ResizablePanel>
        <ResizableHandle className="shadow-[0_1px_0_var(--bevel-hi)]" />
        <ResizablePanel id="palette" defaultSize={208} minSize={88} groupResizeBehavior="preserve-pixel-size">
          <section className="flex h-full flex-col gap-2 overflow-y-auto px-4 pt-2 pb-4">
            <PaletteInspector palette={payload?.palette ?? {}} pic={pic} hover={hover} />
          </section>
        </ResizablePanel>
      </ResizablePanelGroup>
    </aside>
  );
}
