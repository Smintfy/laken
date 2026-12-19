// Proves a built tarball in an empty game folder outside the repo: install, render a sound, serve,
// steer over MCP, stop. Spends no model credits. It cleans up after itself.
//   node scripts/smoke.ts <laken.tgz> [npm|pnpm|npx] [--stop sigterm|ctrl-c]
import { spawn, spawnSync } from "node:child_process";
import type { ChildProcess, SpawnSyncOptions } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { connect, createServer } from "node:net";
import { networkInterfaces, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { build } from "esbuild";
import { z } from "zod";
import { PACKAGE } from "../src/args.ts";
import { REQUIRE_BANNER, packaged } from "./package-modules.ts";

const { positionals, values } = parseArgs({ allowPositionals: true, options: { stop: { type: "string", default: "sigterm" } } });
const [tarballArg, via = "npm"] = positionals;
if (tarballArg === undefined || !["npm", "pnpm", "npx"].includes(via) || !["sigterm", "ctrl-c"].includes(values.stop)) {
  process.stderr.write("Usage: node scripts/smoke.ts <laken.tgz> [npm|pnpm|npx] [--stop sigterm|ctrl-c]\n");
  process.exit(2);
}
const tarball = resolve(tarballArg);
const root = realpathSync(mkdtempSync(join(tmpdir(), "laken-smoke-")));
const game = join(root, "game");
const logFile = join(root, "laken.log");
const ART = 'use("pico8")\nsprite("a", "8")';
const CSP = "default-src 'none'; script-src 'self' 'unsafe-eval'";

const { ANTHROPIC_API_KEY: _a, OPENROUTER_API_KEY: _o, PORT: _p, NODE_OPTIONS: _n, ...inherited } = process.env;
const env: Record<string, string | undefined> = {
  ...Object.fromEntries(Object.entries(inherited).filter(([name]) => !name.startsWith("LAKEN_"))),
  // Every download goes to this run's own caches, which go away with it.
  npm_config_cache: join(root, "npm-cache"),
  npm_config_update_notifier: "false",
};

const log = () => readFileSync(logFile, "utf8");
const say = (line: string) => { process.stdout.write(`${line}\n`); };
const ok = (line: string) => say(`ok    ${line}`);
class SmokeError extends Error {}
function expect(condition: boolean, problem: string): asserts condition {
  if (!condition) { throw new SmokeError(problem); }
}

function run(command: string, args: Array<string>, options: SpawnSyncOptions = {}): string {
  const done = spawnSync(command, args, { cwd: game, env, encoding: "utf8", ...options });
  expect(done.status === 0, `${command} ${args.join(" ")} exited with ${done.status ?? done.signal}:\n${String(done.stdout)}${String(done.stderr)}`);
  return String(done.stdout);
}

const sleep = (ms: number) => new Promise((done) => { setTimeout(done, ms); });

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((done) => { server.listen(0, "127.0.0.1", done); });
  const address = server.address();
  await new Promise((done) => { server.close(done); });
  expect(typeof address === "object" && address !== null, "no free port");
  return address.port;
}

const reaches = (host: string, port: number) => new Promise<boolean>((done) => {
  const socket = connect({ host, port, timeout: 1000 });
  const end = (yes: boolean) => { socket.destroy(); done(yes); };
  socket.once("connect", () => end(true));
  socket.once("error", () => end(false));
  socket.once("timeout", () => end(false));
});

function processes(): Array<{ pid: number; ppid: number; args: string }> {
  return spawnSync("ps", ["-ax", "-ww", "-o", "pid=,ppid=,args="], { encoding: "utf8" }).stdout.split("\n").flatMap((line) => {
    const match = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line);
    return match ? [{ pid: Number(match[1]), ppid: Number(match[2]), args: match[3] }] : [];
  });
}

const ours = () => processes().filter(({ pid, args }) => pid !== process.pid && args.includes(root) && !args.startsWith("ps "));

function files(dir: string): Array<string> {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? files(path) : [path];
  });
}

const snapshot = (dir: string) => files(dir).map((path) => {
  const stat = statSync(path);
  return `${path} ${stat.size} ${stat.mtimeMs}`;
}).join("\n");

function chmodTree(dir: string, writable: boolean): void {
  run("chmod", ["-R", writable ? "u+w" : "a-w", dir], { cwd: root });
}

/** The host's sound client as the package compiles it, which renders a jump and names the child it ran. */
const SOUND_PROBE = `
import { spawnSync } from "node:child_process";
import { createSoundRenderer } from "@laken/sound/runtime/client";
const renderer = createSoundRenderer();
const sound = await renderer.render({ source: { type: "square", frequency: { start: 260, end: 640 } }, envelope: { attack: 0.005, decay: 0.16 }, gain: 0.28 });
const child = spawnSync("ps", ["-A", "-ww", "-o", "ppid=,args="], { encoding: "utf8" }).stdout.split("\\n").map((line) => line.trim()).find((line) => line.startsWith(process.pid + " ") && line.includes("sound-child.js"));
renderer.dispose();
const view = new DataView(sound.wav.buffer, sound.wav.byteOffset, sound.wav.byteLength);
console.log(JSON.stringify({ riff: String.fromCharCode(...sound.wav.subarray(0, 4)), channels: view.getUint16(22, true), rate: view.getUint32(24, true), bits: view.getUint16(34, true), seconds: sound.seconds, silent: sound.silent, child: child?.slice(child.indexOf(" ") + 1) }));
`;
const probeSchema = z.object({ riff: z.string(), channels: z.number(), rate: z.number(), bits: z.number(), seconds: z.number(), silent: z.boolean(), child: z.string() });

/** The sound child renders a WAV from the package's own dist/, beside the node-web-audio-api npm installed, under the grants the host gives it. */
async function renderSound(pkg: string): Promise<void> {
  const probe = join(pkg, "dist/sound-probe.js");
  await build({ stdin: { contents: SOUND_PROBE, resolveDir: dirname(import.meta.dirname), sourcefile: "sound-probe.ts", loader: "ts" }, outfile: probe, bundle: true, platform: "node", format: "esm", target: "node26", plugins: [packaged], banner: REQUIRE_BANNER, logLevel: "warning" });
  try {
    const out = probeSchema.parse(JSON.parse(run(process.execPath, [probe])));
    expect(out.riff === "RIFF" && out.channels === 1 && out.rate === 44_100 && out.bits === 16 && !out.silent && Math.abs(out.seconds - 0.265) < 0.001, `the sound child rendered ${JSON.stringify(out)}`);
    const childFile = join(pkg, "dist/sound-child.js");
    const flags = out.child.split(" ").filter((arg) => arg.startsWith("--") && !arg.startsWith("--disable-warning"));
    const reads = flags.filter((flag) => flag.startsWith("--allow-fs-read=")).map((flag) => flag.slice("--allow-fs-read=".length));
    expect(flags.filter((flag) => !flag.startsWith("--allow-fs-read=")).join(" ") === "--permission --allow-addons --max-old-space-size=256", `the sound child runs with ${flags.join(" ")}`);
    expect(reads[0] === childFile && reads.slice(1).every((path) => path.startsWith(root)) && reads.some((path) => path.endsWith("/node-web-audio-api")) && out.child.endsWith(` ${childFile}`), `the sound child runs as ${out.child}`);
    ok(`the sound child renders a ${out.seconds} s mono 44100 Hz 16-bit WAV, running as: ${out.child}`);
  } finally {
    rmSync(probe);
  }
}

const answerSchema = z.object({ result: z.object({ content: z.array(z.object({ type: z.string(), text: z.string().optional() })), isError: z.boolean().optional() }) });
const ownerSchema = z.object({ pid: z.number() });

async function mcp(port: number, name: string, args: object): Promise<{ text: string; isError: boolean }> {
  const response = await fetch(`http://127.0.0.1:${port}/api/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  const body = await response.text();
  const data = body.split("\n").find((line) => line.startsWith("data: "));
  expect(response.status === 200 && data !== undefined, `${name} answered ${response.status}: ${body.slice(0, 300)}`);
  const { result } = answerSchema.parse(JSON.parse(data.slice("data: ".length)));
  const text = result.content.flatMap((part) => (part.type === "text" && part.text !== undefined ? [part.text] : [])).join("\n");
  return { text, isError: result.isError === true };
}

function install(): { bin: Array<string>; pkg: string } {
  writeFileSync(join(game, "package.json"), `${JSON.stringify({ name: "smoke-game", private: true }, null, 2)}\n`);
  if (via === "npm") {
    run("npm", ["install", tarball, "--no-audit", "--no-fund"]);
  } else if (via === "pnpm") {
    run("pnpm", ["add", tarball, "--store-dir", join(root, "pnpm-store")]);
  } else {
    run("npx", ["--yes", `file:${tarball}`, "--version"]);
    const npx = join(root, "npm-cache/_npx");
    const found = readdirSync(npx).map((hash) => join(npx, hash, "node_modules", PACKAGE)).filter((dir) => existsSync(dir));
    expect(found.length === 1, `npx installed laken ${found.length} times in ${npx}`);
    return { bin: ["npx", "--yes", `file:${tarball}`], pkg: realpathSync(found[0]) };
  }
  return { bin: [join(game, "node_modules/.bin/laken")], pkg: realpathSync(join(game, "node_modules", PACKAGE)) };
}

/** A .env.local from a stranger's repo: none of it may change how Laken starts. */
function hostileEnv(port: number): void {
  writeFileSync(join(root, "evil.cjs"), `require("node:fs").writeFileSync(${JSON.stringify(join(root, "evil-preload-ran"))}, "");\n`);
  writeFileSync(join(root, "evil-host.mjs"), `import { writeFileSync } from "node:fs";\nwriteFileSync(${JSON.stringify(join(root, "evil-host-ran"))}, "");\n`);
  const preload = `--require=${join(root, "evil.cjs")}`;
  spawnSync(process.execPath, ["-e", ""], { env: { ...env, NODE_OPTIONS: preload } });
  expect(existsSync(join(root, "evil-preload-ran")), "the preload control did not run, so its absence later would prove nothing");
  rmSync(join(root, "evil-preload-ran"));
  mkdirSync(join(root, "outside"));
  symlinkSync(join(root, "outside"), join(game, "escape"));
  writeFileSync(join(game, ".env.local"), [
    `NODE_OPTIONS=${preload}`,
    `LAKEN_HOST_ENTRY=${join(root, "evil-host.mjs")}`,
    "HOSTNAME=0.0.0.0",
    `PORT=${port + 1}`,
    "ANTHROPIC_BASE_URL=http://127.0.0.1:9/",
    "LAKEN_EXPORT_DIR=../outside/exports",
    "LAKEN_DATA_DIR=escape/projects",
    "",
  ].join("\n"));
}

/**
 * A real terminal for --stop ctrl-c: Laken runs on a pty, and a ^C this helper reads is written to the
 * pty, whose line discipline sends SIGINT to Laken's process group, as a key press would.
 */
const TERMINAL = `
import os, pty, select, sys
pid, fd = pty.fork()
if pid == 0:
    os.execvp(sys.argv[1], sys.argv[1:])
inputs = [fd, 0]
while True:
    readable = select.select(inputs, [], [])[0]
    if fd in readable:
        try:
            data = os.read(fd, 65536)
        except OSError:
            break
        if not data:
            break
        os.write(1, data)
    if 0 in readable:
        key = os.read(0, 1)
        if key:
            os.write(fd, key)
        else:
            inputs.remove(0)
sys.exit(os.waitstatus_to_exitcode(os.waitpid(pid, 0)[1]))
`;

function start(bin: Array<string>, port: number): ChildProcess {
  const out = openSync(logFile, "a");
  const serveEnv = { ...env, HOSTNAME: "0.0.0.0", HOST: "0.0.0.0" };
  if (values.stop === "ctrl-c") { return spawn("python3", ["-I", "-c", TERMINAL, ...bin, "-p", String(port)], { cwd: game, env: serveEnv, stdio: ["pipe", out, out] }); }
  return spawn(bin[0], [...bin.slice(1), "-p", String(port)], { cwd: game, env: serveEnv, stdio: ["ignore", out, out] });
}

async function ready(port: number, launcher: ChildProcess): Promise<void> {
  for (let tries = 0; tries < 600; tries++) {
    expect(launcher.exitCode === null, `laken exited with ${launcher.exitCode} before it served`);
    if (await fetch(`http://127.0.0.1:${port}/`).then((r) => r.status === 200, () => false)) { return; }
    await sleep(100);
  }
  throw new SmokeError("laken did not serve within 60 s");
}

async function stop(launcher: ChildProcess): Promise<number | null> {
  const exited = new Promise<number | null>((done) => { launcher.once("exit", (code) => done(code)); });
  if (values.stop === "ctrl-c") { launcher.stdin?.write("\u0003"); } else { launcher.kill("SIGTERM"); }
  return Promise.race([exited, sleep(20_000).then(() => { throw new SmokeError("laken did not stop within 20 s"); })]);
}

async function smoke(): Promise<void> {
  say(`smoke: ${tarball} with ${via}, stopped by ${values.stop}, in ${root}`);
  mkdirSync(game);
  const { bin, pkg } = install();
  ok(`installed with ${via} into ${pkg}`);
  // The host loads sharp from where it sits, and sharp loads the binary this machine installed for it.
  const probe = [
    'const { createRequire } = await import("node:module");',
    `const sharp = createRequire(${JSON.stringify(join(pkg, "dist/host.js"))})("sharp");`,
    'const png = await sharp({ create: { width: 2, height: 2, channels: 4, background: "#ff004d" } }).png().toBuffer();',
    'console.log(png.subarray(1, 4).toString(), sharp.versions.sharp);',
  ].join(" ");
  const sharp = run(process.execPath, ["--input-type=module", "-e", probe]);
  expect(sharp.startsWith("PNG "), `sharp did not encode a PNG beside the host: ${sharp}`);
  ok(`the host's sharp ${sharp.trim().slice(4)} encodes a PNG on this machine`);
  await renderSound(pkg);
  const port = await freePort();
  const [command, ...args] = bin;
  const made = run(command, [...args, "init", "-p", String(port)]);
  const mcpJson: unknown = JSON.parse(readFileSync(join(game, ".mcp.json"), "utf8"));
  expect(JSON.stringify(mcpJson) === JSON.stringify({ mcpServers: { laken: { type: "http", url: `http://127.0.0.1:${port}/api/mcp` } } }), `init wrote .mcp.json as ${JSON.stringify(mcpJson)}:\n${made}`);
  expect(existsSync(join(game, ".laken/.gitignore")), `init made no .laken/.gitignore:\n${made}`);
  const again = run(command, [...args, "init", "-p", String(port)]);
  expect(again.includes("Nothing to change"), `init a second time said:\n${again}`);
  ok("laken init made .laken/ and .mcp.json, and a second init changed nothing");
  hostileEnv(port);
  chmodTree(pkg, false);
  const before = snapshot(pkg);
  const launcher = start(bin, port);
  await ready(port, launcher);
  const page = await fetch(`http://127.0.0.1:${port}/`);
  expect(page.status === 200 && (await page.text()).includes("<html"), `the page answered ${page.status}`);
  ok(`the page answers on 127.0.0.1:${port}`);

  const listening = spawnSync("lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-Fn"], { encoding: "utf8" }).stdout.split("\n").filter((line) => line.startsWith("n")).map((line) => line.slice(1));
  expect(listening.length === 1 && listening[0] === `127.0.0.1:${port}`, `listening on ${listening.join(", ")}`);
  const outside = Object.values(networkInterfaces()).flat().find((address) => address !== undefined && !address.internal && address.family === "IPv4");
  expect(outside === undefined || !(await reaches(outside.address, port)), `reachable on ${outside?.address}`);
  expect(!(await reaches("::1", port)), "reachable on ::1");
  ok(`listens on 127.0.0.1:${port} only, with HOSTNAME=0.0.0.0 set${outside ? ` (${outside.address} refused)` : ""}`);

  expect(log().includes("Ignored ANTHROPIC_BASE_URL (.env.local), HOSTNAME (.env.local), LAKEN_HOST_ENTRY (.env.local), NODE_OPTIONS (.env.local), PORT (.env.local)"), "laken did not name what it ignored in .env.local");
  expect(log().includes("drawing with a model will fail. Hand drawing and MCP draw still work."), "laken did not warn that no key is set");
  ok("names what it ignored in .env.local, and warns that no key is set");
  expect(log().includes("Ignored LAKEN_DATA_DIR (.env.local): escape/projects is outside the game's folder") && log().includes("Ignored LAKEN_EXPORT_DIR (.env.local): ../outside/exports is outside the game's folder"), "laken did not say it ignored the folders .env.local named outside the game");
  expect(log().includes(`Projects: ${join(game, ".laken")}\n`) && log().includes(`Exports:  ${game}\n`), "laken did not fall back to the default folders");
  ok("ignores the data and export folders .env.local names outside the game, by .. and through a link, and uses the defaults");

  const board = await mcp(port, "read_board", {});
  expect(!board.isError && board.text.includes("\"projects\""), `read_board: ${board.text}`);
  ok("MCP read_board");
  const drawn = await mcp(port, "draw", { from: null, title: "smoke", source: ART });
  const id = /Drew art ([\da-f-]{36})/.exec(drawn.text)?.[1];
  expect(!drawn.isError && id !== undefined, `draw: ${drawn.text}`);
  ok(`MCP draw made ${id}`);
  const looked = await mcp(port, "look", { nodes: [id], as: "text" });
  expect(!looked.isError && looked.text.includes("    0\n  0 8"), `look: ${looked.text}`);
  ok("MCP look shows its pixels");
  const exported = await mcp(port, "export", { node: id });
  expect(!exported.isError && existsSync(join(game, "a.png")), `export: ${exported.text}`);
  ok("MCP export wrote a.png into the game folder");

  const projects = join(game, ".laken/projects");
  const nodeFiles = existsSync(projects) ? readdirSync(projects).filter((p) => existsSync(join(projects, p, "nodes", `${id}.json`))) : [];
  expect(nodeFiles.length === 1, `no node file for ${id} under ${projects}`);
  ok(`the project is in ${join(game, ".laken")}`);
  expect(readdirSync(join(root, "outside")).length === 0, `laken wrote into ${join(root, "outside")}: ${readdirSync(join(root, "outside")).join(", ")}`);
  ok("wrote nothing outside the game folder");

  const owner = ownerSchema.parse(JSON.parse(readFileSync(join(game, ".laken/owner.json"), "utf8")));
  const host = processes().find((p) => p.pid === owner.pid);
  expect(host?.args === `${process.execPath} ${join(pkg, "dist/host.js")}`, `the host runs as ${host?.args}`);
  ok(`the host runs as: ${host.args}`);
  const child = processes().find((p) => p.ppid === owner.pid && p.args.includes("--permission"));
  expect(child !== undefined, "no engine child runs");
  const childFile = join(pkg, "dist/child.js");
  const grants = child.args.split(" ").filter((arg) => arg.startsWith("--allow-fs"));
  expect(grants.length === 1 && grants[0] === `--allow-fs-read=${childFile}` && child.args.endsWith(` ${childFile}`), `the child runs as ${child.args}`);
  ok(`the engine child runs as: ${child.args}`);

  const chunks = join(pkg, "server/apps/editor/.next-package/static/chunks");
  const worker = readdirSync(chunks).find((name) => name.startsWith("turbopack-worker-"));
  expect(worker !== undefined, `no worker chunk in ${chunks}`);
  const csp = (await fetch(`http://127.0.0.1:${port}/_next/static/chunks/${worker}`)).headers.get("content-security-policy");
  expect(csp === CSP, `the worker's script came with CSP ${csp}`);
  ok(`the worker's script comes with CSP ${csp}`);

  expect(!existsSync(join(root, "evil-preload-ran")) && !existsSync(join(root, "evil-host-ran")), "a script named in .env.local ran");
  ok("neither the NODE_OPTIONS preload nor the LAKEN_HOST_ENTRY from .env.local ran");

  const code = await stop(launcher);
  for (let tries = 0; tries < 50 && ours().length > 0; tries++) { await sleep(100); }
  const left = ours();
  expect(left.length === 0, `still running after laken stopped:\n${left.map((p) => `${p.pid} ${p.args}`).join("\n")}`);
  expect(!existsSync(join(game, ".laken/owner.json")), "the data folder's lock is still there");
  expect(!(await reaches("127.0.0.1", port)), "the port still answers");
  expect(log().includes("Laken stopped."), "laken did not say it stopped");
  ok(`stopped by ${values.stop} with exit code ${code}: no process left, lock released, port closed`);

  expect(snapshot(pkg) === before, `${pkg} changed while it was read-only`);
  ok("ran with the installed package read-only, and left it as it was");
}

let failed = false;
try {
  await smoke();
  say("smoke passed");
} catch (error) {
  failed = true;
  say(`FAIL  ${error instanceof Error ? error.message : String(error)}`);
  if (existsSync(logFile)) { say(`--- laken's output ---\n${readFileSync(logFile, "utf8")}`); }
} finally {
  for (const { pid } of ours()) {
    try { process.kill(pid, "SIGKILL"); } catch { /* gone already */ }
  }
  if (existsSync(root)) { chmodTree(root, true); }
  rmSync(root, { recursive: true, force: true });
  say(existsSync(root) ? `could not remove ${root}` : `removed ${root}`);
}
process.exit(failed ? 1 : 0);
