"use client";

import { useRef } from "react";
import { toast } from "sonner";

import { ChevronDown, Pencil, Plus, Trash } from "@laken/ui/components/icons";
import { Button } from "@laken/ui/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@laken/ui/components/ui/dropdown-menu";
import { Input } from "@laken/ui/components/ui/input";
import { Spinner } from "@laken/ui/components/ui/spinner";
import type { Page, PageId } from "@/lib/board/doc";
import { findPage } from "@/lib/board/pages";
import { plural } from "@/lib/steer/outline";
import { getBoard, useBoardSnapshot, useRuns } from "./use-board";
import { useRenameFromMenu } from "./use-rename-from-menu";

export function removePage(page: Page) {
  const { store } = getBoard();
  const { doc } = store.getSnapshot();
  const count = Object.values(doc.nodes).filter((node) => node.page === page.id).length;
  store.removePage(page.id);
  toast(`Deleted ${page.title}`, { description: `${count > 0 ? `${plural(count, "node")} went with it. ` : ""}Press ⌘Z to bring ${count > 0 ? "them" : "it"} back.` });
}

export function PageMenu() {
  const { store } = getBoard();
  const { doc, page: open } = useBoardSnapshot();
  const runs = useRuns();
  const renaming = useRenameFromMenu();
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
        ref={renaming.field}
        value={page.title}
        aria-label="Page title"
        data-testid="page-title"
        spellCheck={false}
        autoComplete="off"
        className="w-auto max-w-48 min-w-12 flex-none frame-none bg-transparent px-2 field-sizing-content hover:well hover:bg-well focus-visible:well focus-visible:bg-well"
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
      <DropdownMenu {...renaming.menu}>
        <DropdownMenuTrigger render={<Button variant="ghost" size="icon" aria-label="Pages" data-testid="page-menu" className="text-muted-foreground" />}>
          <ChevronDown />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-56" finalFocus={renaming.finalFocus}>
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
                renaming.askToRename();
              }}
            >
              <Plus />
              New page
            </DropdownMenuItem>
            <DropdownMenuItem data-testid="page-rename" onClick={renaming.askToRename}>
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
