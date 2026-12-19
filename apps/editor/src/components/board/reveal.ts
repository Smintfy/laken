import { NODE_SIZE } from "../../lib/board/doc.ts";
import type { Viewport } from "../../lib/board/doc.ts";
import type { Spot } from "../../lib/board/graph.ts";

const MARGIN = 32;

export type Screen = { width: number; clear: number; above: number };

export function revealViewport(viewport: Viewport, nodes: ReadonlyArray<Spot>, { width, clear, above }: Screen): Viewport | null {
  if (nodes.length === 0) { return null; }
  const left = Math.min(...nodes.map((n) => n.position.x)), top = Math.min(...nodes.map((n) => n.position.y));
  const right = Math.max(...nodes.map((n) => n.position.x + NODE_SIZE[n.kind].width)), bottom = Math.max(...nodes.map((n) => n.position.y + NODE_SIZE[n.kind].height));
  const { x, y, zoom } = viewport;
  if (left * zoom + x >= 0 && top * zoom + y >= above && right * zoom + x <= width && bottom * zoom + y <= clear) { return null; }
  const fit = Math.min(zoom, width / (right - left + 2 * MARGIN), (clear - above) / (bottom - top + 2 * MARGIN));
  const along = (offset: number, low: number, high: number, start: number, size: number) => {
    const zoomed = size / 2 - ((size / 2 - offset) * fit) / zoom;
    if (low * fit + zoomed >= start && high * fit + zoomed <= size) { return zoomed; }
    return Math.min(Math.max(zoomed, start + (MARGIN - low) * fit), size - (high + MARGIN) * fit);
  };
  return { x: along(x, left, right, 0, width), y: along(y, top, bottom, above, clear), zoom: fit };
}
