"use client";

import { useEffect } from "react";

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

/** A strip that goes through steps: `times` from its data-cycle, and the pieces that carry a data-step. */
type Cycle = { pieces: Array<HTMLElement>; times: Array<number>; shown: number };

/**
 * Plays every animation on the page from the strips Laken exported, each frame for its own duration,
 * as a game would. It takes each strip with a data-cycle through its steps, on the same clock. It also
 * zooms each strip down to fit a box narrower than the width in its data-fit. Without it, every
 * animation shows its first frame and every cycle its first step.
 */
export function StripPlayer() {
  useEffect(() => {
    const fits = [...document.querySelectorAll<HTMLElement>("[data-fit]")];
    const resized = new ResizeObserver(() => {
      for (const box of fits) {
        const strip = box.querySelector<HTMLElement>(":scope > *");
        if (strip !== null) { strip.style.zoom = String(Math.min(1, box.clientWidth / Number(box.dataset.fit))); }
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
      const cycles: Array<Cycle> = [...document.querySelectorAll<HTMLElement>("[data-cycle]")].map((strip) => ({
        pieces: [...strip.querySelectorAll<HTMLElement>("[data-step]")],
        times: (strip.dataset.cycle ?? "").split(" ").map(Number),
        shown: 0,
      }));
      const tick = (now: number) => {
        for (const cycle of cycles) {
          const at = frameAt(cycle.times, now);
          if (at === cycle.shown) { continue; }
          cycle.shown = at;
          for (const piece of cycle.pieces) { piece.toggleAttribute("data-on", Number(piece.dataset.step) === at); }
        }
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
