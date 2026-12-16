import { test } from "node:test";
import assert from "node:assert/strict";
import { toSlotName } from "../../src/lib/board/doc.ts";
import { decodeProject, encodeProject, projectFileName } from "../../src/lib/board/project-file.ts";
import type { StoredBoard } from "../../src/lib/board/storage.ts";
import { art, baseEdge, id, style, styleEdge, talk, usesEdge } from "./support.ts";

const png = (...bytes: Array<number>) => Uint8Array.from([137, 80, 78, 71, ...bytes]);

/**
 * A project with one of everything a file must keep: art with its conversation, versions, run and
 * preview; a node made from it; a style and a node drawn in it that uses the first; slots filled
 * from the board, kept from a deleted node, and empty.
 */
const game: StoredBoard = {
  title: "Startup Story",
  nodes: [
    art("desk", {
      source: "desk v2",
      turn: talk("desk"),
      preview: { asset: "desk", w: 2, h: 1, png: png(1, 2) },
      built: { assets: 1, errors: 0 },
      lastRun: { outcome: "done", started: 1, ended: 2 },
      versions: [{ source: "desk v1", by: "model", at: 1 }, { source: "desk by hand", by: null, at: null }],
      wrote: { by: "agent", at: 3 },
    }, { x: 0, y: 0 }),
    art("red desk", { source: "red", turn: talk("red desk"), lastRun: { outcome: "failed", started: 4, ended: 5, error: "overloaded" } }, { x: 304, y: 0 }),
    style("look", { text: "warm office pixels" }, { x: 0, y: 300 }),
    art("chair", { source: "chair", turn: talk("chair"), inherited: talk("seat"), unseen: true }, { x: 304, y: 300 }),
  ],
  edges: [baseEdge("desk", "red desk"), styleEdge("look", "chair"), usesEdge("desk", "chair")],
  slots: [
    { name: toSlotName("chair"), fill: { node: id("chair"), asset: "chair", kept: null } },
    { name: toSlotName("desk"), fill: { node: id("desk"), asset: "desk", kept: null } },
    { name: toSlotName("lamp"), fill: { node: id("lamp"), asset: "lamp", kept: { title: "lamp", source: "lamp src", preview: { asset: "lamp", w: 1, h: 1, png: png(9) } } } },
    { name: toSlotName("window"), fill: null },
  ],
  exportFolder: "assets/sprites",
  viewport: { x: 10, y: -20, zoom: 1.5 },
};

test("a project file is plain JSON that reads back as the project it was written from, ids and all", () => {
  const text = encodeProject(game);
  const json = JSON.parse(text);
  assert.deepEqual(
    [json.laken, json.version, json.title, json.exportFolder, json.nodes[0].data.preview.png, json.slots[2].fill.kept.preview.png, json.turns.length],
    ["project", 1, "Startup Story", "assets/sprites", "iVBORwEC", "iVBORwk=", 3],
  );
  assert.deepEqual(decodeProject(text), { ok: true, board: game });
});

test("a file is named for its project and the day, with the Laken extension", () => {
  assert.equal(projectFileName("Startup Story", new Date(2026, 11, 6)), "Startup Story 2026-12-06.laken.json");
  assert.equal(projectFileName("  ", new Date(2026, 0, 31)), "Untitled 2026-01-31.laken.json");
});

/** `text` with one change made to its JSON. */
const changed = (text: string, change: (json: any) => void) => {
  const json = JSON.parse(text);
  change(json);
  return JSON.stringify(json);
};

test("a file that is not a project, from a newer Laken, or damaged is refused with a sentence, and gives no board", () => {
  const text = encodeProject(game);
  const refusals = [
    "a sprite sheet, not JSON",
    JSON.stringify({ laken: "nodes", version: 1, edges: [], nodes: [], turns: [] }),
    JSON.stringify([1, 2]),
    changed(text, (json) => { json.version = 2; }),
    text.slice(0, text.length / 2),
    changed(text, (json) => { json.nodes[1].data.source = 5; }),
    changed(text, (json) => { json.nodes[0].data.preview.png = "not base64!"; }),
    changed(text, (json) => { json.exportFolder = "../outside"; }),
    changed(text, (json) => { delete json.turns; }),
  ].map(decodeProject);
  assert.deepEqual(refusals, [
    { ok: false, error: "This file is not a Laken project." },
    { ok: false, error: "This file is not a Laken project." },
    { ok: false, error: "This file is not a Laken project." },
    { ok: false, error: "This project was saved by a newer version of Laken. Update Laken to import it." },
    { ok: false, error: "The file is damaged: it is cut short or is not valid JSON." },
    { ok: false, error: "The file is damaged at nodes[1].data.source." },
    { ok: false, error: "The file is damaged at nodes[0].data.preview.png." },
    { ok: false, error: "The file is damaged at exportFolder." },
    { ok: false, error: "The file is damaged at turns." },
  ]);
});
