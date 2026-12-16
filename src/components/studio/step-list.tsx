"use client";

import { useLayoutEffect, useRef, useState } from "react";

import type { PaintStep } from "@/lib/engine/runtime/protocol";
import { cn } from "@/lib/utils";

type StepListProps = {
  steps: Array<PaintStep>;
  /** The step on the stage, or null while the finished art shows. */
  current: number | null;
  onInspect: (step: number | null) => void;
};

const ROW = 22;
const OVERSCAN = 8;

/** Only the rows in view are rendered: an asset can have thousands of steps. */
export function StepList({ steps, current, onInspect }: StepListProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [scroll, setScroll] = useState({ top: 0, height: 0 });

  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (element === null) { return; }
    const measure = () => setScroll({ top: element.scrollTop, height: element.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (element === null || current === null) { return; }
    const top = current * ROW;
    if (top < element.scrollTop) { element.scrollTop = top; }
    else if (top + ROW > element.scrollTop + element.clientHeight) { element.scrollTop = top + ROW - element.clientHeight; }
  }, [current, steps]);

  const first = Math.max(0, Math.floor(scroll.top / ROW) - OVERSCAN);
  const end = Math.min(steps.length, Math.ceil((scroll.top + scroll.height) / ROW) + OVERSCAN);
  const digits = String(Math.max(0, steps.length - 1)).length;

  return (
    <div
      ref={scrollRef}
      data-testid="step-list"
      className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
      onScroll={(event) => setScroll({ top: event.currentTarget.scrollTop, height: event.currentTarget.clientHeight })}
    >
      <ol className="relative" style={{ height: steps.length * ROW }}>
        {steps.slice(first, end).map((step, offset) => {
          const index = first + offset;
          const silent = step.changes !== undefined && step.changes.length === 0;
          return (
            <li key={index} className="absolute inset-x-0" style={{ top: index * ROW, height: ROW }}>
              <button
                type="button"
                data-testid="step-row"
                aria-current={index === current ? "step" : undefined}
                title={[step.loc, step.label, silent ? "No visible change" : ""].filter(Boolean).join("\n")}
                onClick={() => onInspect(index === current ? null : index)}
                className={cn(
                  "flex h-full w-full items-center gap-2.5 px-1.5 text-left font-mono text-[11.5px] text-muted-foreground hover:bg-muted/50",
                  index === current && "bg-muted text-foreground hover:bg-muted",
                  silent && "text-faint",
                )}
              >
                <span
                  className="shrink-0 text-right text-faint tabular-nums"
                  style={{ width: `${digits}ch` }}
                >
                  {index}
                </span>
                <span className="truncate">{step.label}</span>
              </button>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
