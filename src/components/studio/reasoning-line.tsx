"use client";

import type { ReasoningUIPart } from "ai";
import { ChevronRight } from "lucide-react";
import { useState } from "react";

import { cn } from "@/lib/utils";

/** Claude's thinking summary: one quiet line, open while it streams. */
export function ReasoningLine({ part }: { part: ReasoningUIPart }) {
  const [open, setOpen] = useState(false);
  const streaming = part.state === "streaming";
  const text = part.text.trim();
  if (!streaming && text === "") return null;
  const shown = (streaming || open) && text !== "";

  return (
    <div className="flex flex-col" data-testid="reasoning">
      <button
        type="button"
        aria-expanded={shown}
        disabled={streaming}
        onClick={() => setOpen((value) => !value)}
        className="flex w-fit items-center gap-1 text-xs text-muted-foreground enabled:hover:text-foreground"
      >
        <span className={cn(streaming && "animate-pulse")}>{streaming ? "Thinking…" : "Thinking"}</span>
        <ChevronRight className={cn("size-3 transition-transform", shown && "rotate-90")} />
      </button>
      {shown && (
        <p className="mt-1.5 border-l-2 pl-3 text-xs leading-5 whitespace-pre-wrap text-muted-foreground">{text}</p>
      )}
    </div>
  );
}
