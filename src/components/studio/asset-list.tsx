"use client";

import { memo, useLayoutEffect, useRef } from "react";

import { Badge } from "@/components/ui/badge";
import { Item, ItemActions, ItemContent, ItemMedia, ItemTitle } from "@/components/ui/item";
import type { AssetInfo } from "@/lib/engine/runtime/protocol";
import type { ArtStudio } from "@/lib/studio/art-studio";
import type { AssetGroup } from "./asset-groups";
import { AssetThumb } from "./asset-thumb";

type AssetListProps = {
  studio: ArtStudio;
  groups: Array<AssetGroup>;
  selected: string | null;
  version: number;
  showChanges: boolean;
};

/** An asset's size and frames, for its row's tooltip. */
function detail(asset: AssetInfo): string {
  if (!asset.result.ok) { return "error"; }
  const { w, h, frames } = asset.result;
  return frames > 1 ? `${w}×${h} · ${frames} frames` : `${w}×${h}`;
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
          <h4 className="flex h-control items-center justify-between px-2 tracking-[0.06em] text-faint uppercase">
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
                className="gap-2 px-2 py-1 hover:bg-muted/50 aria-current:bg-muted"
                title={`${asset.name} · ${detail(asset)}`}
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
