/** The one art file a studio session works on. */
export const ART_FILE = "art.px.js";

export const AGENT = {
  /** Override with the LAKEN_MODEL environment variable. */
  model: "claude-opus-5-5",
  /** Opus 5.5 always thinks; effort is the control for depth, latency and cost. */
  effort: "medium",
  /** Room for thinking plus a long art file in one tool call. */
  maxOutputTokens: 64_000,
} as const;

/** Previews one tool result may carry. */
export const MAX_PREVIEWS = 4;

/** Longest ASCII dump a tool result may carry, in characters (roughly 10k tokens). */
export const MAX_ASCII_CHARS = 30_000;

/** Largest chat request the route reads, in bytes. Hosting limits sit just above this. */
export const MAX_REQUEST_BYTES = 4_000_000;
export const MAX_MESSAGES = 400;

/**
 * Preview images kept in the history sent to Claude. Older ones are dropped ten at a time, so
 * the cached prefix of the conversation only changes once every ten previews.
 */
export const KEEP_PREVIEWS = 10;
export const PREVIEW_DROP_STEP = 10;
