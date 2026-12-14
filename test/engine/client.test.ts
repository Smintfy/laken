import { test } from "node:test";
import assert from "node:assert/strict";
import { EngineCallError, EngineClient } from "../../src/lib/engine/runtime/client.ts";
import type { WorkerLike } from "../../src/lib/engine/runtime/client.ts";
import type { EngineCall, EngineMethod } from "../../src/lib/engine/runtime/protocol.ts";
import { Engine, dispatch } from "../../src/lib/engine/runtime/engine.ts";
import { errInfo } from "../../src/lib/engine/runtime/session.ts";

type Fake = WorkerLike & { terminated: boolean; ran: Array<EngineMethod> };

/**
 * Stands in for the Web Worker: the same dispatch as worker.ts, one call at a time, each taking
 * `ms`. A call whose method is in `hangOn` never answers, and neither does anything after it.
 */
function fakeWorker({ hangOn = [] as Array<EngineMethod>, ms = 0 } = {}): Fake {
  const engine = new Engine();
  let queue = Promise.resolve();
  const worker: Fake = {
    terminated: false,
    ran: [],
    onmessage: null,
    onerror: null,
    terminate() { this.terminated = true; },
    postMessage({ id, method, args }: EngineCall) {
      queue = queue.then(async () => {
        if (hangOn.includes(method)) { return new Promise<void>(() => {}); }
        await new Promise((resolve) => { setTimeout(resolve, ms); });
        if (worker.terminated) { return; }
        worker.ran.push(method);
        try {
          const value = dispatch(engine, { id, method, args });
          worker.onmessage?.(new MessageEvent("message", { data: { id, ok: true, value } }));
        } catch (error) {
          worker.onmessage?.(new MessageEvent("message", { data: { id, ok: false, error: errInfo(error) } }));
        }
      });
    },
  };
  return worker;
}

/** A client whose n-th worker is built from the n-th options, and the workers it spawned. */
function setup(options: Array<Parameters<typeof fakeWorker>[0]>, timeoutMs?: number) {
  const spawned: Array<Fake> = [];
  const client = new EngineClient(() => {
    const w = fakeWorker(options[Math.min(spawned.length, options.length - 1)]);
    spawned.push(w);
    return w;
  }, timeoutMs);
  return { client, spawned };
}

const A = `use("pico8")\nsprite("a", "8")`;

test("calls resolve with the engine's answers and reject with its errors", async () => {
  const { client } = setup([{}]);
  const state = await client.build(A);
  assert.equal(state.status === "loaded" && state.assets[0].name, "a");
  assert.equal(await client.ascii(A, "a"), "    0\n  0 8");
  await assert.rejects(client.ascii(A, "b"), (e: unknown) => e instanceof EngineCallError && e.message === "unknown asset 'b' (did you mean 'a'?)");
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
  await client.build(A);
  // Six calls of 15ms each: the last waits 75ms for its turn, well past the 40ms limit.
  const answers = await Promise.all(Array.from({ length: 6 }, () => client.ascii(A, "a")));
  assert.deepEqual(answers, Array(6).fill("    0\n  0 8"));
  assert.equal(spawned.length, 1);
  client.dispose();
});

test("when a call hangs, only it fails: the calls behind it run on a fresh worker and still answer", async () => {
  const { client, spawned } = setup([{ hangOn: ["exportAll"] }, {}], 30);
  await client.build(A);
  const stuck = client.exportAll(A);
  const behind = client.ascii(A, "a");
  await assert.rejects(stuck, /^EngineCallError: exportAll took longer than 0s and was stopped/);
  assert.equal(await behind, "    0\n  0 8");
  assert.deepEqual(spawned.map((w) => [w.terminated, w.ran]), [[true, ["build"]], [false, ["ascii"]]]);
  client.dispose();
});

test("a call after a restart still answers, with nothing rebuilt on its behalf", async () => {
  const { client, spawned } = setup([{ hangOn: ["preview"] }, {}], 20);
  await client.build(A);
  await assert.rejects(client.preview(A, "a"), /preview took longer/);
  assert.equal(await client.ascii(A, "a"), "    0\n  0 8");
  assert.equal((await client.asset(A, "a", false))?.w, 1);
  assert.deepEqual(spawned.map((w) => w.ran), [["build"], ["ascii", "asset"]]);
  client.dispose();
});

test("a worker crash fails the calls that were waiting on it", async () => {
  const { client, spawned } = setup([{ hangOn: ["ascii"] }]);
  const waiting = client.ascii(A, "a");
  spawned[0].onerror?.(new ErrorEvent("error", { message: "out of memory" }));
  await assert.rejects(waiting, /the engine crashed: out of memory/);
  assert.equal(spawned[0].terminated, true);
});

test("dispose fails what is waiting", async () => {
  const { client } = setup([{ hangOn: ["ascii"] }]);
  const waiting = client.ascii(A, "a");
  client.dispose();
  await assert.rejects(waiting, /the engine was shut down/);
});
