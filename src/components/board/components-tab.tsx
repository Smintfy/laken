"use client";

import { useMemo } from "react";

import type { ArtPreview, NodeId } from "@/lib/board/doc";
import { findPage } from "@/lib/board/pages";
import { plural } from "@/lib/steer/outline";
import { componentRows } from "./component-rows";
import { PaintingDots } from "./painting-dots";
import { thumbSize } from "./slot-view";
import { getBoard, useBoardSnapshot, useRuns } from "./use-board";
import { usePreviewRef } from "./use-preview-ref";

/**
 * Every component of the project, under the page it is on. A click opens its page with it selected,
 * so the next prompt makes a new piece of it; a double click opens it.
 */
export function ComponentsTab({ onShow }: { onShow: (id: NodeId) => void }) {
  const { store } = getBoard();
  const { doc, view, page: open } = useBoardSnapshot();
  const runs = useRuns();
  const groups = useMemo(() => componentRows(doc), [doc]);
  const selected = new Set(view.mode === "board" ? view.selected : []);

  if (groups.length === 0) {
    return (
      <p className="px-2 py-6 text-center text-muted-foreground" data-testid="components-empty">
        No components yet
      </p>
    );
  }

  return (
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-2" data-testid="components-tab">
      {groups.map(({ page, components }) => (
        <section key={page} aria-label={findPage(doc, page)?.title} className="flex flex-col gap-1">
          {doc.pages.length > 1 && <h4 className="flex h-control items-center px-2 text-muted-foreground"><span className="truncate">{findPage(doc, page)?.title}</span></h4>}
          {components.map(({ id, pieces }) => {
            const node = doc.nodes[id];
            if (node.kind !== "art") { return null; }
            const painting = runs.get(id)?.state.status === "working";
            return (
              <button
                key={id}
                type="button"
                data-testid="component-row"
                data-node={id}
                aria-pressed={page === open && selected.has(id)}
                title={pieces === 0 ? node.data.title : `${node.data.title} · ${plural(pieces, "piece")}`}
                className="flex w-full items-center gap-2 px-2 py-1 text-left outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset aria-pressed:bg-primary aria-pressed:text-primary-foreground"
                onClick={() => onShow(id)}
                onDoubleClick={() => store.focus(id)}
              >
                <Thumb preview={node.data.preview} />
                <span className="min-w-0 flex-1 truncate">{node.data.title}</span>
                {painting && <PaintingDots />}
              </button>
            );
          })}
        </section>
      ))}
    </div>
  );
}

/** A component's art at 32px, on a checker, outlined in ink. */
function Thumb({ preview }: { preview: ArtPreview | null }) {
  const ref = usePreviewRef(preview?.png ?? null);
  const size = preview && thumbSize(preview.w, preview.h);
  return (
    <span className="grid size-8 shrink-0 place-items-center overflow-hidden border border-ink bg-checker">
      {preview && size && (
        // The source is an object URL set by the ref; next/image has nothing to optimize.
        // oxlint-disable-next-line nextjs/no-img-element
        <img ref={ref} alt="" style={size} className="max-w-none [image-rendering:pixelated]" />
      )}
    </span>
  );
}
