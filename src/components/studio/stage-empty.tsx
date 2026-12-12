"use client";

import { Shapes } from "lucide-react";

import { Button } from "@/components/ui/button";
import { EXAMPLES } from "@/lib/pxl/examples.generated";
import type { Example } from "./examples-menu";

const FEATURED = ["cave", "basics", "shop", "no_magic"];

export function StageEmpty({ onOpen }: { onOpen: (example: Example) => void }) {
  const featured = EXAMPLES.filter((e) => FEATURED.includes(e.name));

  return (
    <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6" data-testid="stage-empty">
      <div className="pointer-events-auto flex max-w-sm flex-col items-center gap-4 text-center">
        <span className="flex size-11 items-center justify-center rounded-xl border bg-background text-muted-foreground shadow-[0_1px_2px_rgb(0_0_0/0.04)]">
          <Shapes className="size-5" />
        </span>
        <div className="flex flex-col gap-1.5">
          <h2 className="text-[15px] font-semibold">Nothing on the canvas yet</h2>
          <p className="text-sm text-balance text-muted-foreground">
            Describe a sprite or a scene to Claude, write pxl in the Code view, or start from an example.
          </p>
        </div>
        <div className="flex flex-wrap justify-center gap-1.5">
          {featured.map((example) => (
            <Button key={example.name} variant="outline" size="sm" className="font-mono text-xs" onClick={() => onOpen(example)}>
              {example.name}
            </Button>
          ))}
        </div>
      </div>
    </div>
  );
}
