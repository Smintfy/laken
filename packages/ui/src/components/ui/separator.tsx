"use client"

import { Separator as SeparatorPrimitive } from "@base-ui/react/separator"
import { cn } from "@laken/ui/lib/utils"

function Separator({
  className,
  orientation = "horizontal",
  ...props
}: SeparatorPrimitive.Props) {
  return (
    <SeparatorPrimitive
      data-slot="separator"
      orientation={orientation}
      className={cn(
        "shrink-0 bg-border data-horizontal:h-px data-horizontal:w-full data-horizontal:shadow-[0_1px_0_var(--bevel-hi)] data-vertical:w-px data-vertical:self-stretch data-vertical:shadow-[1px_0_0_var(--bevel-hi)]",
        className
      )}
      {...props}
    />
  )
}

export { Separator }
