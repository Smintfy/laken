"use client";

import { memo, useLayoutEffect, useRef } from "react";

import { Badge } from "@/components/ui/badge";
import { Item, ItemActions, ItemContent, ItemDescription, ItemMedia, ItemTitle } from "@/components/ui/item";
import type { AssetInfo } from "@/lib/engine/runtime/protocol";
import type { ArtStudio } from "@/lib/studio/art-studio";
import { cn } from "@/lib/utils";
import type { AssetGroup } from "./asset-groups";
import { AssetThumb } from "./asset-thumb";

type AssetListProps = {
  studio: ArtStudio;
  groups: Array<AssetGroup>;
  selected: string | null;
  version: number;
  showChanges: boolean;
};

function detail(asset: AssetInfo): string {
  if (!asset.result.ok) { return "error"; }
  const { w, h, steps, frames } = asset.result;
  return [`${w}×${h}`, `${steps} step${steps === 1 ? "" : "s"}`, frames > 1 ? `${frames} frames` : ""].filter(Boolean).join(" · ");
}

export const AssetList = memo(function AssetList({ studio, groups, selected, version, showChanges }: AssetListProps) {
  const listRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    listRef.current?.querySelector("[aria-current='true']")?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  return (
    <div ref={listRef} data-testid="asset-list" className="flex flex-col">
      {groups.map((group) => (
        <section key={group.title} className="flex flex-col">
          <h4 className="flex items-center justify-between px-0.5 pt-2 pb-1.5 font-mono text-[10.5px] font-medium tracking-[0.06em] text-faint uppercase">
            {group.title}
            <span className="tabular-nums">{group.assets.length}</span>
          </h4>
          {group.assets.map((asset) => {
            const failed = !asset.result.ok;
            const changed = showChanges && asset.changed && !failed;
            const current = asset.name === selected;
            return (
              <Item
                key={asset.name}
                size="xs"
                variant={current ? "muted" : "default"}
                className="gap-2.5 p-1.5 hover:bg-muted/50 aria-current:bg-muted aria-current:shadow-[inset_2px_0_0_var(--port-art)]"
                data-testid="asset-row"
                data-name={asset.name}
                aria-current={current}
                render={<button type="button" onClick={() => studio.select(asset.name)} />}
              >
                <ItemMedia>
                  <AssetThumb studio={studio} name={asset.name} version={version} />
                </ItemMedia>
                <ItemContent className="min-w-0 gap-0.5">
                  <ItemTitle className="text-[12.5px] font-normal">{asset.name}</ItemTitle>
                  <ItemDescription className={cn("font-mono text-[10.5px] text-faint tabular-nums", failed && "text-destructive")}>{detail(asset)}</ItemDescription>
                </ItemContent>
                {(failed || changed) && (
                  <ItemActions>
                    <Badge variant={failed ? "destructive" : "secondary"}>{failed ? "Error" : "Changed"}</Badge>
                  </ItemActions>
                )}
              </Item>
            );
          })}
        </section>
      ))}
    </div>
  );
});
