"use client";

import { useMemo } from "react";

import { Component } from "@/components/icons";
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
      <div className="flex flex-col items-center gap-2 px-6 py-8 text-center" data-testid="components-empty">
        <Component className="text-port-component" />
        <p className="text-xs text-balance text-muted-foreground">No components yet. Select an art node and choose Make component, then prompt from it to make new pieces.</p>
      </div>
    );
  }

  return (
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-2" data-testid="components-tab">
      {groups.map(({ page, components }) => (
        <section key={page} aria-label={findPage(doc, page)?.title}>
          {doc.pages.length > 1 && <h4 className="truncate px-3.5 pt-2.5 pb-1 text-[11px] font-medium text-muted-foreground">{findPage(doc, page)?.title}</h4>}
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
                className="flex w-full items-center gap-2.5 px-3.5 py-1.5 text-left outline-none hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset aria-pressed:bg-muted"
                onClick={() => onShow(id)}
                onDoubleClick={() => store.focus(id)}
              >
                <Thumb preview={node.data.preview} />
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate text-[13px]" title={node.data.title}>{node.data.title}</span>
                  <span className="text-[11px] text-muted-foreground tabular-nums">{pieces === 0 ? "No pieces yet" : plural(pieces, "piece")}</span>
                </span>
                {painting && <PaintingDots />}
              </button>
            );
          })}
        </section>
      ))}
    </div>
  );
}

/** A component's art at 32px, on a checker, with its border in the component colour. */
function Thumb({ preview }: { preview: ArtPreview | null }) {
  const ref = usePreviewRef(preview?.png ?? null);
  const size = preview && thumbSize(preview.w, preview.h);
  return (
    <span className="grid size-8 shrink-0 place-items-center overflow-hidden border border-port-component bg-checker">
      {preview && size && (
        // The source is an object URL set by the ref; next/image has nothing to optimize.
        // oxlint-disable-next-line nextjs/no-img-element
        <img ref={ref} alt="" style={size} className="max-w-none [image-rendering:pixelated]" />
      )}
    </span>
  );
}
