import { randomUUID } from "node:crypto";
import { mkdir, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { isAbsolute, join, relative, sep } from "node:path";
import { z } from "zod";
import { pathNames } from "../file-name.ts";

/** Where an export goes: the export folder as it really is on disk, and the folders inside it the agent named. */
export interface Target {
  root: RealPath;
  dir: Array<string>;
}

export type Problem = { ok: false; problem: string };
export type Saved = { ok: true; written: Array<string> } | Problem;

const RESTART = "Set LAKEN_EXPORT_DIR in .env.local to the absolute path of the game's folder, then restart Laken.";

const realPathSchema = z.string().brand<"RealPath">();
type RealPath = z.output<typeof realPathSchema>;

const realPathOf = async (path: string): Promise<RealPath> => realPathSchema.parse(await realpath(path));

function inside(root: RealPath, path: RealPath): boolean {
  const rel = relative(root, path);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

/**
 * Where an export with `dir` goes, from the export folder the user set. Read before anything is
 * built, so a call that cannot be written is refused at once. Or why there is none, as
 * a sentence.
 */
export async function exportTarget(configured: string | undefined, dir: string | undefined): Promise<{ ok: true; target: Target } | Problem> {
  if (configured === undefined || configured.trim() === "") { return { ok: false, problem: `no export folder is set. ${RESTART}` }; }
  if (!isAbsolute(configured)) { return { ok: false, problem: `LAKEN_EXPORT_DIR is ${configured}, which is not an absolute path. ${RESTART}` }; }
  const isFolder = await stat(configured).then((s) => s.isDirectory(), () => false);
  if (!isFolder) { return { ok: false, problem: `LAKEN_EXPORT_DIR is ${configured}, which is not a folder. ${RESTART}` }; }
  const root = await realPathOf(configured);
  const trimmed = (dir ?? "").replace(/\/+$/, "");
  if (trimmed === "") { return { ok: true, target: { root, dir: [] } }; }
  const parts = trimmed.startsWith("/") ? null : pathNames(trimmed);
  if (parts === null) {
    return { ok: false, problem: `dir ${JSON.stringify(dir)} is not a folder inside the export folder. Give a relative path such as assets/sprites, of names made of letters, digits, _, -, . and spaces, without ..` };
  }
  return { ok: true, target: { root, dir: parts } };
}

async function enter(root: RealPath, names: ReadonlyArray<string>): Promise<RealPath | null> {
  let at = root;
  for (const name of names) {
    const next = join(at, name);
    await mkdir(next).catch((error: unknown) => {
      if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) { throw error; }
    });
    at = await realPathOf(next);
    if (!inside(root, at)) { return null; }
  }
  return at;
}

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

const wrote = (written: ReadonlyArray<string>) => (written.length === 0 ? "" : ` Written before that: ${written.join(", ")}.`);

/**
 * Writes `files` into `target`, each at its relative path, replacing a file of the same name.
 * Every path is checked before the first write, so a bad one writes nothing.
 */
export async function saveFiles(target: Target, files: ReadonlyArray<{ path: string; bytes: Uint8Array }>): Promise<Saved> {
  if (files.length === 0) { return { ok: false, problem: "the art built no files." }; }
  const placed: Array<{ folders: Array<string>; name: string; bytes: Uint8Array }> = [];
  for (const file of files) {
    const parts = pathNames(file.path);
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
