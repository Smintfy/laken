import type { PaintStep } from "@/lib/engine/runtime/protocol";
import { rgbaBytes } from "@/lib/studio/replay";
import type { Pic } from "@/lib/studio/replay";
import type { Geometry } from "./viewport";

export type StageScene = {
  pic: Pic | null;
  geo: Geometry | null;
  dpr: number;
  grid: boolean;
  /** The step whose pixels to tint, or null. */
  change: PaintStep | null;
};

export const GRID_MIN_ZOOM = 6;

const CHECK_LIGHT = "#ffffff";
const CHECK_DARK = "#f1f1f3";
/** The theme's --primary and --border, as the 2D canvas cannot read CSS variables. */
const PRIMARY = [23, 23, 23] as const;
const BORDER = "rgb(229 229 229)";
const TINT_ALPHA = 120;

let checkerTile: OffscreenCanvas | undefined;
let gridLayer: OffscreenCanvas | undefined;

function context2d(canvas: OffscreenCanvas): OffscreenCanvasRenderingContext2D {
  const ctx = canvas.getContext("2d");
  if (!ctx) { throw new Error("this browser has no 2D canvas context"); }
  return ctx;
}

function checker(): OffscreenCanvas {
  if (checkerTile) { return checkerTile; }
  checkerTile = new OffscreenCanvas(2, 2);
  const ctx = context2d(checkerTile);
  ctx.fillStyle = CHECK_LIGHT;
  ctx.fillRect(0, 0, 2, 2);
  ctx.fillStyle = CHECK_DARK;
  ctx.fillRect(0, 0, 1, 1);
  ctx.fillRect(1, 1, 1, 1);
  return checkerTile;
}

export function bitmap(pic: Pic): OffscreenCanvas {
  const canvas = new OffscreenCanvas(pic.w, pic.h);
  context2d(canvas).putImageData(new ImageData(rgbaBytes(pic), pic.w, pic.h), 0, 0);
  return canvas;
}

function changeMask(step: PaintStep, changes: Uint32Array) {
  const mask = new ImageData(step.w, step.h);
  let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
  for (let j = 0; j < changes.length; j += 2) {
    const i = changes[j];
    const x = i % step.w, y = Math.floor(i / step.w);
    mask.data.set([PRIMARY[0], PRIMARY[1], PRIMARY[2], TINT_ALPHA], i * 4);
    x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
  }
  const canvas = new OffscreenCanvas(step.w, step.h);
  context2d(canvas).putImageData(mask, 0, 0);
  return { canvas, box: { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 } };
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
  ctx.strokeStyle = "rgb(0 0 0 / 0.09)";
  ctx.stroke();
  gridPath(ctx, pic, z, ox, oy, true);
  ctx.strokeStyle = "rgb(0 0 0 / 0.28)";
  ctx.stroke();
  ctx.globalCompositeOperation = "destination-in";
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(art, ox, oy, pic.w * z, pic.h * z);
  return gridLayer;
}

/** Paints the whole stage: the 1x image is scaled up whole, never pixel by pixel. */
export function drawStage(canvas: HTMLCanvasElement, { pic, geo, dpr, grid, change }: StageScene) {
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

  ctx.fillStyle = CHECK_LIGHT;
  ctx.fillRect(ox, oy, w, h);

  ctx.imageSmoothingEnabled = false;
  const pattern = ctx.createPattern(checker(), "repeat");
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

  if (change?.changes?.length && change.w === pic.w && change.h === pic.h) {
    const { canvas: mask, box } = changeMask(change, change.changes);
    ctx.drawImage(mask, ox, oy, w, h);
    const inset = 1.5 * dpr;
    ctx.lineWidth = 1.5 * dpr;
    ctx.strokeStyle = `rgb(${PRIMARY.join(" ")})`;
    ctx.strokeRect(ox + box.x * z - inset, oy + box.y * z - inset, box.w * z + 2 * inset, box.h * z + 2 * inset);
  }

  ctx.lineWidth = dpr;
  ctx.strokeStyle = BORDER;
  ctx.strokeRect(ox - dpr / 2, oy - dpr / 2, w + dpr, h + dpr);
}
