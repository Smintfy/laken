"use client";

import { ArrowUpRight, Paintbrush } from "@laken/ui/components/icons";
import { Button } from "@laken/ui/components/ui/button";
import { Empty, EmptyContent, EmptyHeader, EmptyMedia, EmptyTitle } from "@laken/ui/components/ui/empty";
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
          <EmptyMedia variant="icon" className="bevel bg-secondary text-secondary-foreground">
            <Paintbrush />
          </EmptyMedia>
          <EmptyTitle className="text-ground-foreground">What should we draw?</EmptyTitle>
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
