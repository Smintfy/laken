"use client";

import dynamic from "next/dynamic";

// The studio starts the engine's Web Worker as soon as it renders, so it must never prerender on the server.
export const StudioLoader = dynamic(() => import("./studio").then((module) => module.Studio), {
  ssr: false,
  loading: () => <div className="h-dvh bg-chrome" />,
});
