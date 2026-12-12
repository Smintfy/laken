"use client";

import { ChevronDown } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { ExportFile } from "@/lib/pxl/runtime/protocol";
import type { StudioStore } from "@/lib/studio/store";

export type ExportTarget = { name: string; w: number; h: number; animated: boolean };

type ExportMenuProps = {
  store: StudioStore;
  target: ExportTarget | null;
  canExportAll: boolean;
  onNotice: (notice: { tone: "error" | "info"; text: string }) => void;
};

const PNG_SCALES = [1, 4, 8] as const;
const GIF_SCALES = [1, 4] as const;

function download(file: ExportFile) {
  const url = URL.createObjectURL(new Blob([file.bytes.slice()], { type: file.mime }));
  const link = document.createElement("a");
  link.href = url;
  link.download = file.filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url));
}

export function ExportMenu({ store, target, canExportAll, onNotice }: ExportMenuProps) {
  async function run(what: string, job: () => Promise<ExportFile>) {
    try {
      download(await job());
    } catch (error) {
      onNotice({ tone: "error", text: `Could not export ${what}. ${error instanceof Error ? error.message : String(error)}` });
    }
  }

  async function exportAll() {
    try {
      const { file, errors } = await store.exportAll();
      download(file);
      if (errors.length > 0)
        onNotice({ tone: "info", text: `Exported everything except ${errors.length} asset${errors.length === 1 ? "" : "s"} with errors.` });
    } catch (error) {
      onNotice({ tone: "error", text: `Could not export the zip. ${error instanceof Error ? error.message : String(error)}` });
    }
  }

  const size = (scale: number) => (target ? `${target.w * scale} × ${target.h * scale}` : "");

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        data-testid="export-menu"
        render={<Button className="bg-brand px-3 text-brand-foreground hover:bg-brand/90 aria-expanded:bg-brand/90 focus-visible:ring-brand/40" />}
      >
        Export
        <ChevronDown data-icon="inline-end" className="opacity-80" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuGroup>
          <DropdownMenuLabel className="truncate">{target ? `PNG · ${target.name}` : "PNG · select a built asset"}</DropdownMenuLabel>
          {PNG_SCALES.map((scale) => (
            <DropdownMenuItem
              key={scale}
              data-testid={`export-png-${scale}`}
              disabled={target === null}
              onClick={() => target && void run(`${target.name}.png`, () => store.exportAsset(target.name, "png", scale))}
            >
              {scale}×
              <DropdownMenuShortcut className="tracking-normal tabular-nums">{size(scale)}</DropdownMenuShortcut>
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
        {target?.animated && (
          <DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>GIF · {target.name}</DropdownMenuLabel>
            {GIF_SCALES.map((scale) => (
              <DropdownMenuItem
                key={scale}
                data-testid={`export-gif-${scale}`}
                onClick={() => void run(`${target.name}.gif`, () => store.exportAsset(target.name, "gif", scale))}
              >
                {scale}×
                <DropdownMenuShortcut className="tracking-normal tabular-nums">{size(scale)}</DropdownMenuShortcut>
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem data-testid="export-all" disabled={!canExportAll} onClick={() => void exportAll()}>
          Everything
          <DropdownMenuShortcut className="tracking-normal">.zip</DropdownMenuShortcut>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
