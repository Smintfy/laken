"use client";

import { memo, useLayoutEffect, useRef } from "react";

import type { AssetInfo } from "@/lib/pxl/runtime/protocol";
import type { StudioStore } from "@/lib/studio/store";
import { cn } from "@/lib/utils";
import type { AssetGroup } from "./asset-groups";
import { AssetThumb } from "./asset-thumb";

type AssetListProps = {
  store: StudioStore;
  groups: AssetGroup[];
  selected: string | null;
  version: number;
  showChanges: boolean;
};

function detail(asset: AssetInfo): string {
  if (!asset.result.ok) return "error";
  const { w, h, steps, frames } = asset.result;
  return [`${w}×${h}`, `${steps} step${steps === 1 ? "" : "s"}`, frames > 1 ? `${frames} frames` : ""].filter(Boolean).join(" · ");
}

export const AssetList = memo(function AssetList({ store, groups, selected, version, showChanges }: AssetListProps) {
  const listRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    listRef.current?.querySelector("[aria-current='true']")?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  return (
    <div ref={listRef} data-testid="asset-list" className="flex flex-col gap-3">
      {groups.map((group) => (
        <section key={group.title} className="flex flex-col gap-0.5">
          <h4 className="flex items-center justify-between px-2 pb-0.5 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
            {group.title}
            <span className="tabular-nums">{group.assets.length}</span>
          </h4>
          {group.assets.map((asset) => {
            const failed = !asset.result.ok;
            const changed = showChanges && asset.changed && !failed;
            return (
              <button
                key={asset.name}
                type="button"
                data-testid="asset-row"
                data-name={asset.name}
                aria-current={asset.name === selected}
                onClick={() => store.select(asset.name)}
                className="flex items-center gap-2.5 rounded-lg p-1 pr-2 text-left hover:bg-foreground/[0.05] aria-[current=true]:bg-foreground/[0.07]"
              >
                <AssetThumb store={store} name={asset.name} version={version} />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-[13px] leading-5 font-medium">{asset.name}</span>
                  <span className={cn("truncate text-xs leading-4 text-muted-foreground tabular-nums", failed && "text-destructive")}>
                    {detail(asset)}
                  </span>
                </span>
                {(failed || changed) && (
                  <span
                    aria-label={failed ? "Has an error" : "Changed in the last build"}
                    title={failed ? "Has an error" : "Changed in the last build"}
                    className={cn("size-1.5 shrink-0 rounded-full", failed ? "bg-destructive" : "bg-brand")}
                  />
                )}
              </button>
            );
          })}
        </section>
      ))}
    </div>
  );
});
