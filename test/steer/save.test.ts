import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { exportTarget, saveFiles } from "../../src/lib/steer/save.ts";
import type { Target } from "../../src/lib/steer/save.ts";

const RESTART = "Set LAKEN_EXPORT_DIR in .env.local to the absolute path of the game's folder, then restart Laken.";

/** A fresh folder for one test, as its real path, removed after. */
function folder(t: { after: (fn: () => void) => void }): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "laken-save-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const file = (path: string, text: string) => ({ path, bytes: new TextEncoder().encode(text) });

/** Every file under `dir`, as its path from `dir` and its text. */
function tree(dir: string): Array<[string, string]> {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e): [string, string] => [join(e.parentPath, e.name).slice(dir.length + 1), readFileSync(join(e.parentPath, e.name), "utf8")])
    .sort(([a], [b]) => a.localeCompare(b));
}

/** A dir refused, as exportTarget says it. */
const refused = (dir: string) => ({ ok: false, problem: `dir ${JSON.stringify(dir)} is not a folder inside the export folder. Give a relative path such as assets/sprites, of names made of letters, digits, _, -, . and spaces, without ..` });

async function target(root: string, dir?: string): Promise<Target> {
  const made = await exportTarget(root, dir);
  if (!made.ok) { throw new Error(made.problem); }
  return made.target;
}

test("with no export folder, a relative one, or one that is not a folder, an export is refused and says to set it", async (t) => {
  const root = folder(t);
  writeFileSync(join(root, "notes.txt"), "");
  assert.deepEqual(await exportTarget(undefined, undefined), { ok: false, problem: `no export folder is set. ${RESTART}` });
  assert.deepEqual(await exportTarget(" ", undefined), { ok: false, problem: `no export folder is set. ${RESTART}` });
  assert.deepEqual(await exportTarget("games/cave", undefined), { ok: false, problem: `LAKEN_EXPORT_DIR is games/cave, which is not an absolute path. ${RESTART}` });
  assert.deepEqual(await exportTarget(join(root, "gone"), undefined), { ok: false, problem: `LAKEN_EXPORT_DIR is ${root}/gone, which is not a folder. ${RESTART}` });
  assert.deepEqual(await exportTarget(join(root, "notes.txt"), undefined), { ok: false, problem: `LAKEN_EXPORT_DIR is ${root}/notes.txt, which is not a folder. ${RESTART}` });
});

test("dir is a relative folder inside the export folder: trailing slashes go, while .., an absolute path or an empty part is refused", async (t) => {
  const root = folder(t);
  assert.deepEqual(await exportTarget(root, undefined), { ok: true, target: { root, dir: [] } });
  assert.deepEqual(await exportTarget(root, "assets/sprites/"), { ok: true, target: { root, dir: ["assets", "sprites"] } });
  for (const dir of ["../elsewhere", "assets/../..", "/etc", "assets//sprites", "./assets", String.raw`assets\..\..`]) {
    assert.deepEqual(await exportTarget(root, dir), refused(dir), dir);
  }
});

test("files are written under dir, a layer in its own folder, and a second export replaces them and leaves no temp files", async (t) => {
  const root = folder(t);
  const into = await target(root, "assets");
  assert.deepEqual(await saveFiles(into, [file("slime.png", "one"), file("hero/body.png", "body")]), {
    ok: true,
    written: [`${root}/assets/slime.png`, `${root}/assets/hero/body.png`],
  });
  assert.deepEqual(await saveFiles(into, [file("slime.png", "two")]), { ok: true, written: [`${root}/assets/slime.png`] });
  assert.deepEqual(tree(root), [["assets/hero/body.png", "body"], ["assets/slime.png", "two"]]);
});

test("a file path from the tab that is not a plain relative name writes nothing, and nor does an export of no files", async (t) => {
  const root = folder(t);
  const into = await target(root);
  for (const path of ["../escape.png", "/tmp/escape.png", "a/../../escape.png", ".hidden.png", "a//b.png", ""]) {
    assert.deepEqual(await saveFiles(into, [file("slime.png", "x"), file(path, "x")]), {
      ok: false,
      problem: `${JSON.stringify(path)} is not a file name Laken writes: names are letters, digits, _, -, . and spaces. Rename that asset or sheet, or leave it out with assets.`,
    }, path);
  }
  assert.deepEqual(await saveFiles(into, []), { ok: false, problem: "the art built no files." });
  assert.deepEqual(tree(root), []);
});

test("a folder inside the export folder that links out of it is refused before anything is made out there", async (t) => {
  const root = folder(t);
  const outside = folder(t);
  symlinkSync(outside, join(root, "assets"));
  const into = await target(root, "assets/sprites");
  assert.deepEqual(await saveFiles(into, [file("slime.png", "x")]), { ok: false, problem: `${root}/assets/sprites leads out of the export folder ${root}.` });
  const layered = await target(root);
  assert.deepEqual(await saveFiles(layered, [file("slime.png", "x"), file("assets/body.png", "x")]), {
    ok: false,
    problem: `${root}/assets leads out of the export folder ${root}. Written before that: ${root}/slime.png.`,
  });
  assert.deepEqual([readdirSync(outside), tree(root)], [[], [["slime.png", "x"]]]);
});

test("an export folder reached through a link is the folder it links to", async (t) => {
  const real = folder(t);
  const links = folder(t);
  mkdirSync(join(real, "game"));
  symlinkSync(join(real, "game"), join(links, "game"));
  const into = await target(join(links, "game"));
  assert.deepEqual(await saveFiles(into, [file("slime.png", "x")]), { ok: true, written: [`${real}/game/slime.png`] });
});
