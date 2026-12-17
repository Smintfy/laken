"use client";

import { Component, CornerDownRight, Package } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";

import type { NodeKind } from "@/lib/board/doc";
import { cn } from "@/lib/utils";
import { CARD_FOOTER, LABEL_ROW } from "./flow";

const KIND_SWATCH: Record<NodeKind, string> = { art: "bg-port-art", style: "bg-port-style" };

/** A square in the node's type colour, or a component's icon in the component colour. */
export function KindMark({ kind, component = false }: { kind: NodeKind; component?: boolean }) {
  return component ? <Component aria-label="Component" className="size-3 shrink-0 text-port-component" /> : <span className={cn("size-2 shrink-0", KIND_SWATCH[kind])} />;
}

const CORNERS = ["-top-1 -left-1", "-top-1 -right-1", "-bottom-1 -left-1", "-bottom-1 -right-1"];

type NodeFrameProps = Omit<ComponentProps<"div">, "title"> & {
  kind: NodeKind;
  /** Text, or the field that renames the node. */
  title: ReactNode;
  /** Quiet text at the end of the label row. */
  meta: ReactNode;
  selected: boolean;
  /** The next prompt brings this node in. */
  attached: boolean;
  /** The slots of the Assets panel the node is behind. */
  slots?: ReadonlyArray<string>;
  painting?: boolean;
  component?: boolean;
  footer: ReactNode;
};

/**
 * A node on the board: a label row with a square in the node's type colour, its title and `meta`,
 * over a card holding `children` and `footer`. A component has its icon in place of the square, and
 * its card in the component colour, selected or not. A selected card gets square handles on its
 * corners; one the prompt brings in, a dashed outline and a flag; one behind slots, a flag naming them.
 */
export function NodeFrame({ kind, title, meta, selected, attached, slots = [], painting = false, component = false, footer, children, className, ...rest }: NodeFrameProps) {
  return (
    <div className={cn("flex size-full flex-col", className)} {...rest}>
      <div className="flex shrink-0 items-center gap-[7px] pb-[7px] text-[12.5px] leading-none font-medium" style={{ height: LABEL_ROW }}>
        <KindMark kind={kind} component={component} />
        {title}
        <span className="ml-auto shrink-0 text-[11px] font-normal text-faint tabular-nums">{meta}</span>
      </div>
      <div
        className={cn(
          "relative flex min-h-0 flex-1 flex-col border bg-card",
          selected && "border-foreground",
          painting && "border-port-art/70",
          component && "border-port-component",
          attached && "outline-1 outline-offset-4 outline-foreground outline-dashed",
        )}
      >
        {children}
        <div className="flex shrink-0 items-center justify-between gap-2 border-t px-2.5 text-[11.5px] text-muted-foreground" style={{ height: CARD_FOOTER + 1 }}>
          {footer}
        </div>
        {slots.length > 0 && (
          <span
            className="absolute top-2 left-2 z-10 inline-flex h-5 max-w-32 items-center gap-[5px] border bg-popover px-1.5 text-[10.5px] text-popover-foreground"
            title={`In Assets as ${slots.join(", ")}`}
            data-testid="node-slots"
          >
            <Package className="size-3.5 shrink-0 text-port-art" />
            <span className="min-w-0 truncate">{slots[0]}</span>
            {slots.length > 1 && <span className="shrink-0 text-muted-foreground">+{slots.length - 1}</span>}
          </span>
        )}
        {attached && (
          <span className="absolute top-2 right-2 z-10 inline-flex h-5 items-center gap-[5px] bg-primary px-1.5 text-[10.5px] font-semibold text-primary-foreground">
            <CornerDownRight className="size-3.5" />
            In prompt
          </span>
        )}
        {selected && CORNERS.map((at) => <span key={at} className={cn("pointer-events-none absolute z-10 size-[7px] border border-foreground bg-background", at)} />)}
      </div>
    </div>
  );
}
