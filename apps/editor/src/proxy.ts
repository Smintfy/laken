import { refuseUnlessFetched } from "./lib/steer/local.ts";

/** Every request to Laken's API passes here before its route, so none that refuseUnlessFetched refuses can start the host. */
export function proxy(request: Request): Response | undefined {
  return refuseUnlessFetched(request) ?? undefined;
}

export const config = { matcher: "/api/:path*" };
