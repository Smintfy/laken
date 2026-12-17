"use client";

import { Shapes } from "@laken/ui/components/icons";
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle } from "@laken/ui/components/ui/empty";

export function StageEmpty() {
  return (
    <div className="absolute inset-0 flex" data-testid="stage-empty">
      <Empty className="text-ground-foreground">
        <EmptyHeader>
          <EmptyMedia variant="icon" className="bevel bg-card text-card-foreground">
            <Shapes />
          </EmptyMedia>
          <EmptyTitle>Nothing on the canvas yet</EmptyTitle>
        </EmptyHeader>
      </Empty>
    </div>
  );
}
