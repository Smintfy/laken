"use client";

import type { ComponentProps } from "react";

import { Input } from "@laken/ui/components/ui/input";
import { cn } from "@laken/ui/lib/utils";
import { parseHex } from "@/lib/sprite";

type HexFieldProps = { color: string; onCommit: (color: string) => void } & Pick<ComponentProps<"input">, "className" | "aria-label"> & { "data-testid"?: string };

export function HexField({ color, onCommit, className, "aria-label": label = "Hex color", ...rest }: HexFieldProps) {
  return (
    <Input
      key={color}
      defaultValue={color}
      aria-label={label}
      spellCheck={false}
      autoComplete="off"
      maxLength={7}
      className={cn("w-24", className)}
      {...rest}
      onKeyDown={(event) => {
        if (event.key === "Enter") { event.currentTarget.blur(); }
        if (event.key === "Escape") {
          event.currentTarget.value = color;
          event.currentTarget.blur();
        }
      }}
      onBlur={(event) => {
        const hex = parseHex(event.currentTarget.value);
        event.currentTarget.value = hex ?? color;
        if (hex !== null && hex !== color) { onCommit(hex); }
      }}
    />
  );
}
