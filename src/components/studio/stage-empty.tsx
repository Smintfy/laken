"use client";

import { Shapes } from "@/components/icons";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";

export function StageEmpty() {
  return (
    <div className="absolute inset-0 flex" data-testid="stage-empty">
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <Shapes />
          </EmptyMedia>
          <EmptyTitle>Nothing on the canvas yet</EmptyTitle>
          <EmptyDescription>Describe a sprite or a scene to Claude, or write code in the Code view.</EmptyDescription>
        </EmptyHeader>
      </Empty>
    </div>
  );
}
