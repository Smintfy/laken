import { test } from "node:test";
import assert from "node:assert/strict";
import { PxlCallError, PxlClient, type WorkerLike } from "../../src/lib/pxl/runtime/client.ts";
import type { PxlCall, PxlMethod } from "../../src/lib/pxl/runtime/protocol.ts";
import { Session, errInfo } from "../../src/lib/pxl/runtime/session.ts";

type Fake = WorkerLike & { terminated: boolean; ran: PxlMethod[] };

/**
 * Stands in for the Web Worker: the same dispatch as worker.ts, one call at a time, each taking
 * `ms`. A call whose method is in `hangOn` never answers, and neither does anything after it.
 */
function fakeWorker({ hangOn = [] as PxlMethod[], ms = 0 } = {}): Fake {
  const session = new Session();
  let queue = Promise.resolve();
  const worker: Fake = {
    terminated: false,
    ran: [],
    onmessage: null,
    onerror: null,
    terminate() { this.terminated = true; },
    postMessage({ id, method, args }: PxlCall) {
      queue = queue.then(async () => {
        if (hangOn.includes(method)) return new Promise<void>(() => {});
        await new Promise((r) => setTimeout(r, ms));
        if (worker.terminated) return;
        worker.ran.push(method);
        try {
          const value = (session[method] as (...a: unknown[]) => never).apply(session, args);
          worker.onmessage?.({ data: { id, ok: true, value } });
        } catch (e) {
          worker.onmessage?.({ data: { id, ok: false, error: errInfo(e) } });
        }
      });
    },
  };
  return worker;
}

/** A client whose n-th worker is built from the n-th options, and the workers it spawned. */
function setup(options: Parameters<typeof fakeWorker>[0][], timeoutMs?: number) {
  const spawned: Fake[] = [];
  const client = new PxlClient(() => {
    const w = fakeWorker(options[Math.min(spawned.length, options.length - 1)]);
    spawned.push(w);
    return w;
  }, timeoutMs);
  return { client, spawned };
}

test("calls resolve with the engine's answers and reject with its errors", async () => {
  const { client } = setup([{}]);
  const state = await client.build(`use("pico8")\nsprite("a", "8")`);
  assert.equal(state.status === "loaded" && state.assets[0].name, "a");
  assert.equal(await client.ascii("a"), "    0\n  0 8");
  await assert.rejects(client.ascii("b"), (e: unknown) => e instanceof PxlCallError && e.message === "unknown asset 'b' (did you mean 'a'?)");
  client.dispose();
});

test("a build that never answers is stopped and reported; the next call gets a fresh worker", async () => {
  const { client, spawned } = setup([{ hangOn: ["build"] }, {}], 20);
  const hung = await client.build("while (true) {}");
  assert.deepEqual(hung, {
    status: "failed", ms: 0, logs: [],
    error: { message: "build took longer than 0s and was stopped. Look for a loop that never ends, or a canvas or count that is far too large.", loc: undefined },
  });
  const state = await client.build(`sprite("a", "8")`);
  assert.equal(state.status, "loaded");
  assert.deepEqual(spawned.map((w) => w.terminated), [true, false]);
  client.dispose();
});

test("the time limit is per call, not per wait in the queue", async () => {
  const { client, spawned } = setup([{ ms: 15 }], 40);
  await client.build(`use("pico8")\nsprite("a", "8")`);
  // Six calls of 15ms each: the last waits 75ms for its turn, well past the 40ms limit.
  const answers = await Promise.all(Array.from({ length: 6 }, () => client.ascii("a")));
  assert.deepEqual(answers, Array(6).fill("    0\n  0 8"));
  assert.equal(spawned.length, 1);
  client.dispose();
});

test("when a call hangs, only it fails: the calls behind it run on a fresh worker with the last build restored", async () => {
  const { client, spawned } = setup([{ hangOn: ["exportAll"] }, {}], 30);
  await client.build(`use("pico8")\nsprite("a", "8")`);
  const stuck = client.exportAll();
  const behind = client.ascii("a");
  await assert.rejects(stuck, /^PxlCallError: exportAll took longer than 0s and was stopped/);
  assert.equal(await behind, "    0\n  0 8");
  assert.deepEqual(spawned.map((w) => [w.terminated, w.ran]), [[true, ["build"]], [false, ["build", "ascii"]]]);
  client.dispose();
});

test("a restored build that hangs is not restored again", async () => {
  // Worker 1 builds, then hangs on ascii. Worker 2 hangs on the restore build. Worker 3 is healthy.
  const { client, spawned } = setup([{ hangOn: ["ascii"] }, { hangOn: ["build"] }, {}], 20);
  await client.build(`use("pico8")\nsprite("a", "8")`);
  const stuck = client.ascii("a");
  const behind = client.preview("a");
  await assert.rejects(stuck, /ascii took longer/);
  await assert.rejects(behind, /art\.px\.js has not built successfully yet/);
  assert.deepEqual(spawned.map((w) => w.ran), [["build"], [], ["preview"]]);
  client.dispose();
});

test("a call that hangs with nothing queued behind it still leaves the last build in place for the next call", async () => {
  const { client, spawned } = setup([{ hangOn: ["preview"] }, {}], 20);
  await client.build(`use("pico8")\nsprite("a", "8")`);
  await assert.rejects(client.preview("a"), /preview took longer/);
  assert.equal(await client.ascii("a"), "    0\n  0 8");
  assert.deepEqual((await client.asset("a", false))?.w, 1);
  assert.deepEqual(spawned.map((w) => w.ran), [["build"], ["build", "ascii", "asset"]]);
  client.dispose();
});

test("after a build hangs the engine holds no build, not the one before it", async () => {
  const { client, spawned } = setup([{ hangOn: [] }, { hangOn: [] }], 20);
  await client.build(`use("pico8")\nsprite("a", "8")`);
  // The second build never answers; a thumbnail request is already queued behind it.
  spawned[0].postMessage = () => {};
  const hung = client.build("while (true) {}");
  const behind = client.ascii("a");
  assert.equal((await hung).status, "failed");
  await assert.rejects(behind, /art\.px\.js has not built successfully yet/);
  await assert.rejects(client.ascii("a"), /art\.px\.js has not built successfully yet/);
  assert.deepEqual(spawned.map((w) => w.ran), [["build"], ["ascii", "ascii"]]);
  client.dispose();
});

test("a worker crash fails the calls that were waiting on it", async () => {
  const { client, spawned } = setup([{ hangOn: ["ascii"] }]);
  const waiting = client.ascii("a");
  spawned[0].onerror?.({ message: "out of memory" });
  await assert.rejects(waiting, /the engine crashed: out of memory/);
  assert.equal(spawned[0].terminated, true);
});

test("dispose fails what is waiting", async () => {
  const { client } = setup([{ hangOn: ["ascii"] }]);
  const waiting = client.ascii("a");
  client.dispose();
  await assert.rejects(waiting, /the engine was shut down/);
});
