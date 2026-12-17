"use client";

import type { ComponentProps, ReactNode } from "react";

import { Component, CornerDownRight, Package } from "@/components/icons";
import type { NodeKind } from "@/lib/board/doc";
import { cn } from "@/lib/utils";
import { CARD_FOOTER, LABEL_ROW } from "./flow";

const KIND_SWATCH: Record<NodeKind, string> = { art: "bg-port-art", style: "bg-port-style" };

type NodeFrameProps = Omit<ComponentProps<"div">, "title"> & {
  kind: NodeKind;
  /** Text, or the field that renames the node. */
  title: ReactNode;
  selected: boolean;
  /** The next prompt brings this node in. */
  attached: boolean;
  /** The slots of the Assets panel the node is behind. */
  slots?: ReadonlyArray<string>;
  component?: boolean;
  footer: ReactNode;
  /** Hangs under the card's lower left corner, outside it. */
  tag?: ReactNode;
};

/**
 * A node on the board, drawn as a small window: a title bar with a square in the node's type colour
 * and its title, over `children` and `footer`. A component has its icon in place of the square and
 * its bar in the component colour, selected or not. A selected node lights its bar and gets a ring;
 * one the prompt brings in, a dashed outline and a flag; one behind slots, a tag naming them.
 */
export function NodeFrame({ kind, title, selected, attached, slots = [], component = false, footer, tag, children, className, ...rest }: NodeFrameProps) {
  return (
    <div
      className={cn(
        "relative flex size-full flex-col bg-card p-px shadow-island",
        selected ? "outline-2 outline-offset-2 outline-select-ring" : attached && "outline-1 outline-offset-4 outline-ground-foreground outline-dashed",
        className,
      )}
      {...rest}
    >
      <div
        className={cn(
          "flex shrink-0 items-center gap-2 border-b border-ink bg-bar px-2 leading-none",
          selected && "bg-primary text-primary-foreground",
          component && "bg-component-bar text-white",
        )}
        style={{ height: LABEL_ROW }}
      >
        {component ? (
          <Component aria-label="Component" />
        ) : (
          <span className={cn("size-2 shrink-0 ring-1 ring-ink", selected ? "bg-primary-foreground" : KIND_SWATCH[kind])} />
        )}
        {title}
      </div>
      <div className="relative flex min-h-0 flex-1 flex-col">
        {children}
        {slots.length > 0 && (
          <span
            className="absolute top-2 left-2 z-10 inline-flex h-control-sm max-w-32 items-center gap-1 bevel bg-secondary px-2 text-secondary-foreground"
            title={`In Assets as ${slots.join(", ")}`}
            data-testid="node-slots"
          >
            <Package />
            <span className="min-w-0 truncate">{slots[0]}</span>
            {slots.length > 1 && <span className="shrink-0 text-muted-foreground">+{slots.length - 1}</span>}
          </span>
        )}
        {attached && (
          <span className="absolute top-2 right-2 z-10 inline-flex h-control-sm items-center gap-1 border border-ink bg-winbar px-2 text-winbar-foreground">
            <CornerDownRight />
            In prompt
          </span>
        )}
      </div>
      <div
        className="flex shrink-0 items-center justify-between gap-2 border-t border-ink px-2 text-muted-foreground shadow-[inset_0_1px_0_var(--bevel-hi)]"
        style={{ height: CARD_FOOTER }}
      >
        {footer}
      </div>
      {tag !== undefined && <div className="absolute top-full left-0 mt-2">{tag}</div>}
    </div>
  );
}
