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

/** The names a Laken page answers under: its own, or the other one of these (see answerUrls). */
const PAGE_NAMES = new Set(["localhost", "127.0.0.1"]);

/** Whether `origin` is this server, or a page of it under the other loopback name. */
function isLakenPage(origin: string, request: Request): boolean {
  if (origin === serverOrigin(request)) { return true; }
  const page = URL.parse(origin);
  const server = URL.parse(serverOrigin(request));
  return page !== null && server !== null && PAGE_NAMES.has(page.hostname) && page.protocol === server.protocol && page.port === server.port;
}

/**
 * Serves the steering tab's answers, refusing pages of other hosts, ports and schemes. The page
 * posts under the other loopback name first, so the answer carries CORS for the page to read it.
 * A page of another server on this port passes too, as the names cannot tell them apart, but an
 * answer settles only a call whose id it names. Ids go down the same-origin stream, and in the
 * tab's post to whatever process holds the other name. That is a process on this machine, which
 * can call /api/mcp anyway.
 */
export async function serveAnswer(request: Request, serve: () => Response | Promise<Response>): Promise<Response> {
  const host = hostHeaderValidationResponse(request, LOOPBACK);
  if (host) { return host; }
  const origin = request.headers.get("origin");
  if (origin === null || !isLakenPage(origin, request)) { return forbidden("Only a Laken page of this server may steer the board."); }
  const response = await serve();
  response.headers.set("access-control-allow-origin", origin);
  return response;
}
