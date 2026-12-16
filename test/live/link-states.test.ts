// What a tab shows when it cannot work with the host: why the projects have not loaded yet, and a
// page that finds the host on a newer wire, which stops sending.
import assert from "node:assert/strict";
import { test } from "node:test";
import { LiveStore } from "../../src/lib/live/client.ts";
import type { Link } from "../../src/lib/live/client.ts";
import { LiveProjects } from "../../src/lib/live/projects.ts";
import type { LiveProjectsSnapshot } from "../../src/lib/live/projects.ts";
import { WIRE } from "../../src/lib/live/wire.ts";
import { inProcessClient } from "../engine/support/in-process.ts";
import { direct, ready, when, world } from "./world.ts";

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
