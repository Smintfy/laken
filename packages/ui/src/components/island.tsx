import type { ComponentProps } from "react";

import { Separator } from "@laken/ui/components/ui/separator";
import { cn } from "@laken/ui/lib/utils";

export function Island({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("flex items-center gap-1 bg-popover p-1 text-popover-foreground shadow-island", className)} {...props} />;
}

export function IslandSeparator({ orientation = "vertical" }: { orientation?: "vertical" | "horizontal" }) {
  return (
    <Separator
      orientation={orientation}
      className={orientation === "vertical" ? "mx-1 data-vertical:h-4 data-vertical:self-center" : "my-1 self-center data-horizontal:w-4"}
    />
  );
}
