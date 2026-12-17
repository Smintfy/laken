"use client";

import { Glimse } from "glimse";

const enabled = process.env.NEXT_PUBLIC_GLIMSE === "1";

const fixtures = enabled && process.env.NODE_ENV !== "production" ? () => import("@/debug/fixtures") : undefined;

export function DevTools() {
  return enabled ? <Glimse fixtures={fixtures} /> : null;
}
