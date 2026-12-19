import assert from "node:assert/strict";
import { fork } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { existsSync, watch } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { toNodeId } from "../../src/lib/board/doc.ts";
import { projectIdSchema } from "../../src/lib/board/projects.ts";
import type { ProjectId } from "../../src/lib/board/projects.ts";
import { artStatus } from "../../src/lib/board/status.ts";
import { TOKEN_HEADER, hostMessageSchema } from "../../src/lib/host/protocol.ts";
import type { HostMessage } from "../../src/lib/host/protocol.ts";
import { LiveRuns, LiveStore } from "../../src/lib/live/client.ts";
import type { Link } from "../../src/lib/live/client.ts";
import { sseData } from "../steer/sse.ts";
import { soundChildrenOf } from "./children.ts";
import { art, ready, when } from "../live/world.ts";

const TOKEN = "a-token-for-the-test";
const root = await mkdtemp(join(tmpdir(), "laken-process-"));
after(() => rm(root, { recursive: true, force: true }));
const code = join(root, "code");
await mkdir(code);

let asks = 0;
const askListeners = new Set<() => void>();
const onAsk = (listener: () => void) => {
  askListeners.add(listener);
  return () => { askListeners.delete(listener); };
};
const upstream = createServer(() => {
  asks++;
  for (const listener of askListeners) { listener(); }
});
await new Promise<void>((done) => { upstream.listen(0, "127.0.0.1", done); });
const { port: upstreamPort } = z.object({ port: z.number() }).parse(upstream.address());
after(() => {
  upstream.closeAllConnections();
  upstream.close();
});

interface Started {
  data: string;
  child: ChildProcess;
  told: Promise<HostMessage>;
  exited: Promise<number | null>;
  output(): string;
}

const children: Array<{ child: ChildProcess; output(): string }> = [];
after(() => {
  for (const { child } of children) { child.kill("SIGKILL"); }
  for (const { output } of children) { assert.doesNotMatch(output(), /unhandled rejection/); }
});
const tabs: Array<LiveStore> = [];
after(() => Promise.all(tabs.map((tab) => tab.close())));

function open(port: number, session: string, project: ProjectId): LiveStore {
  const tab = new LiveStore(http(port), session, project);
  tabs.push(tab);
  return tab;
}

const deadline = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms).unref(); });

function start(data: string, env: Record<string, string> = {}): Started {
  const child = fork("src/host/main.ts", [], {
    execArgv: ["--experimental-import-text", "--disable-warning=ExperimentalWarning", "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON"],
    env: {
      PATH: process.env.PATH,
      NODE_ENV: "test",
      LAKEN_HOST_TOKEN: TOKEN,
      LAKEN_DATA_DIR: data,
      LAKEN_URL: "http://127.0.0.1:3999",
      ANTHROPIC_BASE_URL: `http://127.0.0.1:${upstreamPort}/v1`,
      ANTHROPIC_API_KEY: "not-a-key",
      ...env,
    },
    stdio: ["ignore", "pipe", "pipe", "ipc"],
  });
  let printed = "";
  child.stdout?.on("data", (chunk: Buffer) => { printed += chunk.toString(); });
  child.stderr?.on("data", (chunk: Buffer) => { printed += chunk.toString(); });
  const exited = new Promise<number | null>((resolve) => { child.once("exit", (code) => resolve(code)); });
  const told = new Promise<HostMessage>((resolve, reject) => {
    child.once("message", (message) => resolve(hostMessageSchema.parse(message)));
    void exited.then((code) => reject(new Error(`the host ended (${code}) before it served:\n${printed}`)));
  });
  const started = { data, child, told, exited, output: () => printed };
  children.push(started);
  return started;
}

async function served(started: Started): Promise<number> {
  const told = await started.told;
  assert.equal(told.type, "ready", started.output());
  return told.type === "ready" ? told.port : 0;
}

const http = (port: number): Link => (path, init) => {
  const headers = new Headers(init?.headers);
  headers.set(TOKEN_HEADER, TOKEN);
  return fetch(`http://127.0.0.1:${port}${path}`, { ...init, headers });
};

function status(port: number, headers: Record<string, string>): Promise<number | undefined> {
  return new Promise((resolve, reject) => {
    const asking = httpRequest({ host: "127.0.0.1", port, path: "/ask", method: "POST", headers }, (response) => {
      response.resume();
      resolve(response.statusCode);
    });
    asking.on("error", reject);
    asking.end(JSON.stringify({ kind: "create" }));
  });
}

async function firstProject(port: number): Promise<{ project: ProjectId; epoch: string }> {
  const response = await http(port)("/stream", {});
  assert.ok(response.body);
  const events = sseData(response.body);
  const { epoch } = z.object({ epoch: z.string() }).parse(JSON.parse((await events.next()).value ?? "null"));
  const { projects } = z.object({ projects: z.array(z.object({ id: projectIdSchema })) }).parse(JSON.parse((await events.next()).value ?? "null"));
  await events.return(undefined);
  return { project: projects[0].id, epoch };
}

async function mcp(port: number, name: string, args: object): Promise<string> {
  const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });
  const response = await http(port)("/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body });
  assert.ok(response.body);
  const first = await sseData(response.body).next();
  const { result } = z.object({ result: z.object({ content: z.array(z.object({ text: z.string() })) }) }).parse(JSON.parse(first.done === true ? "null" : first.value));
  return result.content[0].text;
}

const running = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

function written(dir: string, path: string): Promise<void> {
  if (existsSync(path)) { return Promise.resolve(); }
  const { promise, resolve } = Promise.withResolvers<void>();
  const watcher = watch(dir, { recursive: true }, () => {
    if (!existsSync(path)) { return; }
    watcher.close();
    resolve();
  });
  return promise;
}

let guarded: Started, second: Started, shared: Started, cut: Started, reloaded: Started;
before(async () => {
  [guarded, shared, cut, reloaded] = [start(join(root, "guarded")), start(join(root, "shared")), start(join(root, "cut")), start(join(root, "reloaded"), { LAKEN_WATCH: code })];
  await Promise.all([guarded, shared, cut, reloaded].map(served));
  second = start(guarded.data);
});

test("the host answers only with its token at its own address, a second host on its folder is told who holds it, and it ends with its server", async () => {
  const port = await served(guarded);
  const own = `127.0.0.1:${port}`;
  assert.deepEqual(
    [await status(port, { host: own }), await status(port, { host: own, [TOKEN_HEADER]: "wrong" }), await status(port, { host: `localhost:${port}`, [TOKEN_HEADER]: TOKEN }), await status(port, { host: own, [TOKEN_HEADER]: TOKEN })],
    [401, 401, 421, 200],
  );
  assert.deepEqual([await second.told, await second.exited], [{ type: "held", url: "http://127.0.0.1:3999" }, 0]);

  guarded.child.disconnect();
  assert.equal(await guarded.exited, 0);
  assert.equal(existsSync(join(guarded.data, "owner.json")), false, "the folder is free again");
});

test("two tabs over HTTP end on the same board, with a sound an agent wrote, which a host started again reads from disk; the host's sound child ends with it", async () => {
  const port = await served(shared);
  const { project } = await firstProject(port);
  const [a, b] = ["a", "b"].map((session) => open(port, session, project));
  await Promise.all([ready(a), ready(b)]);
  const piece = a.addArt({ title: "slime", source: art(1) });
  b.dispatch({ type: "board/rename", title: "Garden" });
  for (let x = 1; x <= 30; x++) { b.dispatch({ type: "node/move", id: piece, position: { x, y: 2 * x } }); }
  await Promise.all([a.settled(), b.settled()]);
  const built = () => {
    const node = a.getSnapshot().doc.nodes[piece];
    return node?.kind === "art" && node.data.preview !== null;
  };
  await Promise.race([when(() => built() && isDeepStrictEqual(a.getSnapshot().doc, b.getSnapshot().doc), [a.subscribe, b.subscribe]), deadline(15_000)]);
  const wrote = await mcp(port, "write_sound", { title: "hiss", definition: { source: { type: "noise" }, envelope: { decay: 0.1 }, gain: 0.3 } });
  const sound = toNodeId(/sound ([\da-f-]{36})/.exec(wrote)?.[1] ?? assert.fail(wrote));
  const renderers = soundChildrenOf(shared.child.pid);
  assert.equal(renderers.length, 1, "the host renders in one sound child");
  await Promise.race([when(() => isDeepStrictEqual(a.getSnapshot().doc, b.getSnapshot().doc) && a.getSnapshot().doc.nodes[sound] !== undefined, [a.subscribe, b.subscribe]), deadline(15_000)]);
  const card = a.getSnapshot().doc.nodes[sound];
  const take = card.kind === "sound" && card.data.take ? card.data.take.id : assert.fail("the sound holds a take");
  const heard = await a.soundOf(take);
  const board = a.getSnapshot().doc;
  assert.deepEqual(b.getSnapshot().doc, board);
  assert.deepEqual([board.title, board.nodes[piece].position, built()], ["Garden", { x: 30, y: 60 }, true]);
  await Promise.all([a.close(), b.close()]);
  shared.child.disconnect();
  assert.equal(await shared.exited, 0);
  assert.deepEqual(renderers.filter(running), [], "the sound child ended with the host");

  const again = start(shared.data);
  const later = open(await served(again), "c", project);
  await ready(later);
  assert.deepEqual(later.getSnapshot().doc, board);
  assert.deepEqual(await later.soundOf(take), heard, "the WAV read from disk is the one rendered");
  await later.close();
});

test("a run cut off by the host's death reads as interrupted when the host starts again", async () => {
  const port = await served(cut);
  const { project } = await firstProject(port);
  const tab = open(port, "a", project);
  await ready(tab);
  const before = asks;
  const [made] = new LiveRuns(tab).prompt(null, { text: "a slime" });
  await when(() => asks > before, [onAsk]);
  await written(cut.data, join(cut.data, "projects", project, "nodes", `${made}.json`));
  cut.child.kill("SIGKILL");
  await cut.exited;
  await tab.close();

  const again = start(cut.data);
  const later = open(await served(again), "b", project);
  await ready(later);
  const node = later.getSnapshot().doc.nodes[made];
  assert.ok(node?.kind === "art", "the prompted node is on disk");
  assert.equal(artStatus(node.data, new LiveRuns(later).getSnapshot().get(made)?.state).kind, "interrupted");
  await later.close();
});

test("an edit under a watched folder ends the host with 75 once no run works, its streams ended whole, and the next host is a new epoch", async () => {
  const port = await served(reloaded);
  const { project, epoch } = await firstProject(port);
  const tab = open(port, "a", project);
  await ready(tab);
  const watching = await http(port)(`/stream?project=${project}`, {});
  assert.ok(watching.body);
  const events = sseData(watching.body);
  await events.next();
  const runs = new LiveRuns(tab);
  const count = asks;
  const [made] = runs.prompt(null, { text: "a slime" });
  await when(() => runs.getSnapshot().get(made)?.state.status === "working" && asks > count, [runs.subscribe, onAsk]);
  await writeFile(join(code, "edited.ts"), "export {};\n");
  assert.equal(await Promise.race([reloaded.exited, deadline(1000).then(() => "still serving")]), "still serving", "the host waits for the run");
  runs.stop(made);
  assert.equal(await reloaded.exited, 75);
  assert.equal(await Array.fromAsync(events).then(() => "ended", (error: unknown) => `cut: ${String(error)}`), "ended", "the stream ends before the host exits, not cut by its exit");
  await tab.close();

  const again = start(reloaded.data, { LAKEN_WATCH: code });
  assert.notEqual((await firstProject(await served(again))).epoch, epoch);
});
