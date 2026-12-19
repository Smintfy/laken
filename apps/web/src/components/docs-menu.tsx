"use client";

import Link from "next/link";

import { Check, Menu } from "@laken/ui/components/icons";
import { Button } from "@laken/ui/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@laken/ui/components/ui/dropdown-menu";

export interface DocsMenuPage {
  href: string;
  title: string;
  current: boolean;
}

/** The list of docs pages on a narrow screen, where the list beside the article has no room: a button in the header opens it over the page. */
export function DocsMenu({ pages, className }: { pages: ReadonlyArray<DocsMenuPage>; className?: string }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="secondary" size="icon-lg" className={className} aria-label="Docs pages" />}>
        <Menu />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64 max-w-[calc(100vw-3rem)]">
        {pages.map(({ href, title, current }) => (
          <DropdownMenuItem key={href} className="min-h-control-lg justify-between" render={<Link href={href} aria-current={current ? "page" : undefined} />}>
            {title}
            {current && <Check />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
