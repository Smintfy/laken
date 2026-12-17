"use client";

import { useCallback } from "react";

export function usePreviewRef(png: Uint8Array | null) {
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
