"use client";

import { useEffect, useRef } from "react";

import { rgbaBytes } from "@/lib/studio/replay";
import type { StudioStore } from "@/lib/studio/store";

const SIZE = 32;

/** The asset's finished image, scaled by a whole number when it fits, so pixels stay square. */
export function AssetThumb({ store, name, version }: { store: StudioStore; name: string; version: number }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    let current = true;
    void store.asset(name, false).then((payload) => {
      const canvas = canvasRef.current;
      if (!current || !payload || canvas === null) return;
      const dpr = window.devicePixelRatio || 1;
      canvas.width = SIZE * dpr;
      canvas.height = SIZE * dpr;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      const image = new OffscreenCanvas(payload.w, payload.h);
      image.getContext("2d")!.putImageData(new ImageData(rgbaBytes({ w: payload.w, h: payload.h, data: payload.image }), payload.w, payload.h), 0, 0);
      const fit = (SIZE * dpr) / Math.max(payload.w, payload.h);
      const scale = fit >= 1 ? Math.floor(fit) : fit;
      const w = Math.round(payload.w * scale);
      const h = Math.round(payload.h * scale);
      ctx.imageSmoothingEnabled = false;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(image, Math.floor((canvas.width - w) / 2), Math.floor((canvas.height - h) / 2), w, h);
    });
    return () => {
      current = false;
    };
  }, [store, name, version]);

  return <canvas ref={canvasRef} width={SIZE} height={SIZE} className="size-8 shrink-0 rounded-[5px] bg-muted [image-rendering:pixelated]" />;
}
