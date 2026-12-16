// What the studio knows about a build. Everything here is plain data that survives
// postMessage, so the same types describe the worker boundary and the UI's state.
import type { AssetKind } from "../core/model.ts";
import type { OutputFile } from "./outputs.ts";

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

/** An asset as the engine reports it. It knows nothing of earlier builds. */
export interface EngineAsset {
  name: string;
  kind: AssetKind;
  /** Named with a leading "_": usable by other assets, not exported. */
  part: boolean;
  loc?: string;
  /** Short hash of the asset's own definition, so an edit to it can be told from a change to what it uses. */
  print: string;
  result: AssetResult;
}

/** An asset as the studio shows it: compared with the build before. */
export interface AssetInfo extends Omit<EngineAsset, "print"> {
  /** Its image differs from the previous build. */
  changed: boolean;
  /** Its own definition changed, not just something it uses. */
  edited: boolean;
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
  logs: Array<string>;
}

type BuildOf<A> =
  | (BuildBase & { status: "failed"; error: ErrInfo })
  | (BuildBase & { status: "loaded"; assets: Array<A>; groups: Array<{ name: string; members: Array<string> }>; sheets: Array<SheetInfo> });

/** One build of an art file, as the engine returns it. A file that does not load has no assets at all. */
export type EngineBuild = BuildOf<EngineAsset>;

/** One build of the art file, as the studio shows it. */
export type BuildState = BuildOf<AssetInfo>;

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
  layers: Array<string>;
  image: Uint32Array;
  /** One loop of frames; empty for a still asset, and when only the image was asked for. */
  anim: Array<{ ms: number; image: Uint32Array }>;
  /** Painting steps; empty when only the image was asked for. */
  steps: Array<PaintStep>;
}

export interface PreviewOptions {
  /** Number the art pixels along the top and left. */
  rulers?: boolean;
  /** Show only this part of the asset, zoomed in further than a whole asset would be. */
  region?: Rect;
  /** For an anim: show only this frame (0-based), instead of a strip of frames. */
  frame?: number;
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
  /** The part shown, when a region was asked for: clipped to the asset, in whole art pixels. */
  region?: Rect;
  /** The one frame shown, when a frame was asked for. */
  frame?: number;
  png: Uint8Array;
}

/** A rectangle in art pixels: [x, y, w, h]. */
export type Rect = [x: number, y: number, w: number, h: number];

/** What an art file defines, read without building anything: each asset and sheet by name, in definition order. */
export interface Definition {
  name: string;
  kind: AssetKind | "sheet";
  /** Named with a leading "_": usable by other assets, not exported. */
  part: boolean;
  loc?: string;
}

export interface ExportFile {
  filename: string;
  mime: "image/png" | "image/gif" | "application/zip";
  bytes: Uint8Array;
}

/** The files a game loads, each at its path in the game's folder, and what building them came to. */
export interface GameFiles {
  files: Array<OutputFile>;
  lines: Array<string>;
  errors: Array<ErrInfo>;
}

/**
 * The engine as the studio uses it: a function of source text. Every call names the source it is
 * about, so an answer never depends on what was built before. The worker runs it; EngineClient is
 * its async mirror.
 */
export interface EngineApi {
  /** Load and build `source`. Never throws: a file that does not load is a failed state. */
  build(source: string): EngineBuild;
  /** What `source` defines, without building it: cheap enough to ask of every node on a board. Throws when the file does not load. */
  definitions(source: string): Array<Definition>;
  /**
   * One asset of `source`. `full` adds its animation frames and painting steps, which can run to
   * megabytes; without it only the image is sent (thumbnails).
   */
  asset(source: string, name: string, full: boolean): AssetPayload | null;
  /** Palette-key dump with x/y rulers. An anim prints every frame unless `frame` picks one. */
  ascii(source: string, name: string, frame?: number, region?: Rect): string;
  /**
   * Upscaled preview with a pixel grid and a checkerboard behind transparency, sized for a
   * vision model: no side longer than 2000 screen pixels. `rulers` numbers its art pixels along
   * the top and left.
   */
  preview(source: string, name: string, options?: PreviewOptions): PreviewImage;
  exportAsset(source: string, name: string, format: "png" | "gif", scale: number): ExportFile;
  /** Every output file of `source`, zipped: sprites, scenes, anims, sheets + JSON. */
  exportAll(source: string): { file: ExportFile; lines: Array<string>; errors: Array<ErrInfo> };
  /**
   * The files a game loads, flat and without GIFs: of every asset and sheet, or only of those
   * `only` names. `rename` writes an asset or sheet under another name, as a slot of the Assets panel does.
   */
  exportFiles(source: string, only?: Array<string>, rename?: ReadonlyMap<string, string>): GameFiles;
}

export type EngineMethod = keyof EngineApi;

export interface EngineCall<M extends EngineMethod = EngineMethod> {
  id: number;
  method: M;
  args: Parameters<EngineApi[M]>;
}

export type EngineReply<M extends EngineMethod = EngineMethod> =
  | { id: number; ok: true; value: ReturnType<EngineApi[M]> }
  | { id: number; ok: false; error: ErrInfo };
