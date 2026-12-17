// The host's port. It answers only the Next server that started it: a request must carry the token
// the server gave the host, and name the host by the address it listens on, which defeats DNS
// rebinding. It sends no CORS headers, so no page can read it.
import { timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { Readable } from "node:stream";
import { setTimeout as pause } from "node:timers/promises";
import type { ReadableStream as WebStream } from "node:stream/web";
import { TOKEN_HEADER } from "../lib/host/protocol.ts";

function headersOf(request: IncomingMessage): Headers {
  const headers = new Headers();
  for (let i = 0; i + 1 < request.rawHeaders.length; i += 2) { headers.append(request.rawHeaders[i], request.rawHeaders[i + 1]); }
  return headers;
}

function sameToken(given: string | null, token: Buffer): boolean {
  const bytes = Buffer.from(given ?? "");
  return bytes.length === token.length && timingSafeEqual(bytes, token);
}

async function answer(handler: (request: Request) => Promise<Response>, token: Buffer, port: number, incoming: IncomingMessage, outgoing: ServerResponse): Promise<void> {
  const headers = headersOf(incoming);
  if (headers.get("host") !== `127.0.0.1:${port}`) {
    outgoing.writeHead(421).end();
    return;
  }
  if (!sameToken(headers.get(TOKEN_HEADER), token)) {
    outgoing.writeHead(401).end();
    return;
  }
  headers.delete(TOKEN_HEADER);
  const gone = new AbortController();
  outgoing.on("close", () => gone.abort());
  const method = incoming.method ?? "GET";
  const body = method === "GET" || method === "HEAD" ? undefined : Buffer.concat(await incoming.toArray());
  const request = new Request(`http://127.0.0.1:${port}${incoming.url ?? "/"}`, { method, headers, body, signal: gone.signal });
  const response = await handler(request);
  outgoing.writeHead(response.status, Object.fromEntries(response.headers));
  outgoing.flushHeaders();
  if (response.body === null) {
    outgoing.end();
    return;
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a fetch Response's body is a web ReadableStream Node can read
  Readable.fromWeb(response.body as WebStream<Uint8Array>).on("error", () => outgoing.destroy()).pipe(outgoing);
}

/** How long a closing server lets a response that still streams go on before it cuts it, such as an MCP listen that never ends. */
const GRACE_MS = 500;

/** Serves `handler` on a free port of 127.0.0.1 to requests that carry `token`. */
export function serve(handler: (request: Request) => Promise<Response>, token: string): Promise<{ port: number; close(): Promise<void> }> {
  const secret = Buffer.from(token);
  let port = 0;
  /** One per response not yet sent in full: one the handler has ended may still have its last bytes to write. */
  const sending = new Set<Promise<void>>();
  const server = createServer((incoming, outgoing) => {
    const sent = new Promise<void>((resolve) => { outgoing.once("close", () => resolve()); });
    sending.add(sent);
    void sent.then(() => sending.delete(sent));
    answer(handler, secret, port, incoming, outgoing).catch(() => outgoing.destroy());
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a server listening on TCP has an address with a port
      port = (server.address() as AddressInfo).port;
      resolve({
        port,
        close: async () => {
          server.close();
          await Promise.race([Promise.all(sending), pause(GRACE_MS, undefined, { ref: false })]);
          server.closeAllConnections();
        },
      });
    });
  });
}
