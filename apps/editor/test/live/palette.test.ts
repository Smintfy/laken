import assert from "node:assert/strict";
import { test } from "node:test";
import type { NodeId } from "../../src/lib/board/doc.ts";
import { paletteColorsSchema } from "../../src/lib/board/palette.ts";
import { revOf } from "../../src/lib/board/revision.ts";
import { LiveStore } from "../../src/lib/live/client.ts";
import { art, converged, direct, ready, world } from "./world.ts";

async function pair() {
  const made = await world();
  const tabs = ["a", "b"].map((session) => new LiveStore(direct(made.host), session, made.project));
  await Promise.all(tabs.map(ready));
  const [a, b] = tabs;
  const both = () => converged(made.room, made.engine, tabs);
  const end = async () => {
    for (const tab of tabs) { await tab.close(); }
    await made.host.close();
  };
  return { ...made, a, b, both, end };
}

const colors = paletteColorsSchema.parse([{ key: "0", hex: "#1b1630", name: "outline" }, { key: "1", hex: "#8ccf63", name: "leaf" }]);

const links = (tab: LiveStore) => tab.getSnapshot().doc.edges.filter((e) => e.to.port === "palette").map((e) => `${e.from.node}>${e.to.node}`).sort();

const paletteOf = (tab: LiveStore, id: NodeId) => {
  const node = tab.getSnapshot().doc.nodes[id];
  return node?.kind === "palette" ? node.data : null;
};

test("a palette one tab adds, renames, colors and links shows the same in the other tab and on the host", async () => {
  const { a, b, both, end } = await pair();
  const lamp = a.addArt({ title: "lamp", source: art(0) });
  const road = a.addPalette();
  await both();
  b.dispatch({ type: "palette/patch", id: road, patch: { title: "Lantern Road", colors } });
  b.linkPalette([lamp], road);
  await both();
  assert.deepEqual([paletteOf(a, road), links(a)], [{ title: "Lantern Road", colors }, [`${road}>${lamp}`]]);
  a.linkPalette([lamp], null);
  await both();
  assert.deepEqual(links(b), []);
  await end();
});

test("a palette made from art with its colors and links is one step, and one undo takes it away with its links", async () => {
  const { a, b, both, room, end } = await pair();
  const lamp = a.addArt({ title: "lamp", source: art(0) });
  const post = a.addArt({ title: "post", source: art(1) });
  await both();
  const road = a.addPalette({ title: "Road", colors, link: [lamp, post] });
  await both();
  assert.deepEqual([paletteOf(b, road), links(b)], [{ title: "Road", colors }, [`${road}>${lamp}`, `${road}>${post}`].sort()]);
  b.undo();
  await both();
  assert.deepEqual([room.board.store.getSnapshot().doc.nodes[road], links(a), Object.keys(a.getSnapshot().doc.nodes).sort()], [undefined, [], [lamp, post].sort()]);
  await end();
});

test("a tab asks the host for the colors art draws, and gets null for a node that is not art", async () => {
  const { a, both, room, end } = await pair();
  const lamp = a.addArt({ title: "lamp", source: art(0) });
  const road = a.addPalette();
  await both();
  const counted = { written: [{ hex: "#00e436", pixels: 2 }, { hex: "#1d2b53", pixels: 1 }, { hex: "#ff004d", pixels: 1 }], more: 0, made: 0 };
  assert.deepEqual(await a.colorsOf([lamp, road]), [counted, null]);
  const node = room.board.store.getSnapshot().doc.nodes[lamp];
  assert.deepEqual(node.kind === "art" && node.data.colors, { of: revOf(art(0)), counted });
  await end();
});
