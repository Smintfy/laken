import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { isDeepStrictEqual } from "node:util";
import type { ChatTransport, UIMessageChunk } from "ai";
import type { StudioUIMessage } from "../../src/lib/agent/tools.ts";
import { createBoard } from "../../src/lib/board/board.ts";
import { lightDoc } from "../../src/lib/board/delta.ts";
import { toSlotName } from "../../src/lib/board/doc.ts";
import { FIRST_SIGHT } from "../../src/lib/board/store.ts";
import type { Asker } from "../../src/lib/board/store.ts";
import { BOARD_VIEW } from "../../src/lib/board/view.ts";
import { createHost } from "../../src/host/host.ts";
import type { Host } from "../../src/host/host.ts";
import { fileProjects } from "../../src/host/projects.ts";
import { LiveRuns, LiveStore } from "../../src/lib/live/client.ts";
import type { Link } from "../../src/lib/live/client.ts";
import { random } from "../board/sessions.ts";
import { pause, say, writeArt } from "../board/chat.ts";
import { inProcessClient } from "../engine/support/in-process.ts";

const root = await mkdtemp(join(tmpdir(), "laken-live-"));
after(() => rm(root, { recursive: true, force: true }));
let worlds = 0;

const AGENT: Asker = { by: { kind: "agent" }, view: BOARD_VIEW, sight: FIRST_SIGHT };
const art = (n: number) => `use("pico8")\nsprite("slime", "${"123456789abcdef"[n % 15]}b\\nb8")`;

/**
 * A model that draws once and then says so: each node's first request writes art, and the next
 * ends the turn. `wrote` keeps the art each node was given. A request for a node in `hold` waits
 * until the node is let go.
 */
function model() {
  const wrote = new Map<string, string>();
  const asked = new Map<string, number>();
  const held = new Map<string, PromiseWithResolvers<void>>();
  let n = 0;
  const transport: ChatTransport<StudioUIMessage> = {
    sendMessages: async ({ chatId, messages }) => {
      asked.set(chatId, (asked.get(chatId) ?? 0) + 1);
      await held.get(chatId)?.promise;
      const last = messages.at(-1);
      let reply: Array<UIMessageChunk>;
      if (last?.role === "user") {
        const source = art(n++);
        wrote.set(chatId, source);
        reply = writeArt(source);
      } else {
        reply = say(`Drew ${chatId}.`);
      }
      return new ReadableStream({ start: (controller) => { for (const chunk of reply) { controller.enqueue(chunk); } controller.close(); } });
    },
    reconnectToStream: async () => null,
  };
  const hold = (id: string) => { held.set(id, Promise.withResolvers()); };
  const release = (id: string) => held.get(id)?.resolve();
  return { transport, wrote, asked, hold, release };
}

async function world() {
  const folders = fileProjects(join(root, `w${worlds++}`));
  const drawer = model();
  const engine = inProcessClient();
  const host = createHost({ folders, makeBoard: (storage) => createBoard({ storage, client: engine.client, transport: drawer.transport, lingerMs: 0 }) });
  const [{ id: project }] = await host.projects();
  const room = await host.room(project);
  return { host, project, room, drawer, engine };
}

const direct = (host: Host): Link => (path, init) => host.fetch(new Request(`http://laken.test${path}`, init));

/** What the faulty links did, over the whole run. */
const faults = { cuts: 0, lost: 0, streams: 0 };

/** A link that is slow by up to `delay` ms each way, cuts the stream now and then, and loses some answers to ops after the host carried them out. */
function faulty(host: Host, next: () => number, { delay = 4, cut = 0.02, lose = 0.1 } = {}): Link {
  return async (path, init) => {
    await pause(Math.floor(next() * delay));
    const response = await host.fetch(new Request(`http://laken.test${path}`, init));
    if (path.startsWith("/stream") && response.body) {
      faults.streams++;
      const body = response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
        async transform(chunk, controller) {
          await pause(Math.floor(next() * delay));
          if (next() < cut) {
            faults.cuts++;
            controller.error(new Error("the stream was cut"));
            return;
          }
          controller.enqueue(chunk);
        },
      }));
      return new Response(body, response);
    }
    if (path === "/ops" && next() < lose) {
      faults.lost++;
      throw new TypeError("the answer was lost");
    }
    await pause(Math.floor(next() * delay));
    return response;
  };
}

type Subscribe = (listener: () => void) => () => void;

/** Resolves once `done` holds, checked again whenever one of `sources` changes. */
function when(done: () => boolean, sources: ReadonlyArray<Subscribe>): Promise<void> {
  if (done()) { return Promise.resolve(); }
  const { promise, resolve } = Promise.withResolvers<void>();
  const stops = sources.map((subscribe) => subscribe(() => {
    if (!done()) { return; }
    for (const stop of stops) { stop(); }
    resolve();
  }));
  return promise;
}

/** Waits until no run works, every build is done, and each tab shows the host's board. */
async function converged(room: Awaited<ReturnType<typeof world>>["room"], engine: ReturnType<typeof inProcessClient>, tabs: ReadonlyArray<LiveStore>): Promise<void> {
  await when(() => room.board.runs.getSnapshot().size === 0, [room.board.runs.subscribe]);
  await engine.idle();
  await room.board.store.flush();
  for (const tab of tabs) { await tab.settled(); }
  const host = () => lightDoc(room.board.store.getSnapshot().doc);
  // Past the wait, the assertion shows how a tab differs.
  await Promise.race([when(() => tabs.every((tab) => isDeepStrictEqual(tab.getSnapshot().doc, host())), [room.board.store.subscribe, ...tabs.map((tab) => tab.subscribe)]), pause(10_000)]);
  for (const [i, tab] of tabs.entries()) { assert.deepEqual(tab.getSnapshot().doc, host(), `tab ${i}`); }
}

const ready = (tab: LiveStore) => when(() => tab.getSnapshot().ready, [tab.subscribe]);

test("two tabs and an agent working at once all end on the host's board, and every model step survives", async () => {
  const checked = { runs: 0, nodes: 0 };
  for (let seed = 1; seed <= 5; seed++) {
    const { host, project, room, drawer, engine } = await world();
    const next = random(seed * 31);
    const tabs = ["a", "b"].map((session) => new LiveStore(faulty(host, next), session, project));
    const runs = tabs.map((tab) => new LiveRuns(tab));
    await Promise.all(tabs.map(ready));
    const pick = <T>(items: ReadonlyArray<T>): T | undefined => items[Math.floor(next() * items.length)];
    for (let step = 0; step < 60; step++) {
      const i = Math.floor(next() * 3);
      if (i === 2) {
        const target = pick(Object.values(room.board.store.getSnapshot().doc.nodes))?.id;
        try {
          if (target && next() < 0.5) { room.board.store.dispatch({ type: "node/move", id: target, position: { x: step * 7, y: 3 } }, AGENT); }
          else { room.board.store.addArt({ title: `agent ${step}`, source: "" }, AGENT); }
        } catch { /* a stale target, as an agent can have */ }
      } else {
        const tab = tabs[i];
        const { doc } = tab.getSnapshot();
        const nodes = Object.values(doc.nodes);
        const any = pick(nodes)?.id;
        const anyArt = pick(nodes.filter((n) => n.kind === "art"))?.id;
        const style = pick(nodes.filter((n) => n.kind === "style"))?.id;
        switch (Math.floor(next() * 12)) {
          case 0: tab.addArt({ title: `art ${step}`, source: "" }); break;
          case 1: tab.addStyle(); break;
          case 2: if (any) { for (let k = 1; k <= 3; k++) { tab.dispatch({ type: "node/move", id: any, position: { x: step * 10 + k, y: k } }); } tab.seal(); } break;
          case 3: tab.dispatch({ type: "board/rename", title: `board ${step}` }); break;
          case 4: if (style) { tab.dispatch({ type: "style/patch", id: style, patch: { text: `look ${step}` } }); } break;
          case 5: if (any) { tab.duplicate([any]); } break;
          case 6: if (any) { tab.remove([any]); } break;
          case 7: tab.undo(); break;
          case 8: tab.redo(); break;
          case 9: runs[i].prompt(next() < 0.5 ? anyArt ?? null : null, { text: `draw ${step}`, variations: next() < 0.3 ? 2 : 1 }); break;
          case 10: if (nodes.length > 1) { tab.tidy(nodes.slice(0, 2).map((n) => n.id)); } break;
          default: tab.changeSlots([{ type: "slot/add", name: toSlotName(`s${step}`) }]); break;
        }
      }
      await pause(Math.floor(next() * 3));
    }
    await converged(room, engine, tabs);
    const { nodes } = room.board.store.getSnapshot().doc;
    // A copy of a node the model drew has its run too; the model drew only the nodes it was asked for.
    const drawn = Object.values(nodes).filter((node) => node.kind === "art" && node.data.lastRun?.outcome === "done" && drawer.wrote.has(node.id));
    checked.runs += drawn.length;
    checked.nodes += Object.keys(nodes).length;
    for (const node of drawn) {
      if (node.kind !== "art") { continue; }
      assert.equal(node.data.source, drawer.wrote.get(node.id), `seed ${seed}: ${node.id} keeps the art the model wrote`);
      assert.notEqual(node.data.preview, null, `seed ${seed}: ${node.id} has a preview`);
      assert.deepEqual(node.data.turn.map((m) => m.role), ["user", "assistant"], `seed ${seed}: ${node.id} keeps its turn`);
    }
    for (const tab of tabs) { await tab.close(); }
    await host.close();
  }
  assert.ok(checked.runs >= 10 && checked.nodes >= 50, `a test with something in it: ${JSON.stringify(checked)}`);
  assert.ok(faults.cuts >= 5 && faults.lost >= 5, `faults that happened: ${JSON.stringify(faults)}`);
});

test("a drag during a run keeps the preview the run made, and the drag", async () => {
  const { host, project, room, drawer, engine } = await world();
  const tab = new LiveStore(direct(host), "a", project);
  await ready(tab);
  const [made] = new LiveRuns(tab).prompt(null, { text: "a slime" });
  drawer.hold(made);
  await tab.settled();
  for (let x = 1; x <= 20; x++) { tab.dispatch({ type: "node/move", id: made, position: { x, y: 2 * x } }); }
  drawer.release(made);
  for (let x = 21; x <= 40; x++) {
    tab.dispatch({ type: "node/move", id: made, position: { x, y: 2 * x } });
    await pause(1);
  }
  await converged(room, engine, [tab]);
  const node = room.board.store.getSnapshot().doc.nodes[made];
  assert.equal(node.kind === "art" && node.data.source, drawer.wrote.get(made));
  assert.deepEqual([node.position, node.kind === "art" && node.data.preview !== null], [{ x: 40, y: 80 }, true]);
  await tab.close();
  await host.close();
});

test("a prompt whose answer was lost is sent again, and runs once", async () => {
  const { host, project, room, drawer, engine } = await world();
  let lost = 0;
  const link: Link = async (path, init) => {
    const response = await host.fetch(new Request(`http://laken.test${path}`, init));
    if (path === "/ops" && lost++ < 2) { throw new TypeError("the answer was lost"); }
    return response;
  };
  const tab = new LiveStore(link, "a", project);
  await ready(tab);
  const [made] = new LiveRuns(tab).prompt(null, { text: "a slime" });
  await converged(room, engine, [tab]);
  assert.equal(lost, 3);
  assert.deepEqual([Object.keys(room.board.store.getSnapshot().doc.nodes), drawer.asked.get(made)], [[made], 2]);
  assert.deepEqual(tab.refusals(), []);
  await tab.close();
  await host.close();
});

test("undo in one tab takes back another tab's duplicate, and keeps the art written since", async () => {
  const { host, project, room, engine } = await world();
  const [a, b] = ["a", "b"].map((session) => new LiveStore(direct(host), session, project));
  await Promise.all([a, b].map(ready));
  const piece = a.addArt({ title: "slime", source: art(1) });
  await a.settled();
  a.seal();
  const [copy] = a.duplicate([piece]);
  await a.settled();
  await b.settled();
  const lease = room.board.studios.acquire(piece);
  await lease.studio.apply(art(2), "model");
  lease.release();
  b.undo();
  await converged(room, engine, [a, b]);
  const { nodes } = room.board.store.getSnapshot().doc;
  assert.deepEqual([Object.keys(nodes), nodes[piece].kind === "art" && nodes[piece].data.source], [[piece], art(2)]);
  assert.deepEqual(a.getSnapshot().view, { mode: "board", selected: [] }, `${copy} is gone from the view of the tab that made it`);
  for (const tab of [a, b]) { await tab.close(); }
  await host.close();
});

test("a run keeps going when its tab closes, and a tab that joins later sees how it ended", async () => {
  const { host, project, room, drawer, engine } = await world();
  const tab = new LiveStore(direct(host), "a", project);
  await ready(tab);
  const [made] = new LiveRuns(tab).prompt(null, { text: "a slime" });
  drawer.hold(made);
  await tab.settled();
  await tab.close();
  drawer.release(made);
  await when(() => room.board.runs.getSnapshot().size === 0, [room.board.runs.subscribe]);
  await engine.idle();
  const later = new LiveStore(direct(host), "c", project);
  await ready(later);
  await converged(room, engine, [later]);
  const node = later.getSnapshot().doc.nodes[made];
  assert.ok(node.kind === "art");
  assert.deepEqual([node.data.lastRun?.outcome, node.data.digest.reply, node.data.source, node.data.preview !== null], ["done", `Drew ${made}.`, drawer.wrote.get(made), true]);
  await later.close();
  await host.close();
});

test("a tab that missed deltas while its stream was down catches up from the ones the host kept", async () => {
  const { host, project, room, engine } = await world();
  let streams = 0;
  let snapshots = 0;
  const open: { cut?: AbortController } = {};
  const link: Link = async (path, init) => {
    if (!path.startsWith("/stream")) { return direct(host)(path, init); }
    streams++;
    const response = await direct(host)(path, init);
    const local = new AbortController();
    open.cut = local;
    const body = response.body?.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        if (new TextDecoder().decode(chunk).includes('"type":"snapshot"')) { snapshots++; }
        controller.enqueue(chunk);
      },
    }), { signal: local.signal });
    return new Response(body, response);
  };
  const tab = new LiveStore(link, "a", project);
  await ready(tab);
  open.cut?.abort();
  for (let k = 0; k < 5; k++) { room.board.store.addArt({ title: `agent ${k}`, source: "" }, AGENT); }
  await converged(room, engine, [tab]);
  assert.deepEqual({ streams, snapshots }, { streams: 2, snapshots: 1 });
  await tab.close();
  await host.close();
});
