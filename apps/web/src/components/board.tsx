import Image from "next/image";
import type { CSSProperties, ReactNode } from "react";

import { cn } from "@laken/ui/lib/utils";
import { STRIP_WIDTH } from "./strip-width";

type Tint = "art" | "style";

const WIRE: Record<Tint, string> = { art: "stroke-wire-art", style: "stroke-wire-style" };
const PORT: Record<Tint, string> = { art: "bg-wire-art", style: "bg-wire-style" };

/** A piece of board drawn at a fixed 664px wide, in a box the strip player fits it to. */
export function Strip({ height, label, children }: { height: number; label?: string; children: ReactNode }) {
  return (
    <div data-fit className="[@media(scripting:none)]:overflow-x-auto">
      <div role={label === undefined ? undefined : "group"} aria-label={label} className="relative" style={{ width: STRIP_WIDTH, height }}>
        {children}
      </div>
    </div>
  );
}

/** Wires drawn as the board draws them: a 4px ink line under a 2px coloured one. */
export function Wires({ height, tint, paths }: { height: number; tint: Tint; paths: ReadonlyArray<string> }) {
  return (
    <svg className="absolute top-0 left-0 overflow-visible fill-none" width={STRIP_WIDTH} height={height} shapeRendering="crispEdges" aria-hidden>
      <g className="stroke-ink stroke-4">
        {paths.map((d) => <path key={d} d={d} />)}
      </g>
      <g className={cn("stroke-2", WIRE[tint])}>
        {paths.map((d) => <path key={d} d={d} />)}
      </g>
    </svg>
  );
}

type Place = { left?: number; right?: number; top?: number; bottom?: number };

export function Port({ tint = "art", ...at }: Place & { tint?: Tint }) {
  return <b className={cn("absolute size-2.5 ring-1 ring-ink", PORT[tint])} style={at} />;
}

/** A node: a window with a title bar, as the board's node frame draws it. */
export function Node({ title, left, top, width, selected = false, text = false, children, ports }: {
  title: string;
  left: number;
  top: number;
  width: number;
  selected?: boolean;
  text?: boolean;
  children: ReactNode;
  ports?: ReactNode;
}) {
  return (
    <div
      className={cn("absolute bg-card text-card-foreground shadow-island", selected && "outline-2 outline-offset-2 outline-select-ring")}
      style={{ left, top, width }}
    >
      <div className={cn("h-6 truncate border-b border-ink bg-bar px-2 leading-[23px]", selected && "bg-primary text-primary-foreground")}>{title}</div>
      <div className={cn("p-2", text && "leading-5")}>{children}</div>
      {ports}
    </div>
  );
}

/** The checkerboard behind art. */
export function Checker({ height, className, style, children }: { height: number; className?: string; style?: CSSProperties; children: ReactNode }) {
  return (
    <div className={cn("flex items-center justify-center bg-checker inset-ring inset-ring-ink", className)} style={{ height, ...style }}>
      {children}
    </div>
  );
}

/** One exported PNG, drawn at a whole multiple of its size. */
export function Px({ name, width, height, alt, eager = false }: { name: string; width: number; height: number; alt: string; eager?: boolean }) {
  return <Image className="block [image-rendering:pixelated]" src={`/art/${name}.png`} width={width} height={height} alt={alt} loading={eager ? "eager" : "lazy"} />;
}

/** An exported animation strip, shown one frame at a time. */
export function Anim({ name, w, h, frames, scale, alt }: { name: string; w: number; h: number; frames: number; scale: number; alt: string }) {
  const size = { "--w": w, "--h": h, "--n": frames, "--s": scale, backgroundImage: `url(/art/${name}.png)` } as CSSProperties;
  return <span role="img" aria-label={alt} data-anim={name} className="anim" style={size} />;
}

/** The numbered frames under an animation. The strip player marks the frame on show. */
export function Cells({ name, frames }: { name: string; frames: number }) {
  return (
    <div className="mt-2 flex bg-well inset-ring inset-ring-ink" data-cells={name} aria-hidden>
      {Array.from({ length: frames }, (_, i) => (
        <b
          key={i}
          data-on={i === 0 ? "" : undefined}
          className="h-6 flex-1 text-center leading-6 font-normal shadow-[inset_-1px_0_0_var(--ink)] last:shadow-none data-on:bg-primary data-on:text-primary-foreground data-on:shadow-[inset_0_0_0_1px_var(--ink)]"
        >
          {i + 1}
        </b>
      ))}
    </div>
  );
}
