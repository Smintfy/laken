"use client";

import dynamic from "next/dynamic";

export const PixelEditorLoader = dynamic(
  () => import("./pixel-editor").then((module) => module.PixelEditor),
  { ssr: false, loading: () => <div className="h-dvh" /> },
);
