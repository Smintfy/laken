/** The one art file a studio session works on. */
export const ART_FILE = "art.js";

/** The reasoning efforts a prompt can ask for, from least to most. Each model offers some of them. */
export const EFFORTS = ["minimal", "low", "medium", "high", "xhigh", "max"] as const;
export type Effort = (typeof EFFORTS)[number];

/** How many nodes one prompt may make, each its own run of the same prompt. */
export const VARIATIONS = [1, 2, 3, 4] as const;
export type Variations = (typeof VARIATIONS)[number];

export const AGENT = {
  /** Override with the LAKEN_MODEL environment variable. */
  model: "claude-opus-5-5",
  /** Opus 5.5 always thinks; effort is the control for depth, latency and cost. The default, for a prompt that does not pick one. */
  effort: "medium" satisfies Effort,
  /** The efforts the Anthropic API takes. */
  efforts: ["low", "medium", "high", "xhigh", "max"] as const satisfies ReadonlyArray<Effort>,
  /** Room for thinking plus a long art file in one tool call. */
  maxOutputTokens: 64_000,
} as const;

/** Previews one tool result may carry. */
export const MAX_PREVIEWS = 4;

/** Longest ASCII dump a tool result may carry, in characters (roughly 10k tokens). */
export const MAX_ASCII_CHARS = 30_000;

/** The header a chat request names its node in, so the server log can follow each node's run. */
export const NODE_HEADER = "x-laken-node";

/** Largest chat request the route reads, in bytes. Hosting limits sit just above this. */
export const MAX_REQUEST_BYTES = 4_000_000;
export const MAX_MESSAGES = 400;

/**
 * Preview images kept in the history sent to Claude. Older ones are dropped ten at a time, so
 * the cached prefix of the conversation only changes once every ten previews.
 */
export const KEEP_PREVIEWS = 10;
export const PREVIEW_DROP_STEP = 10;

/** Longest edge of a reference image as Claude sees it, in pixels. */
export const MAX_REFERENCE_EDGE = 1024;
/** Largest encoded reference image, in bytes before base64. */
export const MAX_REFERENCE_BYTES = 150_000;
/** Longest file name or URL a reference image records as its source. */
export const MAX_REFERENCE_SOURCE = 2000;
/** The fetch-image route's header for where an image came from in the end, after redirects and pages. */
export const IMAGE_SOURCE_HEADER = "x-image-source";
/** Reference images one prompt may carry. */
export const MAX_ATTACHMENTS = 4;

/** Other nodes of the board one prompt may bring in. */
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

/**
 * Reference images kept in the history sent to Claude, counted apart from previews so the ones a
 * prompt brings are not pushed out by the previews Claude makes while it works on them.
 */
export const KEEP_REFERENCES = 4;
export const REFERENCE_DROP_STEP = 4;
