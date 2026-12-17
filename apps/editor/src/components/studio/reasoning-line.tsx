"use client";

import type { ReasoningUIPart } from "ai";
import { useState } from "react";

import { Brain } from "@laken/ui/components/icons";
import { TraceCollapsible, TraceCollapsibleContent, TraceCollapsibleTrigger, TraceIcon, TraceLine, TraceTitle } from "@laken/ui/components/ui/trace";

export function ReasoningLine({ part }: { part: ReasoningUIPart }) {
  const [open, setOpen] = useState(false);
  const streaming = part.state === "streaming";
  const text = part.text.trim();
  if (!streaming && text === "") { return null; }

  const line = (
    <TraceLine status={streaming ? "running" : undefined}>
      <TraceIcon>
        <Brain />
      </TraceIcon>
      <TraceTitle>{streaming ? "Thinking" : "Thought"}</TraceTitle>
    </TraceLine>
  );
  if (text === "") { return line; }

  return (
    <TraceCollapsible open={streaming || open} onOpenChange={setOpen} data-testid="reasoning">
      <TraceCollapsibleTrigger>{line}</TraceCollapsibleTrigger>
      <TraceCollapsibleContent className="whitespace-pre-wrap">{text}</TraceCollapsibleContent>
    </TraceCollapsible>
  );
}
