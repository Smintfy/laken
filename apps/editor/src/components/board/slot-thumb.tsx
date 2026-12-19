"use client";

import { useEffect, useState } from "react";
import type { EngineClientApi } from "@laken/engine/runtime/client";

import { Loader, Play, Speaker, Stop } from "@laken/ui/components/icons";
import type { CardForm } from "@/lib/board/delta";
import type { TakeFields } from "@/lib/board/doc";
import type { SlotHeld } from "@/lib/board/slots";
import { cn } from "@laken/ui/lib/utils";
import { coarseOutline, pngSize, thumbSize } from "./slot-view";
import { Waveform } from "./sound-node";
import type { CardPlayback } from "./sound-playback";
import { getBoard } from "./use-board";
import { usePreviewRef } from "./use-preview-ref";

const made = new Map<string, Promise<Uint8Array | null>>();
const MADE_KEPT = 48;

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

type ArtHeld = Extract<SlotHeld<CardForm>, { kind: "art" }>;

export function SlotThumb({ art, asset }: { art: ArtHeld | null; asset: string | null }) {
  const preview = art?.preview?.asset === asset ? art.preview : null;
  const source = preview === null && art !== null ? art.source : null;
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
        // oxlint-disable-next-line nextjs/no-img-element
        <img ref={ref} alt="" style={size} className="max-w-none [image-rendering:pixelated]" />
      )}
    </span>
  );
}

const PLAYING_ICON = { loading: Loader, playing: Stop } as const;
/** A sound slot's thumb: its waveform, and the play state over it while it loads or plays. Empty, it marks itself a sound slot with a faint speaker. */
export function SoundThumb({ take, playback }: { take: TakeFields | null; playback: CardPlayback }) {
  const Icon = playback.status === "loading" || playback.status === "playing" ? PLAYING_ICON[playback.status] : Play;
  const busy = playback.status === "loading" || playback.status === "playing";
  return (
    <span className={cn("relative grid size-8 shrink-0 place-items-center overflow-hidden border", take === null ? "border-dashed border-faint" : "border-ink bg-well")}>
      {take !== null && (
        <span className={cn("flex size-full", busy && "opacity-30")}>
          <Waveform outline={coarseOutline(take.facts.outline)} clips={take.facts.clips} testId="slot-wave" />
        </span>
      )}
      {take !== null && <Icon className={cn("absolute", !busy && "hidden group-hover/thumb:block group-focus-visible/thumb:block")} />}
      {take === null && <Speaker className="text-faint" data-testid="slot-sound-empty" />}
    </span>
  );
}
