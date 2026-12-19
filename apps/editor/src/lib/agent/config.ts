export const ART_FILE = "art.js";

/** The reasoning efforts a prompt can ask for, from least to most. Each model offers some of them. */
export const EFFORTS = ["minimal", "low", "medium", "high", "xhigh", "max"] as const;
export type Effort = (typeof EFFORTS)[number];

export const VARIATIONS = [1, 2, 3, 4] as const;
export type Variations = (typeof VARIATIONS)[number];

export const AGENT = {
  model: "claude-opus-5-5",
  effort: "medium" satisfies Effort,
  /** The efforts the Anthropic API takes. */
  efforts: ["low", "medium", "high", "xhigh", "max"] as const satisfies ReadonlyArray<Effort>,
  maxOutputTokens: 64_000,
} as const;

export const MAX_PREVIEWS = 4;

export const MAX_ASCII_CHARS = 30_000;

export const MAX_MESSAGES = 400;

export const KEEP_PREVIEWS = 10;
export const PREVIEW_DROP_STEP = 10;

/** Longest edge of a reference image as Claude sees it, in pixels. */
export const MAX_REFERENCE_EDGE = 1024;
/** Largest encoded reference image, in bytes before base64. */
export const MAX_REFERENCE_BYTES = 150_000;
export const MAX_REFERENCE_SOURCE = 2000;
export const MAX_ATTACHMENTS = 4;

export const MAX_ATTACHED_NODES = 4;
/** Longest art file a node brought into a prompt carries to Claude, in characters, and its longest title. */
export const MAX_ATTACHED_SOURCE = 200_000;
export const MAX_ATTACHED_TITLE = 200;

/** Longest instructions a style holds, in characters, and its longest title. */
export const MAX_STYLE_TEXT = 4000;
export const MAX_STYLE_TITLE = 100;

/** Largest sprite trace_reference makes, in art pixels: the grid goes into the art file, which Claude reads. */
export const MAX_TRACE_PIXELS = 16_384;

/** Web searches Claude may run in one request, which is one step of its loop. */
export const WEB_SEARCHES = 5;

export const KEEP_REFERENCES = 4;
export const REFERENCE_DROP_STEP = 4;

export const MAX_PALETTE_COLORS = 62;
export const MAX_COLOR_NAME = 24;
export const MAX_PALETTE_TITLE = 100;

export const MAX_SOUND_TITLE = 100;
