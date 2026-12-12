"use client";

import dynamic from "next/dynamic";

// The editor restores the sprite from localStorage in a lazy initializer, so it must
// never prerender on the server.
export const PixelEditorLoader = dynamic(
  () => import("./pixel-editor").then((module) => module.PixelEditor),
  { ssr: false, loading: () => <div className="h-dvh bg-chrome" /> },
);
