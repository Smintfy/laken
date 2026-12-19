"use client";

import { useSyncExternalStore } from "react";

import { Badge } from "@laken/ui/components/ui/badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@laken/ui/components/ui/tooltip";
import type { Outcome } from "./run-outcome";

const second = () => Math.floor(Date.now() / 1000);
let clockNow = second();
let clockTimer: ReturnType<typeof setInterval> | null = null;
const clockListeners = new Set<() => void>();

function tickClock() {
  clockNow = second();
  for (const listener of clockListeners) { listener(); }
}

function subscribeClock(listener: () => void) {
  clockListeners.add(listener);
  if (clockTimer === null) {
    clockTimer = setInterval(tickClock, 1000);
    tickClock();
  }
  return () => {
    clockListeners.delete(listener);
    if (clockListeners.size === 0 && clockTimer !== null) {
      clearInterval(clockTimer);
      clockTimer = null;
    }
  };
}

const clockSecond = () => clockNow;

export function Elapsed({ since }: { since: number }) {
  const now = useSyncExternalStore(subscribeClock, clockSecond, clockSecond);
  const seconds = Math.max(0, now - Math.floor(since / 1000));
  return (
    <span className="text-faint tabular-nums" data-testid="node-elapsed">
      {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
    </span>
  );
}

export function RunOutcome({ outcome: { label, detail, failed } }: { outcome: Outcome }) {
  return (
    <Tooltip>
      <TooltipTrigger render={failed ? <Badge variant="destructive" /> : <span />} data-testid="node-outcome">
        {label}
      </TooltipTrigger>
      <TooltipContent side="bottom" className="max-w-64 [overflow-wrap:anywhere]" data-testid="node-outcome-detail">
        {detail}
      </TooltipContent>
    </Tooltip>
  );
}
