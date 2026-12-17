"use client";

import { useRef } from "react";
import { toast } from "sonner";

import { ChevronDown, Pencil, Plus, Trash } from "@/components/icons";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import type { Page, PageId } from "@/lib/board/doc";
import { findPage } from "@/lib/board/pages";
import { plural } from "@/lib/steer/outline";
import { getBoard, useBoardSnapshot, useRuns } from "./use-board";

/** Deletes `page` and says how to bring it back. */
export function removePage(page: Page) {
  const { store } = getBoard();
  const { doc } = store.getSnapshot();
  const count = Object.values(doc.nodes).filter((node) => node.page === page.id).length;
  store.removePage(page.id);
  toast(`Deleted ${page.title}`, { description: `${count > 0 ? `${plural(count, "node")} went with it. ` : ""}Press ⌘Z to bring ${count > 0 ? "them" : "it"} back.` });
}

/**
 * The open page's title, renamed in place, and beside it the menu of every page, as the project's title and menu are.
 * A page spins in the menu while Claude paints on it. A new page opens with its title ready to type over.
 */
export function PageMenu() {
  const { store } = getBoard();
  const { doc, page: open } = useBoardSnapshot();
  const runs = useRuns();
  const input = useRef<HTMLInputElement>(null);
  // Rename and New page close the menu into the title, so the menu sends focus nowhere when it is gone.
  const renaming = useRef(false);
  // The title when the field took focus, for Escape and for a title left empty.
  const before = useRef("");
  const page = findPage(doc, open);
  if (!page) { return null; }

  const working = new Set<PageId>();
  for (const [id, run] of runs) {
    const node = doc.nodes[id];
    if (node && run.state.status === "working") { working.add(node.page); }
  }

  const rename = (title: string) => store.dispatch({ type: "page/rename", id: page.id, title });

  return (
    <>
      <Input
        ref={input}
        value={page.title}
        aria-label="Page title"
        data-testid="page-title"
        spellCheck={false}
        autoComplete="off"
        className="h-7 w-auto max-w-48 min-w-12 flex-none border-transparent px-1.5 text-[13px] field-sizing-content hover:border-input md:text-[13px] dark:bg-transparent"
        onFocus={() => { before.current = page.title; }}
        onChange={(event) => rename(event.target.value)}
        onBlur={() => {
          if (page.title.trim() === "") { rename(before.current); }
          store.seal();
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") { rename(before.current); }
          if (event.key === "Enter" || event.key === "Escape") { event.currentTarget.blur(); }
        }}
      />
      <DropdownMenu
        onOpenChange={(isOpen) => {
          if (isOpen) { renaming.current = false; }
        }}
        onOpenChangeComplete={(isOpen) => {
          if (isOpen || !renaming.current) { return; }
          input.current?.focus();
          input.current?.select();
        }}
      >
        <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Pages" data-testid="page-menu" className="text-muted-foreground" />}>
          <ChevronDown />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-56" finalFocus={() => !renaming.current}>
          <DropdownMenuRadioGroup
            value={open}
            onValueChange={(value) => {
              const picked = doc.pages.find((p) => p.id === value);
              if (picked) { store.switchPage(picked.id); }
            }}
          >
            {doc.pages.map((p) => (
              <DropdownMenuRadioItem key={p.id} value={p.id} closeOnClick data-testid="page-item">
                <span className="min-w-0 flex-1 truncate">{p.title}</span>
                {working.has(p.id) && <Spinner aria-label={`Painting on ${p.title}`} data-testid="page-working" />}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuItem
              data-testid="page-new"
              onClick={() => {
                store.addPage();
                renaming.current = true;
              }}
            >
              <Plus />
              New page
            </DropdownMenuItem>
            <DropdownMenuItem data-testid="page-rename" onClick={() => { renaming.current = true; }}>
              <Pencil />
              Rename
            </DropdownMenuItem>
            <DropdownMenuItem variant="destructive" data-testid="page-delete" disabled={doc.pages.length === 1} onClick={() => removePage(page)}>
              <Trash />
              Delete page
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}
