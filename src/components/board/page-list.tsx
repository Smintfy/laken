"use client";

import { useRef, useState } from "react";
import type { Ref } from "react";

import { Hint } from "@/components/editor/hint";
import { Check, ChevronDown, File, Pencil, Plus, Trash } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from "@/components/ui/context-menu";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import type { Page, PageId } from "@/lib/board/doc";
import { cn } from "@/lib/utils";
import { removePage } from "./page-menu";
import { getBoard, useBoardSnapshot, useRuns } from "./use-board";

/**
 * The pages of the project: a click opens one, a double click renames it, a right click opens its menu.
 * A page spins while Claude paints on it. It fills the panel the sidebar gives it, and scrolls inside
 * it. `shown` is false when that panel is shut to this heading.
 */
export function PageList({ shown, onShownChange }: { shown: boolean; onShownChange: (shown: boolean) => void }) {
  const { store } = getBoard();
  const { doc, page: open } = useBoardSnapshot();
  const runs = useRuns();
  const [renaming, setRenaming] = useState<PageId | null>(null);
  const working = new Set<PageId>();
  for (const [id, run] of runs) {
    const node = doc.nodes[id];
    if (node && run.state.status === "working") { working.add(node.page); }
  }

  return (
    <section className="flex h-full flex-col py-2" aria-label="Pages">
      <div className="flex h-control shrink-0 items-center px-2">
        <button
          type="button"
          aria-expanded={shown}
          data-testid="pages-toggle"
          className="flex h-control flex-1 items-center gap-2 px-2 outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
          onClick={() => onShownChange(!shown)}
        >
          <ChevronDown className={cn("text-muted-foreground transition-transform motion-reduce:transition-none", !shown && "-rotate-90")} />
          Pages
        </button>
        <Hint
          label="New page"
          render={<Button variant="ghost" size="icon" aria-label="New page" data-testid="page-add" className="text-muted-foreground" onClick={() => setRenaming(store.addPage())} />}
        >
          <Plus />
        </Hint>
      </div>
      {shown && (
        <div className="mt-1 flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto px-2">
          {doc.pages.map((p) => (
            <PageRow
              key={p.id}
              page={p}
              active={p.id === open}
              working={working.has(p.id)}
              only={doc.pages.length === 1}
              renaming={p.id === renaming}
              onRenamingChange={(on) => setRenaming(on ? p.id : null)}
            />
          ))}
        </div>
      )}
    </section>
  );
}

type PageRowProps = {
  page: Page;
  active: boolean;
  working: boolean;
  /** The board's only page, which cannot be deleted. */
  only: boolean;
  renaming: boolean;
  onRenamingChange: (renaming: boolean) => void;
};

const ROW = "flex h-control w-full items-center gap-2 px-2";

function PageRow({ page, active, working, only, renaming, onRenamingChange }: PageRowProps) {
  const { store } = getBoard();
  const input = useRef<HTMLInputElement>(null);

  return (
    <ContextMenu
      onOpenChangeComplete={(open) => {
        // Rename closes the menu into the field, which would otherwise lose focus to the closing menu.
        if (!open && renaming) { input.current?.focus(); }
      }}
    >
      {renaming ? (
        <div className={ROW}>
          <File className="text-muted-foreground" />
          <PageTitleInput ref={input} page={page} onDone={() => onRenamingChange(false)} />
        </div>
      ) : (
        <ContextMenuTrigger
          render={
            <button
              type="button"
              aria-current={active ? "page" : undefined}
              data-testid="page-row"
              data-active={active || undefined}
              className={cn(ROW, "text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset aria-[current=page]:bg-primary aria-[current=page]:text-primary-foreground")}
              onClick={() => store.switchPage(page.id)}
              onDoubleClick={() => onRenamingChange(true)}
            />
          }
        >
          <File />
          <span className="min-w-0 flex-1 truncate text-left">{page.title}</span>
          {working && <Spinner aria-label={`Painting on ${page.title}`} data-testid="page-working" />}
          {active && <Check />}
        </ContextMenuTrigger>
      )}
      <ContextMenuContent className="w-40">
        <ContextMenuItem data-testid="page-rename" onClick={() => onRenamingChange(true)}>
          <Pencil />
          Rename
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem variant="destructive" data-testid="page-delete" disabled={only} onClick={() => removePage(page)}>
          <Trash />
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
      className="-ml-2 h-control-sm min-w-0 flex-1 px-2"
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
