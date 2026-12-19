"use client";

import { useEffect, useRef } from "react";

interface DocFilmProps {
  src: string;
  poster: string;
  width: number;
  height: number;
  label: string;
}

/** The share of a film that must be in view for it to play. */
const IN_VIEW = 0.5;

/**
 * A film in a docs page. It has no controls. It plays in a loop, without sound, while it is in view.
 * A visitor who asks for less motion gets the poster and the browser's controls instead.
 */
export function DocFilm({ src, poster, width, height, label }: DocFilmProps) {
  const film = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const video = film.current;
    if (video === null) { return; }
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
      video.controls = true;
      return;
    }
    const visibility = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting) { void video.play().catch(() => { video.controls = true; }); }
      else { video.pause(); }
    }, { threshold: IN_VIEW });
    visibility.observe(video);
    return () => visibility.disconnect();
  }, []);

  return <video ref={film} className="my-4 block h-auto max-w-full shadow-island" src={src} poster={poster} width={width} height={height} aria-label={label} loop muted playsInline preload="none" />;
}
