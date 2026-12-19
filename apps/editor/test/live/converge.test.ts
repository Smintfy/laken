import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChatTransport } from "ai";
import type { StudioUIMessage } from "../../src/lib/agent/tools.ts";
import { toSlotName } from "../../src/lib/board/doc.ts";
import type { Host } from "../../src/host/host.ts";
import { LiveRuns, LiveStore } from "../../src/lib/live/client.ts";
import type { Link } from "../../src/lib/live/client.ts";
import { opsBodySchema } from "../../src/lib/live/wire.ts";
import { random } from "../board/sessions.ts";
import { pause, say } from "../board/chat.ts";
import { AGENT, art, converged, direct, ready, when, world } from "./world.ts";

const faults = { cuts: 0, lost: 0, streams: 0 };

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

test("two tabs and an agent working at once all end on the host's board, and every model step survives", async () => {
  const checked = { runs: 0, nodes: 0, pages: 0 };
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
        if (target && next() < 0.5) { room.board.store.dispatch({ type: "node/move", id: target, position: { x: step * 7, y: 3 } }, AGENT); }
        else { room.board.store.addArt({ title: `agent ${step}`, source: "" }, AGENT); }
      } else {
        const tab = tabs[i];
        const { doc } = tab.getSnapshot();
        const nodes = Object.values(doc.nodes);
        const any = pick(nodes)?.id;
        const anyArt = pick(nodes.filter((n) => n.kind === "art"))?.id;
        const style = pick(nodes.filter((n) => n.kind === "style"))?.id;
        const page = pick(doc.pages)?.id;
        switch (Math.floor(next() * 19)) {
          case 12: tab.addPage(); break;
          case 13: if (page) { tab.switchPage(page); } break;
          case 14: if (page) { tab.dispatch({ type: "page/rename", id: page, title: `page ${step}` }); } break;
          case 15: if (page && doc.pages.length > 2) { tab.removePage(page); } break;
          case 16: if (any) { tab.moveToPage([any], next() < 0.8 ? page ?? null : null); } break;
          case 17: if (anyArt) { tab.setComponent(anyArt, next() < 0.7); } break;
          case 0: tab.addArt({ title: `art ${step}`, source: "" }); break;
          case 1: tab.addStyle(); break;
          case 2: if (any) { for (let k = 1; k <= 3; k++) { tab.dispatch({ type: "node/move", id: any, position: { x: step * 10 + k, y: k } }); } tab.seal(); } break;
          case 3: tab.dispatch({ type: "board/rename", title: `board ${step}` }); break;
          case 4: if (style) { tab.dispatch({ type: "style/patch", id: style, patch: { text: `look ${step}` } }); } break;
          case 5: if (any) { tab.duplicate([any]); } break;
          case 6: if (any) { tab.remove([any]); } break;
          case 7: tab.undo(); break;
          case 8: tab.redo(); break;
          case 9: case 18: runs[i].prompt(next() < 0.5 ? anyArt ?? null : null, { text: `draw ${step}`, variations: next() < 0.3 ? 2 : 1 }); break;
          case 10: if (nodes.length > 1) { tab.tidy(nodes.slice(0, 2).map((n) => n.id)); } break;
          default: tab.changeSlots([{ type: "slot/add", name: toSlotName(`s${step}`), kind: next() < 0.5 ? "art" : "sound" }]); break;
        }
      }
      await pause(Math.floor(next() * 3));
    }
    await converged(room, engine, tabs);
    const { nodes, pages } = room.board.store.getSnapshot().doc;
    checked.pages += pages.length - 1;
    for (const tab of tabs) { assert.ok(pages.some((p) => p.id === tab.getSnapshot().page), `seed ${seed}: a tab has a page of the board open`); }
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
  assert.ok(checked.runs >= 5 && checked.nodes >= 50 && checked.pages >= 3, `a test with something in it: ${JSON.stringify(checked)}`);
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
    const carried = path === "/ops" && opsBodySchema.parse(JSON.parse(String(init?.body))).ops.length > 0;
    if (carried && lost++ < 2) { throw new TypeError("the answer was lost"); }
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

test("what a tab selects reaches the host with no change sent, and the agent starts from it", async () => {
  const { host, project, room } = await world();
  const tab = new LiveStore(direct(host), "a", project);
  await ready(tab);
  const piece = tab.addArt({ title: "slime", source: art(1) });
  await tab.settled();
  tab.select([]);
  await tab.settled();
  tab.select([piece]);
  await tab.settled();
  assert.deepEqual(room.presence()?.view, { mode: "board", selected: [piece] });
  const agent = await host.desk.board();
  assert.deepEqual(agent.store.getSnapshot().view, { mode: "board", selected: [piece] });
  await tab.close();
  await host.close();
});

test("a field written again after a later command keeps its place: the command sees the value written before it", async () => {
  const { host, project, room } = await world();
  let held: PromiseWithResolvers<void> | null = null;
  const link: Link = async (path, init) => {
    if (path === "/ops") { await held?.promise; }
    return host.fetch(new Request(`http://laken.test${path}`, init));
  };
  const tab = new LiveStore(link, "a", project);
  await ready(tab);
  const style = tab.addStyle();
  await tab.settled();
  held = Promise.withResolvers();
  tab.dispatch({ type: "board/rename", title: "Garden" });
  tab.dispatch({ type: "style/patch", id: style, patch: { title: "first" } });
  const [copy] = tab.duplicate([style]);
  tab.dispatch({ type: "style/patch", id: style, patch: { title: "second" } });
  held.resolve();
  held = null;
  await tab.settled();
  const { nodes } = room.board.store.getSnapshot().doc;
  assert.deepEqual([style, copy].map((id) => nodes[id].kind === "style" && nodes[id].data.title), ["second", "first"]);
  await tab.close();
  await host.close();
});

test("a failed run the tab dismisses goes from the tab's runs, and the tab says so to its page", async () => {
  const { host, project } = await world({ transport: { sendMessages: async () => { throw new Error("no credits"); }, reconnectToStream: async () => null } });
  const tab = new LiveStore(direct(host), "a", project);
  await ready(tab);
  const runs = new LiveRuns(tab);
  const [made] = runs.prompt(null, { text: "a slime" });
  await when(() => runs.getSnapshot().get(made)?.state.status === "failed", [runs.subscribe]);
  runs.dismiss(made);
  const told = when(() => !runs.getSnapshot().has(made), [runs.subscribe]).then(() => "told");
  assert.equal(await Promise.race([told, pause(1000).then(() => "not told")]), "told");
  await tab.close();
  await host.close();
});

test("a failed run the tab retries runs again on the host on the same node, and ends done", async () => {
  const replies = [new Error("no credits"), say("Back.")];
  const transport: ChatTransport<StudioUIMessage> = {
    sendMessages: async () => {
      const reply = replies.shift() ?? new Error("no more replies");
      if (reply instanceof Error) { throw reply; }
      return new ReadableStream({ start: (controller) => { for (const chunk of reply) { controller.enqueue(chunk); } controller.close(); } });
    },
    reconnectToStream: async () => null,
  };
  const { host, project, room } = await world({ transport });
  const tab = new LiveStore(direct(host), "a", project);
  await ready(tab);
  const runs = new LiveRuns(tab);
  const [made] = runs.prompt(null, { text: "a slime" });
  await when(() => runs.getSnapshot().get(made)?.state.status === "failed", [runs.subscribe]);
  runs.retry(made, { text: "try again" });
  const node = () => room.board.store.getSnapshot().doc.nodes[made];
  await when(() => { const n = node(); return n?.kind === "art" && n.data.lastRun?.outcome === "done"; }, [room.board.store.subscribe]);
  const done = node();
  assert.deepEqual(done.kind === "art" && [Object.keys(room.board.store.getSnapshot().doc.nodes), done.data.turn.map((m) => [m.role, m.parts.map((p) => p.type)])], [
    [made],
    [["user", ["text"]], ["user", ["data-retry", "text"]], ["assistant", ["step-start", "text"]]],
  ]);
  await tab.close();
  await host.close();
});
