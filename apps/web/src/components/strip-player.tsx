"use client";

import { useEffect } from "react";

import { STRIP_WIDTH } from "./strip-width";

/** Frame durations in milliseconds, in order, from the .json Laken exported beside a strip. */
async function durations(name: string): Promise<Array<number>> {
  const response = await fetch(`/art/${name}.json`);
  if (!response.ok) { throw new Error(`/art/${name}.json: ${response.status}`); }
  const sheet: unknown = await response.json();
  if (typeof sheet !== "object" || sheet === null || !("frames" in sheet) || typeof sheet.frames !== "object" || sheet.frames === null) {
    throw new Error(`/art/${name}.json holds no frames`);
  }
  return Object.values(sheet.frames).map((frame: unknown) => {
    if (typeof frame !== "object" || frame === null || !("duration" in frame) || typeof frame.duration !== "number") { throw new Error(`/art/${name}.json has a frame without a duration`); }
    return frame.duration;
  });
}

/** The frame an animation shows at `now`. One clock for the page keeps copies of an animation in step. */
function frameAt(times: ReadonlyArray<number>, now: number): number {
  let left = now % times.reduce((sum, ms) => sum + ms, 0);
  let frame = 0;
  while (left >= times[frame]) {
    left -= times[frame];
    frame += 1;
  }
  return frame;
}

type Playing = { elements: Array<HTMLElement>; cells: Array<HTMLElement>; times: Array<number>; shown: number };

/**
 * Plays every animation on the page from the strips Laken exported, each frame for its own duration,
 * as a game would. It also zooms each strip down to fit a box narrower than the strip. Without it,
 * every animation shows its first frame.
 */
export function StripPlayer() {
  useEffect(() => {
    const fits = [...document.querySelectorAll<HTMLElement>("[data-fit]")];
    const resized = new ResizeObserver(() => {
      for (const box of fits) {
        const strip = box.querySelector<HTMLElement>(":scope > *");
        if (strip !== null) { strip.style.zoom = String(Math.min(1, box.clientWidth / STRIP_WIDTH)); }
      }
    });
    for (const box of fits) { resized.observe(box); }

    let frame = 0;
    let stopped = false;
    const byName = Map.groupBy(document.querySelectorAll<HTMLElement>("[data-anim]"), (element) => element.dataset.anim ?? "");
    const play = async () => {
      const anims: Array<Playing> = await Promise.all([...byName].map(async ([name, elements]) => ({
        elements,
        cells: [...document.querySelectorAll<HTMLElement>(`[data-cells="${name}"] > *`)],
        times: await durations(name),
        shown: 0,
      })));
      const tick = (now: number) => {
        for (const anim of anims) {
          const at = frameAt(anim.times, now);
          if (at === anim.shown) { continue; }
          anim.shown = at;
          for (const element of anim.elements) { element.style.setProperty("--f", String(at)); }
          anim.cells.forEach((cell, i) => cell.toggleAttribute("data-on", i === at));
        }
        if (!stopped) { frame = requestAnimationFrame(tick); }
      };
      if (!stopped) { frame = requestAnimationFrame(tick); }
    };
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
      // If a .json fails to load, the error reaches the console and every animation stays on its first frame.
      void play();
    }
    return () => {
      stopped = true;
      cancelAnimationFrame(frame);
      resized.disconnect();
    };
  }, []);
  return null;
}
