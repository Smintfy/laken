import { test } from "node:test";
import type { TestContext } from "node:test";
import assert from "node:assert/strict";
import type { FileColors } from "@laken/engine/runtime/protocol";
import { ColorCounts } from "../../src/lib/board/color-counts.ts";
import { FIRST_PAGE, FIRST_PAGE_ID } from "../../src/lib/board/doc.ts";
import type { NodeId } from "../../src/lib/board/doc.ts";
import { hexSchema, paletteCheck, paletteColorsSchema } from "../../src/lib/board/palette.ts";
import { revOf } from "../../src/lib/board/revision.ts";
import type { StoredBoard } from "../../src/lib/board/storage.ts";
import { BoardStore, HOST } from "../../src/lib/board/store.ts";
import { art, id, palette, paletteEdge } from "./support.ts";

const DELAY = 5;
const RETRY = 60;

const read = (...written: Array<[string, number]>): FileColors => ({ status: "read", written: written.map(([color, count]) => ({ color, count })), more: 0, made: 1 });
const counted = (...written: Array<[string, number]>) => ({ written: written.map(([hex, pixels]) => ({ hex: hexSchema.parse(hex), pixels })), more: 0, made: 1 });

type Answer = FileColors | Error;

function fakeClient(answer: (source: string) => Answer = () => read(["#ff0000", 4])) {
  const calls: Array<string> = [];
  return {
    calls,
    client: {
      colors: async (source: string): Promise<FileColors> => {
        calls.push(source);
        const given = answer(source);
        if (given instanceof Error) { throw given; }
        return given;
      },
    },
  };
}

const road = palette("road", { colors: paletteColorsSchema.parse([{ key: "0", hex: "#1b1630", name: "outline" }]) });

function board(nodes: StoredBoard["nodes"], edges: StoredBoard["edges"] = []): StoredBoard {
  return { title: "Lamps", pages: [FIRST_PAGE], viewports: {}, page: FIRST_PAGE_ID, slots: [], exportFolder: "", nodes, edges };
}

async function pass(t: TestContext, ms: number): Promise<void> {
  t.mock.timers.tick(ms);
  await new Promise((resolve) => { setImmediate(resolve); });
}

async function setup(t: TestContext, stored: StoredBoard, answer?: (source: string) => Answer, retryMs = RETRY) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const store = new BoardStore({ load: async () => stored, write: async () => {} });
  await new Promise<void>((resolve) => {
    const stop = store.subscribe(() => { if (store.getSnapshot().ready) { stop(); resolve(); } });
  });
  const { calls, client } = fakeClient(answer);
  const counts = new ColorCounts(store, client, DELAY, retryMs);
  const colorsOf = (nid: NodeId) => {
    const node = store.getSnapshot().doc.nodes[nid];
    return node?.kind === "art" ? node.data.colors : undefined;
  };
  return { store, counts, calls, colorsOf };
}

test("art linked to a palette is counted once its source rests; art with no palette is never counted", async (t) => {
  const { store, counts, calls, colorsOf } = await setup(t, board([road, art("lamp", { source: "lamp v1" }), art("loose", { source: "loose" })]));
  store.linkPalette([id("lamp")], id("road"), HOST);
  await pass(t, DELAY - 1);
  assert.deepEqual(calls, []);
  await pass(t, 1);
  await counts.settled([id("lamp"), id("loose")]);
  assert.deepEqual([calls, colorsOf(id("lamp")), colorsOf(id("loose"))], [["lamp v1"], { of: revOf("lamp v1"), counted: counted(["#ff0000", 4]) }, null]);
  counts.dispose();
});

test("a new source is counted again, and until then the card reads counting", async (t) => {
  const { store, counts, calls } = await setup(t, board([road, art("lamp", { source: "lamp v1" })], [paletteEdge("road", "lamp")]));
  await pass(t, DELAY);
  store.dispatch({ type: "art/patch", id: id("lamp"), patch: { source: "lamp v2" } });
  assert.deepEqual(paletteCheck(store.getSnapshot().doc, id("lamp")), { kind: "counting", palette: "road" });
  await pass(t, DELAY);
  await counts.settled([id("lamp")]);
  assert.deepEqual(calls, ["lamp v1", "lamp v2"]);
  assert.deepEqual(paletteCheck(store.getSnapshot().doc, id("lamp")), { kind: "checked", palette: "road", off: [{ hex: "#ff0000", pixels: 4 }], inside: 0, more: 0, made: 1 });
  counts.dispose();
});

test("a palette edit asks the engine nothing and writes nothing to art", async (t) => {
  const { store, counts, calls, colorsOf } = await setup(t, board([road, art("lamp", { source: "lamp" })], [paletteEdge("road", "lamp")]));
  await pass(t, DELAY);
  const fact = colorsOf(id("lamp"));
  store.dispatch({ type: "palette/patch", id: id("road"), patch: { colors: paletteColorsSchema.parse([{ key: "0", hex: "#ff0000", name: "" }]), title: "Red" } });
  await pass(t, DELAY);
  assert.deepEqual([calls, colorsOf(id("lamp")) === fact], [["lamp"], true]);
  counts.dispose();
});

test("a fact saved with the art for the source it has asks the engine nothing when Laken starts", async (t) => {
  const fact = { of: revOf("lamp"), counted: counted(["#1b1630", 9]) };
  const { counts, calls, colorsOf } = await setup(t, board([road, art("lamp", { source: "lamp", colors: fact })], [paletteEdge("road", "lamp")]));
  await pass(t, DELAY);
  assert.deepEqual([calls, colorsOf(id("lamp"))], [[], fact]);
  counts.dispose();
});

test("a file that does not load is stored as counted to nothing, and is not asked about again", async (t) => {
  const { store, counts, calls, colorsOf } = await setup(t, board([road, art("lamp", { source: "oops(" })], [paletteEdge("road", "lamp")]), () => ({ status: "failed", error: { message: "art.js:1:5 oops" } }));
  await pass(t, DELAY);
  store.dispatch({ type: "node/move", id: id("lamp"), position: { x: 9, y: 9 } });
  await pass(t, DELAY);
  assert.deepEqual([calls, colorsOf(id("lamp")), paletteCheck(store.getSnapshot().doc, id("lamp")).kind], [["oops("], { of: revOf("oops("), counted: null }, "unreadable"]);
  counts.dispose();
});

test("an engine that fails stores nothing, and the art is counted again after a while", async (t) => {
  let fails = 1;
  const { counts, calls, colorsOf } = await setup(t, board([road, art("lamp", { source: "lamp" })], [paletteEdge("road", "lamp")]), () => (fails-- > 0 ? new Error("the engine exited") : read(["#1b1630", 2])));
  await pass(t, DELAY);
  assert.deepEqual([calls, colorsOf(id("lamp"))], [["lamp"], null]);
  await pass(t, RETRY);
  await pass(t, DELAY);
  assert.deepEqual([calls, colorsOf(id("lamp"))], [["lamp", "lamp"], { of: revOf("lamp"), counted: counted(["#1b1630", 2]) }]);
  counts.dispose();
});

test("an engine that fails is asked again at the next change to the board, without waiting", async (t) => {
  let fails = 1;
  const { store, counts, calls } = await setup(t, board([road, art("lamp", { source: "lamp" })], [paletteEdge("road", "lamp")]), () => (fails-- > 0 ? new Error("the engine exited") : read()), 60_000);
  await pass(t, DELAY);
  store.dispatch({ type: "node/move", id: id("road"), position: { x: 5, y: 5 } });
  await pass(t, DELAY);
  assert.deepEqual(calls, ["lamp", "lamp"]);
  counts.dispose();
});

test("of gives the fact stored for a node's source without asking, counts the rest, and gives null for what is not art", async (t) => {
  const fact = { of: revOf("lamp"), counted: counted(["#1b1630", 9]) };
  const { counts, calls, colorsOf } = await setup(t, board([road, art("lamp", { source: "lamp", colors: fact }), art("post", { source: "post" })]));
  assert.deepEqual(await counts.of([id("lamp"), id("post"), id("road"), id("gone")]), [fact.counted, counted(["#ff0000", 4]), null, null]);
  assert.deepEqual([calls, colorsOf(id("post"))], [["post"], { of: revOf("post"), counted: counted(["#ff0000", 4]) }]);
  counts.dispose();
});

test("dispose drops counts that wait for their source to rest, and lets go of whoever waits", async (t) => {
  const { store, counts, calls } = await setup(t, board([road, art("lamp", { source: "lamp" })]));
  store.linkPalette([id("lamp")], id("road"), HOST);
  const waited = counts.settled([id("lamp")]);
  counts.dispose();
  await waited;
  await pass(t, DELAY);
  assert.deepEqual(calls, []);
});
