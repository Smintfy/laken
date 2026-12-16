// What the studio knows about a build. Everything here is plain data that survives
// postMessage, so the same types describe the worker boundary and the UI's state.
import type { Box, ColorUse } from "../core/inspect.ts";
import type { Check, Finding } from "../core/validate.ts";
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

/** Frames of an animated asset an edit applies to; every frame when absent. */
type OnAsset = { asset: string; frames?: Array<number> };

/** One pixel edit an outside agent asks for, in look's pixel coordinates. */
export type RetouchOp =
  | (OnAsset & { op: "px"; pixels: Array<[x: number, y: number, color: string]> })
  | (OnAsset & { op: "move"; region: Rect; by: [dx: number, dy: number] })
  | (OnAsset & { op: "copy"; region: Rect; to: [x: number, y: number] })
  | (OnAsset & { op: "flip"; region: Rect; axis: "x" | "y" })
  | { op: "recolor"; from: string; to: string; assets?: Array<string>; frames?: Array<number>; region?: Rect };

/** One frame of an animated asset, as stats lists it. */
export interface FrameStats {
  frame: number;
  ms: number;
  /** Where its opaque pixels are; null when it has none. */
  bbox: Box;
  /** Pixels that differ from the frame before it (for frame 0, the last frame), and the box around them. */
  changed: number;
  changedBox: Box;
}

/** What an asset is made of, counted rather than shown. */
export interface AssetStats {
  name: string;
  kind: AssetKind;
  size: [w: number, h: number];
  layers: Array<string>;
  /** Where the opaque pixels are, over every frame. */
  bbox: Box;
  /** Fully transparent pixels of the first frame. */
  transparent: number;
  /** Pixels neither opaque nor transparent, over every frame. Hard pixel art has none. */
  semi: number;
  /** Every color used, over every frame, most used first. */
  palette: Array<ColorUse>;
  /** Colors left out of `palette` past its limit. */
  morePalette?: number;
  /** For an animated asset: its loop, the durations as runs of [ms, frames], and frames one by one. */
  anim?: { frames: number; loopMs: number; durations: Array<[ms: number, count: number]>; each: Array<FrameStats>; picked?: "asked" | "key frames" };
}

/** One asset to show, from one art file. */
export interface ViewPart {
  source: string;
  name: string;
  /** What the tiles of this part are labelled with, before any frame number; "" for nothing. */
  label: string;
}

export interface ViewOptions {
  /** Frames of each animated asset to show (0-based). Without, every frame that fits, or the key frames of a longer anim. */
  frames?: Array<number>;
  /** strip: one image per asset, frames in a row; grid: frames wrapped in rows; auto: whichever of the two draws them larger; sheet: every asset in one image, a row each. */
  layout: "auto" | "strip" | "grid" | "sheet";
  region?: Rect;
  rulers: boolean;
  /** Show each frame over a faint red ghost of the frame before it. */
  onion: boolean;
}

export interface ViewImage {
  png: Uint8Array;
  scale: number;
  /** What the image shows, as the agent reads it beside it. */
  caption: string;
}

export interface ViewResult {
  images: Array<ViewImage>;
  /** Parts that could not be shown, and why. */
  notes: Array<string>;
}

/** One side of a comparison: an asset of one art file, at one frame or every frame. */
export interface CompareSide {
  source: string;
  name: string;
  frame?: number;
  /** What its tile is labelled with, before any frame number. */
  label: string;
}

export interface ComparePair {
  a: CompareSide;
  b: CompareSide;
}

/** How b differs from a, counted. Images of different sizes are laid over each other from the top left. */
export interface PairDiff {
  a: { size: [w: number, h: number]; frames?: number };
  b: { size: [w: number, h: number]; frames?: number };
  /** Pixels that differ, summed over the frames compared, and the box around all of them. */
  changed: number;
  bbox: Box;
  /** When frames are compared one by one: the frames that differ (those that differ most past the limit), in order. */
  each?: Array<{ frame: number; changed: number; bbox: Box }>;
  moreFrames?: number;
  /** Colors only b uses, counted in b, and colors only a uses, counted in a. */
  added: Array<ColorUse>;
  removed: Array<ColorUse>;
  moreAdded?: number;
  moreRemoved?: number;
  /** Whether the image has a row for this pair, and for frames compared one by one, the frame it shows: the one that differs most. */
  shown?: { frame?: number };
}

export interface CompareResult {
  /** Each pair's difference in the order asked, or why it could not be compared. */
  pairs: Array<PairDiff | { error: string }>;
  /** A row for each pair that differs, up to a limit: a, b, and b again with the pixels that differ from a highlighted. Null when nothing differs. */
  image: ViewImage | null;
  notes: Array<string>;
}

/** One asset to validate. */
export interface ValidatePart {
  source: string;
  name: string;
}

/** The colors to check against instead of each asset's own palette: hex colors, or every color an art file's palettes name. `what` names them in findings. */
export type ValidateAgainst = { colors: Array<string>; what: string } | { source: string; what: string };

export interface ValidateResult {
  /** What the checks found; each finding's parts are places in the call's parts. */
  findings: Array<Finding>;
  /** Parts that could not be checked, and why. */
  errors: Array<{ part: number; error: string }>;
}

/** What an art file defines, read without building anything: each asset and sheet by name, in definition order. */
export interface Definition {
  name: string;
  kind: AssetKind | "sheet";
  /** Named with a leading "_": usable by other assets, not exported. */
  part: boolean;
  loc?: string;
  /** The first and last line of the top-level statement that defines it: a loop or function that makes several assets is one statement. */
  lines?: [first: number, last: number];
  /** The lines of each retouch() statement that changes it. */
  retouched?: Array<[first: number, last: number]>;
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
  /** What `name` is made of: size, colors with counts, opaque bounds, transparency, layers and frames. */
  stats(source: string, name: string, frames?: Array<number>): AssetStats;
  /** Previews of `parts` for an outside agent: frames as tiles with rulers and labels, one image per part or one sheet of all. */
  view(parts: Array<ViewPart>, options: ViewOptions): ViewResult;
  /** How each pair's b differs from its a: counts, the box around the change and colors gained or lost, and one image of those that differ. */
  compare(pairs: Array<ComparePair>, region?: Rect): CompareResult;
  /** `source` with pixel edits written in as retouch() calls, or a recolor as the pal() entries it changes; or why not, as a sentence. */
  retouch(source: string, ops: Array<RetouchOp>): { source: string } | { problem: string };
  /** Runs `checks` over `parts`, directions of one family together, without a model. */
  validate(parts: Array<ValidatePart>, checks: Array<Check>, against?: ValidateAgainst): ValidateResult;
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
