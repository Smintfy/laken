// The Assets panel's export: the host builds the slots' game files and writes them into the folder
// the user set as LAKEN_EXPORT_DIR.
import { defineReducerMachine } from "glimse/reducer";

import type { SlotName } from "../../lib/board/doc.ts";
import type { ProjectId } from "../../lib/board/projects.ts";
import { messageOf } from "../../lib/engine/core/errors.ts";
import { ask } from "../../lib/live/client.ts";
import type { Link } from "../../lib/live/client.ts";
import type { Destination } from "../../lib/live/wire.ts";
import type { NoticeValue } from "../studio/notice.tsx";

const DONE_MS = 6000;

/** A slot that wrote nothing, and why, in words that follow its name. */
export type Skip = { slot: string; why: string };

/** `names` null is every slot. `written` counts slots; `folder` is the project's export folder they went into. */
export type ExportSlotsState =
  | { status: "idle" }
  | { status: "exporting"; names: Array<SlotName> | null }
  | { status: "done"; written: number; folder: string; skipped: Array<Skip> }
  | { status: "failed"; error: string };

export type ExportSlotsEvent =
  | { type: "export"; names: Array<SlotName> | null }
  | { type: "done"; written: number; folder: string; skipped: Array<Skip> }
  | { type: "fail"; error: string }
  | { type: "dismiss" };

/** The skipped slots as a sentence: "Skipped: desk is empty; chair is still painting." */
function skippedText(skipped: ReadonlyArray<Skip>): string {
  return `Skipped: ${skipped.map((s) => `${s.slot} ${s.why.replace(/\.$/, "")}`).join("; ")}.`;
}

/** A sentence of the server's, which starts in lower case to follow a name. */
const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export function exportSlotsNotice(state: ExportSlotsState): NoticeValue | null {
  switch (state.status) {
    case "done": {
      const { written, folder, skipped } = state;
      const into = `Exported ${written} slot${written === 1 ? "" : "s"} into ${folder === "" ? "the export folder" : folder}.`;
      return { tone: "info", text: skipped.length === 0 ? into : `${into} ${skippedText(skipped)}` };
    }
    case "failed":
      return { tone: "error", text: state.error };
    case "idle":
    case "exporting":
      return null;
  }
}

/** Where the panel's exports go, as the host sees it, or why there is nowhere, as a sentence. */
export async function readDestination(link: Link): Promise<Destination> {
  try {
    const destination = await ask(link, { kind: "destination" });
    return destination.ok ? destination : { ok: false, problem: sentence(destination.problem) };
  } catch (error) {
    return { ok: false, problem: `Laken's server could not be reached: ${messageOf(error)}` };
  }
}

/**
 * Has the host build and write the files of the slots `names`, or of every slot, of `project`.
 * Gives the event that ends the export, or null when `signal` aborted meanwhile.
 */
export async function exportSlots(link: Link, project: ProjectId, names: ReadonlyArray<SlotName> | null, signal: AbortSignal): Promise<ExportSlotsEvent | null> {
  try {
    const exported = await ask(link, { kind: "export", project, names: names && [...names] });
    if (signal.aborted) { return null; }
    if (!exported.ok) { return { type: "fail", error: sentence(exported.problem) }; }
    const { written, folder, skipped } = exported;
    if (written === 0) { return { type: "fail", error: skipped.length === 0 ? "There are no slots to export." : `Nothing was exported. ${skippedText(skipped)}` }; }
    return { type: "done", written, folder, skipped };
  } catch (error) {
    return signal.aborted ? null : { type: "fail", error: `The export failed: ${messageOf(error)}` };
  }
}

const start = (_state: ExportSlotsState, { names }: Extract<ExportSlotsEvent, { type: "export" }>): ExportSlotsState => ({ status: "exporting", names });
const dismiss = (): ExportSlotsState => ({ status: "idle" });

export const exportSlotsMachine = defineReducerMachine<ExportSlotsState, ExportSlotsEvent, { link: Link; project: ProjectId }>()({
  id: "export-slots",
  discriminant: "status",
  states: {
    idle: { on: { export: start } },
    exporting: {
      on: {
        done: (_state, { written, folder, skipped }) => ({ status: "done", written, folder, skipped }),
        fail: (_state, { error }) => ({ status: "failed", error }),
      },
      // Closing the panel meanwhile drops the answer; the host writes the files all the same.
      effect: ({ names }, send, input) => {
        const { link, project } = input();
        const controller = new AbortController();
        void exportSlots(link, project, names, controller.signal).then((event) => {
          if (event !== null) { send(event); }
        });
        return () => controller.abort();
      },
    },
    done: {
      on: { export: start, dismiss },
      effect: ({ skipped }, send) => {
        if (skipped.length > 0) { return; }
        const timer = setTimeout(() => send({ type: "dismiss" }), DONE_MS);
        return () => clearTimeout(timer);
      },
    },
    failed: { on: { export: start, dismiss } },
  },
});
