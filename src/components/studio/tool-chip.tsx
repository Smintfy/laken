"use client";

import { ChevronRight, CircleAlert, Eye, FilePen, FileText, Grid3x3, LoaderCircle, PenLine, type LucideIcon } from "lucide-react";
import Image from "next/image";
import { useState } from "react";

import { ART_FILE } from "@/lib/agent/config";
import type { ArtOutput, PreviewOutput, StudioToolName, StudioUIMessage } from "@/lib/agent/tools";
import { cn } from "@/lib/utils";

export type ToolPart = Extract<StudioUIMessage["parts"][number], { type: `tool-${StudioToolName}` }>;

type Outcome = { label: string; meta?: string; metaIsError?: boolean; detail?: string; previews?: PreviewOutput[] };

type Chip = Outcome & { icon: LucideIcon; status: "running" | "done" | "error" };

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const lineCount = (text: string) => text.split("\n").length;
const nameList = (names: (string | undefined)[] | undefined) => names?.filter(Boolean).join(", ") || "assets";

function artOutcome(label: string, output: ArtOutput): Outcome {
  const meta = output.errors > 0 ? plural(output.errors, "error") : plural(output.assets, "asset");
  return { label, meta, metaIsError: output.errors > 0, detail: output.report, previews: output.previews };
}

/** Every state but a finished output: still running, or failed. */
function pending(icon: LucideIcon, part: Exclude<ToolPart, { state: "output-available" }>, running: Outcome, failed: string): Chip {
  switch (part.state) {
    case "input-streaming":
    case "input-available":
    case "approval-requested":
    case "approval-responded":
      return { icon, status: "running", ...running };
    case "output-error":
      return { icon, status: "error", label: failed, detail: part.errorText };
    case "output-denied":
      return { icon, status: "error", label: failed, detail: "The call was declined." };
    default: {
      const exhaustive: never = part;
      return exhaustive;
    }
  }
}

const done = (icon: LucideIcon, outcome: Outcome): Chip => ({ icon, status: "done", ...outcome });

function describe(part: ToolPart): Chip {
  switch (part.type) {
    case "tool-write_art": {
      if (part.state === "output-available") return done(FilePen, artOutcome(`Wrote ${ART_FILE}`, part.output));
      const source = part.input?.source;
      return pending(FilePen, part, { label: `Writing ${ART_FILE}`, meta: source ? plural(lineCount(source), "line") : undefined }, `Could not write ${ART_FILE}`);
    }
    case "tool-edit_art":
      if (part.state === "output-available") return done(PenLine, artOutcome(`Edited ${ART_FILE}`, part.output));
      return pending(PenLine, part, { label: `Editing ${ART_FILE}` }, `Could not edit ${ART_FILE}`);
    case "tool-view_assets":
      if (part.state === "output-available")
        return done(Eye, {
          label: `Looked at ${nameList(part.input.names)}`,
          detail: part.output.notes.length > 0 ? part.output.notes.join("\n") : undefined,
          previews: part.output.previews,
        });
      return pending(Eye, part, { label: `Looking at ${nameList(part.input?.names)}` }, "Could not show the assets");
    case "tool-ascii_asset":
      if (part.state === "output-available") return done(Grid3x3, { label: `Read the pixels of ${part.input.name}`, detail: part.output });
      return pending(Grid3x3, part, { label: `Reading the pixels of ${part.input?.name ?? "an asset"}` }, "Could not read the pixels");
    case "tool-read_art":
      if (part.state === "output-available")
        return done(FileText, { label: `Read ${ART_FILE}`, meta: plural(lineCount(part.output), "line"), detail: part.output });
      return pending(FileText, part, { label: `Reading ${ART_FILE}` }, `Could not read ${ART_FILE}`);
    default: {
      const exhaustive: never = part;
      return exhaustive;
    }
  }
}

export function ToolChip({ part }: { part: ToolPart }) {
  const [open, setOpen] = useState(false);
  const { icon: Icon, status, label, meta, metaIsError, detail, previews = [] } = describe(part);
  const expandable = detail !== undefined && status !== "error";

  return (
    <div className="overflow-hidden rounded-lg border bg-background/70" data-testid="tool-chip" data-status={status}>
      <button
        type="button"
        disabled={!expandable}
        aria-expanded={expandable ? open : undefined}
        onClick={() => setOpen((value) => !value)}
        className="flex h-8 w-full min-w-0 items-center gap-2 px-2.5 text-left text-[13px] enabled:hover:bg-foreground/[0.03]"
      >
        {status === "running" ? (
          <LoaderCircle className="size-3.5 shrink-0 animate-spin text-muted-foreground" />
        ) : status === "error" ? (
          <CircleAlert className="size-3.5 shrink-0 text-destructive" />
        ) : (
          <Icon className="size-3.5 shrink-0 text-muted-foreground" />
        )}
        <span className="truncate font-medium">{label}</span>
        {meta !== undefined && (
          <span className={cn("shrink-0 text-muted-foreground tabular-nums", metaIsError && "text-destructive")}>· {meta}</span>
        )}
        {expandable && (
          <ChevronRight className={cn("ml-auto size-3.5 shrink-0 text-muted-foreground transition-transform", open && "rotate-90")} />
        )}
      </button>
      {status === "error" && detail !== undefined && (
        <p className="px-2.5 pb-2 font-mono text-xs leading-5 whitespace-pre-wrap text-destructive">{detail}</p>
      )}
      {previews.length > 0 && (
        <div className="flex flex-wrap gap-1.5 px-2.5 pb-2.5">
          {previews.map((preview, index) => (
            <Image
              key={`${preview.name}-${index}`}
              src={`data:image/png;base64,${preview.png}`}
              alt={preview.name}
              title={`${preview.name} · ${preview.w}×${preview.h}`}
              width={preview.w * preview.frames}
              height={preview.h}
              unoptimized
              className="h-14 w-auto max-w-full rounded-md border bg-muted object-contain [image-rendering:pixelated]"
            />
          ))}
        </div>
      )}
      {open && expandable && (
        <pre className="max-h-64 overflow-auto border-t bg-muted/40 px-3 py-2 font-mono text-xs leading-5 whitespace-pre text-foreground/80">
          {detail}
        </pre>
      )}
    </div>
  );
}
