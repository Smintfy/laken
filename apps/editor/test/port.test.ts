import assert from "node:assert/strict";
import { createServer } from "node:net";
import type { Server } from "node:net";
import { test } from "node:test";
import { portHolder, portTaken } from "../scripts/port.ts";

const listen = (host: string) => new Promise<{ server: Server; port: number }>((resolve) => {
  const server = createServer((socket) => socket.end());
  server.listen(0, host, () => {
    const address = server.address();
    resolve({ server, port: typeof address === "object" && address !== null ? address.port : 0 });
  });
});

test("a port is taken when a server answers on either loopback address", async (t) => {
  const v4 = await listen("127.0.0.1");
  t.after(() => v4.server.close());
  assert.equal(await portHolder(v4.port), `127.0.0.1:${v4.port}`);
  const v6 = await listen("::1");
  assert.equal(await portHolder(v6.port), `[::1]:${v6.port}`);
  await new Promise((resolve) => { v6.server.close(resolve); });
  assert.equal(await portHolder(v6.port), null);
});

test("the message says who holds the port, and whether agents expect Laken there", () => {
  assert.equal(portTaken(3217, "[::1]:3217", false), "Port 3217 is in use: another server answers at [::1]:3217, and localhost:3217 would open it. Agents reach Laken on this port, so free it, or pick another with -p and point them there.");
  assert.equal(portTaken(4000, "127.0.0.1:4000", true), "Port 4000 is in use: another server answers at 127.0.0.1:4000, and localhost:4000 would open it. Stop it, or pick a free port with -p.");
});
