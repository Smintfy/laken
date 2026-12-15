"use client";

import { useSyncExternalStore } from "react";

import { STATIC_CATALOG, parseCatalog } from "@/lib/agent/models";
import type { ModelCatalog } from "@/lib/agent/models";

let catalog: ModelCatalog = STATIC_CATALOG;
let loading: Promise<ModelCatalog> | undefined;
const listeners = new Set<() => void>();

async function fetchCatalog(): Promise<ModelCatalog> {
  try {
    const response = await fetch("/api/models");
    if (!response.ok) { throw new Error(`/api/models answered ${response.status}`); }
    return parseCatalog(await response.json());
  } catch (error) {
    // oxlint-disable-next-line no-console -- the composer offers only Claude's efforts; the console keeps the cause
    console.error("[models] the model catalog could not be read", error);
    return STATIC_CATALOG;
  }
}

/** The efforts each model offers, read once per page. Only Claude's when they cannot be read. */
export function modelCatalog(): Promise<ModelCatalog> {
  loading ??= fetchCatalog().then((loaded) => {
    catalog = loaded;
    for (const notify of listeners) { notify(); }
    return loaded;
  });
  return loading;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  void modelCatalog();
  return () => listeners.delete(listener);
}

/** The efforts each model offers, read once per page. Only Claude's until they arrive, and when they cannot be read. */
export function useModelCatalog(): ModelCatalog {
  return useSyncExternalStore(subscribe, () => catalog, () => STATIC_CATALOG);
}
