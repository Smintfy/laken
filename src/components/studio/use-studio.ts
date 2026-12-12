"use client";

import { useEffect, useState, useSyncExternalStore } from "react";

import type { AssetPayload } from "@/lib/pxl/runtime/protocol";
import { createPxlClient } from "@/lib/pxl/runtime/spawn";
import { DEFAULT_TITLE, type StoredStudio, type StudioSnapshot, type StudioStorage, StudioStore } from "@/lib/studio/store";

const STORAGE_KEY = "laken:studio:v1";

function parseStored(value: unknown): StoredStudio | null {
  if (typeof value !== "object" || value === null) return null;
  const { title, source } = value as Record<string, unknown>;
  return typeof title === "string" && typeof source === "string" ? { title, source } : null;
}

const browserStorage: StudioStorage = {
  load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw === null ? null : parseStored(JSON.parse(raw));
    } catch {
      // Unreadable or blocked storage falls through to an empty studio.
      return null;
    }
  },
  save(doc) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(doc));
    } catch {
      // Quota or blocked storage: keep working in memory.
    }
  },
};

let store: StudioStore | undefined;

/**
 * The page's studio. It owns the engine worker, so there is one for the lifetime of the page.
 * Client only: load the component that calls this with `ssr: false`.
 */
export function getStudioStore(): StudioStore {
  return (store ??= new StudioStore(createPxlClient(), browserStorage, { title: DEFAULT_TITLE, source: "" }));
}

export function useStudio(): { store: StudioStore; state: StudioSnapshot } {
  const studio = getStudioStore();
  return { store: studio, state: useSyncExternalStore(studio.subscribe, studio.getSnapshot, studio.getSnapshot) };
}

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
export function useAsset(name: string | null, full: boolean): LoadedAsset | null {
  const { store: studio, state } = useStudio();
  const [loaded, setLoaded] = useState<(LoadedAsset & { name: string; full: boolean }) | null>(null);
  const { version } = state;

  useEffect(() => {
    if (name === null) return;
    let current = true;
    void studio.asset(name, full).then((payload) => {
      if (current && payload) setLoaded({ name, full, version, payload });
    });
    return () => {
      current = false;
    };
  }, [studio, name, full, version]);

  return loaded !== null && loaded.name === name && loaded.full === full ? loaded : null;
}
