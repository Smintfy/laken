import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { EMPTY_BOARD, FIRST_PAGE, FIRST_PAGE_ID, toPageId, toSlotName } from "../../src/lib/board/doc.ts";
import type { BoardDoc } from "../../src/lib/board/doc.ts";
import { reduce } from "../../src/lib/board/reduce.ts";
import { boardState, diffBoards, storedBoard, writesFor } from "../../src/lib/board/storage.ts";
import type { BoardState, BoardStorage, StoredBoard } from "../../src/lib/board/storage.ts";
import { commit, fileBoardStorage, stage } from "../../src/host/disk.ts";
import { random, session } from "../board/sessions.ts";
import { paletteColorsSchema } from "../../src/lib/board/palette.ts";
import { art, baseEdge, id, keptStorage, palette, paletteEdge, say, sound, style, take, talk } from "../board/support.ts";

const root = await mkdtemp(join(tmpdir(), "laken-disk-"));
after(() => rm(root, { recursive: true, force: true }));
let folders = 0;
async function folder(): Promise<string> {
  const dir = join(root, `p${folders++}`);
  await mkdir(dir);
  return dir;
}

const read = (loaded: StoredBoard | null): BoardState => (loaded ? boardState(loaded) : { doc: EMPTY_BOARD, viewports: {}, page: FIRST_PAGE_ID });

async function leftovers(dir: string): Promise<Array<string>> {
  const all = await readdir(dir, { recursive: true });
  return all.filter((name) => name.endsWith(".tmp") || name.endsWith("journal.json"));
}

for (const [kind, make] of [["memory", async () => keptStorage()], ["files", async () => fileBoardStorage(await folder())]] as const) {
  test(`${kind}: what is loaded after each save is the board that was saved`, async () => {
    for (let seed = 1; seed <= 6; seed++) {
      const storage: BoardStorage = await make();
      const next = random(seed * 7919);
      let saved: BoardState = { doc: EMPTY_BOARD, viewports: {}, page: FIRST_PAGE_ID };
      assert.equal(await storage.load(), null, "no board before the first save");
      for (const [step, doc] of session(seed, 80).entries()) {
        const viewports: BoardState["viewports"] = next() < 0.2 ? { ...saved.viewports, [FIRST_PAGE_ID]: { x: step, y: 100 - step, zoom: 1 + (step % 3) } } : saved.viewports;
        const state: BoardState = { doc, viewports, page: FIRST_PAGE_ID };
        const writes = diffBoards(saved, state);
        if (writes === null) { continue; }
        await storage.write(writes);
        saved = state;
        assert.deepEqual(read(await storage.load()), state, `seed ${seed} step ${step}`);
      }
    }
  });
}

const preview = { asset: "cat", w: 1, h: 1, png: new Uint8Array([7, 8, 9]) };
const before: BoardDoc = [
  (doc: BoardDoc) => reduce(doc, { type: "node/add", node: art("a", { source: "a1", preview, turn: talk("a") }) }),
  (doc: BoardDoc) => reduce(doc, { type: "node/add", node: art("b", { source: "b1", turn: talk("b") }), edges: [baseEdge("a", "b")] }),
  (doc: BoardDoc) => reduce(doc, { type: "node/add", node: art("c", { source: "c1" }) }),
  (doc: BoardDoc) => reduce(doc, { type: "node/add", node: style("look", { text: "flat" }) }),
  (doc: BoardDoc) => reduce(doc, { type: "slot/add", name: toSlotName("door"), kind: "art" }),
].reduce((doc, step) => step(doc), { ...EMPTY_BOARD, title: "Before" });
const later: BoardDoc = [
  (doc: BoardDoc) => reduce(doc, { type: "node/move", id: id("a"), position: { x: 40, y: 50 } }),
  (doc: BoardDoc) => reduce(doc, { type: "art/patch", id: id("b"), patch: { source: "b2", turn: [...talk("b"), say("assistant", "redrew b", "r")] } }),
  (doc: BoardDoc) => reduce(doc, { type: "node/remove", id: id("c") }),
  (doc: BoardDoc) => reduce(doc, { type: "board/rename", title: "After" }),
  (doc: BoardDoc) => reduce(doc, { type: "slot/fill", name: toSlotName("door"), node: id("a"), asset: "cat" }),
].reduce((doc, step) => step(doc), before);
const old: BoardState = { doc: before, viewports: { [FIRST_PAGE_ID]: { x: 1, y: 2, zoom: 1 } }, page: FIRST_PAGE_ID };
const fresh: BoardState = { doc: later, viewports: { [FIRST_PAGE_ID]: { x: 9, y: 9, zoom: 2 } }, page: FIRST_PAGE_ID };

async function saving() {
  const dir = await folder();
  const storage = fileBoardStorage(dir);
  await storage.write(writesFor(storedBoard(old)));
  const writes = diffBoards(old, fresh) ?? assert.fail("nothing to save");
  return { dir, storage, journal: await stage(dir, writes) ?? assert.fail("nothing staged") };
}

test("the save writes every file it changes, and deletes the files of a removed node", async () => {
  const { journal } = await saving();
  assert.deepEqual(journal.renames.toSorted(), ["nodes/a.json", "nodes/b.json", "project.json", "slots.json", "turns/b.json", "view.json"]);
  assert.deepEqual(journal.unlinks, ["nodes/c.json", "turns/c.json", "sounds/c.wav"]);
});

test("a crash before the journal is on disk loads the old board, and leaves nothing behind", async () => {
  const { dir, storage } = await saving();
  assert.deepEqual(read(await storage.load()), old);
  assert.deepEqual(await leftovers(dir), []);
});

test("a crash while the journal is written loads the old board", async () => {
  const { dir, storage, journal } = await saving();
  await writeFile(join(dir, `journal.json.${journal.batch}.tmp`), JSON.stringify(journal).slice(0, 40));
  assert.deepEqual(read(await storage.load()), old);
  assert.deepEqual(await leftovers(dir), []);
});

test("a crash once the journal is on disk loads the new board, after none, half or all of the renames", async () => {
  for (const done of [0, 0.5, 1]) {
    const { dir, storage, journal } = await saving();
    await commit(dir, journal);
    const renamed = journal.renames.slice(0, Math.round(journal.renames.length * done));
    for (const path of renamed) { await rename(join(dir, `${path}.${journal.batch}.tmp`), join(dir, path)); }
    if (done === 1) { await Promise.all(journal.unlinks.map((path) => rm(join(dir, path), { force: true }))); }
    assert.deepEqual(read(await storage.load()), fresh, `${renamed.length} of ${journal.renames.length} renamed`);
    assert.deepEqual(await leftovers(dir), []);
    assert.deepEqual(read(await storage.load()), fresh, "loaded again");
  }
});

test("a save to a folder that is gone is refused and makes nothing", async () => {
  const dir = await folder();
  const storage = fileBoardStorage(dir);
  await storage.write(writesFor({ title: "Cats", nodes: [art("a")], edges: [], slots: [], exportFolder: "", pages: [FIRST_PAGE], viewports: {}, page: FIRST_PAGE_ID }));
  await rm(dir, { recursive: true });
  await assert.rejects(storage.write(writesFor({ title: "Dogs", nodes: [art("b")], edges: [], slots: [], exportFolder: "", pages: [FIRST_PAGE], viewports: {}, page: FIRST_PAGE_ID })), /is gone/);
  await assert.rejects(readdir(dir), /ENOENT/);
});

test("an id that could leave the folder is refused before it names a file", async () => {
  const storage = fileBoardStorage(await folder());
  await assert.rejects(storage.write(writesFor({ title: "x", nodes: [art("../../escape")], edges: [], slots: [], exportFolder: "", pages: [FIRST_PAGE], viewports: {}, page: FIRST_PAGE_ID })), /cannot name a file/);
});

test("a folder saved by a newer Laken is not read", async () => {
  const dir = await folder();
  await writeFile(join(dir, "project.json"), JSON.stringify({ laken: "project-folder", version: 7, title: "Later" }));
  await assert.rejects(fileBoardStorage(dir).load(), /saved by a newer version of Laken/);
});

test("a folder saved before pages loads with every node on the first page, at the view it had, and its next save keeps the pages", async () => {
  const dir = await folder();
  await mkdir(join(dir, "nodes"));
  const { page: _a, ...cat } = art("cat", { source: "c1" });
  const { page: _b, data: { component: _component, ...data }, ...kid } = art("kid");
  await writeFile(join(dir, "project.json"), JSON.stringify({ laken: "project-folder", version: 1, title: "Cats", exportFolder: "", edges: [baseEdge("cat", "kid")] }));
  await writeFile(join(dir, "view.json"), JSON.stringify({ viewport: { x: 5, y: 6, zoom: 2 } }));
  await writeFile(join(dir, "nodes", "cat.json"), JSON.stringify(cat));
  await writeFile(join(dir, "nodes", "kid.json"), JSON.stringify({ ...kid, data }));
  const storage = fileBoardStorage(dir);
  const loaded = await storage.load() ?? assert.fail("no board");
  assert.deepEqual(
    [loaded.pages, loaded.page, loaded.viewports, loaded.nodes.map((node) => [node.id, node.page, node.kind === "art" && node.data.component]), loaded.edges],
    [[FIRST_PAGE], "page-1", { "page-1": { x: 5, y: 6, zoom: 2 } }, [["cat", "page-1", false], ["kid", "page-1", false]], [baseEdge("cat", "kid")]],
  );

  const state = boardState(loaded);
  const ui = { id: toPageId("ui"), title: "UI" };
  const paged = [
    (doc: BoardDoc) => reduce(doc, { type: "page/add", page: ui }),
    (doc: BoardDoc) => reduce(doc, { type: "node/page", page: ui.id, nodes: [{ id: id("kid"), position: { x: 0, y: 0 } }] }),
    (doc: BoardDoc) => reduce(doc, { type: "art/component", id: id("cat"), component: true }),
  ].reduce((doc, step) => step(doc), state.doc);
  await storage.write(diffBoards(state, { ...state, doc: paged, page: ui.id }) ?? assert.fail("nothing to write"));
  const again = await fileBoardStorage(dir).load() ?? assert.fail("no board");
  assert.deepEqual(
    [again.pages, again.page, again.nodes.map((node) => [node.id, node.page, node.kind === "art" && node.data.component]), again.edges],
    [[FIRST_PAGE, ui], "ui", [["cat", "page-1", true], ["kid", "ui", false]], []],
  );
  assert.equal(JSON.parse(await readFile(join(dir, "project.json"), "utf8")).version, 6);
});

test("a folder saved before pages says it is of this version from the first save that writes into it what that version cannot read", async () => {
  const dir = await folder();
  await mkdir(join(dir, "nodes"));
  const { page: _page, data: { component: _component, ...data }, ...cat } = art("cat");
  await writeFile(join(dir, "project.json"), JSON.stringify({ laken: "project-folder", version: 1, title: "Cats", exportFolder: "", edges: [] }));
  await writeFile(join(dir, "nodes", "cat.json"), JSON.stringify({ ...cat, data }));
  const storage = fileBoardStorage(dir);
  const state = boardState(await storage.load() ?? assert.fail("no board"));
  await storage.write(diffBoards(state, { ...state, doc: reduce(state.doc, { type: "art/component", id: id("cat"), component: true }) }) ?? assert.fail("nothing to write"));
  const { version, pages } = JSON.parse(await readFile(join(dir, "project.json"), "utf8"));
  assert.deepEqual([version, pages, JSON.parse(await readFile(join(dir, "nodes", "cat.json"), "utf8")).data.component], [6, [FIRST_PAGE], true]);
});

test("a folder of version 2 is stamped with this version by the save that adds a palette, and reads back the palette and its link", async () => {
  const dir = await folder();
  await mkdir(join(dir, "nodes"));
  const { data: { colors: _colors, ...data }, ...cat } = art("cat", { source: "c1" });
  await writeFile(join(dir, "project.json"), JSON.stringify({ laken: "project-folder", version: 2, title: "Cats", exportFolder: "", pages: [FIRST_PAGE], edges: [] }));
  await writeFile(join(dir, "nodes", "cat.json"), JSON.stringify({ ...cat, data }));
  const storage = fileBoardStorage(dir);
  const state = boardState(await storage.load() ?? assert.fail("no board"));
  const colors = paletteColorsSchema.parse([{ key: "0", hex: "#1b1630", name: "outline" }]);
  const linked = [
    (doc: BoardDoc) => reduce(doc, { type: "node/add", node: palette("road", { title: "Road", colors }) }),
    (doc: BoardDoc) => reduce(doc, { type: "edge/add", edge: paletteEdge("road", "cat") }),
  ].reduce((doc, step) => step(doc), state.doc);
  await storage.write(diffBoards(state, { ...state, doc: linked }) ?? assert.fail("nothing to write"));
  const again = await fileBoardStorage(dir).load() ?? assert.fail("no board");
  assert.deepEqual(
    [JSON.parse(await readFile(join(dir, "project.json"), "utf8")).version, again.nodes.map((n) => [n.id, n.kind === "palette" ? n.data : n.kind === "art" ? n.data.colors : n.kind]), again.edges],
    [6, [["cat", null], ["road", { title: "Road", colors }]], [paletteEdge("road", "cat")]],
  );
});

test("a sound's WAV is a file of its own, written when its take is new and never when the node is moved or renamed", async () => {
  const dir = await folder();
  const storage = fileBoardStorage(dir);
  const wav = new Uint8Array([82, 73, 70, 70, 4, 5, 6]);
  const heard = reduce(EMPTY_BOARD, { type: "node/add", node: sound("door", { take: take("t1", undefined, wav) }) });
  const first: BoardState = { doc: heard, viewports: {}, page: FIRST_PAGE_ID };
  await storage.write(writesFor(storedBoard(first)));
  const file = join(dir, "sounds", "door.wav");
  const written = (await stat(file)).mtimeMs;
  assert.deepEqual(new Uint8Array(await readFile(file)), wav, "the WAV file holds the take's bytes");
  assert.equal(JSON.parse(await readFile(join(dir, "nodes", "door.json"), "utf8")).data.take.wav, undefined, "the node record holds no WAV");

  const moved = [
    (doc: BoardDoc) => reduce(doc, { type: "node/move", id: id("door"), position: { x: 300, y: 40 } }),
    (doc: BoardDoc) => reduce(doc, { type: "sound/rename", id: id("door"), title: "creak" }),
  ].reduce((doc, step) => step(doc), heard);
  const writes = diffBoards(first, { ...first, doc: moved }) ?? assert.fail("nothing to save");
  assert.deepEqual([writes.wavs, (await stage(dir, writes) ?? assert.fail("nothing staged")).renames], [[], ["nodes/door.json"]], "a move and a rename write only the node record");
  await commit(dir, await stage(dir, writes) ?? assert.fail("nothing staged"));
  assert.equal((await stat(file)).mtimeMs, written, "the WAV file is not rewritten");

  const retaken = reduce(moved, { type: "sound/take", id: id("door"), take: take("t2", undefined, new Uint8Array([82, 73, 70, 70, 7])) });
  const again = diffBoards({ ...first, doc: moved }, { ...first, doc: retaken }) ?? assert.fail("nothing to save");
  assert.deepEqual((await stage(dir, again) ?? assert.fail("nothing staged")).renames.toSorted(), ["nodes/door.json", "sounds/door.wav"], "a new take writes its WAV");
});

test("a folder of version 3 has no sounds folder and opens; the save that adds a sound stamps it with this version and the sound reads back", async () => {
  const dir = await folder();
  await mkdir(join(dir, "nodes"));
  await writeFile(join(dir, "project.json"), JSON.stringify({ laken: "project-folder", version: 3, title: "Cats", exportFolder: "", pages: [FIRST_PAGE], edges: [] }));
  await writeFile(join(dir, "nodes", "cat.json"), JSON.stringify(art("cat", { source: "c1" })));
  const storage = fileBoardStorage(dir);
  const state = boardState(await storage.load() ?? assert.fail("no board"));
  const wav = new Uint8Array([82, 73, 70, 70, 0, 255]);
  const heard = reduce(state.doc, { type: "node/add", node: sound("meow", { take: take("t1", undefined, wav) }) });
  await storage.write(diffBoards(state, { ...state, doc: heard }) ?? assert.fail("nothing to write"));
  const back = await fileBoardStorage(dir).load() ?? assert.fail("no board");
  const meow = back.nodes.find((node) => node.id === id("meow"));
  assert.deepEqual(
    [JSON.parse(await readFile(join(dir, "project.json"), "utf8")).version, back.nodes.map((node) => node.id), meow?.kind === "sound" && meow.data.take?.wav],
    [6, ["cat", "meow"], wav],
  );
});

test("a sound whose WAV file is missing loads blank, keeping its title and place", async () => {
  const dir = await folder();
  const storage = fileBoardStorage(dir);
  const node = sound("door", { title: "creak", take: take("t1") }, { x: 8, y: 9 });
  await storage.write(writesFor(storedBoard({ doc: reduce(EMPTY_BOARD, { type: "node/add", node }), viewports: {}, page: FIRST_PAGE_ID })));
  await rm(join(dir, "sounds", "door.wav"));
  const back = await fileBoardStorage(dir).load() ?? assert.fail("no board");
  assert.deepEqual(back.nodes, [{ ...node, data: { ...node.data, take: null } }]);
});

test("a slot keeps a deleted sound's WAV as a file named by its take, byte for byte, until no slot keeps that take", async () => {
  const dir = await folder();
  const storage = fileBoardStorage(dir);
  const wav = new Uint8Array([82, 73, 70, 70, 3, 1, 4, 1, 5]);
  const filled = [
    { type: "node/add", node: sound("door", { title: "creak", take: take("t1", undefined, wav) }) },
    { type: "slot/fill", name: toSlotName("door_creak"), node: id("door") },
  ] as const;
  const live: BoardState = { doc: filled.reduce(reduce, EMPTY_BOARD), viewports: {}, page: FIRST_PAGE_ID };
  await storage.write(writesFor(storedBoard(live)));
  const gone: BoardState = { ...live, doc: reduce(live.doc, { type: "node/remove", id: id("door") }) };
  await storage.write(diffBoards(live, gone) ?? assert.fail("nothing to write"));
  const kept = join(dir, "kept", "t1.wav");
  assert.deepEqual(
    [new Uint8Array(await readFile(kept)), await readdir(join(dir, "sounds")), JSON.parse(await readFile(join(dir, "slots.json"), "utf8"))[0].fill.kept.take.wav],
    [wav, [], undefined],
    "the kept WAV is a file and the slot record holds none",
  );
  const back = await fileBoardStorage(dir).load() ?? assert.fail("no board");
  assert.deepEqual(back.slots, gone.doc.slots, "the kept copy reads back with its WAV");
  await storage.write(diffBoards(gone, live) ?? assert.fail("nothing to write"));
  assert.deepEqual([await readdir(join(dir, "kept")), new Uint8Array(await readFile(join(dir, "sounds", "door.wav")))], [[], wav], "the node back, its slot keeps nothing");
});

test("a slot whose kept WAV file is missing reads as empty; a folder of version 4 reads its art slots, saved without a kind, as art", async () => {
  const dir = await folder();
  await mkdir(join(dir, "nodes"));
  await writeFile(join(dir, "project.json"), JSON.stringify({ laken: "project-folder", version: 4, title: "Cats", exportFolder: "", pages: [FIRST_PAGE], edges: [] }));
  await writeFile(join(dir, "nodes", "cat.json"), JSON.stringify(art("cat", { source: "c1" })));
  const { wav: _wav, ...stored } = take("t9");
  await writeFile(join(dir, "slots.json"), JSON.stringify([
    { name: "cat", fill: { node: "cat", asset: "cat", kept: null } },
    { name: "gong", fill: { kind: "sound", node: "gong", kept: { title: "gong", take: stored } } },
  ]));
  const back = await fileBoardStorage(dir).load() ?? assert.fail("no board");
  assert.deepEqual(back.slots, [{ name: "cat", kind: "art", fill: { kind: "art", node: "cat", asset: "cat", kept: null } }, { name: "gong", kind: "sound", fill: null }]);
});

test("a folder saved before pages that cannot be written still opens", async (t) => {
  const dir = await folder();
  await mkdir(join(dir, "nodes"));
  await writeFile(join(dir, "project.json"), JSON.stringify({ laken: "project-folder", version: 1, title: "Cats", exportFolder: "", edges: [] }));
  await chmod(join(dir, "nodes"), 0o555);
  await chmod(dir, 0o555);
  t.after(async () => {
    await chmod(dir, 0o755);
    await chmod(join(dir, "nodes"), 0o755);
  });
  assert.equal((await fileBoardStorage(dir).load())?.title, "Cats");
});

test("a node file that is not JSON, or names another node, is left out; the rest loads", async () => {
  const dir = await folder();
  const storage = fileBoardStorage(dir);
  await storage.write(writesFor({ title: "Cats", nodes: [art("a"), art("b"), art("c")], edges: [], slots: [], exportFolder: "", pages: [FIRST_PAGE], viewports: {}, page: FIRST_PAGE_ID }));
  await writeFile(join(dir, "nodes", "b.json"), "{ cut sh");
  await writeFile(join(dir, "nodes", "c.json"), await readFile(join(dir, "nodes", "a.json"), "utf8"));
  assert.deepEqual((await storage.load())?.nodes.map((node) => node.id), ["a"]);
});
