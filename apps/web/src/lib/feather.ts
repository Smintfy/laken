const BAYER = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
];

/** A point on a fade: the distance from its start in art pixels, and the opacity there. */
export type Stop = readonly [distance: number, opacity: number];

function opacityAt(stops: ReadonlyArray<Stop>, distance: number): number {
  const after = stops.findIndex(([at]) => at >= distance);
  if (after === -1) { return stops.at(-1)?.[1] ?? 1; }
  if (after === 0) { return stops[0][1]; }
  const [from, low] = stops[after - 1];
  const [to, high] = stops[after];
  return low + (high - low) * (distance - from) / (to - from);
}

const mask = (width: number, height: number, body: string) =>
  `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" shape-rendering="crispEdges">${body}</svg>`)}")`;

/**
 * The cells of a fade toward a side that are opaque, as the rows of one tile: `cells[y][x]`. The tile
 * is four cells tall and as wide as the fade. A cell is opaque or clear and nothing between, so the
 * fade is an ordered dither that reads as pixel art.
 */
export function featherCells(toward: "right" | "left", stops: ReadonlyArray<Stop>): Array<Array<boolean>> {
  const length = stops.at(-1)?.[0] ?? 0;
  return BAYER.map((row) => Array.from({ length }, (_cell, x) => opacityAt(stops, (toward === "right" ? x : length - 1 - x) + 0.5) > (row[x % 4] + 0.5) / 16));
}

/**
 * A CSS mask image that fades in toward a side as a dither, one art pixel to one unit. It is one
 * tile, which the mask repeats down the side. Art that scrolls under it shows through the same holes.
 */
export function feather(toward: "right" | "left", stops: ReadonlyArray<Stop>): string {
  const runs: Array<string> = [];
  featherCells(toward, stops).forEach((row, y) => {
    let start = -1;
    for (let x = 0; x <= row.length; x += 1) {
      if (x < row.length && row[x]) {
        if (start === -1) { start = x; }
        continue;
      }
      if (start === -1) { continue; }
      runs.push(`M${start} ${y}h${x - start}v1h-${x - start}z`);
      start = -1;
    }
  });
  return mask(stops.at(-1)?.[0] ?? 0, 4, `<path d="${runs.join("")}"/>`);
}

/** The cells of a four-by-four tile that are opaque at `level` of sixteen, as rows: `cells[y][x]`. Each level keeps the cells of the level below. */
export function ditherCells(level: number): Array<Array<boolean>> {
  return BAYER.map((row) => row.map((rank) => rank < level));
}

/** A CSS mask image of one four-by-four tile with `level` of its sixteen cells opaque, one cell to one unit. 0 is clear and 16 is solid. */
export function dither(level: number): string {
  const cells = ditherCells(level).flatMap((row, y) => row.flatMap((opaque, x) => (opaque ? [`M${x} ${y}h1v1h-1z`] : [])));
  return mask(4, 4, `<path d="${cells.join("")}"/>`);
}

/** The opacity of each band of a fade toward the bottom, in whole steps of one in `levels`. */
export function featherBands(stops: ReadonlyArray<Stop>, size: number, levels: number): Array<number> {
  const length = stops.at(-1)?.[0] ?? 0;
  return Array.from({ length: Math.ceil(length / size) }, (_band, at) => Math.round(opacityAt(stops, (at + 0.5) * size) * levels) / levels);
}

/**
 * A CSS mask image that fades in toward the bottom in flat bands, `size` art pixels tall. A band has
 * one opacity from side to side, so art that scrolls sideways under it never blinks, which a thin
 * line under a dither does.
 */
export function featherDown(stops: ReadonlyArray<Stop>, size = 4, levels = 8): string {
  const bands = featherBands(stops, size, levels);
  const rows = bands.map((opacity, at) => (opacity === 0 ? "" : `<rect y="${at * size}" width="1" height="${size}" fill-opacity="${opacity}"/>`));
  return mask(1, bands.length * size, rows.join(""));
}
