import { inBounds, SIZE } from "./sprite.ts";
import type { Point } from "./sprite.ts";

export const ZOOM_LEVELS = [1, 2, 3, 4, 6, 8, 12, 16, 20, 24, 32, 48, 64] as const;
const MIN_ZOOM = ZOOM_LEVELS[0];
const MAX_ZOOM = Math.max(...ZOOM_LEVELS);
const FIT_RATIO = 0.6;

export type Zoom = (typeof ZOOM_LEVELS)[number];
export type ZoomDirection = 1 | -1;
export type Vec = { x: number; y: number };
export type Size = { width: number; height: number };

/** `pan` is the sprite's top-left corner in viewport coordinates. */
export type View = { size: Size; zoom: Zoom; pan: Vec };

export type ViewAction =
  | { type: "resize"; size: Size }
  | { type: "zoom"; direction: ZoomDirection; anchor?: Vec }
  | { type: "pan"; delta: Vec }
  | { type: "fit" };

export function canZoom(zoom: Zoom, direction: ZoomDirection): boolean {
  return zoom !== (direction === 1 ? MAX_ZOOM : MIN_ZOOM);
}

/** Rounded so the sprite, hover cell, and dots land on whole CSS pixels. */
export function spriteOrigin(view: View): Vec {
  return { x: Math.round(view.pan.x), y: Math.round(view.pan.y) };
}

export function cellAt(view: View, pointer: Vec): Point {
  const origin = spriteOrigin(view);
  return [
    Math.floor((pointer.x - origin.x) / view.zoom),
    Math.floor((pointer.y - origin.y) / view.zoom),
  ];
}

export function hoveredCell(view: View, pointer: Vec): Point | null {
  const cell = cellAt(view, pointer);
  return inBounds(cell) ? cell : null;
}

function fitView(size: Size): View {
  const limit = FIT_RATIO * Math.min(size.width, size.height);
  const zoom = ZOOM_LEVELS.findLast((level) => SIZE * level <= limit) ?? MIN_ZOOM;
  return {
    size,
    zoom,
    pan: { x: (size.width - SIZE * zoom) / 2, y: (size.height - SIZE * zoom) / 2 },
  };
}

function zoomAbout(view: View, direction: ZoomDirection, anchor: Vec): View {
  const index = ZOOM_LEVELS.indexOf(view.zoom) + direction;
  const zoom = ZOOM_LEVELS[Math.min(Math.max(index, 0), ZOOM_LEVELS.length - 1)];
  if (zoom === view.zoom) { return view; }
  const ratio = zoom / view.zoom;
  return {
    ...view,
    zoom,
    pan: {
      x: anchor.x - (anchor.x - view.pan.x) * ratio,
      y: anchor.y - (anchor.y - view.pan.y) * ratio,
    },
  };
}

function resize(view: View | null, size: Size): View {
  if (view === null) { return fitView(size); }
  if (size.width === view.size.width && size.height === view.size.height) { return view; }
  // Keep the point at the viewport's center fixed, so a centered sprite stays centered
  // when a panel opens or closes.
  return {
    ...view,
    size,
    pan: {
      x: view.pan.x + (size.width - view.size.width) / 2,
      y: view.pan.y + (size.height - view.size.height) / 2,
    },
  };
}

export function viewReducer(view: View | null, action: ViewAction): View | null {
  if (action.type === "resize") { return resize(view, action.size); }
  if (view === null) { return null; }
  switch (action.type) {
    case "zoom":
      return zoomAbout(
        view,
        action.direction,
        action.anchor ?? { x: view.size.width / 2, y: view.size.height / 2 },
      );
    case "pan":
      return {
        ...view,
        pan: { x: view.pan.x + action.delta.x, y: view.pan.y + action.delta.y },
      };
    case "fit":
      return fitView(view.size);
    default: {
      const exhaustive: never = action;
      return exhaustive;
    }
  }
}
