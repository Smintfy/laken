"use client";

import { useEffect, useState, useSyncExternalStore } from "react";

import { createBoard } from "@/lib/board/board";
import { pageBoard } from "@/lib/board/page-board";
import type { BoardSnapshot, PageBoard } from "@/lib/board/page-board";
import type { NodeId } from "@/lib/board/doc";
import { Projects } from "@/lib/board/projects";
import type { ProjectId, ProjectsSnapshot } from "@/lib/board/projects";
import type { Run } from "@/lib/board/runs";
import { idbProjects } from "@/lib/board/storage-idb";
import { createEngineClient } from "@/lib/engine/runtime/spawn";
import type { ArtStudio, ArtStudioSnapshot } from "@/lib/studio/art-studio";

let projects: Projects | undefined;

/** The query parameter that names the open project, so a reload or a bookmark opens it. */
const PROJECT_PARAM = "project";

/**
 * The page's projects. Their boards hold the open chats and share one engine worker, so there is
 * one list for the lifetime of the page. Client only: load the component that calls this with
 * `ssr: false`.
 */
export function getProjects(): Projects {
  if (projects === undefined) {
    const client = createEngineClient();
    const wanted = new URLSearchParams(window.location.search).get(PROJECT_PARAM);
    projects = new Projects(idbProjects(), (storage) => pageBoard(createBoard({ storage, client })), wanted);
  }
  return projects;
}

/** Puts project `id` in the address, keeping the rest of it. Replaced, not pushed: Back does not step through projects. */
export function showInAddress(id: ProjectId): void {
  const url = new URL(window.location.href);
  if (url.searchParams.get(PROJECT_PARAM) === id) { return; }
  url.searchParams.set(PROJECT_PARAM, id);
  window.history.replaceState(null, "", url);
}

export function useProjects(): ProjectsSnapshot {
  const list = getProjects();
  return useSyncExternalStore(list.subscribe, list.getSnapshot, list.getSnapshot);
}

/**
 * The open project's board. Throws while the projects load. The board UI is mounted afresh when
 * another project opens, so each mount of it sees one board.
 */
export function getBoard(): PageBoard {
  return getProjects().current();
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
