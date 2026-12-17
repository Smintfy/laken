"use client";

import { ChevronDown, Download } from "@/components/icons";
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
import type { ExportJob } from "./export-art";

export type ExportTarget = { name: string; w: number; h: number; animated: boolean };

type ExportMenuProps = {
  target: ExportTarget | null;
  canExportAll: boolean;
  /** While a file is made, the menu waits for it. */
  busy: boolean;
  onExport: (job: ExportJob) => void;
};

const PNG_SCALES = [1, 4, 8] as const;
const GIF_SCALES = [1, 4] as const;

export function ExportMenu({ target, canExportAll, busy, onExport }: ExportMenuProps) {
  const size = (scale: number) => (target ? `${target.w * scale} × ${target.h * scale}` : "");

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        data-testid="export-menu"
        render={<Button size="sm" />}
      >
        <Download data-icon="inline-start" />
        Export
        <ChevronDown data-icon="inline-end" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuGroup>
          <DropdownMenuLabel>{target ? `PNG · ${target.name}` : "PNG · select a built asset"}</DropdownMenuLabel>
          {PNG_SCALES.map((scale) => (
            <DropdownMenuItem
              key={scale}
              data-testid={`export-png-${scale}`}
              disabled={target === null || busy}
              onClick={() => target && onExport({ kind: "asset", name: target.name, format: "png", scale })}
            >
              {scale}×
              <DropdownMenuShortcut>{size(scale)}</DropdownMenuShortcut>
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
                disabled={busy}
                onClick={() => onExport({ kind: "asset", name: target.name, format: "gif", scale })}
              >
                {scale}×
                <DropdownMenuShortcut>{size(scale)}</DropdownMenuShortcut>
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem data-testid="export-all" disabled={!canExportAll || busy} onClick={() => onExport({ kind: "all" })}>
          Everything
          <DropdownMenuShortcut>.zip</DropdownMenuShortcut>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
