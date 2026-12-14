"use client";

import { useEffect, useState } from "react";

import type { AssetPayload } from "@/lib/engine/runtime/protocol";
import type { ArtStudio } from "@/lib/studio/art-studio";

export interface LoadedAsset {
  payload: AssetPayload;
  /** The build this payload came from. Older than the current one while a newer payload loads. */
  version: number;
}

/**
 * One asset, refetched after every build; `full` adds its animation frames and painting steps.
 * While the next build's payload is loading it keeps returning the previous one, so the canvas
 * never blanks between builds.
 */
export function useAsset(studio: ArtStudio, version: number, name: string | null, full: boolean): LoadedAsset | null {
  const [loaded, setLoaded] = useState<(LoadedAsset & { name: string; full: boolean }) | null>(null);

  useEffect(() => {
    if (name === null) { return; }
    let current = true;
    void studio.asset(name, full).then((payload) => {
      if (current && payload) { setLoaded({ name, full, version, payload }); }
    });
    return () => {
      current = false;
    };
  }, [studio, name, full, version]);

  return loaded !== null && loaded.name === name && loaded.full === full ? loaded : null;
}
