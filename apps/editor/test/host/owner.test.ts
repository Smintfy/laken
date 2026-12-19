import assert from "node:assert/strict";
import { fork, spawnSync } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { z } from "zod";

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
before(async () => {
  for (let round = 0; round < ROUNDS; round++) {
    const data = await leftByADeadOwner(`round-${round}`);
    const at = Date.now() + START_IN_MS;
    const started = Array.from({ length: HOSTS }, (_, i) => startAt(data, at + i * GAP_THAT_LETS_ONE_HOST_REMOVE_AS_ANOTHER_LINKS_MS));
    const said = await Promise.all(started.map((host) => host.said));
    rounds.push({ said: said.toSorted(), owners: started.filter((_, i) => said[i] === "owned").map((host) => host.pid), record: await ownerPid(data) });
    for (const host of hosts.splice(0)) { host.kill("SIGKILL"); }
  }
});

test("of the hosts that start within a millisecond on a folder whose owner died, one takes it and the others are told it is held", () => {
  const oneOwner = { said: [...Array.from({ length: HOSTS - 1 }, () => "held"), "owned"] };
  assert.deepEqual(rounds.map(({ said, owners, record }) => ({ said, owner: owners.length === 1 && owners[0] === record })), rounds.map(() => ({ ...oneOwner, owner: true })));
});
