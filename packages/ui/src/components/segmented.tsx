import type { ComponentProps } from "react";

import { ToggleGroup, ToggleGroupItem } from "@laken/ui/components/ui/toggle-group";
import { cn } from "@laken/ui/lib/utils";

export function Segmented({ className, ...props }: ComponentProps<typeof ToggleGroup>) {
  return <ToggleGroup spacing={0} className={cn("well gap-1 bg-muted p-1", className)} {...props} />;
}

export function SegmentedItem({ className, ...props }: ComponentProps<typeof ToggleGroupItem>) {
  return (
    <ToggleGroupItem
      className={cn("flex-1 text-muted-foreground hover:frame-none hover:bg-transparent aria-pressed:bevel aria-pressed:bg-secondary aria-pressed:text-foreground", className)}
      {...props}
    />
  );
}
