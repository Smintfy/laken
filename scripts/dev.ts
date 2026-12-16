// `pnpm dev`: next dev on 127.0.0.1, the one address the steering endpoints are safe on (see README).
// Next looks for a free port on that address alone, so it starts beside a server another project runs
// on every address at the same port, and localhost, which browsers try over ::1 first, then opens
// that project. This looks on both loopback addresses first. It moves off a taken port as Next does,
// or stops when the port was named with -p or PORT.
import { statSync } from "node:fs";
import { createRequire } from "node:module";
import { connect } from "node:net";
import { resolve } from "node:path";
import { parseArgs } from "node:util";

const HOST = "127.0.0.1";
const DEFAULT_PORT = 3000;
/** How many ports past the default to try, as Next does. */
const RETRIES = 10;

/** Whether a server on this machine takes connections at `address`:`port`. */
function answers(address: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host: address, port, timeout: 1000 });
    const done = (taken: boolean) => {
      socket.destroy();
      resolve(taken);
    };
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
    socket.once("timeout", () => done(false));
  });
}

/** The loopback address where a server already takes `port`, or null when both are free. */
async function holder(port: number): Promise<string | null> {
  const [v4, v6] = await Promise.all([answers("127.0.0.1", port), answers("::1", port)]);
  return v4 ? `127.0.0.1:${port}` : v6 ? `[::1]:${port}` : null;
}

/** The port asked for with --port or PORT, which Next never moves off; null for the default. */
function askedPort(args: Array<string>): string | null {
  const { values } = parseArgs({ args, options: { port: { type: "string", short: "p", multiple: true } }, strict: false, allowPositionals: true });
  const flag = Array.isArray(values.port) ? values.port.at(-1) : undefined;
  return typeof flag === "string" ? flag : (process.env.PORT ?? null);
}

/** The arguments for next dev, or a reason to stop. */
async function devArgs(args: Array<string>): Promise<Array<string> | string> {
  const asked = askedPort(args);
  if (asked !== null) {
    const port = Number(asked);
    // Next refuses a port that is not a number itself.
    const taken = Number.isInteger(port) ? await holder(port) : null;
    return taken === null ? args : `Port ${port} is in use: another server answers at ${taken}, and localhost:${port} would open it. Stop it, or pick a free port with -p.`;
  }
  let first: string | null = null;
  for (let port = DEFAULT_PORT; port <= DEFAULT_PORT + RETRIES; port += 1) {
    const taken = await holder(port);
    if (taken === null) {
      if (first !== null) { process.stderr.write(` ⚠ Port ${DEFAULT_PORT} is in use: another server answers at ${first}. Using ${port} instead.\n`); }
      return ["-p", String(port), ...args];
    }
    first ??= taken;
  }
  return `Ports ${DEFAULT_PORT} to ${DEFAULT_PORT + RETRIES} are all in use. Pick a free port with -p.`;
}

const chosen = await devArgs(process.argv.slice(2));
if (typeof chosen === "string") {
  process.stderr.write(` ⨯ ${chosen}\n`);
  process.exit(1);
}
// In a linked git worktree, whose .git is a file, the host keeps its projects in the worktree, so an
// agent trying a branch never touches the user's own projects.
if (!process.env.LAKEN_DATA_DIR && statSync(".git", { throwIfNoEntry: false })?.isFile()) {
  process.env.LAKEN_DATA_DIR = resolve(".laken-data");
  process.stderr.write(` ⚠ A git worktree: projects are kept in ${process.env.LAKEN_DATA_DIR}, not ~/.laken.\n`);
}
// A later -H in the arguments wins, as `pnpm dev -H 0.0.0.0` relies on.
const require = createRequire(import.meta.url);
const bin = require.resolve("next/dist/bin/next");
process.argv = [process.execPath, bin, "dev", "-H", HOST, ...chosen];
require(bin);
