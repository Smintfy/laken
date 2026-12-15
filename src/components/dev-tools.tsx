"use client";

import { Glimse } from "glimse";

const fixtures = process.env.NODE_ENV !== "production" ? () => import("@/debug/fixtures") : undefined;

export function DevTools() {
  return <Glimse fixtures={fixtures} />;
}
