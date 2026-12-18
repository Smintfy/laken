"use client";

import { useEffect, useRef } from "react";
import type { ReactNode } from "react";

import { DOOR, doorAt, doorway, zoomFor } from "@/lib/door";
import type { Box } from "@/lib/door";
import "./door-reveal.css";

const POSED = ["transform-origin", "scale", "--door", "clip-path", "visibility"];

/**
 * Pins the hero while the visitor scrolls and zooms it toward the cottage door, which opens into a hole
 * the rest of the page shows through. With reduced motion or without scripting, the hero scrolls as is.
 */
export function DoorReveal({ children }: { children: ReactNode }) {
  const trackRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const layerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const track = trackRef.current;
    const stage = stageRef.current;
    const layer = layerRef.current;
    if (!track || !stage || !layer) { return; }
    const written = new Map<string, string>();
    let scale = 1;
    let request = 0;

    const put = (name: string, value: string | undefined) => {
      if (written.get(name) === value) { return; }
      if (value === undefined) {
        layer.style.removeProperty(name);
        written.delete(name);
      } else {
        layer.style.setProperty(name, value);
        written.set(name, value);
      }
    };
    const rest = () => {
      for (const name of POSED) { put(name, undefined); }
      scale = 1;
    };
    const paint = () => {
      request = 0;
      const distance = track.offsetHeight - stage.offsetHeight;
      const target = [...layer.querySelectorAll<HTMLElement>("[data-door]")].find((element) => element.checkVisibility());
      const hidden = stage.offsetHeight - innerHeight;
      const progress = Math.min(1, Math.max(0, (-track.getBoundingClientRect().top - hidden) / distance));
      if (distance <= 0 || target === undefined || progress === 0) {
        rest();
        return;
      }
      const at = target.getBoundingClientRect();
      const from = layer.getBoundingClientRect();
      const pixel = at.width / scale / (DOOR.width + 2 * DOOR.rim);
      const door = {
        left: (at.left - from.left) / scale + DOOR.rim * pixel,
        top: (at.top - from.top) / scale + DOOR.rim * pixel,
        width: DOOR.width * pixel,
        height: DOOR.height * pixel,
      };
      const zoom = zoomFor(door, { left: 0, top: hidden, width: stage.clientWidth, height: innerHeight });
      const pose = doorAt(progress, zoom.scale);
      if (pose.scale === 1) {
        rest();
        return;
      }
      scale = pose.scale;
      put("transform-origin", `${zoom.origin[0]}px ${zoom.origin[1]}px`);
      put("scale", String(pose.scale));
      put("--door", String(pose.frame));
      put("clip-path", pose.frame > 0 ? clip(door, pose.frame, layer.offsetWidth, layer.offsetHeight) : undefined);
      put("visibility", pose.through ? "hidden" : undefined);
    };
    const schedule = () => {
      if (request === 0) { request = requestAnimationFrame(paint); }
    };

    const sized = new ResizeObserver(schedule);
    sized.observe(track);
    for (const child of layer.children) { sized.observe(child); }
    addEventListener("resize", schedule);
    addEventListener("scroll", schedule, { passive: true });
    schedule();
    return () => {
      cancelAnimationFrame(request);
      sized.disconnect();
      removeEventListener("resize", schedule);
      removeEventListener("scroll", schedule);
      rest();
    };
  }, []);

  return (
    <div ref={trackRef} className="door-track">
      <div ref={stageRef} className="door-stage">
        <div ref={layerRef} className="door-layer bg-board">{children}</div>
      </div>
    </div>
  );
}

/** The layer's own box with the doorway of `frame` cut out of it, as a clip-path. */
function clip(door: Box, frame: number, width: number, height: number): string {
  const corners = doorway(frame).map(([x, y]) => `${door.left + x * door.width / DOOR.width} ${door.top + y * door.height / DOOR.height}`);
  return `path(evenodd, "M0 0H${width}V${height}H0Z M${corners.join("L")}Z")`;
}
