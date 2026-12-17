"use client";

import { Check, ChevronDown, ChevronRight, File, Pencil, Plus, Trash2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Ref } from "react";

import { Hint } from "@/components/editor/hint";
import { Button } from "@/components/ui/button";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from "@/components/ui/context-menu";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import type { ArtCard } from "@/lib/board/delta";
import type { BoardNode, NodeId, Page, PageId } from "@/lib/board/doc";
import { cn } from "@/lib/utils";
import { KindMark } from "./node-frame";
import { basesOf, treeRows } from "./node-tree";
import type { TreeRow } from "./node-tree";
import { removePage } from "./page-menu";
import { PaintingDots } from "./painting-dots";
import { getBoard, useBoardSnapshot, useRuns } from "./use-board";

const NONE: ReadonlyArray<NodeId> = [];

/** Rows deeper than this sit at its indent, so a long run of versions keeps room for titles. */
const MAX_INDENT = 8;

/** The project's pages, then the nodes of the open page, each version under the node it was prompted from. */
export function NodesTab({ onSelect }: { onSelect: (ids: ReadonlyArray<NodeId>) => void }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="nodes-tab">
      <PageList />
      <NodeTree onSelect={onSelect} />
    </div>
  );
}

/** The pages of the project: a click opens one, a double click renames it, a right click opens its menu. A page spins while Claude paints on it. */
function PageList() {
  const { store } = getBoard();
  const { doc, page: open } = useBoardSnapshot();
  const runs = useRuns();
  const [shown, setShown] = useState(true);
  const [renaming, setRenaming] = useState<PageId | null>(null);
  const working = new Set<PageId>();
  for (const [id, run] of runs) {
    const node = doc.nodes[id];
    if (node && run.state.status === "working") { working.add(node.page); }
  }

  return (
    <section className="shrink-0 border-b" aria-label="Pages">
      <div className="flex h-8 items-center pr-2 pl-1.5">
        <button
          type="button"
          aria-expanded={shown}
          data-testid="pages-toggle"
          className="flex h-7 flex-1 items-center gap-1 px-1 text-xs font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
          onClick={() => setShown(!shown)}
        >
          <ChevronDown className={cn("size-3.5 text-muted-foreground transition-transform motion-reduce:transition-none", !shown && "-rotate-90")} />
          Pages
        </button>
        <Hint
          label="New page"
          render={<Button variant="ghost" size="icon-xs" aria-label="New page" data-testid="page-add" className="text-muted-foreground" onClick={() => setRenaming(store.addPage())} />}
        >
          <Plus />
        </Hint>
      </div>
      {shown && (
        <div className="max-h-44 overflow-y-auto overscroll-contain pb-1.5">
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

const ROW = "flex h-7 w-full items-center gap-2 pr-2.5 pl-3.5 text-[13px]";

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
          <File className="size-3.5 shrink-0 text-muted-foreground" />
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
              className={cn(ROW, "text-muted-foreground outline-none hover:bg-muted/50 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset aria-[current=page]:text-foreground")}
              onClick={() => store.switchPage(page.id)}
              onDoubleClick={() => onRenamingChange(true)}
            />
          }
        >
          <File className="size-3.5 shrink-0" />
          <span className="min-w-0 flex-1 truncate text-left">{page.title}</span>
          {working && <Spinner className="size-3" aria-label={`Painting on ${page.title}`} data-testid="page-working" />}
          {active && <Check className="size-3.5 shrink-0" />}
        </ContextMenuTrigger>
      )}
      <ContextMenuContent className="w-40">
        <ContextMenuItem data-testid="page-rename" onClick={() => onRenamingChange(true)}>
          <Pencil />
          Rename
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem variant="destructive" data-testid="page-delete" disabled={only} onClick={() => removePage(page)}>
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
      className="-ml-1.5 h-6 min-w-0 flex-1 px-1.5 text-[13px] md:text-[13px]"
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

/**
 * The open page's nodes as a tree of versions. A click selects one, Shift adds it to the selection
 * or takes it out, and a double click opens art. A node selected on the board opens the versions
 * above it, so its row is in sight.
 */
function NodeTree({ onSelect }: { onSelect: (ids: ReadonlyArray<NodeId>) => void }) {
  const { store } = getBoard();
  const { doc, view, page } = useBoardSnapshot();
  const runs = useRuns();
  const selected = view.mode === "board" ? view.selected : NONE;
  const [collapsed, setCollapsed] = useState<ReadonlySet<NodeId>>(() => new Set());
  const [seen, setSeen] = useState(selected);
  if (seen !== selected) {
    setSeen(selected);
    const above = new Set(selected.flatMap((id) => basesOf(doc, id)));
    if ([...collapsed].some((id) => above.has(id))) { setCollapsed(new Set([...collapsed].filter((id) => !above.has(id)))); }
  }
  const rows = useMemo(() => treeRows(doc, page, collapsed), [doc, page, collapsed]);

  function toggle(id: NodeId) {
    const next = new Set(collapsed);
    if (!next.delete(id)) { next.add(id); }
    setCollapsed(next);
  }

  function pick(id: NodeId, extend: boolean) {
    if (!extend) { onSelect([id]); }
    else { onSelect(selected.includes(id) ? selected.filter((s) => s !== id) : [...selected, id]); }
  }

  if (rows.length === 0) {
    return (
      <p className="px-3.5 py-6 text-center text-xs text-balance text-muted-foreground" data-testid="nodes-empty">
        Nothing on this page yet. Each prompt makes a node here.
      </p>
    );
  }

  return (
    <div role="tree" aria-label="Nodes" aria-multiselectable className="min-h-0 flex-1 overflow-y-auto overscroll-contain py-1.5">
      {rows.map((row) => {
        const node = doc.nodes[row.id];
        return (
          <NodeRow
            key={row.id}
            node={node}
            row={row}
            open={!collapsed.has(row.id)}
            selected={selected.includes(row.id)}
            alone={selected.length === 1 && selected[0] === row.id}
            painting={runs.get(row.id)?.state.status === "working"}
            onToggle={() => toggle(row.id)}
            onPick={(extend) => pick(row.id, extend)}
            onOpen={() => {
              if (node.kind === "art") { store.focus(node.id); }
            }}
          />
        );
      })}
    </div>
  );
}

type NodeRowProps = {
  node: BoardNode<ArtCard>;
  row: TreeRow;
  open: boolean;
  selected: boolean;
  /** The one node selected: its row scrolls into sight. */
  alone: boolean;
  painting: boolean;
  onToggle: () => void;
  onPick: (extend: boolean) => void;
  onOpen: () => void;
};

function NodeRow({ node, row, open, selected, alone, painting, onToggle, onPick, onOpen }: NodeRowProps) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (alone) { ref.current?.scrollIntoView({ block: "nearest" }); }
  }, [alone]);
  const component = node.kind === "art" && node.data.component;

  return (
    <div
      ref={ref}
      role="treeitem"
      aria-selected={selected}
      aria-level={row.depth + 1}
      aria-expanded={row.parent ? open : undefined}
      data-testid="node-row"
      data-node={node.id}
      className={cn("flex h-7 items-center pr-2.5 text-[13px] text-muted-foreground hover:bg-muted/50 hover:text-foreground", selected && "bg-muted text-foreground hover:bg-muted")}
      style={{ paddingLeft: 6 + Math.min(row.depth, MAX_INDENT) * 12 }}
    >
      {row.parent ? (
        <button
          type="button"
          tabIndex={-1}
          aria-label={open ? "Hide versions" : "Show versions"}
          data-testid="node-row-toggle"
          className="grid size-5 shrink-0 place-items-center text-muted-foreground hover:text-foreground"
          onClick={onToggle}
        >
          <ChevronRight className={cn("size-3.5 transition-transform motion-reduce:transition-none", open && "rotate-90")} />
        </button>
      ) : (
        <span className="size-5 shrink-0" />
      )}
      <button
        type="button"
        title={node.data.title}
        className="flex h-full min-w-0 flex-1 items-center gap-2 pl-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset"
        onClick={(event) => onPick(event.shiftKey)}
        onDoubleClick={onOpen}
      >
        <span className="grid size-3 shrink-0 place-items-center">
          <KindMark kind={node.kind} component={component} />
        </span>
        <span className="min-w-0 flex-1 truncate">{node.data.title}</span>
        {painting && <PaintingDots />}
      </button>
    </div>
  );
}
