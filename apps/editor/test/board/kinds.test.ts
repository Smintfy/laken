import { test } from "node:test";
import assert from "node:assert/strict";
import { clipOf, decodeClip, encodeClip } from "../../src/lib/board/clip.ts";
import { applyDelta, diffDocs, lightDoc, lighten } from "../../src/lib/board/delta.ts";
import { EMPTY_BOARD, FIRST_PAGE_ID } from "../../src/lib/board/doc.ts";
import type { BoardDoc, BoardNode, NodeKind, NodeOfKind } from "../../src/lib/board/doc.ts";
import { decodeProject, encodeProject } from "../../src/lib/board/project-file.ts";
import { reduce } from "../../src/lib/board/reduce.ts";
import { parseBoard, storedBoard, writesFor } from "../../src/lib/board/storage.ts";
import { BOARD_VIEW, FIRST_SIGHT } from "../../src/lib/board/view.ts";
import { fromWire, liveEventSchema, toWire } from "../../src/lib/live/wire.ts";
import { readBoard } from "../../src/lib/steer/outline.ts";
import { hexSchema, paletteColorsSchema } from "../../src/lib/board/palette.ts";
import { revOf } from "../../src/lib/board/revision.ts";
import { art, palette, say, sound, style, take } from "./support.ts";

const png = (byte: number) => ({ asset: "sofa", w: 2, h: 1, png: new Uint8Array([byte, 2, 3]) });

const NODE_FIXTURES: { [K in NodeKind]: [NodeOfKind<K>, NodeOfKind<K>] } = {
  art: [
    art("piece", {
      title: "a sofa", source: `sprite("sofa", "8")`, turn: [say("user", "draw a sofa")], inherited: [say("user", "a room")], component: false, unseen: true,
      preview: png(1), built: { assets: 1, errors: 0 }, lastRun: { outcome: "done", started: 1, ended: 2 }, versions: [{ source: "old", by: "model", at: 1 }], wrote: { by: "model", at: 2 },
      colors: { of: revOf(`sprite("sofa", "8")`), counted: { written: [{ hex: hexSchema.parse("#1b1630"), pixels: 12 }], more: 0, made: 3 } },
    }),
    art("piece", {
      title: "a red sofa", source: `sprite("sofa", "16")`, turn: [say("user", "draw a red sofa")], inherited: [], component: true, unseen: false,
      preview: png(9), built: { assets: 2, errors: 1 }, lastRun: { outcome: "failed", started: 3, ended: 4, error: "no" }, versions: [], wrote: { by: "user", at: 5 }, colors: { of: revOf("broken"), counted: null },
    }, { x: 40, y: 8 }),
  ],
  style: [style("piece", { title: "Kairosoft", text: "16x16" }), style("piece", { title: "Gameboy", text: "four greens" }, { x: 40, y: 8 })],
  palette: [
    palette("piece", { title: "Lantern Road", colors: paletteColorsSchema.parse([{ key: "0", hex: "#1b1630", name: "outline" }, { key: "1", hex: "#8ccf63", name: "" }]) }),
    palette("piece", { title: "Dusk", colors: paletteColorsSchema.parse([{ key: "2", hex: "#4c8a44", name: "oak dark" }]) }, { x: 40, y: 8 }),
  ],
  sound: [
    sound("piece", { title: "Sound", take: null }),
    sound("piece", {
      title: "coin",
      take: take("b2f0", { layers: [{ source: { type: "noise", color: "pink" }, envelope: { decay: 0.1 }, gain: 0.3 }, { source: { type: "square", frequency: { start: 880, end: 1320 } }, envelope: { attack: 0.01, decay: 0.2 }, delay: 0.05 }] }, new Uint8Array([82, 73, 70, 70, 0, 255, 128, 7])),
    }, { x: 40, y: 8 }),
  ],
};

const wavOf = (node: BoardNode) => (node.kind === "sound" ? node.data.take?.wav : undefined);

const fixtures: Array<[BoardNode, BoardNode]> = Object.values(NODE_FIXTURES);
const boardOf = (node: BoardNode): BoardDoc => reduce(EMPTY_BOARD, { type: "node/add", node });

test("every kind of node is added and changed in every field by a delta, as the host sends it and a tab takes it", () => {
  for (const [first, second] of fixtures) {
    const [one, two] = [boardOf(first), boardOf(second)];
    const added = diffDocs(EMPTY_BOARD, one);
    const changed = diffDocs(one, two);
    assert.ok(added && changed, first.kind);
    assert.deepEqual([applyDelta(EMPTY_BOARD, added), applyDelta(one, changed)], [one, two], first.kind);
    const [light, lightChanged] = [lighten(added), lighten(changed)];
    assert.ok(light && lightChanged, first.kind);
    assert.deepEqual([applyDelta(lightDoc(EMPTY_BOARD), light), applyDelta(lightDoc(one), lightChanged)], [lightDoc(one), lightDoc(two)], first.kind);
    const sent = [{ type: "snapshot", doc: lightDoc(one) }, { type: "delta", delta: lightChanged }];
    assert.deepEqual(sent.map((event) => fromWire(toWire(event), liveEventSchema)), sent, first.kind);
  }
});

test("a tab's card of a sound holds its take's id and facts, never its definition or WAV", () => {
  const [, heard] = NODE_FIXTURES.sound;
  const card = lightDoc(boardOf(heard)).nodes[heard.id];
  const { take } = heard.data;
  assert.ok(take);
  assert.deepEqual(card.kind === "sound" && card.data, { title: "coin", take: { id: take.id, facts: take.facts }, lastRun: null, digest: { messages: 0, model: "Claude Opus 5.5", reply: null, prompt: null } });
});

test("every kind of node is written to storage and to a project file, and read back the same", () => {
  for (const node of fixtures.flat()) {
    const board = storedBoard({ doc: boardOf(node), viewports: {}, page: FIRST_PAGE_ID });
    const writes = writesFor(board);
    const read = parseBoard({ meta: writes.meta, nodes: writes.nodes, turns: writes.turns, slots: writes.slots, wavs: new Map(writes.wavs.map(({ id, wav }) => [id, wav])) });
    assert.deepEqual(read, board, node.kind);
    assert.deepEqual(decodeProject(encodeProject(board)), { ok: true, board }, node.kind);
    const decoded = decodeProject(encodeProject(board));
    assert.ok(decoded.ok);
    assert.deepEqual([read?.nodes.map(wavOf), decoded.board.nodes.map(wavOf)], [[wavOf(node)], [wavOf(node)]], `${node.kind}: the WAV bytes come back from storage and from a project file`);
  }
});

test("every kind of node goes through the clipboard whole, but for the earlier versions of an art node's art", () => {
  for (const node of fixtures.flat()) {
    const clip = clipOf(boardOf(node), [node.id]);
    const unversioned = clip.nodes.map((n) => (n.kind === "art" ? { ...n, data: { ...n.data, versions: [] } } : n));
    const decoded = decodeClip(encodeClip(clip));
    assert.deepEqual(decoded, { ...clip, nodes: unversioned }, node.kind);
    assert.deepEqual(decoded.nodes.map(wavOf), [wavOf(node)], `${node.kind}: the WAV bytes come through the clipboard`);
  }
});

test("every kind of node is listed by read_board with its id, kind, title and place, and the two of a kind read differently", () => {
  for (const pair of fixtures) {
    const records = pair.map((node) => {
      const snapshot = { ready: true, doc: boardOf(node), page: FIRST_PAGE_ID, viewports: {}, storage: "ok" as const, view: BOARD_VIEW, sight: FIRST_SIGHT };
      const { records: [record], prints } = readBoard(snapshot, new Map(), new Map(), { detail: "full" });
      assert.deepEqual([record.id, record.kind, record.title, record.at], [node.id, node.kind, node.data.title, [node.position.x, node.position.y]], node.kind);
      return prints.get(node.id);
    });
    assert.notEqual(records[0], records[1], pair[0].kind);
  }
});
