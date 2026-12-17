"use client";

import { ArrowUpRight, Paintbrush } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { getBoard } from "./use-board";

const SUGGESTIONS = [
  "A 16×16 slime with a two-frame bounce",
  "A sword icon with a glint on the blade",
  "A cozy campfire scene at night, flickering",
];

export function BoardEmpty() {
  return (
    <div className="pointer-events-none absolute inset-0 flex" data-testid="board-empty">
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <Paintbrush />
          </EmptyMedia>
          <EmptyTitle>What should we draw?</EmptyTitle>
          <EmptyDescription>Describe a sprite, a scene or an animation below, or open an example from the bar on the left.</EmptyDescription>
        </EmptyHeader>
        <EmptyContent className="pointer-events-auto items-stretch">
          {SUGGESTIONS.map((prompt) => (
            <Button key={prompt} variant="outline" data-testid="suggestion" className="justify-between" onClick={() => getBoard().runs.prompt(null, { text: prompt })}>
              {prompt}
              <ArrowUpRight data-icon="inline-end" />
            </Button>
          ))}
        </EmptyContent>
      </Empty>
    </div>
  );
}
