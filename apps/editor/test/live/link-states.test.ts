import assert from "node:assert/strict";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { createBoard } from "../../src/lib/board/board.ts";
import { serverImages } from "../../src/lib/agent/server-images.ts";
import { createHost } from "../../src/host/host.ts";
import type { Host } from "../../src/host/host.ts";
import { LiveStore } from "../../src/lib/live/client.ts";
import type { Link } from "../../src/lib/live/client.ts";
import { LiveProjects } from "../../src/lib/live/projects.ts";
import type { LiveProjectsSnapshot } from "../../src/lib/live/projects.ts";
import { WIRE } from "../../src/lib/live/wire.ts";
import { inProcessClient } from "../support/in-process.ts";
import { pause } from "../board/chat.ts";
import { direct, model, ready, when, world } from "./world.ts";
import { standInRenderer } from "../support/sound-stand-in.ts";

const client = inProcessClient().client;

test("a tab says why its projects have not loaded while it keeps asking, and opens them once the host answers", async () => {
  const { host, project } = await world();
  const answers: Array<() => Response> = [
    () => { throw new TypeError("Failed to fetch"); },
    () => Response.json({ error: "Your projects are open in Laken at http://127.0.0.1:3000." }, { status: 503 }),
  ];
  const link: Link = async (path, init) => answers.shift()?.() ?? direct(host)(path, init);
  const tab = new LiveProjects(link, { client, wanted: null });
  const seen: Array<LiveProjectsSnapshot> = [];
  const stop = tab.subscribe(() => seen.push(tab.getSnapshot()));
  await when(() => tab.getSnapshot().status === "open", [tab.subscribe]);
  stop();
  assert.deepEqual(seen.map((s) => (s.status === "loading" ? s.problem : s.current)), [
    "Laken's server cannot be reached.",
    "Your projects are open in Laken at http://127.0.0.1:3000.",
    project,
  ]);
  tab.close();
  await host.close();
});

test("a page that finds the host on a newer wire says so and sends nothing more", async () => {
  const { host, project } = await world();
  let sent = 0;
  let newer = false;
  const cuts: Array<() => void> = [];
  const link: Link = async (path, init) => {
    if (path === "/ops") { sent++; }
    const response = await direct(host)(path, init);
    if (!path.startsWith("/stream") || response.body === null) { return response; }
    const rewrite = newer;
    const body = response.body.pipeThrough(new TextDecoderStream()).pipeThrough(new TransformStream<string, string>({
      start: (controller) => { cuts.push(() => controller.error(new Error("the host restarted"))); },
      transform: (text, controller) => controller.enqueue(rewrite ? text.replace(`"wire":${WIRE}`, `"wire":${WIRE + 1}`) : text),
    })).pipeThrough(new TextEncoderStream());
    return new Response(body, response);
  };
  const tab = new LiveStore(link, "a", project);
  await ready(tab);
  newer = true;
  cuts.at(-1)?.();
  await when(() => tab.getSnapshot().outdated, [tab.subscribe]);
  sent = 0;
  tab.dispatch({ type: "board/rename", title: "Garden" });
  await tab.flush();
  assert.equal(sent, 0);
  await tab.close();
  await host.close();
});

test("a hidden tab's batch that meets a restarted host is sent once, then again after the new host's hello", async (t) => {
  const { host, project, folders } = await world();
  let target: Host = host;
  const posts: Array<number> = [];
  const listeners = new Set<() => void>();
  const posted = (listener: () => void) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  };
  const link: Link = async (path, init) => {
    const response = await direct(target)(path, init);
    if (path === "/ops") {
      posts.push(response.status);
      for (const listener of listeners) { listener(); }
    }
    return response;
  };
  const tab = new LiveStore(link, "a", project);
  t.after(async () => {
    await tab.close();
    await target.close();
  });
  await ready(tab);
  tab.setVisible(false);
  await host.close();
  target = createHost({ folders, makeBoard: (storage) => createBoard({ storage, client, renderer: standInRenderer().renderer, transport: model().transport, images: serverImages, lingerMs: 0 }) });
  tab.dispatch({ type: "board/rename", title: "Garden" });
  await when(() => posts.length === 1, [posted]);
  const again = await Promise.race([when(() => posts.length > 1, [posted]).then(() => "sent again"), pause(1500).then(() => "waits")]);
  assert.equal(again, "waits", "the batch waits for the new host's hello");
  tab.setVisible(true);
  await tab.settled();
  assert.deepEqual({ posts, title: tab.getSnapshot().doc.title }, { posts: [409, 200], title: "Garden" });
});

type Fate = "pass" | "drop" | "cut";

const settledOrStuck = (tab: LiveStore) => Promise.race([tab.settled(), new Promise<void>((resolve) => { setTimeout(resolve, 3000).unref(); })]);

function tapped(target: () => Host, on: { answer(status: number): void; event(text: string): Fate | Promise<Fate> }): Link {
  return async (path, init) => {
    const response = await direct(target())(path, init);
    if (path === "/ops") { on.answer(response.status); }
    if (!path.startsWith("/stream") || response.body === null) { return response; }
    const body = response.body.pipeThrough(new TextDecoderStream()).pipeThrough(new TransformStream<string, string>({
      transform: async (text, controller) => {
        const fate = await on.event(text);
        if (fate === "cut") { controller.error(new Error("the stream was cut")); }
        if (fate === "pass") { controller.enqueue(text); }
      },
    })).pipeThrough(new TextEncoderStream());
    return new Response(body, response);
  };
}

async function renamedJustBeforeARestart(t: TestContext, next: { answer(status: number): void; event(text: string): Fate | Promise<Fate> }): Promise<LiveStore> {
  const { host, project, folders, room } = await world();
  let target: Host = host;
  let restarted = false;
  const tab = new LiveStore(tapped(() => target, {
    answer: (status) => {
      if (!restarted) { throw new TypeError("the answer was lost"); }
      next.answer(status);
    },
    event: (text) => (restarted ? next.event(text) : text.includes(`"type":"delta"`) ? "drop" : "pass"),
  }), "a", project);
  t.after(async () => {
    await tab.close();
    await target.close();
  });
  await ready(tab);
  tab.dispatch({ type: "board/rename", title: "Garden" });
  await when(() => room.board.store.getSnapshot().doc.title === "Garden", [room.board.store.subscribe]);
  await host.close();
  target = createHost({ folders, makeBoard: (storage) => createBoard({ storage, client, renderer: standInRenderer().renderer, transport: model().transport, images: serverImages, lingerMs: 0 }) });
  restarted = true;
  return tab;
}

test("a tab whose stream breaks between a new host's hello and its board asks for the board again, and ends on it", async (t) => {
  let cut = false;
  const tab = await renamedJustBeforeARestart(t, {
    answer: () => undefined,
    event: (text) => {
      if (cut || !text.includes(`"type":"snapshot"`)) { return "pass"; }
      cut = true;
      return "cut";
    },
  });
  await settledOrStuck(tab);
  assert.deepEqual({ cut, title: tab.getSnapshot().doc.title }, { cut: true, title: "Garden" });
});

test("a tab keeps showing what its user typed while a new host's board is on the way, even once that host has answered the write", async (t) => {
  const answered = Promise.withResolvers<void>();
  const tab = await renamedJustBeforeARestart(t, {
    answer: (status) => { if (status === 200) { answered.resolve(); } },
    event: async (text): Promise<Fate> => {
      if (text.includes(`"type":"snapshot"`)) {
        await answered.promise;
        await pause(50);
      }
      return "pass";
    },
  });
  const shown: Array<string> = [tab.getSnapshot().doc.title];
  tab.subscribe(() => shown.push(tab.getSnapshot().doc.title));
  await settledOrStuck(tab);
  assert.deepEqual([...new Set(shown)], ["Garden"]);
});
