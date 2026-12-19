import assert from "node:assert/strict";
import { fork, spawnSync } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { z } from "zod";
import { names } from "../../src/host/disk.ts";
import { own } from "../../src/host/owner.ts";
import type { Owned } from "../../src/host/owner.ts";

const root = await mkdtemp(join(tmpdir(), "laken-owner-"));
after(() => rm(root, { recursive: true, force: true }));

const HOSTS = 12;
const ROUNDS = 6;
const START_IN_MS = 700;
const GAP_THAT_LETS_ONE_HOST_REMOVE_AS_ANOTHER_LINKS_MS = 0.1;
const A_HOST_THAT_DIED = spawnSync(process.execPath, ["-e", ""]).pid;

const hosts: Array<ChildProcess> = [];
after(() => { for (const host of hosts) { host.kill("SIGKILL"); } });

function startAt(data: string, at: number): { pid: number | undefined; said: Promise<string> } {
  const host = fork("test/host/own-at.ts", [data, String(at)], { execArgv: ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON"], stdio: ["ignore", "ignore", "pipe", "ipc"] });
  hosts.push(host);
  let printed = "";
  host.stderr?.on("data", (chunk: Buffer) => { printed += chunk.toString(); });
  const said = new Promise<string>((resolve) => {
    host.once("message", (kind) => resolve(String(kind)));
    host.once("exit", (code) => resolve(`ended (${code}): ${printed}`));
  });
  return { pid: host.pid, said };
}

async function leftByADeadOwner(name: string): Promise<string> {
  const data = join(root, name);
  await mkdir(data);
  await writeFile(join(data, "owner.json"), JSON.stringify({ pid: A_HOST_THAT_DIED, url: "http://127.0.0.1:1", root: data, started: 1 }));
  return data;
}

const ownerPid = async (data: string) => z.object({ pid: z.number() }).parse(JSON.parse(await readFile(join(data, "owner.json"), "utf8"))).pid;

interface Round {
  said: Array<string>;
  owners: Array<number | undefined>;
  record: number;
}

const rounds: Array<Round> = [];
const held = join(root, "held");
let first: Owned;
let second: string;
before(async () => {
  for (let round = 0; round < ROUNDS; round++) {
    const data = await leftByADeadOwner(`round-${round}`);
    const at = Date.now() + START_IN_MS;
    const started = Array.from({ length: HOSTS }, (_, i) => startAt(data, at + i * GAP_THAT_LETS_ONE_HOST_REMOVE_AS_ANOTHER_LINKS_MS));
    const said = await Promise.all(started.map((host) => host.said));
    rounds.push({ said: said.toSorted(), owners: started.filter((_, i) => said[i] === "owned").map((host) => host.pid), record: await ownerPid(data) });
    for (const host of hosts.splice(0)) { host.kill("SIGKILL"); }
  }
  first = await own(held, "http://127.0.0.1:2");
  second = await startAt(held, 0).said;
});

test("of the hosts that start within a millisecond on a folder whose owner died, one takes it and the others are told it is held", () => {
  const oneOwner = { said: [...Array.from({ length: HOSTS - 1 }, () => "held"), "owned"] };
  assert.deepEqual(rounds.map(({ said, owners, record }) => ({ said, owner: owners.length === 1 && owners[0] === record })), rounds.map(() => ({ ...oneOwner, owner: true })));
});

test("a host that died while it took a folder over does not keep the next host out, and nothing of either is left once that host lets go", async () => {
  const data = await leftByADeadOwner("died-taking-over");
  await mkdir(join(data, "owner.taking.tmp"));
  await writeFile(join(data, "owner.taking.tmp", `${A_HOST_THAT_DIED}-1.json`), JSON.stringify({ pid: A_HOST_THAT_DIED, url: "http://127.0.0.1:1", root: data, started: 1 }));
  const owned = await own(data, "http://127.0.0.1:2");
  assert.deepEqual([owned.kind, await ownerPid(data), existsSync(join(data, "owner.taking.tmp"))], ["owned", process.pid, false]);
  if (owned.kind === "owned") { await owned.release(); }
  assert.deepEqual(await names(data), []);
});

test("a host is told who holds a folder that a running host owns, and a record that is not one is taken over", async () => {
  assert.deepEqual([first.kind, second], ["owned", "held"]);
  if (first.kind === "owned") { await first.release(); }
  await writeFile(join(held, "owner.json"), "{ not a record");
  assert.deepEqual([(await own(held, "http://127.0.0.1:3")).kind, await ownerPid(held)], ["owned", process.pid]);
});
