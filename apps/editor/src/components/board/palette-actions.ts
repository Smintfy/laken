import { toast } from "sonner";
import { messageOf } from "@laken/engine/core/errors";

import { MAX_PALETTE_COLORS } from "@/lib/agent/config";
import type { NodeId } from "@/lib/board/doc";
import { collected } from "@/lib/board/palette";
import type { Counted } from "@/lib/board/palette";
import type { LiveStore } from "@/lib/live/client";
import { plural } from "@/lib/steer/outline";

export async function paletteFromSelection(store: LiveStore, arts: ReadonlyArray<NodeId>): Promise<void> {
  let counts: Array<Counted | null>;
  try {
    counts = await store.colorsOf(arts);
  } catch (error) {
    toast.error(`Could not count the colors: ${messageOf(error)}`);
    return;
  }
  const read = counts.filter((count) => count !== null);
  if (read.length === 0) {
    toast.error(arts.length === 1 ? "Could not count the colors: the art file does not load" : "Could not count the colors: none of the art files load");
    return;
  }
  const { colors, left } = collected(read);
  store.addPalette({ colors, link: arts });
  const unread = counts.length - read.length;
  if (unread > 0) { toast.error(`${plural(unread, "art node")} left out: ${unread === 1 ? "its file does not" : "their files do not"} load`); }
  if (left > 0) { toast.error(`${plural(left, "color")} left out: a palette holds ${MAX_PALETTE_COLORS}`); }
}
