/** The steps of the dark, from clear to solid: the cells of a four-by-four dither tile. */
export const LEVELS = 16;

/** The share of a window's height of scrolling over which the dark comes on. */
const FADE = 0.65;
/** The share of a window's height the visitor then scrolls in full dark before the page ends, so the jump to the top is never seen. */
const DARK = 0.25;

/**
 * How dark the window is at `scrolled`, in whole steps of `LEVELS`, and whether the page has reached
 * its end and should start again from the top. `end` is the last scroll position and `view` the
 * window's height, both in CSS pixels.
 */
export function caveAt(scrolled: number, end: number, view: number): { level: number; loop: boolean } {
  if (end <= 0) { return { level: 0, loop: false }; }
  const into = (scrolled - (end - (FADE + DARK) * view)) / (FADE * view);
  return { level: Math.min(LEVELS, Math.max(0, Math.floor(into * LEVELS))), loop: scrolled >= end - 1 };
}
