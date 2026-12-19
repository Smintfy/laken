import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { FIRST_PAGE_ID } from "../../src/lib/board/doc.ts";
import { encodeProject } from "../../src/lib/board/project-file.ts";
import { toProjectId } from "../../src/lib/board/projects.ts";
import { boardState, emptyBoard, storedBoard } from "../../src/lib/board/storage.ts";
import type { StoredBoard } from "../../src/lib/board/storage.ts";
import { fileProjects } from "../../src/host/projects.ts";
import { session } from "../board/sessions.ts";
import { art } from "../board/support.ts";

const root = await mkdtemp(join(tmpdir(), "laken-projects-"));
after(() => rm(root, { recursive: true, force: true }));
let roots = 0;
const fresh = () => join(root, `data${roots++}`);

const [cats, dogs, birds] = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222", "33333333-3333-4333-8333-333333333333"].map(toProjectId);
const titled = (title: string): StoredBoard => ({ ...emptyBoard(title), nodes: [art("a")] });

function asRead(board: StoredBoard): StoredBoard {
  return { ...board, nodes: board.nodes.toSorted((a, b) => (a.id < b.id ? -1 : 1)) };
}

test("the first open makes one empty project, and the next lists the same one", async () => {
  const folders = fileProjects(fresh());
  const [first, ...rest] = await folders.open();
  assert.deepEqual([first.title, rest], ["Untitled", []]);
  assert.deepEqual(await folders.open(), [first]);
  assert.deepEqual(await folders.board(first.id).load(), emptyBoard("Untitled"));
});

test("projects list in title order, each under the title its board has", async () => {
  const folders = fileProjects(fresh());
  await folders.create(dogs, titled("dogs"));
  await folders.create(cats, titled("Cats 10"));
  await folders.create(birds, titled("Cats 9"));
  assert.deepEqual(await folders.open(), [{ id: birds, title: "Cats 9" }, { id: cats, title: "Cats 10" }, { id: dogs, title: "dogs" }]);
  await assert.rejects(folders.create(dogs, titled("again")), /exists already/);
});

test("a project a browser kept is made under its id from its file, and the folder's own export is that file again", async () => {
  const folders = fileProjects(fresh());
  const doc = session(158, 120).at(-1) ?? assert.fail("no doc");
  const last = doc.pages.at(-1)?.id ?? assert.fail("no page");
  const board = asRead({ ...storedBoard({ doc, viewports: { [FIRST_PAGE_ID]: { x: 3, y: 4, zoom: 2 }, [last]: { x: -8, y: 0, zoom: 0.5 } }, page: last }), title: "Garden" });
  assert.ok(board.nodes.length > 3 && board.slots.length > 0, "a board with something on it");
  assert.ok(new Set(board.nodes.map((node) => node.page)).size > 1 && board.nodes.some((node) => node.kind === "art" && node.data.component) && board.nodes.some((node) => node.kind === "sound" && node.data.take !== null) && board.slots.some((slot) => slot.fill?.kind === "sound"), "with nodes on several pages, a component, a sound and a sound's slot");
  assert.deepEqual(board.slots.filter((slot) => slot.name === "door").map((slot) => [slot.kind, slot.fill?.kind]), [["art", "art"], ["sound", "sound"]], "and an art slot and a sound slot of one name");
  const file = encodeProject(board);
  assert.deepEqual(await folders.adopt(cats, file), { kind: "adopted", title: "Garden" });
  const loaded = await folders.board(cats).load() ?? assert.fail("no board");
  assert.deepEqual(boardState(loaded), boardState(board));
  assert.equal(encodeProject(loaded), file);
});

test("a project is adopted once: again, or after it was removed, it is not made; a taken title is numbered; a damaged file makes nothing", async () => {
  const dir = fresh();
  const folders = fileProjects(dir);
  const file = encodeProject(titled("Garden"));
  assert.deepEqual(await folders.adopt(cats, file), { kind: "adopted", title: "Garden" });
  assert.deepEqual(await folders.adopt(cats, file), { kind: "already" });
  assert.deepEqual(await folders.adopt(dogs, file), { kind: "adopted", title: "Garden 2" });
  await folders.remove(cats);
  assert.deepEqual(await folders.adopt(cats, file), { kind: "already" });
  assert.deepEqual(await folders.adopt(birds, file.slice(0, 80)), { kind: "refused", error: "The file is damaged: it is cut short or is not valid JSON." });
  assert.deepEqual(await folders.open(), [{ id: dogs, title: "Garden 2" }]);
  const both = await Promise.all([folders.adopt(birds, file), folders.adopt(birds, file)]);
  assert.deepEqual(both, [{ kind: "adopted", title: "Garden" }, { kind: "already" }]);
});

test("a removed project moves whole into the trash, and its board saves nothing more", async () => {
  const dir = fresh();
  const folders = fileProjects(dir);
  await folders.create(cats, titled("Cats"));
  await folders.create(dogs, titled("Dogs"));
  const board = folders.board(cats);
  await folders.remove(cats);
  await folders.remove(cats);
  assert.deepEqual(await folders.open(), [{ id: dogs, title: "Dogs" }]);
  const [trashed, ...more] = await readdir(join(dir, "trash"));
  assert.deepEqual([trashed.startsWith(`${cats}-`), more], [true, []]);
  assert.deepEqual((await readdir(join(dir, "trash", trashed))).toSorted(), ["kept", "nodes", "project.json", "sounds", "turns", "view.json"]);
  await assert.rejects(board.write({ nodes: [art("b")], turns: [], remove: [], slots: [], unslot: [], wavs: [], keptWavs: [], unkeep: [] }), /is gone/);
});

test("the project open last is kept; a desk file that does not fit names none", async () => {
  const dir = fresh();
  const folders = fileProjects(dir);
  assert.equal(await folders.current(), null);
  await folders.setCurrent(dogs);
  assert.equal(await fileProjects(dir).current(), dogs);
  await writeFile(join(dir, "desk.json"), "{ nope");
  assert.equal(await folders.current(), null);
});

test("a project made halfway before a crash is deleted at the next open, and never listed", async () => {
  const dir = fresh();
  const folders = fileProjects(dir);
  await folders.create(cats, titled("Cats"));
  await mkdir(join(dir, "projects", `.${dogs}.crashed.tmp`, "nodes"), { recursive: true });
  assert.deepEqual(await folders.open(), [{ id: cats, title: "Cats" }]);
  assert.deepEqual(await readdir(join(dir, "projects")), [cats]);
});

test("a project id that could leave the data folder is refused before it names a folder", async () => {
  const folders = fileProjects(fresh());
  assert.throws(() => folders.board(toProjectId("../elsewhere")), /cannot name a file/);
  await assert.rejects(folders.adopt(toProjectId("../elsewhere"), encodeProject(titled("x"))), /cannot name a file/);
});
