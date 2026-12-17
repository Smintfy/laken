import type { ComponentProps } from "react";

import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";

/** A choice of views drawn as one control: a muted track, with the chosen one raised. Its size sets the items' height; the track adds 4px around them. */
export function Segmented({ className, ...props }: ComponentProps<typeof ToggleGroup>) {
  return <ToggleGroup spacing={0} className={cn("gap-1 bg-muted p-1", className)} {...props} />;
}

export function SegmentedItem({ className, ...props }: ComponentProps<typeof ToggleGroupItem>) {
  return (
    <ToggleGroupItem
      className={cn("flex-1 inset-ring inset-ring-transparent text-muted-foreground hover:bg-transparent aria-pressed:bg-popover aria-pressed:text-foreground aria-pressed:inset-ring-border", className)}
      {...props}
    />
  );
}
