// What changed since the build before: the engine builds each file on its own, so the studio
// remembers enough of the last build to flag the assets that changed and the ones that were edited.
import type { AssetInfo, BuildState, EngineBuild } from "../engine/runtime/protocol.ts";

/** What the last shown build looked like, per asset name. */
export interface Baseline {
  /** Definition prints. Empty before the first build that had assets. */
  prints: ReadonlyMap<string, string>;
  /** Image hashes of the assets that built. */
  hashes: ReadonlyMap<string, string>;
}

export const EMPTY_BASELINE: Baseline = { prints: new Map(), hashes: new Map() };

/**
 * Flag `changed` (its pixels differ) and `edited` (its own definition differs) on every asset.
 * On the first build nothing is edited. A file that does not load leaves the baseline as it was.
 */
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
