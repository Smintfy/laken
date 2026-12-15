import { NODE_SIZE } from "../../lib/board/doc.ts";
import type { Position, Viewport } from "../../lib/board/doc.ts";

/** Room kept around nodes brought into sight, in board units. */
const MARGIN = 32;

/**
 * The part of the board on screen: `width` across, and `clear` down from the top before what covers
 * the board. `above` is room kept on screen over the nodes, in pixels at any zoom, for the toolbar
 * over a selection.
 */
export type Screen = { width: number; clear: number; above: number };

/**
 * The viewport that brings the nodes at `at` into sight with the least move from `viewport`. Null
 * when they are all on screen already. Otherwise it zooms out only as far as it takes to fit them
 * all, and pans only until they are in, so the nodes around them stay where they were.
 */
export function revealViewport(viewport: Viewport, at: ReadonlyArray<Position>, { width, clear, above }: Screen): Viewport | null {
  if (at.length === 0) { return null; }
  const left = Math.min(...at.map((p) => p.x)), top = Math.min(...at.map((p) => p.y));
  const right = Math.max(...at.map((p) => p.x)) + NODE_SIZE.width, bottom = Math.max(...at.map((p) => p.y)) + NODE_SIZE.height;
  const { x, y, zoom } = viewport;
  if (left * zoom + x >= 0 && top * zoom + y >= above && right * zoom + x <= width && bottom * zoom + y <= clear) { return null; }
  const fit = Math.min(zoom, width / (right - left + 2 * MARGIN), (clear - above) / (bottom - top + 2 * MARGIN));
  /**
   * The offset along one axis: zoomed about the middle of the screen, then, if `low` to `high` is
   * not all between `start` and `size`, moved just far enough to take it in.
   */
  const along = (offset: number, low: number, high: number, start: number, size: number) => {
    const zoomed = size / 2 - ((size / 2 - offset) * fit) / zoom;
    if (low * fit + zoomed >= start && high * fit + zoomed <= size) { return zoomed; }
    return Math.min(Math.max(zoomed, start + (MARGIN - low) * fit), size - (high + MARGIN) * fit);
  };
  return { x: along(x, left, right, 0, width), y: along(y, top, bottom, above, clear), zoom: fit };
}
