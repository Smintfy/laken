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
    <div ref={listRef} data-testid="asset-list" className="flex flex-col gap-4">
      {groups.map((group) => (
        <section key={group.title} className="flex flex-col gap-1">
          <h4 className="flex items-center justify-between px-2 text-xs font-medium text-muted-foreground">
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
                data-testid="asset-row"
                data-name={asset.name}
                aria-current={current}
                render={<button type="button" onClick={() => studio.select(asset.name)} />}
              >
                <ItemMedia>
                  <AssetThumb studio={studio} name={asset.name} version={version} />
                </ItemMedia>
                <ItemContent className="min-w-0">
                  <ItemTitle>{asset.name}</ItemTitle>
                  <ItemDescription className={cn("tabular-nums", failed && "text-destructive")}>{detail(asset)}</ItemDescription>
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
