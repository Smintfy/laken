import { test } from "node:test";
import assert from "node:assert/strict";
import { clipOf, decodeClip, encodeClip } from "../../src/lib/board/clip.ts";
import { FIRST_PAGE, FIRST_PAGE_ID } from "../../src/lib/board/doc.ts";
import { boardState } from "../../src/lib/board/storage.ts";
import { art, baseEdge, id, say, style, styleEdge, usesEdge } from "./support.ts";

const preview = { asset: "floor", w: 1, h: 1, png: new Uint8Array([1, 2, 255]) };
const look = style("look", { title: "Game Dev", text: "cozy" });
const floor = art("floor", { source: "f", turn: [say("user", "a floor"), say("assistant", "drew a floor")], preview, built: { assets: 1, errors: 0 } }, { x: 336, y: 0 });
const small = art("small", { source: "s", turn: [say("user", "make it 6x6")], unseen: true }, { x: 672, y: 0 });
const { doc } = boardState({ title: "Office", pages: [FIRST_PAGE], viewports: {}, page: FIRST_PAGE_ID, slots: [], exportFolder: "", nodes: [look, floor, small], edges: [styleEdge("look", "floor"), baseEdge("floor", "small")] });

test("a clip holds the nodes upstream first and only the edges among them; a node whose parent is left out holds what it was built on", () => {
  assert.deepEqual(clipOf(doc, [id("small"), id("floor")]), { nodes: [floor, small], edges: [baseEdge("floor", "small")] });
  assert.deepEqual(clipOf(doc, [id("small")]), {
    nodes: [{ ...small, data: { ...small.data, inherited: [say("user", "a floor"), say("assistant", "drew a floor")] } }],
    edges: [],
  });
  assert.throws(() => clipOf(doc, [id("small"), id("gone")]), /node gone is not on the board/);
});

test("a clip comes back from its text whole: art, preview, conversation, edges and layout", () => {
  const text = encodeClip(clipOf(doc, [id("small"), id("look"), id("floor")]));
  assert.deepEqual(decodeClip(text), { nodes: [look, floor, small], edges: [styleEdge("look", "floor"), baseEdge("floor", "small")] });
  const wire = JSON.parse(text);
  assert.deepEqual([wire.laken, wire.version, wire.nodes[1].data.preview.png], ["nodes", 1, "AQL/"]);

  assert.deepEqual(decodeClip(encodeClip(clipOf(doc, [id("small")]))), {
    nodes: [{ ...small, data: { ...small.data, inherited: [say("user", "a floor"), say("assistant", "drew a floor")] } }],
    edges: [],
  });
});

const clip = (nodes: Array<unknown>) => JSON.stringify({ laken: "nodes", version: 1, edges: [], nodes, turns: [] });

test("text that is no clip, or holds no node that fits, gives nothing", () => {
  const withPng = (png: unknown) => ({ ...floor, data: { title: "f", source: "f", unseen: false, preview: { ...preview, png }, built: null } });
  assert.deepEqual(
    ["a cat", "", "{", JSON.stringify({ nodes: [floor] }), JSON.stringify({ laken: "nodes", version: 2, edges: [], nodes: [floor], turns: [] }), clip([]), clip([{ id: "x" }]), clip([withPng("not base64!")])].map(decodeClip),
    [null, null, null, null, null, null, null, null],
  );
  assert.deepEqual(decodeClip(clip([withPng("AQ==")]))?.nodes.map((n) => n.kind === "art" && n.data.preview?.png), [new Uint8Array([1])]);
});

test("clipboard text that wires a node into itself comes back without that wire", () => {
  const wire = JSON.parse(encodeClip(clipOf(doc, [id("floor"), id("small")])));
  const text = JSON.stringify({ ...wire, edges: [usesEdge("floor", "floor"), ...wire.edges] });
  assert.deepEqual(decodeClip(text)?.edges, [baseEdge("floor", "small")]);
});
