"use client";

import { useEffect, useState } from "react";

import type { SlotArt } from "@/lib/board/slots";
import type { EngineClientApi } from "@/lib/engine/runtime/client";
import { cn } from "@/lib/utils";
import { pngSize, thumbSize } from "./slot-view";
import { getBoard } from "./use-board";
import { usePreviewRef } from "./use-preview-ref";

/** PNGs made for slots whose art's preview shows another asset, by asset and source, least recently used first. */
const made = new Map<string, Promise<Uint8Array | null>>();
/** Each key holds a whole art file. */
const MADE_KEPT = 48;

/** `asset` of `source` as a 1x PNG, or null when there is none: a sheet, or a name the art no longer has. */
function madePng(client: Pick<EngineClientApi, "exportAsset">, source: string, asset: string): Promise<Uint8Array | null> {
  const key = `${asset}\n${source}`;
  const png = made.get(key) ?? client.exportAsset(source, asset, "png", 1).then((file) => file.bytes, () => null);
  made.delete(key);
  made.set(key, png);
  for (const old of made.keys()) {
    if (made.size <= MADE_KEPT) { break; }
    made.delete(old);
  }
  return png;
}

/**
 * A slot's art at 32px: its preview when that shows the slot's asset, else the asset made from
 * its art file. A checker square when there is no picture, and a dashed one for an empty slot.
 */
export function SlotThumb({ art, asset }: { art: SlotArt | null; asset: string | null }) {
  const preview = art?.preview?.asset === asset ? art.preview : null;
  const source = preview === null && art !== null ? art.source : null;
  // Kept while the next one is made, so art being painted does not blink.
  const [loaded, setLoaded] = useState<Uint8Array | null>(null);
  useEffect(() => {
    if (source === null || asset === null) { return; }
    let current = true;
    void madePng(getBoard().client, source, asset).then((png) => {
      if (current) { setLoaded(png); }
    });
    return () => {
      current = false;
    };
  }, [source, asset]);
  const png = preview?.png ?? (source === null ? null : loaded);
  const ref = usePreviewRef(png);
  const art1x = preview ?? (png && pngSize(png));
  const size = art1x && thumbSize(art1x.w, art1x.h);

  return (
    <span className={cn("grid size-8 shrink-0 place-items-center overflow-hidden border", art === null ? "border-dashed border-faint" : "border-ink bg-checker")}>
      {png && size && (
        // The source is an object URL set by the ref; next/image has nothing to optimize.
        // oxlint-disable-next-line nextjs/no-img-element
        <img ref={ref} alt="" style={size} className="max-w-none [image-rendering:pixelated]" />
      )}
    </span>
  );
}
