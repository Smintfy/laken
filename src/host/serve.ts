import { timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { Writable } from "node:stream";
import { setTimeout as pause } from "node:timers/promises";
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

function dnsRebound(headers: Headers, port: number): boolean {
  return headers.get("host") !== `127.0.0.1:${port}`;
}

async function answer(handler: (request: Request) => Promise<Response>, token: Buffer, port: number, incoming: IncomingMessage, outgoing: ServerResponse): Promise<void> {
  const headers = headersOf(incoming);
  if (dnsRebound(headers, port)) {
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
  await response.body.pipeTo(Writable.toWeb(outgoing));
}

const GRACE_MS = 500;

export function serve(handler: (request: Request) => Promise<Response>, token: string): Promise<{ port: number; close(): Promise<void> }> {
  const secret = Buffer.from(token);
  let port = 0;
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
      const address = server.address();
      if (typeof address !== "object" || address === null) {
        reject(new Error(`the server listens on ${String(address)}, not a port`));
        return;
      }
      port = address.port;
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
