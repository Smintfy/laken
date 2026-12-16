// Writes an export's files into the user's game folder, the one place the server writes for an
// outside agent. The folder is the user's setting, never the agent's, and every path is checked
// to stay inside it: the agent names only a folder within it, and the file paths come from the
// tab over loopback. Server only.
import { randomUUID } from "node:crypto";
import { mkdir, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { isAbsolute, join, relative, sep } from "node:path";

/** Where an export goes: the export folder as it really is on disk, and the folders inside it the agent named. */
export interface Target {
  root: string;
  dir: Array<string>;
}

export type Problem = { ok: false; problem: string };
export type Saved = { ok: true; written: Array<string> } | Problem;

/** One folder or file name. No leading dot, so no `..`, no hidden files, and no separators of any system. */
const SAFE_NAME = /^[\w-][\w. -]*$/;

const RESTART = "Set LAKEN_EXPORT_DIR in .env.local to the absolute path of the game's folder, then restart Laken.";

/** Whether `path` is `root` or inside it. Both are real paths. */
function inside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

/** The names in a relative path, or null when one is not a safe name. */
function names(path: string): Array<string> | null {
  const parts = path.split("/");
  return parts.every((part) => SAFE_NAME.test(part)) ? parts : null;
}

/**
 * Where an export with `dir` goes, from the export folder the user set. Read before the tab
 * builds anything, so a call that cannot be written is refused at once. Or why there is none, as
 * a sentence.
 */
export async function exportTarget(configured: string | undefined, dir: string | undefined): Promise<{ ok: true; target: Target } | Problem> {
  if (configured === undefined || configured.trim() === "") { return { ok: false, problem: `no export folder is set. ${RESTART}` }; }
  if (!isAbsolute(configured)) { return { ok: false, problem: `LAKEN_EXPORT_DIR is ${configured}, which is not an absolute path. ${RESTART}` }; }
  const isFolder = await stat(configured).then((s) => s.isDirectory(), () => false);
  if (!isFolder) { return { ok: false, problem: `LAKEN_EXPORT_DIR is ${configured}, which is not a folder. ${RESTART}` }; }
  const root = await realpath(configured);
  const trimmed = (dir ?? "").replace(/\/+$/, "");
  if (trimmed === "") { return { ok: true, target: { root, dir: [] } }; }
  const parts = trimmed.startsWith("/") ? null : names(trimmed);
  if (parts === null) {
    return { ok: false, problem: `dir ${JSON.stringify(dir)} is not a folder inside the export folder. Give a relative path such as assets/sprites, of names made of letters, digits, _, -, . and spaces, without ..` };
  }
  return { ok: true, target: { root, dir: parts } };
}

/** The real path of `names` inside `root`, made where missing one folder at a time. Null when a folder on the way leads out of `root`, before anything is made out there. */
async function enter(root: string, names: ReadonlyArray<string>): Promise<string | null> {
  let at = root;
  for (const name of names) {
    const next = join(at, name);
    await mkdir(next).catch((error: unknown) => {
      if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) { throw error; }
    });
    at = await realpath(next);
    if (!inside(root, at)) { return null; }
  }
  return at;
}

/** Writes `bytes` to `path` whole or not at all, so a game that reloads its files never reads half a PNG. */
async function writeWhole(path: string, folder: string, name: string, bytes: Uint8Array): Promise<void> {
  const temp = join(folder, `.${name}.${randomUUID()}.tmp`);
  try {
    await writeFile(temp, bytes);
    await rename(temp, path);
  } catch (error) {
    await rm(temp, { force: true });
    throw error;
  }
}

/** The files written before a write failed, as a sentence to add. */
const wrote = (written: ReadonlyArray<string>) => (written.length === 0 ? "" : ` Written before that: ${written.join(", ")}.`);

/**
 * Writes `files` into `target`, each at its relative path, replacing a file of the same name.
 * Every path is checked before the first write, so a bad one writes nothing.
 */
export async function saveFiles(target: Target, files: ReadonlyArray<{ path: string; bytes: Uint8Array }>): Promise<Saved> {
  if (files.length === 0) { return { ok: false, problem: "the art built no files." }; }
  const placed: Array<{ folders: Array<string>; name: string; bytes: Uint8Array }> = [];
  for (const file of files) {
    const parts = names(file.path);
    const name = parts?.pop();
    if (parts === null || name === undefined) {
      return { ok: false, problem: `${JSON.stringify(file.path)} is not a file name Laken writes: names are letters, digits, _, -, . and spaces. Rename that asset or sheet, or leave it out with assets.` };
    }
    placed.push({ folders: [...target.dir, ...parts], name, bytes: file.bytes });
  }
  const written: Array<string> = [];
  try {
    for (const { folders, name, bytes } of placed) {
      const folder = await enter(target.root, folders);
      if (folder === null) { return { ok: false, problem: `${join(target.root, ...folders)} leads out of the export folder ${target.root}.${wrote(written)}` }; }
      const path = join(folder, name);
      await writeWhole(path, folder, name, bytes);
      written.push(path);
    }
  } catch (error) {
    return { ok: false, problem: `${error instanceof Error ? error.message : String(error)}.${wrote(written)}` };
  }
  return { ok: true, written };
}
