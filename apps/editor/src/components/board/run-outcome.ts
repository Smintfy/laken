import type { SoundCard } from "../../lib/board/delta.ts";
import type { RunState } from "../../lib/board/runs.ts";
import { artStatus } from "../../lib/board/status.ts";
import type { ArtStatus } from "../../lib/board/status.ts";

export type Outcome = { label: string; detail: string; failed: boolean };

/** How a run that did not finish ended, as a card shows it; null for a run that is working, finished or never started. */
export function runOutcome(status: ArtStatus): Outcome | null {
  switch (status.kind) {
    case "failed":
      return { label: "Failed", detail: status.error, failed: true };
    case "stopped":
      return { label: "Stopped", detail: `Stopped before ${status.model} answered.`, failed: false };
    case "interrupted":
      return { label: "Interrupted", detail: `Laken stopped before ${status.model} answered.`, failed: false };
    case "working":
    case "done":
    case "unfinished":
    case "unprompted":
      return null;
  }
}

export const NO_SOUND = "No sound yet";

/** What a sound card shows: its run while one works, then the sound it holds, and how its last run ended when that run did not finish. */
export type SoundFace = { working: number | null; outcome: Outcome | null; heard: boolean };

export function soundFace(sound: Pick<SoundCard, "take" | "lastRun" | "digest">, run: RunState | undefined): SoundFace {
  const status = artStatus(sound, run);
  return { working: status.kind === "working" ? status.since : null, outcome: runOutcome(status), heard: sound.take !== null };
}
