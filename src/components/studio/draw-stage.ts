import { rgbaBytes } from "../../lib/studio/pixels.ts";
import type { Pic } from "../../lib/studio/pixels.ts";
import type { Geometry } from "./viewport";

export type StageScene = {
  pic: Pic | null;
  geo: Geometry | null;
  dpr: number;
  grid: boolean;
  ink: StageInk;
};

export const GRID_MIN_ZOOM = 6;

/** A theme's --checker-a, --checker-b, --ink and --hard-shadow, as the 2D canvas cannot read CSS variables. */
export type StageInk = {
  checkerA: string;
  checkerB: string;
  ink: string;
  hardShadow: string;
};

export const STAGE_INK = {
  light: { checkerA: "#b9b9b9", checkerB: "#a8a8a8", ink: "#141414", hardShadow: "rgb(0 0 0 / 50%)" },
  dark: { checkerA: "#292929", checkerB: "#232323", ink: "#0c0c0c", hardShadow: "rgb(0 0 0 / 60%)" },
} satisfies Record<"light" | "dark", StageInk>;

/** Mid grey shows over dark pixels and light ones alike. */
const GRID_MINOR = "rgb(128 128 128 / 0.28)";
const GRID_MAJOR = "rgb(128 128 128 / 0.6)";
/** How far the hard shadow under the art falls, right and down, in CSS pixels. */
const SHADOW_OFFSET = 4;

let checkerTile: { ink: StageInk; tile: OffscreenCanvas } | undefined;
let gridLayer: OffscreenCanvas | undefined;

function context2d(canvas: OffscreenCanvas): OffscreenCanvasRenderingContext2D {
  const ctx = canvas.getContext("2d");
  if (!ctx) { throw new Error("this browser has no 2D canvas context"); }
  return ctx;
}

function checker(ink: StageInk): OffscreenCanvas {
  if (checkerTile?.ink === ink) { return checkerTile.tile; }
  const tile = new OffscreenCanvas(2, 2);
  const ctx = context2d(tile);
  ctx.fillStyle = ink.checkerA;
  ctx.fillRect(0, 0, 2, 2);
  ctx.fillStyle = ink.checkerB;
  ctx.fillRect(0, 0, 1, 1);
  ctx.fillRect(1, 1, 1, 1);
  checkerTile = { ink, tile };
  return tile;
}

export function bitmap(pic: Pic): OffscreenCanvas {
  const canvas = new OffscreenCanvas(pic.w, pic.h);
  context2d(canvas).putImageData(new ImageData(rgbaBytes(pic), pic.w, pic.h), 0, 0);
  return canvas;
}

function gridPath(ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D, pic: Pic, z: number, ox: number, oy: number, major: boolean) {
  ctx.beginPath();
  for (let x = 1; x < pic.w; x++) {
    if ((x % 8 === 0) !== major) { continue; }
    ctx.moveTo(ox + x * z + 0.5, oy);
    ctx.lineTo(ox + x * z + 0.5, oy + pic.h * z);
  }
  for (let y = 1; y < pic.h; y++) {
    if ((y % 8 === 0) !== major) { continue; }
    ctx.moveTo(ox, oy + y * z + 0.5);
    ctx.lineTo(ox + pic.w * z, oy + y * z + 0.5);
  }
}

/** Grid lines kept only over painted pixels: the checkerboard already marks transparent ones. */
function gridOverArt(canvas: HTMLCanvasElement, art: OffscreenCanvas, pic: Pic, z: number, ox: number, oy: number): OffscreenCanvas {
  if (gridLayer?.width !== canvas.width || gridLayer.height !== canvas.height) {
    gridLayer = new OffscreenCanvas(canvas.width, canvas.height);
  }
  const ctx = context2d(gridLayer);
  ctx.globalCompositeOperation = "source-over";
  ctx.clearRect(0, 0, gridLayer.width, gridLayer.height);
  ctx.lineWidth = 1;
  gridPath(ctx, pic, z, ox, oy, false);
  ctx.strokeStyle = GRID_MINOR;
  ctx.stroke();
  gridPath(ctx, pic, z, ox, oy, true);
  ctx.strokeStyle = GRID_MAJOR;
  ctx.stroke();
  ctx.globalCompositeOperation = "destination-in";
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(art, ox, oy, pic.w * z, pic.h * z);
  return gridLayer;
}

/** Paints the whole stage: the 1x image is scaled up whole, never pixel by pixel. */
export function drawStage(canvas: HTMLCanvasElement, { pic, geo, dpr, grid, ink }: StageScene) {
  const ctx = canvas.getContext("2d");
  if (!ctx) { return; }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (!pic || !geo) { return; }

  // Whole numbers already: the geometry snaps zoom and origin to device pixels.
  const z = Math.round(geo.zoom * dpr);
  const ox = Math.round(geo.origin.x * dpr);
  const oy = Math.round(geo.origin.y * dpr);
  const w = pic.w * z;
  const h = pic.h * z;

  // The shadow falls from the outline, which lies one pixel outside the art.
  const shadow = SHADOW_OFFSET * dpr;
  ctx.fillStyle = ink.hardShadow;
  ctx.fillRect(ox - dpr + shadow, oy - dpr + shadow, w + 2 * dpr, h + 2 * dpr);

  ctx.imageSmoothingEnabled = false;
  const pattern = ctx.createPattern(checker(ink), "repeat");
  if (pattern) {
    pattern.setTransform(new DOMMatrix([z, 0, 0, z, ox, oy]));
    ctx.fillStyle = pattern;
    ctx.fillRect(ox, oy, w, h);
  }
  const art = bitmap(pic);
  ctx.drawImage(art, ox, oy, w, h);

  if (grid && geo.level >= GRID_MIN_ZOOM) {
    ctx.drawImage(gridOverArt(canvas, art, pic, z, ox, oy), 0, 0);
  }

  ctx.lineWidth = dpr;
  ctx.strokeStyle = ink.ink;
  ctx.strokeRect(ox - dpr / 2, oy - dpr / 2, w + dpr, h + dpr);
}
