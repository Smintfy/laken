import { test } from "node:test";
import assert from "node:assert/strict";
import type { BoardStorage } from "../../src/lib/board/storage.ts";
import { AgentStore } from "../../src/lib/board/agent-board.ts";
import { BoardStore } from "../../src/lib/board/store.ts";
import { Studios } from "../../src/lib/board/studios.ts";
import { inProcessClient } from "../engine/support/in-process.ts";
import { artData } from "./support.ts";

const pause = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms); });
const until = async (done: () => boolean) => { while (!done()) { await pause(2); } };

async function setup(lingerMs = 20) {
  const storage: BoardStorage = { load: async () => null, write: async () => {} };
  const store = new BoardStore(storage);
  const { client, calls } = inProcessClient();
  const studios = new Studios(store, client, lingerMs);
  await until(() => store.getSnapshot().ready);
  return { store: new AgentStore(store), studios, calls };
}

test("a node that has never been built is built without anyone asking", async () => {
  const { store, calls } = await setup();
  const id = store.addArt({ title: "dot", source: `use("pico8")\nsprite("dot", "8")` });
  await until(() => artData(store.getSnapshot().doc, id).preview !== null);
  const { built, preview } = artData(store.getSnapshot().doc, id);
  assert.deepEqual([built, preview?.asset], [{ assets: 1, errors: 0 }, "dot"]);
  assert.deepEqual(calls.map(([method]) => method), ["build", "exportAsset"]);
});

test("a studio outlives its last lease briefly, then is disposed", async (t) => {
  const { store, studios } = await setup();
  const id = store.addArt({ title: "dot", source: `sprite("dot", "8")` });
  await until(() => artData(store.getSnapshot().doc, id).built !== null);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const first = studios.acquire(id);
  first.release();
  first.release();
  const again = studios.acquire(id);
  assert.equal(again.studio, first.studio, "coming back within the delay keeps the studio");
  again.release();
  t.mock.timers.tick(20);
  const later = studios.acquire(id);
  assert.notEqual(later.studio, first.studio);
  first.studio.edit("written after dispose");
  assert.equal(artData(store.getSnapshot().doc, id).source, `sprite("dot", "8")`);
  later.release();
});
