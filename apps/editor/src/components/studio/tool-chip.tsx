"use client";

import Image from "next/image";

import { CircleAlert, Eye, FilePen, FileText, Grid, ImageDown, PenLine, ScanLine, Search, Speaker } from "@laken/ui/components/icons";
import type { PixelIcon } from "@laken/ui/components/icons";
import { CodeBlock, CodeBlockContent } from "@laken/ui/components/ui/code-block";
import {
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceDescription,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from "@laken/ui/components/ui/trace";
import { ART_FILE } from "@/lib/agent/config";
import type { ArtOutput, PreviewOutput, ReferenceImage, StudioToolName, StudioUIMessage } from "@/lib/agent/tools";
import { cn } from "@laken/ui/lib/utils";
import { ReferenceThumb } from "./reference-thumb";
import type { RefusedCall } from "./turn-parts";

export type ToolPart = Extract<StudioUIMessage["parts"][number], { type: `tool-${StudioToolName}` }>;

type Outcome = { label: string; meta?: string; metaIsError?: boolean; detail?: string; previews?: Array<PreviewOutput>; reference?: ReferenceImage };

type Chip = Outcome & { icon: PixelIcon; status: "running" | "done" | "error" };

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const lineCount = (text: string) => text.split("\n").length;
const nameList = (names: Array<string | undefined> | undefined) => names?.filter(Boolean).join(", ") || "assets";
const hostOf = (url: string | undefined) => (url === undefined ? undefined : URL.parse(url)?.host) || "an image";
const quoted = (text: string) => `“${text}”`;

function artOutcome(label: string, output: ArtOutput): Outcome {
  const meta = output.errors > 0 ? plural(output.errors, "error") : plural(output.assets, "asset");
  return { label, meta, metaIsError: output.errors > 0, detail: output.report, previews: output.previews };
}

function pending(icon: PixelIcon, part: Exclude<ToolPart, { state: "output-available" }>, running: Outcome, failed: string): Chip {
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

const done = (icon: PixelIcon, outcome: Outcome): Chip => ({ icon, status: "done", ...outcome });

function describe(part: ToolPart): Chip {
  switch (part.type) {
    case "tool-write_art": {
      if (part.state === "output-available") { return done(FilePen, artOutcome(`Wrote ${ART_FILE}`, part.output)); }
      const source = part.input?.source;
      return pending(FilePen, part, { label: `Writing ${ART_FILE}`, meta: source ? plural(lineCount(source), "line") : undefined }, `Could not write ${ART_FILE}`);
    }
    case "tool-edit_art":
      if (part.state === "output-available") { return done(PenLine, artOutcome(`Edited ${ART_FILE}`, part.output)); }
      return pending(PenLine, part, { label: `Editing ${ART_FILE}` }, `Could not edit ${ART_FILE}`);
    case "tool-view_assets":
      if (part.state === "output-available") {
        return done(Eye, {
          label: `Looked at ${nameList(part.input.names)}`,
          detail: part.output.notes.length > 0 ? part.output.notes.join("\n") : undefined,
          previews: part.output.previews,
        });
      }
      return pending(Eye, part, { label: `Looking at ${nameList(part.input?.names)}` }, "Could not show the assets");
    case "tool-ascii_asset":
      if (part.state === "output-available") { return done(Grid, { label: `Read the pixels of ${part.input.name}`, detail: part.output }); }
      return pending(Grid, part, { label: `Reading the pixels of ${part.input?.name ?? "an asset"}` }, "Could not read the pixels");
    case "tool-read_art":
      if (part.state === "output-available") {
        return done(FileText, { label: `Read ${ART_FILE}`, meta: plural(lineCount(part.output), "line"), detail: part.output });
      }
      return pending(FileText, part, { label: `Reading ${ART_FILE}` }, `Could not read ${ART_FILE}`);
    case "tool-fetch_image":
      if (part.state === "output-available") {
        const { output } = part;
        return done(ImageDown, { label: `Fetched ${hostOf(part.input.url)}`, meta: `${output.w}×${output.h}`, detail: output.source, reference: output });
      }
      return pending(ImageDown, part, { label: `Fetching ${hostOf(part.input?.url)}` }, "Could not fetch the image");
    case "tool-trace_reference":
      if (part.state === "output-available") { return done(ScanLine, artOutcome(`Traced ${part.input.image}`, part.output)); }
      return pending(ScanLine, part, { label: `Tracing ${part.input?.image ?? "a reference"}` }, "Could not trace the image");
    case "tool-web_search":
      if (part.state === "output-available") {
        return done(Search, {
          label: `Searched the web for ${quoted(part.input.query)}`,
          meta: plural(part.output.length, "result"),
          detail: part.output.length > 0 ? part.output.map((result) => [result.title, result.url].filter(Boolean).join("\n")).join("\n\n") : undefined,
        });
      }
      return pending(Search, part, { label: part.input?.query ? `Searching the web for ${quoted(part.input.query)}` : "Searching the web" }, "Could not search the web");
    case "tool-make_sound":
      if (part.state === "output-available") { return done(Speaker, { label: "Made this piece a sound" }); }
      return pending(Speaker, part, { label: "Making this piece a sound" }, "Could not make this piece a sound");
    case "tool-write_sound":
      if (part.state === "output-available") { return done(Speaker, { label: "Wrote the sound", detail: part.output }); }
      return pending(Speaker, part, { label: "Writing the sound" }, "Could not write the sound");
    default: {
      const exhaustive: never = part;
      return exhaustive;
    }
  }
}

export function ToolChip({ part }: { part: ToolPart }) {
  return <ChipLine chip={describe(part)} />;
}

export function RefusedCallChip({ call }: { call: RefusedCall }) {
  return <ChipLine chip={{ icon: CircleAlert, status: "error", label: `Could not call ${call.toolName}`, detail: call.errorText }} />;
}

function ChipLine({ chip }: { chip: Chip }) {
  const { icon: Icon, status, label, meta, metaIsError, detail, previews = [], reference } = chip;
  const error = status === "error";

  const line = (
    <TraceLine status={status === "done" ? undefined : status}>
      <TraceIcon>{error ? <CircleAlert /> : <Icon />}</TraceIcon>
      <TraceTitle>{label}</TraceTitle>
      {meta !== undefined && <TraceDescription className={cn(metaIsError && "text-destructive")}>{meta}</TraceDescription>}
    </TraceLine>
  );

  return (
    <div className="flex flex-col gap-2" data-testid="tool-chip" data-status={status}>
      {detail === undefined ? (
        line
      ) : (
        <TraceCollapsible defaultOpen={error}>
          <TraceCollapsibleTrigger>{line}</TraceCollapsibleTrigger>
          <TraceCollapsibleContent>
            <CodeBlock size="sm" variant={error ? "destructive" : "default"}>
              <CodeBlockContent wrap className="max-h-64">
                {detail}
              </CodeBlockContent>
            </CodeBlock>
          </TraceCollapsibleContent>
        </TraceCollapsible>
      )}
      {previews.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {previews.map((preview, index) => (
            <Image
              key={`${preview.name}-${index}`}
              src={`data:image/png;base64,${preview.png}`}
              alt={preview.name}
              title={`${preview.name} · ${preview.w}×${preview.h}`}
              width={preview.w * preview.frames}
              height={preview.h}
              unoptimized
              className="h-14 w-auto max-w-full bg-checker object-contain outline outline-ink [image-rendering:pixelated]"
            />
          ))}
        </div>
      )}
      {reference !== undefined && <ReferenceThumb reference={reference} className="h-14 w-auto max-w-full self-start" />}
    </div>
  );
}
