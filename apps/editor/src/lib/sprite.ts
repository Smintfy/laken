export const SIZE = 32;

export type Pixels = ReadonlyArray<string | null>;
export type Point = readonly [x: number, y: number];
export type StoredSprite = { title: string; pixels: Pixels };

export const PALETTE = [
  "#000000", "#1f1f24", "#3d3d45", "#5e5e6b", "#8b8b99", "#b8b8c4", "#e0e0e6", "#ffffff",
  "#3b1f2b", "#7a2e3b", "#c2413b", "#ef7d57", "#f7b267", "#ffe08a", "#fff4c2", "#a35d3a",
  "#1e3b2f", "#2f6b3a", "#4fa34a", "#9bd65b", "#d8f28d", "#155e63", "#2a9d8f", "#7fdbca",
  "#1b1f4a", "#2b3a8c", "#3f6fd8", "#6fb1ff", "#b5e0ff", "#4b2a6b", "#8a4fbf", "#e48bd1",
] as const;

const HEX_COLOR = /^#[0-9a-f]{6}$/;

export function emptyPixels(): Pixels {
  return Array<string | null>(SIZE * SIZE).fill(null);
}

export function isBlank(pixels: Pixels): boolean {
  return pixels.every((cell) => cell === null);
}

export function inBounds([x, y]: Point): boolean {
  return x >= 0 && x < SIZE && y >= 0 && y < SIZE;
}

export function pixelAt(pixels: Pixels, point: Point): string | null {
  return inBounds(point) ? pixels[point[1] * SIZE + point[0]] : null;
}

export function paint(
  pixels: Pixels,
  points: ReadonlyArray<Point>,
  color: string | null,
): Pixels {
  let next: Array<string | null> | null = null;
  for (const point of points) {
    if (!inBounds(point)) { continue; }
    const index = point[1] * SIZE + point[0];
    if ((next ?? pixels)[index] === color) { continue; }
    next ??= [...pixels];
    next[index] = color;
  }
  return next ?? pixels;
}

export function line(x0: number, y0: number, x1: number, y1: number): Array<Point> {
  const dx = Math.abs(x1 - x0);
  const dy = -Math.abs(y1 - y0);
  const stepX = x0 < x1 ? 1 : -1;
  const stepY = y0 < y1 ? 1 : -1;
  const points: Array<Point> = [];
  let x = x0;
  let y = y0;
  let error = dx + dy;
  for (;;) {
    points.push([x, y]);
    if (x === x1 && y === y1) { return points; }
    const doubled = 2 * error;
    if (doubled >= dy) {
      error += dy;
      x += stepX;
    }
    if (doubled <= dx) {
      error += dx;
      y += stepY;
    }
  }
}

export function parseHex(input: string): string | null {
  const match = /^#?([0-9a-f]{6})$/i.exec(input.trim());
  return match ? `#${match[1].toLowerCase()}` : null;
}

function isCell(value: unknown): value is string | null {
  return value === null || (typeof value === "string" && HEX_COLOR.test(value));
}

export function parseStoredSprite(value: unknown): StoredSprite | null {
  if (typeof value !== "object" || value === null) { return null; }
  if (!("title" in value) || typeof value.title !== "string") { return null; }
  if (!("pixels" in value) || !Array.isArray(value.pixels)) { return null; }
  const cells: Array<unknown> = value.pixels;
  if (cells.length !== SIZE * SIZE || !cells.every(isCell)) { return null; }
  return { title: value.title, pixels: cells };
}

export function toImageData(pixels: Pixels): ImageData {
  const image = new ImageData(SIZE, SIZE);
  pixels.forEach((color, index) => {
    if (color === null) { return; }
    const rgb = Number.parseInt(color.slice(1), 16);
    image.data.set([rgb >> 16, (rgb >> 8) & 0xff, rgb & 0xff, 0xff], index * 4);
  });
  return image;
}

export async function exportPng(pixels: Pixels, scale: number): Promise<Blob> {
  const canvas = new OffscreenCanvas(SIZE * scale, SIZE * scale);
  const context = canvas.getContext("2d");
  if (context === null) { throw new Error("2D canvas is unavailable"); }
  pixels.forEach((color, index) => {
    if (color === null) { return; }
    context.fillStyle = color;
    context.fillRect((index % SIZE) * scale, Math.floor(index / SIZE) * scale, scale, scale);
  });
  return canvas.convertToBlob({ type: "image/png" });
}

export function exportFileName(title: string): string {
  const slug = title
    .normalize("NFKD")
    .replaceAll(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "-")
    .replaceAll(/^-+|-+$/g, "");
  return `${slug || "sprite"}.png`;
}
