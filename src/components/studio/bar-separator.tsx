import { Separator } from "@/components/ui/separator";

/** Parts the groups of controls in a docked bar: an etched line. */
export function BarSeparator() {
  return <Separator orientation="vertical" className="mx-1 data-vertical:h-6 data-vertical:self-center" />;
}
