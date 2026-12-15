import { defineReducerMachine } from "glimse/reducer";

import type { ExportFile } from "@/lib/engine/runtime/protocol";
import type { ArtStudio } from "@/lib/studio/art-studio";
import type { NoticeValue } from "./notice";

const INFO_MS = 6000;

export type ExportJob = { kind: "asset"; name: string; format: "png" | "gif"; scale: number } | { kind: "all" };

/** `partial` is a zip that left out `skipped` assets with errors. */
export type ExportState =
  | { status: "idle" }
  | { status: "exporting"; job: ExportJob }
  | { status: "failed"; error: string }
  | { status: "partial"; skipped: number };

export type ExportEvent =
  | { type: "export"; job: ExportJob }
  | { type: "done" }
  | { type: "fail"; error: string }
  | { type: "skip"; skipped: number }
  | { type: "dismiss" };

export function exportNotice(state: ExportState): NoticeValue | null {
  switch (state.status) {
    case "failed":
      return { tone: "error", text: state.error };
    case "partial":
      return { tone: "info", text: `Exported everything except ${state.skipped} asset${state.skipped === 1 ? "" : "s"} with errors.` };
    case "idle":
    case "exporting":
      return null;
  }
}

function download(file: ExportFile) {
  const url = URL.createObjectURL(new Blob([file.bytes.slice()], { type: file.mime }));
  const link = document.createElement("a");
  link.href = url;
  link.download = file.filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url));
}

/** Exports and downloads the file, and says how it went. */
async function exported(studio: ArtStudio, job: ExportJob): Promise<ExportEvent> {
  try {
    if (job.kind === "asset") {
      download(await studio.exportAsset(job.name, job.format, job.scale));
      return { type: "done" };
    }
    const { file, errors } = await studio.exportAll();
    download(file);
    return errors.length > 0 ? { type: "skip", skipped: errors.length } : { type: "done" };
  } catch (error) {
    const what = job.kind === "all" ? "the zip" : `${job.name}.${job.format}`;
    return { type: "fail", error: `Could not export ${what}. ${error instanceof Error ? error.message : String(error)}` };
  }
}

const start = (_state: ExportState, { job }: Extract<ExportEvent, { type: "export" }>): ExportState => ({ status: "exporting", job });
const dismiss = (): ExportState => ({ status: "idle" });

export const exportArtMachine = defineReducerMachine<ExportState, ExportEvent, { studio: ArtStudio }>()({
  id: "export-art",
  discriminant: "status",
  states: {
    idle: { on: { export: start } },
    exporting: {
      on: {
        done: () => ({ status: "idle" }),
        fail: (_state, { error }) => ({ status: "failed", error }),
        skip: (_state, { skipped }) => ({ status: "partial", skipped }),
      },
      // Not cancelled when the open node closes: if the file is still made, it downloads, and only the notice is lost.
      effect: ({ job }, send, input) => {
        void exported(input().studio, job).then(send);
      },
    },
    failed: { on: { export: start, dismiss } },
    partial: {
      on: { export: start, dismiss },
      effect: (_state, send) => {
        const timer = setTimeout(() => send({ type: "dismiss" }), INFO_MS);
        return () => clearTimeout(timer);
      },
    },
  },
});
