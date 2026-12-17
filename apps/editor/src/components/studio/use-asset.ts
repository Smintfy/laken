"use client";

import { useEffect, useState } from "react";
import type { AssetPayload } from "@laken/engine/runtime/protocol";

import type { ArtStudio } from "@/lib/studio/art-studio";

export interface LoadedAsset {
  payload: AssetPayload;
  version: number;
}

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
