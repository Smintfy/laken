import { cn } from "@laken/ui/lib/utils"
import { Loader } from "@laken/ui/components/icons"

function Spinner({ className, ...props }: React.ComponentProps<"svg">) {
  return (
    <Loader data-slot="spinner" role="status" aria-label="Loading" className={cn("motion-safe:animate-[spin_0.8s_steps(4)_infinite]", className)} {...props} />
  )
}

export { Spinner }
