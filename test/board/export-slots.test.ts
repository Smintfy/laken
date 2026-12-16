import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { exportSlots, exportSlotsNotice, readDestination } from "../../src/components/board/export-slots.ts";
import type { ExportFrom } from "../../src/components/board/export-slots.ts";
import { toSlotName } from "../../src/lib/board/doc.ts";
import type { BoardDoc } from "../../src/lib/board/doc.ts";
import { reduce } from "../../src/lib/board/reduce.ts";
import type { BoardAction } from "../../src/lib/board/reduce.ts";
import { exportDestination, exportWrite } from "../../src/lib/steer/export-route.ts";
import { inProcessClient } from "../engine/support/in-process.ts";
import { art, board, id } from "./support.ts";

const OFFICE = `use("pico8")\nsprite("desk", "8b")\nsprite("chair", "a")`;
const fill = (name: string, asset = name): BoardAction => ({ type: "slot/fill", name: toSlotName(name), node: id("office"), asset });
const office = (...actions: Array<BoardAction>): BoardDoc => actions.reduce(reduce, board([art("office", { source: OFFICE })]));
const notPainting = () => false;
const PNG_SIGNATURE = "89504e470d0a1a0a";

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
    .sort(([a], [b]) => a.localeCompare(b));
}

/** Requests as a Laken page of this server sends them, answered by the export route writing into `root`. Each URL sent is kept in `sent`. */
function tab(root: string | undefined, headers: Record<string, string> = { host: "localhost:3001", origin: "http://localhost:3001", "sec-fetch-site": "same-origin" }) {
  const sent: Array<string> = [];
  const send: ExportFrom["send"] = async (url, init) => {
    sent.push(url);
    const request = new Request(`http://localhost:3001${url}`, { ...init, headers: { ...Object.fromEntries(new Headers(init.headers)), ...headers } });
    return request.method === "GET" ? exportDestination(request, root) : exportWrite(request, root);
  };
  return { sent, send };
}

const from = (doc: BoardDoc, send: ExportFrom["send"], painting: (id: string) => boolean = notPainting): ExportFrom => ({ client: inProcessClient().client, doc, painting, send });
const go = () => new AbortController().signal;
/** A server that fails without saying why. */
const broken: ExportFrom["send"] = async () => new Response("<html>", { status: 500 });
/** A server that is not there. */
const unreachable: ExportFrom["send"] = async () => {
  throw new TypeError("fetch failed");
};

test("an export writes each slot's files, named after it, into the project's export folder, and counts the slots written and skipped", async (t) => {
  const root = folder(t);
  const doc = office(fill("desk"), fill("seat", "chair"), { type: "slot/add", name: toSlotName("rug") }, { type: "export/folder", folder: "assets/office" });
  const { sent, send } = tab(root);
  assert.deepEqual(await exportSlots(from(doc, send), null, go()), { type: "done", written: 2, folder: "assets/office", skipped: [{ slot: "rug", why: "is empty" }] });
  assert.deepEqual([sent, written(root)], [["/api/export"], [["assets/office/desk.png", PNG_SIGNATURE], ["assets/office/seat.png", PNG_SIGNATURE]]]);
});

test("an export of the slots named writes only those", async (t) => {
  const root = folder(t);
  const { send } = tab(root);
  assert.deepEqual(await exportSlots(from(office(fill("desk"), fill("chair")), send), [toSlotName("Chair")], go()), { type: "done", written: 1, folder: "", skipped: [] });
  assert.deepEqual(written(root), [["chair.png", PNG_SIGNATURE]]);
});

test("an export whose slots build nothing fails without sending anything, saying why each was skipped", async () => {
  const { sent, send } = tab(undefined);
  const doc = office(fill("desk"), { type: "slot/add", name: toSlotName("rug") });
  assert.deepEqual(await exportSlots(from(doc, send, (n) => n === "office"), [toSlotName("desk"), toSlotName("rug")], go()), { type: "fail", error: "Nothing was exported. Skipped: desk is still painting; rug is empty." });
  assert.deepEqual(await exportSlots(from(office(), send), null, go()), { type: "fail", error: "There are no slots to export." });
  assert.deepEqual(sent, []);
});

test("the server's problem, or its refusal, becomes the export's error as a sentence", async (t) => {
  const doc = office(fill("desk"));
  assert.deepEqual(await exportSlots(from(doc, tab(undefined).send), null, go()), {
    type: "fail",
    error: "No export folder is set. Set LAKEN_EXPORT_DIR in .env.local to the absolute path of the game's folder, then restart Laken.",
  });
  const stranger = tab(folder(t), { host: "localhost:3001", origin: "http://localhost:3001", "sec-fetch-site": "cross-site" });
  assert.deepEqual(await exportSlots(from(doc, stranger.send), null, go()), { type: "fail", error: "Only a Laken page of this server may steer the board." });
  assert.deepEqual(await exportSlots(from(doc, broken), null, go()), { type: "fail", error: "Laken's server answered 500." });
});

test("the panel reads where exports go, or why there is nowhere, as a sentence", async (t) => {
  const root = folder(t);
  assert.deepEqual(await readDestination(tab(root).send), { ok: true, root });
  assert.deepEqual(await readDestination(tab(undefined).send), {
    ok: false,
    problem: "No export folder is set. Set LAKEN_EXPORT_DIR in .env.local to the absolute path of the game's folder, then restart Laken.",
  });
  assert.deepEqual(await readDestination(tab(root, { host: "localhost:3001" }).send), { ok: false, problem: "Only a Laken page of this server may steer the board." });
  assert.deepEqual(await readDestination(broken), { ok: false, problem: "Laken's server answered 500." });
  assert.deepEqual(await readDestination(unreachable), { ok: false, problem: "Laken's server could not be reached: fetch failed" });
});

test("an export aborted before its files are sent sends nothing and ends with no event", async (t) => {
  const { sent, send } = tab(folder(t));
  const controller = new AbortController();
  const exporting = exportSlots(from(office(fill("desk")), send), null, controller.signal);
  controller.abort();
  assert.deepEqual([await exporting, sent], [null, []]);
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
