import { statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { portHolder, portTaken } from "./port.ts";

const HOST = "127.0.0.1";
const PORT = 3217;

function askedPort(args: Array<string>): string | null {
  const { values } = parseArgs({ args, options: { port: { type: "string", short: "p", multiple: true } }, strict: false, allowPositionals: true });
  const flag = Array.isArray(values.port) ? values.port.at(-1) : undefined;
  return typeof flag === "string" ? flag : (process.env.PORT ?? null);
}

async function devArgs(args: Array<string>): Promise<Array<string> | string> {
  const asked = askedPort(args);
  const port = asked === null ? PORT : Number.parseInt(asked, 10);
  const taken = Number.isInteger(port) ? await portHolder(port) : null;
  if (taken !== null) { return portTaken(port, taken, asked !== null); }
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
