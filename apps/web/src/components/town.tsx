"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";

import { Pause, Play } from "@laken/ui/components/icons";
import { Button } from "@laken/ui/components/ui/button";
import { feather, featherDown } from "@/lib/feather";
import type { Stop } from "@/lib/feather";
import { UNDERGROUND, townAt } from "@/lib/town";
import { ThemeToggle } from "./theme-toggle";
import "./town.css";

const EDGE_LENGTH = 32;
const EDGE: Array<Stop> = [[0, 0], [8, 0.2], [22, 0.87], [EDGE_LENGTH, 1]];
const NIGHT_SKY: Array<Stop> = [[0, 0], [6, 0.13], [23, 0.73], [48, 1], [120, 1]];
const DAY_SKY: Array<Stop> = [[0, 0], [5, 0.2], [19, 0.93], [28, 1], [120, 1]];

const FEATHER: CSSProperties & Record<`--${string}`, string | number> = {
  "--edge": EDGE_LENGTH,
  "--feather-left": feather("right", EDGE),
  "--feather-right": feather("left", EDGE),
  "--feather-night": featherDown(NIGHT_SKY),
  "--feather-day": featherDown(DAY_SKY),
};

const WORLD: CSSProperties & Record<`--${string}`, string | number> = {
  ...FEATHER,
  "--ground-width": UNDERGROUND.width,
  "--soil": UNDERGROUND.soil,
  "--dungeon": UNDERGROUND.dungeon,
};

export function Town() {
  const world = useRef<HTMLDivElement>(null);
  const scene = useRef<HTMLDivElement>(null);
  const elapsed = useRef(0);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    const ground = world.current;
    const view = scene.current;
    if (!ground || !view) { return; }
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    let visible = false;
    let previous = 0;
    let request = 0;
    let scale = 1;
    let width = 0;

    const paint = () => {
      const pose = townAt(elapsed.current, width);
      ground.style.setProperty("--street", `${Math.round(pose.street * scale)}px`);
      ground.style.setProperty("--horizon", `${Math.round(pose.horizon * scale)}px`);
      ground.style.setProperty("--walker", `${Math.round(pose.walker * scale)}px`);
      ground.style.setProperty("--f", String(pose.frame));
      if (view.dataset.facing !== pose.facing) { view.dataset.facing = pose.facing; }
    };
    const tick = (now: number) => {
      if (previous) { elapsed.current += Math.min(now - previous, 100); }
      previous = now;
      paint();
      request = requestAnimationFrame(tick);
    };
    const sync = () => {
      cancelAnimationFrame(request);
      previous = 0;
      const playing = visible && !paused && !reduced.matches;
      view.toggleAttribute("data-playing", playing);
      if (playing) { request = requestAnimationFrame(tick); }
    };
    const size = new ResizeObserver(([entry]) => {
      scale = entry.contentRect.height / 120;
      width = entry.contentRect.width / scale;
      paint();
    });
    const visibility = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      sync();
    });
    size.observe(view);
    visibility.observe(view);
    reduced.addEventListener("change", sync);
    return () => {
      cancelAnimationFrame(request);
      view.removeAttribute("data-playing");
      visibility.disconnect();
      size.disconnect();
      reduced.removeEventListener("change", sync);
    };
  }, [paused]);

  return (
    <div className="-mx-6 mt-12 min-[1180px]:-mx-8 min-[1180px]:mt-16">
      <div ref={world} className="town-world relative mx-auto max-w-[712px] min-[1180px]:max-w-[1152px]" style={WORLD}>
        <div ref={scene} className="town peer" role="img" aria-label="A lamplighter walks the cobbled market street of Lantern Road.">
          <div className="town-sky">
            <Image className="town-horizon dark:hidden" src="/art/town_horizon_morning.png" width={512} height={120} alt="" />
            <Image className="town-horizon hidden dark:block" src="/art/town_horizon.png" width={512} height={120} alt="" />
          </div>
          <Image className="town-street dark:hidden" src="/art/market_street_day.png" width={768} height={120} alt="" />
          <Image className="town-street hidden dark:block" src="/art/market_street_lit.png" width={768} height={120} alt="" />
          <span className="town-walker"><span className="town-moth" /></span>
        </div>
        <div className="town-ground" role="img" aria-label="Under the street, the earth darkens with depth down to a torch-lit dungeon and the mouth of a cave.">
          <Image className="town-soil" src="/art/under_soil.png" width={UNDERGROUND.width} height={UNDERGROUND.soil} alt="" />
          <div className="town-dungeon" data-anim="under_dungeon" />
        </div>
        <div className="absolute top-0 right-[10%] flex gap-1 [@media(scripting:none)]:hidden [@media(hover:hover)]:opacity-0 peer-hover:opacity-100 hover:opacity-100 has-focus-visible:opacity-100">
          <ThemeToggle size="icon" />
          <Button variant="secondary" size="icon" className="motion-reduce:hidden" aria-label={paused ? "Play town animation" : "Pause town animation"} onClick={() => setPaused((value) => !value)}>
            {paused ? <Play /> : <Pause />}
          </Button>
        </div>
      </div>
    </div>
  );
}
