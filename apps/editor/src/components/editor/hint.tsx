"use client";

import type { ComponentProps, ReactNode } from "react";

import { Kbd } from "@laken/ui/components/ui/kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "@laken/ui/components/ui/tooltip";

type HintProps = {
  label: string;
  shortcut?: string;
  side?: ComponentProps<typeof TooltipContent>["side"];
  render: ComponentProps<typeof TooltipTrigger>["render"];
  children: ReactNode;
};

export function Hint({ label, shortcut, side, render, children }: HintProps) {
  return (
    <Tooltip>
      <TooltipTrigger render={render}>{children}</TooltipTrigger>
      <TooltipContent side={side} sideOffset={8}>
        {label}
        {shortcut !== undefined && <Kbd>{shortcut}</Kbd>}
      </TooltipContent>
    </Tooltip>
  );
}
