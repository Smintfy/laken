"use client";

import { useEffect, useState, useSyncExternalStore } from "react";

import { createBoard } from "@/lib/board/board";
import type { Board } from "@/lib/board/board";
import type { NodeId } from "@/lib/board/doc";
import type { Run } from "@/lib/board/runs";
import { idbStorage } from "@/lib/board/storage-idb";
import type { BoardSnapshot } from "@/lib/board/store";
import { createEngineClient } from "@/lib/engine/runtime/spawn";
import type { ArtStudio, ArtStudioSnapshot } from "@/lib/studio/art-studio";

let board: Board | undefined;

/**
 * The page's board. It owns the engine worker and the open chats, so there is one for the
 * lifetime of the page. Client only: load the component that calls this with `ssr: false`.
 */
export function getBoard(): Board {
  return (board ??= createBoard({ storage: idbStorage(), client: createEngineClient() }));
}

export function useBoardSnapshot(): BoardSnapshot {
  const { store } = getBoard();
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}

export function useRuns(): ReadonlyMap<NodeId, Run> {
  const { runs } = getBoard();
  return useSyncExternalStore(runs.subscribe, runs.getSnapshot, runs.getSnapshot);
}

/** An art node's live studio, held while the caller is mounted. Null until the lease is taken. */
export function useLeasedStudio(id: NodeId): ArtStudio | null {
  const [held, setHeld] = useState<{ id: NodeId; studio: ArtStudio } | null>(null);
  useEffect(() => {
    const lease = getBoard().studios.acquire(id);
    // The lease is the external system here: it can only be taken in an effect, and render needs its studio.
    // oxlint-disable-next-line react/set-state-in-effect
    setHeld({ id, studio: lease.studio });
    return () => lease.release();
  }, [id]);
  return held?.id === id ? held.studio : null;
}

export function useStudioSnapshot(studio: ArtStudio): ArtStudioSnapshot {
  return useSyncExternalStore(studio.subscribe, studio.getSnapshot, studio.getSnapshot);
}
