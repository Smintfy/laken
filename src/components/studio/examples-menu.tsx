"use client";

import { ChevronDown } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { EXAMPLES } from "@/lib/pxl/examples.generated";

export type Example = (typeof EXAMPLES)[number];

export function ExamplesMenu({ onOpen }: { onOpen: (example: Example) => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="ghost" className="px-2.5 text-muted-foreground hover:text-foreground aria-expanded:text-foreground" />}>
        Examples
        <ChevronDown data-icon="inline-end" className="opacity-60" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Open an example</DropdownMenuLabel>
          {EXAMPLES.map((example) => (
            <DropdownMenuItem key={example.name} data-testid={`example-${example.name}`} onClick={() => onOpen(example)} className="font-mono text-[13px]">
              {example.name}
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
