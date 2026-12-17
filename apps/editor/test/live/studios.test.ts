import assert from "node:assert/strict";
import { test } from "node:test";
import { LiveStore } from "../../src/lib/live/client.ts";
import { TabStudios } from "../../src/lib/live/studios.ts";
import { inProcessClient } from "../engine/support/in-process.ts";
import { art, direct, ready, when, world } from "./world.ts";

test("a tab's studio builds the host's art, repaints when the model writes it, and sends what the user types", async () => {
  const { host, project, room } = await world();
  const tab = new LiveStore(direct(host), "a", project);
  await ready(tab);
  const studios = new TabStudios(tab, inProcessClient().client, 0);
  const piece = tab.addArt({ title: "slime", source: art(1) });
  await tab.settled();
  const lease = studios.acquire(piece);
  const { studio } = lease;
  const shown = () => studio.getSnapshot();
  await when(() => shown().build?.status === "loaded", [studio.subscribe]);
  assert.deepEqual([shown().version, shown().repaint], [1, 0]);

  const model = room.board.studios.acquire(piece);
  await model.studio.apply(art(2), "model");
  model.release();
  await when(() => shown().version === 2, [studio.subscribe]);
  assert.equal(shown().repaint, 1, "the model's art repaints the stage");

  studio.edit(art(3));
  await when(() => shown().version === 3, [studio.subscribe]);
  await tab.settled();
  const node = room.board.store.getSnapshot().doc.nodes[piece];
  assert.deepEqual(node.kind === "art" && [node.data.source, node.data.wrote?.by], [art(3), "user"]);
  await when(() => { const card = tab.getSnapshot().doc.nodes[piece]; return card?.kind === "art" && card.data.preview !== null && card.data.source === art(3); }, [tab.subscribe]);
  assert.deepEqual([shown().version, shown().repaint], [3, 1], "the host's echo of what the user typed builds nothing again");
  lease.release();
  await tab.close();
  await host.close();
});
