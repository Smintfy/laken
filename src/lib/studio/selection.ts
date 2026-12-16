// Which asset the canvas shows after a build: go to what was edited, errors first, and otherwise
// stay put.
import type { AssetInfo, BuildState } from "../engine/runtime/protocol.ts";

type Sized = Pick<AssetInfo, "kind" | "part" | "result">;

const area = (a: Sized) => (a.result.ok ? a.result.w * a.result.h : 0);

/** The one to show out of several: a scene if there is one, else the biggest exported asset. */
export function mainAsset<A extends Sized>(assets: Array<A>): A | undefined {
  const exported = assets.filter((a) => !a.part);
  return exported.find((a) => a.kind === "scene") ?? exported.reduce<A | undefined>((best, a) => (best && area(best) >= area(a) ? best : a), undefined) ?? assets[0];
}

export function pickSelection(
  current: string | null,
  state: BuildState,
  firstBuild: boolean,
): { selected: string | null; /** The selected asset was repainted, so the stage shows it afresh. */ repainted: boolean } {
  // A file that does not load has no assets; keep the name so the view returns once it is fixed.
  if (state.status === "failed") { return { selected: current, repainted: false }; }
  const { assets } = state;
  const stay = assets.some((a) => a.name === current) ? current : (mainAsset(assets)?.name ?? null);
  if (firstBuild) { return { selected: stay, repainted: false }; }

  const changed = assets.filter((a) => a.changed);
  if (!changed.length) { return { selected: stay, repainted: false }; }
  const edited = assets.filter((a) => a.edited);
  // A whole new file edits everything at once; then the piece to look at is its main asset.
  const target =
    edited.find((a) => !a.result.ok) ?? edited.find((a) => a.name === current) ?? mainAsset(edited) ??
    changed.find((a) => a.name === current) ?? mainAsset(changed);
  return target ? { selected: target.name, repainted: target.result.ok } : { selected: stay, repainted: false };
}
