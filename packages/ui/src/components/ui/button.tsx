import { Button as ButtonPrimitive } from "@base-ui/react/button"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "@laken/ui/lib/utils"

const buttonVariants = cva(
  "group/button inline-flex shrink-0 items-center justify-center notch text-sm font-medium whitespace-nowrap outline-none select-none focus-visible:ring-3 focus-visible:ring-ring/50 active:not-aria-[haspopup]:translate-y-px disabled:pointer-events-none disabled:opacity-50 aria-invalid:[--frame:var(--destructive)] aria-invalid:ring-3 aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: "bevel bg-primary text-primary-foreground [--bevel-hi:var(--primary-hi)] [--bevel-lo:var(--primary-lo)] hover:bg-[color-mix(in_srgb,var(--primary),white_14%)] active:bevel-in",
        outline:
          "bevel bg-secondary text-secondary-foreground hover:bg-raised-hover active:bevel-in active:bg-muted aria-expanded:bevel-in aria-expanded:bg-muted",
        secondary:
          "bevel bg-secondary text-secondary-foreground hover:bg-raised-hover active:bevel-in active:bg-muted aria-expanded:bevel-in aria-expanded:bg-muted",
        ghost:
          "hover:bevel hover:bg-raised-hover hover:text-foreground active:bevel-in active:bg-muted aria-expanded:bevel-in aria-expanded:bg-muted aria-expanded:text-foreground",
        destructive:
          "bevel bg-secondary text-destructive hover:bg-raised-hover focus-visible:ring-destructive/20 active:bevel-in active:bg-muted dark:focus-visible:ring-destructive/40",
        link: "text-primary underline-offset-4 hover:underline",
      },
      size: {
        default: "h-control gap-2 px-2",
        sm: "h-control-sm gap-1 px-2",
        lg: "h-control-lg gap-2 px-3 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2",
        icon: "size-control",
        "icon-sm": "size-control-sm",
        "icon-lg": "size-control-lg",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

function Button({
  className,
  variant = "default",
  size = "default",
  ...props
}: ButtonPrimitive.Props & VariantProps<typeof buttonVariants>) {
  return (
    <ButtonPrimitive
      data-slot="button"
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Button, buttonVariants }
