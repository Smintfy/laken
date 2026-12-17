import type { ComponentProps } from "react";

import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";

/** A choice of views drawn as one control: a sunken track, with the chosen one raised. Its size sets the items' height; the track adds 4px around them. */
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
