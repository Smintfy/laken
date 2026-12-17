// `pnpm dev`: next dev on 127.0.0.1, the one address the steering endpoints are safe on (see README).
// Next looks for a free port on that address alone, so it starts beside a server another project runs
// on every address at the same port, and localhost, which browsers try over ::1 first, then opens
// that project. This looks on both loopback addresses first, and stops when the port is taken. The
// port is fixed at 3217, the one the agent configurations name, unless -p or PORT names another.
import { statSync } from "node:fs";
import { createRequire } from "node:module";
import { connect } from "node:net";
import { resolve } from "node:path";
import { parseArgs } from "node:util";

const HOST = "127.0.0.1";
/** The port .mcp.json, .codex/config.toml and the README name. */
const PORT = 3217;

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

/** The port asked for with --port or PORT; null for the fixed one. */
function askedPort(args: Array<string>): string | null {
  const { values } = parseArgs({ args, options: { port: { type: "string", short: "p", multiple: true } }, strict: false, allowPositionals: true });
  const flag = Array.isArray(values.port) ? values.port.at(-1) : undefined;
  return typeof flag === "string" ? flag : (process.env.PORT ?? null);
}

/** The arguments for next dev, or a reason to stop. */
async function devArgs(args: Array<string>): Promise<Array<string> | string> {
  const asked = askedPort(args);
  const port = asked === null ? PORT : Number(asked);
  // Next refuses a port that is not a number itself.
  const taken = Number.isInteger(port) ? await holder(port) : null;
  if (taken !== null) {
    const agents = asked === null ? " Agents reach Laken on this port, so free it, or pick another with -p and point them there." : " Stop it, or pick a free port with -p.";
    return `Port ${port} is in use: another server answers at ${taken}, and localhost:${port} would open it.${agents}`;
  }
  return asked === null ? ["-p", String(PORT), ...args] : args;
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
