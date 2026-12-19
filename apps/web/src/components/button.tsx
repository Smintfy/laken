import type { ComponentProps } from "react";

import { buttonVariants } from "@laken/ui/lib/button-variants";
import { cn } from "@laken/ui/lib/utils";

type Variants = Pick<NonNullable<Parameters<typeof buttonVariants>[0]>, "variant" | "size">;

/** The design system's button on a plain `<button>`. The site's buttons need nothing Base UI adds, and the home page should not load it. */
export function Button({ className, variant, size, ...props }: Omit<ComponentProps<"button">, "type"> & Variants) {
  return <button data-slot="button" type="button" className={cn(buttonVariants({ variant, size, className }))} {...props} />;
}
