// The Assets panel's export: the tab builds the slots' game files, since art files run only in the
// browser, and /api/export writes them into the folder the user set as LAKEN_EXPORT_DIR.
import { defineReducerMachine } from "glimse/reducer";
import { z } from "zod";

import { base64 } from "../../lib/agent/reference.ts";
import type { LiveBoard as Board } from "../../lib/live/projects.ts";
import type { ArtFields, BoardDoc, NodeId, SlotName } from "../../lib/board/doc.ts";
import { slotFiles } from "../../lib/board/slot-files.ts";
import { sameSlotName } from "../../lib/board/slots.ts";
import { messageOf } from "../../lib/engine/core/errors.ts";
import type { EngineClientApi } from "../../lib/engine/runtime/client.ts";
import type { ExportDestination } from "../../lib/steer/export-route.ts";
import type { Problem, Saved } from "../../lib/steer/save.ts";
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

const problemSchema = z.object({ ok: z.literal(false), problem: z.string() });
const savedSchema = z.discriminatedUnion("ok", [z.object({ ok: z.literal(true), written: z.array(z.string()) }), problemSchema]);
const destinationSchema = z.discriminatedUnion("ok", [z.object({ ok: z.literal(true), root: z.string() }), problemSchema]);
/** How the server refuses a page that is not a Laken page of its own. */
const refusedSchema = z.object({ error: z.object({ message: z.string() }) });

/** The server's answer, read by `schema`; else why there is none. The problem is a sentence of the server's, which may start in lower case. */
async function answerOf<T>(response: Response, schema: z.ZodType<T>): Promise<T | Problem> {
  const body: unknown = await response.json().catch(() => null);
  const answer = schema.safeParse(body);
  if (answer.success) { return answer.data; }
  const refused = refusedSchema.safeParse(body);
  return { ok: false, problem: refused.success ? refused.data.error.message : `Laken's server answered ${response.status}.` };
}

/** Where the panel's exports go, as the server sees it, or why there is nowhere, as a sentence. */
export async function readDestination(send: ExportFrom["send"]): Promise<ExportDestination> {
  try {
    const destination = await answerOf(await send("/api/export", { method: "GET" }), destinationSchema);
    return destination.ok ? destination : { ok: false, problem: sentence(destination.problem) };
  } catch (error) {
    return { ok: false, problem: `Laken's server could not be reached: ${messageOf(error)}` };
  }
}

/** What an export reads: the engine, the document as the export starts, which nodes are painting, and how to reach Laken's server, which is `fetch` in the page. */
export type ExportFrom = {
  client: Pick<EngineClientApi, "build" | "exportFiles">;
  doc: BoardDoc<ArtFields>;
  painting: (id: NodeId) => boolean;
  send: (url: string, init: RequestInit) => Promise<Response>;
};

/**
 * Builds the files of the slots `names`, or of every slot, and has the server write them. Gives
 * the event that ends the export, or null when `signal` aborts before anything is sent: a write
 * already sent is let finish.
 */
export async function exportSlots({ client, doc, painting, send }: ExportFrom, names: ReadonlyArray<SlotName> | null, signal: AbortSignal): Promise<ExportSlotsEvent | null> {
  try {
    const { files, skipped } = await slotFiles(client, doc, painting, names ?? undefined);
    if (signal.aborted) { return null; }
    if (files.length === 0) { return { type: "fail", error: skipped.length === 0 ? "There are no slots to export." : `Nothing was exported. ${skippedText(skipped)}` }; }
    const response = await send("/api/export", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ files: files.map((f) => ({ path: f.path, data: base64(f.bytes) })) }),
    });
    const saved: Saved = await answerOf(response, savedSchema);
    if (!saved.ok) { return { type: "fail", error: sentence(saved.problem) }; }
    const chosen = names === null ? doc.slots : doc.slots.filter((slot) => names.some((name) => sameSlotName(name, slot.name)));
    const written = chosen.filter((slot) => !skipped.some((s) => s.slot === slot.name)).length;
    return { type: "done", written, folder: doc.exportFolder, skipped };
  } catch (error) {
    return { type: "fail", error: `The export failed: ${messageOf(error)}` };
  }
}

const start = (_state: ExportSlotsState, { names }: Extract<ExportSlotsEvent, { type: "export" }>): ExportSlotsState => ({ status: "exporting", names });
const dismiss = (): ExportSlotsState => ({ status: "idle" });

export const exportSlotsMachine = defineReducerMachine<ExportSlotsState, ExportSlotsEvent, { board: Board }>()({
  id: "export-slots",
  discriminant: "status",
  states: {
    idle: { on: { export: start } },
    exporting: {
      on: {
        done: (_state, { written, folder, skipped }) => ({ status: "done", written, folder, skipped }),
        fail: (_state, { error }) => ({ status: "failed", error }),
      },
      // Closing the panel before the files are sent exports nothing. StrictMode starts this twice, and only the second export goes through.
      effect: ({ names }, send, input) => {
        const { client, store, runs } = input().board;
        const controller = new AbortController();
        const painting = (id: NodeId) => runs.getSnapshot().get(id)?.state.status === "working";
        void exportSlots({ client, doc: store.getSnapshot().doc, painting, send: (url, init) => fetch(url, init) }, names, controller.signal).then((event) => {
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
