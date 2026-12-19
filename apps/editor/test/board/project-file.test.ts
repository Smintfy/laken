import { readFile, writeFile } from "node:fs/promises";
import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { FIRST_PAGE_ID, toPageId, toSlotName } from "../../src/lib/board/doc.ts";
import { decodeProject, encodeProject, projectFileName } from "../../src/lib/board/project-file.ts";
import { freeTitle, toProjectId } from "../../src/lib/board/projects.ts";
import type { ProjectId } from "../../src/lib/board/projects.ts";
import { boardState, storedBoard } from "../../src/lib/board/storage.ts";
import type { StoredBoard } from "../../src/lib/board/storage.ts";
import { ask } from "../../src/lib/live/client.ts";
import { direct, world } from "../live/world.ts";
import { hexSchema, paletteColorsSchema } from "../../src/lib/board/palette.ts";
import { revOf } from "../../src/lib/board/revision.ts";
import { art, baseEdge, id, palette, paletteEdge, sound, style, styleEdge, take, talk, usesEdge } from "./support.ts";

const png = (...bytes: Array<number>) => Uint8Array.from([137, 80, 78, 71, ...bytes]);

const game: StoredBoard = {
  title: "Startup Story",
  nodes: [
    art("desk", {
      source: "desk v2",
      component: true,
      turn: talk("desk"),
      preview: { asset: "desk", w: 2, h: 1, png: png(1, 2) },
      built: { assets: 1, errors: 0 },
      lastRun: { outcome: "done", started: 1, ended: 2 },
      versions: [{ source: "desk v1", by: "model", at: 1 }, { source: "desk by hand", by: null, at: null }],
      wrote: { by: "agent", at: 3 },
      colors: { of: revOf("desk v2"), counted: { written: [{ hex: hexSchema.parse("#1b1630"), pixels: 40 }], more: 0, made: 2 } },
    }, { x: 0, y: 0 }),
    art("red_desk", { source: "red", turn: talk("red_desk"), lastRun: { outcome: "failed", started: 4, ended: 5, error: "overloaded" } }, { x: 304, y: 0 }),
    style("look", { text: "warm office pixels" }, { x: 0, y: 300 }),
    art("chair", { source: "chair", turn: talk("chair"), inherited: talk("seat"), unseen: true }, { x: 304, y: 300 }),
    style("menus", { text: "flat UI, 9-slice frames" }, { x: 40, y: 0 }, toPageId("ui")),
    palette("lantern", { title: "Lantern Road", colors: paletteColorsSchema.parse([{ key: "0", hex: "#1b1630", name: "outline" }, { key: "a", hex: "#8ccf63", name: "" }]) }, { x: -304, y: 300 }),
    sound("door", { title: "door creak", take: take("t1", undefined, new Uint8Array([82, 73, 70, 70, 9])) }, { x: 608, y: 0 }),
    sound("bell", {}, { x: 608, y: 300 }),
  ],
  pages: [{ id: FIRST_PAGE_ID, title: "Office" }, { id: toPageId("ui"), title: "UI" }],
  page: toPageId("ui"),
  viewports: { [FIRST_PAGE_ID]: { x: 10, y: -20, zoom: 1.5 }, [toPageId("ui")]: { x: 0, y: 0, zoom: 1 } },
  edges: [baseEdge("desk", "red_desk"), styleEdge("look", "chair"), usesEdge("desk", "chair"), paletteEdge("lantern", "chair")],
  slots: [
    { name: toSlotName("chair"), kind: "art", fill: { kind: "art", node: id("chair"), asset: "chair", kept: null } },
    { name: toSlotName("desk"), kind: "art", fill: { kind: "art", node: id("desk"), asset: "desk", kept: null } },
    { name: toSlotName("door"), kind: "sound", fill: { kind: "sound", node: id("door"), kept: null } },
    { name: toSlotName("gong"), kind: "sound", fill: { kind: "sound", node: id("gong"), kept: { title: "big gong", take: take("t2", undefined, new Uint8Array([82, 73, 70, 70, 7])) } } },
    { name: toSlotName("lamp"), kind: "art", fill: { kind: "art", node: id("lamp"), asset: "lamp", kept: { title: "lamp", source: "lamp src", preview: { asset: "lamp", w: 1, h: 1, png: png(9) } } } },
    { name: toSlotName("window"), kind: "art", fill: null },
  ],
  exportFolder: "assets/sprites",
};

test("a project file is plain JSON that reads back as the project it was written from, ids and all", () => {
  const text = encodeProject(game);
  const json = JSON.parse(text);
  assert.deepEqual(
    [json.laken, json.version, json.title, json.exportFolder, json.page, json.pages[1], json.nodes[4].page, json.nodes[0].data.preview.png, json.slots[4].fill.kept.preview.png, json.turns.length, json.nodes[6].data.take.wav, json.nodes[7].data.take, json.slots[2].fill, json.slots[3].fill.kept.take.wav],
    ["project", 6, "Startup Story", "assets/sprites", "ui", { id: "ui", title: "UI" }, "ui", "iVBORwEC", "iVBORwk=", 5, "UklGRgk=", null, { kind: "sound", node: "door", kept: null }, "UklGRgc="],
  );
  assert.deepEqual(decodeProject(text), { ok: true, board: game });
});

test("the board a page holds is exported as storage would read it back", () => {
  assert.deepEqual(storedBoard(boardState(game)), game);
});

test("a file is named for its project and the day, with the Laken extension", () => {
  assert.equal(projectFileName("Startup Story", new Date(2026, 11, 6)), "Startup Story 2026-12-06.laken.json");
  assert.equal(projectFileName("  ", new Date(2026, 0, 31)), "Untitled 2026-01-31.laken.json");
});

const changed = (text: string, change: (json: any) => void) => {
  const json = JSON.parse(text);
  change(json);
  return JSON.stringify(json);
};

const beforeSoundSlots = (json: { slots: Array<{ fill: { kind?: string } | null }> }) => {
  json.slots = json.slots.filter((slot) => slot.fill?.kind !== "sound");
  for (const slot of json.slots) { if (slot.fill) { delete slot.fill.kind; } }
};
const artSlots = game.slots.filter((slot) => slot.fill?.kind !== "sound");

test("a file that is not a project, from a newer Laken, or damaged is refused with a sentence, and gives no board", () => {
  const text = encodeProject(game);
  const refusals = [
    "a sprite sheet, not JSON",
    JSON.stringify({ laken: "nodes", version: 1, edges: [], nodes: [], turns: [] }),
    JSON.stringify([1, 2]),
    changed(text, (json) => { json.version = 7; }),
    text.slice(0, text.length / 2),
    changed(text, (json) => { json.nodes[1].data.source = 5; }),
    changed(text, (json) => { json.nodes[0].data.preview.png = "not base64!"; }),
    changed(text, (json) => { json.exportFolder = "../outside"; }),
    changed(text, (json) => { delete json.turns; }),
    changed(text, (json) => { json.turns[0].versions = "garbage"; }),
    changed(text, (json) => { json.nodes[1].data.lastRun = { outcome: "lost" }; }),
    changed(text, (json) => { json.nodes[4] = json.nodes[0]; }),
    changed(text, (json) => { json.edges[0].from.node = "nobody"; }),
    changed(text, (json) => { json.edges[2].to.port = "nowhere"; }),
    changed(text, (json) => { json.turns[3] = json.turns[0]; }),
    changed(text, (json) => { json.turns = []; }),
    changed(text, (json) => { json.slots[4] = { name: "Chair", kind: "art", fill: null }; }),
    changed(text, (json) => { json.slots[3].fill = { node: "nobody", asset: "window", kept: null }; }),
    changed(text, (json) => { json.pages = []; }),
    changed(text, (json) => { json.pages[1].id = FIRST_PAGE_ID; }),
    changed(text, (json) => { json.page = "npcs"; }),
    changed(text, (json) => { json.viewports.npcs = { x: 0, y: 0, zoom: 1 }; }),
    changed(text, (json) => { json.nodes[1].page = "npcs"; }),
    changed(text, (json) => { json.nodes[3].page = "ui"; }),
    changed(text, (json) => { delete json.viewports; }),
    changed(text, (json) => { json.nodes[6].data.take.wav = "not base64!"; }),
    changed(text, (json) => { json.nodes[6].data.take.definition = { source: { type: "kazoo" } }; }),
    changed(text, (json) => { json.slots[3].fill.kept.take.wav = "not base64!"; }),
    changed(text, (json) => { delete json.slots[3].fill.kept.take.wav; }),
    changed(text, (json) => { json.slots[2].fill.kind = "art"; }),
    changed(text, (json) => { json.slots[3].fill.kept.take.id = "../../outside"; }),
    changed(text, (json) => { json.nodes[6].data.take.id = "a".repeat(65); }),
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
    { ok: false, error: "The file is damaged at turns[0].versions." },
    { ok: false, error: "The file is damaged at nodes[1].data.lastRun.outcome." },
    { ok: false, error: "The file is damaged at nodes[4]." },
    { ok: false, error: "The file is damaged at nodes[1]." },
    { ok: false, error: "The file is damaged at edges[2]." },
    { ok: false, error: "The file is damaged at turns[3]." },
    { ok: false, error: "The file is damaged at turns." },
    { ok: false, error: "The file is damaged at slots[4]." },
    { ok: false, error: "The file is damaged at slots[3].fill." },
    { ok: false, error: "The file is damaged at pages." },
    { ok: false, error: "The file is damaged at pages[1]." },
    { ok: false, error: "The file is damaged at page." },
    { ok: false, error: "The file is damaged at viewports.npcs." },
    { ok: false, error: "The file is damaged at nodes[1].page." },
    { ok: false, error: "The file is damaged at edges[1]." },
    { ok: false, error: "The file is damaged at viewports." },
    { ok: false, error: "The file is damaged at nodes[6].data.take.wav." },
    { ok: false, error: "The file is damaged at nodes[6].data.take.definition." },
    { ok: false, error: "The file is damaged at slots[3].fill.kept.take.wav." },
    { ok: false, error: "The file is damaged at slots[3].fill." },
    { ok: false, error: "The file is damaged at slots[2].fill." },
    { ok: false, error: "The file is damaged at slots[3].fill.kept.take.id." },
    { ok: false, error: "The file is damaged at nodes[6].data.take.id." },
  ]);
});

test("a file saved before pages reads back with every node on one page, open at the view the file kept", () => {
  const v1 = changed(encodeProject(game), (json) => {
    json.version = 1;
    beforeSoundSlots(json);
    json.viewport = { x: 10, y: -20, zoom: 1.5 };
    delete json.pages;
    delete json.page;
    delete json.viewports;
    json.nodes.length = 4;
    json.turns.length = 3;
    json.edges.length = 3;
    for (const node of json.nodes) { delete node.page; }
  });
  const read = decodeProject(v1);
  assert.ok(read.ok);
  assert.deepEqual(
    [read.board.pages, read.board.page, read.board.viewports, read.board.nodes.map((n) => [n.id, n.page]), read.board.edges.length],
    [[{ id: "page-1", title: "Page 1" }], "page-1", { "page-1": { x: 10, y: -20, zoom: 1.5 } }, [["desk", "page-1"], ["red_desk", "page-1"], ["look", "page-1"], ["chair", "page-1"]], 3],
  );
  assert.deepEqual(decodeProject(changed(v1, (json) => { json.viewport = "wide"; })), { ok: false, error: "The file is damaged at viewport." });
});

test("a file saved before components reads every art node as none; a mark that is not true or false is damage", () => {
  const text = encodeProject(game);
  const old = decodeProject(changed(text, (json) => { for (const node of json.nodes) { delete node.data.component; } }));
  assert.deepEqual(old.ok && old.board.nodes.map((n) => [n.id, n.kind === "art" ? n.data.component : n.kind]), [["desk", false], ["red_desk", false], ["look", "style"], ["chair", false], ["menus", "style"], ["lantern", "palette"], ["door", "sound"], ["bell", "sound"]]);
  assert.deepEqual(decodeProject(changed(text, (json) => { json.nodes[0].data.component = "yes"; })), { ok: false, error: "The file is damaged at nodes[0].data.component." });
});

test("a file of version 2 reads back with its art's colors not counted; colors that do not fit are damage", () => {
  const text = encodeProject(game);
  const v2 = decodeProject(changed(text, (json) => { json.version = 2; beforeSoundSlots(json); for (const node of json.nodes) { delete node.data.colors; } json.nodes.length = 5; json.turns.length = 3; json.edges.length = 3; }));
  assert.deepEqual(v2.ok && v2.board.nodes.map((n) => [n.id, n.kind === "art" ? n.data.colors : n.kind]), [["desk", null], ["red_desk", null], ["look", "style"], ["chair", null], ["menus", "style"]]);
  assert.deepEqual(decodeProject(changed(text, (json) => { json.nodes[0].data.colors = { of: "x", counted: "lots" }; })), { ok: false, error: "The file is damaged at nodes[0].data.colors.counted." });
  assert.deepEqual(decodeProject(changed(text, (json) => { json.nodes[5].data.colors[1].hex = "#8CCF63"; })), { ok: false, error: "The file is damaged at nodes[5].data.colors[1].hex." });
});

test("a file of version 3, from before sounds, reads back as it was written", () => {
  const text = encodeProject(game);
  const v3 = changed(text, (json) => { json.version = 3; beforeSoundSlots(json); json.nodes.length = 6; json.turns.length = 3; });
  assert.deepEqual(decodeProject(v3), { ok: true, board: { ...game, nodes: game.nodes.slice(0, 6), slots: artSlots } });
});

test("a file of version 4, from before sound slots, reads its art slots without a kind as art", () => {
  const v4 = changed(encodeProject(game), (json) => { json.version = 4; beforeSoundSlots(json); });
  assert.deepEqual(decodeProject(v4), { ok: true, board: { ...game, slots: artSlots } });
});

test("an imported title is the file's, or the first number free after it", () => {
  assert.equal(freeTitle("Startup Story", ["Other"]), "Startup Story");
  assert.equal(freeTitle("Startup Story", ["startup story", "Startup Story 2", "Other"]), "Startup Story 3");
  assert.equal(freeTitle("Café", ["Cafe"]), "Café 2");
});

function byPlace(board: StoredBoard) {
  const names = new Map<string, string>(board.nodes.map((n, i) => [n.id, `n${i}`]));
  const name = (node: string) => {
    if (!names.has(node)) { names.set(node, `g${names.size - board.nodes.length}`); }
    return names.get(node);
  };
  return {
    ...board,
    nodes: board.nodes.map((n) => ({ ...n, id: name(n.id) })),
    edges: board.edges.map((e, i) => ({ id: `e${i}`, from: { ...e.from, node: name(e.from.node) }, to: { ...e.to, node: name(e.to.node) } })),
    slots: board.slots.map((s) => ({ ...s, fill: s.fill && { ...s.fill, node: name(s.fill.node) } })),
  };
}

const idsOf = (board: StoredBoard) => new Set<string>([
  ...board.nodes.map((n) => n.id),
  ...board.edges.map((e) => e.id),
  ...board.slots.flatMap((s) => (s.fill ? [s.fill.node] : [])),
]);

const byTitle = (board: StoredBoard): StoredBoard => ({ ...board, nodes: board.nodes.toSorted((a, b) => a.data.title.localeCompare(b.data.title)) });

async function hostWith(boards: Array<[ProjectId, StoredBoard]>) {
  const opened = await world();
  const link = direct(opened.host);
  for (const [project, board] of boards) { assert.deepEqual(await ask(link, { kind: "adopt", id: project, file: encodeProject(board) }), { kind: "adopted", title: board.title }); }
  const loaded = async (project: ProjectId) => {
    const board = await opened.folders.board(project).load();
    if (board === null) { throw new Error(`project ${project} holds no board`); }
    return byTitle(board);
  };
  const listed = async () => (await ask(link, { kind: "projects" })).projects.filter((p) => p.id !== opened.project);
  return { ...opened, link, loaded, listed };
}

test("importing the file of a project still stored makes a second project with ids of its own, and both keep everything", async () => {
  const source = toProjectId("source");
  const { host, link, loaded, listed } = await hostWith([[source, game]]);
  const { id: copy } = await ask(link, { kind: "import", file: encodeProject(await loaded(source)) });

  const [kept, imported] = [await loaded(source), await loaded(copy)];
  assert.deepEqual(kept, byTitle(game));
  assert.deepEqual(byPlace(imported), byPlace(byTitle({ ...game, title: "Startup Story 2" })));
  assert.deepEqual([...idsOf(imported)].filter((x) => idsOf(game).has(x)), []);
  assert.deepEqual(
    [await listed(), imported.slots.map((s) => s.fill && (imported.nodes.find((n) => n.id === s.fill?.node)?.data.title ?? "no node"))],
    [[{ id: source, title: "Startup Story" }, { id: copy, title: "Startup Story 2" }], ["chair", "desk", "door creak", "no node", "no node", null]],
  );
  await host.close();
});

test("a project exported, deleted and imported comes back as it was, under its own title", async () => {
  const [source, other] = [toProjectId("source"), toProjectId("other")];
  const { host, link, loaded, listed } = await hostWith([[source, game], [other, { ...game, title: "Other", nodes: [], edges: [], slots: [] }]]);
  const text = encodeProject(await loaded(source));
  await ask(link, { kind: "remove", project: source });
  const { id: back } = await ask(link, { kind: "import", file: text });

  assert.deepEqual(byPlace(await loaded(back)), byPlace(byTitle(game)));
  assert.deepEqual(await listed(), [{ id: other, title: "Other" }, { id: back, title: "Startup Story" }]);
  await host.close();
});

function fieldsOf(value: unknown, path: string, into: Set<string>): Set<string> {
  if (Array.isArray(value)) {
    for (const item of value) { fieldsOf(item, `${path}[]`, into); }
  } else if (value !== null && typeof value === "object") {
    for (const [key, field] of Object.entries(value)) { fieldsOf(field, path === "" ? key : `${path}.${key}`, into); }
  } else {
    into.add(`${path}: ${value === null ? "null" : typeof value}`);
  }
  return into;
}

test("the fields a project file is written with change only together with its version", async () => {
  const written: unknown = JSON.parse(encodeProject(game));
  const file = new URL("./project-file-fields.json", import.meta.url);
  const now = { version: z.object({ version: z.number() }).parse(written).version, fields: [...fieldsOf(written, "", new Set())].sort() };
  if (process.env.UPDATE_PROJECT_FIELDS === "1") { await writeFile(file, `${JSON.stringify(now, null, 2)}\n`); }
  const pinned: unknown = JSON.parse(await readFile(file, "utf8"));
  assert.deepEqual(now, pinned, "The fields a project file is written with changed. If an older Laken would misread the new file, raise VERSION in src/lib/board/project-file.ts. Then run this test with UPDATE_PROJECT_FIELDS=1.");
});
