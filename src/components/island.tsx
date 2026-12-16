import type { ComponentProps } from "react";

import { Separator } from "@/components/ui/separator";
import { cn } from "@/lib/utils";

/** A piece of chrome floating over the board or the stage. Place it with `className`. */
export function Island({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("flex items-center gap-0.5 border bg-popover p-1 text-popover-foreground shadow-island", className)} {...props} />;
}

/** Parts the groups of an island's controls. Vertical in a row of controls, horizontal in a column. */
export function IslandSeparator({ orientation = "vertical" }: { orientation?: "vertical" | "horizontal" }) {
  return (
    <Separator
      orientation={orientation}
      className={orientation === "vertical" ? "mx-1 data-vertical:h-4.5 data-vertical:self-center" : "my-1 self-center data-horizontal:w-4.5"}
    />
  );
}
