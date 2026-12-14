import type { AssetInfo } from "@/lib/engine/runtime/protocol";

export type AssetGroup = { title: string; assets: Array<AssetInfo> };

const GROUPS: Array<{ title: string; test: (asset: AssetInfo) => boolean }> = [
  { title: "Scenes", test: (a) => !a.part && a.kind === "scene" },
  { title: "Anims", test: (a) => !a.part && a.kind === "anim" },
  { title: "Sprites", test: (a) => !a.part && a.kind === "sprite" },
  { title: "Parts", test: (a) => a.part },
];

/** The asset list as the panel shows it, filtered by name. Arrow keys walk the same order. */
export function groupAssets(assets: Array<AssetInfo>, filter: string): Array<AssetGroup> {
  const query = filter.trim().toLowerCase();
  const shown = query ? assets.filter((a) => a.name.toLowerCase().includes(query)) : assets;
  return GROUPS.flatMap(({ title, test }) => {
    const matched = shown.filter(test);
    return matched.length > 0 ? [{ title, assets: matched }] : [];
  });
}

export function neighbor(groups: Array<AssetGroup>, current: string | null, direction: 1 | -1): string | null {
  const names = groups.flatMap((g) => g.assets.map((a) => a.name));
  if (names.length === 0) { return null; }
  const index = current === null ? -1 : names.indexOf(current);
  if (index === -1) { return names[direction === 1 ? 0 : names.length - 1]; }
  return names[Math.min(Math.max(index + direction, 0), names.length - 1)];
}
