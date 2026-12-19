import { Separator } from "@laken/ui/components/ui/separator";

export function IslandSeparator({ orientation = "vertical" }: { orientation?: "vertical" | "horizontal" }) {
  return (
    <Separator
      orientation={orientation}
      className={orientation === "vertical" ? "mx-1 data-vertical:h-4 data-vertical:self-center" : "my-1 self-center data-horizontal:w-4"}
    />
  );
}
