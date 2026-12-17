import { statSync } from "node:fs";
import { createRequire } from "node:module";
import { connect } from "node:net";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";

const HOST = "127.0.0.1";
const PORT = 3217;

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

async function holder(port: number): Promise<string | null> {
  const [v4, v6] = await Promise.all([answers("127.0.0.1", port), answers("::1", port)]);
  return v4 ? `127.0.0.1:${port}` : v6 ? `[::1]:${port}` : null;
}

function askedPort(args: Array<string>): string | null {
  const { values } = parseArgs({ args, options: { port: { type: "string", short: "p", multiple: true } }, strict: false, allowPositionals: true });
  const flag = Array.isArray(values.port) ? values.port.at(-1) : undefined;
  return typeof flag === "string" ? flag : (process.env.PORT ?? null);
}

async function devArgs(args: Array<string>): Promise<Array<string> | string> {
  const asked = askedPort(args);
  const port = asked === null ? PORT : Number.parseInt(asked, 10);
  const taken = Number.isInteger(port) ? await holder(port) : null;
  if (taken !== null) {
    const agents = asked === null ? " Agents reach Laken on this port, so free it, or pick another with -p and point them there." : " Stop it, or pick a free port with -p.";
    return `Port ${port} is in use: another server answers at ${taken}, and localhost:${port} would open it.${agents}`;
  }
  return asked === null ? ["-p", String(PORT), ...args] : args;
}

// In a git worktree, `.git` is a file; in a clone, a folder.
function checkout(from: string): { root: string; worktree: boolean } | null {
  for (let dir = from; ; dir = dirname(dir)) {
    const git = statSync(join(dir, ".git"), { throwIfNoEntry: false });
    if (git) { return { root: dir, worktree: git.isFile() }; }
    if (dirname(dir) === dir) { return null; }
  }
}

const chosen = await devArgs(process.argv.slice(2));
if (typeof chosen === "string") {
  process.stderr.write(` ⨯ ${chosen}\n`);
  process.exit(1);
}
const found = process.env.LAKEN_DATA_DIR ? null : checkout(process.cwd());
if (found?.worktree) {
  process.env.LAKEN_DATA_DIR = join(found.root, ".laken-data");
  process.stderr.write(` ⚠ A git worktree: projects are kept in ${process.env.LAKEN_DATA_DIR}, not ~/.laken.\n`);
}
// A later -H in the arguments wins, as `pnpm dev -H 0.0.0.0` relies on.
const require = createRequire(import.meta.url);
const bin = require.resolve("next/dist/bin/next");
process.argv = [process.execPath, bin, "dev", "-H", HOST, ...chosen];
require(bin);
