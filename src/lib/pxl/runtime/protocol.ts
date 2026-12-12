// What the studio knows about a build. Everything here is plain data that survives
// postMessage, so the same types describe the worker boundary and the UI's state.
import type { AssetKind } from "../core/model.ts";

export type { AssetKind };

export interface ErrInfo {
  /** Full message, already prefixed with file:line:col and the asset/layer/op path. */
  message: string;
  loc?: string;
}

export type AssetResult =
  | {
      ok: true;
      w: number;
      h: number;
      /** Changes whenever any pixel of any frame does. */
      hash: string;
      /** Painting steps recorded for the replay. */
      steps: number;
      /** Animation frames in one loop; 0 for a still asset. */
      frames: number;
      loopMs: number;
    }
  | { ok: false; error: ErrInfo };

export interface AssetInfo {
  name: string;
  kind: AssetKind;
  /** Named with a leading "_": usable by other assets, not exported. */
  part: boolean;
  loc?: string;
  /** Its image differs from the previous build. */
  changed: boolean;
  /** Its own definition changed, not just something it uses. */
  edited: boolean;
  result: AssetResult;
}

export interface SheetInfo {
  name: string;
  loc?: string;
  result: { ok: true; w: number; h: number; frames: number } | { ok: false; error: ErrInfo };
}

interface BuildBase {
  /** Wall time of the build in ms. */
  ms: number;
  /** console output from the art file, oldest first. */
  logs: string[];
}

/** One build of the art file. A file that does not load has no assets at all. */
export type BuildState =
  | (BuildBase & { status: "failed"; error: ErrInfo })
  | (BuildBase & { status: "loaded"; assets: AssetInfo[]; groups: { name: string; members: string[] }[]; sheets: SheetInfo[] });

/**
 * One painting step: either a whole image (first step, or the size changed) or the pixels that
 * changed since the previous step as a flat [index, color, index, color, ...] list.
 */
export interface PaintStep {
  label: string;
  loc?: string;
  w: number;
  h: number;
  full?: Uint32Array;
  changes?: Uint32Array;
}

/** Pixels are packed 0xRRGGBBAA, row by row. */
export interface AssetPayload {
  name: string;
  kind: AssetKind;
  w: number;
  h: number;
  loc?: string;
  /** Palette key -> "#rrggbb" for the palette this asset was defined under. */
  palette: Record<string, string>;
  layers: string[];
  image: Uint32Array;
  /** One loop of frames; empty for a still asset, and when only the image was asked for. */
  anim: { ms: number; image: Uint32Array }[];
  /** Painting steps; empty when only the image was asked for. */
  steps: PaintStep[];
}

export interface PreviewImage {
  name: string;
  /** Size of the asset itself, in art pixels. */
  w: number;
  h: number;
  /** How many screen pixels each art pixel covers in `png`. */
  scale: number;
  /** Frames shown side by side. More than 1 only for an anim, sampled evenly when it has many. */
  frames: number;
  /** Frames in one loop of the asset; 1 when it is still. */
  totalFrames: number;
  png: Uint8Array;
}

/** A rectangle in art pixels: [x, y, w, h]. */
export type Rect = [x: number, y: number, w: number, h: number];

export interface ExportFile {
  filename: string;
  mime: "image/png" | "image/gif" | "application/zip";
  bytes: Uint8Array;
}

/** The engine as the studio uses it. The worker runs it; PxlClient is its async mirror. */
export interface PxlApi {
  /** Load and build `source`. Never throws: a file that does not load is a failed state. */
  build(source: string): BuildState;
  /**
   * One asset from the last build. `full` adds its animation frames and painting steps, which
   * can run to megabytes; without it only the image is sent (thumbnails).
   */
  asset(name: string, full: boolean): AssetPayload | null;
  /** Palette-key dump with x/y rulers. An anim prints every frame unless `frame` picks one. */
  ascii(name: string, frame?: number, region?: Rect): string;
  /**
   * Upscaled preview with a pixel grid and a checkerboard behind transparency, sized for a
   * vision model: no side longer than 2000 screen pixels.
   */
  preview(name: string): PreviewImage;
  exportAsset(name: string, format: "png" | "gif", scale: number): ExportFile;
  /** Every output file of the last build, zipped: sprites, scenes, anims, sheets + JSON. */
  exportAll(): { file: ExportFile; lines: string[]; errors: ErrInfo[] };
}

export type PxlMethod = keyof PxlApi;

export interface PxlCall<M extends PxlMethod = PxlMethod> {
  id: number;
  method: M;
  args: Parameters<PxlApi[M]>;
}

export type PxlReply<M extends PxlMethod = PxlMethod> =
  | { id: number; ok: true; value: ReturnType<PxlApi[M]> }
  | { id: number; ok: false; error: ErrInfo };
