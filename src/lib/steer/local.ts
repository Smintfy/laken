// The steering endpoints answer only this machine talking to itself: a prompt spends the user's
// API key, and remove deletes nodes. On any other host they refuse. Server only.
import { hostHeaderValidationResponse, localhostAllowedHostnames } from "@modelcontextprotocol/server";

const LOOPBACK = localhostAllowedHostnames();

const forbidden = (message: string) => Response.json({ jsonrpc: "2.0", error: { code: -32_000, message }, id: null }, { status: 403 });

/** This server as the browser names it in an Origin: scheme, the request's Host, port. */
const serverOrigin = (request: Request) => `${new URL(request.url).protocol}//${request.headers.get("host")}`;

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
