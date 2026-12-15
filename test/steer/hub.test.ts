import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCall, toTabSchema } from "../../src/lib/steer/contract.ts";
import type { SteerResult } from "../../src/lib/steer/contract.ts";
import { createHub } from "../../src/lib/steer/hub.ts";
import type { Hub } from "../../src/lib/steer/hub.ts";

const READ = parseCall({ tool: "read_board", input: {} });
const LOOK = parseCall({ tool: "look", input: { nodes: ["slime"], wait_seconds: 0 } });
const BOARD: SteerResult = { content: [{ type: "text", text: `Board "Untitled": no nodes yet. Saved.\nNothing is selected.` }] };

const live = () => new AbortController().signal;

/** A tab on the hub's stream: `next` reads the next call sent down it, `close` drops the stream as a closed tab does. */
function tab(hub: Hub) {
  const response = hub.connect(new Request("http://localhost:3001/api/steer"));
  if (!response.body) { throw new Error("the stream has no body"); }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffered = "";
  async function next() {
    for (;;) {
      const end = buffered.indexOf("\n\n");
      if (end >= 0) {
        const frame = buffered.slice(0, end);
        buffered = buffered.slice(end + 2);
        if (frame.startsWith("data: ")) { return toTabSchema.parse(JSON.parse(frame.slice("data: ".length))); }
        continue;
      }
      const { value, done } = await reader.read();
      if (done) { throw new Error("the stream ended"); }
      buffered += decoder.decode(value, { stream: true });
    }
  }
  return { response, next, close: () => reader.cancel() };
}

const answer = (hub: Hub, id: string, result: SteerResult) => hub.receive(JSON.stringify({ id, result })).status;

test("with no tab, a call waits a moment for one and then says so", async () => {
  const hub = createHub({ tabWaitMs: 20 });
  assert.deepEqual(await hub.call(READ, live()), { ok: false, reason: "no-tab" });
});

test("a call made before the tab connects goes down its stream, and the tab's answer settles it", async () => {
  const hub = createHub({ tabWaitMs: 1000 });
  const outcome = hub.call(LOOK, live());
  const steering = tab(hub);
  assert.deepEqual([steering.response.status, steering.response.headers.get("content-type")], [200, "text/event-stream"]);
  const { id, call } = await steering.next();
  assert.deepEqual(call, { tool: "look", input: { nodes: ["slime"], wait_seconds: 0 } });
  assert.equal(answer(hub, id, BOARD), 204);
  assert.deepEqual(await outcome, { ok: true, result: BOARD });
  await steering.close();
});

test("a new tab takes the slot: the calls the old one held are lost, and the next call goes to the new one", async () => {
  const hub = createHub();
  const first = tab(hub);
  const lost = hub.call(READ, live());
  await first.next();
  const second = tab(hub);
  assert.deepEqual(await lost, { ok: false, reason: "tab-lost" });
  const outcome = hub.call(READ, live());
  const { id } = await second.next();
  answer(hub, id, BOARD);
  assert.deepEqual(await outcome, { ok: true, result: BOARD });
  await Promise.all([first.close(), second.close()]);
});

test("a tab that closes loses the calls it held, and frees the slot", async () => {
  const hub = createHub({ tabWaitMs: 20 });
  const steering = tab(hub);
  const lost = hub.call(READ, live());
  await steering.next();
  await steering.close();
  assert.deepEqual(await lost, { ok: false, reason: "tab-lost" });
  assert.deepEqual(await hub.call(READ, live()), { ok: false, reason: "no-tab" });
});

test("a tab that never answers times out after the call's wait and the margin; its late answer is dropped", async () => {
  const hub = createHub({ marginMs: 20 });
  const steering = tab(hub);
  const outcome = hub.call(LOOK, live());
  const { id } = await steering.next();
  assert.deepEqual(await outcome, { ok: false, reason: "timeout" });
  assert.equal(answer(hub, id, BOARD), 204);
  assert.equal(answer(hub, crypto.randomUUID(), BOARD), 204);
  assert.deepEqual([hub.receive("not json").status, hub.receive(JSON.stringify({ id, result: "done" })).status], [400, 400]);
  await steering.close();
});

test("a call whose request is aborted settles as cancelled, before and after it reaches the tab", async () => {
  const hub = createHub();
  const steering = tab(hub);
  const stop = new AbortController();
  const outcome = hub.call(READ, stop.signal);
  const { id } = await steering.next();
  stop.abort();
  assert.deepEqual(await outcome, { ok: false, reason: "cancelled" });
  assert.equal(answer(hub, id, BOARD), 204);
  assert.deepEqual(await hub.call(READ, stop.signal), { ok: false, reason: "cancelled" });
  await steering.close();
});
