"use client";

import { useEffect, useRef } from "react";

import { LEVELS, caveAt } from "@/lib/cave";
import { dither } from "@/lib/feather";
import "./cave-loop.css";

const TILES = Array.from({ length: LEVELS + 1 }, (_tile, level) => dither(level));
const CLEAR_MS = 60;
const QUIET_MS = 180;
const HOLD_MS = 1500;

/**
 * Dithers the window to dark as the visitor scrolls into the cave mouth at the end of the page, then
 * jumps back to the top and lets the dark clear, so the page loops. The page stays at its top until the
 * dark has cleared and the scroll that carried the visitor there has come to rest, so they arrive at
 * the start and not somewhere past it. With reduced motion it does nothing.
 */
export function CaveLoop() {
  const veilRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const veil = veilRef.current;
    if (!veil) { return; }
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    let request = 0;
    let timer = 0;
    let scrolled = 0;
    let timed = 0;
    let shown = 0;
    let looping = false;
    let held = 0;
    let moved = 0;

    const show = () => {
      const level = reduced.matches ? 0 : Math.max(scrolled, timed);
      if (level === shown) { return; }
      shown = level;
      veil.hidden = level === 0;
      veil.style.maskImage = TILES[level];
    };
    const stay = (event: Event) => {
      moved = performance.now();
      event.preventDefault();
    };
    const release = () => {
      held = 0;
      timed = 0;
      clearInterval(timer);
      removeEventListener("wheel", stay);
      removeEventListener("touchmove", stay);
    };
    const clear = () => {
      if (timed > 0) {
        timed -= 1;
        show();
        return;
      }
      const now = performance.now();
      if (now - moved >= QUIET_MS || now - held >= HOLD_MS) { release(); }
    };
    const paint = () => {
      request = 0;
      if (held !== 0) {
        if (scrollY !== 0) { scrollTo({ top: 0, behavior: "instant" }); }
        return;
      }
      const cave = caveAt(scrollY, document.documentElement.scrollHeight - innerHeight, innerHeight);
      scrolled = cave.level;
      if (cave.loop && !looping && !reduced.matches) {
        scrollTo({ top: 0, behavior: "instant" });
        scrolled = 0;
        timed = LEVELS;
        held = performance.now();
        moved = held;
        // A listener that may cancel the wheel makes the browser wait for it before every scroll, so it is only on while the page is held.
        addEventListener("wheel", stay, { passive: false });
        addEventListener("touchmove", stay, { passive: false });
        timer = window.setInterval(clear, CLEAR_MS);
      }
      looping = cave.loop;
      show();
    };
    const schedule = () => {
      if (request === 0) { request = requestAnimationFrame(paint); }
    };
    const motion = () => {
      if (reduced.matches) { release(); }
      schedule();
    };

    addEventListener("scroll", schedule, { passive: true });
    reduced.addEventListener("change", motion);
    schedule();
    return () => {
      cancelAnimationFrame(request);
      release();
      removeEventListener("scroll", schedule);
      reduced.removeEventListener("change", motion);
    };
  }, []);

  return <div ref={veilRef} className="cave-veil" aria-hidden hidden />;
}
