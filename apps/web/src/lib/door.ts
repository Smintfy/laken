/** A box in CSS pixels. */
export type Box = { left: number; top: number; width: number; height: number };
export type Point = [x: number, y: number];
type Span = readonly [first: number, last: number];

/** The cottage door in the village scene, in art pixels. */
export const DOOR = {
  left: 41,
  top: 40,
  width: 10,
  height: 16,
  /**
   * How much of the door's frame the strip takes around the opening. A board drawn at a fraction of its
   * size places the strip a part of a pixel off the scene, and the rim keeps that seam between pixels of one colour.
   */
  rim: 1,
  /** First and last column of the opening on each of its 16 rows: an arch over fourteen full rows. */
  rows: [[2, 6], [1, 8], ...Array.from({ length: 14 }, (): Span => [0, 9])] as ReadonlyArray<Span>,
  /** The scene columns the leaf shows in each frame, from the hinge on the left: closed, then swinging in. */
  leaf: [[0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [0, 1, 2, 3, 4, 5, 7, 8], [1, 2, 4, 5, 7, 8], [1, 2, 4, 8], [2, 8]] as ReadonlyArray<ReadonlyArray<number>>,
};

/** The share of the pinned scroll that passes before the zoom starts, so the visitor can read the whole board first. */
const HOLD = 0.2;
/** How far into the zoom the door opens each further step. */
const OPENS = [0.3, 0.36, 0.42, 0.48];

/** The rows that are open in `frame`, each from its first open column to the column just past its last. */
function holeOf(frame: number): Array<{ y: number; first: number; end: number }> {
  const leaf = DOOR.leaf[frame].length;
  return DOOR.rows.flatMap(([first, last], y) => (Math.max(first, leaf) <= last ? [{ y, first: Math.max(first, leaf), end: last + 1 }] : []));
}

/** The open doorway's body: the rows where the hole of the last frame is widest. */
const BODY = (() => {
  const hole = holeOf(DOOR.leaf.length - 1);
  const width = Math.max(...hole.map(({ first, end }) => end - first));
  const widest = hole.filter(({ first, end }) => end - first === width);
  return { left: widest[0].first, top: widest[0].y, width, height: widest.length };
})();

/** Drops repeated points and the points in the middle of a straight edge. */
function corners(points: Array<Point>): Array<Point> {
  const unique = points.filter(([x, y], i) => {
    const [px, py] = points[(i + points.length - 1) % points.length];
    return x !== px || y !== py;
  });
  return unique.filter(([x, y], i) => {
    const [px, py] = unique[(i + unique.length - 1) % unique.length];
    const [nx, ny] = unique[(i + 1) % unique.length];
    return !(px === x && x === nx) && !(py === y && y === ny);
  });
}

/**
 * The hole in `frame` as one outline, in art pixels from the opening's top-left. One polygon rather than
 * a rectangle per row, which would leave hairline seams once the page is scaled.
 */
export function doorway(frame: number): Array<Point> {
  const rows = holeOf(frame);
  return corners([
    ...rows.flatMap(({ y, first }): Array<Point> => [[first, y], [first, y + 1]]),
    ...rows.toReversed().flatMap(({ y, end }): Array<Point> => [[end, y + 1], [end, y]]),
  ]);
}

/**
 * The zoom that ends with the open doorway's body just covering `view`. `door` is the opening as the
 * page lays it out at rest. The zoom is a scale about one fixed point, so it reads as a steady approach.
 */
export function zoomFor(door: Box, view: Box): { origin: Point; scale: number } {
  const across = door.width / DOOR.width;
  const down = door.height / DOOR.height;
  const width = BODY.width * across;
  const height = BODY.height * down;
  const scale = Math.max(view.width / width, view.height / height) * 1.04;
  const centre: Point = [door.left + BODY.left * across + width / 2, door.top + BODY.top * down + height / 2];
  const target: Point = [view.left + view.width / 2, view.top + view.height / 2];
  return { origin: [centre[0] + (centre[0] - target[0]) / (scale - 1), centre[1] + (centre[1] - target[1]) / (scale - 1)], scale };
}

/** The pose at `progress`, 0 to 1 over the pinned scroll. Once `through`, the doorway covers the view. */
export function doorAt(progress: number, endScale: number): { scale: number; frame: number; through: boolean } {
  const zoom = Math.max(0, (progress - HOLD) / (1 - HOLD));
  return { scale: endScale ** zoom, frame: OPENS.filter((at) => zoom >= at).length, through: progress >= 1 };
}
