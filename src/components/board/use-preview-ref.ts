"use client";

import { useCallback } from "react";

/** Shows a PNG through an object URL that lives exactly as long as this picture is on screen. */
export function usePreviewRef(png: Uint8Array | undefined) {
  return useCallback(
    (img: HTMLImageElement | null) => {
      if (!img || !png) { return; }
      const url = URL.createObjectURL(new Blob([png.slice()], { type: "image/png" }));
      img.src = url;
      return () => URL.revokeObjectURL(url);
    },
    [png],
  );
}
