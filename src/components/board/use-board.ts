"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { z } from "zod";

import { pageIdSchema } from "@/lib/board/doc";
import type { NodeId } from "@/lib/board/doc";
import type { ProjectId } from "@/lib/board/projects";
import type { RunState } from "@/lib/board/runs";
import { viewportSchema } from "@/lib/board/storage";
import { createEngineClient } from "@/lib/engine/runtime/spawn";
import { adoptBrowserProjects } from "@/lib/live/adopt";
import type { KeptLook, LiveSnapshot, Link } from "@/lib/live/client";
import { LiveProjects } from "@/lib/live/projects";
import type { LiveBoard, LiveProjectsSnapshot } from "@/lib/live/projects";
import type { TurnSnapshot, TurnWatch } from "@/lib/live/turn";
import type { ArtStudio, ArtStudioSnapshot } from "@/lib/studio/art-studio";

const lookSchema = z.object({ page: pageIdSchema.nullable(), viewports: z.record(pageIdSchema, viewportSchema) });

/** Where this browser last looked at each project: the page it had open, and its view of each page. */
const looks = {
  load(id: ProjectId): KeptLook {
    try {
      return lookSchema.parse(JSON.parse(localStorage.getItem(`laken:look:${id}`) ?? "null"));
    } catch {
      return { page: null, viewports: {} };
    }
  },
  save(id: ProjectId, look: KeptLook): void {
    localStorage.setItem(`laken:look:${id}`, JSON.stringify(look));
  },
};

/** How the page reaches Laken's host, through the Next server. */
export const link: Link = (path, init) => fetch(`/api/live${path}`, init);

let projects: LiveProjects | undefined;

/** How long a tab stays hidden before it lets go of its stream: a glance at another tab keeps it. */
const HIDDEN_MS = 3000;

declare global {
  /** How to close the projects an earlier run of this module made, which Fast Refresh replaced. */
  var lakenCloseProjects: (() => void) | undefined;
}

/** The query parameter that names the open project, so a reload or a bookmark opens it. */
const PROJECT_PARAM = "project";

/** Moves this browser's projects to the host, the first time Laken opens here after they moved to disk, and names the one it had open. */
async function adoptOnce(): Promise<string | null> {
  const { moved, open } = await adoptBrowserProjects(link);
  if (moved > 0) { toast.success(`Moved ${moved} ${moved === 1 ? "project" : "projects"} from this browser into Laken's folder`); }
  return open;
}

/** The projects the host keeps, and the board of the one this tab shows. Client only: load the component that calls this with `ssr: false`. */
export function getProjects(): LiveProjects {
  if (projects === undefined) {
    const wanted = new URLSearchParams(window.location.search).get(PROJECT_PARAM);
    const made = new LiveProjects(link, { client: createEngineClient(), wanted, before: adoptOnce, follows: () => document.visibilityState === "visible", looks });
    // A browser has six connections to Laken for all its tabs: a tab in the background gives its stream back.
    if (document.visibilityState !== "visible") { made.setVisible(false); }
    let hiding: ReturnType<typeof setTimeout> | undefined;
    const seen = () => {
      clearTimeout(hiding);
      if (document.visibilityState === "visible") { made.setVisible(true); }
      else { hiding = setTimeout(() => made.setVisible(false), HIDDEN_MS); }
    };
    document.addEventListener("visibilitychange", seen);
    // Fast Refresh runs this module again, and the projects it made before would keep their stream open.
    globalThis.lakenCloseProjects?.();
    globalThis.lakenCloseProjects = () => {
      clearTimeout(hiding);
      document.removeEventListener("visibilitychange", seen);
      made.close();
    };
    projects = made;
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

export function useProjects(): LiveProjectsSnapshot {
  const list = getProjects();
  return useSyncExternalStore(list.subscribe, list.getSnapshot, list.getSnapshot);
}

/**
 * The open project's board. Throws while the projects load. The board UI is mounted afresh when
 * another project opens, so each mount of it sees one board.
 */
export function getBoard(): LiveBoard {
  return getProjects().current();
}

export function useBoardSnapshot(): LiveSnapshot {
  const { store } = getBoard();
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}

export function useRuns(): ReadonlyMap<NodeId, { state: RunState }> {
  const { runs } = getBoard();
  return useSyncExternalStore(runs.subscribe, runs.getSnapshot, runs.getSnapshot);
}

const NO_TURN: TurnSnapshot = { messages: [], reading: false };
const nothing = () => () => undefined;

/** Node `id`'s turn as the host streams it, live while a model works on it. */
export function useTurn(id: NodeId): TurnSnapshot {
  const [watch, setWatch] = useState<{ id: NodeId; turn: TurnWatch } | null>(null);
  useEffect(() => {
    const turn = getBoard().store.watchTurn(id);
    // The watch is the external system here: it can only be opened in an effect, and render needs it.
    // oxlint-disable-next-line react/set-state-in-effect
    setWatch({ id, turn });
    return () => turn.close();
  }, [id]);
  const shown = watch?.id === id ? watch.turn : null;
  return useSyncExternalStore(shown?.subscribe ?? nothing, () => shown?.getSnapshot() ?? NO_TURN, () => NO_TURN);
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
