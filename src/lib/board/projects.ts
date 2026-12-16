// A project's id, and how projects are named and listed. The host keeps the projects
// (host/projects.ts); a tab lists them through it (live/projects.ts).
import { z } from "zod";

export const projectIdSchema = z.string().min(1).brand<"ProjectId">();
export type ProjectId = z.infer<typeof projectIdSchema>;

export const toProjectId = (id: string): ProjectId => projectIdSchema.parse(id);
export const newProjectId = (): ProjectId => toProjectId(crypto.randomUUID());

export interface ProjectEntry {
  id: ProjectId;
  title: string;
}

/** `title`, or when it is in `taken` (case and accents ignored) the first of "title 2", "title 3"… that is not. */
export function freeTitle(title: string, taken: ReadonlyArray<string>): string {
  const free = (candidate: string) => !taken.some((other) => other.localeCompare(candidate, undefined, { sensitivity: "base" }) === 0);
  let candidate = title;
  for (let n = 2; !free(candidate); n++) { candidate = `${title} ${n}`; }
  return candidate;
}

/** `projects` in list order: by title, with numbers in their order and case and accents ignored, then by id. */
export function listOrder(projects: Array<ProjectEntry>): Array<ProjectEntry> {
  return projects.toSorted((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: "base" }) || a.id.localeCompare(b.id));
}
