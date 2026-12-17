import { hostHeaderValidationResponse, localhostAllowedHostnames } from "@modelcontextprotocol/server";

const LOOPBACK = localhostAllowedHostnames();

const forbidden = (message: string) => Response.json({ jsonrpc: "2.0", error: { code: -32_000, message }, id: null }, { status: 403 });

const serverOrigin = (request: Request) => `${new URL(request.url).protocol}//${request.headers.get("host")}`;

/**
 * Null unless a browser sent the request for something other than a fetch. A browser names in
 * Sec-Fetch-Dest what a request is for, and no page or worker can forge it: the tab's fetches and its
 * live stream say `empty`, and an art file's import() in the engine worker says `script`. A client that
 * sends no such header, such as an MCP agent, passes, and the routes' own checks judge it.
 */
export function refuseUnlessFetched(request: Request): Response | null {
  const dest = request.headers.get("sec-fetch-dest");
  return dest === null || dest === "empty" ? null : forbidden(`Laken's API answers only fetches, and this request is for a ${dest}.`);
}

/**
 * Null when the request is this machine calling itself, a 403 otherwise. Host must name localhost,
 * which defeats DNS rebinding. An Origin, which browsers send, must be this very server: a page
 * of another dev server on localhost is another origin.
 */
export function refuseUnlessLocal(request: Request): Response | null {
  const host = hostHeaderValidationResponse(request, LOOPBACK);
  if (host) { return host; }
  const origin = request.headers.get("origin");
  return origin === null || origin === serverOrigin(request) ? null : forbidden(`Requests from ${origin} may not steer Laken.`);
}

/** refuseUnlessLocal, and the request must come from a Laken page of this very server. */
export function refuseUnlessTab(request: Request): Response | null {
  return refuseUnlessLocal(request) ?? (request.headers.get("sec-fetch-site") === "same-origin" ? null : forbidden("Only a Laken page of this server may steer the board."));
}
