// A host that closes, as it does when the code changes: no op it acked is lost, and a reload waits
// for every answer in flight. A stream ends when its request ends, even before it opens, and when the host closes.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createBoard } from "../../src/lib/board/board.ts";
import { newNodeId } from "../../src/lib/board/doc.ts";
import { serverImages } from "../../src/lib/agent/server-images.ts";
import { createHost } from "../../src/host/host.ts";
import { CLOSING_HEADER } from "../../src/lib/host/protocol.ts";
import { toWire } from "../../src/lib/live/wire.ts";
import { pause } from "../board/chat.ts";
import { inProcessClient } from "../engine/support/in-process.ts";
import { AGENT, model, world } from "./world.ts";

/** A POST whose body arrives only when `send` is called, as a slow request's does. */
function slowPost(path: string) {
  const body = Promise.withResolvers<string>();
  // Node needs `duplex` for a streamed body; TypeScript's DOM types lack it, so the init is not a literal.
  const init = {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: new ReadableStream<Uint8Array>({
      pull: async (controller) => {
        controller.enqueue(new TextEncoder().encode(await body.promise));
        controller.close();
      },
    }),
    duplex: "half",
  };
  const request = new Request(`http://laken.test${path}`, init);
  return { request, send: (value: unknown) => body.resolve(JSON.stringify(value)) };
}

/** Whether `promise` has settled once pending callbacks have run. */
async function settled(promise: Promise<unknown>): Promise<boolean> {
  let done = false;
  void promise.then(() => { done = true; });
  await new Promise((resolve) => { setImmediate(resolve); });
  return done;
}

/** Reads a stream until `word` has come; `end` then settles once the stream ends. */
async function joined(answer: Response, word: string): Promise<{ end: Promise<string> }> {
  const reader = answer.body?.getReader();
  assert.ok(reader, "a stream");
  const decoder = new TextDecoder();
  let text = "";
  while (!text.includes(word)) {
    const { done, value } = await reader.read();
    assert.equal(done, false, `the stream ended before ${word}`);
    text += decoder.decode(value, { stream: true });
  }
  const drain = async (): Promise<string> => ((await reader.read()).done ? "ended" : await drain());
  return { end: drain() };
}

test("ops that reach a host once it closes are refused for the next host, so none it acked is lost", async () => {
  const { host, project, folders } = await world();
  const style = newNodeId();
  const late = slowPost("/ops");
  const answered = host.fetch(late.request);
  const closed = host.close();
  const presence = { page: AGENT.page, view: AGENT.view, sight: AGENT.sight, viewport: null };
  late.send({ session: "tab", project, epoch: host.epoch, presence, ops: [{ seq: 1, at: presence, kind: "addStyle", id: style }] });
  const answer = await answered;
  await closed;
  assert.deepEqual({ status: answer.status, closing: answer.headers.get(CLOSING_HEADER) }, { status: 503, closing: "1" });

  const next = createHost({ folders, makeBoard: (storage) => createBoard({ storage, client: inProcessClient().client, transport: model().transport, images: serverImages, lingerMs: 0 }) });
  const room = await next.room(project);
  assert.equal(style in room.board.store.getSnapshot().doc.nodes, false, "the refused op did nothing");
  const after = await host.fetch(new Request("http://laken.test/ask", { method: "POST", body: toWire({ kind: "projects" }) }));
  assert.deepEqual({ status: after.status, closing: after.headers.get(CLOSING_HEADER) }, { status: 503, closing: "1" }, "a closed host refuses what comes after");
  await next.close();
});

test("a reload waits for an ask and an MCP tool call in flight, and for the tool's answer to be read", async () => {
  const { host } = await world();
  const asked = slowPost("/ask");
  const answered = host.fetch(asked.request);
  assert.equal(await settled(host.idle()), false, "an ask in flight holds the reload");
  asked.send({ kind: "projects" });
  assert.equal((await answered).status, 200);
  assert.equal(await settled(host.idle()), true, "nothing in flight");

  const call = await host.fetch(new Request("http://laken.test/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "read_board", arguments: {} } }),
  }));
  assert.equal(await settled(host.idle()), false, "a tool call whose answer is unread holds the reload");
  assert.match(await call.text(), /"result"/);
  assert.equal(await settled(host.idle()), true, "the answer was read");
  await host.close();
});

test("a stream whose request ends before the stream opens ends too, with or without a node's turn", async () => {
  const { host, project } = await world();
  for (const path of [`/stream?project=${project}`, `/stream?project=${project}&turn=${newNodeId()}`]) {
    const gone = new AbortController();
    const answered = host.fetch(new Request(`http://laken.test${path}`, { signal: gone.signal }));
    gone.abort();
    const read = (await answered).text().then(() => "ended");
    assert.equal(await Promise.race([read, pause(1000).then(() => "still open")]), "ended", path);
  }
  await host.close();
});

test("a host that closes ends the streams still open, so each tab reconnects to the next host", async () => {
  const { host, project } = await world();
  const events = await joined(await host.fetch(new Request(`http://laken.test/stream?project=${project}`)), `"projects"`);
  const turn = await joined(await host.fetch(new Request(`http://laken.test/stream?project=${project}&turn=${newNodeId()}`)), `"turn"`);
  await host.close();
  const ends = [events.end, turn.end].map((end) => Promise.race([end, pause(1000).then(() => "still open")]));
  assert.deepEqual(await Promise.all(ends), ["ended", "ended"]);
});
