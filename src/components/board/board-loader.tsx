"use client";

import dynamic from "next/dynamic";

// The board starts the engine's Web Worker and opens IndexedDB as soon as it renders, so it must never prerender on the server.
export const BoardLoader = dynamic(() => import("./board").then((module) => module.BoardPage), {
  ssr: false,
  loading: () => <div className="h-dvh" />,
});
