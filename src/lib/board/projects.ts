import { z } from "zod";

export const projectIdSchema = z.string().min(1).brand<"ProjectId">();
export type ProjectId = z.infer<typeof projectIdSchema>;

export const toProjectId = (id: string): ProjectId => projectIdSchema.parse(id);
export const newProjectId = (): ProjectId => toProjectId(crypto.randomUUID());

export interface ProjectEntry {
  id: ProjectId;
  title: string;
}

export function freeTitle(title: string, taken: ReadonlyArray<string>): string {
  const free = (candidate: string) => !taken.some((other) => other.localeCompare(candidate, undefined, { sensitivity: "base" }) === 0);
  let candidate = title;
  for (let n = 2; !free(candidate); n++) { candidate = `${title} ${n}`; }
  return candidate;
}

export function listOrder(projects: Array<ProjectEntry>): Array<ProjectEntry> {
  return projects.toSorted((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: "base" }) || a.id.localeCompare(b.id));
}
