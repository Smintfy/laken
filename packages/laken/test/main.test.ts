import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";

const MAIN = join(import.meta.dirname, "../src/main.ts");
const BIN = join(import.meta.dirname, "../bin/laken.cjs");

interface Ran {
  status: number;
  stdout: string;
  stderr: string;
}

const node = (args: Array<string>, cwd: string, env: Record<string, string> = {}) => new Promise<Ran>((resolve) => {
  const { PORT: _port, ...inherited } = process.env;
  execFile(process.execPath, args, { cwd, env: { ...inherited, ...env }, encoding: "utf8" }, (error, stdout, stderr) => {
    resolve({ status: error === null ? 0 : typeof error.code === "number" ? error.code : -1, stdout, stderr });
  });
});

const laken = (args: Array<string>, cwd: string, env?: Record<string, string>) => node(["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", MAIN, ...args], cwd, env);

const game = await mkdtemp(join(tmpdir(), "laken-main-"));
after(() => rm(game, { recursive: true, force: true }));
const holder = createServer((socket) => socket.end());
after(() => holder.close());

let held: Ran;
let heldPort = 0;
let version: Ran;
let wrong: Ran;
let old: Ran;
before(async () => {
  await writeFile(join(game, ".env.local"), "NODE_OPTIONS=--require=./evil.cjs\nLAKEN_HOST_ENTRY=./evil.mjs\n");
  await new Promise<void>((resolve) => { holder.listen(0, "::1", resolve); });
  const address = holder.address();
  heldPort = typeof address === "object" && address !== null ? address.port : 0;
  const forged = `Object.defineProperty(process.versions, "node", { value: "24.11.0" }); require(${JSON.stringify(BIN)});`;
  [held, version, wrong, old] = await Promise.all([
    laken(["-p", String(heldPort)], game, { HOSTNAME: "0.0.0.0" }),
    laken(["--version"], game),
    laken(["--hostname", "0.0.0.0"], game),
    node(["-e", forged], game),
  ]);
});

test("laken stops when another server holds its port on either loopback address, after naming what the env files may not set", () => {
  assert.deepEqual([held.status, held.stdout], [1, ""]);
  assert.deepEqual(held.stderr.split("\n"), [
    " ⚠ Ignored LAKEN_HOST_ENTRY (.env.local), NODE_OPTIONS (.env.local): from these files Laken takes only ANTHROPIC_API_KEY, OPENROUTER_API_KEY, LAKEN_MODEL, LAKEN_EXPORT_DIR, LAKEN_DATA_DIR.",
    ` ⨯ Port ${heldPort} is in use: another server answers at [::1]:${heldPort}, and localhost:${heldPort} would open it. Stop it, or pick a free port with -p.`,
    "",
  ]);
});

test("--version prints the package's version, and a wrong option says how to get help", async () => {
  const manifest: unknown = JSON.parse(await readFile(join(import.meta.dirname, "../package.json"), "utf8"));
  assert.ok(typeof manifest === "object" && manifest !== null && "version" in manifest);
  assert.deepEqual([version.status, version.stdout], [0, `${String(manifest.version)}\n`]);
  assert.equal(wrong.status, 1);
  assert.match(wrong.stderr, /Unknown option '--hostname'.* Run laken --help for the options\.\n$/);
});

test("on a Node older than 26, the bin says which version Laken needs and stops before loading anything", () => {
  assert.deepEqual([old.status, old.stdout, old.stderr], [1, "", "Laken needs Node.js 26 or later, and this is Node.js 24.11.0.\n"]);
});
