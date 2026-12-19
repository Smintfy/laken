import type { ComponentProps } from "react";

import { cn } from "@laken/ui/lib/utils";

export function Island({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("flex items-center gap-1 bg-popover p-1 text-popover-foreground shadow-island", className)} {...props} />;
}
