// The projects the host keeps: a folder each under the data folder, and the one open last, which
// the agent and a new tab open. A project made from a browser's storage keeps its id, and is
// never made twice. A removed project moves whole into the trash.
import { mkdir, readdir, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { DEFAULT_BOARD_TITLE } from "../lib/board/doc.ts";
import { decodeProject } from "../lib/board/project-file.ts";
import { freeTitle, listOrder, newProjectId, projectIdSchema } from "../lib/board/projects.ts";
import type { ProjectEntry, ProjectId } from "../lib/board/projects.ts";
import { emptyBoard, metaTitle, writesFor } from "../lib/board/storage.ts";
import type { BoardStorage, StoredBoard } from "../lib/board/storage.ts";
import { fileBoardStorage, finish, isCode, isStem, readJson, replaceDurable, stage, stem, syncFolder } from "./disk.ts";

export type Adopted = { kind: "adopted"; title: string } | { kind: "already" } | { kind: "refused"; error: string };

export interface ProjectFolders {
  /** Every project in list order, at least one: when there is none, the first is made. */
  open(): Promise<Array<ProjectEntry>>;
  /** A new project `id` holding `board`, all or nothing. */
  create(id: ProjectId, board: StoredBoard): Promise<void>;
  /**
   * The project a browser kept as `id`, read from its project file, under the same id and its own
   * title, numbered when a project has it. A project with that id, or one made from it before and
   * removed since, is not made again.
   */
  adopt(id: ProjectId, file: string): Promise<Adopted>;
  /** Moves the project into the trash. A project already gone is left as it is. */
  remove(id: ProjectId): Promise<void>;
  /** The board of project `id`. Once the project is removed, a write to it is refused and writes nothing. */
  board(id: ProjectId): BoardStorage;
  /** The project open last, as kept; it may name one that is gone. */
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

/** The projects under data folder `root`. Changes to the list happen one at a time. */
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
    // Made whole beside its place, then renamed in: a crash leaves a folder `open` deletes.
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
      // After the project: a crash between the two leaves it made, which answers "already" just the same.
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
