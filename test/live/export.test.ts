import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { exportSlots, exportSlotsNotice, readDestination } from "../../src/components/board/export-slots.ts";
import { toSlotName } from "../../src/lib/board/doc.ts";
import type { Link } from "../../src/lib/live/client.ts";
import { AGENT, direct, world } from "./world.ts";

const OFFICE = `use("pico8")\nsprite("desk", "8b")\nsprite("chair", "a")`;
const PNG_SIGNATURE = "89504e470d0a1a0a";
const NO_FOLDER = "No export folder is set. Set LAKEN_EXPORT_DIR in .env.local to the absolute path of the game's folder, then restart Laken.";
const go = () => new AbortController().signal;
const unreachable: Link = async () => { throw new TypeError("fetch failed"); };

/** A fresh export folder for one test, as its real path, removed after. */
function folder(t: { after: (fn: () => void) => void }): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "laken-export-slots-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** Each file under `root`, by its path there, with the first bytes of the file in hex. */
function written(root: string): Array<[string, string]> {
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry): [string, string] => [join(entry.parentPath, entry.name).slice(root.length + 1), readFileSync(join(entry.parentPath, entry.name)).subarray(0, 8).toString("hex")])
    .toSorted(([a], [b]) => a.localeCompare(b));
}

/** A host whose project has an office with a desk and a chair, and the slots `fills` name: slot, asset. */
async function office(exportDir: string | undefined, fills: ReadonlyArray<[string, string]>, folder = "") {
  const opened = await world({ exportDir });
  const { store } = opened.room.board;
  const id = store.addArt({ title: "office", source: OFFICE }, AGENT).value;
  for (const [name, asset] of fills) { store.dispatch({ type: "slot/fill", name: toSlotName(name), node: id, asset }, AGENT); }
  if (folder !== "") { store.dispatch({ type: "export/folder", folder }, AGENT); }
  return { ...opened, id, link: direct(opened.host) };
}

test("an export writes each slot's files, named after it, into the project's export folder, and counts the slots written and skipped", async (t) => {
  const root = folder(t);
  const { host, project, room, link } = await office(root, [["desk", "desk"], ["seat", "chair"]], "assets/office");
  room.board.store.dispatch({ type: "slot/add", name: toSlotName("rug") }, AGENT);
  assert.deepEqual(await exportSlots(link, project, null, go()), { type: "done", written: 2, folder: "assets/office", skipped: [{ slot: "rug", why: "is empty" }] });
  assert.deepEqual(written(root), [["assets/office/desk.png", PNG_SIGNATURE], ["assets/office/seat.png", PNG_SIGNATURE]]);
  await host.close();
});

test("an export of the slots named writes only those", async (t) => {
  const root = folder(t);
  const { host, project, link } = await office(root, [["desk", "desk"], ["chair", "chair"]]);
  assert.deepEqual(await exportSlots(link, project, [toSlotName("Chair")], go()), { type: "done", written: 1, folder: "", skipped: [] });
  assert.deepEqual(written(root), [["chair.png", PNG_SIGNATURE]]);
  await host.close();
});

test("an export whose slots write nothing fails, saying why each was skipped, and writes nothing", async (t) => {
  const root = folder(t);
  const { host, project, room, drawer, link } = await office(root, []);
  const [made] = room.board.runs.prompt(null, { text: "a rug" }, AGENT).value;
  drawer.hold(made);
  room.board.store.dispatch({ type: "slot/fill", name: toSlotName("rug"), node: made, asset: "rug" }, AGENT);
  room.board.store.dispatch({ type: "slot/add", name: toSlotName("lamp") }, AGENT);
  assert.deepEqual(await exportSlots(link, project, [toSlotName("rug"), toSlotName("lamp")], go()), { type: "fail", error: "Nothing was exported. Skipped: lamp is empty; rug is still painting." });
  drawer.release(made);
  assert.deepEqual(written(root), []);
  await host.close();
  const bare = await world({ exportDir: root });
  assert.deepEqual(await exportSlots(direct(bare.host), bare.project, null, go()), { type: "fail", error: "There are no slots to export." });
  await bare.host.close();
});

test("with no export folder set, the export fails and the panel says where to set one", async (t) => {
  const { host, project, link } = await office(undefined, [["desk", "desk"]]);
  assert.deepEqual(await exportSlots(link, project, null, go()), { type: "fail", error: NO_FOLDER });
  assert.deepEqual(await readDestination(link), { ok: false, problem: NO_FOLDER });
  await host.close();
  const root = folder(t);
  const set = await world({ exportDir: root });
  assert.deepEqual(await readDestination(direct(set.host)), { ok: true, root });
  await set.host.close();
  assert.deepEqual(await readDestination(unreachable), { ok: false, problem: "Laken's server could not be reached: fetch failed" });
});

test("the notice names how many slots went where, the export folder itself when the project names none, and each slot skipped", () => {
  assert.deepEqual(
    [
      exportSlotsNotice({ status: "done", written: 1, folder: "", skipped: [] }),
      exportSlotsNotice({ status: "done", written: 3, folder: "assets/sprites", skipped: [{ slot: "walk", why: "did not build: Unexpected token." }, { slot: "rug", why: "is empty" }] }),
      exportSlotsNotice({ status: "failed", error: "No export folder is set." }),
      exportSlotsNotice({ status: "exporting", names: null }),
    ],
    [
      { tone: "info", text: "Exported 1 slot into the export folder." },
      { tone: "info", text: "Exported 3 slots into assets/sprites. Skipped: walk did not build: Unexpected token; rug is empty." },
      { tone: "error", text: "No export folder is set." },
      null,
    ],
  );
});
