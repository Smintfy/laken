import { mkdir, readdir, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { DEFAULT_BOARD_TITLE } from "../lib/board/doc.ts";
import { decodeProject } from "../lib/board/project-file.ts";
import { freeTitle, listOrder, newProjectId, projectIdSchema } from "../lib/board/projects.ts";
import type { ProjectEntry, ProjectId } from "../lib/board/projects.ts";
import { emptyBoard, metaTitle, writesFor } from "../lib/board/storage.ts";
import type { BoardStorage, StoredBoard } from "../lib/board/storage.ts";
import type { Adopted } from "../lib/live/wire.ts";
import { fileBoardStorage, finish, isCode, isStem, readJson, replaceDurable, stage, stem, syncFolder } from "./disk.ts";

export interface ProjectFolders {
  open(): Promise<Array<ProjectEntry>>;
  create(id: ProjectId, board: StoredBoard): Promise<void>;
  adopt(id: ProjectId, file: string): Promise<Adopted>;
  remove(id: ProjectId): Promise<void>;
  board(id: ProjectId): BoardStorage;
  current(): Promise<ProjectId | null>;
  setCurrent(id: ProjectId): Promise<void>;
}

const deskSchema = z.object({ current: projectIdSchema });
const adoptedSchema = z.array(z.string());

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch (error) {
    if (isCode(error, "ENOENT")) { return false; }
    throw error;
  }
}

export function fileProjects(root: string): ProjectFolders {
  const projects = join(root, "projects");
  const trash = join(root, "trash");
  const desk = join(root, "desk.json");
  const adopted = join(root, "adopted.json");
  const folder = (id: ProjectId) => join(projects, stem(id));

  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(work: () => Promise<T>): Promise<T> => {
    const next = queue.then(work);
    queue = next.catch(() => undefined);
    return next;
  };

  async function list(): Promise<Array<ProjectEntry>> {
    const entries = await readdir(projects, { withFileTypes: true }).catch((error: unknown) => {
      if (isCode(error, "ENOENT")) { return []; }
      throw error;
    });
    const listed = await Promise.all(entries.map(async (entry) => {
      const id = projectIdSchema.safeParse(entry.name);
      if (!entry.isDirectory() || !id.success || !isStem(entry.name)) { return []; }
      return [{ id: id.data, title: metaTitle(await readJson(join(projects, entry.name, "project.json"), z.unknown())) }];
    }));
    return listOrder(listed.flat());
  }

  async function create(id: ProjectId, board: StoredBoard): Promise<void> {
    const target = folder(id);
    if (await exists(target)) { throw new Error(`project ${id} exists already`); }
    await mkdir(projects, { recursive: true });
    const beside = join(projects, `.${id}.${crypto.randomUUID()}.tmp`);
    await mkdir(beside);
    const journal = await stage(beside, writesFor(board));
    if (journal) { await finish(beside, journal); }
    await rename(beside, target);
    await syncFolder(projects);
  }

  async function adoptedIds(): Promise<Array<string>> {
    return await readJson(adopted, adoptedSchema) ?? [];
  }

  return {
    open: () => serial(async () => {
      await mkdir(projects, { recursive: true });
      const strays = (await readdir(projects)).filter((name) => name.startsWith(".") && name.endsWith(".tmp"));
      await Promise.all(strays.map((name) => rm(join(projects, name), { recursive: true, force: true })));
      const found = await list();
      if (found.length > 0) { return found; }
      await create(newProjectId(), emptyBoard(DEFAULT_BOARD_TITLE));
      return list();
    }),

    create: (id, board) => serial(() => create(id, board)),

    adopt: (id, file) => serial(async (): Promise<Adopted> => {
      const ids = await adoptedIds();
      if (ids.includes(id) || await exists(folder(id))) { return { kind: "already" }; }
      const read = decodeProject(file);
      if (!read.ok) { return { kind: "refused", error: read.error }; }
      const title = freeTitle(read.board.title.trim() || DEFAULT_BOARD_TITLE, (await list()).map((p) => p.title));
      await create(id, { ...read.board, title });
      await replaceDurable(adopted, JSON.stringify([...ids, id]), root);
      return { kind: "adopted", title };
    }),

    remove: (id) => serial(async () => {
      await mkdir(trash, { recursive: true });
      try {
        await rename(folder(id), join(trash, `${stem(id)}-${Date.now()}`));
      } catch (error) {
        if (isCode(error, "ENOENT")) { return; }
        throw error;
      }
      await Promise.all([syncFolder(projects), syncFolder(trash)]);
    }),

    board: (id) => fileBoardStorage(folder(id)),

    current: async () => (await readJson(desk, deskSchema))?.current ?? null,

    setCurrent: (id) => serial(async () => {
      await mkdir(root, { recursive: true });
      await replaceDurable(desk, JSON.stringify({ current: id }), root);
    }),
  };
}
