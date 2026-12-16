"use client";

import { Pencil, Plus, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { KeyboardEvent, Ref } from "react";
import { toast } from "sonner";

import { Hint } from "@/components/editor/hint";
import { Button } from "@/components/ui/button";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from "@/components/ui/context-menu";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import type { Page, PageId } from "@/lib/board/doc";
import { plural } from "@/lib/steer/outline";
import { getBoard, useBoardSnapshot, useRuns } from "./use-board";

/**
 * The project's pages as tabs, and a button that adds one. A click opens a page, a double click
 * renames it in place, and a right click opens its menu. A tab spins while Claude paints on its page.
 */
export function PageTabs() {
  const { store } = getBoard();
  const { doc, page } = useBoardSnapshot();
  const runs = useRuns();
  const [renaming, setRenaming] = useState<PageId | null>(null);
  const working = new Set<PageId>();
  for (const [id, run] of runs) {
    const node = doc.nodes[id];
    if (node && run.state.status === "working") { working.add(node.page); }
  }

  return (
    <>
      <div
        role="tablist"
        aria-label="Pages"
        className="flex max-w-[min(36rem,40vw)] min-w-0 items-center gap-0.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        onKeyDown={moveAlongTabs}
      >
        {doc.pages.map((p) => (
          <PageTab
            key={p.id}
            page={p}
            active={p.id === page}
            working={working.has(p.id)}
            only={doc.pages.length === 1}
            renaming={p.id === renaming}
            onRenamingChange={(on) => setRenaming(on ? p.id : null)}
          />
        ))}
      </div>
      <Hint
        label="New page"
        render={<Button variant="ghost" size="icon-sm" aria-label="New page" data-testid="page-add" className="text-muted-foreground" onClick={() => setRenaming(store.addPage())} />}
      >
        <Plus />
      </Hint>
    </>
  );
}

/** Left and right arrows open the page beside the focused tab, as tabs do. */
function moveAlongTabs(event: KeyboardEvent<HTMLDivElement>): void {
  if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") { return; }
  const tabs = [...event.currentTarget.querySelectorAll<HTMLElement>("[role='tab']")];
  const at = tabs.findIndex((tab) => tab.matches(":focus"));
  const next = tabs[at + (event.key === "ArrowRight" ? 1 : -1)];
  if (at < 0 || next === undefined) { return; }
  event.preventDefault();
  next.focus();
  next.click();
}

type PageTabProps = {
  page: Page;
  active: boolean;
  working: boolean;
  /** The board's only page, which cannot be deleted. */
  only: boolean;
  renaming: boolean;
  onRenamingChange: (renaming: boolean) => void;
};

function PageTab({ page, active, working, only, renaming, onRenamingChange }: PageTabProps) {
  const { store } = getBoard();
  const tab = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (active) { tab.current?.scrollIntoView({ block: "nearest", inline: "nearest" }); }
  }, [active]);

  function remove() {
    const { doc } = store.getSnapshot();
    const count = Object.values(doc.nodes).filter((node) => node.page === page.id).length;
    store.removePage(page.id);
    toast(`Deleted ${page.title}`, { description: `${count > 0 ? `${plural(count, "node")} went with it. ` : ""}Press ⌘Z to bring ${count > 0 ? "them" : "it"} back.` });
  }

  return (
    <ContextMenu
      onOpenChangeComplete={(open) => {
        // Rename closes the menu into the field, which would otherwise lose focus to the closing menu.
        if (!open && renaming) { input.current?.focus(); }
      }}
    >
      {renaming ? (
        <PageTitleInput ref={input} page={page} onDone={() => onRenamingChange(false)} />
      ) : (
        <ContextMenuTrigger
          render={
            <button
              ref={tab}
              type="button"
              role="tab"
              aria-selected={active}
              data-active={active}
              data-testid="page-tab"
              tabIndex={active ? 0 : -1}
              className="flex h-7 shrink-0 items-center gap-1.5 px-2 text-[13px] whitespace-nowrap text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset aria-selected:bg-muted aria-selected:text-foreground"
              onClick={() => store.switchPage(page.id)}
              onDoubleClick={() => onRenamingChange(true)}
            />
          }
        >
          <span className="max-w-40 truncate">{page.title}</span>
          {working && <Spinner className="size-3" aria-label={`Painting on ${page.title}`} data-testid="page-working" />}
        </ContextMenuTrigger>
      )}
      <ContextMenuContent className="w-40">
        <ContextMenuItem data-testid="page-rename" onClick={() => onRenamingChange(true)}>
          <Pencil />
          Rename
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem variant="destructive" data-testid="page-delete" disabled={only} onClick={remove}>
          <Trash2 />
          Delete page
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}

type PageTitleInputProps = {
  ref: Ref<HTMLInputElement>;
  page: Page;
  onDone: () => void;
};

/** The title of a page being renamed. Enter or leaving the field keeps it, Escape or an empty title keeps the old one. */
function PageTitleInput({ ref, page, onDone }: PageTitleInputProps) {
  const { store } = getBoard();
  const [draft, setDraft] = useState(page.title);
  const done = useRef(false);

  function finish(keep: boolean) {
    if (done.current) { return; }
    done.current = true;
    const title = draft.trim();
    if (keep && title !== "") { store.dispatch({ type: "page/rename", id: page.id, title }); }
    store.seal();
    onDone();
  }

  return (
    <Input
      ref={ref}
      // The field shows only while renaming, which the user just asked for.
      autoFocus
      value={draft}
      aria-label="Page title"
      data-testid="page-title-input"
      spellCheck={false}
      autoComplete="off"
      className="h-7 w-auto max-w-40 min-w-12 flex-none px-1.5 text-[13px] field-sizing-content md:text-[13px]"
      onFocus={(event) => event.currentTarget.select()}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => finish(true)}
      onKeyDown={(event) => {
        if (event.key === "Enter") { finish(true); }
        if (event.key === "Escape") { finish(false); }
      }}
    />
  );
}
