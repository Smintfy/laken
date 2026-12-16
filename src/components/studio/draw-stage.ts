import type { PaintStep } from "@/lib/engine/runtime/protocol";
import { rgbaBytes } from "../../lib/studio/replay.ts";
import type { Pic } from "../../lib/studio/replay.ts";
import type { Geometry } from "./viewport";

export type StageScene = {
  pic: Pic | null;
  geo: Geometry | null;
  dpr: number;
  grid: boolean;
  /** The step whose pixels to tint, or null. */
  change: PaintStep | null;
  ink: StageInk;
};

export const GRID_MIN_ZOOM = 6;

/** A theme's --checker-a, --checker-b, --primary and --border, as the 2D canvas cannot read CSS variables, and the shadow under the art. */
export type StageInk = {
  checkerA: string;
  checkerB: string;
  /** #rrggbb: its bytes tint the changed pixels. */
  primary: string;
  border: string;
  shadow: string;
};

export const STAGE_INK = {
  light: { checkerA: "#f3f3f3", checkerB: "#e8e8e8", primary: "#171717", border: "rgb(0 0 0 / 9%)", shadow: "rgb(0 0 0 / 14%)" },
  dark: { checkerA: "#1a1a1a", checkerB: "#151515", primary: "#fafafa", border: "rgb(255 255 255 / 8%)", shadow: "rgb(0 0 0 / 50%)" },
} satisfies Record<"light" | "dark", StageInk>;

const TINT_ALPHA = 110;
/** Mid grey shows over dark pixels and light ones alike. */
const GRID_MINOR = "rgb(128 128 128 / 0.28)";
const GRID_MAJOR = "rgb(128 128 128 / 0.6)";
/** The art lifted off the stage. */
const SHADOW = { blur: 60, y: 24 };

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

function changeMask(step: PaintStep, changes: Uint32Array, primary: string) {
  const n = Number.parseInt(primary.slice(1), 16);
  const tint = [n >> 16, (n >> 8) & 255, n & 255, TINT_ALPHA];
  const mask = new ImageData(step.w, step.h);
  let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
  for (let j = 0; j < changes.length; j += 2) {
    const i = changes[j];
    const x = i % step.w, y = Math.floor(i / step.w);
    mask.data.set(tint, i * 4);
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
export function drawStage(canvas: HTMLCanvasElement, { pic, geo, dpr, grid, change, ink }: StageScene) {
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

  ctx.save();
  ctx.shadowColor = ink.shadow;
  ctx.shadowBlur = SHADOW.blur * dpr;
  ctx.shadowOffsetY = SHADOW.y * dpr;
  ctx.fillStyle = ink.checkerA;
  ctx.fillRect(ox, oy, w, h);
  ctx.restore();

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

  if (change?.changes?.length && change.w === pic.w && change.h === pic.h) {
    const { canvas: mask, box } = changeMask(change, change.changes, ink.primary);
    ctx.drawImage(mask, ox, oy, w, h);
    const inset = 1.5 * dpr;
    ctx.lineWidth = 1.5 * dpr;
    ctx.strokeStyle = ink.primary;
    ctx.strokeRect(ox + box.x * z - inset, oy + box.y * z - inset, box.w * z + 2 * inset, box.h * z + 2 * inset);
  }

  ctx.lineWidth = dpr;
  ctx.strokeStyle = ink.border;
  ctx.strokeRect(ox - dpr / 2, oy - dpr / 2, w + dpr, h + dpr);
}
