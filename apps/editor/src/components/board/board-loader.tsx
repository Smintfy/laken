"use client";

import dynamic from "next/dynamic";

export const BoardLoader = dynamic(() => import("./board").then((module) => module.BoardPage), {
  ssr: false,
  loading: () => <div className="h-dvh" />,
});
