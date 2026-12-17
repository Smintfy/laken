import type { AssetInfo, BuildState, EngineBuild } from "@laken/engine/runtime/protocol";

export interface Baseline {
  prints: ReadonlyMap<string, string>;
  hashes: ReadonlyMap<string, string>;
}

export const EMPTY_BASELINE: Baseline = { prints: new Map(), hashes: new Map() };

export function trackChanges(baseline: Baseline, build: EngineBuild): { state: BuildState; baseline: Baseline } {
  if (build.status === "failed") { return { state: build, baseline }; }
  const firstBuild = baseline.prints.size === 0;
  const prints = new Map<string, string>(), hashes = new Map<string, string>();
  const assets: Array<AssetInfo> = build.assets.map(({ print, ...asset }) => {
    prints.set(asset.name, print);
    if (asset.result.ok) { hashes.set(asset.name, asset.result.hash); }
    return {
      ...asset,
      changed: !asset.result.ok || baseline.hashes.get(asset.name) !== asset.result.hash,
      edited: !firstBuild && baseline.prints.get(asset.name) !== print,
    };
  });
  return { state: { ...build, assets }, baseline: { prints, hashes } };
}
