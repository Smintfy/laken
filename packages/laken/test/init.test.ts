import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, test } from "node:test";
import { LAKEN_GITIGNORE } from "../src/setup.ts";

const MAIN = join(import.meta.dirname, "../src/main.ts");
// The user's own git settings, such as a global ignore file, stay out of the test.
const GIT_ENV = { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };

const run = (command: string, args: Array<string>, cwd: string) => new Promise<{ status: number; out: string }>((resolve) => {
  const { PORT: _port, ...inherited } = process.env;
  execFile(command, args, { cwd, env: { ...inherited, ...GIT_ENV }, encoding: "utf8" }, (error, stdout, stderr) => {
    resolve({ status: error === null ? 0 : typeof error.code === "number" ? error.code : -1, out: stdout + stderr });
  });
});
const init = (cwd: string, ...args: Array<string>) => run(process.execPath, ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", MAIN, "init", ...args], cwd);

async function tree(dir: string): Promise<Array<string>> {
  const entries = await readdir(dir, { withFileTypes: true, recursive: true });
  return Promise.all(entries.filter((e) => e.isFile()).map(async (e) => {
    const path = join(e.parentPath, e.name);
    return `${path} ${(await stat(path)).mtimeMs} ${await readFile(path, "utf8")}`;
  }));
}

const root = await mkdtemp(join(tmpdir(), "laken-init-"));
after(() => rm(root, { recursive: true, force: true }));
const game = join(root, "game");
const broken = join(root, "broken");
const OTHER = { mcpServers: { github: { type: "http", url: "https://example.test/mcp" } }, note: "kept" };
const BROKEN = "{ \"mcpServers\": { \"github\": { } ,, } }\n";

let first: { status: number; out: string };
let second: { status: number; out: string };
let refused: { status: number; out: string };
let afterFirst: Array<string>;
let afterSecond: Array<string>;
let untracked: Array<string>;

// One of each kind of file the host writes under .laken (apps/editor/src/host/disk.ts, projects.ts, owner.ts).
const WRITTEN = [
  "owner.json", "owner.4242.tmp", "owner.4242.taking.tmp/4242-1700000000000.json", "owner.taking.tmp/4242-1700000000000.json", "desk.json", "adopted.json", "trash/p-1700000000000/project.json",
  "projects/p/project.json", "projects/p/view.json", "projects/p/slots.json", "projects/p/journal.json",
  "projects/p/nodes/n.json", "projects/p/nodes/n.json.b1.tmp", "projects/p/turns/t.json", "projects/.q.u1.tmp/project.json",
];

before(async () => {
  await mkdir(game);
  await mkdir(broken);
  await run("git", ["init", "-q"], game);
  await writeFile(join(game, ".mcp.json"), `${JSON.stringify(OTHER, null, 2)}\n`);
  await writeFile(join(game, ".env.local"), "ANTHROPIC_API_KEY=sk-test\n");
  await writeFile(join(broken, ".mcp.json"), BROKEN);
  first = await init(game, "-p", "4100");
  afterFirst = await tree(game).then((files) => files.filter((f) => !f.includes("/.git/")));
  second = await init(game, "-p", "4100");
  afterSecond = await tree(game).then((files) => files.filter((f) => !f.includes("/.git/")));
  refused = await init(broken);
  for (const file of WRITTEN) {
    await mkdir(dirname(join(game, ".laken", file)), { recursive: true });
    await writeFile(join(game, ".laken", file), "{}");
  }
  untracked = (await run("git", ["status", "--porcelain", "--untracked-files=all", "--", ".laken"], game)).out.trim().split("\n").map((line) => line.slice(3));
});

test("init makes .laken with its .gitignore, adds Laken to .mcp.json beside the other servers, and says what comes next", async () => {
  assert.equal(first.status, 0, first.out);
  assert.equal(await readFile(join(game, ".laken/.gitignore"), "utf8"), LAKEN_GITIGNORE);
  assert.deepEqual(JSON.parse(await readFile(join(game, ".mcp.json"), "utf8")), { ...OTHER, mcpServers: { ...OTHER.mcpServers, laken: { type: "http", url: "http://127.0.0.1:4100/api/mcp" } } });
  assert.match(first.out, /Added the laken server in .*\.mcp\.json: http:\/\/127\.0\.0\.1:4100\/api\/mcp/);
  assert.match(first.out, /Put your Anthropic API key in .*\.env\.local, as ANTHROPIC_API_KEY=/);
  assert.match(first.out, /Run npx @smintfy\/laken -p 4100 in this folder/);
  assert.match(first.out, /git would commit \.env\.local, which holds your API key\. Add \.env\.local to your \.gitignore\./);
});

test("init a second time changes nothing", () => {
  assert.equal(second.status, 0, second.out);
  assert.match(second.out, /Nothing to change: /);
  assert.deepEqual(afterSecond, afterFirst);
});

test("a .mcp.json that is not JSON is left alone, and nothing is made", async () => {
  assert.equal(refused.status, 1);
  assert.match(refused.out, /Left .*\.mcp\.json as it is: it is not valid JSON \(.*\)\. Fix it and run laken init again, or add this server to its mcpServers yourself: "laken": \{ "type": "http", "url": "http:\/\/127\.0\.0\.1:3217\/api\/mcp" \}/);
  assert.equal(await readFile(join(broken, ".mcp.json"), "utf8"), BROKEN);
  assert.deepEqual(await readdir(broken), [".mcp.json"]);
});

test("git sees the projects in .laken, and none of the files Laken keeps for this machine", () => {
  assert.deepEqual(untracked.toSorted(), [".laken/.gitignore", ".laken/projects/p/nodes/n.json", ".laken/projects/p/project.json", ".laken/projects/p/slots.json", ".laken/projects/p/turns/t.json"]);
});
