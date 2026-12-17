import assert from "node:assert/strict";
import { test } from "node:test";
import { z } from "zod";
import type { ChatTransport, UIMessageChunk } from "ai";
import type { StudioUIMessage } from "../../src/lib/agent/tools.ts";
import { LiveRuns, LiveStore } from "../../src/lib/live/client.ts";
import { applyTurn, shapeOf, turnPatch } from "../../src/lib/live/turn.ts";
import { fromWire, liveEventSchema, toWire } from "../../src/lib/live/wire.ts";
import { random } from "../board/sessions.ts";
import { direct, ready, when, world } from "./world.ts";

const user = (id: string, text: string): StudioUIMessage => ({ id, role: "user", parts: [{ type: "text", text }] });

test("a tab that applies each patch ends with the turn the host has, through every way a turn grows", () => {
  for (let seed = 1; seed <= 20; seed++) {
    const next = random(seed);
    const host: Array<StudioUIMessage> = [];
    let tab: Array<StudioUIMessage> = [];
    let shape = shapeOf([]);
    for (let step = 0; step < 60; step++) {
      const roll = next();
      const last = host.at(-1);
      if (roll < 0.15 || last === undefined) {
        host.push(user(`u${step}`, `prompt ${step}`));
      } else if (roll < 0.3) {
        host.push({ id: `a${step}`, role: "assistant", parts: [{ type: "text", text: "", state: "streaming" }] });
      } else if (roll < 0.6) {
        const parts = [...last.parts];
        const end = parts.at(-1);
        if (end?.type === "text") { parts[parts.length - 1] = { ...end, text: `${end.text}${step} ` }; } else { parts.push({ type: "text", text: `${step}` }); }
        host[host.length - 1] = { ...last, parts };
      } else if (roll < 0.8) {
        host[host.length - 1] = { ...last, parts: [...last.parts, { type: "reasoning", text: `why ${step}`, state: "done" }] };
      } else if (roll < 0.9) {
        host.pop();
      } else {
        host[host.length - 1] = { ...last, metadata: { usage: { input: step, output: 1, cacheRead: 0, cacheWrite: 0 } } };
      }
      const sent = turnPatch(shape, host);
      if (sent === null) { continue; }
      shape = sent.shape;
      const event = fromWire(toWire({ type: "turn", reading: true, ...sent.patch }), liveEventSchema);
      assert.ok(event.type === "turn");
      tab = applyTurn(tab, event);
      assert.deepEqual(tab, host, `seed ${seed} step ${step}`);
    }
  }
});

test("a token added to the last part sends only that part, and an unchanged turn sends nothing", () => {
  const image = { type: "text" as const, text: "x".repeat(10_000) };
  const was: Array<StudioUIMessage> = [user("u", "a slime"), { id: "a", role: "assistant", parts: [image, { type: "text", text: "Dre" }] }];
  const now: Array<StudioUIMessage> = [was[0], { id: "a", role: "assistant", parts: [image, { type: "text", text: "Drew" }] }];
  assert.deepEqual(turnPatch(shapeOf(was), now)?.patch, { keep: 1, part: 1, tail: [{ id: "a", role: "assistant", parts: [{ type: "text", text: "Drew" }] }] });
  assert.equal(turnPatch(shapeOf(now), now), null);
});

test("a tab that shows a node's history sees the prompt while the model works, then the reply, and a later tab gets the turn whole", async () => {
  const { host, project, room, drawer } = await world();
  const tab = new LiveStore(direct(host), "a", project);
  await ready(tab);
  const [made] = new LiveRuns(tab).prompt(null, { text: "a slime" });
  drawer.hold(made);
  await tab.settled();
  const watch = tab.watchTurn(made);
  const texts = () => watch.getSnapshot().messages.flatMap((message) => message.parts.flatMap((part) => (part.type === "text" ? [`${message.role}: ${part.text}`] : [])));
  await when(() => texts().includes("user: a slime"), [watch.subscribe]);
  drawer.release(made);
  await when(() => texts().includes(`assistant: Drew ${made}.`) && room.board.runs.getSnapshot().size === 0, [watch.subscribe, room.board.runs.subscribe]);
  const stored = room.board.store.getSnapshot().doc.nodes[made];
  assert.ok(stored.kind === "art");
  await when(() => JSON.stringify(watch.getSnapshot().messages) === JSON.stringify(stored.data.turn), [watch.subscribe]);

  const other = new LiveStore(direct(host), "b", project);
  const later = other.watchTurn(made);
  await when(() => later.getSnapshot().messages.length > 0, [later.subscribe]);
  assert.deepEqual(later.getSnapshot().messages, fromWire(toWire(stored.data.turn), z.array(z.unknown())), "the turn as the wire carries it");
  watch.close();
  later.close();
  await Promise.all([tab.close(), other.close()]);
  await host.close();
});

test("while the model writes, the tab sees its words before the step ends", async () => {
  const gate = Promise.withResolvers<void>();
  const transport: ChatTransport<StudioUIMessage> = {
    sendMessages: async () => new ReadableStream<UIMessageChunk>({
      start: async (controller) => {
        for (const chunk of [{ type: "start" }, { type: "start-step" }, { type: "text-start", id: "t" }, { type: "text-delta", id: "t", delta: "Dre" }] as const) { controller.enqueue(chunk); }
        await gate.promise;
        for (const chunk of [{ type: "text-delta", id: "t", delta: "w" }, { type: "text-end", id: "t" }, { type: "finish-step" }, { type: "finish", finishReason: "stop" }] as const) { controller.enqueue(chunk); }
        controller.close();
      },
    }),
    reconnectToStream: async () => null,
  };
  const { host, project, room } = await world({ transport });
  const tab = new LiveStore(direct(host), "a", project);
  await ready(tab);
  const [made] = new LiveRuns(tab).prompt(null, { text: "a word" });
  await tab.settled();
  const watch = tab.watchTurn(made);
  const said = () => watch.getSnapshot().messages.at(-1)?.parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("");
  await when(() => said() === "Dre", [watch.subscribe]);
  gate.resolve();
  await when(() => said() === "Drew" && room.board.runs.getSnapshot().size === 0, [watch.subscribe, room.board.runs.subscribe]);
  watch.close();
  await tab.close();
  await host.close();
});
